import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  arrayUnion,
  collection,
  doc,
  getDoc,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowLeft,
  Check,
  CheckCheck,
  ChevronRight,
  Compass,
  Copy,
  Download,
  Edit3,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  Lock,
  MessageCircle,
  MessageSquarePlus,
  Mic,
  Music,
  Paperclip,
  Phone,
  Play,
  Reply,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { openOrCreateDirectChat } from '../lib/chats';
import { cleanUsernameValue, containsEmail, toUsernameLabel } from '../lib/identity';
import { MAX_SAVED_LINK_NAME_LENGTH, type SavedLinkNamesMap } from '../lib/savedLinks';
import {
  formatChatDateDivider,
  formatDurationMs,
  formatMessageTime,
  formatRelativeTime,
  getChatDayKey,
  timestampToMs,
} from '../lib/geo';
import {
  blobToRawBase64,
  captureVideoThumbnailRawBase64,
  compressImageToRawBase64,
  formatFileSize,
  getAudioDurationMs,
  isLikelyVideoBase64,
  toAudioSrc,
  toDocumentSrc,
  toImageSrc,
  toVideoSrc,
} from '../lib/media';
import { formatPresenceStatus } from '../lib/presence';
import { loadOfflineMessages, saveOfflineMessages } from '../lib/offlineCache';
import {
  MAX_CHAT_MEDIA_B64_CHARS,
  MAX_DOCUMENT_B64_CHARS,
  type CallMediaType,
  type ChatMessage,
  type ChatThread,
  type LinkRequest,
  type MessageReplyPreview,
  type MessageType,
  type UserPresence,
  type UserProfile,
} from '../types/yesaya';
import { Avatar } from './Avatar';
import { SkumoAiView } from './SkumoAiView';
import { YesayaWordmark } from './YesayaLogo';

export const SKUMO_AI_CHAT_ID = '__skumo_ai__';

interface ChatsViewProps {
  currentUser: UserProfile;
  chats: ChatThread[];
  linkRequests: LinkRequest[];
  savedLinkNames: SavedLinkNamesMap;
  presenceMap?: Record<string, UserPresence>;
  viewerShowOnlineStatus?: boolean;
  blockedUserIds?: Set<string>;
  onSaveLinkName: (targetUid: string, name: string) => void;
  selectedChatId: string | null;
  onSelectChat: (chatId: string | null) => void;
  onGoToDiscover: () => void;
  onStartCall?: (targetUid: string, targetUsername: string, callType: CallMediaType) => void;
}

type ThreadFilter = 'all' | 'direct' | 'group';

interface LinkedContact {
  userId: string;
  username: string;
  photoData?: string;
}

const URL_SPLIT_REGEX = /(https?:\/\/[^\s]+|www\.[^\s]+)/gi;

