import React, { useState } from 'react';
import { Download, Smartphone, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'compact' | 'card';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'compact' }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleAction = () => {
    if (isInstallable) {
      void install();
    } else {
      setShowGuide(true);
    }
  };

  if (!isInstallable && !isIOS && variant === 'compact') {
    return null;
  }

  return (
    <>
      {variant === 'card' ? (
        <button
          type="button"
          onClick={handleAction}
          className="w-full min-h-[54px] flex items-center justify-between gap-3 rounded-2xl bg-[#0b2e4e] hover:bg-[#123d63] active:scale-[0.99] text-white px-4 py-3 text-left transition-all shadow-sm"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-300 flex items-center justify-center shrink-0">
              <Smartphone size={20} />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold leading-tight">
                {isIOS ? 'Add App to iPhone Home Screen' : 'Install Phone Mobile App'}
              </div>
              <div className="text-[11px] text-slate-300 mt-0.5 truncate">
                {isInstallable
                  ? 'Tap to install standalone app with offline cache'
                  : 'Open in Chrome / Safari & Add to Home Screen'}
              </div>
            </div>
          </div>
          <span className="shrink-0 inline-flex items-center gap-1 rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950">
            <Download size={14} />
            {isInstallable ? 'Install' : 'Guide'}
          </span>
        </button>
      ) : (
        <button
          type="button"
          onClick={handleAction}
          className="inline-flex items-center gap-1.5 h-9 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3 text-xs font-bold text-white shadow-sm transition-colors shrink-0"
          title="Install Mobile App"
        >
          <Download size={14} />
          <span>{isIOS ? 'Install iOS' : 'Install App'}</span>
        </button>
      )}

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Install Mobile App Guide"
        >
          <div className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl bg-white p-5 shadow-2xl border border-slate-200">
            <div className="w-10 h-1 rounded-full bg-slate-300 mx-auto mb-3 sm:hidden" />
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {isIOS ? 'Install on iPhone / iPad' : 'Install Mobile App'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Run Marg Pharma ERP like a full-screen mobile app
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="w-9 h-9 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center hover:bg-slate-200"
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>

            {isIOS ? (
              <ol className="mt-4 space-y-2.5 text-sm text-slate-700">
                <li className="flex items-start gap-2.5 rounded-xl bg-slate-50 p-3">
                  <span className="w-6 h-6 rounded-full bg-[#0b2e4e] text-white text-xs font-bold flex items-center justify-center shrink-0">
                    1
                  </span>
                  <span>
                    Tap the <strong className="inline-flex items-center gap-1"><Share size={13} /> Share</strong> button in Safari&apos;s toolbar.
                  </span>
                </li>
                <li className="flex items-start gap-2.5 rounded-xl bg-slate-50 p-3">
                  <span className="w-6 h-6 rounded-full bg-[#0b2e4e] text-white text-xs font-bold flex items-center justify-center shrink-0">
                    2
                  </span>
                  <span>
                    Scroll down and tap <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.
                  </span>
                </li>
              </ol>
            ) : (
              <ol className="mt-4 space-y-2.5 text-sm text-slate-700">
                <li className="flex items-start gap-2.5 rounded-xl bg-slate-50 p-3">
                  <span className="w-6 h-6 rounded-full bg-[#0b2e4e] text-white text-xs font-bold flex items-center justify-center shrink-0">
                    1
                  </span>
                  <span>
                    Open this store link in <strong>Google Chrome</strong> on Android or Desktop.
                  </span>
                </li>
                <li className="flex items-start gap-2.5 rounded-xl bg-slate-50 p-3">
                  <span className="w-6 h-6 rounded-full bg-[#0b2e4e] text-white text-xs font-bold flex items-center justify-center shrink-0">
                    2
                  </span>
                  <span>
                    Tap the Chrome menu (<strong>⋮</strong>) and choose <strong>Install app</strong> / <strong>Add to Home screen</strong>.
                  </span>
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-4 w-full min-h-[44px] rounded-xl bg-slate-900 text-white text-sm font-bold hover:bg-slate-800 transition-colors"
            >
              Got It
            </button>
          </div>
        </div>
      )}
    </>
  );
};
