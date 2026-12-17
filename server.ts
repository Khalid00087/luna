import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_IDLE_TTL_MS = 1000 * 60 * 60 * 6; // 6 hours

type Role = 'host' | 'phone' | 'agent';

interface Room {
  code: string;
  hostSecret: string;
  agentToken: string;
  pinSalt: string | null;
  pinHash: string | null;
  hostWs: WebSocket | null;
  phoneWs: WebSocket | null;
  agentWs: WebSocket | null;
  screenSharing: boolean;
  screenWidth: number;
  screenHeight: number;
  lastActivity: number;
}

interface SocketMeta {
  role: Role | null;
  roomCode: string | null;
}

const rooms = new Map<string, Room>();
const socketMeta = new WeakMap<WebSocket, SocketMeta>();

function generateCode(): string {
  let code = '';
  const bytes = crypto.randomBytes(6);
  for (let i = 0; i < 6; i++) {
    code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return rooms.has(code) ? generateCode() : code;
}

function hashPin(pin: string, salt?: string): { salt: string; hash: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, actualSalt, 32).toString('hex');
  return { salt: actualSalt, hash: derived };
}

function verifySecret(input: string, expected: string): boolean {
  const a = Buffer.from(input, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function verifyPin(pin: string, salt: string, expectedHash: string): boolean {
  const { hash } = hashPin(pin, salt);
  return verifySecret(hash, expectedHash);
}

function buildStatus(room: Room) {
  return {
    code: room.code,
    hostOnline: Boolean(room.hostWs && room.hostWs.readyState === WebSocket.OPEN),
    phoneOnline: Boolean(room.phoneWs && room.phoneWs.readyState === WebSocket.OPEN),
    agentOnline: Boolean(room.agentWs && room.agentWs.readyState === WebSocket.OPEN),
    screenSharing: room.screenSharing,
    pinRequired: Boolean(room.pinHash),
    screenWidth: room.screenWidth,
    screenHeight: room.screenHeight,
  };
}

function sendJson(ws: WebSocket | null, payload: unknown): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify(payload));
}

function broadcastStatus(room: Room): void {
  const statusMsg = { type: 'room:status', status: buildStatus(room) };
  sendJson(room.hostWs, statusMsg);
  sendJson(room.phoneWs, statusMsg);
}

function sanitizeCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

function clampNumber(val: unknown, min: number, max: number, fallback = 0): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

const ALLOWED_BUTTONS = new Set(['left', 'right', 'middle']);
const ALLOWED_KEYS = new Set([
  'Enter',
  'Backspace',
  'Tab',
  'Escape',
  'Space',
  'Delete',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Meta',
  'VolumeUp',
  'VolumeDown',
  'VolumeMute',
  'MediaPlayPause',
]);
const ALLOWED_SHORTCUTS = new Set([
  'copy',
  'paste',
  'cut',
  'undo',
  'selectAll',
  'altTab',
  'showDesktop',
  'taskView',
  'closeWindow',
  'find',
  'refresh',
]);

