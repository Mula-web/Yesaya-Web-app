import React, { useMemo, useState } from 'react';
import {
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  Eye,
  Image as ImageIcon,
  Loader2,
  Plus,
  Radio,
  Trash2,
  Type as TypeIcon,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { formatRelativeTime } from '../lib/geo';
import { cleanUsernameValue, toUsernameLabel } from '../lib/identity';
import { compressImageToRawBase64, toImageSrc } from '../lib/media';
import {
  MAX_STATUS_B64_CHARS,
  STATUS_BG_SWATCHES,
  STATUS_TTL_MS,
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
}

export const StatusView: React.FC<StatusViewProps> = ({
  currentUser,
  statuses,
  linkRequests,
}) => {
  const [composerOpen, setComposerOpen] = useState(false);
  const [statusType, setStatusType] = useState<StatusType>('text');
  const [text, setText] = useState('');
  const [bgColorHex, setBgColorHex] = useState(STATUS_BG_SWATCHES[0].hex);
  const [mediaData, setMediaData] = useState<string | undefined>(undefined);
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [viewingStatus, setViewingStatus] = useState<StatusItem | null>(null);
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

  const handlePhotoPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    try {
      const raw = await compressImageToRawBase64(file, MAX_STATUS_B64_CHARS, 1080);
      setMediaData(raw);
      setStatusType('image');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not process status photo.');
    }
  };

  const handlePostStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanText = text.trim();
    if (statusType === 'text' && !cleanText) {
      setError('Write something for your status.');
      return;
    }
    if (statusType === 'image' && !mediaData) {
      setError('Choose a photo for your status.');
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
      if (statusType === 'image' && mediaData) {
        payload.mediaData = mediaData;
      }

      await setDoc(statusRef, payload);
      setComposerOpen(false);
      setText('');
      setMediaData(undefined);
      setStatusType('text');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'statuses', { rethrow: false });
      setError('Could not publish status.');
    } finally {
      setPosting(false);
    }
  };

  const handleOpenStatus = async (s: StatusItem) => {
    setViewingStatus(s);
    if (s.userId !== currentUser.userId && !s.viewedBy?.includes(currentUser.userId)) {
      try {
        await updateDoc(doc(db, 'statuses', s.id), {
          viewedBy: arrayUnion(currentUser.userId),
        });
      } catch {
        // Ignore silent view tracking failure
      }
    }
  };

  const handleDeleteStatus = async (statusId: string) => {
    setDeletingId(statusId);
    try {
      await deleteDoc(doc(db, 'statuses', statusId));
      if (viewingStatus?.id === statusId) {
        setViewingStatus(null);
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

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      <header className="shrink-0 px-4 sm:px-8 py-4 bg-white/85 dark:bg-[#1B1917]/85 backdrop-blur-md border-b border-[#EFE1D1] dark:border-[#2C2724]">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-extrabold tracking-tight">Status</h1>
            <p className="text-xs text-[#6B625B] dark:text-[#A89F97]">
              24-hour updates visible to your linked friends
            </p>
          </div>
          <button
            type="button"
            onClick={() => setComposerOpen(true)}
            className="min-h-[40px] px-4 py-2 rounded-xl solar-gradient text-white text-xs sm:text-sm font-bold flex items-center gap-1.5 shadow-xs cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Post Status</span>
          </button>
        </div>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-8 py-6">
        <div className="max-w-5xl mx-auto space-y-5">
          {error && (
            <div className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-sm text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {statuses.length === 0 ? (
            <div className="bg-white dark:bg-[#1B1917] border border-[#EFE1D1] dark:border-[#2C2724] rounded-3xl p-10 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-[#FFD9C2]/65 dark:bg-[#3B2318] text-[#FF5C28] flex items-center justify-center mx-auto">
                <Radio className="w-6 h-6" />
              </div>
              <h2 className="font-display text-lg font-bold">No active statuses</h2>
              <p className="text-sm text-[#6B625B] dark:text-[#A89F97] max-w-md mx-auto">
                Share a photo or quick note—statuses automatically expire after 24 hours.
              </p>
              <button
                type="button"
                onClick={() => setComposerOpen(true)}
                className="px-5 py-2.5 rounded-xl solar-gradient text-white text-xs font-bold cursor-pointer"
              >
                Create Status
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {statuses.map((s) => {
                const isMine = s.userId === currentUser.userId;
                const viewedByMe = s.viewedBy?.includes(currentUser.userId);
                const mediaSrc = s.statusType === 'image' ? toImageSrc(s.mediaData) : undefined;

                return (
                  <div
                    key={s.id}
                    className="bg-white dark:bg-[#1B1917] border border-[#EFE1D1] dark:border-[#2C2724] rounded-3xl overflow-hidden flex flex-col shadow-2xs"
                  >
                    <button
                      type="button"
                      onClick={() => handleOpenStatus(s)}
                      className="relative h-56 w-full text-left cursor-pointer group"
                      style={
                        mediaSrc
                          ? { backgroundColor: '#1B1917' }
                          : { backgroundColor: s.bgColorHex || '#FF5C28' }
                      }
                    >
                      {mediaSrc ? (
                        <img
                          src={mediaSrc}
                          alt={`${toUsernameLabel(s.username)} status`}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                      ) : (
                        <div className="w-full h-full p-5 flex items-center justify-center">
                          <p className="text-white font-display font-bold text-lg text-center line-clamp-5">
                            {s.text}
                          </p>
                        </div>
                      )}

                      {!isMine && !viewedByMe && (
                        <span className="absolute top-3 right-3 px-2.5 py-0.5 rounded-full solar-gradient text-white text-[10px] font-bold">
                          New
                        </span>
                      )}
                    </button>

                    <div className="p-4 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Avatar
                          photoData={s.authorPhotoData}
                          name={cleanUsernameValue(s.username) || 'Y'}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div className="font-mono font-bold text-sm truncate">
                            {isMine ? 'You' : toUsernameLabel(s.username)}
                          </div>
                          <div className="text-[11px] text-[#6B625B] dark:text-[#A89F97]">
                            {formatRelativeTime(s.createdAt)}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-xs font-mono tabular-nums text-[#6B625B] dark:text-[#A89F97] flex items-center gap-1">
                          <Eye className="w-3.5 h-3.5" />
                          {s.viewedBy?.length || 0}
                        </span>
                        {isMine && (
                          <button
                            type="button"
                            onClick={() => handleDeleteStatus(s.id)}
                            disabled={deletingId === s.id}
                            aria-label="Delete status"
                            className="min-h-[34px] min-w-[34px] rounded-xl text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center justify-center cursor-pointer"
                          >
                            {deletingId === s.id ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Trash2 className="w-4 h-4" />
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Composer Modal */}
      {composerOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-[#1B1917] border border-[#EBDCCB] dark:border-[#2C2724] rounded-3xl p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-lg">Post 24h Status</h3>
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl hover:bg-[#FFF8F0] dark:hover:bg-[#26221F] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EBDCCB] dark:border-[#2C2724]">
              <button
                type="button"
                onClick={() => setStatusType('text')}
                className={`py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
                  statusType === 'text'
                    ? 'solar-gradient text-white'
                    : 'text-[#5C544E] dark:text-[#A89F97]'
                }`}
              >
                <TypeIcon className="w-4 h-4" />
                <span>Text Card</span>
              </button>
              <button
                type="button"
                onClick={() => setStatusType('image')}
                className={`py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
                  statusType === 'image'
                    ? 'solar-gradient text-white'
                    : 'text-[#5C544E] dark:text-[#A89F97]'
                }`}
              >
                <ImageIcon className="w-4 h-4" />
                <span>Photo</span>
              </button>
            </div>

            <form onSubmit={handlePostStatus} className="space-y-4">
              {statusType === 'text' ? (
                <>
                  <div
                    className="rounded-2xl p-6 min-h-[190px] flex items-center justify-center"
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
                    <span className="text-xs font-semibold text-[#5C544E] dark:text-[#A89F97]">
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
                              ? 'scale-110 ring-2 ring-offset-2 ring-[#FF5C28]'
                              : ''
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                </>
              ) : (
                <div className="space-y-3">
                  {mediaData ? (
                    <div className="relative rounded-2xl overflow-hidden">
                      <img
                        src={toImageSrc(mediaData)}
                        alt="Status preview"
                        className="w-full max-h-60 object-cover"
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
                    <label className="h-44 rounded-2xl border-2 border-dashed border-[#EBDCCB] dark:border-[#36302B] flex flex-col items-center justify-center gap-2 text-sm text-[#6B625B] dark:text-[#A89F97] cursor-pointer hover:border-[#FF5C28]">
                      <ImageIcon className="w-7 h-7 text-[#FF5C28]" />
                      <span className="font-semibold">Choose a photo</span>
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
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EBDCCB] dark:border-[#2C2724] text-sm focus:outline-none focus:border-[#FF5C28]"
                  />
                </div>
              )}

              <div className="text-xs text-[#6B625B] dark:text-[#A89F97]">
                Shared with {Math.max(0, linkedUserIds.length - 1)} linked{' '}
                {linkedUserIds.length - 1 === 1 ? 'friend' : 'friends'} for 24 hours.
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setComposerOpen(false)}
                  className="px-4 py-2 rounded-xl border border-[#EBDCCB] dark:border-[#2C2724] text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={posting}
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

      {/* Full Preview Modal */}
      {viewingStatus && (
        <div
          onClick={() => setViewingStatus(null)}
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-3xl overflow-hidden shadow-2xl border border-white/10"
            style={
              viewingStatus.statusType === 'image'
                ? { backgroundColor: '#11100F' }
                : { backgroundColor: viewingStatus.bgColorHex || '#FF5C28' }
            }
          >
            <div className="p-4 flex items-center justify-between bg-black/30 text-white">
              <div className="flex items-center gap-2.5 min-w-0">
                <Avatar
                  photoData={viewingStatus.authorPhotoData}
                  name={cleanUsernameValue(viewingStatus.username) || 'Y'}
                  size="sm"
                />
                <div className="min-w-0">
                  <div className="font-mono font-bold text-sm truncate">
                    {toUsernameLabel(viewingStatus.username)}
                  </div>
                  <div className="text-[11px] text-white/75">
                    {formatRelativeTime(viewingStatus.createdAt)}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewingStatus(null)}
                aria-label="Close"
                className="w-9 h-9 rounded-full bg-white/15 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {viewingStatus.statusType === 'image' && viewingStatus.mediaData ? (
              <div className="relative">
                <img
                  src={toImageSrc(viewingStatus.mediaData)}
                  alt="Status"
                  referrerPolicy="no-referrer"
                  className="w-full max-h-[65vh] object-contain bg-black"
                />
                {viewingStatus.text && (
                  <p className="p-4 text-sm text-white bg-black/55 text-center">
                    {viewingStatus.text}
                  </p>
                )}
              </div>
            ) : (
              <div className="min-h-[300px] p-8 flex items-center justify-center">
                <p className="text-white font-display font-bold text-2xl text-center leading-snug">
                  {viewingStatus.text}
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
