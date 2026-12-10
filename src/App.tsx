/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import {
  arrayUnion,
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { Briefcase, Loader2, ShieldCheck, Sparkles } from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType } from './lib/firebase';
import { timestampToMs } from './lib/geo';
import { cleanUsernameValue, containsEmail, toUsernameLabel } from './lib/identity';
import { loadShowOnlineStatus, usePresenceHeartbeat } from './lib/presence';
import {
  requestAppNotificationPermission,
  sendOSNotification,
  useOnlineStatus,
  usePWAInstall,
} from './lib/pwa';
import {
  loadSavedLinkNames,
  MAX_SAVED_LINK_NAME_LENGTH,
  persistSavedLinkNames,
  type SavedLinkNamesMap,
} from './lib/savedLinks';
import {
  MAX_INTERESTS,
  type CallMediaType,
  type CallSession,
  type ChatThread,
  type DiscoverListing,
  type LinkRequest,
  type MainTab,
  type SemanticMatchResult,
  type StatusItem,
  type UserPresence,
  type UserProfile,
} from './types/yesaya';
import { AppShell } from './components/AppShell';
import { AuthGate } from './components/AuthGate';
import { CallOverlay } from './components/CallOverlay';
import { ChatsView } from './components/ChatsView';
import { DiscoverView } from './components/DiscoverView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { InstallPromptBanner } from './components/InstallPromptBanner';
import { ProfileSetupModal } from './components/ProfileSetupModal';
import { ProfileView } from './components/ProfileView';
import { StatusView } from './components/StatusView';
import { YesayaLogo, YesayaWordmark } from './components/YesayaLogo';