function validateInputEvent(msg: Record<string, unknown>): Record<string, unknown> | null {
  switch (msg.type) {
    case 'input:mouse-move':
      return {
        type: 'input:mouse-move',
        dx: clampNumber(msg.dx, -2000, 2000, 0),
        dy: clampNumber(msg.dy, -2000, 2000, 0),
      };
    case 'input:mouse-abs':
      return {
        type: 'input:mouse-abs',
        x: clampNumber(msg.x, 0, 1, 0.5),
        y: clampNumber(msg.y, 0, 1, 0.5),
      };
    case 'input:mouse-click': {
      const button = typeof msg.button === 'string' && ALLOWED_BUTTONS.has(msg.button) ? msg.button : 'left';
      const out: Record<string, unknown> = {
        type: 'input:mouse-click',
        button,
        double: Boolean(msg.double),
      };
      if (typeof msg.x === 'number' && typeof msg.y === 'number') {
        out.x = clampNumber(msg.x, 0, 1, 0.5);
        out.y = clampNumber(msg.y, 0, 1, 0.5);
      }
      return out;
    }
    case 'input:mouse-down': {
      const button = typeof msg.button === 'string' && ALLOWED_BUTTONS.has(msg.button) ? msg.button : 'left';
      return { type: 'input:mouse-down', button };
    }
    case 'input:mouse-up': {
      const button = typeof msg.button === 'string' && ALLOWED_BUTTONS.has(msg.button) ? msg.button : 'left';
      return { type: 'input:mouse-up', button };
    }
    case 'input:scroll':
      return {
        type: 'input:scroll',
        dx: clampNumber(msg.dx, -1000, 1000, 0),
        dy: clampNumber(msg.dy, -1000, 1000, 0),
      };
    case 'input:key':
      if (typeof msg.key !== 'string' || !ALLOWED_KEYS.has(msg.key)) return null;
      return { type: 'input:key', key: msg.key };
    case 'input:text':
      if (typeof msg.text !== 'string' || msg.text.length === 0) return null;
      return { type: 'input:text', text: msg.text.slice(0, 500) };
    case 'input:shortcut':
      if (typeof msg.shortcut !== 'string' || !ALLOWED_SHORTCUTS.has(msg.shortcut)) return null;
      return { type: 'input:shortcut', shortcut: msg.shortcut };
    default:
      return null;
  }
}

