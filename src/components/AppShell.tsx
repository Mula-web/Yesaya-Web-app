import React from 'react';
import {
  Compass,
  Download,
  MessageCircle,
  Moon,
  Radio,
  Sparkles,
  Sun,
  User,
} from 'lucide-react';
import { ANDROID_APK_URL, type MainTab, type UserProfile } from '../types/yesaya';
import { Avatar } from './Avatar';
import { YesayaLogo } from './YesayaLogo';

interface AppShellProps {
  activeTab: MainTab;
  onSelectTab: (tab: MainTab) => void;
  profile: UserProfile;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  pendingRequestsCount: number;
  unreadChatsCount: number;
  activeStatusesCount: number;
  hideMobileBottomNav?: boolean;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  activeTab,
  onSelectTab,
  profile,
  darkMode,
  onToggleDarkMode,
  pendingRequestsCount,
  unreadChatsCount,
  activeStatusesCount,
  hideMobileBottomNav = false,
  children,
}) => {
  const navItems: Array<{
    id: MainTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'chats', label: 'Chats', icon: MessageCircle, badge: unreadChatsCount },
    { id: 'discover', label: 'Discover', icon: Compass, badge: pendingRequestsCount },
    { id: 'status', label: 'Status', icon: Radio, badge: activeStatusesCount },
    { id: 'skumo', label: 'Skumo AI', icon: Sparkles },
    { id: 'profile', label: 'Profile', icon: User },
  ];

  return (
    <div className="min-h-screen h-screen flex flex-col md:flex-row bg-[#FFF8F0] dark:bg-[#11100F] text-[#141414] dark:text-[#F7F2EC] overflow-hidden">
      {/* Desktop Side Rail */}
      <aside className="hidden md:flex flex-col w-64 shrink-0 bg-white dark:bg-[#1B1917] border-r border-[#EFE1D1] dark:border-[#2C2724] p-4 justify-between">
        <div className="space-y-6">
          {/* Brand Header */}
          <div className="flex items-center justify-between px-2 pt-1">
            <div className="flex items-center gap-2.5 min-w-0">
              <YesayaLogo size={38} className="shrink-0" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-display font-extrabold text-lg tracking-tight truncate">
                    Yesaya
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FFD9C2] text-[#B9380E] dark:bg-[#3B2318] dark:text-[#FF9D78]">
                    Link
                  </span>
                </div>
                <div className="text-[11px] text-[#6B625B] dark:text-[#A89F97]">from Skumo</div>
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleDarkMode}
              aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl hover:bg-[#FFF8F0] dark:hover:bg-[#26221F] transition-colors cursor-pointer"
            >
              {darkMode ? (
                <Sun className="w-4 h-4 text-[#FFB800]" />
              ) : (
                <Moon className="w-4 h-4 text-[#5C544E]" />
              )}
            </button>
          </div>

          {/* 5 Navigation Tabs */}
          <nav className="space-y-1" aria-label="Primary navigation">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl flex items-center justify-between text-sm font-semibold transition-all cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'solar-gradient text-white shadow-xs'
                      : 'text-[#5C544E] dark:text-[#B5ABA2] hover:bg-[#FFF8F0] dark:hover:bg-[#26221F] hover:text-[#141414] dark:hover:text-[#F7F2EC]'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Icon className="w-4.5 h-4.5 shrink-0" />
                    <span>{item.label}</span>
                  </span>
                  {item.badge !== undefined && item.badge > 0 && (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-mono tabular-nums font-bold ${
                        isActive
                          ? 'bg-white/25 text-white'
                          : 'bg-[#FFD9C2] text-[#B9380E] dark:bg-[#3B2318] dark:text-[#FF9D78]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom rail: 1-tap APK banner + Current User */}
        <div className="space-y-3">
          <a
            href={ANDROID_APK_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="block p-3.5 rounded-2xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EBDCCB] dark:border-[#2C2724] hover:border-[#FF5C28] transition-colors group"
          >
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="text-xs font-bold text-[#141414] dark:text-[#F7F2EC]">
                Get Android App (.apk)
              </span>
              <Download className="w-4 h-4 text-[#FF5C28] group-hover:translate-y-0.5 transition-transform shrink-0" />
            </div>
            <p className="text-[11px] text-[#6B625B] dark:text-[#A89F97] leading-snug">
              1-tap direct install with live real-time sync.
            </p>
          </a>

          <button
            type="button"
            onClick={() => onSelectTab('profile')}
            className="w-full p-2.5 rounded-2xl hover:bg-[#FFF8F0] dark:hover:bg-[#26221F] flex items-center gap-3 transition-colors text-left cursor-pointer"
          >
            <Avatar photoData={profile.photoData} name={profile.displayName} size="sm" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-bold truncate">{profile.displayName}</div>
              <div className="text-xs font-mono text-[#6B625B] dark:text-[#A89F97] truncate">
                @{profile.username}
              </div>
            </div>
          </button>
        </div>
      </aside>

      {/* Mobile Compact Header */}
      {!hideMobileBottomNav && (
        <header className="md:hidden h-12 shrink-0 px-4 bg-white/95 dark:bg-[#1B1917]/95 backdrop-blur-md border-b border-[#EFE1D1] dark:border-[#2C2724] flex items-center justify-between gap-3 z-30">
          <div className="flex items-center gap-2 min-w-0">
            <YesayaLogo size={28} className="shrink-0" />
            <span className="font-display font-extrabold text-base tracking-tight truncate">
              Yesaya
            </span>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FFD9C2] text-[#B9380E] dark:bg-[#3B2318] dark:text-[#FF9D78]">
              Link
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <a
              href={ANDROID_APK_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FFF8F0] dark:bg-[#26221F] border border-[#EBDCCB] dark:border-[#36302B] text-[11px] font-semibold text-[#B9380E] dark:text-[#FF9D78]"
            >
              <Download className="w-3 h-3" />
              <span>APK</span>
            </a>
            <button
              type="button"
              onClick={onToggleDarkMode}
              aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-[#FFF8F0] dark:hover:bg-[#26221F] cursor-pointer"
            >
              {darkMode ? (
                <Sun className="w-4 h-4 text-[#FFB800]" />
              ) : (
                <Moon className="w-4 h-4 text-[#5C544E]" />
              )}
            </button>
          </div>
        </header>
      )}

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
        {children}
      </main>

      {/* Mobile Bottom Navigation Bar */}
      {!hideMobileBottomNav && (
        <nav
          aria-label="Mobile navigation"
          className="md:hidden shrink-0 bg-white/95 dark:bg-[#1B1917]/95 backdrop-blur-md border-t border-[#EFE1D1] dark:border-[#2C2724] grid grid-cols-5 items-center h-[60px] pb-safe z-40"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                  isActive
                    ? 'text-[#FF5C28]'
                    : 'text-[#6B625B] dark:text-[#A89F97]'
                }`}
              >
                <div className="relative">
                  <Icon className="w-5 h-5" />
                  {item.badge !== undefined && item.badge > 0 && (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full solar-gradient text-white text-[9px] font-mono tabular-nums font-bold flex items-center justify-center">
                      {item.badge > 9 ? '9+' : item.badge}
                    </span>
                  )}
                </div>
                <span className="text-[10px] font-semibold tracking-tight whitespace-nowrap">
                  {item.label}
                </span>
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
};
