import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  where,
  writeBatch,
  setDoc,
} from 'firebase/firestore';
import {
  ArrowLeft,
  Film,
  Image as ImageIcon,
  Loader2,
  MessageCircle,
  Mic,
  Music,
  Play,
  Plus,
  Send,
  Square,
  Users,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { formatDurationMs, formatMessageTime, formatRelativeTime, timestampToMs } from '../lib/geo';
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

interface ChatsViewProps {
  currentUser: UserProfile;
  chats: ChatThread[];
  linkRequests: LinkRequest[];
  selectedChatId: string | null;
  onSelectChat: (chatId: string | null) => void;
  onGoToDiscover: () => void;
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
  selectedChatId,
  onSelectChat,
  onGoToDiscover,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [textInput, setTextInput] = useState('');
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);

  // Voice recording state
  const [recording, setRecording] = useState(false);
  const [recordMs, setRecordMs] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordStartRef = useRef<number>(0);
  const recordTimerRef = useRef<number | null>(null);
  const cancelRecordingRef = useRef<boolean>(false);

  // Group chat creation modal
  const [showNewGroup, setShowNewGroup] = useState(false);
  const [groupTitle, setGroupTitle] = useState('');
  const [groupDesc, setGroupDesc] = useState('');
  const [selectedMemberUids, setSelectedMemberUids] = useState<string[]>([]);
  const [creatingGroup, setCreatingGroup] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const activeChat = useMemo(
    () => chats.find((c) => c.id === selectedChatId) || null,
    [chats, selectedChatId],
  );

  // Linked contacts map for avatars & group chat creation
  const linkedContacts = useMemo(() => {
    const map = new Map<
      string,
      { userId: string; displayName: string; username: string; photoData?: string }
    >();
    for (const req of linkRequests) {
      if (req.status !== 'accepted') continue;
      if (req.fromUserId === currentUser.userId) {
        map.set(req.toUserId, {
          userId: req.toUserId,
          displayName: req.toDisplayName,
          username: req.toUsername,
          photoData: req.toPhotoData,
        });
      } else if (req.toUserId === currentUser.userId) {
        map.set(req.fromUserId, {
          userId: req.fromUserId,
          displayName: req.fromDisplayName,
          username: req.fromUsername,
          photoData: req.fromPhotoData,
        });
      }
    }
    return map;
  }, [linkRequests, currentUser.userId]);

  const getChatDisplayMeta = (chat: ChatThread) => {
    if (chat.type === 'group') {
      return {
        title: chat.title || 'Group Chat',
        subtitle: `${chat.memberUids.length} members`,
        photoData: undefined,
      };
    }
    const otherUid = chat.memberUids.find((uid) => uid !== currentUser.userId) || currentUser.userId;
    const contact = linkedContacts.get(otherUid);
    const title =
      chat.memberNames?.[otherUid] || contact?.displayName || 'Direct Chat';
    return {
      title,
      subtitle: contact ? `@${contact.username}` : 'Direct link',
      photoData: contact?.photoData,
    };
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
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, activeChat?.id]);

  // Cleanup recorder on unmount
  useEffect(() => {
    return () => {
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        cancelRecordingRef.current = true;
        mediaRecorderRef.current.stop();
      }
    };
  }, []);

  const sendMessagePayload = async (params: {
    messageType: MessageType;
    text: string;
    mediaData?: string;
    mediaDurationMs?: number;
  }) => {
    if (!activeChat) return;
    setSending(true);
    setChatError(null);
    try {
      const msgRef = doc(collection(db, 'chats', activeChat.id, 'messages'));
      const batch = writeBatch(db);

      const messagePayload: Record<string, unknown> = {
        chatId: activeChat.id,
        senderId: currentUser.userId,
        senderName: currentUser.displayName,
        memberUids: activeChat.memberUids,
        messageType: params.messageType,
        text: params.text,
        createdAt: serverTimestamp(),
      };

      if (params.mediaData) {
        messagePayload.mediaData = params.mediaData;
      }
      if (typeof params.mediaDurationMs === 'number' && params.mediaDurationMs > 0) {
        messagePayload.mediaDurationMs = Math.round(params.mediaDurationMs);
      }

      batch.set(msgRef, messagePayload);

      const previewText =
        params.text.trim() ||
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
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.WRITE,
        `chats/${activeChat.id}/messages`,
        { rethrow: false },
      );
      setChatError('Message failed to send. Please try again.');
    } finally {
      setSending(false);
    }
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = textInput.trim();
    if (!trimmed || sending) return;
    setTextInput('');
    await sendMessagePayload({ messageType: 'text', text: trimmed });
  };

  const handleImageSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setChatError(null);
    try {
      const rawBase64 = await compressImageToRawBase64(file, MAX_CHAT_MEDIA_B64_CHARS, 1280);
      await sendMessagePayload({
        messageType: 'image',
        text: textInput.trim(),
        mediaData: rawBase64,
      });
      setTextInput('');
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Failed to send image.');
    }
  };

  const handleVideoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setChatError(null);
    try {
      const { thumbnailRawBase64, durationMs } = await captureVideoThumbnailRawBase64(
        file,
        MAX_CHAT_MEDIA_B64_CHARS,
      );
      // If small enough as raw video, send video bytes; otherwise send compressed video thumbnail
      let mediaToSend = thumbnailRawBase64;
      if (file.size <= 520_000) {
        const rawVideo = await blobToRawBase64(file);
        if (rawVideo.length <= MAX_CHAT_MEDIA_B64_CHARS) {
          mediaToSend = rawVideo;
        }
      }
      await sendMessagePayload({
        messageType: 'video',
        text: textInput.trim() || file.name.slice(0, 80),
        mediaData: mediaToSend,
        mediaDurationMs: durationMs,
      });
      setTextInput('');
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Failed to process video.');
    }
  };

  const handleAudioFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setChatError(null);
    try {
      const rawAudio = await blobToRawBase64(file);
      if (rawAudio.length > MAX_CHAT_MEDIA_B64_CHARS) {
        setChatError('Audio file exceeds ~540 KB limit for Firestore sync. Try a shorter clip.');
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
    }
  };

  const startVoiceRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setChatError('Voice recording is not supported in this browser.');
      return;
    }
    setChatError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredMime =
        ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg'].find((m) =>
          MediaRecorder.isTypeSupported(m),
        ) || '';

      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime, audioBitsPerSecond: 32000 })
        : new MediaRecorder(stream);

      audioChunksRef.current = [];
      cancelRecordingRef.current = false;
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        if (recordTimerRef.current) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        const duration = Date.now() - recordStartRef.current;
        setRecording(false);
        setRecordMs(0);

        if (cancelRecordingRef.current) {
          return;
        }

        const blob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        if (blob.size < 250) return;

        try {
          const rawAudio = await blobToRawBase64(blob);
          if (rawAudio.length > MAX_CHAT_MEDIA_B64_CHARS) {
            setChatError('Voice note was too long for Firestore sync. Please keep clips under ~45s.');
            return;
          }
          await sendMessagePayload({
            messageType: 'voice',
            text: '',
            mediaData: rawAudio,
            mediaDurationMs: duration,
          });
        } catch (err) {
          setChatError(err instanceof Error ? err.message : 'Could not encode voice note.');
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
      setChatError(
        err instanceof Error ? err.message : 'Microphone permission is required for voice notes.',
      );
    }
  };

  const stopVoiceRecording = (cancel = false) => {
    cancelRecordingRef.current = cancel;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = groupTitle.trim().slice(0, 100);
    if (!title || selectedMemberUids.length === 0) {
      setChatError('Enter a group name and select at least one linked member.');
      return;
    }

    setCreatingGroup(true);
    setChatError(null);
    try {
      const memberUids = Array.from(new Set([currentUser.userId, ...selectedMemberUids]));
      const memberNames: Record<string, string> = {
        [currentUser.userId]: currentUser.displayName,
      };
      for (const uid of selectedMemberUids) {
        const contact = linkedContacts.get(uid);
        if (contact) {
          memberNames[uid] = contact.displayName;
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
      setChatError('Could not create group chat.');
    } finally {
      setCreatingGroup(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex overflow-hidden">
      {/* Left Thread List */}
      <section
        className={`${
          activeChat ? 'hidden md:flex' : 'flex'
        } w-full md:w-80 lg:w-96 shrink-0 flex-col bg-white dark:bg-[#1B1917] border-r border-[#EFE1D1] dark:border-[#2C2724] min-h-0`}
      >
        <div className="px-5 py-4 border-b border-[#EFE1D1] dark:border-[#2C2724] flex items-center justify-between gap-2 shrink-0">
          <div>
            <h1 className="font-display text-xl font-extrabold tracking-tight">Chats</h1>
            <p className="text-xs text-[#6B625B] dark:text-[#A89F97]">
              Direct & group conversations
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowNewGroup(true)}
            className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#FFD9C2] dark:bg-[#3B2318] text-[#9E2F0A] dark:text-[#FFB394] text-xs font-bold flex items-center gap-1 hover:opacity-90 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Group</span>
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#F6EDE3] dark:divide-[#26221F]">
          {chats.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-[#FFD9C2]/60 dark:bg-[#3B2318] text-[#FF5C28] flex items-center justify-center mx-auto">
                <MessageCircle className="w-6 h-6" />
              </div>
              <div className="font-display font-bold text-sm">No conversations yet</div>
              <p className="text-xs text-[#6B625B] dark:text-[#A89F97]">
                Accept a Link request or discover people nearby to start chatting.
              </p>
              <button
                type="button"
                onClick={onGoToDiscover}
                className="px-4 py-2 rounded-xl solar-gradient text-white text-xs font-semibold cursor-pointer"
              >
                Open Discover
              </button>
            </div>
          ) : (
            chats.map((chat) => {
              const meta = getChatDisplayMeta(chat);
              const isSelected = chat.id === selectedChatId;
              const preview =
                chat.lastMessageType === 'none'
                  ? 'No messages yet'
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
                  className={`w-full px-4 py-3.5 flex items-center gap-3 text-left transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#FFF3E8] dark:bg-[#2A201B]'
                      : 'hover:bg-[#FFF8F0] dark:hover:bg-[#221E1B]'
                  }`}
                >
                  {chat.type === 'group' ? (
                    <div className="w-11 h-11 rounded-full solar-gradient text-white flex items-center justify-center shrink-0">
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
                      <span className="text-[11px] font-mono text-[#6B625B] dark:text-[#A89F97] shrink-0">
                        {formatRelativeTime(chat.lastMessageAt || chat.updatedAt)}
                      </span>
                    </div>
                    <div className="text-xs text-[#6B625B] dark:text-[#A89F97] truncate mt-0.5">
                      {chat.lastMessageSenderId === currentUser.userId ? 'You: ' : ''}
                      {preview}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </section>

      {/* Right Conversation Pane */}
      <section
        className={`${
          activeChat ? 'flex' : 'hidden md:flex'
        } flex-1 min-w-0 min-h-0 flex-col bg-[#FFF8F0] dark:bg-[#11100F]`}
      >
        {!activeChat ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
            <div className="w-14 h-14 rounded-3xl bg-[#FFD9C2]/60 dark:bg-[#3B2318] text-[#FF5C28] flex items-center justify-center">
              <MessageCircle className="w-7 h-7" />
            </div>
            <h2 className="font-display text-lg font-bold">Select a conversation</h2>
            <p className="text-sm text-[#6B625B] dark:text-[#A89F97] max-w-sm">
              Messages sync in real time with the Yesaya Android app — text, voice notes, photos, and videos.
            </p>
          </div>
        ) : (
          <>
            {/* Chat Room Header */}
            <header className="shrink-0 h-15 px-4 sm:px-6 bg-white dark:bg-[#1B1917] border-b border-[#EFE1D1] dark:border-[#2C2724] flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => onSelectChat(null)}
                  aria-label="Back to chats"
                  className="md:hidden min-h-[40px] min-w-[40px] -ml-2 flex items-center justify-center rounded-xl hover:bg-[#FFF8F0] dark:hover:bg-[#26221F] cursor-pointer"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                {(() => {
                  const meta = getChatDisplayMeta(activeChat);
                  return (
                    <>
                      {activeChat.type === 'group' ? (
                        <div className="w-10 h-10 rounded-full solar-gradient text-white flex items-center justify-center shrink-0">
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
                          {meta.subtitle}
                        </div>
                      </div>
                    </>
                  );
                })()}
              </div>
            </header>

            {/* Messages Feed */}
            <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-4 space-y-3">
              {loadingMessages ? (
                <div className="py-12 flex justify-center">
                  <Loader2 className="w-6 h-6 animate-spin text-[#FF5C28]" />
                </div>
              ) : messages.length === 0 ? (
                <div className="py-12 text-center text-sm text-[#6B625B] dark:text-[#A89F97]">
                  Say hello to start this conversation.
                </div>
              ) : (
                messages.map((msg) => {
                  const isMine = msg.senderId === currentUser.userId;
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
                      {activeChat.type === 'group' && !isMine && (
                        <span className="text-[11px] font-semibold text-[#6B625B] dark:text-[#A89F97] px-2 mb-0.5">
                          {msg.senderName}
                        </span>
                      )}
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
                              <div className="text-[10px] font-mono opacity-80">
                                Video · {formatDurationMs(msg.mediaDurationMs)}
                              </div>
                            ) : null}
                          </div>
                        )}

                        {videoThumbUrl && (
                          <div className="relative rounded-xl overflow-hidden">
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
                          </div>
                        )}

                        {audioUrl && (
                          <div className="flex flex-col gap-1 min-w-[210px]">
                            <audio controls src={audioUrl} className="h-9 max-w-full" />
                            <div className="flex items-center justify-between text-[10px] font-mono opacity-80">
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
                          className={`text-[10px] font-mono tabular-nums text-right ${
                            isMine ? 'text-white/80' : 'text-[#8B8179]'
                          }`}
                        >
                          {formatMessageTime(msg.createdAt) || 'Sending'}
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

            {/* Message Composer */}
            <footer className="shrink-0 p-3 sm:px-5 bg-white dark:bg-[#1B1917] border-t border-[#EFE1D1] dark:border-[#2C2724] pb-safe">
              {recording ? (
                <div className="flex items-center justify-between gap-3 py-1">
                  <div className="flex items-center gap-2.5 text-sm font-semibold text-[#FF5C28]">
                    <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse" />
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
                    className="min-h-[42px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-[#FFF8F0] dark:hover:bg-[#26221F] text-[#5C544E] dark:text-[#B5ABA2] cursor-pointer shrink-0"
                  >
                    <ImageIcon className="w-5 h-5" />
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleImageSelect}
                      className="hidden"
                    />
                  </label>

                  <label
                    title="Share video or video thumbnail"
                    className="min-h-[42px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-[#FFF8F0] dark:hover:bg-[#26221F] text-[#5C544E] dark:text-[#B5ABA2] cursor-pointer shrink-0"
                  >
                    <Film className="w-5 h-5" />
                    <input
                      type="file"
                      accept="video/*"
                      onChange={handleVideoSelect}
                      className="hidden"
                    />
                  </label>

                  <label
                    title="Upload audio file"
                    className="hidden sm:flex min-h-[42px] min-w-[40px] items-center justify-center rounded-xl hover:bg-[#FFF8F0] dark:hover:bg-[#26221F] text-[#5C544E] dark:text-[#B5ABA2] cursor-pointer shrink-0"
                  >
                    <Music className="w-5 h-5" />
                    <input
                      type="file"
                      accept="audio/*"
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
                      disabled={sending}
                      aria-label="Send message"
                      className="min-h-[42px] min-w-[44px] px-3.5 rounded-2xl solar-gradient text-white flex items-center justify-center cursor-pointer disabled:opacity-60 shrink-0"
                    >
                      {sending ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Send className="w-4 h-4" />
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={startVoiceRecording}
                      aria-label="Record voice note"
                      className="min-h-[42px] min-w-[44px] rounded-2xl bg-[#FFD9C2] dark:bg-[#3B2318] text-[#B9380E] dark:text-[#FF9D78] flex items-center justify-center cursor-pointer shrink-0"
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

      {/* New Group Chat Modal */}
      {showNewGroup && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-[#1B1917] border border-[#EBDCCB] dark:border-[#2C2724] rounded-3xl p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-lg">Create Group Chat</h3>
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
                  Group Title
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
                  Description (optional)
                </label>
                <input
                  type="text"
                  maxLength={240}
                  value={groupDesc}
                  onChange={(e) => setGroupDesc(e.target.value)}
                  placeholder="Coordinate hikes and coffee stops"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EBDCCB] dark:border-[#2C2724] text-sm focus:outline-none focus:border-[#FF5C28]"
                />
              </div>

              <div>
                <div className="text-xs font-semibold text-[#5C544E] dark:text-[#A89F97] mb-2">
                  Add Linked Contacts ({selectedMemberUids.length} selected)
                </div>
                {linkedContacts.size === 0 ? (
                  <p className="text-xs text-[#6B625B] dark:text-[#A89F97]">
                    Link with people in Discover first to invite them into a group.
                  </p>
                ) : (
                  <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
                    {Array.from(linkedContacts.values()).map((c) => {
                      const checked = selectedMemberUids.includes(c.userId);
                      return (
                        <label
                          key={c.userId}
                          className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[#FFF8F0] dark:bg-[#141210] cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Avatar photoData={c.photoData} name={c.displayName} size="xs" />
                            <div className="min-w-0">
                              <div className="text-sm font-semibold truncate">
                                {c.displayName}
                              </div>
                              <div className="text-[11px] font-mono text-[#6B625B] truncate">
                                @{c.username}
                              </div>
                            </div>
                          </div>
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
                            className="w-4 h-4 accent-[#FF5C28]"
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
                  {creatingGroup ? 'Creating...' : 'Create Group'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
