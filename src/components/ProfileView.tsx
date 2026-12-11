import React, { useState } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import { signOut } from 'firebase/auth';
import {
  BellRing,
  Check,
  Copy,
  Download,
  Edit3,
  Eye,
  LogOut,
  MapPin,
  Moon,
  Share2,
  Sun,
} from 'lucide-react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { cleanUsernameValue, toUsernameLabel } from '../lib/identity';
import { saveShowOnlineStatus, writeUserPresence } from '../lib/presence';
import {
  loadNotificationsEnabled,
  requestAppNotificationPermission,
  saveNotificationsEnabled,
  sendOSNotification,
  sendTestWebPush,
  subscribeDeviceToWebPush,
  unsubscribeDeviceFromWebPush,
  type DeviceOsInfo,
} from '../lib/pwa';
import type { UserProfile } from '../types/yesaya';
import { Avatar } from './Avatar';
import { YesayaWordmark } from './YesayaLogo';

interface ProfileViewProps {
  firebaseUser: FirebaseUser;
  profile: UserProfile;
  darkMode: boolean;
  showOnlineStatus: boolean;
  onToggleShowOnlineStatus: (visible: boolean) => void;
  onToggleDarkMode: () => void;
  onEditProfile: () => void;
  linkedCount: number;
  isAppInstalled: boolean;
  isIosSafari: boolean;
  deviceOs?: DeviceOsInfo;
  canInstallNatively?: boolean;
  canPromptInstall: boolean;
  onInstallApp: () => Promise<'accepted' | 'dismissed' | 'ios' | 'unavailable'>;
}

