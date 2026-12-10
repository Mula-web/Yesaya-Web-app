import React, { useState } from 'react';
import { BellRing, Download, Share, Sparkles, WifiOff, X, Zap } from 'lucide-react';
import { YesayaLogo, YesayaWordmark } from './YesayaLogo';

interface InstallPromptBannerProps {
  isIosSafari: boolean;
  notificationsGranted: boolean;
  onInstall: () => Promise<'accepted' | 'dismissed' | 'ios' | 'unavailable'>;
  onEnableNotifications: () => Promise<void>;
  onDismiss: () => void;
}

export const InstallPromptBanner: React.FC<InstallPromptBannerProps> = ({
  isIosSafari,
  notificationsGranted,
  onInstall,
  onEnableNotifications,
  onDismiss,
}) => {
  const [showIosGuide, setShowIosGuide] = useState(false);

  const handleInstallClick = async () => {
    const outcome = await onInstall();
    if (outcome === 'ios') {
      setShowIosGuide(true);
    }
  };

  return (
    <div className="fixed bottom-[72px] md:bottom-5 right-3 left-3 md:left-auto md:w-[410px] z-50 animate-in fade-in slide-in-from-bottom-4 duration-300">
      <div className="bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-3xl p-4 sm:p-5 shadow-2xl space-y-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <YesayaLogo size={42} className="shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-display font-extrabold text-base tracking-tight">
                  Add <YesayaWordmark /> to your device
                </span>
              </div>
              <p className="text-[11px] font-semibold text-[#E55828]">
                Ultra-light ~1 MB install · Instant launch
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss install prompt"
            className="min-h-[32px] min-w-[32px] rounded-xl flex items-center justify-center text-[#5A6570] dark:text-[#9BA7AE] hover:bg-[#EFECE5] dark:hover:bg-[#1E262A] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-[#5A6570] dark:text-[#9BA7AE] leading-relaxed">
          Install <YesayaWordmark className="font-semibold text-[#182026] dark:text-[#EBF0F2]" /> on your home screen or desktop for zero-browser-clutter access. It uses almost no storage, keeps your chats &amp; links readable even offline, and delivers instant alerts for messages &amp; matched opportunities.
        </p>

        <div className="grid grid-cols-3 gap-1.5 text-[10.5px] font-semibold text-[#182026] dark:text-[#EBF0F2]">
          <div className="px-2.5 py-1.5 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] flex items-center gap-1.5">
            <WifiOff className="w-3.5 h-3.5 text-[#E55828] shrink-0" />
            <span className="truncate">Offline chats</span>
          </div>
          <div className="px-2.5 py-1.5 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5 text-[#E55828] shrink-0" />
            <span className="truncate">Tiny &amp; fast</span>
          </div>
          <div className="px-2.5 py-1.5 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-[#E55828] shrink-0" />
            <span className="truncate">Smart alerts</span>
          </div>
        </div>

        {showIosGuide && isIosSafari && (
          <div className="p-3 rounded-2xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-xs text-[#182026] dark:text-[#EBF0F2] space-y-1">
            <div className="font-bold flex items-center gap-1.5">
              <Share className="w-3.5 h-3.5 text-[#E55828]" />
              <span>Install on iPhone / iPad</span>
            </div>
            <p className="text-[11px] text-[#5A6570] dark:text-[#9BA7AE]">
              Tap Safari&apos;s <strong>Share</strong> button, then tap <strong>Add to Home Screen</strong>.
            </p>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <button
            type="button"
            onClick={handleInstallClick}
            className="flex-1 min-h-[40px] px-4 py-2 rounded-2xl solar-gradient text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isIosSafari ? 'How to Add Icon' : 'Install App'}</span>
          </button>

          {!notificationsGranted && (
            <button
              type="button"
              onClick={onEnableNotifications}
              className="min-h-[40px] px-3.5 py-2 rounded-2xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] hover:border-[#E55828] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <BellRing className="w-3.5 h-3.5 text-[#E55828]" />
              <span>Allow Alerts</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
