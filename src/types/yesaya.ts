import type { Timestamp, FieldValue } from 'firebase/firestore';

export const ANDROID_APK_URL =
  'https://drive.google.com/uc?export=download&id=1sVteMbWWbmS09SX5GwX-kiCjTJVFv-7s';

export const MAX_AVATAR_B64_CHARS = 300_000;
export const MAX_STATUS_B64_CHARS = 450_000;
export const MAX_CHAT_MEDIA_B64_CHARS = 750_000;
export const MAX_INTERESTS = 15;
export const MAX_BIO_LENGTH = 180;
export const MAX_DISPLAY_NAME_LENGTH = 50;
export const USERNAME_REGEX = /^[a-z0-9_]{3,24}$/;
export const STATUS_TTL_MS = 24 * 60 * 60 * 1000;

export const PRESET_INTERESTS = [
  'Coffee',
  'Photography',
  'Hiking',
  'Music',
  'Design',
  'Tech',
  'Coding',
  'Gaming',
  'Books',
  'Cooking',
  'Fitness',
  'Running',
  'Travel',
  'Art',
  'Film',
  'Startups',
  'Cycling',
  'Languages',
];

export const STATUS_BG_SWATCHES = [
  { hex: '#FF5C28', label: 'Solar Orange' },
  { hex: '#E04819', label: 'Ember' },
  { hex: '#F59E0B', label: 'Amber Sun' },
  { hex: '#141414', label: 'Charcoal' },
  { hex: '#2563EB', label: 'Cobalt' },
  { hex: '#0F766E', label: 'Deep Teal' },
  { hex: '#7C3AED', label: 'Plum' },
];

export type FirestoreTimestampLike = Timestamp | FieldValue | { seconds: number; nanoseconds: number } | number | null | undefined;

export interface UserProfile {
  userId: string;
  username: string;
  displayName: string;
  bio: string;
  photoData?: string;
  interests: string[];
  interestsLower: string[];
  discoverable: boolean;
  latitude?: number;
  longitude?: number;
  locationName: string;
  searchRadiusKm: number;
  createdAt?: FirestoreTimestampLike;
  updatedAt?: FirestoreTimestampLike;
}

export type LinkRequestStatus = 'pending' | 'accepted' | 'declined';

export interface LinkRequest {
  id: string;
  fromUserId: string;
  toUserId: string;
  memberUids: string[];
  fromUsername: string;
  fromDisplayName: string;
  fromPhotoData?: string;
  toUsername: string;
  toDisplayName: string;
  toPhotoData?: string;
  sharedInterests: string[];
  introMessage: string;
  status: LinkRequestStatus;
  createdAt?: FirestoreTimestampLike;
  updatedAt?: FirestoreTimestampLike;
}

export type ChatType = 'direct' | 'group';
export type MessageType = 'text' | 'image' | 'video' | 'voice';
export type LastMessageType = 'none' | MessageType;

export interface ChatThread {
  id: string;
  type: ChatType;
  title: string;
  description: string;
  memberUids: string[];
  adminUids: string[];
  memberNames: Record<string, string>;
  lastMessageText: string;
  lastMessageType: LastMessageType;
  lastMessageSenderId: string;
  lastMessageAt?: FirestoreTimestampLike;
  createdBy: string;
  createdAt?: FirestoreTimestampLike;
  updatedAt?: FirestoreTimestampLike;
}

export interface ChatMessage {
  id: string;
  chatId: string;
  senderId: string;
  senderName: string;
  memberUids: string[];
  messageType: MessageType;
  text: string;
  mediaData?: string;
  mediaDurationMs?: number;
  createdAt?: FirestoreTimestampLike;
}

export type StatusType = 'text' | 'image';

export interface StatusItem {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  authorPhotoData?: string;
  viewerUids: string[];
  viewedBy: string[];
  statusType: StatusType;
  text: string;
  bgColorHex: string;
  mediaData?: string;
  expiresAtMs: number;
  createdAt?: FirestoreTimestampLike;
  updatedAt?: FirestoreTimestampLike;
}

export type MainTab = 'chats' | 'discover' | 'status' | 'skumo' | 'profile';
