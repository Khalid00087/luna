# Luna — PC Remote Control & Screen Mirror

Control your PC screen, mouse, and keyboard directly from your phone over Wi-Fi or the web.

## Features

- **Live PC Screen Viewing:** Low-latency WebRTC screen streaming with automatic WebSocket relay fallback.
- **Phone Trackpad & Direct Screen Touch:** Relative touchpad movement, single/double tap to click, two-finger right-click and scroll, drag lock, and direct tap-on-screen mode.
- **Live Mobile Keyboard & Shortcuts:** Type directly from your phone's keyboard and trigger `Start Menu`, `Alt+Tab`, `Copy`, `Paste`, `Undo`, `Refresh`, and media volume keys.
- **Desktop App Experience:** Installable as a standalone desktop/mobile app (PWA) or launched directly as a native-style PC app window via `start-luna.bat` / `start-luna.sh`.
- **Optional Security PIN:** Lock pairing rooms with a 4–8 digit PIN.

## Run as a Local PC App (Home Wi-Fi)

Requirements: [Node.js 22+](https://nodejs.org/)

### Windows (One-Click Desktop Window)
Double-click `start-luna.bat` (or run it from Command Prompt):
- Installs dependencies and builds the app automatically on first launch.
- Starts the local Luna server on `http://localhost:3000`.
- Opens Luna in a standalone app window (via Edge or Chrome `--app` mode).

### macOS / Linux
```bash
chmod +x start-luna.sh
./start-luna.sh
```

### Manual Commands
```bash
npm install
npm run build
NODE_ENV=production npm start
```

Then open `http://<YOUR-PC-LOCAL-IP>:3000` on your phone browser (or scan the QR code shown in Luna) while both devices are on the same Wi-Fi.

## Enable Full OS Mouse & Keyboard Control

Browsers restrict web pages from moving your OS cursor outside the browser tab. To let your phone control your entire desktop:

1. Open **OS Agent** in Luna on your PC.
2. Copy and run the one-line PowerShell command (Windows, zero extra installs) or Python command (`pip install websockets pynput` on macOS/Linux).
