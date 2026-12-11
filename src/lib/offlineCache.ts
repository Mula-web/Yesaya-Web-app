import type {
  ChatMessage,
  ChatThread,
  DiscoverListing,
  LinkRequest,
  StatusItem,
  UserPresence,
  UserProfile,
} from '../types/yesaya';

const PREFIX = 'yesaya_offline_v1_';

function normalizeForCache(val: unknown): unknown {
  if (val === null || val === undefined) return val;
  if (typeof val === 'object' && 'toMillis' in (val as Record<string, unknown>)) {
    const fn = (val as { toMillis?: () => number }).toMillis;
    if (typeof fn === 'function') {
      try {
        return fn.call(val);
      } catch {
        return Date.now();
      }
    }
  }
  if (typeof val === 'object' && 'seconds' in (val as Record<string, unknown>)) {
    const rec = val as { seconds?: unknown; nanoseconds?: unknown };
    if (typeof rec.seconds === 'number') {
      return rec.seconds * 1000 + Math.floor(Number(rec.nanoseconds || 0) / 1e6);
    }
  }
  if (Array.isArray(val)) {
    return val.map(normalizeForCache);
  }
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = normalizeForCache(v);
    }
    return out;
  }
  return val;
}

export function saveOfflineItem<T>(key: string, data: T): void {
  if (typeof window === 'undefined') return;
  try {
    const serialized = JSON.stringify(normalizeForCache(data));
    localStorage.setItem(`${PREFIX}${key}`, serialized);
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function loadOfflineItem<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${PREFIX}${key}`);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export interface OfflineAppSnapshot {
  profile: UserProfile | null;
  chats: ChatThread[];
  linkRequests: LinkRequest[];
  listings: DiscoverListing[];
  statuses: StatusItem[];
  discoverableUsers: UserProfile[];
  presenceMap: Record<string, UserPresence>;
}

export function loadOfflineAppSnapshot(uid: string): Partial<OfflineAppSnapshot> {
  return {
    profile: loadOfflineItem<UserProfile>(`profile_${uid}`),
    chats: loadOfflineItem<ChatThread[]>(`chats_${uid}`) || undefined,
    linkRequests: loadOfflineItem<LinkRequest[]>(`requests_${uid}`) || undefined,
    listings: loadOfflineItem<DiscoverListing[]>(`listings_${uid}`) || undefined,
    statuses: loadOfflineItem<StatusItem[]>(`statuses_${uid}`) || undefined,
    discoverableUsers: loadOfflineItem<UserProfile[]>(`users_${uid}`) || undefined,
    presenceMap: loadOfflineItem<Record<string, UserPresence>>(`presence_${uid}`) || undefined,
  };
}

export function saveOfflineMessages(chatId: string, messages: ChatMessage[]): void {
  // Keep lightweight offline history (strip huge base64 payloads over 120KB if needed so quota isn't exhausted)
  const compact = messages.slice(-80).map((m) => {
    if (m.mediaData && m.mediaData.length > 120_000) {
      const { mediaData: _omit, ...rest } = m;
      return rest;
    }
    return m;
  });
  saveOfflineItem(`msgs_${chatId}`, compact);
}

export function loadOfflineMessages(chatId: string): ChatMessage[] {
  return loadOfflineItem<ChatMessage[]>(`msgs_${chatId}`) || [];
}
