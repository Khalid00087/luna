/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { useMemo, useState } from 'react';
import { TopBar, type AppView } from './components/TopBar';
import { PcHostView } from './components/PcHostView';
import { PhoneRemoteView } from './components/PhoneRemoteView';
import { AgentSetupView } from './components/AgentSetupView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { isLikelyMobileDevice } from './lib/rtcConfig';

export default function App() {
  const initialParams = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    const connectCode = (params.get('connect') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    const startAsPhone = Boolean(connectCode) || isLikelyMobileDevice();
    return {
      connectCode,
      initialView: (startAsPhone ? 'phone' : 'host') as AppView,
    };
  }, []);

  const [activeView, setActiveView] = useState<AppView>(initialParams.initialView);
  const [hasVisitedHost, setHasVisitedHost] = useState(initialParams.initialView !== 'phone');
  const [phoneConnected, setPhoneConnected] = useState(false);

  const handleSelectView = (view: AppView) => {
    if (view === 'host' || view === 'agent') {
      setHasVisitedHost(true);
    }
    setActiveView(view);
  };

  const [hostSession, setHostSession] = useState<{
    code: string | null;
    agentToken: string | null;
    agentOnline: boolean;
  }>({
    code: null,
    agentToken: null,
    agentOnline: false,
  });

  const [isSharingScreen, setIsSharingScreen] = useState(false);
  const [shareTriggerCount, setShareTriggerCount] = useState(0);

  const handlePrimaryAction = () => {
    if (activeView === 'host') {
      setShareTriggerCount((c) => c + 1);
    } else {
      handleSelectView('host');
    }
  };

  const primaryActionLabel =
    activeView === 'host'
      ? isSharingScreen
        ? 'Stop Sharing'
        : 'Share Screen'
      : 'Open PC Host';

  const hideTopBarForActivePhone = activeView === 'phone' && phoneConnected;

  return (
    <div className="min-h-screen bg-[#050507] text-[#F5F5F6]">
      {!hideTopBarForActivePhone && (
        <TopBar
          activeView={activeView}
          onSelectView={handleSelectView}
          primaryActionLabel={primaryActionLabel}
          onPrimaryAction={handlePrimaryAction}
          primaryActionActive={activeView === 'host' && isSharingScreen}
        />
      )}

      {/* Keep PcHostView mounted once opened so switching to OS Agent view preserves the active pairing room */}
      {hasVisitedHost && (
        <div className={activeView === 'host' ? 'block' : 'hidden'}>
          <PcHostView
            onOpenAgentSetup={() => handleSelectView('agent')}
            onSessionReady={setHostSession}
            shareTriggerCount={shareTriggerCount}
            onSharingStateChange={setIsSharingScreen}
          />
        </div>
      )}

      {activeView === 'agent' && (
        <AgentSetupView
          code={hostSession.code}
          agentToken={hostSession.agentToken}
          agentOnline={hostSession.agentOnline}
          onBackToHost={() => setActiveView('host')}
        />
      )}

      {activeView === 'phone' && (
        <PhoneRemoteView
          initialCode={initialParams.connectCode}
          onConnectionChange={setPhoneConnected}
        />
      )}

      <OfflineIndicator />
    </div>
  );
}
