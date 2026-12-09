import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  Check,
  Compass,
  Globe,
  Loader2,
  MapPin,
  MessageCircle,
  Search,
  Send,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { formatRelativeTime, haversineDistanceKm, requestBrowserLocation } from '../lib/geo';
import type { LinkRequest, UserProfile } from '../types/yesaya';
import { Avatar } from './Avatar';

interface DiscoverViewProps {
  currentUser: UserProfile;
  linkRequests: LinkRequest[];
  initialSearch?: string;
  onOpenChat: (chatId: string) => void;
  onProfileLocationUpdated?: (lat: number, lng: number) => void;
}

type DiscoverSubTab = 'explore' | 'requests' | 'linked';

const RADIUS_PRESETS = [5, 15, 30, 60];

export const DiscoverView: React.FC<DiscoverViewProps> = ({
  currentUser,
  linkRequests,
  initialSearch = '',
  onOpenChat,
  onProfileLocationUpdated,
}) => {
  const [subTab, setSubTab] = useState<DiscoverSubTab>('explore');
  const [discoverableUsers, setDiscoverableUsers] = useState<UserProfile[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [searchQuery, setSearchQuery] = useState(initialSearch);
  const [radiusKm, setRadiusKm] = useState<number>(currentUser.searchRadiusKm || 25);
  const [anywhere, setAnywhere] = useState<boolean>(
    typeof currentUser.latitude !== 'number' || typeof currentUser.longitude !== 'number',
  );
  const [locUpdating, setLocUpdating] = useState(false);

  // Link request modal state
  const [targetUser, setTargetUser] = useState<UserProfile | null>(null);
  const [introMessage, setIntroMessage] = useState('');
  const [sendingRequest, setSendingRequest] = useState(false);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  useEffect(() => {
    if (initialSearch) {
      setSearchQuery(initialSearch);
    }
  }, [initialSearch]);

  // Real-time listener for discoverable users
  useEffect(() => {
    setLoadingUsers(true);
    const q = query(
      collection(db, 'users'),
      where('discoverable', '==', true),
      limit(100),
    );
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const list: UserProfile[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as UserProfile;
          if (data.userId && data.userId !== currentUser.userId) {
            list.push(data);
          }
        });
        setDiscoverableUsers(list);
        setLoadingUsers(false);
      },
      (err) => {
        setLoadingUsers(false);
        handleFirestoreError(err, OperationType.LIST, 'users', { rethrow: false });
        setFeedbackError('Unable to load discoverable people right now.');
      },
    );
    return unsubscribe;
  }, [currentUser.userId]);

  const incomingPending = useMemo(
    () =>
      linkRequests.filter(
        (r) => r.toUserId === currentUser.userId && r.status === 'pending',
      ),
    [linkRequests, currentUser.userId],
  );

  const outgoingPending = useMemo(
    () =>
      linkRequests.filter(
        (r) => r.fromUserId === currentUser.userId && r.status === 'pending',
      ),
    [linkRequests, currentUser.userId],
  );

  const acceptedRequests = useMemo(
    () => linkRequests.filter((r) => r.status === 'accepted'),
    [linkRequests],
  );

  // Map otherUid -> LinkRequest
  const requestByOtherUid = useMemo(() => {
    const map = new Map<string, LinkRequest>();
    for (const req of linkRequests) {
      const otherUid =
        req.fromUserId === currentUser.userId ? req.toUserId : req.fromUserId;
      const existing = map.get(otherUid);
      if (!existing || req.status === 'accepted' || req.status === 'pending') {
        map.set(otherUid, req);
      }
    }
    return map;
  }, [linkRequests, currentUser.userId]);

  const currentInterestsLower = useMemo(
    () => new Set((currentUser.interestsLower || []).map((i) => i.toLowerCase())),
    [currentUser.interestsLower],
  );

  const filteredExploreUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase().replace(/^@/, '');
    const hasMyCoords =
      typeof currentUser.latitude === 'number' &&
      typeof currentUser.longitude === 'number';

    return discoverableUsers
      .map((u) => {
        let distanceKm: number | null = null;
        if (
          hasMyCoords &&
          typeof u.latitude === 'number' &&
          typeof u.longitude === 'number'
        ) {
          distanceKm = haversineDistanceKm(
            currentUser.latitude!,
            currentUser.longitude!,
            u.latitude,
            u.longitude,
          );
        }
        const shared = (u.interests || []).filter((interest) =>
          currentInterestsLower.has(interest.toLowerCase()),
        );
        return { user: u, distanceKm, shared };
      })
      .filter(({ user: u, distanceKm }) => {
        if (!anywhere && hasMyCoords) {
          if (distanceKm === null || distanceKm > radiusKm) {
            return false;
          }
        }
        if (!q) return true;
        const matchesHandle = (u.username || '').toLowerCase().includes(q);
        const matchesName = (u.displayName || '').toLowerCase().includes(q);
        const matchesLocation = (u.locationName || '').toLowerCase().includes(q);
        const matchesInterest = (u.interestsLower || []).some((i) => i.includes(q));
        return matchesHandle || matchesName || matchesLocation || matchesInterest;
      })
      .sort((a, b) => {
        if (b.shared.length !== a.shared.length) {
          return b.shared.length - a.shared.length;
        }
        if (a.distanceKm !== null && b.distanceKm !== null) {
          return a.distanceKm - b.distanceKm;
        }
        return (a.user.displayName || '').localeCompare(b.user.displayName || '');
      });
  }, [
    discoverableUsers,
    searchQuery,
    anywhere,
    radiusKm,
    currentUser.latitude,
    currentUser.longitude,
    currentInterestsLower,
  ]);

  const handleEnableLocation = async () => {
    setFeedbackError(null);
    setLocUpdating(true);
    try {
      const coords = await requestBrowserLocation();
      await updateDoc(doc(db, 'users', currentUser.userId), {
        latitude: coords.latitude,
        longitude: coords.longitude,
        updatedAt: serverTimestamp(),
      });
      onProfileLocationUpdated?.(coords.latitude, coords.longitude);
      setAnywhere(false);
    } catch (err) {
      setFeedbackError(err instanceof Error ? err.message : 'Unable to access location.');
    } finally {
      setLocUpdating(false);
    }
  };

  const openDirectChatForPair = async (otherUid: string, otherName: string) => {
    const [uid1, uid2] = [currentUser.userId, otherUid].sort();
    const chatId = `dm_${uid1}_${uid2}`;
    try {
      const chatRef = doc(db, 'chats', chatId);
      const chatSnap = await getDoc(chatRef);
      if (!chatSnap.exists()) {
        await setDoc(chatRef, {
          type: 'direct',
          title: '',
          description: '',
          memberUids: [uid1, uid2],
          adminUids: [uid1, uid2],
          memberNames: {
            [currentUser.userId]: currentUser.displayName,
            [otherUid]: otherName,
          },
          lastMessageText: '',
          lastMessageType: 'none',
          lastMessageSenderId: '',
          lastMessageAt: serverTimestamp(),
          createdBy: currentUser.userId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      onOpenChat(chatId);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `chats/${chatId}`, { rethrow: false });
      setFeedbackError('Could not open direct chat.');
    }
  };

  const handleSendLinkRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetUser) return;
    const message = introMessage.trim();
    if (!message || message.length > 500) {
      setFeedbackError('Please write an intro message (1–500 characters).');
      return;
    }

    const requestId = `${currentUser.userId}_${targetUser.userId}`;
    const sharedInterests = (targetUser.interests || []).filter((i) =>
      currentInterestsLower.has(i.toLowerCase()),
    );

    setSendingRequest(true);
    setFeedbackError(null);
    try {
      const payload: Record<string, unknown> = {
        fromUserId: currentUser.userId,
        toUserId: targetUser.userId,
        memberUids: [currentUser.userId, targetUser.userId],
        fromUsername: currentUser.username,
        fromDisplayName: currentUser.displayName,
        toUsername: targetUser.username,
        toDisplayName: targetUser.displayName,
        sharedInterests,
        introMessage: message,
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (currentUser.photoData) {
        payload.fromPhotoData = currentUser.photoData;
      }
      if (targetUser.photoData) {
        payload.toPhotoData = targetUser.photoData;
      }

      await setDoc(doc(db, 'linkRequests', requestId), payload);
      setTargetUser(null);
      setIntroMessage('');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `linkRequests/${requestId}`, {
        rethrow: false,
      });
      setFeedbackError('Could not send Link request. Please try again.');
    } finally {
      setSendingRequest(false);
    }
  };

  const handleRespondToRequest = async (
    req: LinkRequest,
    decision: 'accepted' | 'declined',
  ) => {
    setBusyActionId(req.id);
    setFeedbackError(null);
    try {
      if (decision === 'accepted') {
        const [uid1, uid2] = [req.fromUserId, req.toUserId].sort();
        const chatId = `dm_${uid1}_${uid2}`;
        const chatRef = doc(db, 'chats', chatId);
        const existingChat = await getDoc(chatRef);

        const batch = writeBatch(db);
        batch.update(doc(db, 'linkRequests', req.id), {
          status: 'accepted',
          updatedAt: serverTimestamp(),
        });

        if (!existingChat.exists()) {
          batch.set(chatRef, {
            type: 'direct',
            title: '',
            description: '',
            memberUids: [uid1, uid2],
            adminUids: [uid1, uid2],
            memberNames: {
              [req.fromUserId]: req.fromDisplayName,
              [req.toUserId]: req.toDisplayName,
            },
            lastMessageText: '',
            lastMessageType: 'none',
            lastMessageSenderId: '',
            lastMessageAt: serverTimestamp(),
            createdBy: currentUser.userId,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      } else {
        await updateDoc(doc(db, 'linkRequests', req.id), {
          status: 'declined',
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `linkRequests/${req.id}`, {
        rethrow: false,
      });
      setFeedbackError('Could not update Link request.');
    } finally {
      setBusyActionId(null);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Header & Sub-tabs */}
      <div className="shrink-0 px-4 sm:px-6 pt-5 pb-4 bg-white/80 dark:bg-[#1B1917]/80 backdrop-blur-md border-b border-[#EFE1D1] dark:border-[#2C2724]">
        <div className="max-w-5xl mx-auto space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="font-display text-2xl font-extrabold tracking-tight">Discover</h1>
              <p className="text-xs sm:text-sm text-[#6B625B] dark:text-[#A89F97]">
                Find people by shared interests or @username
              </p>
            </div>

            <div className="flex items-center gap-1 p-1 rounded-2xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EBDCCB] dark:border-[#2C2724]">
              {(
                [
                  { id: 'explore', label: 'Explore' },
                  {
                    id: 'requests',
                    label: 'Requests',
                    count: incomingPending.length,
                  },
                  {
                    id: 'linked',
                    label: 'Linked',
                    count: acceptedRequests.length,
                  },
                ] as const
              ).map((tab) => {
                const active = subTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSubTab(tab.id)}
                    className={`min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'solar-gradient text-white shadow-xs'
                        : 'text-[#5C544E] dark:text-[#B5ABA2] hover:text-[#141414] dark:hover:text-[#F7F2EC]'
                    }`}
                  >
                    <span>{tab.label}</span>
                    {'count' in tab && tab.count !== undefined && tab.count > 0 && (
                      <span
                        className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono tabular-nums ${
                          active
                            ? 'bg-white/25 text-white'
                            : 'bg-[#FFD9C2] text-[#B9380E] dark:bg-[#3B2318] dark:text-[#FF9D78]'
                        }`}
                      >
                        {tab.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {subTab === 'explore' && (
            <div className="space-y-3">
              {/* Search & Anywhere toggle */}
              <div className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#6B625B] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search interests, @username, name, or city..."
                    className="w-full pl-10 pr-9 py-2.5 rounded-2xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EBDCCB] dark:border-[#2C2724] text-sm focus:outline-none focus:border-[#FF5C28]"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear search"
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6B625B] hover:text-[#141414] cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setAnywhere((prev) => !prev)}
                  className={`min-h-[42px] px-4 py-2 rounded-2xl border text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer shrink-0 ${
                    anywhere
                      ? 'solar-gradient text-white border-transparent'
                      : 'bg-[#FFF8F0] dark:bg-[#141210] border-[#EBDCCB] dark:border-[#2C2724] text-[#5C544E] dark:text-[#B5ABA2]'
                  }`}
                >
                  <Globe className="w-4 h-4" />
                  <span>Anywhere</span>
                </button>
              </div>

              {/* Haversine Radius Controls */}
              {!anywhere && (
                <div className="flex flex-wrap items-center gap-3 pt-0.5">
                  {typeof currentUser.latitude !== 'number' ? (
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#6B625B] dark:text-[#A89F97]">
                      <span>Enable location to filter by nearby km radius.</span>
                      <button
                        type="button"
                        onClick={handleEnableLocation}
                        disabled={locUpdating}
                        className="px-3 py-1.5 rounded-xl bg-[#FFD9C2] dark:bg-[#3B2318] text-[#B9380E] dark:text-[#FF9D78] font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        {locUpdating ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <MapPin className="w-3.5 h-3.5" />
                        )}
                        <span>Use My Location</span>
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-2.5 flex-1 min-w-[200px]">
                        <MapPin className="w-4 h-4 text-[#FF5C28] shrink-0" />
                        <input
                          type="range"
                          min={1}
                          max={100}
                          value={radiusKm}
                          onChange={(e) => setRadiusKm(Number(e.target.value))}
                          className="flex-1 accent-[#FF5C28] cursor-pointer"
                        />
                        <span className="text-xs font-mono tabular-nums font-bold text-[#FF5C28] w-14 text-right">
                          {radiusKm} km
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {RADIUS_PRESETS.map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setRadiusKm(preset)}
                            className={`px-2.5 py-1 rounded-xl text-[11px] font-mono tabular-nums font-semibold cursor-pointer transition-colors ${
                              radiusKm === preset
                                ? 'bg-[#FFD9C2] text-[#B9380E] dark:bg-[#3B2318] dark:text-[#FF9D78]'
                                : 'bg-[#FFF8F0] dark:bg-[#141210] border border-[#EBDCCB] dark:border-[#2C2724] text-[#6B625B] dark:text-[#A89F97]'
                            }`}
                          >
                            {preset} km
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Scrollable Content */}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-5">
        <div className="max-w-5xl mx-auto space-y-4">
          {feedbackError && (
            <div className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-sm text-red-700 dark:text-red-300 flex items-center justify-between gap-3">
              <span>{feedbackError}</span>
              <button
                type="button"
                onClick={() => setFeedbackError(null)}
                className="text-xs font-semibold underline cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* EXPLORE SUB-TAB */}
          {subTab === 'explore' && (
            <>
              {loadingUsers ? (
                <div className="py-16 flex flex-col items-center justify-center gap-3 text-[#6B625B] dark:text-[#A89F97]">
                  <Loader2 className="w-6 h-6 animate-spin text-[#FF5C28]" />
                  <span className="text-sm">Finding people nearby...</span>
                </div>
              ) : filteredExploreUsers.length === 0 ? (
                <div className="bg-white dark:bg-[#1B1917] border border-[#EFE1D1] dark:border-[#2C2724] rounded-3xl p-10 text-center space-y-3">
                  <div className="w-12 h-12 rounded-2xl bg-[#FFD9C2]/60 dark:bg-[#3B2318] text-[#FF5C28] flex items-center justify-center mx-auto">
                    <Compass className="w-6 h-6" />
                  </div>
                  <h2 className="font-display text-lg font-bold">No matching profiles yet</h2>
                  <p className="text-sm text-[#6B625B] dark:text-[#A89F97] max-w-md mx-auto">
                    Try expanding your radius, switching to Anywhere, or clearing your search filter.
                  </p>
                  {!anywhere && (
                    <button
                      type="button"
                      onClick={() => setAnywhere(true)}
                      className="px-4 py-2 rounded-xl solar-gradient text-white text-xs font-semibold cursor-pointer"
                    >
                      Search Anywhere
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {filteredExploreUsers.map(({ user: u, distanceKm, shared }) => {
                    const rel = requestByOtherUid.get(u.userId);
                    const isLinked = rel?.status === 'accepted';
                    const isPendingOutgoing =
                      rel?.status === 'pending' && rel.fromUserId === currentUser.userId;
                    const isPendingIncoming =
                      rel?.status === 'pending' && rel.toUserId === currentUser.userId;

                    return (
                      <article
                        key={u.userId}
                        className="bg-white dark:bg-[#1B1917] border border-[#EFE1D1] dark:border-[#2C2724] rounded-3xl p-5 flex flex-col justify-between gap-4 shadow-xs"
                      >
                        <div className="space-y-3">
                          <div className="flex items-start gap-3.5">
                            <Avatar
                              photoData={u.photoData}
                              name={u.displayName}
                              size="lg"
                            />
                            <div className="min-w-0 flex-1">
                              <h3 className="font-display font-bold text-base truncate">
                                {u.displayName}
                              </h3>
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#6B625B] dark:text-[#A89F97]">
                                <span className="font-mono">@{u.username}</span>
                                {u.locationName && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>{u.locationName}</span>
                                  </>
                                )}
                                {distanceKm !== null && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono tabular-nums text-[#FF5C28] font-medium">
                                      {distanceKm < 1
                                        ? '< 1 km'
                                        : `${Math.round(distanceKm)} km`}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>

                          {u.bio && (
                            <p className="text-sm text-[#423B36] dark:text-[#D1C9C2] leading-relaxed line-clamp-2">
                              {u.bio}
                            </p>
                          )}

                          {u.interests && u.interests.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {u.interests.slice(0, 8).map((interest) => {
                                const isShared = shared.some(
                                  (s) => s.toLowerCase() === interest.toLowerCase(),
                                );
                                return (
                                  <span
                                    key={interest}
                                    className={`px-2.5 py-1 rounded-xl text-xs font-medium ${
                                      isShared
                                        ? 'bg-[#FFD9C2] text-[#9E2F0A] dark:bg-[#3B2318] dark:text-[#FFB394] font-semibold'
                                        : 'bg-[#FFF8F0] dark:bg-[#141210] text-[#5C544E] dark:text-[#A89F97]'
                                    }`}
                                  >
                                    {interest}
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        <div className="pt-2 border-t border-[#F4E9DC] dark:border-[#282320] flex items-center justify-between gap-3">
                          <span className="text-xs text-[#6B625B] dark:text-[#A89F97]">
                            {shared.length > 0
                              ? `${shared.length} shared ${shared.length === 1 ? 'interest' : 'interests'}`
                              : 'Discoverable member'}
                          </span>

                          {isLinked ? (
                            <button
                              type="button"
                              onClick={() => openDirectChatForPair(u.userId, u.displayName)}
                              className="px-4 py-2 rounded-xl bg-[#FFD9C2] dark:bg-[#3B2318] text-[#9E2F0A] dark:text-[#FFB394] text-xs font-bold flex items-center gap-1.5 hover:opacity-90 cursor-pointer"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              <span>Message</span>
                            </button>
                          ) : isPendingOutgoing ? (
                            <span className="px-3.5 py-2 rounded-xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EBDCCB] dark:border-[#2C2724] text-xs font-semibold text-[#6B625B] dark:text-[#A89F97]">
                              Request Sent
                            </span>
                          ) : isPendingIncoming && rel ? (
                            <button
                              type="button"
                              onClick={() => handleRespondToRequest(rel, 'accepted')}
                              disabled={busyActionId === rel.id}
                              className="px-4 py-2 rounded-xl solar-gradient text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Accept Link</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setTargetUser(u);
                                setIntroMessage(
                                  shared.length > 0
                                    ? `Hey ${u.displayName}! Looks like we both enjoy ${shared.slice(0, 2).join(' & ')}. Let's link on Yesaya!`
                                    : `Hey ${u.displayName}! Would love to connect on Yesaya.`,
                                );
                              }}
                              className="px-4 py-2 rounded-xl solar-gradient text-white text-xs font-bold flex items-center gap-1.5 shadow-xs hover:opacity-95 cursor-pointer"
                            >
                              <UserPlus className="w-3.5 h-3.5" />
                              <span>Link</span>
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {/* REQUESTS SUB-TAB */}
          {subTab === 'requests' && (
            <div className="space-y-6">
              <section className="space-y-3">
                <h2 className="font-display text-sm font-bold text-[#5C544E] dark:text-[#A89F97]">
                  Incoming Requests ({incomingPending.length})
                </h2>
                {incomingPending.length === 0 ? (
                  <div className="bg-white dark:bg-[#1B1917] border border-[#EFE1D1] dark:border-[#2C2724] rounded-2xl p-6 text-sm text-[#6B625B] dark:text-[#A89F97]">
                    No pending incoming Link requests right now.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {incomingPending.map((req) => (
                      <div
                        key={req.id}
                        className="bg-white dark:bg-[#1B1917] border border-[#EFE1D1] dark:border-[#2C2724] rounded-3xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                      >
                        <div className="flex items-start gap-3.5 min-w-0">
                          <Avatar
                            photoData={req.fromPhotoData}
                            name={req.fromDisplayName}
                            size="md"
                          />
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-x-2">
                              <span className="font-display font-bold text-sm">
                                {req.fromDisplayName}
                              </span>
                              <span className="text-xs font-mono text-[#6B625B] dark:text-[#A89F97]">
                                @{req.fromUsername}
                              </span>
                              <span className="text-xs text-[#6B625B] dark:text-[#A89F97]">
                                · {formatRelativeTime(req.createdAt)}
                              </span>
                            </div>
                            <p className="text-sm text-[#3E3732] dark:text-[#D8D0C8]">
                              {req.introMessage}
                            </p>
                            {req.sharedInterests && req.sharedInterests.length > 0 && (
                              <div className="text-xs text-[#FF5C28] font-medium">
                                Shared: {req.sharedInterests.join(' · ')}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleRespondToRequest(req, 'declined')}
                            disabled={busyActionId === req.id}
                            className="min-h-[40px] px-4 py-2 rounded-xl border border-[#EBDCCB] dark:border-[#2C2724] text-xs font-semibold hover:bg-[#FFF8F0] dark:hover:bg-[#26221F] cursor-pointer"
                          >
                            Decline
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRespondToRequest(req, 'accepted')}
                            disabled={busyActionId === req.id}
                            className="min-h-[40px] px-4 py-2 rounded-xl solar-gradient text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                          >
                            {busyActionId === req.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Check className="w-3.5 h-3.5" />
                            )}
                            <span>Accept</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="space-y-3">
                <h2 className="font-display text-sm font-bold text-[#5C544E] dark:text-[#A89F97]">
                  Sent Requests ({outgoingPending.length})
                </h2>
                {outgoingPending.length === 0 ? (
                  <div className="bg-white dark:bg-[#1B1917] border border-[#EFE1D1] dark:border-[#2C2724] rounded-2xl p-6 text-sm text-[#6B625B] dark:text-[#A89F97]">
                    No pending sent requests.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {outgoingPending.map((req) => (
                      <div
                        key={req.id}
                        className="bg-white dark:bg-[#1B1917] border border-[#EFE1D1] dark:border-[#2C2724] rounded-3xl p-4 flex items-center justify-between gap-4"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <Avatar
                            photoData={req.toPhotoData}
                            name={req.toDisplayName}
                            size="md"
                          />
                          <div className="min-w-0">
                            <div className="font-display font-bold text-sm truncate">
                              {req.toDisplayName}
                            </div>
                            <div className="text-xs font-mono text-[#6B625B] dark:text-[#A89F97] truncate">
                              @{req.toUsername} · Sent {formatRelativeTime(req.createdAt)}
                            </div>
                          </div>
                        </div>
                        <span className="px-3 py-1 rounded-xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EBDCCB] dark:border-[#2C2724] text-xs font-semibold text-[#6B625B] dark:text-[#A89F97] shrink-0">
                          Pending
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* LINKED SUB-TAB */}
          {subTab === 'linked' && (
            <div className="space-y-3">
              {acceptedRequests.length === 0 ? (
                <div className="bg-white dark:bg-[#1B1917] border border-[#EFE1D1] dark:border-[#2C2724] rounded-3xl p-10 text-center space-y-3">
                  <div className="w-12 h-12 rounded-2xl bg-[#FFD9C2]/60 dark:bg-[#3B2318] text-[#FF5C28] flex items-center justify-center mx-auto">
                    <Users className="w-6 h-6" />
                  </div>
                  <h2 className="font-display text-lg font-bold">No links yet</h2>
                  <p className="text-sm text-[#6B625B] dark:text-[#A89F97] max-w-md mx-auto">
                    Explore nearby members and send a Link request with an intro message to start chatting.
                  </p>
                  <button
                    type="button"
                    onClick={() => setSubTab('explore')}
                    className="px-4 py-2 rounded-xl solar-gradient text-white text-xs font-semibold cursor-pointer"
                  >
                    Browse Explore
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {acceptedRequests.map((req) => {
                    const isSender = req.fromUserId === currentUser.userId;
                    const otherUid = isSender ? req.toUserId : req.fromUserId;
                    const otherName = isSender ? req.toDisplayName : req.fromDisplayName;
                    const otherUsername = isSender ? req.toUsername : req.fromUsername;
                    const otherPhoto = isSender ? req.toPhotoData : req.fromPhotoData;

                    return (
                      <div
                        key={req.id}
                        className="bg-white dark:bg-[#1B1917] border border-[#EFE1D1] dark:border-[#2C2724] rounded-3xl p-4 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <Avatar photoData={otherPhoto} name={otherName} size="md" />
                          <div className="min-w-0">
                            <div className="font-display font-bold text-sm truncate flex items-center gap-1.5">
                              <span>{otherName}</span>
                              <UserCheck className="w-3.5 h-3.5 text-[#FF5C28] shrink-0" />
                            </div>
                            <div className="text-xs font-mono text-[#6B625B] dark:text-[#A89F97] truncate">
                              @{otherUsername}
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => openDirectChatForPair(otherUid, otherName)}
                          className="min-h-[38px] px-3.5 py-2 rounded-xl solar-gradient text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          <span>Chat</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Send Link Request Modal */}
      {targetUser && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-[#1B1917] border border-[#EBDCCB] dark:border-[#2C2724] rounded-3xl p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3 min-w-0">
                <Avatar
                  photoData={targetUser.photoData}
                  name={targetUser.displayName}
                  size="md"
                />
                <div className="min-w-0">
                  <h3 className="font-display font-bold text-base truncate">
                    Link with {targetUser.displayName}
                  </h3>
                  <p className="text-xs font-mono text-[#6B625B] dark:text-[#A89F97]">
                    @{targetUser.username}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setTargetUser(null)}
                aria-label="Close"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl hover:bg-[#FFF8F0] dark:hover:bg-[#26221F] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSendLinkRequest} className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-[#5C544E] dark:text-[#A89F97]">
                    Intro Message
                  </label>
                  <span className="text-xs font-mono tabular-nums text-[#6B625B]">
                    {introMessage.length}/500
                  </span>
                </div>
                <textarea
                  rows={3}
                  required
                  maxLength={500}
                  value={introMessage}
                  onChange={(e) => setIntroMessage(e.target.value)}
                  placeholder="Say hello and mention what you'd like to connect over..."
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EBDCCB] dark:border-[#2C2724] text-sm focus:outline-none focus:border-[#FF5C28] resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setTargetUser(null)}
                  className="px-4 py-2 rounded-xl border border-[#EBDCCB] dark:border-[#2C2724] text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={sendingRequest || !introMessage.trim()}
                  className="px-5 py-2 rounded-xl solar-gradient text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {sendingRequest ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  <span>Send Link Request</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
