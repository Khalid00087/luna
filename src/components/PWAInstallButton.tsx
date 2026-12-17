import React, { useState } from 'react';
import { Download, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="inline-flex items-center gap-2 rounded-lg border border-[#DC2626]/50 bg-[#1B0A0C] px-3.5 py-2 text-xs font-semibold text-[#FCA5A5] transition-colors hover:bg-[#2B1013] min-h-[40px] whitespace-nowrap shrink-0"
      >
        <Download className="h-3.5 w-3.5 text-[#EF4444]" />
        Install PC App
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className="inline-flex items-center gap-2 rounded-lg border border-white/[0.12] bg-[#0D0E12] px-3.5 py-2 text-xs font-semibold text-[#F5F5F6] transition-colors hover:bg-[#191417] min-h-[40px] whitespace-nowrap shrink-0"
        >
          <Download className="h-3.5 w-3.5 text-[#EF4444]" />
          Install App
        </button>

        {showGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
            onClick={() => setShowGuide(false)}
          >
            <div
              className="w-full max-w-sm rounded-2xl border border-white/[0.12] bg-[#0D0E12] p-6"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-bold text-white">Install Luna on iPhone</h3>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-[#A1A1AA] hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-[#A1A1AA]">
                1. Tap the <strong className="text-white">Share</strong> icon in Safari.<br />
                2. Tap <strong className="text-white">Add to Home Screen</strong> to launch Luna full-screen.
              </p>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
