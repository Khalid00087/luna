import React from 'react';

export type AppView = 'host' | 'phone' | 'agent';

interface TopBarProps {
  activeView: AppView;
  onSelectView: (view: AppView) => void;
  primaryActionLabel: string;
  onPrimaryAction: () => void;
  primaryActionActive?: boolean;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeView,
  onSelectView,
  primaryActionLabel,
  onPrimaryAction,
  primaryActionActive = false,
}) => {
  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.09] bg-[#050507]/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 sm:gap-8 px-3 py-3.5 sm:px-6">
        <button
          type="button"
          onClick={() => onSelectView('host')}
          className="font-display text-base sm:text-lg font-bold tracking-tight text-[#F5F5F6] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DC2626] rounded"
        >
          Luna
        </button>

        <nav className="flex items-center gap-3.5 sm:gap-6 text-xs sm:text-sm font-medium text-[#A1A1AA]">
          <button
            type="button"
            onClick={() => onSelectView('host')}
            className={`whitespace-nowrap shrink-0 transition-colors duration-150 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DC2626] rounded px-1 py-1 ${
              activeView === 'host'
                ? 'text-white underline decoration-[#DC2626] decoration-2 underline-offset-8'
                : ''
            }`}
          >
            PC Host
          </button>
          <button
            type="button"
            onClick={() => onSelectView('phone')}
            className={`whitespace-nowrap shrink-0 transition-colors duration-150 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DC2626] rounded px-1 py-1 ${
              activeView === 'phone'
                ? 'text-white underline decoration-[#DC2626] decoration-2 underline-offset-8'
                : ''
            }`}
          >
            Phone
          </button>
          <button
            type="button"
            onClick={() => onSelectView('agent')}
            className={`whitespace-nowrap shrink-0 transition-colors duration-150 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DC2626] rounded px-1 py-1 ${
              activeView === 'agent'
                ? 'text-white underline decoration-[#DC2626] decoration-2 underline-offset-8'
                : ''
            }`}
          >
            OS Agent
          </button>
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onPrimaryAction}
            className={`whitespace-nowrap shrink-0 rounded-lg px-4 py-2 text-xs font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EF4444] min-h-[40px] ${
              primaryActionActive
                ? 'border border-[#DC2626]/60 bg-[#1B0A0C] text-[#FCA5A5] hover:bg-[#2B1013]'
                : 'bg-[#DC2626] text-white hover:bg-[#B91C1C]'
            }`}
          >
            {primaryActionLabel}
          </button>
        </div>
      </div>
    </header>
  );
};
