import React, { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { Download, Moon, Sun, ArrowRight, Smartphone, MessageCircle, Compass, Radio } from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';
import { ANDROID_APK_URL } from '../types/yesaya';
import { YesayaLogo } from './YesayaLogo';

interface AuthGateProps {
  darkMode: boolean;
  onToggleDarkMode: () => void;
  invitedHandle?: string | null;
}

export const AuthGate: React.FC<AuthGateProps> = ({
  darkMode,
  onToggleDarkMode,
  invitedHandle,
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setError(null);
    setLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FFF8F0] dark:bg-[#11100F] text-[#141414] dark:text-[#F7F2EC] flex flex-col">
      <header className="w-full max-w-6xl mx-auto px-5 sm:px-8 py-5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <YesayaLogo size={40} />
          <div className="flex items-baseline gap-2">
            <span className="font-display text-xl font-extrabold tracking-tight">Yesaya</span>
            <span className="text-xs text-[#6B625B] dark:text-[#A89F97]">from Skumo</span>
          </div>
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[#FFD9C2] text-[#B9380E] dark:bg-[#3B2318] dark:text-[#FF9D78]">
            Link
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          <a
            href={ANDROID_APK_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-white dark:bg-[#1B1917] border border-[#EBDCCB] dark:border-[#2C2724] hover:border-[#FF5C28] transition-colors"
          >
            <Download className="w-3.5 h-3.5 text-[#FF5C28]" />
            <span>Get Android App (.apk)</span>
          </a>
          <button
            type="button"
            onClick={onToggleDarkMode}
            aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-white dark:bg-[#1B1917] border border-[#EBDCCB] dark:border-[#2C2724] hover:border-[#FF5C28] transition-colors cursor-pointer"
          >
            {darkMode ? <Sun className="w-4 h-4 text-[#FFB800]" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-5 sm:px-8 py-8 lg:py-12 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
        <section className="lg:col-span-6 space-y-6">
          {invitedHandle && (
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-[#FFD9C2]/70 dark:bg-[#3B2318] text-xs font-semibold text-[#9E2F0A] dark:text-[#FFB394]">
              <span>Invited to link with @{invitedHandle}</span>
            </div>
          )}

          <h1 className="font-display text-4xl sm:text-5xl font-extrabold tracking-tight leading-[1.08] text-balance">
            Meet your people nearby and{' '}
            <span className="solar-gradient-text">link in real time.</span>
          </h1>

          <p className="text-base sm:text-lg text-[#5C544E] dark:text-[#B5ABA2] leading-relaxed max-w-xl">
            Yesaya connects you with curious minds around you through shared interests, private and group chats, 24-hour moments, and Skumo AI — synced live with your Android app.
          </p>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={loading}
              className="min-h-[48px] px-6 py-3 rounded-2xl solar-gradient text-white font-semibold text-sm sm:text-base shadow-sm hover:opacity-95 active:scale-[0.99] transition-all flex items-center justify-center gap-3 cursor-pointer disabled:opacity-60"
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

            <a
              href={ANDROID_APK_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[48px] px-5 py-3 rounded-2xl bg-white dark:bg-[#1B1917] border border-[#EBDCCB] dark:border-[#2C2724] hover:border-[#FF5C28] font-semibold text-sm flex items-center justify-center gap-2 transition-colors"
            >
              <Smartphone className="w-4 h-4 text-[#FF5C28]" />
              <span>Get Android App (.apk)</span>
            </a>
          </div>

          {error && (
            <div className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-sm text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <p className="text-xs text-[#6B625B] dark:text-[#968D85]">
            Sign in with the same Google account you use on Android to access your existing profile, links, chats, and statuses instantly.
          </p>
        </section>

        <section className="lg:col-span-6">
          <div className="bg-white dark:bg-[#1B1917] border border-[#EBDCCB] dark:border-[#2C2724] rounded-3xl p-6 sm:p-8 shadow-sm space-y-6">
            <div className="flex items-center justify-between border-b border-[#F2E6D8] dark:border-[#2C2724] pb-5">
              <div className="flex items-center gap-3">
                <YesayaLogo size={44} />
                <div>
                  <div className="font-display font-bold text-base">Yesaya Web + Android</div>
                  <div className="text-xs text-[#6B625B] dark:text-[#A89F97]">
                    Real-time sync across every device
                  </div>
                </div>
              </div>
              <span className="px-3 py-1 rounded-full text-xs font-semibold bg-[#FFD9C2] text-[#B9380E] dark:bg-[#3B2318] dark:text-[#FF9D78]">
                Link
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="p-4 rounded-2xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#F2E6D8] dark:border-[#282320] space-y-2">
                <Compass className="w-5 h-5 text-[#FF5C28]" />
                <div className="font-display font-bold text-sm">Discover Nearby</div>
                <p className="text-xs text-[#6B625B] dark:text-[#A89F97] leading-relaxed">
                  Filter by shared interests and Haversine radius from 1 km to anywhere.
                </p>
              </div>
              <div className="p-4 rounded-2xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#F2E6D8] dark:border-[#282320] space-y-2">
                <MessageCircle className="w-5 h-5 text-[#FF5C28]" />
                <div className="font-display font-bold text-sm">Rich Messaging</div>
                <p className="text-xs text-[#6B625B] dark:text-[#A89F97] leading-relaxed">
                  Direct & group chats with text, voice notes, photos, and video clips.
                </p>
              </div>
              <div className="p-4 rounded-2xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#F2E6D8] dark:border-[#282320] space-y-2">
                <Radio className="w-5 h-5 text-[#FF5C28]" />
                <div className="font-display font-bold text-sm">24h Statuses</div>
                <p className="text-xs text-[#6B625B] dark:text-[#A89F97] leading-relaxed">
                  Share quick color cards or photos privately with your linked circle.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
};
