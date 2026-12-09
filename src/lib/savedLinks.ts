import { containsEmail } from './identity';

const STORAGE_PREFIX = 'yesaya_saved_links_';
export const MAX_SAVED_LINK_NAME_LENGTH = 40;

export type SavedLinkNamesMap = Record<string, string>;

export function loadSavedLinkNames(currentUserId: string): SavedLinkNamesMap {
  if (typeof window === 'undefined' || !currentUserId) return {};
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${currentUserId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};

    const clean: SavedLinkNamesMap = {};
    for (const [uid, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'string') {
        const trimmed = value.trim().slice(0, MAX_SAVED_LINK_NAME_LENGTH);
        if (trimmed && !containsEmail(trimmed)) {
          clean[uid] = trimmed;
        }
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function persistSavedLinkNames(
  currentUserId: string,
  map: SavedLinkNamesMap,
): void {
  if (typeof window === 'undefined' || !currentUserId) return;
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${currentUserId}`, JSON.stringify(map));
  } catch {
    // Ignore localStorage quota issues
  }
}
