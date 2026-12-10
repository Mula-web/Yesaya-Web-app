import type { FirestoreTimestampLike } from '../types/yesaya';

export function roundCoordTo1Km(coord: number): number {
  return Math.round(coord * 100) / 100;
}

export function haversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function timestampToMs(ts: FirestoreTimestampLike): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  if (typeof ts === 'object') {
    if ('toMillis' in ts && typeof ts.toMillis === 'function') {
      return ts.toMillis();
    }
    if ('seconds' in ts && typeof ts.seconds === 'number') {
      return ts.seconds * 1000 + Math.round((ts.nanoseconds || 0) / 1_000_000);
    }
  }
  return 0;
}

export function formatRelativeTime(ts: FirestoreTimestampLike): string {
  const ms = timestampToMs(ts);
  if (!ms) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 45) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  const days = Math.floor(diffSec / 86400);
  if (days < 7) return `${days}d`;
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatMessageTime(ts: FirestoreTimestampLike): string {
  const ms = timestampToMs(ts);
  if (!ms) return '';
  return new Date(ms).toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function getChatDayKey(ts: FirestoreTimestampLike): string {
  const ms = timestampToMs(ts);
  const d = ms ? new Date(ms) : new Date();
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

export function formatChatDateDivider(ts: FirestoreTimestampLike): string {
  const ms = timestampToMs(ts);
  if (!ms) return 'Today';
  const target = new Date(ms);
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const targetStart = new Date(
    target.getFullYear(),
    target.getMonth(),
    target.getDate(),
  ).getTime();
  const diffDays = Math.round((todayStart - targetStart) / 86_400_000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays > 1 && diffDays < 7) {
    return target.toLocaleDateString(undefined, { weekday: 'long' });
  }
  return target.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: target.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
  });
}

export function formatDurationMs(ms?: number): string {
  if (!ms || ms <= 0) return '0:00';
  const totalSec = Math.round(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export async function requestBrowserLocation(): Promise<{ latitude: number; longitude: number }> {
  if (!('geolocation' in navigator)) {
    throw new Error('Geolocation is not supported in this browser.');
  }
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          latitude: roundCoordTo1Km(pos.coords.latitude),
          longitude: roundCoordTo1Km(pos.coords.longitude),
        });
      },
      (err) => {
        reject(new Error(err.message || 'Location permission denied.'));
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 },
    );
  });
}
