import React, { useState } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import { signOut } from 'firebase/auth';
import {
  Check,
  Copy,
  Edit3,
  LogOut,
  MapPin,
  Moon,
  Share2,
  Sun,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import { cleanUsernameValue, toUsernameLabel } from '../lib/identity';
import type { UserProfile } from '../types/yesaya';
import { Avatar } from './Avatar';

interface ProfileViewProps {
  firebaseUser: FirebaseUser;
  profile: UserProfile;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onEditProfile: () => void;
  linkedCount: number;
}

export const ProfileView: React.FC<ProfileViewProps> = ({
  firebaseUser,
  profile,
  darkMode,
  onToggleDarkMode,
  onEditProfile,
  linkedCount,
}) => {
  const [copied, setCopied] = useState(false);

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

  const handleSignOut = async () => {
    await signOut(auth);
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-3xl mx-auto space-y-5">
        {/* Profile Header Card */}
        <section className="bg-white dark:bg-[#1B1917] border border-[#EFE1D1] dark:border-[#2C2724] rounded-3xl p-6 sm:p-7 space-y-5 shadow-2xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4 min-w-0">
              <Avatar
                photoData={profile.photoData}
                name={cleanUsernameValue(profile.username) || 'Y'}
                size="xl"
              />
              <div className="min-w-0 space-y-1">
                <h1 className="font-display text-2xl font-extrabold tracking-tight truncate font-mono">
                  {toUsernameLabel(profile.username)}
                </h1>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#6B625B] dark:text-[#A89F97]">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-[#FF5C28]" />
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
            <p className="text-sm text-[#3E3732] dark:text-[#D8D0C8] leading-relaxed">
              {profile.bio}
            </p>
          )}

          {profile.interests && profile.interests.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-2 border-t border-[#F4E9DC] dark:border-[#2C2724]">
              {profile.interests.map((interest) => (
                <span
                  key={interest}
                  className="px-3 py-1 rounded-xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EFE1D1] dark:border-[#2C2724] text-xs font-semibold text-[#5C544E] dark:text-[#CFC7BF]"
                >
                  {interest}
                </span>
              ))}
            </div>
          )}
        </section>

        {/* Invite Friends */}
        <section className="bg-white dark:bg-[#1B1917] border border-[#EFE1D1] dark:border-[#2C2724] rounded-3xl p-6 space-y-3">
          <div>
            <h2 className="font-display font-bold text-base">Invite Friends</h2>
            <p className="text-xs text-[#6B625B] dark:text-[#A89F97]">
              Share your link so friends go straight to @{profile.username}.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              readOnly
              value={inviteUrl}
              className="flex-1 px-3.5 py-2.5 rounded-xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EBDCCB] dark:border-[#2C2724] text-xs font-mono text-[#5C544E] dark:text-[#B5ABA2]"
            />
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopyInvite}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#FFD9C2] dark:bg-[#3B2318] text-[#9E2F0A] dark:text-[#FFB394] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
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

        {/* Preferences & Account */}
        <section className="bg-white dark:bg-[#1B1917] border border-[#EFE1D1] dark:border-[#2C2724] rounded-3xl divide-y divide-[#F4E9DC] dark:divide-[#2C2724] overflow-hidden">
          <div className="p-5 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              {darkMode ? (
                <Moon className="w-5 h-5 text-[#FFB800]" />
              ) : (
                <Sun className="w-5 h-5 text-[#FF5C28]" />
              )}
              <div>
                <div className="text-sm font-bold">Appearance</div>
                <div className="text-xs text-[#6B625B] dark:text-[#A89F97]">
                  {darkMode ? 'Dark Mode' : 'Light Mode'}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleDarkMode}
              className="px-4 py-2 rounded-xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EBDCCB] dark:border-[#2C2724] text-xs font-bold cursor-pointer"
            >
              Switch to {darkMode ? 'Light' : 'Dark'}
            </button>
          </div>

          <div className="p-5 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="text-sm font-bold">Account</div>
              <div className="text-xs font-mono text-[#6B625B] dark:text-[#A89F97] truncate">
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