function buildWindowsAgentScript(wsUrl: string, code: string, token: string): string {
  return `<#
Luna Windows Input Agent
Controls your Windows mouse and keyboard directly from your phone.
Uses built-in Windows PowerShell and .NET libraries (no extra installs needed).
#>

param(
  [string]$ServerUrl = "${wsUrl}",
  [string]$Code = "${code}",
  [string]$Token = "${token}"
)

$ErrorActionPreference = "Stop"

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class RelayInput {
  [StructLayout(LayoutKind.Sequential)]
  public struct POINT {
    public int X;
    public int Y;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct INPUT {
    public uint type;
    public InputUnion u;
  }

  [StructLayout(LayoutKind.Explicit)]
  struct InputUnion {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct MOUSEINPUT {
    public int dx;
    public int dy;
    public uint mouseData;
    public uint dwFlags;
    public uint time;
    public IntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct KEYBDINPUT {
    public ushort wVk;
    public ushort wScan;
    public uint dwFlags;
    public uint time;
    public IntPtr dwExtraInfo;
  }

  [DllImport("user32.dll")] static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT lpPoint);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int nIndex);
  [DllImport("user32.dll")] static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
  [DllImport("user32.dll")] static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

  const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
  const uint MOUSEEVENTF_LEFTUP = 0x0004;
  const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
  const uint MOUSEEVENTF_RIGHTUP = 0x0010;
  const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
  const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
  const uint MOUSEEVENTF_WHEEL = 0x0800;
  const uint MOUSEEVENTF_HWHEEL = 0x1000;
  const uint KEYEVENTF_KEYUP = 0x0002;
  const uint KEYEVENTF_UNICODE = 0x0004;

  public static void MoveRelative(double dx, double dy) {
    POINT p;
    if (GetCursorPos(out p)) {
      SetCursorPos(p.X + (int)Math.Round(dx), p.Y + (int)Math.Round(dy));
    }
  }

  public static void MoveAbsolute(double nx, double ny) {
    int left = GetSystemMetrics(76);   // SM_XVIRTUALSCREEN
    int top = GetSystemMetrics(77);    // SM_YVIRTUALSCREEN
    int width = GetSystemMetrics(78);  // SM_CXVIRTUALSCREEN
    int height = GetSystemMetrics(79); // SM_CYVIRTUALSCREEN
    if (width <= 0) width = GetSystemMetrics(0);
    if (height <= 0) height = GetSystemMetrics(1);
    int x = left + (int)Math.Round(nx * Math.Max(1, width - 1));
    int y = top + (int)Math.Round(ny * Math.Max(1, height - 1));
    SetCursorPos(x, y);
  }

  public static void MouseButton(string button, bool down, bool up) {
    uint downFlag = MOUSEEVENTF_LEFTDOWN;
    uint upFlag = MOUSEEVENTF_LEFTUP;
    if (button == "right") { downFlag = MOUSEEVENTF_RIGHTDOWN; upFlag = MOUSEEVENTF_RIGHTUP; }
    else if (button == "middle") { downFlag = MOUSEEVENTF_MIDDLEDOWN; upFlag = MOUSEEVENTF_MIDDLEUP; }
    if (down) mouse_event(downFlag, 0, 0, 0, UIntPtr.Zero);
    if (up) mouse_event(upFlag, 0, 0, 0, UIntPtr.Zero);
  }

  public static void Scroll(int dx, int dy) {
    if (dy != 0) mouse_event(MOUSEEVENTF_WHEEL, 0, 0, -dy, UIntPtr.Zero);
    if (dx != 0) mouse_event(MOUSEEVENTF_HWHEEL, 0, 0, dx, UIntPtr.Zero);
  }

  public static void TapKey(byte vk) {
    keybd_event(vk, 0, 0, UIntPtr.Zero);
    keybd_event(vk, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
  }

  public static void Combo(byte modVk, byte vk) {
    keybd_event(modVk, 0, 0, UIntPtr.Zero);
    keybd_event(vk, 0, 0, UIntPtr.Zero);
    keybd_event(vk, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    keybd_event(modVk, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
  }

  public static void TypeUnicode(string text) {
    if (string.IsNullOrEmpty(text)) return;
    foreach (char ch in text) {
      if (ch == '\\n') {
        TapKey(0x0D);
        continue;
      }
      INPUT[] inputs = new INPUT[2];
      inputs[0].type = 1;
      inputs[0].u.ki.wScan = (ushort)ch;
      inputs[0].u.ki.dwFlags = KEYEVENTF_UNICODE;
      inputs[1].type = 1;
      inputs[1].u.ki.wScan = (ushort)ch;
      inputs[1].u.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;
      SendInput(2, inputs, Marshal.SizeOf(typeof(INPUT)));
    }
  }
}
"@

$KeyMap = @{
  "Enter" = 0x0D; "Backspace" = 0x08; "Tab" = 0x09; "Escape" = 0x1B;
  "Space" = 0x20; "Delete" = 0x2E; "ArrowLeft" = 0x25; "ArrowUp" = 0x26;
  "ArrowRight" = 0x27; "ArrowDown" = 0x28; "Home" = 0x24; "End" = 0x23;
  "PageUp" = 0x21; "PageDown" = 0x22; "Meta" = 0x5B; "VolumeMute" = 0xAD;
  "VolumeDown" = 0xAE; "VolumeUp" = 0xAF; "MediaPlayPause" = 0xB3
}

function Invoke-RemoteEvent($msg) {
  switch ($msg.type) {
    "input:mouse-move" {
      [RelayInput]::MoveRelative([double]$msg.dx, [double]$msg.dy)
    }
    "input:mouse-abs" {
      [RelayInput]::MoveAbsolute([double]$msg.x, [double]$msg.y)
    }
    "input:mouse-click" {
      if ($null -ne $msg.x -and $null -ne $msg.y) {
        [RelayInput]::MoveAbsolute([double]$msg.x, [double]$msg.y)
      }
      [RelayInput]::MouseButton($msg.button, $true, $true)
      if ($msg.double -eq $true) {
        Start-Sleep -Milliseconds 35
        [RelayInput]::MouseButton($msg.button, $true, $true)
      }
    }
    "input:mouse-down" {
      [RelayInput]::MouseButton($msg.button, $true, $false)
    }
    "input:mouse-up" {
      [RelayInput]::MouseButton($msg.button, $false, $true)
    }
    "input:scroll" {
      [RelayInput]::Scroll([int][Math]::Round($msg.dx * 3), [int][Math]::Round($msg.dy * 3))
    }
    "input:text" {
      [RelayInput]::TypeUnicode([string]$msg.text)
    }
    "input:key" {
      if ($KeyMap.ContainsKey($msg.key)) {
        [RelayInput]::TapKey([byte]$KeyMap[$msg.key])
      }
    }
    "input:shortcut" {
      switch ($msg.shortcut) {
        "copy"        { [RelayInput]::Combo(0x11, 0x43) }
        "paste"       { [RelayInput]::Combo(0x11, 0x56) }
        "cut"         { [RelayInput]::Combo(0x11, 0x58) }
        "undo"        { [RelayInput]::Combo(0x11, 0x5A) }
        "selectAll"   { [RelayInput]::Combo(0x11, 0x41) }
        "find"        { [RelayInput]::Combo(0x11, 0x46) }
        "refresh"     { [RelayInput]::TapKey(0x74) }
        "altTab"      { [RelayInput]::Combo(0x12, 0x09) }
        "showDesktop" { [RelayInput]::Combo(0x5B, 0x44) }
        "taskView"    { [RelayInput]::Combo(0x5B, 0x09) }
        "closeWindow" { [RelayInput]::Combo(0x12, 0x73) }
      }
    }
  }
}

Write-Host "Luna Windows Agent starting for room $Code..." -ForegroundColor Cyan

while ($true) {
  $ws = New-Object System.Net.WebSockets.ClientWebSocket
  $ct = [System.Threading.CancellationToken]::None
  try {
    $uri = [Uri]$ServerUrl
    $ws.ConnectAsync($uri, $ct).GetAwaiter().GetResult()
    $joinPayload = (@{ type = "agent:join"; code = $Code; token = $Token } | ConvertTo-Json -Compress)
    $joinBytes = [System.Text.Encoding]::UTF8.GetBytes($joinPayload)
    $segment = New-Object System.ArraySegment[byte](,$joinBytes)
    $ws.SendAsync($segment, [System.Net.WebSockets.WebSocketMessageType]::Text, $true, $ct).GetAwaiter().GetResult()
    Write-Host "Connected! Your phone can now control this Windows PC mouse & keyboard." -ForegroundColor Green

    $buffer = New-Object byte[] 65536
    while ($ws.State -eq [System.Net.WebSockets.WebSocketState]::Open) {
      $ms = New-Object System.IO.MemoryStream
      do {
        $seg = New-Object System.ArraySegment[byte](,$buffer)
        $res = $ws.ReceiveAsync($seg, $ct).GetAwaiter().GetResult()
        if ($res.MessageType -eq [System.Net.WebSockets.WebSocketMessageType]::Close) {
          throw "WebSocket closed by server."
        }
        $ms.Write($buffer, 0, $res.Count)
      } while (-not $res.EndOfMessage)

      $jsonStr = [System.Text.Encoding]::UTF8.GetString($ms.ToArray())
      $ms.Dispose()
      $parsed = $jsonStr | ConvertFrom-Json
      if ($parsed.type -eq "room:error") {
        Write-Host ("Error: " + $parsed.message) -ForegroundColor Red
        Start-Sleep -Seconds 3
        break
      }
      Invoke-RemoteEvent $parsed
    }
  } catch {
    Write-Host ("Reconnecting in 3s... (" + $_.Exception.Message + ")") -ForegroundColor Yellow
    Start-Sleep -Seconds 3
  } finally {
    $ws.Dispose()
  }
}
`;
}

