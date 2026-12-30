import React, { useState } from 'react';
import { Download, Smartphone, Share, MoreVertical, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';

interface PWAInstallButtonProps {
  variant?: 'sidebar' | 'sheetRow';
  onActionTriggered?: () => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'sidebar',
  onActionTriggered,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) {
        onActionTriggered?.();
      }
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      {variant === 'sidebar' ? (
        <button
          type="button"
          onClick={handleClick}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#0d6e5d] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[#0a574a] whitespace-nowrap"
        >
          <Smartphone className="h-3.5 w-3.5 shrink-0" />
          Install Mobile App
        </button>
      ) : (
        <button
          type="button"
          onClick={handleClick}
          className="flex w-full min-h-[52px] items-center justify-between rounded-2xl bg-[#0d6e5d] px-4 py-3 text-left text-white active:scale-[0.99] transition-transform"
        >
          <span className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15">
              <Download className="h-4 w-4" />
            </span>
            <span>
              <span className="block text-sm font-semibold">Install Mobile App</span>
              <span className="block text-xs text-emerald-100">
                Add RAMESHWARI FINANCIERS to your phone Home Screen
              </span>
            </span>
          </span>
        </button>
      )}

      {showGuide && (
        <div
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white p-6 pb-safe shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-slate-200 sm:hidden" />

            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <img
                  src="/pwa-192x192.png"
                  alt="Rameshwari Financiers App Icon"
                  className="h-12 w-12 rounded-2xl border border-slate-200"
                />
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Install RAMESHWARI App
                  </h3>
                  <p className="text-xs text-slate-500">
                    Full-screen mobile app with offline access
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install instructions"
                className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-5 space-y-4 text-sm text-slate-700">
              {isIOS ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2.5">
                  <div className="font-semibold text-slate-900">On iPhone / iPad (Safari)</div>
                  <ol className="space-y-2 text-xs leading-relaxed text-slate-600 list-decimal pl-4">
                    <li>
                      Open this app link directly in <strong>Safari</strong>.
                    </li>
                    <li>
                      Tap the <Share className="inline h-3.5 w-3.5 text-slate-900 mx-0.5" />{' '}
                      <strong>Share</strong> icon in the bottom toolbar.
                    </li>
                    <li>
                      Scroll down and tap <strong>Add to Home Screen</strong>, then tap{' '}
                      <strong>Add</strong>.
                    </li>
                  </ol>
                </div>
              ) : (
                <>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
                    <div className="font-semibold text-slate-900">On Android (Chrome)</div>
                    <ol className="space-y-1.5 text-xs leading-relaxed text-slate-600 list-decimal pl-4">
                      <li>Open the app URL directly in Google Chrome on your phone.</li>
                      <li>
                        Tap the <MoreVertical className="inline h-3.5 w-3.5 text-slate-900" />{' '}
                        menu in the top-right corner.
                      </li>
                      <li>
                        Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.
                      </li>
                    </ol>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
                    <div className="font-semibold text-slate-900">On iPhone (Safari)</div>
                    <ol className="space-y-1.5 text-xs leading-relaxed text-slate-600 list-decimal pl-4">
                      <li>Open the app URL in Safari and tap <strong>Share</strong>.</li>
                      <li>
                        Tap <strong>Add to Home Screen</strong> to install the standalone app.
                      </li>
                    </ol>
                  </div>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full min-h-[46px] rounded-xl bg-slate-900 py-2.5 text-sm font-medium text-white hover:bg-slate-800"
            >
              Got It
            </button>
          </div>
        </div>
      )}
    </>
  );
};
