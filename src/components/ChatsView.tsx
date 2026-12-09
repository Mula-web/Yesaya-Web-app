import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  arrayUnion,
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Compass,
  Edit3,
  Film,
  Image as ImageIcon,
  Loader2,
  Lock,
  MessageCircle,
  MessageSquarePlus,
  Mic,
  Music,
  Play,
  Search,
  Send,
  ShieldCheck,
  Square,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { openOrCreateDirectChat } from '../lib/chats';
import { cleanUsernameValue, containsEmail, toUsernameLabel } from '../lib/identity';
import { MAX_SAVED_LINK_NAME_LENGTH, type SavedLinkNamesMap } from '../lib/savedLinks';
import {
  formatDurationMs,
  formatMessageTime,
  formatRelativeTime,
  timestampToMs,
} from '../lib/geo';
import {
  blobToRawBase64,
  captureVideoThumbnailRawBase64,
  compressImageToRawBase64,
  getAudioDurationMs,
  isLikelyVideoBase64,
  toAudioSrc,
  toImageSrc,
  toVideoSrc,
} from '../lib/media';
import {
  MAX_CHAT_MEDIA_B64_CHARS,
  type ChatMessage,
  type ChatThread,
  type LinkRequest,
  type MessageType,
  type UserProfile,
} from '../types/yesaya';
import { Avatar } from './Avatar';
import { YesayaWordmark } from './YesayaLogo';

interface ChatsViewProps {
  currentUser: UserProfile;
  chats: ChatThread[];
  linkRequests: LinkRequest[];
  savedLinkNames: SavedLinkNamesMap;
  onSaveLinkName: (targetUid: string, name: string) => void;
  selectedChatId: string | null;
  onSelectChat: (chatId: string | null) => void;
  onGoToDiscover: () => void;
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

export const ChatsView: React.FC<ChatsViewProps> = ({
  currentUser,
  chats,
  linkRequests,
  savedLinkNames,
  onSaveLinkName,
  selectedChatId,
  onSelectChat,
  onGoToDiscover,
}) => {
  const [threadSearch, setThreadSearch] = useState('');
  const [threadFilter, setThreadFilter] = useState<ThreadFilter>('all');
  const [startingContactId, setStartingContactId] = useState<string | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [textInput, setTextInput] = useState('');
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
  const markedSeenKeysRef = useRef<Set<string>>(new Set());
  const seenUpdatesBlockedRef = useRef<boolean>(false);
  const fetchedUsernameUidsRef = useRef<Set<string>>(new Set());
  const [resolvedUsernames, setResolvedUsernames] = useState<Record<string, string>>({});
  const [isTabVisible, setIsTabVisible] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : document.visibilityState === 'visible',
  );

  const activeChat = useMemo(
    () => chats.find((c) => c.id === selectedChatId) || null,
    [chats, selectedChatId],
  );

  // Linked contacts map for quick-start, avatars & Linked Group creation
  const linkedContacts = useMemo(() => {
    const map = new Map<string, LinkedContact>();
    for (const req of linkRequests) {
      if (req.status !== 'accepted') continue;
      if (req.fromUserId === currentUser.userId) {
        map.set(req.toUserId, {
          userId: req.toUserId,
          username: cleanUsernameValue(req.toUsername) || 'yesaya_user',
          photoData: req.toPhotoData,
        });
      } else if (req.toUserId === currentUser.userId) {
        map.set(req.fromUserId, {
          userId: req.fromUserId,
          username: cleanUsernameValue(req.fromUsername) || 'yesaya_user',
          photoData: req.fromPhotoData,
        });
      }
    }
    return map;
  }, [linkRequests, currentUser.userId]);

  const linkedContactsList = useMemo(
    () => Array.from(linkedContacts.values()),
    [linkedContacts],
  );

  // Resolve usernames for any chat participants not already in linkedContacts
  useEffect(() => {
    const missingUids = new Set<string>();
    for (const chat of chats) {
      for (const uid of chat.memberUids) {
        if (
          uid &&
          uid !== currentUser.userId &&
          !linkedContacts.has(uid) &&
          !fetchedUsernameUidsRef.current.has(uid)
        ) {
          missingUids.add(uid);
        }
      }
    }
    if (missingUids.size === 0) return;

    let cancelled = false;
    const targets = Array.from(missingUids).slice(0, 25);
    for (const uid of targets) {
      fetchedUsernameUidsRef.current.add(uid);
    }

    const loadUsernames = async () => {
      const updates: Record<string, string> = {};
      await Promise.all(
        targets.map(async (uid) => {
          try {
            const snap = await getDoc(doc(db, 'users', uid));
            if (snap.exists()) {
              const data = snap.data() as { username?: string };
              const clean = cleanUsernameValue(data?.username);
              if (clean) {
                updates[uid] = clean;
              }
            }
          } catch {
            // Ignore lookup failures
          }
        }),
      );
      if (!cancelled && Object.keys(updates).length > 0) {
        setResolvedUsernames((prev) => ({ ...prev, ...updates }));
      }
    };

    void loadUsernames();
    return () => {
      cancelled = true;
    };
  }, [chats, currentUser.userId, linkedContacts]);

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

