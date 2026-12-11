import React from 'react';
import {
  Compass,
  Download,
  MessageCircle,
  Moon,
  Radio,
  Sun,
  User,
  WifiOff,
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
  isOnline?: boolean;
  pendingRequestsCount: number;
  unreadChatsCount: number;
  activeStatusesCount: number;
  hideMobileBottomNav?: boolean;
  isAppInstalled?: boolean;
  onInstallAppClick?: () => void;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  activeTab,
  onSelectTab,
  profile,
  darkMode,
  onToggleDarkMode,
  isOnline = true,
  pendingRequestsCount,
  unreadChatsCount,
  activeStatusesCount,
  hideMobileBottomNav = false,
  isAppInstalled = false,
  onInstallAppClick,
  children,
}) => {
  const navItems: Array<{
    id: MainTab;
    label: string;
    mobileLabel: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    {
      id: 'chats',
      label: 'Chats',
      mobileLabel: 'Chats',
      icon: MessageCircle,
      badge: unreadChatsCount,
    },
    {
      id: 'discover',
      label: 'Discover',
      mobileLabel: 'Discover',
      icon: Compass,
      badge: pendingRequestsCount,
    },
    {
      id: 'status',
      label: 'Status',
      mobileLabel: 'Status',
      icon: Radio,
      badge: activeStatusesCount,
    },
    {
      id: 'profile',
      label: 'Profile',
      mobileLabel: 'Profile',
      icon: User,
    },
  ];

  return (
    <div className="min-h-screen h-screen flex flex-col md:flex-row bg-[#F7F6F2] dark:bg-[#101416] text-[#182026] dark:text-[#EBF0F2] overflow-hidden">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex flex-col w-64 shrink-0 bg-white dark:bg-[#171D20] border-r border-[#E4DFD6] dark:border-[#263035] p-4 justify-between">
        <div className="space-y-6">
          <div className="flex items-center gap-3 px-2 pt-1">
            <YesayaLogo size={38} className="shrink-0" />
            <div className="min-w-0">
              <div className="font-display font-extrabold text-lg tracking-tight leading-none">
                <YesayaWordmark />
              </div>
              <div className="text-[11px] text-[#5A6570] dark:text-[#9BA7AE] mt-1">
                Let&apos;s Link. · From Skumo
              </div>
            </div>
          </div>

          <nav className="space-y-1.5" aria-label="Primary navigation">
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
                      : 'text-[#39454E] dark:text-[#CBD4D9] font-semibold hover:bg-[#F7F6F2] dark:hover:bg-[#1E262A]'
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
                          : 'bg-[#FBE4DA] text-[#A23613] dark:bg-[#2F211B] dark:text-[#F69F7D]'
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

        <div className="space-y-2 pt-4 border-t border-[#E4DFD6] dark:border-[#263035]">
          <button
            type="button"
            onClick={() => onSelectTab('profile')}
            className="w-full p-2.5 rounded-2xl hover:bg-[#F7F6F2] dark:hover:bg-[#1E262A] flex items-center gap-3 text-left transition-colors cursor-pointer"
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
              <div className="text-[11px] text-[#5A6570] dark:text-[#9BA7AE] truncate">
                {profile.locationName || 'From Skumo'}
              </div>
            </div>
          </button>

          {!isAppInstalled && onInstallAppClick && (
            <button
              type="button"
              onClick={onInstallAppClick}
              className="w-full min-h-[40px] px-3 py-2 rounded-xl solar-gradient text-white text-xs font-bold flex items-center justify-between cursor-pointer shadow-2xs"
            >
              <span>Add App Icon</span>
              <Download className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            onClick={onToggleDarkMode}
            className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-xs font-semibold flex items-center justify-between cursor-pointer"
          >
            <span>{darkMode ? 'Dark Mode' : 'Light Mode'}</span>
            {darkMode ? (
              <Sun className="w-4 h-4 text-[#EEA83A]" />
            ) : (
              <Moon className="w-4 h-4 text-[#5A6570]" />
            )}
          </button>
        </div>
      </aside>

      {/* Mobile Top Bar */}
      {!hideMobileBottomNav && (
        <header className="md:hidden h-14 shrink-0 px-4 bg-white dark:bg-[#171D20] border-b border-[#E4DFD6] dark:border-[#263035] flex items-center justify-between gap-2 z-30">
          <div className="flex items-center gap-2.5 min-w-0">
            <YesayaLogo size={30} className="shrink-0" />
            <div className="min-w-0 truncate">
              <span className="font-display font-extrabold text-base tracking-tight">
                <YesayaWordmark />
              </span>
              <span className="text-[11px] text-[#5A6570] dark:text-[#9BA7AE] ml-1.5">
                From Skumo
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {!isAppInstalled && onInstallAppClick && (
              <button
                type="button"
                onClick={onInstallAppClick}
                aria-label="Add app icon"
                className="min-h-[34px] px-2.5 py-1.5 rounded-xl solar-gradient text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Add App</span>
              </button>
            )}
            <button
              type="button"
              onClick={onToggleDarkMode}
              aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] cursor-pointer shrink-0"
            >
              {darkMode ? (
                <Sun className="w-4 h-4 text-[#EEA83A]" />
              ) : (
                <Moon className="w-4 h-4 text-[#5A6570]" />
              )}
            </button>
          </div>
        </header>
      )}

      {/* Main Content */}
      <main className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
        {!isOnline && (
          <div className="shrink-0 px-4 py-1.5 bg-[#263035] text-[#EBF0F2] text-xs font-medium flex items-center justify-center gap-2">
            <WifiOff className="w-3.5 h-3.5 text-[#EEA83A]" />
            <span>You&apos;re offline — viewing your cached chats &amp; links</span>
          </div>
        )}
        {children}
      </main>

      {/* Mobile Bottom Navigation — 4 Panels: Chats -> Discover -> Status -> Profile */}
      {!hideMobileBottomNav && (
        <nav
          aria-label="Mobile navigation"
          className="md:hidden shrink-0 bg-white dark:bg-[#171D20] border-t border-[#E4DFD6] dark:border-[#263035] grid grid-cols-4 items-center h-[60px] pb-safe z-40"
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
                    ? 'text-[#E55828]'
                    : 'text-[#5A6570] dark:text-[#9BA7AE]'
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
                <span className="text-[10px] font-semibold">{item.mobileLabel}</span>
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
};
