import { useEffect } from 'react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import { timestampToMs } from './geo';
import type { FirestoreTimestampLike, UserPresence } from '../types/yesaya';

const ONLINE_WINDOW_MS = 3 * 60 * 1000;
const HEARTBEAT_INTERVAL_MS = 45 * 1000;

export function getPresenceVisibilityStorageKey(uid: string): string {
  return `yesaya_show_online_${uid}`;
}

export function loadShowOnlineStatus(uid?: string | null): boolean {
  if (!uid || typeof window === 'undefined') return true;
  const saved = localStorage.getItem(getPresenceVisibilityStorageKey(uid));
  return saved === null ? true : saved === 'true';
}

export function saveShowOnlineStatus(uid: string, visible: boolean): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(getPresenceVisibilityStorageKey(uid), String(visible));
}

export async function writeUserPresence(params: {
  userId: string;
  isOnline: boolean;
  showOnlineStatus: boolean;
}): Promise<void> {
  const { userId, isOnline, showOnlineStatus } = params;
  if (!userId) return;
  try {
    await setDoc(
      doc(db, 'presence', userId),
      {
        userId,
        isOnline,
        showOnlineStatus,
        lastActiveAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
  } catch {
    // Non-fatal background heartbeat error
  }
}

export function usePresenceHeartbeat(
  userId: string | undefined,
  showOnlineStatus: boolean,
): void {
  useEffect(() => {
    if (!userId) return;

    let cancelled = false;
    const syncPresence = (online: boolean) => {
      if (cancelled) return;
      void writeUserPresence({
        userId,
        isOnline: online && showOnlineStatus,
        showOnlineStatus,
      });
    };

    const isVisible =
      typeof document === 'undefined' ? true : document.visibilityState === 'visible';
    syncPresence(isVisible);

    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine !== false) {
        syncPresence(true);
      }
    }, HEARTBEAT_INTERVAL_MS);

    const onVisibilityChange = () => {
      syncPresence(document.visibilityState === 'visible');
    };

    const onOnline = () => {
      syncPresence(document.visibilityState === 'visible');
    };

    const onPageHide = () => {
      void writeUserPresence({
        userId,
        isOnline: false,
        showOnlineStatus,
      });
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', onVisibilityChange);
    window.addEventListener('pageshow', onOnline);
    window.addEventListener('online', onOnline);
    window.addEventListener('pagehide', onPageHide);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', onVisibilityChange);
      window.removeEventListener('pageshow', onOnline);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [userId, showOnlineStatus]);
}

export function formatPresenceStatus(
  presence: UserPresence | undefined,
  fallbackTimestamp?: FirestoreTimestampLike,
  viewerShowOnlineStatus = true,
  targetShowOnlineStatus = true,
): { isOnline: boolean; label: string } | null {
  if (!viewerShowOnlineStatus || targetShowOnlineStatus === false) {
    return null;
  }
  if (presence && presence.showOnlineStatus === false) {
    return null;
  }

  const lastMs = timestampToMs(presence?.lastActiveAt || presence?.updatedAt || fallbackTimestamp);
  if (!lastMs) {
    return presence?.isOnline ? { isOnline: true, label: 'Online' } : null;
  }

  const diffMs = Math.max(0, Date.now() - lastMs);
  if (presence?.isOnline && diffMs <= ONLINE_WINDOW_MS) {
    return { isOnline: true, label: 'Online' };
  }

  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) {
    return { isOnline: false, label: 'Last seen just now' };
  }
  if (diffMin < 60) {
    return { isOnline: false, label: `Last seen ${diffMin}m ago` };
  }

  const lastDate = new Date(lastMs);
  const nowDate = new Date();
  const timeStr = lastDate.toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });

  if (lastDate.toDateString() === nowDate.toDateString()) {
    return { isOnline: false, label: `Last seen today at ${timeStr}` };
  }

  const yesterday = new Date(nowDate);
  yesterday.setDate(yesterday.getDate() - 1);
  if (lastDate.toDateString() === yesterday.toDateString()) {
    return { isOnline: false, label: `Last seen yesterday at ${timeStr}` };
  }

  const dateLabel = lastDate.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
  return { isOnline: false, label: `Last seen ${dateLabel}` };
}
