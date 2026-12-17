import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Clipboard,
  Command,
  CornerDownLeft,
  Delete,
  Keyboard,
  Lock,
  Maximize2,
  Monitor,
  MousePointerClick,
  Play,
  SlidersHorizontal,
  Smartphone,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { RTC_ICE_SERVERS, getWebSocketUrl } from '../lib/rtcConfig';
import { PWAInstallButton } from './PWAInstallButton';
import type {
  MouseButton,
  RemoteInputEvent,
  RoomStatus,
  ServerToClientMessage,
  ShortcutId,
  SpecialKey,
} from '../types/remote';

type RemoteLayoutMode = 'split' | 'screen' | 'pad';

interface PhoneRemoteViewProps {
  initialCode?: string;
  onConnectionChange?: (connected: boolean) => void;
}

export const PhoneRemoteView: React.FC<PhoneRemoteViewProps> = ({
  initialCode = '',
  onConnectionChange,
}) => {
  const [code, setCode] = useState(initialCode.toUpperCase().slice(0, 6));
  const [pin, setPin] = useState('');
  const [needsPin, setNeedsPin] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [connected, setConnected] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [status, setStatus] = useState<RoomStatus | null>(null);

  const [layoutMode, setLayoutMode] = useState<RemoteLayoutMode>('split');
  const [directTouchEnabled, setDirectTouchEnabled] = useState(true);
  const [sensitivity, setSensitivity] = useState(1.4);
  const [dragLocked, setDragLocked] = useState(false);
  const [showKeyboardBar, setShowKeyboardBar] = useState(false);
  const [showShortcutsSheet, setShowShortcutsSheet] = useState(false);
  const [kbValue, setKbValue] = useState('');

  // Screen rendering state (WebRTC video + WebSocket JPEG fallback)
  const [hasVideoTrack, setHasVideoTrack] = useState(false);
  const [fallbackFrameUrl, setFallbackFrameUrl] = useState<string | null>(null);
  const [rtcStatus, setRtcStatus] = useState<string>('waiting');

  const wsRef = useRef<WebSocket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const kbInputRef = useRef<HTMLInputElement | null>(null);
  const prevKbRef = useRef('');
  const connectedRef = useRef(false);

  // Trackpad touch tracking
  const padTouchRef = useRef<{
    id: number | null;
    lastX: number;
    lastY: number;
    startX: number;
    startY: number;
    startTime: number;
    moved: boolean;
    twoFinger: boolean;
    twoFingerLastY: number;
    twoFingerMoved: boolean;
  }>({
    id: null,
    lastX: 0,
    lastY: 0,
    startX: 0,
    startY: 0,
    startTime: 0,
    moved: false,
    twoFinger: false,
    twoFingerLastY: 0,
    twoFingerMoved: false,
  });

  const scrollStripLastY = useRef<number | null>(null);
  const screenTouchRef = useRef<{
    startX: number;
    startY: number;
    startTime: number;
    longPressTimer: number | null;
    longPressed: boolean;
    lastTapTime: number;
  }>({
    startX: 0,
    startY: 0,
    startTime: 0,
    longPressTimer: null,
    longPressed: false,
    lastTapTime: 0,
  });

  const moveThrottleRef = useRef<{ dx: number; dy: number; raf: number | null }>({
    dx: 0,
    dy: 0,
    raf: null,
  });

  const sendWs = useCallback((payload: unknown) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  const sendInput = useCallback(
    (ev: RemoteInputEvent) => {
      sendWs(ev);
    },
    [sendWs],
  );

  const closeRtc = useCallback(() => {
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setHasVideoTrack(false);
    setRtcStatus('waiting');
  }, []);

  const disconnect = useCallback(() => {
    closeRtc();
    wsRef.current?.close();
    wsRef.current = null;
    connectedRef.current = false;
    setConnected(false);
    setConnecting(false);
    setStatus(null);
    setFallbackFrameUrl(null);
    onConnectionChange?.(false);
  }, [closeRtc, onConnectionChange]);

  const handleOffer = useCallback(
    async (sdp: RTCSessionDescriptionInit) => {
      closeRtc();
      const pc = new RTCPeerConnection({ iceServers: RTC_ICE_SERVERS });
      pcRef.current = pc;

      pc.ontrack = (event) => {
        const stream = event.streams[0];
        if (videoRef.current && stream) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => undefined);
          setHasVideoTrack(true);
          setFallbackFrameUrl(null);
        }
      };

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          sendWs({ type: 'rtc:ice', candidate: event.candidate.toJSON() });
        }
      };

      pc.onconnectionstatechange = () => {
        setRtcStatus(pc.connectionState);
      };

      try {
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendWs({ type: 'rtc:answer', sdp: answer });
      } catch {
        setRtcStatus('failed');
      }
    },
    [closeRtc, sendWs],
  );

  const connectToPc = useCallback(
    (targetCode: string, targetPin?: string) => {
      const cleaned = targetCode.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
      if (cleaned.length !== 6) {
        setErrorMsg('Enter the 6-character pairing code shown on your PC.');
        return;
      }

      wsRef.current?.close();
      setConnecting(true);
      setErrorMsg(null);

      const ws = new WebSocket(getWebSocketUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'phone:join',
            code: cleaned,
            pin: targetPin || undefined,
          }),
        );
      };

      ws.onmessage = async (event) => {
        let msg: ServerToClientMessage;
        try {
          msg = JSON.parse(event.data as string) as ServerToClientMessage;
        } catch {
          return;
        }

        if (msg.type === 'room:error') {
          setConnecting(false);
          setErrorMsg(msg.message);
          if (msg.needsPin) {
            setNeedsPin(true);
          }
          if (!connectedRef.current) {
            ws.close();
          }
          return;
        }

        if (msg.type === 'phone:joined') {
          setConnecting(false);
          connectedRef.current = true;
          setConnected(true);
          setErrorMsg(null);
          setStatus(msg.status);
          onConnectionChange?.(true);
          if (msg.status.screenSharing) {
            sendWs({ type: 'rtc:request-offer' });
          }
          return;
        }

        if (msg.type === 'room:status') {
          setStatus(msg.status);
          if (!msg.status.screenSharing) {
            closeRtc();
            setFallbackFrameUrl(null);
          }
          return;
        }

        if (msg.type === 'rtc:offer') {
          await handleOffer(msg.sdp);
          return;
        }

        if (msg.type === 'rtc:ice' && pcRef.current) {
          try {
            await pcRef.current.addIceCandidate(new RTCIceCandidate(msg.candidate));
          } catch {
            // Ignore stale candidates
          }
          return;
        }

        if (msg.type === 'rtc:frame') {
          setFallbackFrameUrl(msg.dataUrl);
        }
      };

      ws.onerror = () => {
        setConnecting(false);
        setErrorMsg('Unable to reach relay server.');
      };

      ws.onclose = () => {
        setConnecting(false);
      };
    },
    [closeRtc, handleOffer, onConnectionChange, sendWs],
  );

  // Auto-connect if URL came from scanning QR code (?connect=XXXXXX)
  const autoJoinedRef = useRef(false);
  useEffect(() => {
    if (initialCode && initialCode.length === 6 && !autoJoinedRef.current) {
      autoJoinedRef.current = true;
      connectToPc(initialCode);
    }
    return () => {
      closeRtc();
      wsRef.current?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Batched relative mouse move via requestAnimationFrame
  const queueMouseMove = useCallback(
    (dx: number, dy: number) => {
      const state = moveThrottleRef.current;
      state.dx += dx;
      state.dy += dy;
      if (state.raf === null) {
        state.raf = window.requestAnimationFrame(() => {
          const outDx = Math.round(state.dx * 10) / 10;
          const outDy = Math.round(state.dy * 10) / 10;
          state.dx = 0;
          state.dy = 0;
          state.raf = null;
          if (outDx !== 0 || outDy !== 0) {
            sendInput({ type: 'input:mouse-move', dx: outDx, dy: outDy });
          }
        });
      }
    },
    [sendInput],
  );

  // Trackpad touch handlers
  const handlePadTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const t = padTouchRef.current;
    if (e.touches.length >= 2) {
      t.twoFinger = true;
      t.twoFingerMoved = false;
      t.twoFingerLastY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      return;
    }
    const touch = e.touches[0];
    t.id = touch.identifier;
    t.startX = touch.clientX;
    t.startY = touch.clientY;
    t.lastX = touch.clientX;
    t.lastY = touch.clientY;
    t.startTime = Date.now();
    t.moved = false;
    t.twoFinger = false;
  };

  const handlePadTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const t = padTouchRef.current;
    if (e.touches.length >= 2 && t.twoFinger) {
      const avgY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      const dy = avgY - t.twoFingerLastY;
      t.twoFingerLastY = avgY;
      if (Math.abs(dy) > 1.5) {
        t.twoFingerMoved = true;
        sendInput({ type: 'input:scroll', dx: 0, dy: Math.round(-dy * 2.5) });
      }
      return;
    }
    const touch = e.touches[0];
    if (!touch) return;
    const rawDx = touch.clientX - t.lastX;
    const rawDy = touch.clientY - t.lastY;
    t.lastX = touch.clientX;
    t.lastY = touch.clientY;

    if (Math.hypot(touch.clientX - t.startX, touch.clientY - t.startY) > 6) {
      t.moved = true;
    }

    const speed = Math.hypot(rawDx, rawDy);
    const accel = speed > 12 ? 1.45 : speed > 5 ? 1.15 : 0.95;
    queueMouseMove(rawDx * sensitivity * accel, rawDy * sensitivity * accel);
  };

  const handlePadTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const t = padTouchRef.current;
    if (t.twoFinger && e.touches.length === 0) {
      if (!t.twoFingerMoved && Date.now() - t.startTime < 260) {
        sendInput({ type: 'input:mouse-click', button: 'right' });
      }
      t.twoFinger = false;
      return;
    }
    if (e.touches.length === 0 && !t.moved && !t.twoFinger && Date.now() - t.startTime < 230) {
      sendInput({ type: 'input:mouse-click', button: 'left' });
    }
  };

  // Mouse pointer fallback for testing trackpad with desktop mouse
  const mousePadDragging = useRef<{ active: boolean; lastX: number; lastY: number; moved: boolean }>({
    active: false,
    lastX: 0,
    lastY: 0,
    moved: false,
  });

  // Direct Screen Touch / Tap Control
  const computeNormalizedCoord = (el: HTMLElement, clientX: number, clientY: number) => {
    const rect = el.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const y = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
    return { x, y };
  };

  const handleScreenPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!directTouchEnabled) return;
    const target = e.currentTarget;
    const st = screenTouchRef.current;
    st.startX = e.clientX;
    st.startY = e.clientY;
    st.startTime = Date.now();
    st.longPressed = false;
    if (st.longPressTimer) window.clearTimeout(st.longPressTimer);

    const { x, y } = computeNormalizedCoord(target, e.clientX, e.clientY);
    sendInput({ type: 'input:mouse-abs', x, y });

    st.longPressTimer = window.setTimeout(() => {
      st.longPressed = true;
      sendInput({ type: 'input:mouse-click', button: 'right', x, y });
    }, 450);
  };

  const handleScreenPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!directTouchEnabled || e.buttons === 0) return;
    const st = screenTouchRef.current;
    if (Math.hypot(e.clientX - st.startX, e.clientY - st.startY) > 10 && st.longPressTimer) {
      window.clearTimeout(st.longPressTimer);
      st.longPressTimer = null;
    }
    const { x, y } = computeNormalizedCoord(e.currentTarget, e.clientX, e.clientY);
    sendInput({ type: 'input:mouse-abs', x, y });
  };

  const handleScreenPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!directTouchEnabled) return;
    const st = screenTouchRef.current;
    if (st.longPressTimer) {
      window.clearTimeout(st.longPressTimer);
      st.longPressTimer = null;
    }
    if (st.longPressed) return;
    if (Math.hypot(e.clientX - st.startX, e.clientY - st.startY) < 12 && Date.now() - st.startTime < 350) {
      const now = Date.now();
      const isDouble = now - st.lastTapTime < 280;
      st.lastTapTime = now;
      const { x, y } = computeNormalizedCoord(e.currentTarget, e.clientX, e.clientY);
      sendInput({ type: 'input:mouse-click', button: 'left', double: isDouble, x, y });
    }
  };

  // Mobile keyboard live diffing
  const handleKeyboardChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.value;
    const prev = prevKbRef.current;

    let prefix = 0;
    while (prefix < prev.length && prefix < next.length && prev[prefix] === next[prefix]) {
      prefix += 1;
    }
    const deletes = prev.length - prefix;
    const inserted = next.slice(prefix);

    for (let i = 0; i < deletes; i++) {
      sendInput({ type: 'input:key', key: 'Backspace' });
    }
    if (inserted.length > 0) {
      sendInput({ type: 'input:text', text: inserted });
    }

    prevKbRef.current = next;
    setKbValue(next);
  };

  const handleKeyboardKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      sendInput({ type: 'input:key', key: 'Enter' });
      prevKbRef.current = '';
      setKbValue('');
    } else if (e.key === 'Backspace' && kbValue.length === 0) {
      e.preventDefault();
      sendInput({ type: 'input:key', key: 'Backspace' });
    }
  };

  const openNativeKeyboard = () => {
    setShowKeyboardBar(true);
    window.setTimeout(() => {
      kbInputRef.current?.focus();
    }, 30);
  };

  const toggleDragLock = () => {
    if (dragLocked) {
      sendInput({ type: 'input:mouse-up', button: 'left' });
      setDragLocked(false);
    } else {
      sendInput({ type: 'input:mouse-down', button: 'left' });
      setDragLocked(true);
    }
  };

  const sendKey = (key: SpecialKey) => sendInput({ type: 'input:key', key });
  const sendShortcut = (shortcut: ShortcutId) => {
    sendInput({ type: 'input:shortcut', shortcut });
    setShowShortcutsSheet(false);
  };

  const clickButton = (button: MouseButton) => {
    sendInput({ type: 'input:mouse-click', button });
  };

  // Pairing Screen (Before Connection)
  if (!connected) {
    return (
      <main className="mx-auto flex min-h-[calc(100vh-68px)] max-w-6xl items-center justify-center px-4 py-8 sm:px-6">
        <div className="grid w-full items-center gap-8 lg:grid-cols-[minmax(0,1fr)_420px]">
          <div className="hidden lg:block space-y-4 pr-6">
            <p className="text-xs font-medium text-[#EF4444]">Mobile Remote Controller</p>
            <h1 className="font-display text-3xl font-bold tracking-tight text-[#F5F5F6] text-balance">
              Control your PC screen, mouse, and keyboard from your phone
            </h1>
            <p className="max-w-lg text-sm leading-relaxed text-[#A1A1AA]">
              Open Luna on your PC to generate a 6-character pairing code or QR code. Enter it here to mirror your display and steer the pointer with zero clutter.
            </p>
          </div>

          <div className="rounded-2xl border border-white/[0.09] bg-[#0D0E12] p-6 sm:p-7">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Smartphone className="h-5 w-5 text-[#EF4444]" />
                <h2 className="font-display text-xl font-bold text-[#F5F5F6]">Connect to Your PC</h2>
              </div>
              <PWAInstallButton />
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[#A1A1AA]">
              Type the 6-character code from your PC screen, or scan the QR code with your phone camera.
            </p>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                connectToPc(code, pin);
              }}
              className="mt-6 space-y-4"
            >
              <div>
                <label htmlFor="pairing-code" className="block text-xs font-medium text-[#D1D5DB]">
                  Pairing Code
                </label>
                <input
                  id="pairing-code"
                  type="text"
                  autoCapitalize="characters"
                  autoComplete="off"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                  placeholder="A4K9M2"
                  className="mt-2 h-14 w-full rounded-xl border border-white/[0.12] bg-[#050507] px-4 text-center font-mono-tabular text-2xl font-bold tracking-[0.25em] text-white placeholder:text-[#4B5563] focus:border-[#DC2626] focus:outline-none"
                />
              </div>

              {(needsPin || pin.length > 0) && (
                <div>
                  <label htmlFor="pairing-pin" className="block text-xs font-medium text-[#D1D5DB]">
                    PC Security PIN
                  </label>
                  <div className="relative mt-2">
                    <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]" />
                    <input
                      id="pairing-pin"
                      type="password"
                      inputMode="numeric"
                      maxLength={8}
                      value={pin}
                      onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                      placeholder="Enter 4-8 digit PIN"
                      className="h-12 w-full rounded-xl border border-white/[0.12] bg-[#050507] pl-10 pr-4 font-mono-tabular text-base text-white placeholder:text-[#4B5563] focus:border-[#DC2626] focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {errorMsg && (
                <p className="rounded-lg border border-[#DC2626]/40 bg-[#DC2626]/10 px-3.5 py-2.5 text-xs text-[#FCA5A5]">
                  {errorMsg}
                </p>
              )}

              <button
                type="submit"
                disabled={connecting || code.length !== 6}
                className="h-12 w-full rounded-xl bg-[#DC2626] text-sm font-semibold text-white transition-colors hover:bg-[#B91C1C] active:scale-[0.99] disabled:opacity-45"
              >
                {connecting ? 'Connecting...' : 'Connect to PC'}
              </button>
            </form>
          </div>
        </div>
      </main>
    );
  }

  // Connected Remote Control Workspace
  return (
    <div className="flex h-[100dvh] flex-col bg-[#050507] overflow-hidden select-none">
      {/* Compact Top Control Bar (<= 48px, well within 15% mobile sticky cap) */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-white/[0.09] bg-[#0D0E12] px-2.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={disconnect}
            aria-label="Disconnect from PC"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[#A1A1AA] hover:bg-white/[0.06] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <p className="truncate font-mono-tabular text-xs font-semibold text-white">
              {status?.code || code}
            </p>
            <p className="truncate text-[10px] text-[#A1A1AA]">
              {status?.hostOnline ? (status.agentOnline ? 'OS Control' : 'Browser Mode') : 'Host Offline'}
            </p>
          </div>
        </div>

        {/* Layout Mode Segmented Tabs */}
        <div className="flex items-center rounded-lg bg-[#050507] p-0.5">
          {(['split', 'screen', 'pad'] as RemoteLayoutMode[]).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setLayoutMode(mode)}
              className={`min-h-[34px] rounded-md px-2.5 text-[11px] font-semibold capitalize transition-colors whitespace-nowrap shrink-0 ${
                layoutMode === mode ? 'bg-[#DC2626] text-white' : 'text-[#A1A1AA] hover:text-white'
              }`}
            >
              {mode === 'pad' ? 'Trackpad' : mode}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={openNativeKeyboard}
            aria-label="Open phone keyboard"
            className={`flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg transition-colors ${
              showKeyboardBar ? 'text-[#EF4444]' : 'text-[#D1D5DB] hover:bg-white/[0.06]'
            }`}
          >
            <Keyboard className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setShowShortcutsSheet((s) => !s)}
            aria-label="Open shortcuts and sensitivity settings"
            className={`flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg transition-colors ${
              showShortcutsSheet ? 'text-[#EF4444]' : 'text-[#D1D5DB] hover:bg-white/[0.06]'
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Live Keyboard Capture Input Bar (appears when Keyboard button is tapped) */}
      {showKeyboardBar && (
        <div className="flex shrink-0 items-center gap-2 border-b border-white/[0.09] bg-[#0D0E12] px-3 py-2">
          <input
            ref={kbInputRef}
            type="text"
            value={kbValue}
            onChange={handleKeyboardChange}
            onKeyDown={handleKeyboardKeyDown}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="Type here to send keys live to your PC..."
            className="h-10 flex-1 rounded-lg border border-white/[0.12] bg-[#050507] px-3 text-sm text-white placeholder:text-[#6B7280] focus:border-[#DC2626] focus:outline-none"
          />
          <button
            type="button"
            onClick={() => {
              sendKey('Enter');
              prevKbRef.current = '';
              setKbValue('');
            }}
            aria-label="Send Enter key"
            className="flex min-h-[40px] min-w-[44px] items-center justify-center rounded-lg bg-[#DC2626] text-white"
          >
            <CornerDownLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setShowKeyboardBar(false)}
            aria-label="Close keyboard bar"
            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-[#A1A1AA] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Live PC Screen Viewport */}
      {layoutMode !== 'pad' && (
        <div
          className={`relative w-full bg-[#030304] overflow-hidden touch-none ${
            layoutMode === 'screen' ? 'flex-1' : 'h-[36vh] min-h-[190px] max-h-[340px] shrink-0 border-b border-white/[0.08]'
          }`}
          onPointerDown={handleScreenPointerDown}
          onPointerMove={handleScreenPointerMove}
          onPointerUp={handleScreenPointerUp}
        >
          <video
            ref={videoRef}
            muted
            playsInline
            autoPlay
            className={`h-full w-full object-contain ${hasVideoTrack ? 'block' : 'hidden'}`}
          />

          {!hasVideoTrack && fallbackFrameUrl && (
            <img
              src={fallbackFrameUrl}
              alt="Live PC Screen"
              referrerPolicy="no-referrer"
              className="h-full w-full object-contain"
            />
          )}

          {!hasVideoTrack && !fallbackFrameUrl && (
            <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center">
              <Monitor className="h-7 w-7 text-[#4B5563]" />
              <p className="mt-2.5 text-sm font-medium text-[#D1D5DB]">
                {status?.screenSharing
                  ? `Connecting video stream (${rtcStatus})...`
                  : 'PC screen sharing is not started yet'}
              </p>
              <p className="mt-1 max-w-xs text-xs text-[#9CA3AF]">
                {status?.screenSharing
                  ? 'If video does not appear, toggle Compatibility Stream on the PC host.'
                  : 'Click "Share PC Screen" on your computer, or use the trackpad below right away.'}
              </p>
            </div>
          )}

          {/* Direct Tap Toggle Corner Control */}
          {(hasVideoTrack || fallbackFrameUrl) && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => setDirectTouchEnabled((v) => !v)}
              className="absolute bottom-2.5 right-2.5 flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/[0.15] bg-black/70 px-2.5 py-1.5 text-[11px] font-medium text-white backdrop-blur-sm"
            >
              <MousePointerClick className="h-3.5 w-3.5 text-[#EF4444]" />
              {directTouchEnabled ? 'Direct Tap: On' : 'Direct Tap: Off'}
            </button>
          )}
        </div>
      )}

      {/* Precision Trackpad & Natural Thumb Zone Mouse + Key Bar */}
      {layoutMode !== 'screen' && (
        <div className="flex flex-1 flex-col justify-between overflow-hidden pb-safe">
          {/* Trackpad + Right-Edge Scroll Strip */}
          <div className="relative flex flex-1 min-h-0 p-2.5 gap-2">
            <div
              onTouchStart={handlePadTouchStart}
              onTouchMove={handlePadTouchMove}
              onTouchEnd={handlePadTouchEnd}
              onPointerDown={(e) => {
                if (e.pointerType === 'touch') return;
                mousePadDragging.current = {
                  active: true,
                  lastX: e.clientX,
                  lastY: e.clientY,
                  moved: false,
                };
              }}
              onPointerMove={(e) => {
                if (e.pointerType === 'touch' || !mousePadDragging.current.active) return;
                const dx = e.clientX - mousePadDragging.current.lastX;
                const dy = e.clientY - mousePadDragging.current.lastY;
                mousePadDragging.current.lastX = e.clientX;
                mousePadDragging.current.lastY = e.clientY;
                if (Math.abs(dx) > 1 || Math.abs(dy) > 1) mousePadDragging.current.moved = true;
                queueMouseMove(dx * sensitivity, dy * sensitivity);
              }}
              onPointerUp={(e) => {
                if (e.pointerType === 'touch') return;
                if (mousePadDragging.current.active && !mousePadDragging.current.moved) {
                  clickButton('left');
                }
                mousePadDragging.current.active = false;
              }}
              className="trackpad-surface relative flex-1 rounded-2xl border border-white/[0.08] touch-none flex items-center justify-center"
            >
              <span className="pointer-events-none text-xs font-medium text-[#4B5563]">
                Slide to move · Tap to click · 2-finger tap right-click
              </span>
            </div>

            {/* Dedicated Vertical Scroll Strip */}
            <div
              onTouchStart={(e) => {
                scrollStripLastY.current = e.touches[0].clientY;
              }}
              onTouchMove={(e) => {
                const y = e.touches[0].clientY;
                if (scrollStripLastY.current !== null) {
                  const dy = y - scrollStripLastY.current;
                  sendInput({ type: 'input:scroll', dx: 0, dy: Math.round(-dy * 2.8) });
                }
                scrollStripLastY.current = y;
              }}
              onTouchEnd={() => {
                scrollStripLastY.current = null;
              }}
              className="flex w-11 shrink-0 flex-col items-center justify-between rounded-2xl border border-white/[0.09] bg-[#0D0E12] py-4 text-[#71717A] touch-none"
            >
              <ArrowUp className="h-3.5 w-3.5" />
              <span className="text-[10px] font-medium tracking-wider [writing-mode:vertical-rl]">
                SCROLL
              </span>
              <ArrowDown className="h-3.5 w-3.5" />
            </div>
          </div>

          {/* Quick Special Keys Strip */}
          <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto px-2.5 pb-2">
            <button
              type="button"
              onClick={() => sendKey('Escape')}
              className="min-h-[40px] shrink-0 rounded-lg border border-white/[0.09] bg-[#0D0E12] px-3 text-xs font-medium text-[#D1D5DB] active:bg-[#241316]"
            >
              Esc
            </button>
            <button
              type="button"
              onClick={() => sendKey('Tab')}
              className="min-h-[40px] shrink-0 rounded-lg border border-white/[0.09] bg-[#0D0E12] px-3 text-xs font-medium text-[#D1D5DB] active:bg-[#241316]"
            >
              Tab
            </button>
            <button
              type="button"
              onClick={() => sendKey('Meta')}
              className="min-h-[40px] shrink-0 rounded-lg border border-white/[0.09] bg-[#0D0E12] px-3 text-xs font-medium text-[#D1D5DB] active:bg-[#241316]"
            >
              Win
            </button>
            <button
              type="button"
              onClick={() => sendKey('ArrowLeft')}
              aria-label="Arrow Left"
              className="flex min-h-[40px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-white/[0.09] bg-[#0D0E12] text-[#D1D5DB] active:bg-[#241316]"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => sendKey('ArrowUp')}
              aria-label="Arrow Up"
              className="flex min-h-[40px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-white/[0.09] bg-[#0D0E12] text-[#D1D5DB] active:bg-[#241316]"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => sendKey('ArrowDown')}
              aria-label="Arrow Down"
              className="flex min-h-[40px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-white/[0.09] bg-[#0D0E12] text-[#D1D5DB] active:bg-[#241316]"
            >
              <ArrowDown className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => sendKey('ArrowRight')}
              aria-label="Arrow Right"
              className="flex min-h-[40px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-white/[0.09] bg-[#0D0E12] text-[#D1D5DB] active:bg-[#241316]"
            >
              <ArrowRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => sendKey('Backspace')}
              aria-label="Backspace"
              className="flex min-h-[40px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-white/[0.09] bg-[#0D0E12] text-[#D1D5DB] active:bg-[#241316]"
            >
              <Delete className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => sendKey('Enter')}
              className="min-h-[40px] shrink-0 rounded-lg border border-white/[0.09] bg-[#0D0E12] px-3 text-xs font-medium text-[#D1D5DB] active:bg-[#241316]"
            >
              Enter
            </button>
          </div>

          {/* Primary Thumb-Zone Mouse Buttons */}
          <div className="grid shrink-0 grid-cols-3 gap-2 px-2.5 pb-2.5">
            <button
              type="button"
              onClick={() => clickButton('left')}
              className="h-12 rounded-xl border border-white/[0.1] bg-[#121318] text-xs font-semibold text-white active:bg-[#DC2626]"
            >
              Left Click
            </button>
            <button
              type="button"
              onClick={toggleDragLock}
              className={`h-12 rounded-xl border text-xs font-semibold transition-colors ${
                dragLocked
                  ? 'border-[#EF4444] bg-[#DC2626] text-white'
                  : 'border-white/[0.1] bg-[#0D0E12] text-[#D1D5DB] active:bg-[#241316]'
              }`}
            >
              {dragLocked ? 'Dragging...' : 'Drag Lock'}
            </button>
            <button
              type="button"
              onClick={() => clickButton('right')}
              className="h-12 rounded-xl border border-white/[0.1] bg-[#121318] text-xs font-semibold text-white active:bg-[#DC2626]"
            >
              Right Click
            </button>
          </div>
        </div>
      )}

      {/* Bottom Sheet for Shortcuts, Media Controls & Sensitivity */}
      {showShortcutsSheet && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-xs"
          onClick={() => setShowShortcutsSheet(false)}
        >
          <div
            className="w-full max-w-lg rounded-t-3xl border-t border-white/[0.12] bg-[#0D0E12] p-5 pb-8"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-white/[0.18]" />

            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-base font-bold text-white">Shortcuts & Controls</h3>
              <button
                type="button"
                onClick={() => setShowShortcutsSheet(false)}
                className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-[#A1A1AA] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mb-5">
              <div className="flex items-center justify-between text-xs text-[#D1D5DB]">
                <span>Trackpad Sensitivity</span>
                <span className="font-mono-tabular">{sensitivity.toFixed(1)}×</span>
              </div>
              <input
                type="range"
                min={0.6}
                max={2.6}
                step={0.1}
                value={sensitivity}
                onChange={(e) => setSensitivity(Number(e.target.value))}
                className="mt-2 w-full accent-[#DC2626]"
              />
            </div>

            <div className="grid grid-cols-3 gap-2 mb-4">
              <button
                type="button"
                onClick={() => sendKey('VolumeMute')}
                className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#050507] text-xs font-medium text-white"
              >
                <VolumeX className="h-3.5 w-3.5" />
                Mute
              </button>
              <button
                type="button"
                onClick={() => sendKey('MediaPlayPause')}
                className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#050507] text-xs font-medium text-white"
              >
                <Play className="h-3.5 w-3.5" />
                Play/Pause
              </button>
              <button
                type="button"
                onClick={() => sendKey('VolumeUp')}
                className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#050507] text-xs font-medium text-white"
              >
                <Volume2 className="h-3.5 w-3.5" />
                Vol +
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  sendKey('Meta');
                  setShowShortcutsSheet(false);
                }}
                className="flex min-h-[44px] items-center gap-2 rounded-xl border border-white/[0.1] bg-[#050507] px-3 text-xs font-medium text-[#E5E7EB] active:bg-[#241316]"
              >
                <Monitor className="h-3.5 w-3.5 text-[#EF4444] shrink-0" />
                <span className="truncate">PC Start Menu</span>
              </button>
              {[
                { id: 'copy' as ShortcutId, label: 'Copy (Ctrl+C)', icon: Clipboard },
                { id: 'paste' as ShortcutId, label: 'Paste (Ctrl+V)', icon: Clipboard },
                { id: 'altTab' as ShortcutId, label: 'Switch App (Alt+Tab)', icon: Maximize2 },
                { id: 'showDesktop' as ShortcutId, label: 'Show Desktop', icon: Monitor },
                { id: 'undo' as ShortcutId, label: 'Undo (Ctrl+Z)', icon: Command },
                { id: 'refresh' as ShortcutId, label: 'Refresh (F5)', icon: Command },
              ].map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => sendShortcut(id)}
                  className="flex min-h-[44px] items-center gap-2 rounded-xl border border-white/[0.1] bg-[#050507] px-3 text-xs font-medium text-[#E5E7EB] active:bg-[#241316]"
                >
                  <Icon className="h-3.5 w-3.5 text-[#EF4444] shrink-0" />
                  <span className="truncate">{label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
