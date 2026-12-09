const EMAIL_REGEX = /[^\s@]+@[^\s@]+\.[^\s@]+/i;

export function containsEmail(value?: string | null): boolean {
  if (!value) return false;
  return EMAIL_REGEX.test(value.trim());
}

export function cleanUsernameValue(username?: string | null): string {
  if (!username) return '';
  const trimmed = username.trim().replace(/^@+/, '');
  if (!trimmed || containsEmail(trimmed)) return '';
  return trimmed;
}

/**
 * Formats a user's public identity strictly as their selected @username.
 * Never returns an email address under any circumstance.
 */
export function toUsernameLabel(
  username?: string | null,
  fallbackLabel?: string | null,
): string {
  const cleanUser = cleanUsernameValue(username);
  if (cleanUser) {
    return `@${cleanUser}`;
  }

  const cleanFallback = (fallbackLabel || '').trim();
  if (cleanFallback && !containsEmail(cleanFallback)) {
    return cleanFallback.startsWith('@') ? cleanFallback : `@${cleanFallback}`;
  }

  return '@yesaya_user';
}