function buildPythonAgentScript(wsUrl: string, code: string, token: string): string {
  return `#!/usr/bin/env python3
"""
Luna Cross-Platform OS Agent (macOS / Linux / Windows)
Install dependencies once: pip install websockets pynput
Run: python3 luna_agent.py
"""
import asyncio
import json
import sys
from pynput.mouse import Button, Controller as MouseController
from pynput.keyboard import Key, Controller as KeyboardController
import websockets

SERVER_URL = "${wsUrl}"
CODE = "${code}"
TOKEN = "${token}"

mouse = MouseController()
keyboard = KeyboardController()

KEY_MAP = {
    "Enter": Key.enter,
    "Backspace": Key.backspace,
    "Tab": Key.tab,
    "Escape": Key.esc,
    "Space": Key.space,
    "Delete": Key.delete,
    "ArrowUp": Key.up,
    "ArrowDown": Key.down,
    "ArrowLeft": Key.left,
    "ArrowRight": Key.right,
    "Home": Key.home,
    "End": Key.end,
    "PageUp": Key.page_up,
    "PageDown": Key.page_down,
    "Meta": Key.cmd if sys.platform == "darwin" else Key.cmd,
}

BUTTON_MAP = {
    "left": Button.left,
    "right": Button.right,
    "middle": Button.middle,
}

def press_combo(*keys):
    for k in keys[:-1]:
        keyboard.press(k)
    keyboard.press(keys[-1])
    keyboard.release(keys[-1])
    for k in reversed(keys[:-1]):
        keyboard.release(k)

def handle_event(msg):
    t = msg.get("type")
    if t == "input:mouse-move":
        mouse.move(msg.get("dx", 0), msg.get("dy", 0))
    elif t == "input:mouse-click":
        btn = BUTTON_MAP.get(msg.get("button", "left"), Button.left)
        count = 2 if msg.get("double") else 1
        mouse.click(btn, count)
    elif t == "input:mouse-down":
        btn = BUTTON_MAP.get(msg.get("button", "left"), Button.left)
        mouse.press(btn)
    elif t == "input:mouse-up":
        btn = BUTTON_MAP.get(msg.get("button", "left"), Button.left)
        mouse.release(btn)
    elif t == "input:scroll":
        dx = -msg.get("dx", 0) / 30.0
        dy = -msg.get("dy", 0) / 30.0
        mouse.scroll(dx, dy)
    elif t == "input:text":
        keyboard.type(msg.get("text", ""))
    elif t == "input:key":
        k = KEY_MAP.get(msg.get("key"))
        if k is not None:
            keyboard.press(k)
            keyboard.release(k)
    elif t == "input:shortcut":
        mod = Key.cmd if sys.platform == "darwin" else Key.ctrl
        sc = msg.get("shortcut")
        if sc == "copy":
            press_combo(mod, "c")
        elif sc == "paste":
            press_combo(mod, "v")
        elif sc == "cut":
            press_combo(mod, "x")
        elif sc == "undo":
            press_combo(mod, "z")
        elif sc == "selectAll":
            press_combo(mod, "a")
        elif sc == "find":
            press_combo(mod, "f")
        elif sc == "refresh":
            press_combo(mod, "r") if sys.platform == "darwin" else press_combo(Key.f5)
        elif sc == "altTab":
            press_combo(Key.cmd if sys.platform == "darwin" else Key.alt, Key.tab)

async def main():
    print(f"Luna Agent connecting to room {CODE}...")
    while True:
        try:
            async with websockets.connect(SERVER_URL) as ws:
                await ws.send(json.dumps({"type": "agent:join", "code": CODE, "token": TOKEN}))
                print("Connected! Phone can now control OS mouse and keyboard.")
                async for raw in ws:
                    msg = json.loads(raw)
                    if msg.get("type") == "room:error":
                        print("Error:", msg.get("message"))
                        return
                    handle_event(msg)
        except Exception as exc:
            print(f"Disconnected ({exc}). Reconnecting in 3s...")
            await asyncio.sleep(3)

if __name__ == "__main__":
    asyncio.run(main())
`;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, activeRooms: rooms.size });
  });

  app.get('/api/agent/windows.ps1', (req, res) => {
    const code = sanitizeCode(req.query.code);
    const token = typeof req.query.token === 'string' && /^[a-f0-9]{48}$/.test(req.query.token)
      ? req.query.token
      : '';

    if (code.length !== 6 || !token) {
      res.status(400).type('text/plain').send('# Invalid pairing code or agent token.');
      return;
    }

    const host = req.get('x-forwarded-host') || req.get('host') || `localhost:${PORT}`;
    const proto = (req.get('x-forwarded-proto') || req.protocol) === 'https' ? 'wss' : 'ws';
    const wsUrl = `${proto}://${host}/ws`;

    res
      .status(200)
      .setHeader('Content-Disposition', `attachment; filename="luna-agent-${code}.ps1"`)
      .type('text/plain; charset=utf-8')
      .send(buildWindowsAgentScript(wsUrl, code, token));
  });

  app.get('/api/agent/unix.py', (req, res) => {
    const code = sanitizeCode(req.query.code);
    const token = typeof req.query.token === 'string' && /^[a-f0-9]{48}$/.test(req.query.token)
      ? req.query.token
      : '';

    if (code.length !== 6 || !token) {
      res.status(400).type('text/plain').send('# Invalid pairing code or agent token.');
      return;
    }

    const host = req.get('x-forwarded-host') || req.get('host') || `localhost:${PORT}`;
    const proto = (req.get('x-forwarded-proto') || req.protocol) === 'https' ? 'wss' : 'ws';
    const wsUrl = `${proto}://${host}/ws`;

    res
      .status(200)
      .setHeader('Content-Disposition', `attachment; filename="luna_agent_${code}.py"`)
      .type('text/x-python; charset=utf-8')
      .send(buildPythonAgentScript(wsUrl, code, token));
  });

  const server = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });

  server.on('upgrade', (request, socket, head) => {
    const rawUrl = request.url || '/';
    const pathname = rawUrl.split('?')[0];
    if (pathname === '/ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    }
  });

  wss.on('connection', (ws) => {
    socketMeta.set(ws, { role: null, roomCode: null });

    ws.on('message', (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
      } catch {
        return;
      }

      const meta = socketMeta.get(ws);
      if (!meta || typeof msg.type !== 'string') return;

      if (msg.type === 'host:create') {
        const preferred = sanitizeCode(msg.preferredCode);
        let code = preferred.length === 6 && !rooms.has(preferred) ? preferred : generateCode();

        const rawPin = typeof msg.pin === 'string' ? msg.pin.trim() : '';
        let pinSalt: string | null = null;
        let pinHash: string | null = null;
        if (/^\d{4,8}$/.test(rawPin)) {
          const hashed = hashPin(rawPin);
          pinSalt = hashed.salt;
          pinHash = hashed.hash;
        }

        const room: Room = {
          code,
          hostSecret: crypto.randomBytes(24).toString('hex'),
          agentToken: crypto.randomBytes(24).toString('hex'),
          pinSalt,
          pinHash,
          hostWs: ws,
          phoneWs: null,
          agentWs: null,
          screenSharing: false,
          screenWidth: 1920,
          screenHeight: 1080,
          lastActivity: Date.now(),
        };
        rooms.set(code, room);
        meta.role = 'host';
        meta.roomCode = code;

        sendJson(ws, {
          type: 'host:created',
          code,
          agentToken: room.agentToken,
          hostSecret: room.hostSecret,
          status: buildStatus(room),
        });
        return;
      }

      if (msg.type === 'phone:join') {
        const code = sanitizeCode(msg.code);
        const room = rooms.get(code);
        if (!room) {
          sendJson(ws, { type: 'room:error', message: 'Pairing code not found or PC host is offline.' });
          return;
        }
        if (room.pinHash && room.pinSalt) {
          const pin = typeof msg.pin === 'string' ? msg.pin.trim() : '';
          if (!pin) {
            sendJson(ws, { type: 'room:error', message: 'Enter the PC pairing PIN to connect.', needsPin: true });
            return;
          }
          if (!verifyPin(pin, room.pinSalt, room.pinHash)) {
            sendJson(ws, { type: 'room:error', message: 'Incorrect PIN. Check the PIN on your PC host.', needsPin: true });
            return;
          }
        }

        if (room.phoneWs && room.phoneWs !== ws && room.phoneWs.readyState === WebSocket.OPEN) {
          sendJson(room.phoneWs, { type: 'room:error', message: 'Another phone connected to this PC.' });
          room.phoneWs.close();
        }

        room.phoneWs = ws;
        room.lastActivity = Date.now();
        meta.role = 'phone';
        meta.roomCode = code;

        sendJson(ws, { type: 'phone:joined', status: buildStatus(room) });
        broadcastStatus(room);
        return;
      }

      if (msg.type === 'agent:join') {
        const code = sanitizeCode(msg.code);
        const token = typeof msg.token === 'string' ? msg.token : '';
        const room = rooms.get(code);
        if (!room || !verifySecret(token, room.agentToken)) {
          sendJson(ws, { type: 'room:error', message: 'Invalid pairing code or agent token.' });
          return;
        }
        if (room.agentWs && room.agentWs !== ws && room.agentWs.readyState === WebSocket.OPEN) {
          room.agentWs.close();
        }
        room.agentWs = ws;
        room.lastActivity = Date.now();
        meta.role = 'agent';
        meta.roomCode = code;

        sendJson(ws, { type: 'agent:joined', code });
        broadcastStatus(room);
        return;
      }

      if (!meta.roomCode || !meta.role) return;
      const room = rooms.get(meta.roomCode);
      if (!room) return;
      room.lastActivity = Date.now();

      if (meta.role === 'host') {
        if (msg.type === 'host:update-pin') {
          const rawPin = typeof msg.pin === 'string' ? msg.pin.trim() : '';
          if (rawPin === '') {
            room.pinSalt = null;
            room.pinHash = null;
          } else if (/^\d{4,8}$/.test(rawPin)) {
            const hashed = hashPin(rawPin);
            room.pinSalt = hashed.salt;
            room.pinHash = hashed.hash;
          }
          broadcastStatus(room);
          return;
        }
        if (msg.type === 'host:screen-state') {
          room.screenSharing = Boolean(msg.sharing);
          if (typeof msg.width === 'number' && msg.width > 0) room.screenWidth = Math.round(msg.width);
          if (typeof msg.height === 'number' && msg.height > 0) room.screenHeight = Math.round(msg.height);
          broadcastStatus(room);
          return;
        }
        if (msg.type === 'rtc:offer' || msg.type === 'rtc:ice') {
          sendJson(room.phoneWs, msg);
          return;
        }
        if (msg.type === 'rtc:frame' && typeof msg.dataUrl === 'string' && msg.dataUrl.startsWith('data:image/jpeg;base64,')) {
          sendJson(room.phoneWs, {
            type: 'rtc:frame',
            dataUrl: msg.dataUrl,
            width: clampNumber(msg.width, 1, 7680, room.screenWidth),
            height: clampNumber(msg.height, 1, 4320, room.screenHeight),
          });
          return;
        }
      }

      if (meta.role === 'phone') {
        if (msg.type === 'rtc:answer' || msg.type === 'rtc:ice' || msg.type === 'rtc:request-offer') {
          sendJson(room.hostWs, msg);
          return;
        }
        if (msg.type.startsWith('input:')) {
          const validated = validateInputEvent(msg);
          if (!validated) return;
          sendJson(room.hostWs, validated);
          sendJson(room.agentWs, validated);
          return;
        }
      }
    });

    ws.on('close', () => {
      const meta = socketMeta.get(ws);
      if (!meta || !meta.roomCode) return;
      const room = rooms.get(meta.roomCode);
      if (!room) return;

      if (meta.role === 'host' && room.hostWs === ws) {
        room.hostWs = null;
        room.screenSharing = false;
      } else if (meta.role === 'phone' && room.phoneWs === ws) {
        room.phoneWs = null;
      } else if (meta.role === 'agent' && room.agentWs === ws) {
        room.agentWs = null;
      }
      broadcastStatus(room);
    });
  });

  setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms.entries()) {
      const noClients =
        (!room.hostWs || room.hostWs.readyState !== WebSocket.OPEN) &&
        (!room.phoneWs || room.phoneWs.readyState !== WebSocket.OPEN) &&
        (!room.agentWs || room.agentWs.readyState !== WebSocket.OPEN);
      if (noClients && now - room.lastActivity > ROOM_IDLE_TTL_MS) {
        rooms.delete(code);
      }
    }
  }, 60_000);

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Luna server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
