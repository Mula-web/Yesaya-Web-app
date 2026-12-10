import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  arrayUnion,
  collection,
  doc,
  deleteDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Film,
  Image as ImageIcon,
  Loader2,
  Mic,
  Plus,
  Radio,
  Send,
  Square,
  Trash2,
  Type as TypeIcon,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { openOrCreateDirectChat } from '../lib/chats';
import { formatDurationMs, formatRelativeTime, timestampToMs } from '../lib/geo';
import { cleanUsernameValue, toUsernameLabel } from '../lib/identity';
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
import type { SavedLinkNamesMap } from '../lib/savedLinks';
import {
  MAX_STATUS_B64_CHARS,
  STATUS_BG_SWATCHES,
  STATUS_TTL_MS,
  type ChatThread,
  type LinkRequest,
  type StatusItem,
  type StatusType,
  type UserProfile,
} from '../types/yesaya';
import { Avatar } from './Avatar';

interface StatusViewProps {
  currentUser: UserProfile;
  statuses: StatusItem[];
  linkRequests: LinkRequest[];
  savedLinkNames?: SavedLinkNamesMap;
  chats?: ChatThread[];
  onOpenChat?: (chatId: string) => void;
}

interface StatusGroup {
  userId: string;
  username: string;
  displayLabel: string;
  photoData?: string;
  items: StatusItem[];
  hasUnviewed: boolean;
  latestCreatedAtMs: number;
}