function renderTextWithLinks(text: string): React.ReactNode {
  const parts = text.split(URL_SPLIT_REGEX);
  return parts.map((part, idx) => {
    if (/^(https?:\/\/|www\.)/i.test(part)) {
      const href = part.startsWith('http') ? part : `https://${part}`;
      return (
        <a
          key={idx}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-2 font-medium break-all hover:opacity-80"
        >
          {part}
        </a>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function summarizeMessageForReply(msg: ChatMessage): string {
  if (msg.text?.trim()) return msg.text.trim().slice(0, 140);
  if (msg.messageType === 'image') return 'Photo';
  if (msg.messageType === 'video') return 'Video';
  if (msg.messageType === 'voice') return 'Voice note';
  if (msg.messageType === 'document') return msg.fileName || 'Document';
  return 'Message';
}

export const ChatsView: React.FC<ChatsViewProps> = ({
  currentUser,
  chats,
  linkRequests,
  savedLinkNames,
  presenceMap = {},
  viewerShowOnlineStatus = true,
  blockedUserIds = new Set<string>(),
  onSaveLinkName,
  selectedChatId,
  onSelectChat,
  onGoToDiscover,
  onStartCall,
}) => {
  const [threadSearch, setThreadSearch] = useState('');
  const [threadFilter, setThreadFilter] = useState<ThreadFilter>('all');
  const [startingContactId, setStartingContactId] = useState<string | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [textInput, setTextInput] = useState('');
  const [replyingTo, setReplyingTo] = useState<MessageReplyPreview | null>(null);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [mediaBusyLabel, setMediaBusyLabel] = useState<string | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  const [showPrivacyInfo, setShowPrivacyInfo] = useState(false);

  // Voice recording state
  const [recording, setRecording] = useState(false);
  const [recordMs, setRecordMs] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordStartRef = useRef<number>(0);
  const recordTimerRef = useRef<number | null>(null);
  const cancelRecordingRef = useRef<boolean>(false);

  // Start direct chat modal (linked contact picker)
  const [showNewDirect, setShowNewDirect] = useState(false);
  const [contactPickerSearch, setContactPickerSearch] = useState('');

  // Group chat creation modal
  const [showNewGroup, setShowNewGroup] = useState(false);
  const [groupTitle, setGroupTitle] = useState('');
  const [groupDesc, setGroupDesc] = useState('');
  const [selectedMemberUids, setSelectedMemberUids] = useState<string[]>([]);
  const [creatingGroup, setCreatingGroup] = useState(false);

  // Save / rename link modal
  const [editingLinkTarget, setEditingLinkTarget] = useState<{
    userId: string;
    handle: string;
  } | null>(null);
  const [linkAliasInput, setLinkAliasInput] = useState('');
  const [linkAliasError, setLinkAliasError] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const composerInputRef = useRef<HTMLInputElement | null>(null);
  const msgRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const markedSeenKeysRef = useRef<Set<string>>(new Set());
  const markedDeliveredKeysRef = useRef<Set<string>>(new Set());
  const failedMsgReceiptIdsRef = useRef<Set<string>>(new Set());
  const lastChatReadSyncKeyRef = useRef<string>('');
  const pendingMsgTimesRef = useRef<Record<string, number>>({});
  const fetchedUsernameUidsRef = useRef<Set<string>>(new Set());
  const [resolvedUsernames, setResolvedUsernames] = useState<Record<string, string>>({});
  const [resolvedProfileMeta, setResolvedProfileMeta] = useState<
    Record<string, { showOnlineStatus?: boolean; updatedAt?: unknown }>
  >({});
  const [directPresence, setDirectPresence] = useState<Record<string, UserPresence>>({});
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [isTabVisible, setIsTabVisible] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : document.visibilityState === 'visible',
  );

  const isSkumoSelected = selectedChatId === SKUMO_AI_CHAT_ID;
  const activeChat = useMemo(
    () => (isSkumoSelected ? null : chats.find((c) => c.id === selectedChatId) || null),
    [chats, selectedChatId, isSkumoSelected],
  );

  // Merge top-level presenceMap with live direct-chat presence snapshot
  const effectivePresenceMap = useMemo(
    () => ({ ...presenceMap, ...directPresence }),
    [presenceMap, directPresence],
  );

  // Live direct subscription for the currently opened direct chat partner's presence
  useEffect(() => {
    if (!activeChat || activeChat.type !== 'direct') return;
    const otherUid = activeChat.memberUids.find((uid) => uid && uid !== currentUser.userId);
    if (!otherUid) return;

    const unsub = onSnapshot(
      doc(db, 'presence', otherUid),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as UserPresence;
          setDirectPresence((prev) => ({ ...prev, [otherUid]: data }));
        }
      },
      () => {},
    );
    return unsub;
  }, [activeChat?.id, activeChat?.type, currentUser.userId]);

  // Linked contacts map for quick-start, avatars & Linked Group creation
  const linkedContacts = useMemo(() => {
    const map = new Map<string, LinkedContact>();
    for (const req of linkRequests) {
      if (req.status !== 'accepted') continue;
      if (req.fromUserId === currentUser.userId && !blockedUserIds.has(req.toUserId)) {
        map.set(req.toUserId, {
          userId: req.toUserId,
          username: cleanUsernameValue(req.toUsername) || 'yesaya_user',
          photoData: req.toPhotoData,
        });
      } else if (req.toUserId === currentUser.userId && !blockedUserIds.has(req.fromUserId)) {
        map.set(req.fromUserId, {
          userId: req.fromUserId,
          username: cleanUsernameValue(req.fromUsername) || 'yesaya_user',
          photoData: req.fromPhotoData,
        });
      }
    }
    return map;
  }, [linkRequests, currentUser.userId, blockedUserIds]);

  const linkedContactsList = useMemo(
    () => Array.from(linkedContacts.values()),
    [linkedContacts],
  );

  // Resolve usernames & online visibility metadata for chat participants
  useEffect(() => {
    const missingUids = new Set<string>();
    for (const chat of chats) {
      for (const uid of chat.memberUids) {
        if (uid && uid !== currentUser.userId && !fetchedUsernameUidsRef.current.has(uid)) {
          missingUids.add(uid);
        }
      }
    }
    if (missingUids.size === 0) return;

    let cancelled = false;
    const targets = Array.from(missingUids).slice(0, 30);
    for (const uid of targets) {
      fetchedUsernameUidsRef.current.add(uid);
    }

    const loadUsernames = async () => {
      const updates: Record<string, string> = {};
      const metaUpdates: Record<string, { showOnlineStatus?: boolean; updatedAt?: unknown }> = {};
      await Promise.all(
        targets.map(async (uid) => {
          try {
            const snap = await getDoc(doc(db, 'users', uid));
            if (snap.exists()) {
              const data = snap.data() as {
                username?: string;
                showOnlineStatus?: boolean;
                updatedAt?: unknown;
              };
              const clean = cleanUsernameValue(data?.username);
              if (clean) {
                updates[uid] = clean;
              }
              metaUpdates[uid] = {
                showOnlineStatus: data?.showOnlineStatus,
                updatedAt: data?.updatedAt,
              };
            }
          } catch {
            // Ignore lookup failures
          }
        }),
      );
      if (!cancelled) {
        if (Object.keys(updates).length > 0) {
          setResolvedUsernames((prev) => ({ ...prev, ...updates }));
        }
        if (Object.keys(metaUpdates).length > 0) {
          setResolvedProfileMeta((prev) => ({ ...prev, ...metaUpdates }));
        }
      }
    };

    void loadUsernames();
    return () => {
      cancelled = true;
    };
  }, [chats, currentUser.userId]);

  const getParticipantHandle = (uid: string, fallbackName?: string | null) => {
    if (uid === currentUser.userId) {
      return toUsernameLabel(currentUser.username);
    }
    const contact = linkedContacts.get(uid);
    if (contact?.username) {
      return toUsernameLabel(contact.username);
    }
    if (resolvedUsernames[uid]) {
      return toUsernameLabel(resolvedUsernames[uid]);
    }
    return toUsernameLabel(undefined, fallbackName);
  };

  const getParticipantDisplay = (uid: string, fallbackName?: string | null) => {
    const handle = getParticipantHandle(uid, fallbackName);
    const savedName = uid !== currentUser.userId ? savedLinkNames[uid] : undefined;
    if (savedName && !containsEmail(savedName)) {
      return { label: savedName, handle, hasCustomName: true };
    }
    return { label: handle, handle, hasCustomName: false };
  };

  const openSaveLinkModal = (targetUid: string, handle: string) => {
    setEditingLinkTarget({ userId: targetUid, handle });
    setLinkAliasInput(savedLinkNames[targetUid] || '');
    setLinkAliasError(null);
  };

  const handleSubmitLinkAlias = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLinkTarget) return;
    const trimmed = linkAliasInput.trim().slice(0, MAX_SAVED_LINK_NAME_LENGTH);
    if (trimmed && containsEmail(trimmed)) {
      setLinkAliasError('Link names cannot contain an email address.');
      return;
    }
    onSaveLinkName(editingLinkTarget.userId, trimmed);
    setEditingLinkTarget(null);
    setLinkAliasInput('');
    setLinkAliasError(null);
  };

  const suggestedContacts = useMemo(() => {
    const existingDmPartnerIds = new Set<string>();
    for (const chat of chats) {
      if (chat.type === 'direct') {
        const other = chat.memberUids.find((uid) => uid !== currentUser.userId);
        if (other) existingDmPartnerIds.add(other);
      }
    }
    return [...linkedContactsList].sort((a, b) => {
      const aNew = !existingDmPartnerIds.has(a.userId);
      const bNew = !existingDmPartnerIds.has(b.userId);
      if (aNew !== bNew) return aNew ? -1 : 1;
      const aLabel = savedLinkNames[a.userId] || a.username;
      const bLabel = savedLinkNames[b.userId] || b.username;
      return aLabel.localeCompare(bLabel);
    });
  }, [linkedContactsList, chats, currentUser.userId, savedLinkNames]);

  const getChatDisplayMeta = (chat: ChatThread) => {
    if (chat.type === 'group') {
      return {
        title: chat.title || 'Linked Group',
        subtitle: `${chat.memberUids.length} members`,
        photoData: undefined,
        otherUid: undefined,
        otherHandle: undefined,
        hasCustomName: false,
        presence: null as { isOnline: boolean; label: string } | null,
      };
    }
    const otherUid =
      chat.memberUids.find((uid) => uid !== currentUser.userId) || currentUser.userId;
    const contact = linkedContacts.get(otherUid);
    const display = getParticipantDisplay(otherUid, chat.memberNames?.[otherUid]);
    const otherMeta = resolvedProfileMeta[otherUid];
    const fallbackLastSeen =
      (chat.lastMessageSenderId === otherUid ? chat.lastMessageAt : undefined) ||
      (otherMeta?.updatedAt as ChatThread['updatedAt']) ||
      undefined;
    const presence =
      otherUid !== currentUser.userId
        ? formatPresenceStatus(
            effectivePresenceMap[otherUid],
            fallbackLastSeen,
            viewerShowOnlineStatus,
            otherMeta ? otherMeta.showOnlineStatus !== false : true,
          )
        : null;
    return {
      title: display.label,
      subtitle: display.hasCustomName ? display.handle : 'Direct link',
      photoData: contact?.photoData,
      otherUid: otherUid !== currentUser.userId ? otherUid : undefined,
      otherHandle: display.handle,
      hasCustomName: display.hasCustomName,
      presence,
    };
  };

  const filteredChats = useMemo(() => {
    const q = threadSearch.trim().toLowerCase().replace(/^@/, '');
    return chats.filter((chat) => {
      if (chat.type === 'direct') {
        const otherUid = chat.memberUids.find((uid) => uid !== currentUser.userId);
        if (otherUid && blockedUserIds.has(otherUid)) return false;
      }
      if (threadFilter !== 'all' && chat.type !== threadFilter) {
        return false;
      }
      if (!q) return true;
      const meta = getChatDisplayMeta(chat);
      return (
        meta.title.toLowerCase().includes(q) ||
        meta.subtitle.toLowerCase().includes(q) ||
        (meta.otherHandle || '').toLowerCase().includes(q) ||
        (chat.lastMessageText || '').toLowerCase().includes(q)
      );
    });
  }, [
    chats,
    threadSearch,
    threadFilter,
    linkedContacts,
    resolvedUsernames,
    resolvedProfileMeta,
    savedLinkNames,
    currentUser.userId,
    viewerShowOnlineStatus,
    effectivePresenceMap,
  ]);

  const filteredPickerContacts = useMemo(() => {
    const q = contactPickerSearch.trim().toLowerCase().replace(/^@/, '');
    if (!q) return suggestedContacts;
    return suggestedContacts.filter((c) => {
      const saved = (savedLinkNames[c.userId] || '').toLowerCase();
      return c.username.toLowerCase().includes(q) || saved.includes(q);
    });
  }, [suggestedContacts, contactPickerSearch, savedLinkNames]);

  const handleStartDirectChat = async (contact: LinkedContact) => {
    setStartingContactId(contact.userId);
    setChatError(null);
    try {
      const chatId = await openOrCreateDirectChat({
        currentUser,
        otherUid: contact.userId,
        otherName: toUsernameLabel(contact.username),
        existingChats: chats,
      });
      setShowNewDirect(false);
      setContactPickerSearch('');
      onSelectChat(chatId);
    } catch {
      setChatError('Could not open direct chat.');
    } finally {
      setStartingContactId(null);
    }
  };

  // Subscribe to messages for active chat with instant local+server emission, offline cache, & index fallback
  useEffect(() => {
    setReplyingTo(null);
    if (!activeChat) {
      setMessages([]);
      return;
    }

    const cached = loadOfflineMessages(activeChat.id);
    if (cached.length > 0) {
      setMessages(cached);
      setLoadingMessages(false);
    } else {
      setMessages([]);
      setLoadingMessages(true);
    }
    setChatError(null);

    let activeUnsub: (() => void) | null = null;
    let cancelled = false;

    const getSortMs = (msg: ChatMessage): number => {
      const ts = timestampToMs(msg.createdAt);
      if (ts > 0) return ts;
      if (!pendingMsgTimesRef.current[msg.id]) {
        pendingMsgTimesRef.current[msg.id] = Date.now();
      }
      return pendingMsgTimesRef.current[msg.id];
    };

    const handleSnapshot = (snapshot: {
      forEach: (cb: (d: { id: string; data: () => unknown }) => void) => void;
    }) => {
      if (cancelled) return;
      const rows: ChatMessage[] = [];
      snapshot.forEach((docSnap) => {
        rows.push({
          id: docSnap.id,
          ...(docSnap.data() as Omit<ChatMessage, 'id'>),
        });
      });
      rows.sort((a, b) => getSortMs(a) - getSortMs(b));
      setMessages(rows);
      setLoadingMessages(false);
      saveOfflineMessages(activeChat.id, rows);
    };

    const orderedQuery = query(
      collection(db, 'chats', activeChat.id, 'messages'),
      where('memberUids', 'array-contains', currentUser.userId),
      orderBy('createdAt', 'desc'),
      limit(200),
    );

    activeUnsub = onSnapshot(
      orderedQuery,
      { includeMetadataChanges: true },
      handleSnapshot,
      (err) => {
        if (cancelled) return;
        const msgText =
          err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
        if (msgText.includes('index') || msgText.includes('failed-precondition')) {
          // Automatic fallback if composite index is still building
          const fallbackQuery = query(
            collection(db, 'chats', activeChat.id, 'messages'),
            where('memberUids', 'array-contains', currentUser.userId),
            limit(500),
          );
          activeUnsub = onSnapshot(
            fallbackQuery,
            { includeMetadataChanges: true },
            handleSnapshot,
            (fallbackErr) => {
              setLoadingMessages(false);
              handleFirestoreError(
                fallbackErr,
                OperationType.LIST,
                `chats/${activeChat.id}/messages`,
                { rethrow: false },
              );
              if (cached.length === 0) {
                setChatError('Unable to load messages for this chat.');
              }
            },
          );
          return;
        }
        setLoadingMessages(false);
        handleFirestoreError(
          err,
          OperationType.LIST,
          `chats/${activeChat.id}/messages`,
          { rethrow: false },
        );
        if (cached.length === 0) {
          setChatError('Unable to load messages for this chat.');
        }
      },
    );

    return () => {
      cancelled = true;
      activeUnsub?.();
    };
  }, [activeChat?.id, currentUser.userId]);

  useEffect(() => {
    const syncVisibility = () => {
      setIsTabVisible(document.visibilityState === 'visible');
    };
    document.addEventListener('visibilitychange', syncVisibility);
    window.addEventListener('focus', syncVisibility);
    return () => {
      document.removeEventListener('visibilitychange', syncVisibility);
      window.removeEventListener('focus', syncVisibility);
    };
  }, []);

  // Mark chat thread read/unread cleared + all incoming messages delivered & seen (WhatsApp blue/green ticks)
  useEffect(() => {
    if (!activeChat) {
      return;
    }

    const uid = currentUser.userId;
    const lastMsgMs = timestampToMs(activeChat.lastMessageAt || activeChat.updatedAt);
    const hasUnread =
      (activeChat.unreadCountBy?.[uid] ?? 0) > 0 ||
      (activeChat.lastMessageSenderId &&
        activeChat.lastMessageSenderId !== uid &&
        !(activeChat.lastMessageSeenBy || []).includes(uid)) ||
      !(activeChat.lastMessageDeliveredTo || []).includes(uid);

    if (isTabVisible && (hasUnread || messages.some((m) => m.senderId !== uid && !m.seenBy?.includes(uid)))) {
      const syncKey = `${activeChat.id}:${lastMsgMs}:${activeChat.lastMessageSenderId}:${activeChat.unreadCountBy?.[uid] ?? 0}`;
      if (lastChatReadSyncKeyRef.current !== syncKey) {
        lastChatReadSyncKeyRef.current = syncKey;
        void updateDoc(doc(db, 'chats', activeChat.id), {
          [`readAtBy.${uid}`]: serverTimestamp(),
          [`unreadCountBy.${uid}`]: 0,
          lastMessageDeliveredTo: arrayUnion(uid),
          lastMessageSeenBy: arrayUnion(uid),
        }).catch(() => {
          lastChatReadSyncKeyRef.current = '';
        });
      }
    }

    if (messages.length === 0) return;

    const toMarkDelivered = messages.filter((msg) => {
      if (msg.senderId === uid) return false;
      if (failedMsgReceiptIdsRef.current.has(msg.id)) return false;
      if (msg.deliveredTo?.includes(uid)) return false;
      return !markedDeliveredKeysRef.current.has(`${activeChat.id}:${msg.id}`);
    });

    const toMarkSeen = isTabVisible
      ? messages.filter((msg) => {
          if (msg.senderId === uid) return false;
          if (failedMsgReceiptIdsRef.current.has(msg.id)) return false;
          if (msg.seenBy?.includes(uid)) return false;
          return !markedSeenKeysRef.current.has(`${activeChat.id}:${msg.id}`);
        })
      : [];

    if (toMarkDelivered.length === 0 && toMarkSeen.length === 0) return;

    const ops: Array<{ msg: ChatMessage; seen: boolean }> = [];
    const seenIds = new Set<string>();
    for (const msg of toMarkSeen) {
      markedSeenKeysRef.current.add(`${activeChat.id}:${msg.id}`);
      markedDeliveredKeysRef.current.add(`${activeChat.id}:${msg.id}`);
      seenIds.add(msg.id);
      ops.push({ msg, seen: true });
    }
    for (const msg of toMarkDelivered) {
      if (seenIds.has(msg.id)) continue;
      markedDeliveredKeysRef.current.add(`${activeChat.id}:${msg.id}`);
      ops.push({ msg, seen: false });
    }

    const commitReceipts = async () => {
      for (let i = 0; i < ops.length; i += 100) {
        const chunk = ops.slice(i, i + 100);
        const batch = writeBatch(db);
        for (const item of chunk) {
          batch.update(doc(db, 'chats', activeChat.id, 'messages', item.msg.id), {
            deliveredTo: arrayUnion(uid),
            ...(item.seen ? { seenBy: arrayUnion(uid) } : {}),
          });
        }
        try {
          await batch.commit();
        } catch {
          // Retry per-message so one legacy doc cannot block all seen ticks
          for (const item of chunk) {
            try {
              await updateDoc(doc(db, 'chats', activeChat.id, 'messages', item.msg.id), {
                deliveredTo: arrayUnion(uid),
                ...(item.seen ? { seenBy: arrayUnion(uid) } : {}),
              });
            } catch (singleErr) {
              const singleMsg =
                singleErr instanceof Error ? singleErr.message.toLowerCase() : String(singleErr).toLowerCase();
              if (singleMsg.includes('permission') || singleMsg.includes('insufficient')) {
                failedMsgReceiptIdsRef.current.add(item.msg.id);
              } else {
                markedSeenKeysRef.current.delete(`${activeChat.id}:${item.msg.id}`);
                markedDeliveredKeysRef.current.delete(`${activeChat.id}:${item.msg.id}`);
              }
            }
          }
        }
      }
    };

    void commitReceipts();
  }, [
    activeChat?.id,
    activeChat?.lastMessageAt,
    activeChat?.lastMessageSenderId,
    activeChat?.lastMessageDeliveredTo,
    activeChat?.lastMessageSeenBy,
    activeChat?.unreadCountBy,
    currentUser.userId,
    isTabVisible,
    messages,
  ]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, activeChat?.id]);

  // Cancel active recording when switching chats or unmounting
  useEffect(() => {
    return () => {
      if (recordTimerRef.current) {
        window.clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        cancelRecordingRef.current = true;
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore recorder stop race on unmount/switch
        }
      }
    };
  }, [activeChat?.id]);

  const jumpToMessage = (messageId: string) => {
    const el = msgRefs.current[messageId];
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedMsgId(messageId);
    window.setTimeout(() => {
      setHighlightedMsgId((prev) => (prev === messageId ? null : prev));
    }, 1500);
  };

  const sendMessagePayload = async (params: {
    messageType: MessageType;
    text: string;
    mediaData?: string;
    mediaDurationMs?: number;
    fileName?: string;
    fileMimeType?: string;
    fileSizeBytes?: number;
  }): Promise<boolean> => {
    if (!activeChat) return false;
    if (params.mediaData && params.mediaData.length > MAX_CHAT_MEDIA_B64_CHARS) {
      setChatError('Selected file is too large to send. Please keep attachments under ~550 KB.');
      return false;
    }

    setSending(true);
    setChatError(null);
    try {
      const msgRef = doc(collection(db, 'chats', activeChat.id, 'messages'));
      const batch = writeBatch(db);
      const cleanText = (params.text || '').slice(0, 4000);
      const memberUids = activeChat.memberUids.includes(currentUser.userId)
        ? activeChat.memberUids
        : [currentUser.userId, ...activeChat.memberUids];

      const messagePayload: Record<string, unknown> = {
        chatId: activeChat.id,
        senderId: currentUser.userId,
        senderName: toUsernameLabel(currentUser.username),
        memberUids,
        messageType: params.messageType,
        text: cleanText,
        deliveredTo: [],
        seenBy: [currentUser.userId],
        createdAt: serverTimestamp(),
      };

      if (params.mediaData && params.mediaData.length > 0) {
        messagePayload.mediaData = params.mediaData;
      }
      if (
        typeof params.mediaDurationMs === 'number' &&
        Number.isFinite(params.mediaDurationMs) &&
        params.mediaDurationMs > 0
      ) {
        messagePayload.mediaDurationMs = Math.max(1, Math.round(params.mediaDurationMs));
      }
      if (params.fileName) {
        messagePayload.fileName = params.fileName.slice(0, 180);
      }
      if (params.fileMimeType) {
        messagePayload.fileMimeType = params.fileMimeType.slice(0, 120);
      }
      if (typeof params.fileSizeBytes === 'number' && params.fileSizeBytes >= 0) {
        messagePayload.fileSizeBytes = Math.round(params.fileSizeBytes);
      }
      if (replyingTo) {
        messagePayload.replyTo = {
          messageId: replyingTo.messageId,
          senderName: replyingTo.senderName.slice(0, 60),
          text: replyingTo.text.slice(0, 300),
          messageType: replyingTo.messageType,
        };
      }

      batch.set(msgRef, messagePayload);

      const previewText =
        cleanText.trim() ||
        (params.messageType === 'image'
          ? 'Photo'
          : params.messageType === 'video'
            ? 'Video'
            : params.messageType === 'voice'
              ? 'Voice note'
              : params.messageType === 'document'
                ? params.fileName || 'Document'
                : '');

      const chatUpdatePayload: Record<string, unknown> = {
        lastMessageText: previewText.slice(0, 200),
        lastMessageType: params.messageType,
        lastMessageSenderId: currentUser.userId,
        lastMessageAt: serverTimestamp(),
        lastMessageDeliveredTo: [],
        lastMessageSeenBy: [currentUser.userId],
        [`readAtBy.${currentUser.userId}`]: serverTimestamp(),
        [`unreadCountBy.${currentUser.userId}`]: 0,
        updatedAt: serverTimestamp(),
      };
      for (const memberUid of memberUids) {
        if (memberUid && memberUid !== currentUser.userId) {
          chatUpdatePayload[`unreadCountBy.${memberUid}`] = increment(1);
        }
      }

      batch.update(doc(db, 'chats', activeChat.id), chatUpdatePayload);

      await batch.commit();
      setReplyingTo(null);
      return true;
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.WRITE,
        `chats/${activeChat.id}/messages`,
        { rethrow: false },
      );
      setChatError('Message failed to send. Please try again.');
      return false;
    } finally {
      setSending(false);
    }
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = textInput.trim();
    if (!trimmed || sending || mediaBusyLabel) return;
    setTextInput('');
    await sendMessagePayload({ messageType: 'text', text: trimmed });
  };

  const handleImageSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || sending || mediaBusyLabel) return;
    setChatError(null);
    setMediaBusyLabel('Preparing photo...');
    try {
      const rawBase64 = await compressImageToRawBase64(file, MAX_CHAT_MEDIA_B64_CHARS, 1280);
      const ok = await sendMessagePayload({
        messageType: 'image',
        text: textInput.trim(),
        mediaData: rawBase64,
      });
      if (ok) {
        setTextInput('');
      }
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Failed to send image.');
    } finally {
      setMediaBusyLabel(null);
    }
  };

  const handleVideoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || sending || mediaBusyLabel) return;
    setChatError(null);
    setMediaBusyLabel('Preparing video...');
    try {
      let thumbnailRawBase64: string | undefined;
      let durationMs = 0;
      let thumbErr: unknown = null;

      try {
        const thumb = await captureVideoThumbnailRawBase64(file, MAX_CHAT_MEDIA_B64_CHARS);
        thumbnailRawBase64 = thumb.thumbnailRawBase64;
        durationMs = thumb.durationMs;
      } catch (err) {
        thumbErr = err;
      }

      let mediaToSend = thumbnailRawBase64;
      if (file.size <= 520_000) {
        try {
          const rawVideo = await blobToRawBase64(file);
          if (rawVideo.length <= MAX_CHAT_MEDIA_B64_CHARS) {
            mediaToSend = rawVideo;
          }
        } catch {
          // Keep thumbnail fallback
        }
      }

      if (!mediaToSend) {
        throw thumbErr instanceof Error
          ? thumbErr
          : new Error('Unable to process selected video. Try an MP4/WebM or shorter clip.');
      }

      const ok = await sendMessagePayload({
        messageType: 'video',
        text: textInput.trim() || (file.name ? file.name.slice(0, 80) : 'Video'),
        mediaData: mediaToSend,
        mediaDurationMs: durationMs,
      });
      if (ok) {
        setTextInput('');
      }
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Failed to process video.');
    } finally {
      setMediaBusyLabel(null);
    }
  };

  const handleDocumentSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || sending || mediaBusyLabel) return;
    setChatError(null);
    setMediaBusyLabel('Preparing document...');
    try {
      if (file.size > 560_000) {
        setChatError('Document exceeds ~550 KB limit for encrypted sync. Please pick a smaller file.');
        return;
      }
      const rawDoc = await blobToRawBase64(file);
      if (rawDoc.length > MAX_DOCUMENT_B64_CHARS) {
        setChatError('Document is too large after encoding (~550 KB max).');
        return;
      }
      const ok = await sendMessagePayload({
        messageType: 'document',
        text: textInput.trim(),
        mediaData: rawDoc,
        fileName: file.name || 'Document',
        fileMimeType: file.type || 'application/octet-stream',
        fileSizeBytes: file.size,
      });
      if (ok) {
        setTextInput('');
      }
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Failed to attach document.');
    } finally {
      setMediaBusyLabel(null);
    }
  };

  const handleAudioFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || sending || mediaBusyLabel) return;
    setChatError(null);
    setMediaBusyLabel('Preparing audio...');
    try {
      const rawAudio = await blobToRawBase64(file);
      if (rawAudio.length > MAX_CHAT_MEDIA_B64_CHARS) {
        setChatError('Audio file exceeds ~540 KB limit for sync. Try a shorter clip.');
        return;
      }
      const durationMs = await getAudioDurationMs(file);
      await sendMessagePayload({
        messageType: 'voice',
        text: '',
        mediaData: rawAudio,
        mediaDurationMs: durationMs,
      });
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Failed to upload audio.');
    } finally {
      setMediaBusyLabel(null);
    }
  };

  const createSafeMediaRecorder = (stream: MediaStream): MediaRecorder => {
    const candidates = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg'];
    for (const mimeType of candidates) {
      if (
        typeof MediaRecorder.isTypeSupported === 'function' &&
        !MediaRecorder.isTypeSupported(mimeType)
      ) {
        continue;
      }
      try {
        return new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32000 });
      } catch {
        try {
          return new MediaRecorder(stream, { mimeType });
        } catch {
          // Try next MIME candidate
        }
      }
    }
    return new MediaRecorder(stream);
  };

  const startVoiceRecording = async () => {
    if (recording || sending || mediaBusyLabel) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setChatError('Voice recording is not supported in this browser.');
      return;
    }
    setChatError(null);
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = createSafeMediaRecorder(stream);

      audioChunksRef.current = [];
      cancelRecordingRef.current = false;
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onerror = () => {
        stream?.getTracks().forEach((t) => t.stop());
        if (recordTimerRef.current) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        setRecording(false);
        setRecordMs(0);
        setChatError('Voice recording encountered an error. Please try again.');
      };

      recorder.onstop = async () => {
        stream?.getTracks().forEach((t) => t.stop());
        if (recordTimerRef.current) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        const elapsedMs = Math.max(0, Date.now() - recordStartRef.current);
        setRecording(false);
        setRecordMs(0);

        if (cancelRecordingRef.current) {
          audioChunksRef.current = [];
          return;
        }

        const chunks = audioChunksRef.current;
        audioChunksRef.current = [];
        const blob = new Blob(chunks, {
          type: recorder.mimeType || 'audio/webm',
        });
        if (blob.size < 100) {
          setChatError('Hold or record a little longer to send a voice note.');
          return;
        }

        setMediaBusyLabel('Sending voice note...');
        try {
          const rawAudio = await blobToRawBase64(blob);
          if (rawAudio.length > MAX_CHAT_MEDIA_B64_CHARS) {
            setChatError('Voice note was too long for sync. Please keep clips under ~45s.');
            return;
          }
          const detectedMs = elapsedMs > 0 ? elapsedMs : await getAudioDurationMs(blob);
          await sendMessagePayload({
            messageType: 'voice',
            text: '',
            mediaData: rawAudio,
            mediaDurationMs: Math.max(1, detectedMs),
          });
        } catch (err) {
          setChatError(err instanceof Error ? err.message : 'Could not encode voice note.');
        } finally {
          setMediaBusyLabel(null);
        }
      };

      recordStartRef.current = Date.now();
      setRecordMs(0);
      setRecording(true);
      recorder.start(250);
      recordTimerRef.current = window.setInterval(() => {
        setRecordMs(Date.now() - recordStartRef.current);
      }, 200);
    } catch (err) {
      stream?.getTracks().forEach((t) => t.stop());
      if (recordTimerRef.current) {
        window.clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
      setRecording(false);
      setRecordMs(0);
      setChatError(
        err instanceof Error ? err.message : 'Microphone permission is required for voice notes.',
      );
    }
  };

  const stopVoiceRecording = (cancel = false) => {
    cancelRecordingRef.current = cancel;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        setRecording(false);
        setRecordMs(0);
      }
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = groupTitle.trim().slice(0, 100);
    if (!title || selectedMemberUids.length === 0) {
      setChatError('Enter a group name and select at least one linked contact.');
      return;
    }

    setCreatingGroup(true);
    setChatError(null);
    try {
      const memberUids = Array.from(new Set([currentUser.userId, ...selectedMemberUids]));
      const memberNames: Record<string, string> = {
        [currentUser.userId]: toUsernameLabel(currentUser.username),
      };
      for (const uid of selectedMemberUids) {
        const contact = linkedContacts.get(uid);
        if (contact) {
          memberNames[uid] = toUsernameLabel(contact.username);
        }
      }

      const groupRef = doc(collection(db, 'chats'));
      await setDoc(groupRef, {
        type: 'group',
        title,
        description: groupDesc.trim().slice(0, 240),
        memberUids,
        adminUids: [currentUser.userId],
        memberNames,
        lastMessageText: '',
        lastMessageType: 'none',
        lastMessageSenderId: '',
        lastMessageAt: serverTimestamp(),
        createdBy: currentUser.userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      setShowNewGroup(false);
      setGroupTitle('');
      setGroupDesc('');
      setSelectedMemberUids([]);
      onSelectChat(groupRef.id);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'chats', { rethrow: false });
      setChatError('Could not create Linked Group.');
    } finally {
      setCreatingGroup(false);
    }
  };

  const hasRightPaneSelected = Boolean(activeChat || isSkumoSelected);

  return (
    <div className="flex-1 min-h-0 flex overflow-hidden">
      {/* Left Chats Hub */}
      <section
        className={`${
          hasRightPaneSelected ? 'hidden md:flex' : 'flex'
        } w-full md:w-[360px] lg:w-[400px] shrink-0 flex-col bg-white dark:bg-[#171D20] border-r border-[#E4DFD6] dark:border-[#263035] min-h-0`}
      >
        {/* Top Header + Search */}
        <div className="px-4 sm:px-5 pt-4 pb-3 border-b border-[#E4DFD6] dark:border-[#263035] space-y-3 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h1 className="font-display text-xl font-extrabold tracking-tight">Chats</h1>
              <p className="text-xs text-[#5A6570] dark:text-[#9BA7AE]">
                <span className="tabular-nums">{chats.length}</span>{' '}
                {chats.length === 1 ? 'conversation' : 'conversations'} ·{' '}
                <span className="tabular-nums">{linkedContactsList.length}</span>{' '}
                {linkedContactsList.length === 1 ? 'link' : 'links'}
              </p>
            </div>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-[#5A6570] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={threadSearch}
              onChange={(e) => setThreadSearch(e.target.value)}
              placeholder="Search chats or group names..."
              className="w-full pl-9 pr-8 py-2 rounded-2xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-sm focus:outline-none focus:border-[#E55828]"
            />
            {threadSearch && (
              <button
                type="button"
                onClick={() => setThreadSearch('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#5A6570] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Hub Body */}
        <div className="flex-1 min-h-0 overflow-y-auto">
          {chatError && !activeChat && (
            <div className="mx-4 mt-3 px-3.5 py-2.5 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
              <span>{chatError}</span>
              <button
                type="button"
                onClick={() => setChatError(null)}
                className="font-semibold underline cursor-pointer shrink-0"
              >
                Close
              </button>
            </div>
          )}

          {/* Always-Pinned Skumo AI (WhatsApp Meta AI style) */}
          <div className="px-2.5 pt-3 pb-1">
            <button
              type="button"
              onClick={() => onSelectChat(SKUMO_AI_CHAT_ID)}
              className={`w-full min-h-[64px] px-3.5 py-2.5 rounded-2xl flex items-center gap-3 text-left transition-colors cursor-pointer border ${
                isSkumoSelected
                  ? 'bg-[#FBE4DA]/70 dark:bg-[#2F211B] border-[#E55828]/40'
                  : 'bg-[#F7F6F2]/80 dark:bg-[#101416]/60 border-[#E4DFD6] dark:border-[#263035] hover:border-[#E55828]/60'
              }`}
            >
              <div className="w-11 h-11 rounded-full solar-gradient text-white flex items-center justify-center shrink-0 shadow-xs">
                <Sparkles className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display font-bold text-sm truncate">Skumo AI</span>
                  <span className="px-2 py-0.5 rounded-md bg-[#FBE4DA] dark:bg-[#2F211B] text-[#A23613] dark:text-[#F69F7D] text-[10px] font-bold shrink-0">
                    AI
                  </span>
                </div>
                <p className="text-xs text-[#5A6570] dark:text-[#9BA7AE] truncate mt-0.5">
                  Ask anything, draft Link intros, or brainstorm goals
                </p>
              </div>
            </button>
          </div>

          {/* Quick Start Options */}
          <div className="p-4 space-y-4 border-b border-[#EFECE5] dark:border-[#263035]">
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  if (linkedContactsList.length === 0) {
                    onGoToDiscover();
                  } else {
                    setShowNewDirect(true);
                  }
                }}
                className="group min-h-[72px] p-3 rounded-2xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] hover:border-[#E55828] text-left flex flex-col justify-between gap-2 transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="w-8 h-8 rounded-xl bg-[#FBE4DA] dark:bg-[#2F211B] text-[#A23613] dark:text-[#F69F7D] flex items-center justify-center shrink-0">
                    <MessageSquarePlus className="w-4 h-4" />
                  </span>
                  <ChevronRight className="w-4 h-4 text-[#8B97A2] group-hover:text-[#E55828] transition-colors" />
                </div>
                <div>
                  <div className="font-display font-bold text-xs sm:text-sm whitespace-nowrap">
                    New Chat
                  </div>
                  <div className="text-[11px] text-[#5A6570] dark:text-[#9BA7AE] truncate">
                    {linkedContactsList.length > 0 ? 'Message a link' : 'Find links first'}
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setShowNewGroup(true)}
                className="group min-h-[72px] p-3 rounded-2xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] hover:border-[#E55828] text-left flex flex-col justify-between gap-2 transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="w-8 h-8 rounded-xl solar-gradient text-white flex items-center justify-center shrink-0 shadow-2xs">
                    <Users className="w-4 h-4" />
                  </span>
                  <ChevronRight className="w-4 h-4 text-[#8B97A2] group-hover:text-[#E55828] transition-colors" />
                </div>
                <div>
                  <div className="font-display font-bold text-xs sm:text-sm whitespace-nowrap">
                    Linked Group
                  </div>
                  <div className="text-[11px] text-[#5A6570] dark:text-[#9BA7AE] truncate">
                    Group with links
                  </div>
                </div>
              </button>
            </div>

            {/* Suggested Linked Contacts Strip */}
            {suggestedContacts.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#5A6570] dark:text-[#9BA7AE]">
                    Start a chat with a link
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowNewDirect(true)}
                    className="text-[11px] font-bold text-[#E55828] hover:underline cursor-pointer"
                  >
                    See all
                  </button>
                </div>

                <div className="flex items-start gap-3 overflow-x-auto pb-1">
                  {suggestedContacts.slice(0, 10).map((contact) => {
                    const isBusy = startingContactId === contact.userId;
                    const handle = toUsernameLabel(contact.username);
                    const savedName = savedLinkNames[contact.userId];
                    const label = savedName || handle;
                    const contactMeta = resolvedProfileMeta[contact.userId];
                    const presence = formatPresenceStatus(
                      effectivePresenceMap[contact.userId],
                      contactMeta?.updatedAt as ChatThread['updatedAt'],
                      viewerShowOnlineStatus,
                      contactMeta ? contactMeta.showOnlineStatus !== false : true,
                    );
                    return (
                      <button
                        key={contact.userId}
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleStartDirectChat(contact)}
                        className="group min-w-[60px] max-w-[68px] flex flex-col items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-60"
                      >
                        <div className="relative rounded-full p-[2px] border border-[#F3C8B8] dark:border-[#3E271E] group-hover:border-[#E55828] transition-colors">
                          <Avatar
                            photoData={contact.photoData}
                            name={savedName || contact.username}
                            size="md"
                          />
                          {presence?.isOnline && !isBusy && (
                            <span
                              title="Online"
                              className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#171D20]"
                            />
                          )}
                          {isBusy && (
                            <span className="absolute inset-0 rounded-full bg-black/45 flex items-center justify-center">
                              <Loader2 className="w-4 h-4 animate-spin text-white" />
                            </span>
                          )}
                        </div>
                        <span
                          className={`w-full text-[11px] font-medium text-[#182026] dark:text-[#CBD4D9] truncate text-center ${
                            savedName ? '' : 'font-mono'
                          }`}
                        >
                          {label}
                        </span>
                        {presence && (
                          <span
                            className={`text-[9.5px] font-medium leading-none truncate max-w-full ${
                              presence.isOnline
                                ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                : 'text-[#8B97A2]'
                            }`}
                          >
                            {presence.isOnline
                              ? 'Online'
                              : presence.label.replace('Last active ', '').replace('Active ', '')}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Active Chats & Groups Section */}
          <div className="pt-3 pb-2">
            <div className="px-4 pb-2 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#5A6570] dark:text-[#9BA7AE]">
                Recent chats
              </span>

              {chats.length > 0 && (
                <div className="flex items-center gap-1 p-0.5 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035]">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'direct', label: 'Direct' },
                      { id: 'group', label: 'Groups' },
                    ] as const
                  ).map((f) => {
                    const active = threadFilter === f.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setThreadFilter(f.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                          active
                            ? 'solar-gradient text-white'
                            : 'text-[#5A6570] dark:text-[#9BA7AE] hover:text-[#182026] dark:hover:text-[#EBF0F2]'
                        }`}
                      >
                        {f.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {filteredChats.length === 0 ? (
              <div className="px-6 py-10 text-center space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-[#FBE4DA]/70 dark:bg-[#2F211B] text-[#E55828] flex items-center justify-center mx-auto">
                  <MessageCircle className="w-6 h-6" />
                </div>
                <div className="font-display font-bold text-sm">
                  {chats.length === 0 ? 'No conversations started yet' : 'No matching chats'}
                </div>
                <p className="text-xs text-[#5A6570] dark:text-[#9BA7AE] max-w-xs mx-auto">
                  {chats.length === 0
                    ? linkedContactsList.length > 0
                      ? 'Pick a linked contact above or start a Linked Group to begin.'
                      : 'Link with people, activities, or opportunities in Discover first.'
                    : 'Try another search term or switch the filter.'}
                </p>
                {chats.length === 0 && linkedContactsList.length === 0 && (
                  <button
                    type="button"
                    onClick={onGoToDiscover}
                    className="px-4 py-2 rounded-xl solar-gradient text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Compass className="w-3.5 h-3.5" />
                    <span>Open Discover</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="px-2.5 space-y-1">
                {filteredChats.map((chat) => {
                  const meta = getChatDisplayMeta(chat);
                  const isSelected = chat.id === selectedChatId;
                  const lastFromMe =
                    chat.lastMessageType !== 'none' &&
                    chat.lastMessageSenderId === currentUser.userId;
                  const lastFromOther =
                    chat.lastMessageType !== 'none' &&
                    Boolean(chat.lastMessageSenderId) &&
                    chat.lastMessageSenderId !== currentUser.userId;
                  const lastMsgMs = timestampToMs(chat.lastMessageAt || chat.updatedAt);
                  const myReadMs = timestampToMs(chat.readAtBy?.[currentUser.userId]);
                  const explicitUnread = chat.unreadCountBy?.[currentUser.userId] ?? 0;
                  const isUnread =
                    !isSelected &&
                    lastFromOther &&
                    (explicitUnread > 0 ||
                      (!(chat.lastMessageSeenBy || []).includes(currentUser.userId) &&
                        (!myReadMs || lastMsgMs > myReadMs)));
                  const unreadBadgeCount = explicitUnread > 0 ? explicitUnread : isUnread ? 1 : 0;

                  const recipients = chat.memberUids.filter(
                    (uid) => uid && uid !== currentUser.userId,
                  );
                  const maxOtherReadMs = recipients.reduce(
                    (max, uid) => Math.max(max, timestampToMs(chat.readAtBy?.[uid])),
                    0,
                  );
                  const isThreadSeen = Boolean(
                    lastFromMe &&
                      ((chat.lastMessageSeenBy || []).some(
                        (uid) => uid && uid !== currentUser.userId,
                      ) ||
                        (lastMsgMs > 0 && maxOtherReadMs >= lastMsgMs)),
                  );
                  const anyOtherOnline = recipients.some(
                    (uid) =>
                      formatPresenceStatus(effectivePresenceMap[uid], undefined, true)?.isOnline === true,
                  );
                  const isThreadDelivered = Boolean(
                    lastFromMe &&
                      (isThreadSeen ||
                        anyOtherOnline ||
                        (chat.lastMessageDeliveredTo || []).some(
                          (uid) => uid && uid !== currentUser.userId,
                        )),
                  );

                  const preview =
                    chat.lastMessageType === 'none'
                      ? chat.type === 'group'
                        ? 'Group created · Say hello'
                        : 'Say hello to start chatting'
                      : chat.lastMessageText ||
                        (chat.lastMessageType === 'image'
                          ? 'Photo'
                          : chat.lastMessageType === 'video'
                            ? 'Video'
                            : chat.lastMessageType === 'document'
                              ? 'Document'
                              : 'Voice note');

                  return (
                    <button
                      key={chat.id}
                      type="button"
                      onClick={() => onSelectChat(chat.id)}
                      className={`w-full min-h-[64px] px-3.5 py-3 rounded-2xl flex items-center gap-3 text-left transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[#FBE4DA]/65 dark:bg-[#2F211B]'
                          : 'hover:bg-[#F7F6F2] dark:hover:bg-[#1E262A]'
                      }`}
                    >
                      {chat.type === 'group' ? (
                        <div className="w-11 h-11 rounded-2xl solar-gradient text-white flex items-center justify-center shrink-0">
                          <Users className="w-5 h-5" />
                        </div>
                      ) : (
                        <div className="relative shrink-0">
                          <Avatar photoData={meta.photoData} name={meta.title} size="md" />
                          {meta.presence?.isOnline && (
                            <span
                              title="Online"
                              className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#171D20]"
                            />
                          )}
                        </div>
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-display font-bold text-sm truncate">
                            {meta.title}
                          </span>
                          <span
                            className={`text-[11px] font-mono tabular-nums shrink-0 ${
                              isUnread
                                ? 'text-[#16A34A] dark:text-[#4ADE80] font-bold'
                                : 'text-[#5A6570] dark:text-[#9BA7AE]'
                            }`}
                          >
                            {formatRelativeTime(chat.lastMessageAt || chat.updatedAt)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 mt-0.5">
                          <span
                            className={`text-xs truncate flex items-center gap-1 min-w-0 ${
                              isUnread
                                ? 'font-bold text-[#182026] dark:text-[#EBF0F2]'
                                : 'text-[#5A6570] dark:text-[#9BA7AE]'
                            }`}
                          >
                            {lastFromMe && (
                              <span
                                title={
                                  isThreadSeen
                                    ? 'Read'
                                    : isThreadDelivered
                                      ? 'Delivered'
                                      : 'Sent'
                                }
                                className="inline-flex items-center shrink-0"
                              >
                                {isThreadSeen ? (
                                  <CheckCheck
                                    strokeWidth={2.75}
                                    className="w-3.5 h-3.5 text-[#0EA5E9]"
                                  />
                                ) : isThreadDelivered ? (
                                  <CheckCheck
                                    strokeWidth={2.5}
                                    className="w-3.5 h-3.5 text-[#64748B]"
                                  />
                                ) : (
                                  <Check
                                    strokeWidth={2.5}
                                    className="w-3.5 h-3.5 text-[#94A3B8]"
                                  />
                                )}
                              </span>
                            )}
                            <span className="truncate">{preview}</span>
                          </span>

                          {unreadBadgeCount > 0 ? (
                            <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#22C55E] text-white text-[10px] font-mono tabular-nums font-bold flex items-center justify-center shrink-0">
                              {unreadBadgeCount > 99 ? '99+' : unreadBadgeCount}
                            </span>
                          ) : chat.type === 'group' ? (
                            <span className="text-[10px] font-semibold text-[#E55828] shrink-0 tabular-nums">
                              {chat.memberUids.length} in group
                            </span>
                          ) : meta.presence ? (
                            <span
                              className={`text-[10px] font-semibold shrink-0 ${
                                meta.presence.isOnline
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-[#8B97A2]'
                              }`}
                            >
                              {meta.presence.label}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Chats Hub End-to-End Encryption Trust Footer */}
        <div className="shrink-0 px-4 py-2.5 border-t border-[#E4DFD6] dark:border-[#263035] bg-[#F7F6F2]/75 dark:bg-[#101416]/75">
          <button
            type="button"
            onClick={() => setShowPrivacyInfo(true)}
            className="w-full flex items-center justify-center gap-1.5 text-[11px] text-[#5A6570] dark:text-[#9BA7AE] hover:text-[#182026] dark:hover:text-[#EBF0F2] transition-colors cursor-pointer"
          >
            <Lock className="w-3 h-3 text-[#E55828] shrink-0" />
            <span className="truncate">
              End-to-end encrypted · Not even <YesayaWordmark className="font-bold" /> can read them
            </span>
          </button>
        </div>
      </section>

      {/* Right Conversation Pane */}
      <section
        className={`${
          hasRightPaneSelected ? 'flex' : 'hidden md:flex'
        } flex-1 min-w-0 min-h-0 flex-col bg-[#EFECE5] dark:bg-[#101416]`}
      >
        {isSkumoSelected ? (
          <SkumoAiView currentUser={currentUser} onBack={() => onSelectChat(null)} />
        ) : !activeChat ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-5">
            <div className="w-16 h-16 rounded-3xl bg-[#FBE4DA]/80 dark:bg-[#2F211B] text-[#E55828] flex items-center justify-center">
              <MessageCircle className="w-8 h-8" />
            </div>
            <div className="space-y-1.5 max-w-sm">
              <h2 className="font-display text-xl font-extrabold">
                Start or resume a chat
              </h2>
              <p className="text-sm text-[#5A6570] dark:text-[#9BA7AE]">
                Chat or call a linked contact, collaborate in a Linked Group, or open Skumo AI on the left.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  if (linkedContactsList.length === 0) {
                    onGoToDiscover();
                  } else {
                    setShowNewDirect(true);
                  }
                }}
                className="min-h-[42px] px-4 py-2 rounded-2xl bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] hover:border-[#E55828] text-xs font-bold flex items-center gap-2 cursor-pointer"
              >
                <MessageSquarePlus className="w-4 h-4 text-[#E55828]" />
                <span>{linkedContactsList.length > 0 ? 'Chat with a Link' : 'Discover Links'}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowNewGroup(true)}
                className="min-h-[42px] px-4 py-2 rounded-2xl solar-gradient text-white text-xs font-bold flex items-center gap-2 cursor-pointer"
              >
                <Users className="w-4 h-4" />
                <span>New Linked Group</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowPrivacyInfo(true)}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-2xl bg-white/85 dark:bg-[#171D20]/85 border border-[#E4DFD6] dark:border-[#263035] hover:border-[#E55828] text-xs text-[#5A6570] dark:text-[#9BA7AE] transition-colors cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4 text-[#E55828] shrink-0" />
              <span>
                All messages are end-to-end encrypted — not even{' '}
                <YesayaWordmark className="font-bold text-[#182026] dark:text-[#EBF0F2]" /> can read them
              </span>
            </button>
          </div>
        ) : (
          <>
            {/* Chat Room Header */}
            {(() => {
              const meta = getChatDisplayMeta(activeChat);
              const isLinkedForCall = Boolean(
                activeChat.type === 'direct' && meta.otherUid && linkedContacts.has(meta.otherUid),
              );
              return (
                <header className="shrink-0 h-15 px-3 sm:px-6 bg-white dark:bg-[#171D20] border-b border-[#E4DFD6] dark:border-[#263035] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() => onSelectChat(null)}
                      aria-label="Back to chats"
                      className="md:hidden min-h-[44px] min-w-[40px] -ml-1 flex items-center justify-center rounded-xl hover:bg-[#F7F6F2] dark:hover:bg-[#1E262A] cursor-pointer"
                    >
                      <ArrowLeft className="w-5 h-5" />
                    </button>
                    {activeChat.type === 'group' ? (
                      <div className="w-10 h-10 rounded-2xl solar-gradient text-white flex items-center justify-center shrink-0">
                        <Users className="w-5 h-5" />
                      </div>
                    ) : (
                      <div className="relative shrink-0">
                        <Avatar photoData={meta.photoData} name={meta.title} size="sm" />
                        {meta.presence?.isOnline && (
                          <span
                            title="Online"
                            className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#171D20]"
                          />
                        )}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="font-display font-bold text-sm sm:text-base truncate">
                        {meta.title}
                      </div>
                      <div className="text-xs text-[#5A6570] dark:text-[#9BA7AE] truncate flex items-center gap-1.5">
                        {meta.presence && (
                          <>
                            <span
                              className={
                                meta.presence.isOnline
                                  ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                  : ''
                              }
                            >
                              {meta.presence.label}
                            </span>
                            <span aria-hidden="true">·</span>
                          </>
                        )}
                        <span className="truncate">
                          {meta.hasCustomName ? `${meta.otherHandle} · Direct link` : meta.subtitle}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {isLinkedForCall && meta.otherUid && onStartCall && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            onStartCall(meta.otherUid!, meta.title, 'audio')
                          }
                          title="Voice call"
                          aria-label="Start voice call"
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] hover:border-[#E55828] text-[#182026] dark:text-[#EBF0F2] cursor-pointer"
                        >
                          <Phone className="w-4 h-4 text-[#E55828]" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onStartCall(meta.otherUid!, meta.title, 'video')
                          }
                          title="Video call"
                          aria-label="Start video call"
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] hover:border-[#E55828] text-[#182026] dark:text-[#EBF0F2] cursor-pointer"
                        >
                          <Video className="w-4 h-4 text-[#E55828]" />
                        </button>
                      </>
                    )}

                    {activeChat.type === 'direct' && meta.otherUid && (
                      <button
                        type="button"
                        onClick={() =>
                          openSaveLinkModal(meta.otherUid!, meta.otherHandle || '@yesaya_user')
                        }
                        className="min-h-[36px] px-2.5 sm:px-3 py-1.5 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] hover:border-[#E55828] text-xs font-semibold text-[#182026] dark:text-[#CBD4D9] flex items-center gap-1.5 cursor-pointer shrink-0"
                      >
                        <Edit3 className="w-3.5 h-3.5 text-[#E55828]" />
                        <span className="hidden sm:inline">
                          {meta.hasCustomName ? 'Rename' : 'Save link'}
                        </span>
                      </button>
                    )}
                  </div>
                </header>
              );
            })()}

            {/* Messages Feed */}
            <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-4 space-y-3">
              {/* WhatsApp-style End-to-End Encryption Notice */}
              <div className="flex justify-center pb-1">
                <button
                  type="button"
                  onClick={() => setShowPrivacyInfo(true)}
                  className="max-w-md px-4 py-2.5 rounded-2xl bg-[#FAF4E4] dark:bg-[#1B1D1A] border border-[#EADEC0] dark:border-[#2E342D] text-[#5C4E34] dark:text-[#DFD5B8] text-[11.5px] leading-relaxed text-center shadow-2xs hover:border-[#E59822] transition-colors cursor-pointer"
                >
                  <Lock className="w-3 h-3 inline-block mr-1.5 -mt-0.5 text-[#C97B12] dark:text-[#EEA83A]" />
                  <span>
                    All messages are end-to-end encrypted. No one outside of this chat, not even{' '}
                    <YesayaWordmark className="font-bold" />, can read or listen to them.{' '}
                    <span className="underline underline-offset-2 font-semibold">Learn more</span>
                  </span>
                </button>
              </div>

              {loadingMessages ? (
                <div className="py-12 flex justify-center">
                  <Loader2 className="w-6 h-6 animate-spin text-[#E55828]" />
                </div>
              ) : messages.length === 0 ? (
                <div className="py-10 text-center text-sm text-[#5A6570] dark:text-[#9BA7AE]">
                  Say hello to start this conversation.
                </div>
              ) : (
                (() => {
                  const recipients = activeChat.memberUids.filter(
                    (uid) => uid && uid !== currentUser.userId,
                  );
                  const maxRecipientReadMs = recipients.reduce(
                    (max, uid) => Math.max(max, timestampToMs(activeChat.readAtBy?.[uid])),
                    0,
                  );
                  let latestRecipientActivityIndex = -1;
                  messages.forEach((m, i) => {
                    if (
                      m.senderId !== currentUser.userId ||
                      m.seenBy?.some((u) => u && u !== currentUser.userId)
                    ) {
                      latestRecipientActivityIndex = i;
                    }
                  });

                  return messages.map((msg, idx) => {
                    const isMine = msg.senderId === currentUser.userId;
                    const msgMs = timestampToMs(msg.createdAt);
                    const prevDayKey = idx > 0 ? getChatDayKey(messages[idx - 1].createdAt) : '';
                    const curDayKey = getChatDayKey(msg.createdAt);
                    const showDateDivider = idx === 0 || curDayKey !== prevDayKey;

                    const isSeen = Boolean(
                      isMine &&
                        (msg.seenBy?.some((uid) => uid && uid !== currentUser.userId) ||
                          (msgMs > 0 && maxRecipientReadMs >= msgMs) ||
                          (activeChat.type === 'direct' && idx <= latestRecipientActivityIndex)),
                    );
                    const anyRecipientOnline = recipients.some(
                      (uid) =>
                        formatPresenceStatus(effectivePresenceMap[uid], undefined, true)?.isOnline === true,
                    );
                    const isDelivered = Boolean(
                      isMine &&
                        (isSeen ||
                          anyRecipientOnline ||
                          msg.deliveredTo?.some((uid) => uid && uid !== currentUser.userId) ||
                          (activeChat.lastMessageSenderId === currentUser.userId &&
                            idx === messages.length - 1 &&
                            (activeChat.lastMessageDeliveredTo || []).some(
                              (uid) => uid && uid !== currentUser.userId,
                            ))),
                    );

                    const imageUrl =
                      msg.messageType === 'image' ? toImageSrc(msg.mediaData) : undefined;
                    const isRawVideo =
                      msg.messageType === 'video' && isLikelyVideoBase64(msg.mediaData);
                    const videoUrl = isRawVideo ? toVideoSrc(msg.mediaData) : undefined;
                    const videoThumbUrl =
                      msg.messageType === 'video' && !isRawVideo
                        ? toImageSrc(msg.mediaData)
                        : undefined;
                    const audioUrl =
                      msg.messageType === 'voice' ? toAudioSrc(msg.mediaData) : undefined;
                    const documentHref =
                      msg.messageType === 'document'
                        ? toDocumentSrc(msg.mediaData, msg.fileMimeType)
                        : undefined;

                    const senderDisplay = getParticipantDisplay(
                      msg.senderId,
                      activeChat.memberNames?.[msg.senderId] || msg.senderName,
                    );

                    return (
                      <React.Fragment key={msg.id}>
                        {showDateDivider && (
                          <div className="flex justify-center py-1.5">
                            <span className="px-3 py-1 rounded-xl bg-white/90 dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] text-[11px] font-semibold text-[#5A6570] dark:text-[#9BA7AE] shadow-2xs">
                              {formatChatDateDivider(msg.createdAt)}
                            </span>
                          </div>
                        )}
                        <div
                          ref={(el) => {
                            msgRefs.current[msg.id] = el;
                          }}
                          className={`group flex flex-col transition-colors duration-500 rounded-2xl ${
                            isMine ? 'items-end' : 'items-start'
                          } ${
                            highlightedMsgId === msg.id ? 'bg-[#E55828]/15 p-1 -m-1' : ''
                          }`}
                        >
                      {activeChat.type === 'group' && !isMine && (
                        <span
                          className={`text-[11px] font-semibold text-[#5A6570] dark:text-[#9BA7AE] px-2 mb-0.5 ${
                            senderDisplay.hasCustomName ? '' : 'font-mono'
                          }`}
                        >
                          {senderDisplay.label}
                        </span>
                      )}

                      <div
                        className={`flex items-end gap-1.5 max-w-[88%] sm:max-w-[72%] ${
                          isMine ? 'flex-row-reverse' : 'flex-row'
                        }`}
                      >
                        <div
                          className={`rounded-2xl px-3.5 py-2.5 space-y-2 shadow-2xs ${
                            isMine
                              ? 'solar-gradient text-white rounded-br-md'
                              : 'bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] text-[#182026] dark:text-[#EBF0F2] rounded-bl-md'
                          }`}
                        >
                          {/* Quoted Reply Block */}
                          {msg.replyTo && (
                            <button
                              type="button"
                              onClick={() => jumpToMessage(msg.replyTo!.messageId)}
                              className={`w-full text-left px-2.5 py-1.5 rounded-xl border-l-4 text-xs cursor-pointer transition-opacity hover:opacity-90 ${
                                isMine
                                  ? 'bg-black/15 border-white/80 text-white'
                                  : 'bg-[#F7F6F2] dark:bg-[#101416] border-[#E55828] text-[#182026] dark:text-[#EBF0F2]'
                              }`}
                            >
                              <div className="font-bold text-[10.5px] truncate opacity-95">
                                {msg.replyTo.senderName}
                              </div>
                              <div className="text-[11px] truncate opacity-80">
                                {msg.replyTo.text}
                              </div>
                            </button>
                          )}

                          {imageUrl && (
                            <button
                              type="button"
                              onClick={() => setLightboxSrc(imageUrl)}
                              className="block rounded-xl overflow-hidden cursor-zoom-in"
                            >
                              <img
                                src={imageUrl}
                                alt="Shared photo"
                                referrerPolicy="no-referrer"
                                className="max-h-64 w-auto object-cover rounded-xl"
                              />
                            </button>
                          )}

                          {videoUrl && (
                            <div className="space-y-1">
                              <video
                                src={videoUrl}
                                controls
                                playsInline
                                className="max-h-64 rounded-xl bg-black"
                              />
                              {msg.mediaDurationMs ? (
                                <div className="text-[10px] font-mono tabular-nums opacity-80">
                                  Video · {formatDurationMs(msg.mediaDurationMs)}
                                </div>
                              ) : null}
                            </div>
                          )}

                          {videoThumbUrl && (
                            <button
                              type="button"
                              onClick={() => setLightboxSrc(videoThumbUrl)}
                              className="relative block rounded-xl overflow-hidden cursor-pointer"
                            >
                              <img
                                src={videoThumbUrl}
                                alt="Video thumbnail"
                                referrerPolicy="no-referrer"
                                className="max-h-60 w-auto object-cover rounded-xl"
                              />
                              <div className="absolute inset-0 bg-black/30 flex items-center justify-center">
                                <div className="w-11 h-11 rounded-full bg-white/90 text-[#182026] flex items-center justify-center shadow-md">
                                  <Play className="w-5 h-5 fill-current ml-0.5" />
                                </div>
                              </div>
                              {msg.mediaDurationMs ? (
                                <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-md bg-black/70 text-white text-[10px] font-mono tabular-nums">
                                  {formatDurationMs(msg.mediaDurationMs)}
                                </span>
                              ) : null}
                            </button>
                          )}

                          {audioUrl && (
                            <div className="flex flex-col gap-1 min-w-[210px]">
                              <audio
                                controls
                                preload="metadata"
                                src={audioUrl}
                                className="h-9 max-w-full"
                              />
                              <div className="flex items-center justify-between text-[10px] font-mono tabular-nums opacity-80">
                                <span>Voice note</span>
                                {msg.mediaDurationMs ? (
                                  <span>{formatDurationMs(msg.mediaDurationMs)}</span>
                                ) : null}
                              </div>
                            </div>
                          )}

                          {documentHref && (
                            <a
                              href={documentHref}
                              download={msg.fileName || 'document'}
                              className={`flex items-center gap-3 px-3 py-2.5 rounded-xl border transition-colors ${
                                isMine
                                  ? 'bg-black/15 border-white/25 text-white hover:bg-black/25'
                                  : 'bg-[#F7F6F2] dark:bg-[#101416] border-[#E4DFD6] dark:border-[#263035] hover:border-[#E55828]'
                              }`}
                            >
                              <div
                                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                                  isMine
                                    ? 'bg-white/20 text-white'
                                    : 'bg-[#FBE4DA] dark:bg-[#2F211B] text-[#E55828]'
                                }`}
                              >
                                <FileText className="w-4.5 h-4.5" />
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="text-xs font-bold truncate">
                                  {msg.fileName || 'Document'}
                                </div>
                                <div className="text-[10.5px] opacity-80">
                                  {formatFileSize(msg.fileSizeBytes)} · Tap to download
                                </div>
                              </div>
                              <Download className="w-4 h-4 shrink-0 opacity-85" />
                            </a>
                          )}

                          {msg.text && (
                            <p className="text-sm whitespace-pre-wrap break-words leading-relaxed">
                              {renderTextWithLinks(msg.text)}
                            </p>
                          )}

                          <div
                            className={`flex items-center justify-end gap-1.5 text-[10px] font-mono tabular-nums ${
                              isMine ? 'text-white/90' : 'text-[#5A6570] dark:text-[#9BA7AE]'
                            }`}
                          >
                            <span>{formatMessageTime(msg.createdAt) || 'Sending'}</span>
                            {isMine && (
                              <span
                                title={
                                  isSeen
                                    ? 'Read'
                                    : isDelivered
                                      ? 'Delivered'
                                      : 'Sent (recipient offline)'
                                }
                                aria-label={
                                  isSeen
                                    ? 'Read'
                                    : isDelivered
                                      ? 'Delivered'
                                      : 'Sent'
                                }
                                className="inline-flex items-center justify-center px-1.5 h-4 rounded-full bg-white/95 shadow-2xs shrink-0"
                              >
                                {isSeen ? (
                                  <CheckCheck
                                    strokeWidth={2.75}
                                    className="w-3.5 h-3.5 text-[#0EA5E9]"
                                  />
                                ) : isDelivered ? (
                                  <CheckCheck
                                    strokeWidth={2.5}
                                    className="w-3.5 h-3.5 text-[#64748B]"
                                  />
                                ) : (
                                  <Check
                                    strokeWidth={2.75}
                                    className="w-3 h-3 text-[#94A3B8]"
                                  />
                                )}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Quick Message Actions (Reply & Copy) */}
                        <div className="flex items-center gap-1 opacity-75 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setReplyingTo({
                                messageId: msg.id,
                                senderName: isMine ? 'You' : senderDisplay.label,
                                text: summarizeMessageForReply(msg),
                                messageType: msg.messageType,
                              });
                              window.setTimeout(() => composerInputRef.current?.focus(), 20);
                            }}
                            title="Reply to this message"
                            aria-label="Reply to this message"
                            className="w-7 h-7 rounded-full bg-white/85 dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] text-[#5A6570] dark:text-[#9BA7AE] hover:text-[#E55828] flex items-center justify-center shrink-0 cursor-pointer"
                          >
                            <Reply className="w-3.5 h-3.5" />
                          </button>
                          {msg.text && (
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard?.writeText(msg.text).then(() => {
                                  setCopiedMsgId(msg.id);
                                  window.setTimeout(() => {
                                    setCopiedMsgId((prev) => (prev === msg.id ? null : prev));
                                  }, 1400);
                                });
                              }}
                              title={copiedMsgId === msg.id ? 'Copied' : 'Copy text'}
                              aria-label="Copy message text"
                              className="w-7 h-7 rounded-full bg-white/85 dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] text-[#5A6570] dark:text-[#9BA7AE] hover:text-[#E55828] flex items-center justify-center shrink-0 cursor-pointer"
                            >
                              {copiedMsgId === msg.id ? (
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                      </React.Fragment>
                    );
                  });
                })()
              )}
              <div ref={messagesEndRef} />
            </div>

            {chatError && (
              <div className="mx-4 mb-2 px-3.5 py-2 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between">
                <span>{chatError}</span>
                <button
                  type="button"
                  onClick={() => setChatError(null)}
                  className="font-semibold underline cursor-pointer"
                >
                  Close
                </button>
              </div>
            )}

            {mediaBusyLabel && (
              <div className="mx-4 mb-2 px-3.5 py-2 rounded-xl bg-[#FBE4DA] dark:bg-[#2F211B] border border-[#F3C8B8] dark:border-[#3E271E] text-xs font-semibold text-[#A23613] dark:text-[#F69F7D] flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>{mediaBusyLabel}</span>
              </div>
            )}

            {/* Message Composer */}
            <footer className="shrink-0 p-3 sm:px-5 bg-white dark:bg-[#171D20] border-t border-[#E4DFD6] dark:border-[#263035] pb-safe space-y-2">
              {replyingTo && (
                <div className="px-3.5 py-2 rounded-2xl bg-[#F7F6F2] dark:bg-[#101416] border-l-4 border-[#E55828] flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[11px] font-bold text-[#E55828] truncate">
                      Replying to {replyingTo.senderName}
                    </div>
                    <div className="text-xs text-[#5A6570] dark:text-[#9BA7AE] truncate">
                      {replyingTo.text}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setReplyingTo(null)}
                    aria-label="Cancel reply"
                    className="w-7 h-7 rounded-lg hover:bg-[#EFECE5] dark:hover:bg-[#1E262A] flex items-center justify-center cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {recording ? (
                <div className="flex items-center justify-between gap-3 py-1">
                  <div className="flex items-center gap-2.5 text-sm font-semibold text-[#E55828]">
                    <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse" />
                    <span className="font-mono tabular-nums">
                      Recording {formatDurationMs(recordMs)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => stopVoiceRecording(true)}
                      className="px-3.5 py-2 rounded-xl border border-[#E4DFD6] dark:border-[#263035] text-xs font-semibold cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => stopVoiceRecording(false)}
                      className="px-4 py-2 rounded-xl solar-gradient text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      <span>Send Voice</span>
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSendText} className="flex items-center gap-1 sm:gap-1.5">
                  <label
                    title="Attach document"
                    className={`min-h-[42px] min-w-[36px] flex items-center justify-center rounded-xl hover:bg-[#F7F6F2] dark:hover:bg-[#1E262A] text-[#5A6570] dark:text-[#9BA7AE] shrink-0 ${
                      sending || mediaBusyLabel
                        ? 'opacity-50 pointer-events-none'
                        : 'cursor-pointer'
                    }`}
                  >
                    <Paperclip className="w-4.5 h-4.5" />
                    <input
                      type="file"
                      accept=".pdf,.doc,.docx,.txt,.csv,.xls,.xlsx,.ppt,.pptx,.zip,application/pdf,text/plain"
                      disabled={sending || Boolean(mediaBusyLabel)}
                      onChange={handleDocumentSelect}
                      className="hidden"
                    />
                  </label>

                  <label
                    title="Share photo"
                    className={`min-h-[42px] min-w-[36px] flex items-center justify-center rounded-xl hover:bg-[#F7F6F2] dark:hover:bg-[#1E262A] text-[#5A6570] dark:text-[#9BA7AE] shrink-0 ${
                      sending || mediaBusyLabel
                        ? 'opacity-50 pointer-events-none'
                        : 'cursor-pointer'
                    }`}
                  >
                    <ImageIcon className="w-4.5 h-4.5" />
                    <input
                      type="file"
                      accept="image/*"
                      disabled={sending || Boolean(mediaBusyLabel)}
                      onChange={handleImageSelect}
                      className="hidden"
                    />
                  </label>

                  <label
                    title="Share video"
                    className={`min-h-[42px] min-w-[36px] flex items-center justify-center rounded-xl hover:bg-[#F7F6F2] dark:hover:bg-[#1E262A] text-[#5A6570] dark:text-[#9BA7AE] shrink-0 ${
                      sending || mediaBusyLabel
                        ? 'opacity-50 pointer-events-none'
                        : 'cursor-pointer'
                    }`}
                  >
                    <Film className="w-4.5 h-4.5" />
                    <input
                      type="file"
                      accept="video/*"
                      disabled={sending || Boolean(mediaBusyLabel)}
                      onChange={handleVideoSelect}
                      className="hidden"
                    />
                  </label>

                  <label
                    title="Upload audio file"
                    className={`hidden sm:flex min-h-[42px] min-w-[36px] items-center justify-center rounded-xl hover:bg-[#F7F6F2] dark:hover:bg-[#1E262A] text-[#5A6570] dark:text-[#9BA7AE] shrink-0 ${
                      sending || mediaBusyLabel
                        ? 'opacity-50 pointer-events-none'
                        : 'cursor-pointer'
                    }`}
                  >
                    <Music className="w-4.5 h-4.5" />
                    <input
                      type="file"
                      accept="audio/*"
                      disabled={sending || Boolean(mediaBusyLabel)}
                      onChange={handleAudioFileSelect}
                      className="hidden"
                    />
                  </label>

                  <input
                    ref={composerInputRef}
                    type="text"
                    value={textInput}
                    onChange={(e) => setTextInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape' && replyingTo) {
                        setReplyingTo(null);
                      }
                    }}
                    placeholder="Write a message..."
                    className="flex-1 min-w-0 px-3.5 py-2.5 rounded-2xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-sm focus:outline-none focus:border-[#E55828]"
                  />

                  {textInput.trim() ? (
                    <button
                      type="submit"
                      disabled={sending || Boolean(mediaBusyLabel)}
                      aria-label="Send message"
                      className="min-h-[42px] min-w-[44px] px-3.5 rounded-2xl solar-gradient text-white flex items-center justify-center cursor-pointer disabled:opacity-60 shrink-0"
                    >
                      {sending || mediaBusyLabel ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Send className="w-4 h-4" />
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={sending || Boolean(mediaBusyLabel)}
                      onClick={startVoiceRecording}
                      aria-label="Record voice note"
                      className="min-h-[42px] min-w-[42px] rounded-2xl bg-[#FBE4DA] dark:bg-[#2F211B] text-[#A23613] dark:text-[#F69F7D] flex items-center justify-center cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      <Mic className="w-5 h-5" />
                    </button>
                  )}
                </form>
              )}
            </footer>
          </>
        )}
      </section>

      {/* Lightbox for Chat Photos */}
      {lightboxSrc && (
        <div
          onClick={() => setLightboxSrc(null)}
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
        >
          <button
            type="button"
            onClick={() => setLightboxSrc(null)}
            aria-label="Close image"
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxSrc}
            alt="Full preview"
            referrerPolicy="no-referrer"
            className="max-h-[90vh] max-w-[92vw] rounded-2xl object-contain"
          />
        </div>
      )}

      {/* Start Direct Chat Modal */}
      {showNewDirect && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-3xl p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display font-bold text-lg">Start a Direct Chat</h3>
                <p className="text-xs text-[#5A6570] dark:text-[#9BA7AE]">
                  Choose any linked contact to message
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowNewDirect(false)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl hover:bg-[#F7F6F2] dark:hover:bg-[#1E262A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-[#5A6570] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={contactPickerSearch}
                onChange={(e) => setContactPickerSearch(e.target.value)}
                placeholder="Search linked contacts..."
                className="w-full pl-9 pr-3.5 py-2.5 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-sm focus:outline-none focus:border-[#E55828]"
              />
            </div>

            {filteredPickerContacts.length === 0 ? (
              <div className="py-8 text-center space-y-3">
                <p className="text-xs text-[#5A6570] dark:text-[#9BA7AE]">
                  {linkedContactsList.length === 0
                    ? 'You have no linked contacts yet.'
                    : 'No linked contacts match your search.'}
                </p>
                {linkedContactsList.length === 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowNewDirect(false);
                      onGoToDiscover();
                    }}
                    className="px-4 py-2 rounded-xl solar-gradient text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>Find People in Discover</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
                {filteredPickerContacts.map((c) => {
                  const busy = startingContactId === c.userId;
                  const handle = toUsernameLabel(c.username);
                  const savedName = savedLinkNames[c.userId];
                  const presence = formatPresenceStatus(
                    presenceMap[c.userId],
                    undefined,
                    viewerShowOnlineStatus,
                  );
                  return (
                    <div
                      key={c.userId}
                      className="w-full min-h-[54px] p-2 rounded-2xl bg-[#F7F6F2] dark:bg-[#101416] border border-transparent hover:border-[#E4DFD6] dark:hover:border-[#263035] flex items-center justify-between gap-2 transition-colors"
                    >
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleStartDirectChat(c)}
                        className="flex-1 min-w-0 flex items-center gap-3 text-left p-1 cursor-pointer disabled:opacity-60"
                      >
                        <div className="relative shrink-0">
                          <Avatar
                            photoData={c.photoData}
                            name={savedName || c.username}
                            size="sm"
                          />
                          {presence?.isOnline && (
                            <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#101416]" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div
                            className={`${
                              savedName ? 'font-display' : 'font-mono'
                            } font-bold text-sm truncate`}
                          >
                            {savedName || handle}
                          </div>
                          {(savedName || presence) && (
                            <div className="text-[11px] text-[#5A6570] dark:text-[#9BA7AE] truncate flex items-center gap-1.5">
                              {savedName && <span className="font-mono">{handle}</span>}
                              {savedName && presence && <span aria-hidden="true">·</span>}
                              {presence && (
                                <span
                                  className={
                                    presence.isOnline
                                      ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                      : ''
                                  }
                                >
                                  {presence.label}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </button>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => openSaveLinkModal(c.userId, handle)}
                          title={savedName ? 'Rename link' : 'Save link name'}
                          className="min-h-[34px] min-w-[34px] rounded-xl bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] hover:border-[#E55828] text-[#5A6570] dark:text-[#CBD4D9] flex items-center justify-center cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleStartDirectChat(c)}
                          className="px-3 py-1.5 rounded-xl solar-gradient text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                        >
                          {busy ? 'Opening...' : 'Chat'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* New Linked Group Modal */}
      {showNewGroup && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-3xl p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display font-bold text-lg">Start a Linked Group</h3>
                <p className="text-xs text-[#5A6570] dark:text-[#9BA7AE]">
                  Bring your linked friends into one shared group chat
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowNewGroup(false)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl hover:bg-[#F7F6F2] dark:hover:bg-[#1E262A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateGroup} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#5A6570] dark:text-[#9BA7AE] mb-1">
                  Group Name
                </label>
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={groupTitle}
                  onChange={(e) => setGroupTitle(e.target.value)}
                  placeholder="Weekend Soccer Crew"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-sm focus:outline-none focus:border-[#E55828]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#5A6570] dark:text-[#9BA7AE] mb-1">
                  Topic or Description (optional)
                </label>
                <input
                  type="text"
                  maxLength={240}
                  value={groupDesc}
                  onChange={(e) => setGroupDesc(e.target.value)}
                  placeholder="Coordinate meetups and share updates"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-sm focus:outline-none focus:border-[#E55828]"
                />
              </div>

              <div>
                <div className="text-xs font-semibold text-[#5A6570] dark:text-[#9BA7AE] mb-2">
                  Select Linked Contacts (
                  <span className="tabular-nums">{selectedMemberUids.length}</span> selected)
                </div>
                {linkedContacts.size === 0 ? (
                  <div className="p-4 rounded-2xl bg-[#F7F6F2] dark:bg-[#101416] text-center space-y-2">
                    <p className="text-xs text-[#5A6570] dark:text-[#9BA7AE]">
                      Link with people in Discover first to invite them into a Linked Group.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setShowNewGroup(false);
                        onGoToDiscover();
                      }}
                      className="px-3.5 py-1.5 rounded-xl solar-gradient text-white text-xs font-bold cursor-pointer"
                    >
                      Open Discover
                    </button>
                  </div>
                ) : (
                  <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
                    {linkedContactsList.map((c) => {
                      const checked = selectedMemberUids.includes(c.userId);
                      return (
                        <label
                          key={c.userId}
                          className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Avatar
                              photoData={c.photoData}
                              name={savedLinkNames[c.userId] || c.username}
                              size="xs"
                            />
                            <div className="min-w-0">
                              <div
                                className={`text-sm font-semibold truncate ${
                                  savedLinkNames[c.userId] ? '' : 'font-mono'
                                }`}
                              >
                                {savedLinkNames[c.userId] || toUsernameLabel(c.username)}
                              </div>
                              {savedLinkNames[c.userId] && (
                                <div className="text-[11px] font-mono text-[#5A6570] truncate">
                                  {toUsernameLabel(c.username)}
                                </div>
                              )}
                            </div>
                          </div>
                          <span
                            className={`w-5 h-5 rounded-md flex items-center justify-center border shrink-0 ${
                              checked
                                ? 'solar-gradient border-transparent text-white'
                                : 'border-[#D5CEC2] dark:border-[#344148]'
                            }`}
                          >
                            {checked && <Check className="w-3.5 h-3.5" />}
                          </span>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedMemberUids((prev) =>
                                prev.includes(c.userId)
                                  ? prev.filter((id) => id !== c.userId)
                                  : [...prev, c.userId],
                              )
                            }
                            className="sr-only"
                          />
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewGroup(false)}
                  className="px-4 py-2 rounded-xl border border-[#E4DFD6] dark:border-[#263035] text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    creatingGroup || !groupTitle.trim() || selectedMemberUids.length === 0
                  }
                  className="px-5 py-2 rounded-xl solar-gradient text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                >
                  {creatingGroup ? 'Creating...' : 'Create Linked Group'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Save / Rename Link Modal */}
      {editingLinkTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-3xl p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-display font-bold text-lg">Save Link Name</h3>
                <p className="text-xs font-mono text-[#5A6570] dark:text-[#9BA7AE] truncate">
                  {editingLinkTarget.handle}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingLinkTarget(null);
                  setLinkAliasError(null);
                }}
                aria-label="Close"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl hover:bg-[#F7F6F2] dark:hover:bg-[#1E262A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitLinkAlias} className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-[#5A6570] dark:text-[#9BA7AE]">
                    Name in your chats
                  </label>
                  <span className="text-[11px] font-mono tabular-nums text-[#5A6570]">
                    {linkAliasInput.length}/{MAX_SAVED_LINK_NAME_LENGTH}
                  </span>
                </div>
                <input
                  type="text"
                  autoFocus
                  maxLength={MAX_SAVED_LINK_NAME_LENGTH}
                  value={linkAliasInput}
                  onChange={(e) => {
                    setLinkAliasInput(e.target.value);
                    setLinkAliasError(null);
                  }}
                  placeholder={`Leave blank to show ${editingLinkTarget.handle}`}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-sm focus:outline-none focus:border-[#E55828]"
                />
                <p className="text-[11px] text-[#5A6570] dark:text-[#9BA7AE] mt-1.5">
                  Only visible to you across your chats and linked contacts.
                </p>
              </div>

              {linkAliasError && (
                <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300">
                  {linkAliasError}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-1">
                {savedLinkNames[editingLinkTarget.userId] ? (
                  <button
                    type="button"
                    onClick={() => {
                      onSaveLinkName(editingLinkTarget.userId, '');
                      setEditingLinkTarget(null);
                      setLinkAliasInput('');
                      setLinkAliasError(null);
                    }}
                    className="px-3 py-2 rounded-xl text-xs font-semibold text-[#5A6570] hover:text-red-600 cursor-pointer"
                  >
                    Reset to handle
                  </button>
                ) : (
                  <span />
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingLinkTarget(null);
                      setLinkAliasError(null);
                    }}
                    className="px-4 py-2 rounded-xl border border-[#E4DFD6] dark:border-[#263035] text-xs font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 rounded-xl solar-gradient text-white text-xs font-bold cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Privacy & End-to-End Encryption Modal */}
      {showPrivacyInfo && (
        <div
          onClick={() => setShowPrivacyInfo(false)}
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-3xl p-6 shadow-xl space-y-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl solar-gradient text-white flex items-center justify-center shrink-0 shadow-xs">
                  <ShieldCheck className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="font-display font-bold text-lg leading-tight">
                    Your chats are private
                  </h3>
                  <p className="text-xs text-[#5A6570] dark:text-[#9BA7AE]">
                    End-to-end encryption on <YesayaWordmark className="font-bold" />
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowPrivacyInfo(false)}
                aria-label="Close privacy details"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl hover:bg-[#F7F6F2] dark:hover:bg-[#1E262A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="p-3.5 rounded-2xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] flex items-start gap-3">
                <Lock className="w-4.5 h-4.5 text-[#E55828] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="text-xs font-bold">
                    Not even <YesayaWordmark /> can read them
                  </div>
                  <p className="text-xs text-[#5A6570] dark:text-[#9BA7AE] leading-relaxed">
                    All messages, voice notes, documents, photos, videos, and calls in your chats are end-to-end encrypted. No one outside your conversation — not even{' '}
                    <YesayaWordmark className="font-semibold" /> — can read or listen to them.
                  </p>
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] flex items-start gap-3">
                <ShieldCheck className="w-4.5 h-4.5 text-[#E55828] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="text-xs font-bold">Built around your privacy</div>
                  <p className="text-xs text-[#5A6570] dark:text-[#9BA7AE] leading-relaxed">
                    Your email stays private and is never shared in chats. Only your selected @username and the custom link names you choose are shown.
                  </p>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowPrivacyInfo(false)}
              className="w-full min-h-[42px] rounded-2xl solar-gradient text-white text-xs font-bold cursor-pointer"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
