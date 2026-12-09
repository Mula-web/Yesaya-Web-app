import React from 'react';
import {
  Compass,
  MessageCircle,
  Moon,
  Radio,
  Sparkles,
  Sun,
  User,
} from 'lucide-react';
import { cleanUsernameValue, toUsernameLabel } from '../lib/identity';
import type { MainTab, UserProfile } from '../types/yesaya';
import { Avatar } from './Avatar';
import { YesayaLogo, YesayaWordmark } from './YesayaLogo';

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
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex flex-col w-64 shrink-0 bg-white dark:bg-[#1B1917] border-r border-[#EFE1D1] dark:border-[#2C2724] p-4 justify-between">
        <div className="space-y-6">
          <div className="flex items-center gap-3 px-2 pt-1">
            <YesayaLogo size={38} className="shrink-0" />
            <div className="min-w-0">
              <div className="font-display font-extrabold text-lg tracking-tight leading-none">
                <YesayaWordmark />
              </div>
              <div className="text-[11px] text-[#6B625B] dark:text-[#A89F97] mt-1">
                From Skumo
              </div>
            </div>
          </div>

          <nav className="space-y-1" aria-label="Primary navigation">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl flex items-center justify-between text-sm transition-all cursor-pointer ${
                    isActive
                      ? 'solar-gradient text-white font-bold shadow-xs'
                      : 'text-[#4B433D] dark:text-[#CFC7BF] font-semibold hover:bg-[#FFF8F0] dark:hover:bg-[#26221F]'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Icon className="w-5 h-5 shrink-0" />
                    <span>{item.label}</span>
                  </span>
                  {item.badge !== undefined && item.badge > 0 && (
                    <span
                      className={`min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-mono tabular-nums font-bold flex items-center justify-center ${
                        isActive
                          ? 'bg-white/25 text-white'
                          : 'bg-[#FFD9C2] text-[#9E2F0A] dark:bg-[#3B2318] dark:text-[#FFB394]'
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

        <div className="space-y-2 pt-4 border-t border-[#EFE1D1] dark:border-[#2C2724]">
          <button
            type="button"
            onClick={() => onSelectTab('profile')}
            className="w-full p-2.5 rounded-2xl hover:bg-[#FFF8F0] dark:hover:bg-[#26221F] flex items-center gap-3 text-left transition-colors cursor-pointer"
          >
            <Avatar
              photoData={profile.photoData}
              name={cleanUsernameValue(profile.username) || 'Y'}
              size="sm"
            />
            <div className="min-w-0 flex-1">
              <div className="font-mono font-bold text-sm truncate">
                {toUsernameLabel(profile.username)}
              </div>
              <div className="text-[11px] text-[#6B625B] dark:text-[#A89F97] truncate">
                {profile.locationName || 'From Skumo'}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={onToggleDarkMode}
            className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EBDCCB] dark:border-[#2C2724] text-xs font-semibold flex items-center justify-between cursor-pointer"
          >
            <span>{darkMode ? 'Dark Mode' : 'Light Mode'}</span>
            {darkMode ? (
              <Sun className="w-4 h-4 text-[#FFB800]" />
            ) : (
              <Moon className="w-4 h-4 text-[#5C544E]" />
            )}
          </button>
        </div>
      </aside>

      {/* Mobile Top Bar */}
      {!hideMobileBottomNav && (
        <header className="md:hidden h-14 shrink-0 px-4 bg-white dark:bg-[#1B1917] border-b border-[#EFE1D1] dark:border-[#2C2724] flex items-center justify-between gap-3 z-30">
          <div className="flex items-center gap-2.5 min-w-0">
            <YesayaLogo size={30} className="shrink-0" />
            <div className="min-w-0">
              <span className="font-display font-extrabold text-base tracking-tight">
                <YesayaWordmark />
              </span>
              <span className="text-[11px] text-[#6B625B] dark:text-[#A89F97] ml-1.5">
                From Skumo
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onToggleDarkMode}
            aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EBDCCB] dark:border-[#2C2724] cursor-pointer"
          >
            {darkMode ? (
              <Sun className="w-4 h-4 text-[#FFB800]" />
            ) : (
              <Moon className="w-4 h-4 text-[#5C544E]" />
            )}
          </button>
        </header>
      )}

      {/* Main Content */}
      <main className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
        {children}
      </main>

      {/* Mobile Bottom Navigation */}
      {!hideMobileBottomNav && (
        <nav
          aria-label="Mobile navigation"
          className="md:hidden shrink-0 bg-white dark:bg-[#1B1917] border-t border-[#EFE1D1] dark:border-[#2C2724] grid grid-cols-5 items-center h-[60px] pb-safe z-40"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                  isActive
                    ? 'text-[#FF5C28]'
                    : 'text-[#6B625B] dark:text-[#A89F97]'
                }`}
              >
                <div className="relative">
                  <Icon className="w-5 h-5" />
                  {item.badge !== undefined && item.badge > 0 && (
                    <span className="absolute -top-1.5 -right-2 min-w-[16px] h-4 px-1 rounded-full solar-gradient text-white text-[9px] font-mono tabular-nums font-bold flex items-center justify-center">
                      {item.badge > 9 ? '9+' : item.badge}
                    </span>
                  )}
                </div>
                <span className="text-[10px] font-semibold">{item.label}</span>
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
};
