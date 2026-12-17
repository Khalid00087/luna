import React, { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Copy,
  KeyRound,
  Lock,
  Monitor,
  MousePointer2,
  RefreshCw,
  Share2,
  Smartphone,
  Terminal,
  Video,
  VideoOff,
} from 'lucide-react';
import { RTC_ICE_SERVERS, getWebSocketUrl } from '../lib/rtcConfig';
import { PWAInstallButton } from './PWAInstallButton';
import type { RemoteInputEvent, RoomStatus, ServerToClientMessage } from '../types/remote';

interface PcHostViewProps {
  onOpenAgentSetup: () => void;
  onSessionReady: (info: { code: string | null; agentToken: string | null; agentOnline: boolean }) => void;
  shareTriggerCount: number;
  onSharingStateChange: (sharing: boolean) => void;
}

interface EventLogEntry {
  id: number;
  summary: string;
  time: string;
}

export const PcHostView: React.FC<PcHostViewProps> = ({
  onOpenAgentSetup,
  onSessionReady,
  shareTriggerCount,
  onSharingStateChange,
}) => {
  const [wsConnected, setWsConnected] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [agentToken, setAgentToken] = useState<string | null>(null);
  const [status, setStatus] = useState<RoomStatus | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  const [pinInput, setPinInput] = useState('');
  const [pinSaved, setPinSaved] = useState(false);

  const [sharing, setSharing] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [compatibilityStream, setCompatibilityStream] = useState(false);
  const [rtcState, setRtcState] = useState<string>('idle');

  // Virtual cursor & interactive browser sandbox state
  const [cursorPos, setCursorPos] = useState({ x: 0.5, y: 0.5 });
  const [clickPulse, setClickPulse] = useState(false);
  const [sandboxCount, setSandboxCount] = useState(0);
  const [sandboxText, setSandboxText] = useState('');
  const [eventLog, setEventLog] = useState<EventLogEntry[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const preferredCodeRef = useRef<string | null>(null);
  const sandboxAreaRef = useRef<HTMLDivElement | null>(null);
  const sandboxButtonRef = useRef<HTMLButtonElement | null>(null);
  const sandboxInputRef = useRef<HTMLTextAreaElement | null>(null);
  const logCounterRef = useRef(0);

  const pushLog = useCallback((summary: string) => {
    logCounterRef.current += 1;
    const now = new Date();
    const time = now.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
    setEventLog((prev) => [{ id: logCounterRef.current, summary, time }, ...prev.slice(0, 5)]);
  }, []);

  const sendWs = useCallback((payload: unknown) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  const closePeerConnection = useCallback(() => {
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
    setRtcState('idle');
  }, []);

  const createAndSendOffer = useCallback(async () => {
    const stream = streamRef.current;
    if (!stream || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;

    closePeerConnection();
    const pc = new RTCPeerConnection({ iceServers: RTC_ICE_SERVERS });
    pcRef.current = pc;

    stream.getTracks().forEach((track) => {
      pc.addTrack(track, stream);
    });

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        sendWs({ type: 'rtc:ice', candidate: event.candidate.toJSON() });
      }
    };

    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      setRtcState(state);
      if (state === 'failed') {
        setCompatibilityStream(true);
      }
    };

    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      sendWs({ type: 'rtc:offer', sdp: offer });
      setRtcState('offering');
    } catch {
      setCompatibilityStream(true);
    }
  }, [closePeerConnection, sendWs]);

  const stopScreenShare = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    closePeerConnection();
    setSharing(false);
    onSharingStateChange(false);
    sendWs({ type: 'host:screen-state', sharing: false });
  }, [closePeerConnection, onSharingStateChange, sendWs]);

  const startScreenShare = useCallback(async () => {
    setShareError(null);
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setShareError('Screen capture is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 30, max: 60 },
        },
        audio: false,
      });
      streamRef.current = stream;

      const track = stream.getVideoTracks()[0];
      const settings = track.getSettings();
      const width = settings.width || 1920;
      const height = settings.height || 1080;

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        void videoRef.current.play().catch(() => undefined);
      }

      track.onended = () => {
        stopScreenShare();
      };

      setSharing(true);
      onSharingStateChange(true);
      sendWs({ type: 'host:screen-state', sharing: true, width, height });

      if (status?.phoneOnline) {
        void createAndSendOffer();
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Screen sharing was cancelled.';
      setShareError(message.includes('Permission') ? 'Screen share permission was dismissed.' : message);
    }
  }, [createAndSendOffer, onSharingStateChange, sendWs, status?.phoneOnline, stopScreenShare]);

  // Respond to TopBar primary CTA
  const lastTriggerRef = useRef(shareTriggerCount);
  useEffect(() => {
    if (shareTriggerCount !== lastTriggerRef.current) {
      lastTriggerRef.current = shareTriggerCount;
      if (sharing) {
        stopScreenShare();
      } else {
        void startScreenShare();
      }
    }
  }, [shareTriggerCount, sharing, startScreenShare, stopScreenShare]);

  // Handle virtual sandbox feedback for incoming remote input events
  const handleIncomingInput = useCallback(
    (ev: RemoteInputEvent) => {
      if (ev.type === 'input:mouse-move') {
        setCursorPos((prev) => ({
          x: Math.max(0, Math.min(1, prev.x + ev.dx / 1280)),
          y: Math.max(0, Math.min(1, prev.y + ev.dy / 720)),
        }));
        return;
      }
      if (ev.type === 'input:mouse-abs') {
        setCursorPos({ x: ev.x, y: ev.y });
        return;
      }
      if (ev.type === 'input:mouse-click') {
        const nextPos = typeof ev.x === 'number' && typeof ev.y === 'number' ? { x: ev.x, y: ev.y } : cursorPos;
        if (typeof ev.x === 'number' && typeof ev.y === 'number') {
          setCursorPos(nextPos);
        }
        setClickPulse(true);
        setTimeout(() => setClickPulse(false), 160);
        pushLog(`${ev.double ? 'Double ' : ''}${ev.button} click`);

        // Interact with local browser sandbox controls if cursor lands on them
        const area = sandboxAreaRef.current;
        if (area && ev.button === 'left') {
          const rect = area.getBoundingClientRect();
          const clientX = rect.left + nextPos.x * rect.width;
          const clientY = rect.top + nextPos.y * rect.height;

          const btn = sandboxButtonRef.current?.getBoundingClientRect();
          if (btn && clientX >= btn.left && clientX <= btn.right && clientY >= btn.top && clientY <= btn.bottom) {
            setSandboxCount((c) => c + 1);
          }
          const inp = sandboxInputRef.current?.getBoundingClientRect();
          if (inp && clientX >= inp.left && clientX <= inp.right && clientY >= inp.top && clientY <= inp.bottom) {
            sandboxInputRef.current?.focus();
          }
        }
        return;
      }
      if (ev.type === 'input:scroll') {
        pushLog(`Scroll ${Math.round(ev.dy)}`);
        if (sandboxInputRef.current) {
          sandboxInputRef.current.scrollTop += ev.dy * 0.6;
        }
        return;
      }
      if (ev.type === 'input:text') {
        pushLog(`Typed "${ev.text.slice(0, 18)}"`);
        setSandboxText((prev) => (prev + ev.text).slice(-600));
        return;
      }
      if (ev.type === 'input:key') {
        pushLog(`Key ${ev.key}`);
        if (ev.key === 'Backspace') {
          setSandboxText((prev) => prev.slice(0, -1));
        } else if (ev.key === 'Enter') {
          setSandboxText((prev) => prev + '\n');
        } else if (ev.key === 'Space') {
          setSandboxText((prev) => prev + ' ');
        }
        return;
      }
      if (ev.type === 'input:shortcut') {
        pushLog(`Shortcut ${ev.shortcut}`);
      }
    },
    [cursorPos, pushLog],
  );

  const handleIncomingInputRef = useRef(handleIncomingInput);
  handleIncomingInputRef.current = handleIncomingInput;

  // WebSocket signaling lifecycle
  useEffect(() => {
    let active = true;
    let reconnectTimer: number | null = null;

    const connect = () => {
      if (!active) return;
      const ws = new WebSocket(getWebSocketUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        if (!active) return;
        setWsConnected(true);
        ws.send(
          JSON.stringify({
            type: 'host:create',
            preferredCode: preferredCodeRef.current || undefined,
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

        if (msg.type === 'host:created') {
          preferredCodeRef.current = msg.code;
          setCode(msg.code);
          setAgentToken(msg.agentToken);
          setStatus(msg.status);
          onSessionReady({
            code: msg.code,
            agentToken: msg.agentToken,
            agentOnline: msg.status.agentOnline,
          });
          return;
        }

        if (msg.type === 'room:status') {
          setStatus(msg.status);
          onSessionReady({
            code: msg.status.code,
            agentToken: agentToken,
            agentOnline: msg.status.agentOnline,
          });
          if (msg.status.phoneOnline && streamRef.current && !pcRef.current) {
            void createAndSendOffer();
          }
          if (!msg.status.phoneOnline && pcRef.current) {
            closePeerConnection();
          }
          return;
        }

        if (msg.type === 'rtc:request-offer') {
          if (streamRef.current) {
            void createAndSendOffer();
          }
          return;
        }

        if (msg.type === 'rtc:answer' && pcRef.current) {
          try {
            await pcRef.current.setRemoteDescription(new RTCSessionDescription(msg.sdp));
            setRtcState('connected');
          } catch {
            setCompatibilityStream(true);
          }
          return;
        }

        if (msg.type === 'rtc:ice' && pcRef.current) {
          try {
            await pcRef.current.addIceCandidate(new RTCIceCandidate(msg.candidate));
          } catch {
            // Ignore late ICE candidates
          }
          return;
        }

        if (msg.type.startsWith('input:')) {
          handleIncomingInputRef.current(msg as RemoteInputEvent);
        }
      };

      ws.onclose = () => {
        if (!active) return;
        setWsConnected(false);
        reconnectTimer = window.setTimeout(connect, 2000);
      };
    };

    connect();

    return () => {
      active = false;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      wsRef.current?.close();
      stopScreenShare();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Compatibility JPEG frame fallback stream when enabled or if WebRTC NAT traversal fails
  useEffect(() => {
    if (!sharing || !compatibilityStream || !status?.phoneOnline) return;
    const video = videoRef.current;
    if (!video) return;

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const interval = window.setInterval(() => {
      if (!video.videoWidth || !video.videoHeight) return;
      const maxW = 1280;
      const scale = Math.min(1, maxW / video.videoWidth);
      const w = Math.round(video.videoWidth * scale);
      const h = Math.round(video.videoHeight * scale);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      ctx.drawImage(video, 0, 0, w, h);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.62);
      sendWs({ type: 'rtc:frame', dataUrl, width: video.videoWidth, height: video.videoHeight });
    }, 95);

    return () => window.clearInterval(interval);
  }, [compatibilityStream, sendWs, sharing, status?.phoneOnline]);

  // Generate QR code whenever pairing code updates
  const pairUrl = code ? `${window.location.origin}/?connect=${code}` : '';
  useEffect(() => {
    if (!pairUrl) return;
    QRCode.toDataURL(pairUrl, {
      width: 200,
      margin: 1,
      color: { dark: '#0B0D11', light: '#FFFFFF' },
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [pairUrl]);

  const handleCopyCode = async () => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Ignore clipboard error
    }
  };

  const handleCopyLink = async () => {
    if (!pairUrl) return;
    try {
      await navigator.clipboard.writeText(pairUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      // Ignore clipboard error
    }
  };

  const handleSavePin = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = pinInput.replace(/\D/g, '').slice(0, 8);
    if (cleaned.length > 0 && cleaned.length < 4) return;
    sendWs({ type: 'host:update-pin', pin: cleaned });
    setPinInput(cleaned);
    setPinSaved(true);
    setTimeout(() => setPinSaved(false), 1800);
  };

  const handleRotateCode = () => {
    preferredCodeRef.current = null;
    sendWs({ type: 'host:create' });
  };

  return (
    <main className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 lg:py-8">
      <div className="mb-6 flex flex-col gap-3 border-b border-white/[0.08] pb-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#F4F5F7] sm:text-3xl text-balance">
            PC Host Console
          </h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#9CA3AF]">
            <span>{wsConnected ? 'Relay server connected' : 'Connecting to relay...'}</span>
            <span aria-hidden="true">·</span>
            <span>{status?.phoneOnline ? 'Phone paired' : 'Waiting for phone'}</span>
            <span aria-hidden="true">·</span>
            <span>{status?.agentOnline ? 'OS agent active' : 'Browser preview mode'}</span>
            {sharing && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono-tabular text-[#16A34A]">
                  {status?.screenWidth || 1920}×{status?.screenHeight || 1080} live
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setCompatibilityStream((v) => !v)}
            className={`rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors min-h-[40px] whitespace-nowrap shrink-0 ${
              compatibilityStream
                ? 'border-[#DC2626]/70 bg-[#DC2626]/15 text-[#FCA5A5]'
                : 'border-white/[0.1] bg-[#0D0E12] text-[#A1A1AA] hover:text-white'
            }`}
          >
            {compatibilityStream ? 'Compatibility Stream: On' : 'Compatibility Stream: Auto'}
          </button>

          <button
            type="button"
            onClick={onOpenAgentSetup}
            className="inline-flex items-center gap-2 rounded-lg border border-white/[0.12] bg-[#0D0E12] px-4 py-2 text-xs font-semibold text-[#F5F5F6] transition-colors hover:bg-[#191417] min-h-[40px] whitespace-nowrap shrink-0"
          >
            <Terminal className="h-3.5 w-3.5 text-[#EF4444]" />
            {status?.agentOnline ? 'OS Agent Connected' : 'Setup OS Mouse & Keyboard'}
          </button>

          <PWAInstallButton />
        </div>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        {/* Dominant Viewport Anchor: Live Screen Broadcast & Virtual Cursor Sandbox */}
        <section className="rounded-xl border border-white/[0.09] bg-[#0D0E12] overflow-hidden">
          <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-3.5">
            <div className="flex items-center gap-2.5 text-sm font-semibold text-[#F5F5F6]">
              <Monitor className="h-4 w-4 text-[#A1A1AA]" />
              <span>{sharing ? 'Live Shared Display' : 'Screen Preview & Remote Cursor Test Area'}</span>
            </div>

            <div className="flex items-center gap-3">
              {sharing && (
                <span className="font-mono-tabular text-xs text-[#A1A1AA]">
                  Stream: {compatibilityStream ? 'WS Relay' : rtcState}
                </span>
              )}
              <button
                type="button"
                onClick={sharing ? stopScreenShare : startScreenShare}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors min-h-[36px] whitespace-nowrap shrink-0 ${
                  sharing
                    ? 'border border-[#DC2626]/60 bg-[#1B0A0C] text-[#FCA5A5] hover:bg-[#2B1013]'
                    : 'bg-[#DC2626] text-white hover:bg-[#B91C1C]'
                }`}
              >
                {sharing ? <VideoOff className="h-3.5 w-3.5" /> : <Video className="h-3.5 w-3.5" />}
                {sharing ? 'Stop Sharing' : 'Share PC Screen'}
              </button>
            </div>
          </div>

          {shareError && (
            <div className="border-b border-[#DC2626]/30 bg-[#DC2626]/10 px-5 py-2.5 text-xs text-[#FCA5A5]">
              {shareError}
            </div>
          )}

          <div
            ref={sandboxAreaRef}
            className="relative aspect-video w-full bg-[#050507] overflow-hidden select-none"
          >
            <video
              ref={videoRef}
              muted
              playsInline
              autoPlay
              className={`h-full w-full object-contain ${sharing ? 'block' : 'hidden'}`}
            />

            {!sharing && (
              <div className="flex h-full w-full flex-col justify-between p-6 sm:p-8">
                <div className="max-w-xl">
                  <p className="text-xs font-medium text-[#EF4444]">Ready to broadcast</p>
                  <h2 className="mt-2 font-display text-xl font-semibold text-[#F5F5F6] sm:text-2xl">
                    Share your screen to see your PC on your phone
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-[#A1A1AA]">
                    Click <strong className="text-white font-medium">Share PC Screen</strong> above to pick your monitor or window. While you test, move your phone trackpad to steer the remote cursor below.
                  </p>
                </div>

                <div className="grid gap-4 sm:grid-cols-2 max-w-2xl">
                  <div className="rounded-lg border border-white/[0.09] bg-[#0D0E12]/90 p-4">
                    <p className="text-xs font-medium text-[#A1A1AA]">Click Test Target</p>
                    <div className="mt-3 flex items-center justify-between gap-3">
                      <button
                        ref={sandboxButtonRef}
                        type="button"
                        onClick={() => setSandboxCount((c) => c + 1)}
                        className="rounded-lg bg-[#DC2626] px-4 py-2 text-xs font-semibold text-white hover:bg-[#B91C1C] min-h-[40px]"
                      >
                        Tap From Phone
                      </button>
                      <span className="font-mono-tabular text-lg font-bold text-[#F5F5F6]">
                        {sandboxCount}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-lg border border-white/[0.09] bg-[#0D0E12]/90 p-4">
                    <p className="text-xs font-medium text-[#A1A1AA]">Keyboard Test Box</p>
                    <textarea
                      ref={sandboxInputRef}
                      value={sandboxText}
                      onChange={(e) => setSandboxText(e.target.value)}
                      placeholder="Type from phone keyboard..."
                      rows={2}
                      className="mt-2 w-full resize-none rounded-md border border-white/[0.09] bg-[#050507] px-3 py-2 text-xs text-[#F5F5F6] placeholder:text-[#6B7280] focus:border-[#DC2626] focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Live Remote Virtual Cursor Overlay */}
            <div
              style={{
                transform: `translate3d(${cursorPos.x * 100}%, ${cursorPos.y * 100}%, 0)`,
              }}
              className="pointer-events-none absolute inset-0 transition-transform duration-75 ease-out"
            >
              <div className="-translate-x-1 -translate-y-1 relative">
                <MousePointer2
                  className={`h-6 w-6 drop-shadow-[0_2px_6px_rgba(0,0,0,0.85)] transition-transform duration-100 ${
                    clickPulse ? 'scale-75 text-[#EF4444]' : 'scale-100 text-white'
                  }`}
                  fill={clickPulse ? '#DC2626' : '#050507'}
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-white/[0.07] px-5 py-3 text-xs text-[#9CA3AF]">
            <div className="flex items-center gap-3 font-mono-tabular">
              <span>
                Cursor {Math.round(cursorPos.x * 100)}%, {Math.round(cursorPos.y * 100)}%
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {eventLog[0] ? `Last input: ${eventLog[0].summary} (${eventLog[0].time})` : 'No phone input yet'}
              </span>
            </div>

            {!status?.agentOnline && (
              <button
                type="button"
                onClick={onOpenAgentSetup}
                className="font-medium text-[#F87171] hover:text-[#FCA5A5] transition-colors"
              >
                Need control outside this browser? Install OS Agent →
              </button>
            )}
          </div>
        </section>

        {/* Right Pairing & Security Column */}
        <aside className="rounded-xl border border-white/[0.09] bg-[#0D0E12] p-6 space-y-6">
          <div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#F5F5F6]">
                <Smartphone className="h-4 w-4 text-[#EF4444]" />
                <span>Pair Your Phone</span>
              </div>
              <button
                type="button"
                onClick={handleRotateCode}
                title="Generate new pairing code"
                className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-[#A1A1AA] hover:bg-white/[0.06] hover:text-white transition-colors"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                New code
              </button>
            </div>

            <div className="mt-4 flex items-center justify-between rounded-lg border border-white/[0.09] bg-[#050507] px-4 py-3.5">
              <div>
                <p className="text-xs text-[#A1A1AA]">Pairing Code</p>
                <p className="mt-0.5 font-mono-tabular text-2xl font-bold tracking-[0.18em] text-white">
                  {code || '------'}
                </p>
              </div>
              <button
                type="button"
                onClick={handleCopyCode}
                disabled={!code}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#0D0E12] px-3 py-2 text-xs font-medium text-[#F5F5F6] hover:bg-[#191417] min-h-[40px]"
              >
                {copiedCode ? <Check className="h-3.5 w-3.5 text-[#16A34A]" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedCode ? 'Copied' : 'Copy'}
              </button>
            </div>

            {qrDataUrl && (
              <div className="mt-4 flex items-center gap-4">
                <div className="shrink-0 rounded-lg bg-white p-2">
                  <img
                    src={qrDataUrl}
                    alt={`QR code for pairing code ${code}`}
                    referrerPolicy="no-referrer"
                    className="h-24 w-24 block"
                  />
                </div>
                <div className="min-w-0 space-y-2">
                  <p className="text-xs leading-relaxed text-[#A1A1AA]">
                    Scan with your phone camera to open the remote controller directly.
                  </p>
                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#F87171] hover:text-[#FCA5A5]"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    {copiedLink ? 'Direct link copied' : 'Copy phone link'}
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="border-t border-white/[0.07] pt-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#F5F5F6]">
              <Lock className="h-4 w-4 text-[#A1A1AA]" />
              <span>Optional PIN Lock</span>
            </div>
            <p className="mt-1 text-xs text-[#A1A1AA]">
              Require a 4–8 digit PIN before a phone can join this PC.
            </p>
            <form onSubmit={handleSavePin} className="mt-3 flex items-center gap-2">
              <div className="relative flex-1">
                <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6B7280]" />
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={8}
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ''))}
                  placeholder={status?.pinRequired ? 'PIN active (clear to remove)' : '4-8 digit PIN'}
                  className="w-full rounded-lg border border-white/[0.1] bg-[#050507] py-2 pl-8 pr-3 font-mono-tabular text-xs text-white placeholder:text-[#6B7280] focus:border-[#DC2626] focus:outline-none min-h-[40px]"
                />
              </div>
              <button
                type="submit"
                className="rounded-lg border border-white/[0.12] bg-[#191417] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#26191D] min-h-[40px] whitespace-nowrap shrink-0"
              >
                {pinSaved ? 'Saved' : pinInput ? 'Set PIN' : status?.pinRequired ? 'Clear' : 'Save'}
              </button>
            </form>
          </div>

          <div className="border-t border-white/[0.07] pt-5 space-y-3">
            <h3 className="text-sm font-semibold text-[#F4F5F7]">Connection Checklist</h3>
            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#9CA3AF]">Phone Controller</span>
                <span className={status?.phoneOnline ? 'font-medium text-[#16A34A]' : 'text-[#6B7280]'}>
                  {status?.phoneOnline ? 'Connected' : 'Not paired'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#9CA3AF]">Screen Video</span>
                <span className={sharing ? 'font-medium text-[#16A34A]' : 'text-[#6B7280]'}>
                  {sharing ? 'Broadcasting' : 'Idle'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#9CA3AF]">OS Mouse & Keyboard</span>
                <span className={status?.agentOnline ? 'font-medium text-[#16A34A]' : 'text-[#D97706]'}>
                  {status?.agentOnline ? 'Active on OS' : 'Browser only'}
                </span>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </main>
  );
};
