import { useEffect, useMemo, useState } from 'react';

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

const SESSION_HIDE_KEY = 'connexta:a2hs-hidden';

export function InstallPrompt() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [visible, setVisible] = useState(false);

  const isIos = useMemo(() => /iPhone|iPad|iPod/i.test(navigator.userAgent), []);
  const isStandalone = useMemo(() => {
    const nav = navigator as Navigator & { standalone?: boolean };
    return window.matchMedia('(display-mode: standalone)').matches || !!nav.standalone;
  }, []);

  useEffect(() => {
    const hidden = sessionStorage.getItem(SESSION_HIDE_KEY) === '1';
    if (hidden || isStandalone) return;

    if (isIos) {
      setVisible(true);
      return;
    }

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
      setVisible(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    return () => window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
  }, [isIos, isStandalone]);

  const hidePrompt = () => {
    setVisible(false);
    sessionStorage.setItem(SESSION_HIDE_KEY, '1');
  };

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    setDeferredPrompt(null);
    hidePrompt();
  };

  if (!visible || isStandalone) return null;

  return (
    <div className="fixed bottom-4 left-4 right-4 z-[9999] sm:left-auto sm:right-4 sm:w-[360px]">
      <div className="rounded-2xl border border-gray-700/80 bg-gray-950/95 p-4 shadow-[0_0_20px_rgba(80,120,255,0.2)] backdrop-blur">
        <p className="text-sm font-semibold text-white">Install ConneXtaHub for full screen experience 🚀</p>
        {isIos ? (
          <p className="mt-2 text-xs text-gray-300">Tap Share -&gt; Add to Home Screen</p>
        ) : (
          <p className="mt-2 text-xs text-gray-300">Install once for quick launch and app-like experience.</p>
        )}
        <div className="mt-3 flex items-center justify-end gap-2">
          {!isIos && deferredPrompt && (
            <button
              type="button"
              onClick={handleInstall}
              className="rounded-lg bg-gradient-to-r from-pink-600 to-purple-600 px-3 py-1.5 text-sm font-medium text-white"
            >
              Install
            </button>
          )}
          <button
            type="button"
            onClick={hidePrompt}
            className="rounded-lg border border-gray-700 px-3 py-1.5 text-sm text-gray-200"
          >
            Later
          </button>
        </div>
      </div>
    </div>
  );
}