function YesayaApp() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('yesaya_theme') === 'dark';
  });

  const [invitedHandle] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    return params.get('invite') || params.get('u');
  });

  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);

  const [profileLoading, setProfileLoading] = useState(true);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [editProfileOpen, setEditProfileOpen] = useState(false);

  // Panel order: Chats (1st / default) -> Discover -> Status -> Profile
  const [activeTab, setActiveTab] = useState<MainTab>('chats');
  const [selectedChatId, setSelectedChatId] = useState<string | null>(null);

  const [linkRequests, setLinkRequests] = useState<LinkRequest[]>([]);
  const [chats, setChats] = useState<ChatThread[]>([]);
  const [statuses, setStatuses] = useState<StatusItem[]>([]);
  const [listings, setListings] = useState<DiscoverListing[]>([]);
  const [calls, setCalls] = useState<CallSession[]>([]);

  const [savedLinkNames, setSavedLinkNames] = useState<SavedLinkNamesMap>({});
  const [showOnlineStatus, setShowOnlineStatus] = useState<boolean>(true);
  const [presenceMap, setPresenceMap] = useState<Record<string, UserPresence>>({});

  // Semantic AI Matching
  const [semanticMatches, setSemanticMatches] = useState<Record<string, SemanticMatchResult>>({});
  const [matchingAi, setMatchingAi] = useState(false);
  const lastMatchSignatureRef = useRef<string>('');
  const matchTimerRef = useRef<number | null>(null);

  // Notification trackers (skip initial snapshot replay)
  const initializedReqNotifsRef = useRef(false);
  const seenReqIdsRef = useRef<Set<string>>(new Set());
  const initializedChatNotifsRef = useRef(false);
  const lastChatMsgTimeRef = useRef<Record<string, number>>({});
  const deliveredChatMarksRef = useRef<Set<string>>(new Set());
  const seenCallNotifsRef = useRef<Set<string>>(new Set());
  const selectedChatIdRef = useRef<string | null>(null);
  selectedChatIdRef.current = selectedChatId;

  const isOnline = useOnlineStatus();
  const pwa = usePWAInstall(24_000);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    localStorage.setItem('yesaya_theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user) {
        setProfile(null);
        setProfileLoading(false);
        setLinkRequests([]);
        setChats([]);
        setStatuses([]);
        setListings([]);
        setCalls([]);
        setPresenceMap({});
        setSemanticMatches({});
        setSelectedChatId(null);
        initializedReqNotifsRef.current = false;
        initializedChatNotifsRef.current = false;
      } else {
        setProfileLoading(true);
        setShowOnlineStatus(loadShowOnlineStatus(user.uid));
      }
    });
    return unsubscribe;
  }, []);

  const uid = firebaseUser?.uid;

  usePresenceHeartbeat(profile?.userId, showOnlineStatus);

  useEffect(() => {
    if (!uid) {
      setSavedLinkNames({});
      return;
    }
    setSavedLinkNames(loadSavedLinkNames(uid));
  }, [uid]);

  const handleSaveLinkName = (targetUid: string, rawName: string) => {
    if (!uid || !targetUid) return;
    const trimmed = rawName.trim().slice(0, MAX_SAVED_LINK_NAME_LENGTH);
    if (trimmed && containsEmail(trimmed)) return;
    setSavedLinkNames((prev) => {
      const next = { ...prev };
      if (!trimmed) {
        delete next[targetUid];
      } else {
        next[targetUid] = trimmed;
      }
      persistSavedLinkNames(uid, next);
      return next;
    });
  };

  useEffect(() => {
    if (!authReady || !uid) return;
    setProfileLoading(true);
    const userRef = doc(db, 'users', uid);
    const unsubscribe = onSnapshot(
      userRef,
      (snap) => {
        if (snap.exists()) {
          setProfile(snap.data() as UserProfile);
        } else {
          setProfile(null);
        }
        setProfileLoading(false);
      },
      (err) => {
        setProfileLoading(false);
        handleFirestoreError(err, OperationType.GET, `users/${uid}`, {
          rethrow: false,
        });
      },
    );
    return unsubscribe;
  }, [authReady, uid]);

  const hasProfile = Boolean(profile?.userId);

  useEffect(() => {
    if (!authReady || !uid || !hasProfile) return;

    const unsubRequests = onSnapshot(
      query(
        collection(db, 'linkRequests'),
        where('memberUids', 'array-contains', uid),
        limit(100),
      ),
      (snap) => {
        const list: LinkRequest[] = [];
        snap.forEach((d) =>
          list.push({ id: d.id, ...(d.data() as Omit<LinkRequest, 'id'>) }),
        );
        list.sort((a, b) => timestampToMs(b.updatedAt) - timestampToMs(a.updatedAt));
        setLinkRequests(list);

        if (!initializedReqNotifsRef.current) {
          list.forEach((r) => seenReqIdsRef.current.add(r.id));
          initializedReqNotifsRef.current = true;
        } else {
          list.forEach((r) => {
            if (
              r.toUserId === uid &&
              r.status === 'pending' &&
              !seenReqIdsRef.current.has(r.id)
            ) {
              seenReqIdsRef.current.add(r.id);
              void sendOSNotification({
                title: `New link request from ${toUsernameLabel(r.fromUsername)}`,
                body: r.introMessage,
                tag: `req-${r.id}`,
              });
            }
          });
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'linkRequests', { rethrow: false });
      },
    );

    const unsubChats = onSnapshot(
      query(
        collection(db, 'chats'),
        where('memberUids', 'array-contains', uid),
        limit(100),
      ),
      (snap) => {
        const list: ChatThread[] = [];
        snap.forEach((d) =>
          list.push({ id: d.id, ...(d.data() as Omit<ChatThread, 'id'>) }),
        );
        list.sort(
          (a, b) =>
            timestampToMs(b.lastMessageAt || b.updatedAt) -
            timestampToMs(a.lastMessageAt || a.updatedAt),
        );
        setChats(list);

        if (!initializedChatNotifsRef.current) {
          list.forEach((c) => {
            lastChatMsgTimeRef.current[c.id] = timestampToMs(c.lastMessageAt || c.updatedAt);
          });
          initializedChatNotifsRef.current = true;
        } else {
          list.forEach((c) => {
            const msgMs = timestampToMs(c.lastMessageAt || c.updatedAt);
            const prevMs = lastChatMsgTimeRef.current[c.id] || 0;
            if (
              msgMs > prevMs &&
              c.lastMessageSenderId &&
              c.lastMessageSenderId !== uid
            ) {
              lastChatMsgTimeRef.current[c.id] = msgMs;
              const isHidden =
                typeof document !== 'undefined' && document.visibilityState !== 'visible';
              if (isHidden || selectedChatIdRef.current !== c.id) {
                const senderLabel =
                  c.memberNames?.[c.lastMessageSenderId] ||
                  c.title ||
                  'yesaya message';
                void sendOSNotification({
                  title: senderLabel,
                  body: c.lastMessageText || 'Sent a new message on yesaya',
                  tag: `chat-${c.id}`,
                });
              }
            } else if (msgMs > prevMs) {
              lastChatMsgTimeRef.current[c.id] = msgMs;
            }
          });
        }

        // Automatically acknowledge delivery for incoming chats while online (WhatsApp double-grey tick)
        list.forEach((c) => {
          const msgMs = timestampToMs(c.lastMessageAt || c.updatedAt);
          if (
            c.lastMessageSenderId &&
            c.lastMessageSenderId !== uid &&
            c.lastMessageType !== 'none' &&
            !(c.lastMessageDeliveredTo || []).includes(uid)
          ) {
            const markKey = `${c.id}:${msgMs}:${c.lastMessageSenderId}`;
            if (!deliveredChatMarksRef.current.has(markKey)) {
              deliveredChatMarksRef.current.add(markKey);
              void updateDoc(doc(db, 'chats', c.id), {
                lastMessageDeliveredTo: arrayUnion(uid),
              }).catch(() => {
                deliveredChatMarksRef.current.delete(markKey);
              });
            }
          }
        });
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'chats', { rethrow: false });
      },
    );

    const unsubStatuses = onSnapshot(
      query(
        collection(db, 'statuses'),
        where('viewerUids', 'array-contains', uid),
        limit(100),
      ),
      (snap) => {
        const now = Date.now();
        const list: StatusItem[] = [];
        snap.forEach((d) => {
          const item = { id: d.id, ...(d.data() as Omit<StatusItem, 'id'>) };
          if (item.expiresAtMs > now) list.push(item);
        });
        list.sort((a, b) => timestampToMs(b.createdAt) - timestampToMs(a.createdAt));
        setStatuses(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'statuses', { rethrow: false });
      },
    );

    const unsubPresence = onSnapshot(
      query(
        collection(db, 'presence'),
        where('showOnlineStatus', '==', true),
        limit(150),
      ),
      (snap) => {
        const next: Record<string, UserPresence> = {};
        snap.forEach((d) => {
          const data = d.data() as UserPresence;
          if (data.userId) next[data.userId] = data;
        });
        setPresenceMap(next);
      },
      () => {},
    );

    // Scoped Discover Listings queries matching firestore.rules allow list predicate
    const listingBuckets: {
      pub: Map<string, DiscoverListing>;
      mine: Map<string, DiscoverListing>;
      links: Map<string, DiscoverListing>;
    } = {
      pub: new Map(),
      mine: new Map(),
      links: new Map(),
    };

    const emitMergedListings = () => {
      const merged = new Map<string, DiscoverListing>();
      listingBuckets.pub.forEach((v, k) => merged.set(k, v));
      listingBuckets.mine.forEach((v, k) => merged.set(k, v));
      listingBuckets.links.forEach((v, k) => merged.set(k, v));
      const arr = Array.from(merged.values());
      arr.sort(
        (a, b) =>
          timestampToMs(b.updatedAt || b.createdAt) -
          timestampToMs(a.updatedAt || a.createdAt),
      );
      setListings(arr);
    };

    const unsubPublicListings = onSnapshot(
      query(
        collection(db, 'discoverListings'),
        where('visibility', 'in', ['nearby', 'anywhere']),
        limit(100),
      ),
      (snap) => {
        listingBuckets.pub.clear();
        snap.forEach((d) => {
          listingBuckets.pub.set(d.id, {
            id: d.id,
            ...(d.data() as Omit<DiscoverListing, 'id'>),
          });
        });
        emitMergedListings();
      },
      () => {},
    );

    const unsubMineListings = onSnapshot(
      query(
        collection(db, 'discoverListings'),
        where('creatorId', '==', uid),
        limit(50),
      ),
      (snap) => {
        listingBuckets.mine.clear();
        snap.forEach((d) => {
          listingBuckets.mine.set(d.id, {
            id: d.id,
            ...(d.data() as Omit<DiscoverListing, 'id'>),
          });
        });
        emitMergedListings();
      },
      () => {},
    );

    const unsubLinkListings = onSnapshot(
      query(
        collection(db, 'discoverListings'),
        where('linkedUids', 'array-contains', uid),
        limit(50),
      ),
      (snap) => {
        listingBuckets.links.clear();
        snap.forEach((d) => {
          listingBuckets.links.set(d.id, {
            id: d.id,
            ...(d.data() as Omit<DiscoverListing, 'id'>),
          });
        });
        emitMergedListings();
      },
      () => {},
    );

    const unsubCalls = onSnapshot(
      query(
        collection(db, 'calls'),
        where('memberUids', 'array-contains', uid),
        limit(20),
      ),
      (snap) => {
        const list: CallSession[] = [];
        snap.forEach((d) =>
          list.push({ id: d.id, ...(d.data() as Omit<CallSession, 'id'>) }),
        );
        list.sort(
          (a, b) =>
            timestampToMs(b.updatedAt || b.createdAt) -
            timestampToMs(a.updatedAt || a.createdAt),
        );
        setCalls(list);

        list.forEach((c) => {
          if (
            c.status === 'ringing' &&
            c.calleeId === uid &&
            !seenCallNotifsRef.current.has(c.id)
          ) {
            seenCallNotifsRef.current.add(c.id);
            void sendOSNotification({
              title: `Incoming ${c.callType} call on yesaya`,
              body: `${toUsernameLabel(c.callerUsername)} is calling you now`,
              tag: `call-${c.id}`,
            });
          }
        });
      },
      () => {},
    );

    return () => {
      unsubRequests();
      unsubChats();
      unsubStatuses();
      unsubPresence();
      unsubPublicListings();
      unsubMineListings();
      unsubLinkListings();
      unsubCalls();
    };
  }, [authReady, uid, hasProfile]);

  const handleRunSemanticMatch = useCallback(
    (usersToMatch: UserProfile[], listingsToMatch: DiscoverListing[]) => {
      if (!profile || (profile.interests || []).length === 0) return;

      const userItems = usersToMatch
        .filter((u) => u.userId !== profile.userId && u.interests?.length > 0)
        .slice(0, 20)
        .map((u) => ({
          id: u.userId,
          title: toUsernameLabel(u.username),
          interests: u.interests,
          description: u.bio || '',
        }));

      const listingItems = listingsToMatch
        .filter((l) => l.status === 'open' && l.creatorId !== profile.userId)
        .slice(0, 20)
        .map((l) => ({
          id: l.id,
          title: l.title,
          interests: l.tags || [],
          description: `${l.lookingFor || ''} ${l.description || ''}`.trim(),
        }));

      const combined = [...userItems, ...listingItems];
      if (combined.length === 0) return;

      const signature = JSON.stringify({
        mine: profile.interests,
        ids: combined.map((c) => `${c.id}:${c.interests.join(',')}`),
      });
      if (signature === lastMatchSignatureRef.current) return;

      if (matchTimerRef.current) {
        window.clearTimeout(matchTimerRef.current);
      }

      matchTimerRef.current = window.setTimeout(async () => {
        lastMatchSignatureRef.current = signature;
        setMatchingAi(true);
        try {
          const resp = await fetch('/api/match-interests', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userInterests: profile.interests,
              candidates: combined,
            }),
          });
          if (!resp.ok) return;
          const data = (await resp.json()) as { matches?: SemanticMatchResult[] };
          if (!Array.isArray(data.matches)) return;
          const map: Record<string, SemanticMatchResult> = {};
          const notifiedKey = `yesaya_notified_matches_${profile.userId}`;
          let notifiedSet: Set<string>;
          try {
            const raw = localStorage.getItem(notifiedKey);
            notifiedSet = new Set(raw ? (JSON.parse(raw) as string[]) : []);
          } catch {
            notifiedSet = new Set();
          }
          let notifiedChanged = false;

          for (const m of data.matches) {
            map[m.id] = m;
            if (m.score >= 60 && !notifiedSet.has(m.id)) {
              const matchedListing = listingsToMatch.find((l) => l.id === m.id);
              if (matchedListing) {
                notifiedSet.add(m.id);
                notifiedChanged = true;
                void sendOSNotification({
                  title: `New AI match (${m.score}%) on yesaya`,
                  body: `${matchedListing.title} — ${m.reason || 'Matches your interests'}`,
                  tag: `match-${matchedListing.id}`,
                });
              }
            }
          }

          if (notifiedChanged) {
            try {
              localStorage.setItem(
                notifiedKey,
                JSON.stringify(Array.from(notifiedSet).slice(-80)),
              );
            } catch {
              // ignore storage quota
            }
          }

          setSemanticMatches(map);
        } catch {
          // Graceful fallback to exact interest matches
        } finally {
          setMatchingAi(false);
        }
      }, 750);
    },
    [profile],
  );

  const handleAddProfileInterest = async (interest: string) => {
    if (!profile) return;
    const clean = interest.trim().slice(0, 32);
    if (!clean) return;
    const existing = profile.interests || [];
    if (
      existing.length >= MAX_INTERESTS ||
      existing.some((i) => i.toLowerCase() === clean.toLowerCase())
    ) {
      return;
    }
    const nextInterests = [...existing, clean];
    const nextLower = nextInterests.map((i) => i.toLowerCase());
    await updateDoc(doc(db, 'users', profile.userId), {
      interests: nextInterests,
      interestsLower: nextLower,
      updatedAt: serverTimestamp(),
    });
  };

  const handleStartCall = async (
    targetUid: string,
    targetUsername: string,
    callType: CallMediaType,
  ) => {
    if (!profile || !targetUid || targetUid === profile.userId) return;
    const callId = `call_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const cleanTarget = cleanUsernameValue(targetUsername) || 'link';
    try {
      await setDoc(doc(db, 'calls', callId), {
        callerId: profile.userId,
        calleeId: targetUid,
        memberUids: [profile.userId, targetUid],
        callerUsername: profile.username,
        calleeUsername: cleanTarget,
        callType,
        status: 'ringing',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `calls/${callId}`, {
        rethrow: false,
      });
    }
  };

  const activeCall = useMemo(() => {
    const now = Date.now();
    return (
      calls.find((c) => {
        if (c.status === 'accepted') return true;
        if (c.status === 'ringing') {
          const ts = timestampToMs(c.createdAt || c.updatedAt);
          return ts === 0 || now - ts < 10 * 60 * 1000;
        }
        return false;
      }) || null
    );
  }, [calls]);

  const activeCallPartner = useMemo(() => {
    if (!activeCall || !profile) return null;
    const otherUid =
      activeCall.callerId === profile.userId ? activeCall.calleeId : activeCall.callerId;
    const rawUsername =
      activeCall.callerId === profile.userId
        ? activeCall.calleeUsername
        : activeCall.callerUsername;
    const saved = savedLinkNames[otherUid];
    const rel = linkRequests.find(
      (r) =>
        (r.fromUserId === otherUid || r.toUserId === otherUid) &&
        r.status === 'accepted',
    );
    const otherPhoto = rel
      ? rel.fromUserId === otherUid
        ? rel.fromPhotoData
        : rel.toPhotoData
      : undefined;

    return {
      uid: otherUid,
      displayName: saved || toUsernameLabel(rawUsername),
      photoData: otherPhoto,
    };
  }, [activeCall, profile, savedLinkNames, linkRequests]);

  const pendingRequestsCount = useMemo(
    () =>
      linkRequests.filter(
        (r) => r.toUserId === uid && r.status === 'pending',
      ).length,
    [linkRequests, uid],
  );

  const linkedCount = useMemo(
    () => linkRequests.filter((r) => r.status === 'accepted').length,
    [linkRequests],
  );

  const unreadStatusesCount = useMemo(
    () =>
      statuses.filter(
        (s) => s.userId !== uid && !s.viewedBy?.includes(uid || ''),
      ).length,
    [statuses, uid],
  );

  const unreadChatsCount = useMemo(() => {
    if (!uid) return 0;
    return chats.filter((c) => {
      if (activeTab === 'chats' && selectedChatId === c.id) return false;
      if (!c.lastMessageSenderId || c.lastMessageSenderId === uid || c.lastMessageType === 'none') {
        return false;
      }
      const explicitUnread = c.unreadCountBy?.[uid] ?? 0;
      const seenLast = (c.lastMessageSeenBy || []).includes(uid);
      const myReadMs = timestampToMs(c.readAtBy?.[uid]);
      const lastMsgMs = timestampToMs(c.lastMessageAt || c.updatedAt);
      return explicitUnread > 0 || (!seenLast && (!myReadMs || lastMsgMs > myReadMs));
    }).length;
  }, [chats, uid, activeTab, selectedChatId]);

  const toggleDarkMode = () => setDarkMode((prev) => !prev);

  // Loading Screen with magnetic copy & "From Skumo" anchored at the bottom middle
  if (!authReady || (firebaseUser && profileLoading)) {
    return (
      <div className="min-h-screen flex flex-col justify-between bg-[#F7F6F2] dark:bg-[#101416] text-[#182026] dark:text-[#EBF0F2] px-6 py-8">
        <div className="h-6" aria-hidden="true" />

        <div className="max-w-md mx-auto w-full flex flex-col items-center text-center gap-5">
          <div className="flex flex-col items-center gap-3">
            <YesayaLogo size={68} />
            <YesayaWordmark className="font-display text-3xl font-extrabold tracking-tight" />
            <p className="text-sm font-bold text-[#E55828]">Let&apos;s Link.</p>
          </div>

          <p className="text-sm text-[#5A6570] dark:text-[#9BA7AE] leading-relaxed">
            More than a social feed. Connect over shared ambitions, real-world activities, and career opportunities — matched intelligently by Skumo AI and kept private inside end-to-end encrypted chats and calls.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 w-full text-left">
            <div className="p-3 rounded-2xl bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035]">
              <Sparkles className="w-4 h-4 text-[#E55828] mb-1" />
              <div className="text-xs font-bold">Smart Matching</div>
              <div className="text-[11px] text-[#5A6570] dark:text-[#9BA7AE]">
                AI connects interests across wording
              </div>
            </div>
            <div className="p-3 rounded-2xl bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035]">
              <Briefcase className="w-4 h-4 text-[#E55828] mb-1" />
              <div className="text-xs font-bold">Real Opportunities</div>
              <div className="text-[11px] text-[#5A6570] dark:text-[#9BA7AE]">
                Jobs, helpers, partners &amp; meetups
              </div>
            </div>
            <div className="p-3 rounded-2xl bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035]">
              <ShieldCheck className="w-4 h-4 text-[#E55828] mb-1" />
              <div className="text-xs font-bold">Private by Design</div>
              <div className="text-[11px] text-[#5A6570] dark:text-[#9BA7AE]">
                End-to-end encrypted chats &amp; calls
              </div>
            </div>
          </div>

          <Loader2 className="w-6 h-6 animate-spin text-[#E55828] mt-1" />
        </div>

        <footer className="text-center pb-2">
          <p className="text-xs font-bold tracking-[0.2em] uppercase text-[#5A6570] dark:text-[#9BA7AE]">
            From Skumo
          </p>
        </footer>
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <AuthGate
        darkMode={darkMode}
        onToggleDarkMode={toggleDarkMode}
        invitedHandle={invitedHandle}
      />
    );
  }

  if (!profile) {
    return (
      <ProfileSetupModal
        firebaseUser={firebaseUser}
        existingProfile={null}
        isOnboarding={true}
        onSaved={(saved) => setProfile(saved)}
      />
    );
  }

  const notificationsGranted =
    typeof window !== 'undefined' &&
    'Notification' in window &&
    Notification.permission === 'granted';

  return (
    <>
      <AppShell
        activeTab={activeTab}
        onSelectTab={(tab) => {
          setActiveTab(tab);
          if (tab !== 'chats') {
            setSelectedChatId(null);
          }
        }}
        profile={profile}
        darkMode={darkMode}
        onToggleDarkMode={toggleDarkMode}
        pendingRequestsCount={pendingRequestsCount}
        unreadChatsCount={unreadChatsCount}
        activeStatusesCount={unreadStatusesCount}
        isOnline={isOnline}
        hideMobileBottomNav={activeTab === 'chats' && Boolean(selectedChatId)}
      >
        {activeTab === 'chats' && (
          <ChatsView
            currentUser={profile}
            chats={chats}
            linkRequests={linkRequests}
            savedLinkNames={savedLinkNames}
            presenceMap={presenceMap}
            viewerShowOnlineStatus={showOnlineStatus}
            onSaveLinkName={handleSaveLinkName}
            selectedChatId={selectedChatId}
            onSelectChat={setSelectedChatId}
            onGoToDiscover={() => setActiveTab('discover')}
            onStartCall={handleStartCall}
          />
        )}

        {activeTab === 'discover' && (
          <DiscoverView
            currentUser={profile}
            presenceMap={presenceMap}
            viewerShowOnlineStatus={showOnlineStatus}
            linkRequests={linkRequests}
            savedLinkNames={savedLinkNames}
            listings={listings}
            semanticMatches={semanticMatches}
            matchingAi={matchingAi}
            onRunSemanticMatch={handleRunSemanticMatch}
            onAddProfileInterest={handleAddProfileInterest}
            initialSearch={invitedHandle || ''}
            onOpenChat={(chatId) => {
              setSelectedChatId(chatId);
              setActiveTab('chats');
            }}
            onProfileLocationUpdated={(lat, lng) =>
              setProfile((prev) => (prev ? { ...prev, latitude: lat, longitude: lng } : prev))
            }
          />
        )}

        {activeTab === 'status' && (
          <StatusView
            currentUser={profile}
            statuses={statuses}
            linkRequests={linkRequests}
            savedLinkNames={savedLinkNames}
            chats={chats}
            onOpenChat={(chatId) => {
              setSelectedChatId(chatId);
              setActiveTab('chats');
            }}
          />
        )}

        {activeTab === 'profile' && (
          <ProfileView
            firebaseUser={firebaseUser}
            profile={profile}
            darkMode={darkMode}
            showOnlineStatus={showOnlineStatus}
            onToggleShowOnlineStatus={setShowOnlineStatus}
            onToggleDarkMode={toggleDarkMode}
            onEditProfile={() => setEditProfileOpen(true)}
            linkedCount={linkedCount}
            isAppInstalled={pwa.isInstalled}
            isIosSafari={pwa.isIosSafari}
            canPromptInstall={pwa.canPromptInstall}
            onInstallApp={pwa.promptInstall}
          />
        )}
      </AppShell>

      {activeCall && activeCallPartner && (
        <CallOverlay
          call={activeCall}
          currentUserId={profile.userId}
          otherDisplayName={activeCallPartner.displayName}
          otherPhotoData={activeCallPartner.photoData}
          onClose={() => {}}
        />
      )}

      {!activeCall && pwa.shouldShowDelayedBanner && (
        <InstallPromptBanner
          isIosSafari={pwa.isIosSafari}
          notificationsGranted={notificationsGranted}
          onInstall={pwa.promptInstall}
          onEnableNotifications={async () => {
            await requestAppNotificationPermission();
          }}
          onDismiss={pwa.dismissPrompt}
        />
      )}

      {editProfileOpen && (
        <ProfileSetupModal
          firebaseUser={firebaseUser}
          existingProfile={profile}
          isOnboarding={false}
          onClose={() => setEditProfileOpen(false)}
          onSaved={(saved) => setProfile(saved)}
        />
      )}
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <YesayaApp />
    </ErrorBoundary>
  );
}
