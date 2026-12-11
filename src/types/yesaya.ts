import type { Timestamp, FieldValue } from 'firebase/firestore';

export const MAX_AVATAR_B64_CHARS = 300_000;
export const MAX_STATUS_B64_CHARS = 750_000;
export const MAX_CHAT_MEDIA_B64_CHARS = 750_000;
export const MAX_DOCUMENT_B64_CHARS = 750_000;
export const MAX_INTERESTS = 15;
export const MAX_BIO_LENGTH = 180;
export const MAX_DISPLAY_NAME_LENGTH = 50;
export const USERNAME_REGEX = /^[a-z0-9_]{3,24}$/;
export const STATUS_TTL_MS = 24 * 60 * 60 * 1000;

export const PRESET_INTERESTS = [
  'Soccer',
  'Business',
  'Accounting',
  'Chess',
  'Coffee',
  'Photography',
  'Hiking',
  'Music',
  'Design',
  'Tech',
  'Coding',
  'Cooking',
  'Fitness',
  'Running',
  'Travel',
  'Startups',
  'Teaching',
  'Housekeeping',
];

export const STATUS_BG_SWATCHES = [
  { hex: '#E55828', label: 'Warm Terracotta' },
  { hex: '#C2410C', label: 'Burnt Amber' },
  { hex: '#0F766E', label: 'Deep Teal' },
  { hex: '#1E293B', label: 'Night Slate' },
  { hex: '#2563EB', label: 'Cobalt' },
  { hex: '#6D28D9', label: 'Plum' },
  { hex: '#3F6212', label: 'Olive Sage' },
];

export type FirestoreTimestampLike =
  | Timestamp
  | FieldValue
  | { seconds: number; nanoseconds: number }
  | number
  | null
  | undefined;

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
  showOnlineStatus?: boolean;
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
export type MessageType = 'text' | 'image' | 'video' | 'voice' | 'document';
export type LastMessageType = 'none' | MessageType;

export interface MessageReplyPreview {
  messageId: string;
  senderName: string;
  text: string;
  messageType: MessageType;
}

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
  lastMessageDeliveredTo?: string[];
  lastMessageSeenBy?: string[];
  readAtBy?: Record<string, FirestoreTimestampLike>;
  unreadCountBy?: Record<string, number>;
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
  fileName?: string;
  fileMimeType?: string;
  fileSizeBytes?: number;
  replyTo?: MessageReplyPreview;
  deliveredTo?: string[];
  seenBy?: string[];
  createdAt?: FirestoreTimestampLike;
}

export type StatusType = 'text' | 'image' | 'video' | 'voice';

export interface StatusItem {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  authorPhotoData?: string;
  viewerUids: string[];
  viewedBy: string[];
  viewedAtBy?: Record<string, number>;
  statusType: StatusType;
  text: string;
  bgColorHex: string;
  mediaData?: string;
  mediaDurationMs?: number;
  expiresAtMs: number;
  createdAt?: FirestoreTimestampLike;
  updatedAt?: FirestoreTimestampLike;
}

export interface UserPresence {
  userId: string;
  isOnline: boolean;
  showOnlineStatus: boolean;
  lastActiveAt?: FirestoreTimestampLike;
  updatedAt?: FirestoreTimestampLike;
}

export type ListingKind = 'activity' | 'opportunity';
export type ListingSubtype =
  | 'activity'
  | 'seminar'
  | 'hiring'
  | 'seeking_work'
  | 'partner'
  | 'other';
export type ListingMode = 'physical' | 'online';
export type ListingVisibility = 'links' | 'nearby' | 'anywhere';

export interface DiscoverListing {
  id: string;
  kind: ListingKind;
  listingSubtype: ListingSubtype;
  creatorId: string;
  creatorUsername: string;
  creatorPhotoData?: string;
  title: string;
  description: string;
  lookingFor: string;
  category: string;
  tags: string[];
  tagsLower: string[];
  mode: ListingMode;
  areaName: string;
  latitude?: number;
  longitude?: number;
  visibility: ListingVisibility;
  radiusKm: number;
  linkedUids: string[];
  startDate: string;
  startTime: string;
  deadlineDate: string;
  status: 'open' | 'closed';
  joinRequestCount: number;
  createdAt?: FirestoreTimestampLike;
  updatedAt?: FirestoreTimestampLike;
}

export type CallMediaType = 'audio' | 'video';
export type CallStatus = 'ringing' | 'accepted' | 'declined' | 'ended' | 'missed';

export interface CallSession {
  id: string;
  callerId: string;
  calleeId: string;
  memberUids: string[];
  callerUsername: string;
  calleeUsername: string;
  callType: CallMediaType;
  status: CallStatus;
  offer?: { type: RTCSdpType; sdp: string };
  answer?: { type: RTCSdpType; sdp: string };
  createdAt?: FirestoreTimestampLike;
  updatedAt?: FirestoreTimestampLike;
}

export interface SemanticMatchResult {
  id: string;
  score: number;
  matchedTerms: string[];
  reason: string;
}

export type MainTab = 'chats' | 'discover' | 'status' | 'profile';
