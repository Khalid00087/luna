import React, { useState } from 'react';
import { Check, Copy, Download, Monitor, Terminal } from 'lucide-react';

interface AgentSetupViewProps {
  code: string | null;
  agentToken: string | null;
  agentOnline: boolean;
  onBackToHost: () => void;
}

export const AgentSetupView: React.FC<AgentSetupViewProps> = ({
  code,
  agentToken,
  agentOnline,
  onBackToHost,
}) => {
  const [osTab, setOsTab] = useState<'windows' | 'maclinux'>('windows');
  const [copiedCmd, setCopiedCmd] = useState(false);

  const ready = Boolean(code && agentToken);
  const windowsUrl = ready
    ? `${window.location.origin}/api/agent/windows.ps1?code=${encodeURIComponent(code!)}&token=${encodeURIComponent(agentToken!)}`
    : '';
  const unixUrl = ready
    ? `${window.location.origin}/api/agent/unix.py?code=${encodeURIComponent(code!)}&token=${encodeURIComponent(agentToken!)}`
    : '';

  const windowsOneLiner = ready
    ? `powershell -NoProfile -ExecutionPolicy Bypass -Command "Invoke-WebRequest -Uri '${windowsUrl}' -OutFile '$env:TEMP\\luna-agent.ps1'; & '$env:TEMP\\luna-agent.ps1'"`
    : 'Wait for pairing code to initialize...';

  const unixOneLiner = ready
    ? `pip install websockets pynput && curl -fsSL "${unixUrl}" -o luna_agent.py && python3 luna_agent.py`
    : 'Wait for pairing code to initialize...';

  const activeCommand = osTab === 'windows' ? windowsOneLiner : unixOneLiner;

  const handleCopy = async () => {
    if (!ready) return;
    try {
      await navigator.clipboard.writeText(activeCommand);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 2000);
    } catch {
      // Clipboard denied
    }
  };

  return (
    <section className="mx-auto max-w-[1120px] px-4 py-8 sm:px-6 lg:py-10">
      <div className="mb-8 flex flex-col gap-4 border-b border-white/[0.08] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-[#9CA3AF]">
            Desktop Input Bridge · {agentOnline ? 'Connected to this PC' : 'Not yet running'}
          </p>
          <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-[#F4F5F7] sm:text-3xl text-balance">
            Enable OS Mouse & Keyboard Control
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#9CA3AF]">
            Browsers sandbox web tabs so they cannot move your system cursor outside the browser window. Run this lightweight local bridge on your PC so your phone controls Windows, macOS, or Linux directly.
          </p>
        </div>
        <button
          type="button"
          onClick={onBackToHost}
          className="self-start rounded-lg border border-white/[0.12] bg-[#0D0E12] px-4 py-2 text-xs font-semibold text-[#F5F5F6] transition-colors hover:bg-[#191417] whitespace-nowrap shrink-0 min-h-[40px]"
        >
          Back to PC Host
        </button>
      </div>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="rounded-xl border border-white/[0.09] bg-[#0D0E12] p-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.07] pb-5">
            <div className="flex items-center gap-1 rounded-lg bg-[#050507] p-1">
              <button
                type="button"
                onClick={() => setOsTab('windows')}
                className={`rounded-md px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  osTab === 'windows'
                    ? 'bg-[#DC2626] text-white'
                    : 'text-[#A1A1AA] hover:text-white'
                }`}
              >
                Windows 10 / 11
              </button>
              <button
                type="button"
                onClick={() => setOsTab('maclinux')}
                className={`rounded-md px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  osTab === 'maclinux'
                    ? 'bg-[#DC2626] text-white'
                    : 'text-[#A1A1AA] hover:text-white'
                }`}
              >
                macOS / Linux
              </button>
            </div>

            <span className="font-mono-tabular text-xs text-[#9CA3AF]">
              Room {code || '------'}
            </span>
          </div>

          <div className="mt-6 space-y-6">
            <div>
              <h2 className="text-sm font-semibold text-[#F4F5F7]">
                Option 1. Run in one command
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[#9CA3AF]">
                {osTab === 'windows'
                  ? 'Uses built-in Windows PowerShell and .NET libraries. No Python, Node, or third-party installs required.'
                  : 'Requires Python 3 with the websockets and pynput packages.'}
              </p>

              <div className="mt-3 rounded-lg border border-white/[0.09] bg-[#050507] p-4">
                <div className="flex items-start justify-between gap-3">
                  <code className="block overflow-x-auto font-mono-tabular text-xs leading-relaxed text-[#D1D5DB] break-all">
                    {activeCommand}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopy}
                    disabled={!ready}
                    aria-label="Copy terminal command"
                    className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-lg border border-white/[0.1] bg-[#0D0E12] text-[#F5F5F6] transition-colors hover:bg-[#191417] disabled:opacity-40"
                  >
                    {copiedCmd ? <Check className="h-4 w-4 text-[#16A34A]" /> : <Copy className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            </div>

            <div className="border-t border-white/[0.07] pt-6">
              <h2 className="text-sm font-semibold text-[#F5F5F6]">
                Option 2. Download the agent file
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[#9CA3AF]">
                {osTab === 'windows'
                  ? 'Download the PowerShell script, right-click it, and choose "Run with PowerShell".'
                  : 'Download the Python script and run it with python3 in your terminal.'}
              </p>

              <div className="mt-4 flex flex-wrap items-center gap-3">
                <a
                  href={ready ? (osTab === 'windows' ? windowsUrl : unixUrl) : '#'}
                  download
                  className={`inline-flex items-center gap-2 rounded-lg bg-[#DC2626] px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#B91C1C] min-h-[40px] whitespace-nowrap shrink-0 ${
                    !ready ? 'pointer-events-none opacity-40' : ''
                  }`}
                >
                  <Download className="h-4 w-4" />
                  {osTab === 'windows' ? 'Download Windows Agent (.ps1)' : 'Download Python Agent (.py)'}
                </a>
              </div>
            </div>
          </div>
        </div>

        <aside className="rounded-xl border border-white/[0.09] bg-[#0D0E12] p-6 space-y-6">
          <div>
            <div className="flex items-center gap-2.5 text-sm font-semibold text-[#F5F5F6]">
              <Terminal className="h-4 w-4 text-[#EF4444]" />
              <span>Bridge Status</span>
            </div>
            <p className="mt-3 text-sm font-medium text-[#F4F5F7]">
              {agentOnline ? 'Connected and active' : 'Waiting for local agent'}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[#9CA3AF]">
              {agentOnline
                ? 'Mouse moves, clicks, scroll wheel, text typing, and keyboard shortcuts are being sent directly to your OS.'
                : 'Once you launch the command on this PC, status switches to Connected automatically.'}
            </p>
          </div>

          <div className="border-t border-white/[0.07] pt-5">
            <div className="flex items-center gap-2.5 text-sm font-semibold text-[#F4F5F7]">
              <Monitor className="h-4 w-4 text-[#9CA3AF]" />
              <span>Supported Controls</span>
            </div>
            <ul className="mt-3 space-y-2 text-xs text-[#9CA3AF]">
              <li>Relative trackpad cursor & direct screen tap</li>
              <li>Left, middle, right click & drag-and-drop</li>
              <li>Vertical & horizontal scroll wheel</li>
              <li>Unicode text typing & special keys</li>
              <li>Copy, paste, Alt+Tab, Win/Cmd, media keys</li>
            </ul>
          </div>
        </aside>
      </div>
    </section>
  );
};
