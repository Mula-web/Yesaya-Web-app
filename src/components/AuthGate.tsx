import React, { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import {
  ArrowRight,
  Compass,
  Download,
  Lock,
  MessageCircle,
  Moon,
  Radio,
  Sparkles,
  Sun,
} from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';
import { YesayaLogo, YesayaWordmark } from './YesayaLogo';

interface AuthGateProps {
  darkMode: boolean;
  onToggleDarkMode: () => void;
  invitedHandle?: string | null;
  deviceLabel?: string;
  isAppInstalled?: boolean;
  onInstallAppClick?: () => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({
  darkMode,
  onToggleDarkMode,
  invitedHandle,
  deviceLabel,
  isAppInstalled = false,
  onInstallAppClick,
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setError(null);
    setLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F6F2] dark:bg-[#101416] text-[#182026] dark:text-[#EBF0F2] flex flex-col">
      <header className="w-full max-w-5xl mx-auto px-5 sm:px-8 py-5 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <YesayaLogo size={40} />
          <div>
            <div className="flex items-center gap-2">
              <span className="font-display text-xl font-extrabold tracking-tight">
                <YesayaWordmark />
              </span>
            </div>
            <p className="text-xs text-[#5A6570] dark:text-[#9BA7AE]">
              Let&apos;s Link. · From Skumo
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {!isAppInstalled && onInstallAppClick && (
            <button
              type="button"
              onClick={onInstallAppClick}
              className="min-h-[40px] px-3 py-2 rounded-xl bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] hover:border-[#E55828] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#E55828]" />
              <span>Add to {deviceLabel || 'Device'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onToggleDarkMode}
            aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] hover:border-[#E55828] transition-colors cursor-pointer"
          >
            {darkMode ? (
              <Sun className="w-4 h-4 text-[#EEA83A]" />
            ) : (
              <Moon className="w-4 h-4 text-[#182026]" />
            )}
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-5xl mx-auto px-5 sm:px-8 py-8 flex flex-col items-center justify-center">
        <div className="w-full max-w-lg bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-[32px] p-7 sm:p-10 shadow-sm space-y-7 text-center">
          <div className="space-y-4">
            <div className="flex justify-center">
              <YesayaLogo size={64} />
            </div>

            {invitedHandle && (
              <div className="inline-block px-3.5 py-1.5 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#F3C8B8] dark:border-[#3E271E] text-xs font-semibold text-[#A23613] dark:text-[#F69F7D]">
                You were invited to link with @{invitedHandle}
              </div>
            )}

            <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight leading-tight">
              Where shared purpose becomes{' '}
              <span className="solar-gradient-text">real connection</span>
            </h1>

            <p className="text-sm sm:text-base text-[#5A6570] dark:text-[#9BA7AE] leading-relaxed">
              Meet people with matching ambitions, join or host local activities and work opportunities with smart AI matching, share 24h status updates, and chat or call privately.
            </p>
          </div>

          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={loading}
            className="w-full min-h-[48px] px-6 py-3.5 rounded-2xl solar-gradient text-white font-bold text-sm shadow-sm hover:opacity-95 active:scale-[0.98] transition-all flex items-center justify-center gap-3 cursor-pointer disabled:opacity-60"
          >
            <svg className="w-5 h-5 bg-white rounded-full p-0.5 shrink-0" viewBox="0 0 24 24">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.09.73-2.49 1.16-4.22 1.16-3.24 0-5.99-2.19-6.97-5.14H1.02v3.14C3.03 21.14 7.21 24 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.03 14.01A7.18 7.18 0 0 1 4.65 12c0-.7.13-1.38.38-2.01V6.85H1.02A11.98 11.98 0 0 0 0 12c0 1.93.46 3.76 1.02 5.15l4.01-3.14Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.79 0 3.4.62 4.67 1.83l3.5-3.5C18.07 1.19 15.3 0 12 0 7.21 0 3.03 2.86 1.02 6.85l4.01 3.14C6.01 6.94 8.76 4.75 12 4.75Z"
              />
            </svg>
            <span>{loading ? 'Signing in...' : 'Continue with Google'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>

          {error && (
            <div className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 text-left">
              {error}
            </div>
          )}

          <div className="pt-4 border-t border-[#E4DFD6] dark:border-[#263035] grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
            <div className="p-2.5 rounded-2xl bg-[#F7F6F2] dark:bg-[#101416]">
              <MessageCircle className="w-4 h-4 text-[#E55828] mx-auto mb-1" />
              <div className="text-[11px] font-semibold">Chats &amp; Calls</div>
            </div>
            <div className="p-2.5 rounded-2xl bg-[#F7F6F2] dark:bg-[#101416]">
              <Compass className="w-4 h-4 text-[#E55828] mx-auto mb-1" />
              <div className="text-[11px] font-semibold">AI Discovery</div>
            </div>
            <div className="p-2.5 rounded-2xl bg-[#F7F6F2] dark:bg-[#101416]">
              <Radio className="w-4 h-4 text-[#E55828] mx-auto mb-1" />
              <div className="text-[11px] font-semibold">24h Status</div>
            </div>
            <div className="p-2.5 rounded-2xl bg-[#F7F6F2] dark:bg-[#101416]">
              <Sparkles className="w-4 h-4 text-[#E55828] mx-auto mb-1" />
              <div className="text-[11px] font-semibold">Skumo AI</div>
            </div>
          </div>

          <div className="flex items-center justify-center gap-1.5 text-[11px] text-[#5A6570] dark:text-[#9BA7AE]">
            <Lock className="w-3 h-3 text-[#E55828]" />
            <span>
              End-to-end encrypted — not even <YesayaWordmark className="font-semibold" /> can read your chats
            </span>
          </div>
        </div>
      </main>
    </div>
  );
};