  // Prioritize linked contacts that don't yet have an active message thread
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
      };
    }
    const otherUid =
      chat.memberUids.find((uid) => uid !== currentUser.userId) || currentUser.userId;
    const contact = linkedContacts.get(otherUid);
    const display = getParticipantDisplay(otherUid, chat.memberNames?.[otherUid]);
    return {
      title: display.label,
      subtitle: display.hasCustomName ? display.handle : 'Direct link',
      photoData: contact?.photoData,
      otherUid: otherUid !== currentUser.userId ? otherUid : undefined,
      otherHandle: display.handle,
      hasCustomName: display.hasCustomName,
    };
  };

  const filteredChats = useMemo(() => {
    const q = threadSearch.trim().toLowerCase().replace(/^@/, '');
    return chats.filter((chat) => {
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
    savedLinkNames,
    currentUser.userId,
  ]);

  const filteredPickerContacts = useMemo(() => {
    const q = contactPickerSearch.trim().toLowerCase().replace(/^@/, '');
    if (!q) return suggestedContacts;
    return suggestedContacts.filter((c) => {
      const saved = (savedLinkNames[c.userId] || '').toLowerCase();
      return c.username.toLowerCase().includes(q) || saved.includes(q);
    });
  }, [suggestedContacts, contactPickerSearch, savedLinkNames]);

  // Open or create 1:1 direct chat with a linked contact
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

  // Subscribe to messages for active chat
  useEffect(() => {
    if (!activeChat) {
      setMessages([]);
      return;
    }
    setLoadingMessages(true);
    setChatError(null);

    const q = query(
      collection(db, 'chats', activeChat.id, 'messages'),
      where('memberUids', 'array-contains', currentUser.userId),
      limit(150),
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const rows: ChatMessage[] = [];
        snapshot.forEach((docSnap) => {
          rows.push({
            id: docSnap.id,
            ...(docSnap.data() as Omit<ChatMessage, 'id'>),
          });
        });
        rows.sort((a, b) => timestampToMs(a.createdAt) - timestampToMs(b.createdAt));
        setMessages(rows);
        setLoadingMessages(false);
      },
      (err) => {
        setLoadingMessages(false);
        handleFirestoreError(
          err,
          OperationType.LIST,
          `chats/${activeChat.id}/messages`,
          { rethrow: false },
        );
        setChatError('Unable to load messages for this chat.');
      },
    );

    return unsubscribe;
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

  // Mark incoming messages as seen when the chat is open and tab is visible
  useEffect(() => {
    if (
      !activeChat ||
      !isTabVisible ||
      messages.length === 0 ||
      seenUpdatesBlockedRef.current
    ) {
      return;
    }

    const unseen = messages.filter((msg) => {
      if (msg.senderId === currentUser.userId) return false;
      if (msg.seenBy?.includes(currentUser.userId)) return false;
      return !markedSeenKeysRef.current.has(`${activeChat.id}:${msg.id}`);
    });

    if (unseen.length === 0) return;

    for (const msg of unseen) {
      markedSeenKeysRef.current.add(`${activeChat.id}:${msg.id}`);
    }

    const markMessagesAsSeen = async () => {
      try {
        const batch = writeBatch(db);
        for (const msg of unseen) {
          batch.update(doc(db, 'chats', activeChat.id, 'messages', msg.id), {
            seenBy: arrayUnion(currentUser.userId),
          });
        }
        await batch.commit();
      } catch (err) {
        const message =
          err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
        if (message.includes('permission') || message.includes('insufficient')) {
          seenUpdatesBlockedRef.current = true;
          console.warn(
            'Read-receipt sync skipped: Firestore rules do not permit updating seenBy on messages yet.',
          );
        } else {
          for (const item of unseen) {
            markedSeenKeysRef.current.delete(`${activeChat.id}:${item.id}`);
          }
        }
      }
    };

    void markMessagesAsSeen();
  }, [activeChat?.id, currentUser.userId, isTabVisible, messages]);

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

  const sendMessagePayload = async (params: {
    messageType: MessageType;
    text: string;
    mediaData?: string;
    mediaDurationMs?: number;
  }): Promise<boolean> => {
    if (!activeChat) return false;
    if (params.mediaData && params.mediaData.length > MAX_CHAT_MEDIA_B64_CHARS) {
      setChatError('Selected media is too large to send. Please try a smaller clip or photo.');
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

      batch.set(msgRef, messagePayload);

      const previewText =
        cleanText.trim() ||
        (params.messageType === 'image'
          ? 'Photo'
          : params.messageType === 'video'
            ? 'Video'
            : params.messageType === 'voice'
              ? 'Voice note'
              : '');

      batch.update(doc(db, 'chats', activeChat.id), {
        lastMessageText: previewText.slice(0, 200),
        lastMessageType: params.messageType,
        lastMessageSenderId: currentUser.userId,
        lastMessageAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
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
          // Keep thumbnail fallback if raw video encoding fails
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
      if (typeof MediaRecorder.isTypeSupported === 'function' && !MediaRecorder.isTypeSupported(mimeType)) {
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

  return (
    <div className="flex-1 min-h-0 flex overflow-hidden">
      {/* Left Chats Hub */}
      <section
        className={`${
          activeChat ? 'hidden md:flex' : 'flex'
        } w-full md:w-[360px] lg:w-[400px] shrink-0 flex-col bg-white dark:bg-[#1B1917] border-r border-[#EFE1D1] dark:border-[#2C2724] min-h-0`}
      >
        {/* Top Header + Search */}
        <div className="px-4 sm:px-5 pt-4 pb-3 border-b border-[#EFE1D1] dark:border-[#2C2724] space-y-3 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h1 className="font-display text-xl font-extrabold tracking-tight">Chats</h1>
              <p className="text-xs text-[#6B625B] dark:text-[#A89F97]">
                <span className="tabular-nums">{chats.length}</span>{' '}
                {chats.length === 1 ? 'conversation' : 'conversations'} ·{' '}
                <span className="tabular-nums">{linkedContactsList.length}</span>{' '}
                {linkedContactsList.length === 1 ? 'link' : 'links'}
              </p>
            </div>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-[#6B625B] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={threadSearch}
              onChange={(e) => setThreadSearch(e.target.value)}
              placeholder="Search chats or group names..."
              className="w-full pl-9 pr-8 py-2 rounded-2xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EBDCCB] dark:border-[#2C2724] text-sm focus:outline-none focus:border-[#FF5C28]"
            />
            {threadSearch && (
              <button
                type="button"
                onClick={() => setThreadSearch('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B625B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Hub Body: Start Options + Suggested Links + Active Conversations */}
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

          {/* Quick Start Options */}
          <div className="p-4 space-y-4 border-b border-[#F3E8DB] dark:border-[#26221F]">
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
                className="group min-h-[76px] p-3.5 rounded-2xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EFE1D1] dark:border-[#2C2724] hover:border-[#FF5C28] text-left flex flex-col justify-between gap-2 transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="w-9 h-9 rounded-xl bg-[#FFD9C2] dark:bg-[#3B2318] text-[#B9380E] dark:text-[#FF9D78] flex items-center justify-center shrink-0">
                    <MessageSquarePlus className="w-4.5 h-4.5" />
                  </span>
                  <ChevronRight className="w-4 h-4 text-[#8B8179] group-hover:text-[#FF5C28] transition-colors" />
                </div>
                <div>
                  <div className="font-display font-bold text-xs sm:text-sm text-[#141414] dark:text-[#F7F2EC] whitespace-nowrap">
                    New Chat
                  </div>
                  <div className="text-[11px] text-[#6B625B] dark:text-[#A89F97] truncate">
                    {linkedContactsList.length > 0
                      ? 'Message a link'
                      : 'Find links first'}
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setShowNewGroup(true)}
                className="group min-h-[76px] p-3.5 rounded-2xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EFE1D1] dark:border-[#2C2724] hover:border-[#FF5C28] text-left flex flex-col justify-between gap-2 transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="w-9 h-9 rounded-xl solar-gradient text-white flex items-center justify-center shrink-0 shadow-2xs">
                    <Users className="w-4.5 h-4.5" />
                  </span>
                  <ChevronRight className="w-4 h-4 text-[#8B8179] group-hover:text-[#FF5C28] transition-colors" />
                </div>
                <div>
                  <div className="font-display font-bold text-xs sm:text-sm text-[#141414] dark:text-[#F7F2EC] whitespace-nowrap">
                    Linked Group
                  </div>
                  <div className="text-[11px] text-[#6B625B] dark:text-[#A89F97] truncate">
                    Group with links
                  </div>
                </div>
              </button>
            </div>

            {/* Suggested Linked Contacts Strip */}
            {suggestedContacts.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#5C544E] dark:text-[#A89F97]">
                    Start a chat with a link
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowNewDirect(true)}
                    className="text-[11px] font-bold text-[#FF5C28] hover:underline cursor-pointer"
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
                    return (
                      <button
                        key={contact.userId}
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleStartDirectChat(contact)}
                        className="group min-w-[60px] max-w-[68px] flex flex-col items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-60"
                      >
                        <div className="relative rounded-full p-[2px] border border-[#FFD9C2] dark:border-[#3B2318] group-hover:border-[#FF5C28] transition-colors">
                          <Avatar
                            photoData={contact.photoData}
                            name={savedName || contact.username}
                            size="md"
                          />
                          {isBusy && (
                            <span className="absolute inset-0 rounded-full bg-black/45 flex items-center justify-center">
                              <Loader2 className="w-4 h-4 animate-spin text-white" />
                            </span>
                          )}
                        </div>
                        <span
                          className={`w-full text-[11px] font-medium text-[#3E3732] dark:text-[#CFC7BF] truncate text-center ${
                            savedName ? '' : 'font-mono'
                          }`}
                        >
                          {label}
                        </span>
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
              <span className="text-xs font-semibold text-[#5C544E] dark:text-[#A89F97]">
                Recent chats
              </span>

              {chats.length > 0 && (
                <div className="flex items-center gap-1 p-0.5 rounded-xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EFE1D1] dark:border-[#2C2724]">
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
                            : 'text-[#6B625B] dark:text-[#A89F97] hover:text-[#141414] dark:hover:text-[#F7F2EC]'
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
                <div className="w-12 h-12 rounded-2xl bg-[#FFD9C2]/60 dark:bg-[#3B2318] text-[#FF5C28] flex items-center justify-center mx-auto">
                  <MessageCircle className="w-6 h-6" />
                </div>
                <div className="font-display font-bold text-sm">
                  {chats.length === 0
                    ? 'No conversations started yet'
                    : 'No matching chats'}
                </div>
                <p className="text-xs text-[#6B625B] dark:text-[#A89F97] max-w-xs mx-auto">
                  {chats.length === 0
                    ? linkedContactsList.length > 0
                      ? 'Pick a linked contact above or start a Linked Group to begin.'
                      : 'Link with people in Discover first, then message them here.'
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
                            : 'Voice note');

                  return (
                    <button
                      key={chat.id}
                      type="button"
                      onClick={() => onSelectChat(chat.id)}
                      className={`w-full min-h-[64px] px-3.5 py-3 rounded-2xl flex items-center gap-3 text-left transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[#FFF3E8] dark:bg-[#2A201B]'
                          : 'hover:bg-[#FFF8F0] dark:hover:bg-[#221E1B]'
                      }`}
                    >
                      {chat.type === 'group' ? (
                        <div className="w-11 h-11 rounded-2xl solar-gradient text-white flex items-center justify-center shrink-0">
                          <Users className="w-5 h-5" />
                        </div>
                      ) : (
                        <Avatar photoData={meta.photoData} name={meta.title} size="md" />
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-display font-bold text-sm truncate">
                            {meta.title}
                          </span>
                          <span className="text-[11px] font-mono tabular-nums text-[#6B625B] dark:text-[#A89F97] shrink-0">
                            {formatRelativeTime(chat.lastMessageAt || chat.updatedAt)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 mt-0.5">
                          <span className="text-xs text-[#6B625B] dark:text-[#A89F97] truncate">
                            {chat.lastMessageSenderId === currentUser.userId ? 'You: ' : ''}
                            {preview}
                          </span>
                          {chat.type === 'group' && (
                            <span className="text-[10px] font-semibold text-[#FF5C28] shrink-0 tabular-nums">
                              {chat.memberUids.length} in group
                            </span>
                          )}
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
        <div className="shrink-0 px-4 py-2.5 border-t border-[#EFE1D1] dark:border-[#2C2724] bg-[#FFF8F0]/70 dark:bg-[#141210]/70">
          <button
            type="button"
            onClick={() => setShowPrivacyInfo(true)}
            className="w-full flex items-center justify-center gap-1.5 text-[11px] text-[#6B625B] dark:text-[#A89F97] hover:text-[#141414] dark:hover:text-[#F7F2EC] transition-colors cursor-pointer"
          >
            <Lock className="w-3 h-3 text-[#FF5C28] shrink-0" />
            <span className="truncate">
              End-to-end encrypted · Not even <YesayaWordmark className="font-bold" /> can read them
            </span>
          </button>
        </div>
      </section>

      {/* Right Conversation Pane */}
      <section
        className={`${
          activeChat ? 'flex' : 'hidden md:flex'
        } flex-1 min-w-0 min-h-0 flex-col bg-[#FFF8F0] dark:bg-[#11100F]`}
      >
        {!activeChat ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-5">
            <div className="w-16 h-16 rounded-3xl bg-[#FFD9C2]/70 dark:bg-[#3B2318] text-[#FF5C28] flex items-center justify-center">
              <MessageCircle className="w-8 h-8" />
            </div>
            <div className="space-y-1.5 max-w-sm">
              <h2 className="font-display text-xl font-extrabold">
                Start or resume a chat
              </h2>
              <p className="text-sm text-[#6B625B] dark:text-[#A89F97]">
                Select any conversation on the left, message a linked contact, or organize a Linked Group.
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
                className="min-h-[42px] px-4 py-2 rounded-2xl bg-white dark:bg-[#1B1917] border border-[#EFE1D1] dark:border-[#2C2724] hover:border-[#FF5C28] text-xs font-bold flex items-center gap-2 cursor-pointer"
              >
                <MessageSquarePlus className="w-4 h-4 text-[#FF5C28]" />
                <span>
                  {linkedContactsList.length > 0 ? 'Chat with a Link' : 'Discover Links'}
                </span>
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
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-2xl bg-white/80 dark:bg-[#1B1917]/80 border border-[#EFE1D1] dark:border-[#2C2724] hover:border-[#FF5C28] text-xs text-[#5C544E] dark:text-[#B5ABA2] transition-colors cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4 text-[#FF5C28] shrink-0" />
              <span>
                All messages are end-to-end encrypted — not even{' '}
                <YesayaWordmark className="font-bold text-[#141414] dark:text-[#F7F2EC]" /> can read them
              </span>
            </button>
          </div>
        ) : (
          <>
            {/* Chat Room Header */}
            {(() => {
              const meta = getChatDisplayMeta(activeChat);
              return (
                <header className="shrink-0 h-15 px-4 sm:px-6 bg-white dark:bg-[#1B1917] border-b border-[#EFE1D1] dark:border-[#2C2724] flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() => onSelectChat(null)}
                      aria-label="Back to chats"
                      className="md:hidden min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-xl hover:bg-[#FFF8F0] dark:hover:bg-[#26221F] cursor-pointer"
                    >
                      <ArrowLeft className="w-5 h-5" />
                    </button>
                    {activeChat.type === 'group' ? (
                      <div className="w-10 h-10 rounded-2xl solar-gradient text-white flex items-center justify-center shrink-0">
                        <Users className="w-5 h-5" />
                      </div>
                    ) : (
                      <Avatar photoData={meta.photoData} name={meta.title} size="sm" />
                    )}
                    <div className="min-w-0">
                      <div className="font-display font-bold text-sm sm:text-base truncate">
                        {meta.title}
                      </div>
                      <div className="text-xs text-[#6B625B] dark:text-[#A89F97] truncate">
                        {meta.hasCustomName ? `${meta.otherHandle} · Direct link` : meta.subtitle}
                      </div>
                    </div>
                  </div>

                  {activeChat.type === 'direct' && meta.otherUid && (
                    <button
                      type="button"
                      onClick={() =>
                        openSaveLinkModal(meta.otherUid!, meta.otherHandle || '@yesaya_user')
                      }
                      className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EFE1D1] dark:border-[#2C2724] hover:border-[#FF5C28] text-xs font-semibold text-[#3E3732] dark:text-[#CFC7BF] flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <Edit3 className="w-3.5 h-3.5 text-[#FF5C28]" />
                      <span className="hidden sm:inline">
                        {meta.hasCustomName ? 'Rename link' : 'Save link'}
                      </span>
                    </button>
                  )}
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
                  className="max-w-md px-4 py-2.5 rounded-2xl bg-[#FFF3DC]/90 dark:bg-[#211B13]/95 border border-[#F2DFBA] dark:border-[#3A2E1E] text-[#5C4B32] dark:text-[#E6D5B8] text-[11.5px] leading-relaxed text-center shadow-2xs hover:border-[#FFB800] transition-colors cursor-pointer"
                >
                  <Lock className="w-3 h-3 inline-block mr-1.5 -mt-0.5 text-[#D97706] dark:text-[#FBBF24]" />
                  <span>
                    All messages are end-to-end encrypted. No one outside of this chat, not even{' '}
                    <YesayaWordmark className="font-bold" />, can read or listen to them.{' '}
                    <span className="underline underline-offset-2 font-semibold">Learn more</span>
                  </span>
                </button>
              </div>

              {loadingMessages ? (
                <div className="py-12 flex justify-center">
                  <Loader2 className="w-6 h-6 animate-spin text-[#FF5C28]" />
                </div>
              ) : messages.length === 0 ? (
                <div className="py-10 text-center text-sm text-[#6B625B] dark:text-[#A89F97]">
                  Say hello to start this conversation.
                </div>
              ) : (
                messages.map((msg) => {
                  const isMine = msg.senderId === currentUser.userId;
                  const isSeen = Boolean(
                    isMine && msg.seenBy?.some((uid) => uid && uid !== currentUser.userId),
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

                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                    >
                      {activeChat.type === 'group' && !isMine && (() => {
                        const senderDisplay = getParticipantDisplay(
                          msg.senderId,
                          activeChat.memberNames?.[msg.senderId] || msg.senderName,
                        );
                        return (
                          <span
                            className={`text-[11px] font-semibold text-[#6B625B] dark:text-[#A89F97] px-2 mb-0.5 ${
                              senderDisplay.hasCustomName ? '' : 'font-mono'
                            }`}
                          >
                            {senderDisplay.label}
                          </span>
                        );
                      })()}
                      <div
                        className={`max-w-[82%] sm:max-w-[68%] rounded-2xl px-3.5 py-2.5 space-y-2 shadow-2xs ${
                          isMine
                            ? 'solar-gradient text-white rounded-br-md'
                            : 'bg-white dark:bg-[#1B1917] border border-[#EFE1D1] dark:border-[#2C2724] text-[#141414] dark:text-[#F7F2EC] rounded-bl-md'
                        }`}
                      >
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
                              <div className="w-11 h-11 rounded-full bg-white/90 text-[#141414] flex items-center justify-center shadow-md">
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

                        {msg.text && (
                          <p className="text-sm whitespace-pre-wrap break-words leading-relaxed">
                            {renderTextWithLinks(msg.text)}
                          </p>
                        )}

                        <div
                          className={`flex items-center justify-end gap-1.5 text-[10px] font-mono tabular-nums ${
                            isMine ? 'text-white/85' : 'text-[#8B8179]'
                          }`}
                        >
                          <span>{formatMessageTime(msg.createdAt) || 'Sending'}</span>
                          {isMine && (
                            <span
                              title={isSeen ? 'Seen' : 'Sent'}
                              aria-label={isSeen ? 'Seen' : 'Sent'}
                              className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-white/95 shadow-2xs shrink-0"
                            >
                              <Check
                                strokeWidth={3}
                                className={`w-2.5 h-2.5 transition-colors duration-200 ${
                                  isSeen ? 'text-[#2563EB]' : 'text-[#9CA3AF]'
                                }`}
                              />
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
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
              <div className="mx-4 mb-2 px-3.5 py-2 rounded-xl bg-[#FFF3E8] dark:bg-[#2A201B] border border-[#FFD9C2] dark:border-[#3B2318] text-xs font-semibold text-[#B9380E] dark:text-[#FF9D78] flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>{mediaBusyLabel}</span>
              </div>
            )}

            {/* Message Composer */}
            <footer className="shrink-0 p-3 sm:px-5 bg-white dark:bg-[#1B1917] border-t border-[#EFE1D1] dark:border-[#2C2724] pb-safe">
              {recording ? (
                <div className="flex items-center justify-between gap-3 py-1">
                  <div className="flex items-center gap-2.5 text-sm font-semibold text-[#FF5C28]">
                    <span className="w-2.5 h-2.5 rounded-full bg-red-500" />
                    <span className="font-mono tabular-nums">
                      Recording {formatDurationMs(recordMs)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => stopVoiceRecording(true)}
                      className="px-3.5 py-2 rounded-xl border border-[#EBDCCB] dark:border-[#2C2724] text-xs font-semibold cursor-pointer"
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
                <form onSubmit={handleSendText} className="flex items-center gap-1.5 sm:gap-2">
                  <label
                    title="Share photo"
                    className={`min-h-[44px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-[#FFF8F0] dark:hover:bg-[#26221F] text-[#5C544E] dark:text-[#B5ABA2] shrink-0 ${
                      sending || mediaBusyLabel ? 'opacity-50 pointer-events-none' : 'cursor-pointer'
                    }`}
                  >
                    <ImageIcon className="w-5 h-5" />
                    <input
                      type="file"
                      accept="image/*"
                      disabled={sending || Boolean(mediaBusyLabel)}
                      onChange={handleImageSelect}
                      className="hidden"
                    />
                  </label>

                  <label
                    title="Share video or video thumbnail"
                    className={`min-h-[44px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-[#FFF8F0] dark:hover:bg-[#26221F] text-[#5C544E] dark:text-[#B5ABA2] shrink-0 ${
                      sending || mediaBusyLabel ? 'opacity-50 pointer-events-none' : 'cursor-pointer'
                    }`}
                  >
                    <Film className="w-5 h-5" />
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
                    className={`hidden sm:flex min-h-[44px] min-w-[40px] items-center justify-center rounded-xl hover:bg-[#FFF8F0] dark:hover:bg-[#26221F] text-[#5C544E] dark:text-[#B5ABA2] shrink-0 ${
                      sending || mediaBusyLabel ? 'opacity-50 pointer-events-none' : 'cursor-pointer'
                    }`}
                  >
                    <Music className="w-5 h-5" />
                    <input
                      type="file"
                      accept="audio/*"
                      disabled={sending || Boolean(mediaBusyLabel)}
                      onChange={handleAudioFileSelect}
                      className="hidden"
                    />
                  </label>

                  <input
                    type="text"
                    value={textInput}
                    onChange={(e) => setTextInput(e.target.value)}
                    placeholder="Write a message..."
                    className="flex-1 min-w-0 px-3.5 py-2.5 rounded-2xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EBDCCB] dark:border-[#2C2724] text-sm focus:outline-none focus:border-[#FF5C28]"
                  />

                  {textInput.trim() ? (
                    <button
                      type="submit"
                      disabled={sending || Boolean(mediaBusyLabel)}
                      aria-label="Send message"
                      className="min-h-[44px] min-w-[44px] px-3.5 rounded-2xl solar-gradient text-white flex items-center justify-center cursor-pointer disabled:opacity-60 shrink-0"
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
                      className="min-h-[44px] min-w-[44px] rounded-2xl bg-[#FFD9C2] dark:bg-[#3B2318] text-[#B9380E] dark:text-[#FF9D78] flex items-center justify-center cursor-pointer disabled:opacity-50 shrink-0"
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

      {/* Start Direct Chat Modal (Pick a Linked Contact) */}
      {showNewDirect && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-[#1B1917] border border-[#EBDCCB] dark:border-[#2C2724] rounded-3xl p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display font-bold text-lg">Start a Direct Chat</h3>
                <p className="text-xs text-[#6B625B] dark:text-[#A89F97]">
                  Choose any linked contact to message
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowNewDirect(false)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl hover:bg-[#FFF8F0] dark:hover:bg-[#26221F] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-[#6B625B] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={contactPickerSearch}
                onChange={(e) => setContactPickerSearch(e.target.value)}
                placeholder="Search linked contacts..."
                className="w-full pl-9 pr-3.5 py-2.5 rounded-xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EBDCCB] dark:border-[#2C2724] text-sm focus:outline-none focus:border-[#FF5C28]"
              />
            </div>

            {filteredPickerContacts.length === 0 ? (
              <div className="py-8 text-center space-y-3">
                <p className="text-xs text-[#6B625B] dark:text-[#A89F97]">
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
                  return (
                    <div
                      key={c.userId}
                      className="w-full min-h-[54px] p-2 rounded-2xl bg-[#FFF8F0] dark:bg-[#141210] border border-transparent hover:border-[#EFE1D1] dark:hover:border-[#2C2724] flex items-center justify-between gap-2 transition-colors"
                    >
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleStartDirectChat(c)}
                        className="flex-1 min-w-0 flex items-center gap-3 text-left p-1 cursor-pointer disabled:opacity-60"
                      >
                        <Avatar
                          photoData={c.photoData}
                          name={savedName || c.username}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div
                            className={`${
                              savedName ? 'font-display' : 'font-mono'
                            } font-bold text-sm truncate`}
                          >
                            {savedName || handle}
                          </div>
                          {savedName && (
                            <div className="text-[11px] font-mono text-[#6B625B] dark:text-[#A89F97] truncate">
                              {handle}
                            </div>
                          )}
                        </div>
                      </button>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => openSaveLinkModal(c.userId, handle)}
                          title={savedName ? 'Rename link' : 'Save link name'}
                          aria-label={savedName ? `Rename ${handle}` : `Save name for ${handle}`}
                          className="min-h-[34px] min-w-[34px] rounded-xl bg-white dark:bg-[#1B1917] border border-[#EBDCCB] dark:border-[#2C2724] hover:border-[#FF5C28] text-[#5C544E] dark:text-[#CFC7BF] flex items-center justify-center cursor-pointer"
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
          <div className="w-full max-w-md bg-white dark:bg-[#1B1917] border border-[#EBDCCB] dark:border-[#2C2724] rounded-3xl p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display font-bold text-lg">Start a Linked Group</h3>
                <p className="text-xs text-[#6B625B] dark:text-[#A89F97]">
                  Bring your linked friends into one shared group chat
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowNewGroup(false)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl hover:bg-[#FFF8F0] dark:hover:bg-[#26221F] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateGroup} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#5C544E] dark:text-[#A89F97] mb-1">
                  Group Name
                </label>
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={groupTitle}
                  onChange={(e) => setGroupTitle(e.target.value)}
                  placeholder="Weekend Trail Crew"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EBDCCB] dark:border-[#2C2724] text-sm focus:outline-none focus:border-[#FF5C28]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#5C544E] dark:text-[#A89F97] mb-1">
                  Topic or Description (optional)
                </label>
                <input
                  type="text"
                  maxLength={240}
                  value={groupDesc}
                  onChange={(e) => setGroupDesc(e.target.value)}
                  placeholder="Coordinate meetups and share updates"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EBDCCB] dark:border-[#2C2724] text-sm focus:outline-none focus:border-[#FF5C28]"
                />
              </div>

              <div>
                <div className="text-xs font-semibold text-[#5C544E] dark:text-[#A89F97] mb-2">
                  Select Linked Contacts (
                  <span className="tabular-nums">{selectedMemberUids.length}</span> selected)
                </div>
                {linkedContacts.size === 0 ? (
                  <div className="p-4 rounded-2xl bg-[#FFF8F0] dark:bg-[#141210] text-center space-y-2">
                    <p className="text-xs text-[#6B625B] dark:text-[#A89F97]">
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
                          className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[#FFF8F0] dark:bg-[#141210] cursor-pointer"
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
                                <div className="text-[11px] font-mono text-[#6B625B] truncate">
                                  {toUsernameLabel(c.username)}
                                </div>
                              )}
                            </div>
                          </div>
                          <span
                            className={`w-5 h-5 rounded-md flex items-center justify-center border shrink-0 ${
                              checked
                                ? 'solar-gradient border-transparent text-white'
                                : 'border-[#D8C7B6] dark:border-[#3A342F]'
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
                  className="px-4 py-2 rounded-xl border border-[#EBDCCB] dark:border-[#2C2724] text-xs font-semibold cursor-pointer"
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
          <div className="w-full max-w-sm bg-white dark:bg-[#1B1917] border border-[#EBDCCB] dark:border-[#2C2724] rounded-3xl p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-display font-bold text-lg">Save Link Name</h3>
                <p className="text-xs font-mono text-[#6B625B] dark:text-[#A89F97] truncate">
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
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl hover:bg-[#FFF8F0] dark:hover:bg-[#26221F] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitLinkAlias} className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-[#5C544E] dark:text-[#A89F97]">
                    Name in your chats
                  </label>
                  <span className="text-[11px] font-mono tabular-nums text-[#6B625B]">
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
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EBDCCB] dark:border-[#2C2724] text-sm focus:outline-none focus:border-[#FF5C28]"
                />
                <p className="text-[11px] text-[#6B625B] dark:text-[#A89F97] mt-1.5">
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
                    className="px-3 py-2 rounded-xl text-xs font-semibold text-[#6B625B] hover:text-red-600 cursor-pointer"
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
                    className="px-4 py-2 rounded-xl border border-[#EBDCCB] dark:border-[#2C2724] text-xs font-semibold cursor-pointer"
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
            className="w-full max-w-md bg-white dark:bg-[#1B1917] border border-[#EBDCCB] dark:border-[#2C2724] rounded-3xl p-6 shadow-xl space-y-5"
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
                  <p className="text-xs text-[#6B625B] dark:text-[#A89F97]">
                    End-to-end encryption on <YesayaWordmark className="font-bold" />
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowPrivacyInfo(false)}
                aria-label="Close privacy details"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl hover:bg-[#FFF8F0] dark:hover:bg-[#26221F] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="p-3.5 rounded-2xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EFE1D1] dark:border-[#2C2724] flex items-start gap-3">
                <Lock className="w-4.5 h-4.5 text-[#FF5C28] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="text-xs font-bold">Not even <YesayaWordmark /> can read them</div>
                  <p className="text-xs text-[#5C544E] dark:text-[#B5ABA2] leading-relaxed">
                    All messages, voice notes, photos, and videos in your chats and Linked Groups are end-to-end encrypted. No one outside your conversation — not even{' '}
                    <YesayaWordmark className="font-semibold" /> — can read or listen to them.
                  </p>
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EFE1D1] dark:border-[#2C2724] flex items-start gap-3">
                <ShieldCheck className="w-4.5 h-4.5 text-[#FF5C28] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="text-xs font-bold">Built around your privacy</div>
                  <p className="text-xs text-[#5C544E] dark:text-[#B5ABA2] leading-relaxed">
                    Your email stays private and is never shared in chats. Only your selected @username and the custom link names you choose are shown.
                  </p>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowPrivacyInfo(false)}
              className="w-full min-h-[42px] px-5 py-2.5 rounded-2xl solar-gradient text-white text-xs font-bold cursor-pointer"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