export const ProfileView: React.FC<ProfileViewProps> = ({
  profile,
  darkMode,
  showOnlineStatus,
  onToggleShowOnlineStatus,
  onToggleDarkMode,
  onEditProfile,
  linkedCount,
  isAppInstalled,
  isIosSafari,
  deviceOs,
  canInstallNatively = false,
  canPromptInstall,
  onInstallApp,
}) => {
  const [copied, setCopied] = useState(false);
  const [notificationsEnabled, setNotificationsEnabled] = useState<boolean>(() =>
    loadNotificationsEnabled(),
  );
  const [notifStatusLabel, setNotifStatusLabel] = useState<string>(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'Not supported';
    return Notification.permission === 'granted'
      ? loadNotificationsEnabled()
        ? 'Active (messages, calls, requests & AI matches)'
        : 'Paused'
      : 'Tap Enable to receive alerts even when app is in background';
  });
  const [showIosHelp, setShowIosHelp] = useState(false);

  const inviteUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/?invite=${encodeURIComponent(profile.username)}`
      : `https://yesaya.app/?invite=${encodeURIComponent(profile.username)}`;

  const handleCopyInvite = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      // Fallback ignored
    }
  };

  const handleShareInvite = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: `Link with @${profile.username} on yesaya`,
          text: 'Join me on yesaya (From Skumo)!',
          url: inviteUrl,
        });
        return;
      } catch {
        // User cancelled or unsupported
      }
    }
    await handleCopyInvite();
  };

  const [sendingTestAlert, setSendingTestAlert] = useState(false);

  const handleToggleOnlineVisibility = async () => {
    const next = !showOnlineStatus;
    saveShowOnlineStatus(profile.userId, next);
    onToggleShowOnlineStatus(next);
    await Promise.all([
      writeUserPresence({
        userId: profile.userId,
        isOnline: next,
        showOnlineStatus: next,
      }),
      updateDoc(doc(db, 'users', profile.userId), {
        showOnlineStatus: next,
        updatedAt: serverTimestamp(),
      }).catch(() => {}),
    ]);
  };

  const handleToggleNotifications = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') {
      const perm = await requestAppNotificationPermission();
      if (perm === 'granted') {
        saveNotificationsEnabled(true);
        setNotificationsEnabled(true);
        await subscribeDeviceToWebPush({
          userId: profile.userId,
          username: profile.username,
          interests: profile.interests || [],
          locationName: profile.locationName,
        });
        setNotifStatusLabel('Active — background push enabled for events, people, messages & calls');
      } else {
        setNotifStatusLabel('Blocked in browser settings — allow notifications to enable');
      }
      return;
    }

    const next = !notificationsEnabled;
    saveNotificationsEnabled(next);
    setNotificationsEnabled(next);
    if (next) {
      await subscribeDeviceToWebPush({
        userId: profile.userId,
        username: profile.username,
        interests: profile.interests || [],
        locationName: profile.locationName,
      });
    } else {
      await unsubscribeDeviceFromWebPush();
    }
    setNotifStatusLabel(
      next ? 'Active — background push enabled for events, people, messages & calls' : 'Paused',
    );
  };

  const handleSendTestAlert = async () => {
    setSendingTestAlert(true);
    try {
      await subscribeDeviceToWebPush({
        userId: profile.userId,
        username: profile.username,
        interests: profile.interests || [],
        locationName: profile.locationName,
      });
      const pushOk = await sendTestWebPush();
      if (!pushOk) {
        await sendOSNotification({
          title: 'yesaya background alerts active',
          body: 'You will receive alerts for events to join and people who share your interests even when yesaya is closed.',
          tag: 'yesaya-test-local',
          url: '/?tab=discover',
        });
      }
      setNotifStatusLabel('Test alert dispatched! Background event & people alerts are ready.');
    } finally {
      setSendingTestAlert(false);
    }
  };

  const handleInstallClick = async () => {
    const outcome = await onInstallApp();
    if (outcome === 'ios' || outcome === 'unavailable') {
      setShowIosHelp(true);
    }
  };

  const handleSignOut = async () => {
    await writeUserPresence({
      userId: profile.userId,
      isOnline: false,
      showOnlineStatus,
    });
    await signOut(auth);
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-3xl mx-auto space-y-5">
        {/* Profile Header Card */}
        <section className="bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-3xl p-6 sm:p-7 space-y-5 shadow-2xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4 min-w-0">
              <Avatar
                photoData={profile.photoData}
                name={cleanUsernameValue(profile.username) || 'y'}
                size="xl"
              />
              <div className="min-w-0 space-y-1">
                <h1 className="font-display text-2xl font-extrabold tracking-tight truncate font-mono">
                  {toUsernameLabel(profile.username)}
                </h1>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#5A6570] dark:text-[#9BA7AE]">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-[#E55828]" />
                    {profile.locationName || 'Location not set'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {linkedCount} {linkedCount === 1 ? 'link' : 'links'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{profile.discoverable ? 'Discoverable' : 'Hidden'}</span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={onEditProfile}
              className="min-h-[40px] px-4 py-2 rounded-xl solar-gradient text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>Edit Profile</span>
            </button>
          </div>

          {profile.bio && (
            <p className="text-sm text-[#394248] dark:text-[#CBD3D7] leading-relaxed">
              {profile.bio}
            </p>
          )}

          {profile.interests && profile.interests.length > 0 && (
            <div className="text-xs text-[#5A6570] dark:text-[#9BA7AE] pt-3 border-t border-[#ECE7DF] dark:border-[#263035]">
              <span className="font-semibold text-[#182026] dark:text-[#EBF0F2]">
                Interests:
              </span>{' '}
              {profile.interests.join(' · ')}
            </div>
          )}
        </section>

        {/* Invite Friends */}
        <section className="bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-3xl p-6 space-y-3">
          <div>
            <h2 className="font-display font-bold text-base">Invite Friends</h2>
            <p className="text-xs text-[#5A6570] dark:text-[#9BA7AE]">
              Share your link so friends go straight to @{profile.username}.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              readOnly
              value={inviteUrl}
              className="flex-1 px-3.5 py-2.5 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-xs font-mono text-[#5A6570] dark:text-[#9BA7AE]"
            />
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopyInvite}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#FCE3D7] dark:bg-[#3A2117] text-[#A83814] dark:text-[#F4A184] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
              <button
                type="button"
                onClick={handleShareInvite}
                className="min-h-[40px] px-4 py-2 rounded-xl solar-gradient text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>Share</span>
              </button>
            </div>
          </div>
        </section>

        {/* Preferences, Notifications & App Install */}
        <section className="bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-3xl divide-y divide-[#ECE7DF] dark:divide-[#263035] overflow-hidden">
          <div className="p-5 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <Eye className="w-5 h-5 text-[#E55828] shrink-0" />
              <div>
                <div className="text-sm font-bold">Last Seen &amp; Online Status</div>
                <div className="text-xs text-[#5A6570] dark:text-[#9BA7AE]">
                  {showOnlineStatus ? (
                    <>
                      Visible on <YesayaWordmark /> — anyone can see when you&apos;re online or last seen
                    </>
                  ) : (
                    "Hidden — when you hide yours, you won't see others' last seen either"
                  )}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={handleToggleOnlineVisibility}
              className="px-4 py-2 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-xs font-bold cursor-pointer shrink-0"
            >
              {showOnlineStatus ? 'Hide Status' : 'Show Status'}
            </button>
          </div>

          <div className="p-5 space-y-2.5">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <BellRing className="w-5 h-5 text-[#E55828] shrink-0" />
                <div>
                  <div className="text-sm font-bold">Notifications &amp; Background Alerts</div>
                  <div className="text-xs text-[#5A6570] dark:text-[#9BA7AE]">
                    {notifStatusLabel}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {typeof window !== 'undefined' &&
                  'Notification' in window &&
                  Notification.permission === 'granted' &&
                  notificationsEnabled && (
                    <button
                      type="button"
                      onClick={handleSendTestAlert}
                      disabled={sendingTestAlert}
                      className="px-3 py-2 rounded-xl bg-[#FCE3D7] dark:bg-[#3A2117] text-[#A83814] dark:text-[#F4A184] text-xs font-bold cursor-pointer disabled:opacity-60"
                    >
                      {sendingTestAlert ? 'Sending...' : 'Test Alert'}
                    </button>
                  )}
                <button
                  type="button"
                  onClick={handleToggleNotifications}
                  className="px-4 py-2 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-xs font-bold cursor-pointer"
                >
                  {typeof window !== 'undefined' &&
                  'Notification' in window &&
                  Notification.permission === 'granted' &&
                  notificationsEnabled
                    ? 'Pause Alerts'
                    : 'Enable Alerts'}
                </button>
              </div>
            </div>
          </div>

          <div className="p-5 space-y-2.5">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <Download className="w-5 h-5 text-[#E55828] shrink-0" />
                <div>
                  <div className="text-sm font-bold">
                    <YesayaWordmark /> App Icon ({deviceOs?.label || 'Your Device'} ·{' '}
                    {deviceOs?.browserLabel || 'Browser'})
                  </div>
                  <div className="text-xs text-[#5A6570] dark:text-[#9BA7AE]">
                    {isAppInstalled
                      ? `Installed on your ${deviceOs?.label || 'device'} with offline support`
                      : `Add icon to your ${deviceOs?.label || 'device'} for instant launch & offline access`}
                  </div>
                </div>
              </div>
              {isAppInstalled ? (
                <span className="px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-xs font-bold shrink-0">
                  Installed
                </span>
              ) : (
                <button
                  type="button"
                  onClick={handleInstallClick}
                  className="px-4 py-2 rounded-xl solar-gradient text-white text-xs font-bold cursor-pointer shrink-0"
                >
                  {canInstallNatively
                    ? `Install on ${deviceOs?.label || 'Device'}`
                    : canPromptInstall
                      ? 'Add Icon'
                      : `Add to ${deviceOs?.label || 'Device'}`}
                </button>
              )}
            </div>

            {showIosHelp && !isAppInstalled && (
              <div className="p-3.5 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-xs text-[#5A6570] dark:text-[#9BA7AE] space-y-1.5">
                <div className="font-bold text-[#182026] dark:text-[#EBF0F2]">
                  Steps for {deviceOs?.label || 'your device'} ({deviceOs?.browserLabel || 'Browser'})
                </div>
                {deviceOs?.steps && deviceOs.steps.length > 0 ? (
                  <ol className="list-decimal list-inside space-y-1">
                    {deviceOs.steps.map((step, idx) => (
                      <li key={idx}>{step}</li>
                    ))}
                  </ol>
                ) : (
                  <p>
                    {isIosSafari
                      ? 'Tap the Share button in Safari, then choose "Add to Home Screen".'
                      : 'Open your browser menu and tap "Install app" or "Add to Home Screen".'}
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="p-5 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              {darkMode ? (
                <Moon className="w-5 h-5 text-[#ECA026] shrink-0" />
              ) : (
                <Sun className="w-5 h-5 text-[#E55828] shrink-0" />
              )}
              <div>
                <div className="text-sm font-bold">Appearance</div>
                <div className="text-xs text-[#5A6570] dark:text-[#9BA7AE]">
                  {darkMode ? 'Dark Slate Mode (eye-comfort)' : 'Soft Paper Light Mode'}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleDarkMode}
              className="px-4 py-2 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-xs font-bold cursor-pointer shrink-0"
            >
              Switch to {darkMode ? 'Light' : 'Dark'}
            </button>
          </div>

          <div className="p-5 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="text-sm font-bold">Account</div>
              <div className="text-xs font-mono text-[#5A6570] dark:text-[#9BA7AE] truncate">
                Signed in as {toUsernameLabel(profile.username)}
              </div>
            </div>
            <button
              type="button"
              onClick={handleSignOut}
              className="min-h-[40px] px-4 py-2 rounded-xl border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign Out</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};