export const StatusView: React.FC<StatusViewProps> = ({
  currentUser,
  statuses,
  linkRequests,
  savedLinkNames = {},
  chats = [],
  onOpenChat,
}) => {
  const [composerOpen, setComposerOpen] = useState(false);
  const [statusType, setStatusType] = useState<StatusType>('text');
  const [text, setText] = useState('');
  const [bgColorHex, setBgColorHex] = useState(STATUS_BG_SWATCHES[0].hex);
  const [mediaData, setMediaData] = useState<string | undefined>(undefined);
  const [mediaDurationMs, setMediaDurationMs] = useState<number>(0);
  const [processingMedia, setProcessingMedia] = useState(false);
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Voice status recorder
  const [recording, setRecording] = useState(false);
  const [recordMs, setRecordMs] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordStartRef = useRef<number>(0);
  const recordTimerRef = useRef<number | null>(null);
  const cancelRecRef = useRef<boolean>(false);

  // WhatsApp-style full-screen group viewer state
  const [viewerGroupUid, setViewerGroupUid] = useState<string | null>(null);
  const [viewerIndex, setViewerIndex] = useState(0);
  const [progressPct, setProgressPct] = useState(0);
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const linkedUserIds = useMemo(() => {
    const ids = new Set<string>([currentUser.userId]);
    for (const req of linkRequests) {
      if (req.status === 'accepted') {
        ids.add(req.fromUserId);
        ids.add(req.toUserId);
      }
    }
    return Array.from(ids);
  }, [linkRequests, currentUser.userId]);

  // Group statuses by author chronologically (oldest -> newest within each user's story reel)
  const { myStatuses, recentGroups, viewedGroups, groupByUid } = useMemo(() => {
    const map = new Map<string, StatusItem[]>();
    for (const s of statuses) {
      const list = map.get(s.userId) || [];
      list.push(s);
      map.set(s.userId, list);
    }

    const groups = new Map<string, StatusGroup>();
    const recent: StatusGroup[] = [];
    const viewed: StatusGroup[] = [];

    for (const [uid, items] of map.entries()) {
      const sorted = [...items].sort(
        (a, b) => timestampToMs(a.createdAt) - timestampToMs(b.createdAt),
      );
      const latest = sorted[sorted.length - 1];
      const hasUnviewed =
        uid !== currentUser.userId &&
        sorted.some((s) => !s.viewedBy?.includes(currentUser.userId));
      const handle = toUsernameLabel(latest.username);
      const savedName = uid !== currentUser.userId ? savedLinkNames[uid] : undefined;

      const group: StatusGroup = {
        userId: uid,
        username: latest.username,
        displayLabel: uid === currentUser.userId ? 'My Status' : savedName || handle,
        photoData: latest.authorPhotoData,
        items: sorted,
        hasUnviewed,
        latestCreatedAtMs: timestampToMs(latest.createdAt),
      };

      groups.set(uid, group);
      if (uid !== currentUser.userId) {
        if (hasUnviewed) recent.push(group);
        else viewed.push(group);
      }
    }

    recent.sort((a, b) => b.latestCreatedAtMs - a.latestCreatedAtMs);
    viewed.sort((a, b) => b.latestCreatedAtMs - a.latestCreatedAtMs);

    return {
      myStatuses: groups.get(currentUser.userId)?.items || [],
      recentGroups: recent,
      viewedGroups: viewed,
      groupByUid: groups,
    };
  }, [statuses, currentUser.userId, savedLinkNames]);

  const activeGroup = viewerGroupUid ? groupByUid.get(viewerGroupUid) || null : null;
  const activeItem = activeGroup ? activeGroup.items[viewerIndex] || null : null;

  // Mark viewed whenever an item opens
  useEffect(() => {
    if (!activeItem) return;
    if (
      activeItem.userId !== currentUser.userId &&
      !activeItem.viewedBy?.includes(currentUser.userId)
    ) {
      void updateDoc(doc(db, 'statuses', activeItem.id), {
        viewedBy: arrayUnion(currentUser.userId),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  }, [activeItem?.id, currentUser.userId]);

  const goNextStory = () => {
    if (!activeGroup) return;
    if (viewerIndex + 1 < activeGroup.items.length) {
      setViewerIndex((i) => i + 1);
      setProgressPct(0);
      return;
    }
    // Move to next group if any
    const orderedUids = [...recentGroups, ...viewedGroups].map((g) => g.userId);
    const curPos = orderedUids.indexOf(activeGroup.userId);
    if (curPos >= 0 && curPos + 1 < orderedUids.length) {
      setViewerGroupUid(orderedUids[curPos + 1]);
      setViewerIndex(0);
      setProgressPct(0);
    } else {
      setViewerGroupUid(null);
    }
  };

  const goPrevStory = () => {
    if (!activeGroup) return;
    if (viewerIndex > 0) {
      setViewerIndex((i) => i - 1);
      setProgressPct(0);
      return;
    }
    const orderedUids = [...recentGroups, ...viewedGroups].map((g) => g.userId);
    const curPos = orderedUids.indexOf(activeGroup.userId);
    if (curPos > 0) {
      const prevUid = orderedUids[curPos - 1];
      const prevGroup = groupByUid.get(prevUid);
      setViewerGroupUid(prevUid);
      setViewerIndex(prevGroup ? Math.max(0, prevGroup.items.length - 1) : 0);
      setProgressPct(0);
    }
  };

  // Auto-advance timer for text & image stories (pause during video/voice playback or while typing reply)
  useEffect(() => {
    if (!activeItem) {
      setProgressPct(0);
      return;
    }
    const isTimed = activeItem.statusType === 'text' || activeItem.statusType === 'image';
    if (!isTimed || replyText.trim().length > 0) {
      return;
    }

    const durationMs = 5500;
    const stepMs = 50;
    let elapsed = 0;
    setProgressPct(0);

    const timer = window.setInterval(() => {
      elapsed += stepMs;
      const pct = Math.min(100, (elapsed / durationMs) * 100);
      setProgressPct(pct);
      if (elapsed >= durationMs) {
        window.clearInterval(timer);
        goNextStory();
      }
    }, stepMs);

    return () => window.clearInterval(timer);
  }, [activeItem?.id, replyText]);

  const resetComposer = () => {
    setText('');
    setMediaData(undefined);
    setMediaDurationMs(0);
    setStatusType('text');
    setError(null);
  };

  const handlePhotoPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setProcessingMedia(true);
    try {
      const raw = await compressImageToRawBase64(file, MAX_STATUS_B64_CHARS, 1080);
      setMediaData(raw);
      setMediaDurationMs(0);
      setStatusType('image');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not process status photo.');
    } finally {
      setProcessingMedia(false);
    }
  };

  const handleVideoPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setProcessingMedia(true);
    try {
      let thumbRaw: string | undefined;
      let duration = 0;
      try {
        const res = await captureVideoThumbnailRawBase64(file, MAX_STATUS_B64_CHARS);
        thumbRaw = res.thumbnailRawBase64;
        duration = res.durationMs;
      } catch {
        // Fallback below
      }

      let mediaToUse = thumbRaw;
      if (file.size <= 540_000) {
        try {
          const rawVideo = await blobToRawBase64(file);
          if (rawVideo.length <= MAX_STATUS_B64_CHARS) {
            mediaToUse = rawVideo;
          }
        } catch {
          // Keep thumbnail fallback
        }
      }

      if (!mediaToUse) {
        throw new Error('Video clip is too large or unsupported. Try a shorter MP4/WebM clip.');
      }
      setMediaData(mediaToUse);
      setMediaDurationMs(duration);
      setStatusType('video');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not process status video.');
    } finally {
      setProcessingMedia(false);
    }
  };

  const handleAudioPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setProcessingMedia(true);
    try {
      const rawAudio = await blobToRawBase64(file);
      if (rawAudio.length > MAX_STATUS_B64_CHARS) {
        throw new Error('Audio clip exceeds ~540 KB limit. Try a shorter voice note.');
      }
      const duration = await getAudioDurationMs(file);
      setMediaData(rawAudio);
      setMediaDurationMs(duration);
      setStatusType('voice');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not attach audio file.');
    } finally {
      setProcessingMedia(false);
    }
  };

  const startVoiceRecording = async () => {
    if (recording || processingMedia) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Voice recording is not supported in this browser.');
      return;
    }
    setError(null);
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const candidates = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg'];
      let recorder: MediaRecorder | null = null;
      for (const mimeType of candidates) {
        if (
          typeof MediaRecorder.isTypeSupported === 'function' &&
          !MediaRecorder.isTypeSupported(mimeType)
        ) {
          continue;
        }
        try {
          recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32000 });
          break;
        } catch {
          // Try next
        }
      }
      if (!recorder) recorder = new MediaRecorder(stream);

      audioChunksRef.current = [];
      cancelRecRef.current = false;
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) audioChunksRef.current.push(ev.data);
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

        if (cancelRecRef.current) {
          audioChunksRef.current = [];
          return;
        }
        const blob = new Blob(audioChunksRef.current, {
          type: recorder?.mimeType || 'audio/webm',
        });
        audioChunksRef.current = [];
        if (blob.size < 100) {
          setError('Record a little longer for your voice status.');
          return;
        }
        setProcessingMedia(true);
        try {
          const rawAudio = await blobToRawBase64(blob);
          if (rawAudio.length > MAX_STATUS_B64_CHARS) {
            setError('Voice status was too long (~45s max).');
            return;
          }
          const duration = elapsedMs > 0 ? elapsedMs : await getAudioDurationMs(blob);
          setMediaData(rawAudio);
          setMediaDurationMs(Math.max(1, duration));
          setStatusType('voice');
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Failed to process voice note.');
        } finally {
          setProcessingMedia(false);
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
      setRecording(false);
      setError(
        err instanceof Error ? err.message : 'Microphone permission is needed to record.',
      );
    }
  };

  const stopVoiceRecording = (cancel = false) => {
    cancelRecRef.current = cancel;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const handlePostStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanText = text.trim();
    if (statusType === 'text' && !cleanText) {
      setError('Write something for your status.');
      return;
    }
    if (statusType !== 'text' && !mediaData) {
      setError(`Choose or record a ${statusType} for your status.`);
      return;
    }

    setPosting(true);
    setError(null);
    try {
      const statusRef = doc(collection(db, 'statuses'));
      const payload: Record<string, unknown> = {
        userId: currentUser.userId,
        username: currentUser.username,
        displayName: currentUser.username,
        viewerUids: linkedUserIds,
        viewedBy: [],
        statusType,
        text: cleanText.slice(0, 500),
        bgColorHex,
        expiresAtMs: Date.now() + STATUS_TTL_MS,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (currentUser.photoData) {
        payload.authorPhotoData = currentUser.photoData;
      }
      if (statusType !== 'text' && mediaData) {
        payload.mediaData = mediaData;
      }
      if (mediaDurationMs > 0) {
        payload.mediaDurationMs = Math.round(mediaDurationMs);
      }

      await setDoc(statusRef, payload);
      setComposerOpen(false);
      resetComposer();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'statuses', { rethrow: false });
      setError('Could not publish status.');
    } finally {
      setPosting(false);
    }
  };

  const handleDeleteStatus = async (statusId: string) => {
    setDeletingId(statusId);
    try {
      await deleteDoc(doc(db, 'statuses', statusId));
      if (activeItem?.id === statusId) {
        setViewerGroupUid(null);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `statuses/${statusId}`, {
        rethrow: false,
      });
      setError('Could not delete status.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleReplyToStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeItem || !replyText.trim() || sendingReply) return;
    if (activeItem.userId === currentUser.userId) return;

    setSendingReply(true);
    try {
      const chatId = await openOrCreateDirectChat({
        currentUser,
        otherUid: activeItem.userId,
        otherName: toUsernameLabel(activeItem.username),
        existingChats: chats,
      });

      const msgRef = doc(collection(db, 'chats', chatId, 'messages'));
      const replyPreview = activeItem.text?.trim() || `${activeItem.statusType} status`;
      const trimmedReply = replyText.trim().slice(0, 1000);
      await setDoc(msgRef, {
        chatId,
        senderId: currentUser.userId,
        senderName: toUsernameLabel(currentUser.username),
        memberUids: [currentUser.userId, activeItem.userId].sort(),
        messageType: 'text',
        text: `Replied to status ("${replyPreview.slice(0, 60)}"): ${trimmedReply}`,
        createdAt: serverTimestamp(),
      });
      await updateDoc(doc(db, 'chats', chatId), {
        lastMessageText: trimmedReply.slice(0, 200),
        lastMessageType: 'text',
        lastMessageSenderId: currentUser.userId,
        lastMessageAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setReplyText('');
      setViewerGroupUid(null);
      onOpenChat?.(chatId);
    } catch {
      setError('Could not send reply to status.');
    } finally {
      setSendingReply(false);
    }
  };

  const openGroupViewer = (uid: string, startUnviewed = true) => {
    const group = groupByUid.get(uid);
    if (!group || group.items.length === 0) return;
    let startIdx = 0;
    if (startUnviewed && uid !== currentUser.userId) {
      const firstUnviewed = group.items.findIndex(
        (i) => !i.viewedBy?.includes(currentUser.userId),
      );
      if (firstUnviewed >= 0) startIdx = firstUnviewed;
    }
    setViewerGroupUid(uid);
    setViewerIndex(startIdx);
    setProgressPct(0);
    setReplyText('');
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      <header className="shrink-0 px-4 sm:px-8 py-4 bg-white/90 dark:bg-[#171D20]/90 backdrop-blur-md border-b border-[#E4DFD6] dark:border-[#263035]">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-extrabold tracking-tight">Status</h1>
            <p className="text-xs text-[#5A6570] dark:text-[#9BA7AE]">
              Share photos, videos, voice notes &amp; thoughts for 24 hours
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              resetComposer();
              setComposerOpen(true);
            }}
            className="min-h-[40px] px-4 py-2 rounded-xl solar-gradient text-white text-xs sm:text-sm font-bold flex items-center gap-1.5 shadow-xs cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Add Status</span>
          </button>
        </div>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-8 py-6">
        <div className="max-w-4xl mx-auto space-y-6">
          {error && (
            <div className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-sm text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {/* WhatsApp-style "My Status" Row */}
          <section className="bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-3xl p-4 flex items-center justify-between gap-4">
            <button
              type="button"
              onClick={() => {
                if (myStatuses.length > 0) {
                  openGroupViewer(currentUser.userId, false);
                } else {
                  resetComposer();
                  setComposerOpen(true);
                }
              }}
              className="flex items-center gap-3.5 min-w-0 flex-1 text-left cursor-pointer"
            >
              <div
                className={`relative rounded-full p-[3px] shrink-0 ${
                  myStatuses.length > 0
                    ? 'bg-gradient-to-tr from-[#E55828] to-[#ECA026]'
                    : 'bg-transparent'
                }`}
              >
                <div className="rounded-full bg-white dark:bg-[#171D20] p-[2px]">
                  <Avatar
                    photoData={currentUser.photoData}
                    name={cleanUsernameValue(currentUser.username) || 'Y'}
                    size="md"
                  />
                </div>
                {myStatuses.length === 0 && (
                  <span className="absolute bottom-0 right-0 w-5 h-5 rounded-full solar-gradient text-white ring-2 ring-white dark:ring-[#171D20] flex items-center justify-center">
                    <Plus className="w-3 h-3 stroke-[3]" />
                  </span>
                )}
              </div>

              <div className="min-w-0">
                <div className="font-display font-bold text-sm sm:text-base">My status</div>
                <div className="text-xs text-[#5A6570] dark:text-[#9BA7AE] truncate">
                  {myStatuses.length > 0
                    ? `${myStatuses.length} active ${
                        myStatuses.length === 1 ? 'update' : 'updates'
                      } · Updated ${formatRelativeTime(
                        myStatuses[myStatuses.length - 1].createdAt,
                      )}`
                    : 'Tap to post a photo, video, voice note, or text'}
                </div>
              </div>
            </button>

            <div className="flex items-center gap-2 shrink-0">
              {myStatuses.length > 0 && (
                <button
                  type="button"
                  onClick={() => openGroupViewer(currentUser.userId, false)}
                  className="px-3 py-1.5 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5 text-[#E55828]" />
                  <span className="tabular-nums">
                    {myStatuses[myStatuses.length - 1].viewedBy?.length || 0}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  resetComposer();
                  setComposerOpen(true);
                }}
                aria-label="Create new status"
                className="min-h-[38px] min-w-[38px] rounded-xl bg-[#FBE4DA] dark:bg-[#2F211B] text-[#A23613] dark:text-[#F69F7D] flex items-center justify-center cursor-pointer"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          </section>

          {/* Recent Updates */}
          {recentGroups.length > 0 && (
            <section className="space-y-2.5">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#5A6570] dark:text-[#9BA7AE] px-1">
                Recent updates
              </h2>
              <div className="bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-3xl divide-y divide-[#EFECE5] dark:divide-[#263035] overflow-hidden">
                {recentGroups.map((group) => {
                  const latest = group.items[group.items.length - 1];
                  return (
                    <button
                      key={group.userId}
                      type="button"
                      onClick={() => openGroupViewer(group.userId, true)}
                      className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#F7F6F2] dark:hover:bg-[#1E262A] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div className="rounded-full p-[3px] bg-gradient-to-tr from-[#E55828] to-[#ECA026] shrink-0">
                          <div className="rounded-full bg-white dark:bg-[#171D20] p-[2px]">
                            <Avatar
                              photoData={group.photoData}
                              name={cleanUsernameValue(group.username) || 'Y'}
                              size="md"
                            />
                          </div>
                        </div>
                        <div className="min-w-0">
                          <div className="font-display font-bold text-sm truncate">
                            {group.displayLabel}
                          </div>
                          <div className="text-xs text-[#5A6570] dark:text-[#9BA7AE] truncate">
                            {formatRelativeTime(latest.createdAt)} ·{' '}
                            <span className="capitalize">{latest.statusType}</span>
                            {group.items.length > 1 ? ` · ${group.items.length} updates` : ''}
                          </div>
                        </div>
                      </div>
                      <span className="px-2.5 py-0.5 rounded-full solar-gradient text-white text-[10px] font-bold shrink-0">
                        New
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Viewed Updates */}
          {viewedGroups.length > 0 && (
            <section className="space-y-2.5">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#5A6570] dark:text-[#9BA7AE] px-1">
                Viewed updates
              </h2>
              <div className="bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-3xl divide-y divide-[#EFECE5] dark:divide-[#263035] overflow-hidden">
                {viewedGroups.map((group) => {
                  const latest = group.items[group.items.length - 1];
                  return (
                    <button
                      key={group.userId}
                      type="button"
                      onClick={() => openGroupViewer(group.userId, false)}
                      className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#F7F6F2] dark:hover:bg-[#1E262A] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div className="rounded-full p-[3px] bg-[#CBD5E1] dark:bg-[#334155] shrink-0">
                          <div className="rounded-full bg-white dark:bg-[#171D20] p-[2px]">
                            <Avatar
                              photoData={group.photoData}
                              name={cleanUsernameValue(group.username) || 'Y'}
                              size="md"
                            />
                          </div>
                        </div>
                        <div className="min-w-0">
                          <div className="font-display font-bold text-sm truncate">
                            {group.displayLabel}
                          </div>
                          <div className="text-xs text-[#5A6570] dark:text-[#9BA7AE] truncate">
                            {formatRelativeTime(latest.createdAt)} ·{' '}
                            {group.items.length}{' '}
                            {group.items.length === 1 ? 'update' : 'updates'}
                          </div>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {recentGroups.length === 0 && viewedGroups.length === 0 && myStatuses.length === 0 && (
            <div className="bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-3xl p-10 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-[#FBE4DA]/80 dark:bg-[#2F211B] text-[#E55828] flex items-center justify-center mx-auto">
                <Radio className="w-6 h-6" />
              </div>
              <h2 className="font-display text-lg font-bold">No status updates yet</h2>
              <p className="text-sm text-[#5A6570] dark:text-[#9BA7AE] max-w-md mx-auto">
                Post a photo, video clip, voice note, or thought. Your linked contacts see it for 24 hours.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Composer Modal */}
      {composerOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-3xl p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-lg">Post 24h Status</h3>
              <button
                type="button"
                onClick={() => {
                  stopVoiceRecording(true);
                  setComposerOpen(false);
                }}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl hover:bg-[#F7F6F2] dark:hover:bg-[#1E262A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 4 Clean Status Media Types */}
            <div className="grid grid-cols-4 gap-1 p-1 rounded-2xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035]">
              {(
                [
                  { id: 'text', label: 'Text', icon: TypeIcon },
                  { id: 'image', label: 'Photo', icon: ImageIcon },
                  { id: 'video', label: 'Video', icon: Film },
                  { id: 'voice', label: 'Voice', icon: Mic },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = statusType === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      stopVoiceRecording(true);
                      setMediaData(undefined);
                      setMediaDurationMs(0);
                      setStatusType(tab.id);
                      setError(null);
                    }}
                    className={`py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1 cursor-pointer ${
                      active ? 'solar-gradient text-white' : 'text-[#5A6570] dark:text-[#9BA7AE]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            <form onSubmit={handlePostStatus} className="space-y-4">
              {statusType === 'text' && (
                <>
                  <div
                    className="rounded-2xl p-6 min-h-[180px] flex items-center justify-center"
                    style={{ backgroundColor: bgColorHex }}
                  >
                    <textarea
                      rows={4}
                      maxLength={500}
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      placeholder="Share what's on your mind..."
                      className="w-full bg-transparent text-white placeholder:text-white/70 font-display font-bold text-lg text-center focus:outline-none resize-none"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#5A6570] dark:text-[#9BA7AE]">
                      Backdrop
                    </span>
                    <div className="flex items-center gap-2">
                      {STATUS_BG_SWATCHES.map((swatch) => (
                        <button
                          key={swatch.hex}
                          type="button"
                          aria-label={swatch.label}
                          onClick={() => setBgColorHex(swatch.hex)}
                          style={{ backgroundColor: swatch.hex }}
                          className={`w-7 h-7 rounded-full cursor-pointer transition-transform ${
                            bgColorHex === swatch.hex
                              ? 'scale-110 ring-2 ring-offset-2 ring-[#E55828]'
                              : ''
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                </>
              )}

              {statusType === 'image' && (
                <div className="space-y-3">
                  {mediaData ? (
                    <div className="relative rounded-2xl overflow-hidden">
                      <img
                        src={toImageSrc(mediaData)}
                        alt="Status preview"
                        className="w-full max-h-56 object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => setMediaData(undefined)}
                        className="absolute top-2 right-2 w-8 h-8 rounded-full bg-black/60 text-white flex items-center justify-center cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <label className="h-40 rounded-2xl border-2 border-dashed border-[#E4DFD6] dark:border-[#263035] flex flex-col items-center justify-center gap-2 text-sm text-[#5A6570] dark:text-[#9BA7AE] cursor-pointer hover:border-[#E55828]">
                      {processingMedia ? (
                        <Loader2 className="w-7 h-7 animate-spin text-[#E55828]" />
                      ) : (
                        <ImageIcon className="w-7 h-7 text-[#E55828]" />
                      )}
                      <span className="font-semibold">
                        {processingMedia ? 'Preparing photo...' : 'Choose a photo'}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handlePhotoPick}
                        className="hidden"
                      />
                    </label>
                  )}

                  <input
                    type="text"
                    maxLength={500}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder="Optional caption..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-sm focus:outline-none focus:border-[#E55828]"
                  />
                </div>
              )}

              {statusType === 'video' && (
                <div className="space-y-3">
                  {mediaData ? (
                    <div className="relative rounded-2xl overflow-hidden bg-black">
                      {isLikelyVideoBase64(mediaData) ? (
                        <video
                          src={toVideoSrc(mediaData)}
                          controls
                          playsInline
                          className="w-full max-h-56"
                        />
                      ) : (
                        <img
                          src={toImageSrc(mediaData)}
                          alt="Video preview"
                          className="w-full max-h-56 object-cover"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setMediaData(undefined);
                          setMediaDurationMs(0);
                        }}
                        className="absolute top-2 right-2 w-8 h-8 rounded-full bg-black/60 text-white flex items-center justify-center cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <label className="h-40 rounded-2xl border-2 border-dashed border-[#E4DFD6] dark:border-[#263035] flex flex-col items-center justify-center gap-2 text-sm text-[#5A6570] dark:text-[#9BA7AE] cursor-pointer hover:border-[#E55828]">
                      {processingMedia ? (
                        <Loader2 className="w-7 h-7 animate-spin text-[#E55828]" />
                      ) : (
                        <Film className="w-7 h-7 text-[#E55828]" />
                      )}
                      <span className="font-semibold">
                        {processingMedia ? 'Preparing video...' : 'Choose a short video'}
                      </span>
                      <input
                        type="file"
                        accept="video/*"
                        onChange={handleVideoPick}
                        className="hidden"
                      />
                    </label>
                  )}

                  <input
                    type="text"
                    maxLength={500}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder="Optional caption..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-sm focus:outline-none focus:border-[#E55828]"
                  />
                </div>
              )}

              {statusType === 'voice' && (
                <div className="space-y-3">
                  <div
                    className="rounded-2xl p-5 flex flex-col items-center justify-center gap-3"
                    style={{ backgroundColor: bgColorHex }}
                  >
                    {mediaData ? (
                      <div className="w-full space-y-2">
                        <audio
                          controls
                          src={toAudioSrc(mediaData)}
                          className="w-full h-10"
                        />
                        <div className="flex items-center justify-between text-xs text-white/90">
                          <span>Voice ready ({formatDurationMs(mediaDurationMs)})</span>
                          <button
                            type="button"
                            onClick={() => {
                              setMediaData(undefined);
                              setMediaDurationMs(0);
                            }}
                            className="underline font-semibold cursor-pointer"
                          >
                            Replace
                          </button>
                        </div>
                      </div>
                    ) : recording ? (
                      <div className="flex flex-col items-center gap-3 text-white">
                        <div className="font-mono text-lg font-bold tabular-nums">
                          {formatDurationMs(recordMs)}
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => stopVoiceRecording(true)}
                            className="px-3.5 py-1.5 rounded-xl bg-black/30 text-xs font-semibold cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => stopVoiceRecording(false)}
                            className="px-4 py-1.5 rounded-xl bg-white text-[#182026] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                          >
                            <Square className="w-3.5 h-3.5 fill-current" />
                            <span>Done</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-col items-center gap-3 text-white">
                        <button
                          type="button"
                          onClick={startVoiceRecording}
                          disabled={processingMedia}
                          className="w-14 h-14 rounded-full bg-white text-[#E55828] flex items-center justify-center shadow-md cursor-pointer"
                        >
                          {processingMedia ? (
                            <Loader2 className="w-6 h-6 animate-spin" />
                          ) : (
                            <Mic className="w-6 h-6" />
                          )}
                        </button>
                        <div className="text-xs font-semibold">
                          Tap mic to record or{' '}
                          <label className="underline cursor-pointer">
                            upload audio
                            <input
                              type="file"
                              accept="audio/*"
                              onChange={handleAudioPick}
                              className="hidden"
                            />
                          </label>
                        </div>
                      </div>
                    )}
                  </div>

                  <input
                    type="text"
                    maxLength={500}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder="Optional caption..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-sm focus:outline-none focus:border-[#E55828]"
                  />
                </div>
              )}

              <div className="text-xs text-[#5A6570] dark:text-[#9BA7AE]">
                Shared with {Math.max(0, linkedUserIds.length - 1)} linked{' '}
                {linkedUserIds.length - 1 === 1 ? 'contact' : 'contacts'} for 24 hours.
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    stopVoiceRecording(true);
                    setComposerOpen(false);
                  }}
                  className="px-4 py-2 rounded-xl border border-[#E4DFD6] dark:border-[#263035] text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={posting || processingMedia || recording}
                  className="px-5 py-2 rounded-xl solar-gradient text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {posting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Publish Status</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* WhatsApp-style Full-Screen Status Viewer */}
      {activeGroup && activeItem && (
        <div
          onClick={() => setViewerGroupUid(null)}
          className="fixed inset-0 z-50 bg-black/92 flex items-center justify-center p-2 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md h-[88vh] max-h-[760px] rounded-3xl overflow-hidden shadow-2xl border border-white/10 flex flex-col justify-between relative"
            style={
              activeItem.statusType === 'image' || activeItem.statusType === 'video'
                ? { backgroundColor: '#101416' }
                : { backgroundColor: activeItem.bgColorHex || '#E55828' }
            }
          >
            {/* Segmented Top Progress Bars & Header */}
            <div className="p-3.5 bg-gradient-to-b from-black/70 to-transparent text-white space-y-2.5 z-20">
              <div className="flex items-center gap-1">
                {activeGroup.items.map((item, idx) => {
                  const widthPct =
                    idx < viewerIndex ? 100 : idx === viewerIndex ? progressPct || 100 : 0;
                  const isActiveTimed =
                    idx === viewerIndex &&
                    (item.statusType === 'text' || item.statusType === 'image');
                  return (
                    <div
                      key={item.id}
                      className="flex-1 h-1 rounded-full bg-white/30 overflow-hidden"
                    >
                      <div
                        className="h-full bg-white transition-[width] duration-75"
                        style={{
                          width: `${isActiveTimed ? progressPct : widthPct}%`,
                        }}
                      />
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Avatar
                    photoData={activeItem.authorPhotoData}
                    name={cleanUsernameValue(activeItem.username) || 'Y'}
                    size="sm"
                  />
                  <div className="min-w-0">
                    <div className="font-display font-bold text-sm truncate">
                      {activeGroup.displayLabel}
                    </div>
                    <div className="text-[11px] text-white/75">
                      {formatRelativeTime(activeItem.createdAt)}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {activeItem.userId === currentUser.userId && (
                    <>
                      <span className="px-2.5 py-1 rounded-full bg-white/15 text-[11px] font-mono tabular-nums flex items-center gap-1">
                        <Eye className="w-3.5 h-3.5" />
                        {activeItem.viewedBy?.length || 0}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDeleteStatus(activeItem.id)}
                        disabled={deletingId === activeItem.id}
                        aria-label="Delete status"
                        className="w-9 h-9 rounded-full bg-white/15 hover:bg-red-500/80 flex items-center justify-center cursor-pointer"
                      >
                        {deletingId === activeItem.id ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Trash2 className="w-4 h-4" />
                        )}
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setViewerGroupUid(null)}
                    aria-label="Close"
                    className="w-9 h-9 rounded-full bg-white/15 flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 min-h-0 relative flex items-center justify-center px-4">
              {/* Left / Right Nav Controls */}
              <button
                type="button"
                onClick={goPrevStory}
                aria-label="Previous status"
                className="absolute left-2 top-1/2 -translate-y-1/2 z-20 w-9 h-9 rounded-full bg-black/40 text-white flex items-center justify-center hover:bg-black/60 cursor-pointer"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={goNextStory}
                aria-label="Next status"
                className="absolute right-2 top-1/2 -translate-y-1/2 z-20 w-9 h-9 rounded-full bg-black/40 text-white flex items-center justify-center hover:bg-black/60 cursor-pointer"
              >
                <ChevronRight className="w-5 h-5" />
              </button>

              {activeItem.statusType === 'image' && activeItem.mediaData && (
                <img
                  src={toImageSrc(activeItem.mediaData)}
                  alt="Status"
                  referrerPolicy="no-referrer"
                  className="max-h-full max-w-full object-contain rounded-2xl"
                />
              )}

              {activeItem.statusType === 'video' && activeItem.mediaData && (
                isLikelyVideoBase64(activeItem.mediaData) ? (
                  <video
                    src={toVideoSrc(activeItem.mediaData)}
                    controls
                    autoPlay
                    playsInline
                    onEnded={goNextStory}
                    className="max-h-full max-w-full rounded-2xl bg-black"
                  />
                ) : (
                  <img
                    src={toImageSrc(activeItem.mediaData)}
                    alt="Video status preview"
                    className="max-h-full max-w-full object-contain rounded-2xl"
                  />
                )
              )}

              {activeItem.statusType === 'voice' && activeItem.mediaData && (
                <div className="w-full max-w-xs p-5 rounded-3xl bg-black/30 backdrop-blur-md text-white space-y-3 text-center">
                  <div className="w-12 h-12 rounded-full bg-white/20 flex items-center justify-center mx-auto">
                    <Mic className="w-6 h-6" />
                  </div>
                  <div className="text-xs font-semibold">
                    Voice Status {activeItem.mediaDurationMs ? `· ${formatDurationMs(activeItem.mediaDurationMs)}` : ''}
                  </div>
                  <audio
                    controls
                    autoPlay
                    src={toAudioSrc(activeItem.mediaData)}
                    onEnded={goNextStory}
                    className="w-full h-10"
                  />
                </div>
              )}

              {activeItem.statusType === 'text' && (
                <p className="text-white font-display font-bold text-2xl text-center leading-snug px-6">
                  {activeItem.text}
                </p>
              )}
            </div>

            {/* Caption + WhatsApp-style Reply Bar */}
            <div className="p-4 bg-gradient-to-t from-black/80 to-transparent text-white space-y-3 z-20">
              {activeItem.statusType !== 'text' && activeItem.text && (
                <p className="text-sm text-center text-white/95">{activeItem.text}</p>
              )}

              {activeItem.userId !== currentUser.userId && (
                <form onSubmit={handleReplyToStatus} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder={`Reply to ${activeGroup.displayLabel}...`}
                    className="flex-1 px-4 py-2 rounded-full bg-white/15 border border-white/25 text-sm text-white placeholder:text-white/65 focus:outline-none focus:border-white"
                  />
                  <button
                    type="submit"
                    disabled={!replyText.trim() || sendingReply}
                    aria-label="Send status reply"
                    className="w-10 h-10 rounded-full solar-gradient text-white flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    {sendingReply ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Send className="w-4 h-4" />
                    )}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
