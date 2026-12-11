import React, { useState } from 'react';
import {
  BellRing,
  Check,
  Copy,
  Download,
  ExternalLink,
  Monitor,
  Share,
  Smartphone,
  Sparkles,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import type { DeviceOsInfo } from '../lib/pwa';
import { YesayaLogo, YesayaWordmark } from './YesayaLogo';

interface InstallPromptBannerProps {
  deviceOs: DeviceOsInfo;
  isIosSafari: boolean;
  canInstallNatively: boolean;
  notificationsGranted: boolean;
  onInstall: () => Promise<'accepted' | 'dismissed' | 'ios' | 'unavailable'>;
  onEnableNotifications?: () => Promise<void>;
  onDismiss: () => void;
}

export const InstallPromptBanner: React.FC<InstallPromptBannerProps> = ({
  deviceOs,
  isIosSafari,
  canInstallNatively,
  notificationsGranted,
  onInstall,
  onEnableNotifications,
  onDismiss,
}) => {
  const [showSteps, setShowSteps] = useState(!canInstallNatively);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const isInIframe =
    typeof window !== 'undefined' &&
    (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();

  const appUrl = typeof window !== 'undefined' ? window.location.origin : '/';

  const handleInstallClick = async () => {
    const outcome = await onInstall();
    if (outcome === 'ios' || outcome === 'unavailable') {
      setShowSteps(true);
    }
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Clipboard unsupported
    }
  };

  const isAppleHandheld = deviceOs.os === 'ios' || deviceOs.os === 'ipados';
  const DeviceIcon = deviceOs.isMobile ? Smartphone : Monitor;

  return (
    <div className="fixed bottom-[72px] md:bottom-5 right-3 left-3 md:left-auto md:w-[430px] z-50 animate-in fade-in slide-in-from-bottom-4 duration-300">
      <div className="bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-3xl p-4 sm:p-5 shadow-2xl space-y-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <YesayaLogo size={42} className="shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-display font-extrabold text-base tracking-tight truncate">
                  Add <YesayaWordmark /> to {deviceOs.label}
                </span>
              </div>
              <p className="text-[11px] font-semibold text-[#E55828] flex items-center gap-1">
                <DeviceIcon className="w-3 h-3 shrink-0" />
                <span>
                  Detected {deviceOs.label} · {deviceOs.browserLabel}
                </span>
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
          Place the <YesayaWordmark className="font-semibold text-[#182026] dark:text-[#EBF0F2]" /> icon on your {deviceOs.isMobile ? 'home screen' : 'desktop / dock'} so you can launch it directly without opening a browser — with offline navigation and instant alerts.
        </p>

        <div className="grid grid-cols-3 gap-1.5 text-[10.5px] font-semibold text-[#182026] dark:text-[#EBF0F2]">
          <div className="px-2.5 py-1.5 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] flex items-center gap-1.5">
            <WifiOff className="w-3.5 h-3.5 text-[#E55828] shrink-0" />
            <span className="truncate">Offline ready</span>
          </div>
          <div className="px-2.5 py-1.5 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5 text-[#E55828] shrink-0" />
            <span className="truncate">App icon</span>
          </div>
          <div className="px-2.5 py-1.5 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-[#E55828] shrink-0" />
            <span className="truncate">Event alerts</span>
          </div>
        </div>

        {(showSteps || !canInstallNatively) && (
          <div className="p-3 rounded-2xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-xs text-[#182026] dark:text-[#EBF0F2] space-y-2">
            <div className="font-bold flex items-center gap-1.5">
              {isAppleHandheld ? (
                <Share className="w-3.5 h-3.5 text-[#E55828]" />
              ) : (
                <DeviceIcon className="w-3.5 h-3.5 text-[#E55828]" />
              )}
              <span>How to add on {deviceOs.label} ({deviceOs.browserLabel})</span>
            </div>

            <ol className="space-y-1 text-[11px] text-[#5A6570] dark:text-[#9BA7AE] list-decimal list-inside">
              {deviceOs.steps.map((step, i) => (
                <li key={i} className="leading-snug">
                  {step}
                </li>
              ))}
            </ol>

            {isInIframe && (
              <div className="pt-1.5 border-t border-[#E4DFD6] dark:border-[#263035] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="text-[#5A6570] dark:text-[#9BA7AE]">
                  Viewing inside a preview frame?
                </span>
                <div className="flex items-center gap-1.5">
                  <a
                    href={appUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1 rounded-lg bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] font-semibold text-[#E55828] inline-flex items-center gap-1"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>Open Direct</span>
                  </a>
                  <button
                    type="button"
                    onClick={handleCopyUrl}
                    className="px-2.5 py-1 rounded-lg bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copiedUrl ? (
                      <Check className="w-3 h-3 text-emerald-600" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>{copiedUrl ? 'Copied' : 'Copy Link'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          {canInstallNatively ? (
            <button
              type="button"
              onClick={handleInstallClick}
              className="flex-1 min-h-[40px] px-4 py-2 rounded-2xl solar-gradient text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Install on {deviceOs.label}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={isIosSafari ? handleInstallClick : onDismiss}
              className="flex-1 min-h-[40px] px-4 py-2 rounded-2xl solar-gradient text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
            >
              {isAppleHandheld ? (
                <Share className="w-3.5 h-3.5" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>
                {isAppleHandheld
                  ? `Add to ${deviceOs.label} Home Screen`
                  : `Got it for ${deviceOs.label}`}
              </span>
            </button>
          )}

          {!notificationsGranted && onEnableNotifications && (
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
