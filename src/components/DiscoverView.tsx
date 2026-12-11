import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  increment,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  Briefcase,
  Calendar,
  Check,
  Clock,
  Compass,
  Globe,
  Loader2,
  MapPin,
  MessageCircle,
  Plus,
  PlusCircle,
  Search,
  Send,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { openOrCreateDirectChat } from '../lib/chats';
import {
  formatRelativeTime,
  haversineDistanceKm,
  requestBrowserLocation,
} from '../lib/geo';
import { cleanUsernameValue, toUsernameLabel } from '../lib/identity';
import { formatPresenceStatus } from '../lib/presence';
import { notifyServerEventCreated } from '../lib/pwa';
import type { SavedLinkNamesMap } from '../lib/savedLinks';
import {
  MAX_INTERESTS,
  PRESET_INTERESTS,
  type DiscoverListing,
  type LinkRequest,
  type ListingKind,
  type ListingMode,
  type ListingSubtype,
  type ListingVisibility,
  type SemanticMatchResult,
  type UserPresence,
  type UserProfile,
} from '../types/yesaya';
import { Avatar } from './Avatar';
import { YesayaWordmark } from './YesayaLogo';

export type DiscoverMode = 'people' | 'activities' | 'setup';

interface DiscoverViewProps {
  currentUser: UserProfile;
  discoverableUsers: UserProfile[];
  loadingUsers: boolean;
  presenceMap?: Record<string, UserPresence>;
  viewerShowOnlineStatus?: boolean;
  linkRequests: LinkRequest[];
  savedLinkNames?: SavedLinkNamesMap;
  listings: DiscoverListing[];
  semanticMatches: Record<string, SemanticMatchResult>;
  matchingAi: boolean;
  onRunSemanticMatch: (users: UserProfile[], listings: DiscoverListing[]) => void;
  onAddProfileInterest: (interest: string) => Promise<void>;
  initialSearch?: string;
  initialMode?: DiscoverMode;
  onOpenChat: (chatId: string) => void;
  onProfileLocationUpdated?: (lat: number, lng: number) => void;
}

type PeopleSubTab = 'explore' | 'requests' | 'linked';
type ListingKindFilter = 'all' | 'activity' | 'opportunity';

const RADIUS_PRESETS = [5, 10, 25];

const SUBTYPE_OPTIONS: {
  value: ListingSubtype;
  kind: ListingKind;
  label: string;
  hint: string;
}[] = [
  {
    value: 'activity',
    kind: 'activity',
    label: 'Activity / Meetup',
    hint: 'Soccer match, chess game, run, coffee meetup',
  },
  {
    value: 'seminar',
    kind: 'activity',
    label: 'Seminar / Workshop',
    hint: 'Business seminar, tech talk, community class',
  },
  {
    value: 'hiring',
    kind: 'opportunity',
    label: 'Employer / Looking for Helper',
    hint: 'Hire help (e.g. house cleaner, tutor, assistant)',
  },
  {
    value: 'seeking_work',
    kind: 'opportunity',
    label: 'Looking for Work',
    hint: 'Offer your skills (e.g. work as an accountant)',
  },
  {
    value: 'partner',
    kind: 'opportunity',
    label: 'Partner / Collaborator',
    hint: 'Co-founder, business partner, study buddy',
  },
];

export const DiscoverView: React.FC<DiscoverViewProps> = ({
  currentUser,
  discoverableUsers,
  loadingUsers,
  presenceMap = {},
  viewerShowOnlineStatus = true,
  linkRequests,
  savedLinkNames = {},
  listings,
  semanticMatches,
  matchingAi,
  onRunSemanticMatch,
  onAddProfileInterest,
  initialSearch = '',
  initialMode,
  onOpenChat,
  onProfileLocationUpdated,
}) => {
  const [discoverMode, setDiscoverMode] = useState<DiscoverMode>(initialMode || 'people');
  const [peopleSubTab, setPeopleSubTab] = useState<PeopleSubTab>('explore');
  const [listingKindFilter, setListingKindFilter] = useState<ListingKindFilter>('all');

  const [searchQuery, setSearchQuery] = useState(initialSearch);
  const [radiusKm, setRadiusKm] = useState<number>(currentUser.searchRadiusKm || 10);
  const [anywhere, setAnywhere] = useState<boolean>(
    typeof currentUser.latitude !== 'number' || typeof currentUser.longitude !== 'number',
  );
  const [locUpdating, setLocUpdating] = useState(false);

  // Quick custom interest bar inside Discover
  const [quickInterest, setQuickInterest] = useState('');
  const [addingInterest, setAddingInterest] = useState(false);

  // Person Preview & Link modal
  const [previewUser, setPreviewUser] = useState<{
    user: UserProfile;
    shared: string[];
    aiMatch?: SemanticMatchResult;
    distanceKm: number | null;
  } | null>(null);
  const [targetUser, setTargetUser] = useState<UserProfile | null>(null);
  const [introMessage, setIntroMessage] = useState('');
  const [draftingAi, setDraftingAi] = useState(false);
  const [sendingRequest, setSendingRequest] = useState(false);

  // Activity/Opportunity Join modal
  const [joinTargetListing, setJoinTargetListing] = useState<DiscoverListing | null>(null);
  const [joinMessage, setJoinMessage] = useState('');
  const [joiningListing, setJoiningListing] = useState(false);

  // Set Up Listing Form
  const [setupKind, setSetupKind] = useState<ListingKind>('activity');
  const [setupSubtype, setSetupSubtype] = useState<ListingSubtype>('activity');
  const [setupTitle, setSetupTitle] = useState('');
  const [setupLookingFor, setSetupLookingFor] = useState('');
  const [setupDescription, setSetupDescription] = useState('');
  const [setupMode, setSetupMode] = useState<ListingMode>('physical');
  const [setupAreaName, setSetupAreaName] = useState(currentUser.locationName || '');
  const [setupVisibility, setSetupVisibility] = useState<ListingVisibility>('nearby');
  const [setupRadiusKm, setSetupRadiusKm] = useState<number>(currentUser.searchRadiusKm || 10);
  const [setupStartDate, setSetupStartDate] = useState('');
  const [setupStartTime, setSetupStartTime] = useState('');
  const [setupDeadlineDate, setSetupDeadlineDate] = useState('');
  const [setupTags, setSetupTags] = useState<string[]>([]);
  const [setupCustomTag, setSetupCustomTag] = useState('');
  const [creatingListing, setCreatingListing] = useState(false);
  const [setupSuccessMsg, setSetupSuccessMsg] = useState<string | null>(null);

  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  useEffect(() => {
    if (initialSearch) {
      setSearchQuery(initialSearch);
    }
  }, [initialSearch]);

  useEffect(() => {
    if (initialMode) {
      setDiscoverMode(initialMode);
    }
  }, [initialMode]);

  // Trigger AI matching when discoverable users or listings change
  useEffect(() => {
    if (discoverableUsers.length > 0 || listings.length > 0) {
      onRunSemanticMatch(discoverableUsers, listings);
    }
  }, [discoverableUsers, listings, onRunSemanticMatch]);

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

  const linkedUserIds = useMemo(
    () =>
      acceptedRequests.map((r) =>
        r.fromUserId === currentUser.userId ? r.toUserId : r.fromUserId,
      ),
    [acceptedRequests, currentUser.userId],
  );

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

    const enriched = discoverableUsers
      .filter((u) => u.userId !== currentUser.userId)
      .map((u) => {
        const shared = (u.interests || []).filter((i) =>
          currentInterestsLower.has(i.toLowerCase()),
        );
        const aiMatch = semanticMatches[u.userId];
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
        return { user: u, shared, aiMatch, distanceKm };
      })
      .filter(({ user: u, distanceKm }) => {
        if (!anywhere && hasMyCoords) {
          if (distanceKm === null || distanceKm > radiusKm) {
            return false;
          }
        }
        if (!q) return true;
        const matchesHandle = (u.username || '').toLowerCase().includes(q);
        const matchesLocation = (u.locationName || '').toLowerCase().includes(q);
        const matchesInterest = (u.interestsLower || []).some((i) => i.includes(q));
        const matchesBio = (u.bio || '').toLowerCase().includes(q);
        return matchesHandle || matchesLocation || matchesInterest || matchesBio;
      });

    return enriched.sort((a, b) => {
      const scoreA = a.shared.length * 40 + (a.aiMatch?.score || 0);
      const scoreB = b.shared.length * 40 + (b.aiMatch?.score || 0);
      if (scoreB !== scoreA) return scoreB - scoreA;
      if (a.distanceKm !== null && b.distanceKm !== null) {
        return a.distanceKm - b.distanceKm;
      }
      return (a.user.username || '').localeCompare(b.user.username || '');
    });
  }, [
    discoverableUsers,
    currentUser,
    currentInterestsLower,
    semanticMatches,
    anywhere,
    radiusKm,
    searchQuery,
  ]);

  const filteredListings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const hasMyCoords =
      typeof currentUser.latitude === 'number' &&
      typeof currentUser.longitude === 'number';

    const enriched = listings
      .filter((l) => l.status === 'open')
      .map((l) => {
        const sharedTags = (l.tags || []).filter((t) =>
          currentInterestsLower.has(t.toLowerCase()),
        );
        const aiMatch = semanticMatches[l.id];
        let distanceKm: number | null = null;
        if (
          hasMyCoords &&
          typeof l.latitude === 'number' &&
          typeof l.longitude === 'number'
        ) {
          distanceKm = haversineDistanceKm(
            currentUser.latitude!,
            currentUser.longitude!,
            l.latitude,
            l.longitude,
          );
        }
        return { listing: l, sharedTags, aiMatch, distanceKm };
      })
      .filter(({ listing: l, distanceKm }) => {
        if (listingKindFilter !== 'all' && l.kind !== listingKindFilter) {
          return false;
        }
        if (
          l.visibility === 'nearby' &&
          l.creatorId !== currentUser.userId &&
          hasMyCoords &&
          distanceKm !== null &&
          distanceKm > (l.radiusKm || 50)
        ) {
          return false;
        }
        if (!anywhere && l.mode === 'physical' && hasMyCoords) {
          if (distanceKm !== null && distanceKm > radiusKm) {
            return false;
          }
        }
        if (!q) return true;
        return (
          l.title.toLowerCase().includes(q) ||
          l.description.toLowerCase().includes(q) ||
          l.lookingFor.toLowerCase().includes(q) ||
          l.areaName.toLowerCase().includes(q) ||
          l.creatorUsername.toLowerCase().includes(q) ||
          (l.tagsLower || []).some((t) => t.includes(q))
        );
      });

    return enriched.sort((a, b) => {
      const scoreA = a.sharedTags.length * 40 + (a.aiMatch?.score || 0);
      const scoreB = b.sharedTags.length * 40 + (b.aiMatch?.score || 0);
      if (scoreB !== scoreA) return scoreB - scoreA;
      return (
        (b.listing.createdAt ? Number(b.listing.createdAt) || 0 : 0) -
        (a.listing.createdAt ? Number(a.listing.createdAt) || 0 : 0)
      );
    });
  }, [
    listings,
    currentUser.latitude,
    currentUser.longitude,
    currentUser.userId,
    currentInterestsLower,
    semanticMatches,
    listingKindFilter,
    anywhere,
    radiusKm,
    searchQuery,
  ]);

  const myListings = useMemo(
    () => listings.filter((l) => l.creatorId === currentUser.userId),
    [listings, currentUser.userId],
  );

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

  const handleQuickAddInterest = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = quickInterest.trim().slice(0, 32);
    if (!cleaned || addingInterest) return;
    if ((currentUser.interests || []).length >= MAX_INTERESTS) {
      setFeedbackError(`You can have up to ${MAX_INTERESTS} interests.`);
      return;
    }
    setAddingInterest(true);
    setFeedbackError(null);
    try {
      await onAddProfileInterest(cleaned);
      setQuickInterest('');
    } catch {
      setFeedbackError('Could not save interest.');
    } finally {
      setAddingInterest(false);
    }
  };

  const openDirectChatForPair = async (otherUid: string, otherName: string) => {
    setFeedbackError(null);
    try {
      const chatId = await openOrCreateDirectChat({
        currentUser,
        otherUid,
        otherName,
      });
      onOpenChat(chatId);
    } catch {
      setFeedbackError('Could not open direct chat.');
    }
  };

  const openLinkModal = (u: UserProfile, shared: string[]) => {
    const handle = toUsernameLabel(u.username);
    setTargetUser(u);
    setIntroMessage(
      shared.length > 0
        ? `Hey ${handle}! Looks like we're both into ${shared.slice(0, 2).join(' & ')}. Let's link on yesaya!`
        : `Hey ${handle}! Would love to link up on yesaya.`,
    );
  };

  const handleDraftIntroWithAi = async (contextPrompt?: string) => {
    if (draftingAi) return;
    setDraftingAi(true);
    try {
      const prompt =
        contextPrompt ||
        (() => {
          if (!targetUser) return '';
          const shared = (targetUser.interests || []).filter((i) =>
            currentInterestsLower.has(i.toLowerCase()),
          );
          const targetHandle = toUsernameLabel(targetUser.username);
          return `Write one short, friendly, natural 1-2 sentence intro message (under 220 characters, no quotes, no hashtags) to send to ${targetHandle}. Their bio: "${targetUser.bio || 'not set'}". Shared interests: ${shared.join(', ') || 'none listed'}.`;
        })();
      if (!prompt) return;

      const response = await fetch('/api/skumo-ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [{ role: 'user', text: prompt }],
          userContext: {
            displayName: toUsernameLabel(currentUser.username),
            username: currentUser.username,
            interests: currentUser.interests,
          },
        }),
      });
      if (!response.ok || !response.body) return;
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let assembled = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          try {
            const parsed = JSON.parse(line.slice(6).trim()) as { text?: string };
            if (parsed.text) {
              assembled += parsed.text;
              if (joinTargetListing) {
                setJoinMessage(assembled.slice(0, 500));
              } else {
                setIntroMessage(assembled.slice(0, 500));
              }
            }
          } catch {
            // ignore partial
          }
        }
      }
    } finally {
      setDraftingAi(false);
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
        fromDisplayName: currentUser.username,
        toUsername: targetUser.username,
        toDisplayName: targetUser.username,
        sharedInterests,
        introMessage: message,
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (currentUser.photoData) payload.fromPhotoData = currentUser.photoData;
      if (targetUser.photoData) payload.toPhotoData = targetUser.photoData;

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

  const openJoinListingModal = (listing: DiscoverListing) => {
    const creatorHandle = toUsernameLabel(listing.creatorUsername);
    const kindWord = listing.kind === 'opportunity' ? 'opportunity' : 'activity';
    setJoinTargetListing(listing);
    setJoinMessage(
      `Hi ${creatorHandle}! I saw your ${kindWord} "${listing.title}" on yesaya and I'd love to join and connect about it.`,
    );
  };

  const handleConfirmJoinListing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinTargetListing || joiningListing) return;
    const message = joinMessage.trim();
    if (!message || message.length > 500) {
      setFeedbackError('Please enter a short message (1–500 characters).');
      return;
    }

    const listing = joinTargetListing;
    const rel = requestByOtherUid.get(listing.creatorId);
    const isLinked = rel?.status === 'accepted';
    const creatorHandle = toUsernameLabel(listing.creatorUsername);

    setJoiningListing(true);
    setFeedbackError(null);
    try {
      if (isLinked) {
        const chatId = await openOrCreateDirectChat({
          currentUser,
          otherUid: listing.creatorId,
          otherName: creatorHandle,
        });
        const [uid1, uid2] = [currentUser.userId, listing.creatorId].sort();
        const msgId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const batch = writeBatch(db);
        batch.set(doc(db, 'chats', chatId, 'messages', msgId), {
          chatId,
          senderId: currentUser.userId,
          senderName: toUsernameLabel(currentUser.username),
          memberUids: [uid1, uid2],
          messageType: 'text',
          text: message,
          deliveredTo: [],
          seenBy: [currentUser.userId],
          createdAt: serverTimestamp(),
        });
        batch.update(doc(db, 'chats', chatId), {
          lastMessageText: message.slice(0, 480),
          lastMessageType: 'text',
          lastMessageSenderId: currentUser.userId,
          lastMessageAt: serverTimestamp(),
          lastMessageDeliveredTo: [],
          lastMessageSeenBy: [currentUser.userId],
          [`unreadCountBy.${listing.creatorId}`]: increment(1),
          [`readAtBy.${currentUser.userId}`]: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.update(doc(db, 'discoverListings', listing.id), {
          joinRequestCount: increment(1),
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
        setJoinTargetListing(null);
        setJoinMessage('');
        onOpenChat(chatId);
      } else if (rel?.status === 'pending' && rel.toUserId === currentUser.userId) {
        // Creator already sent us a request — accept and open chat!
        await handleRespondToRequest(rel, 'accepted');
        await updateDoc(doc(db, 'discoverListings', listing.id), {
          joinRequestCount: increment(1),
          updatedAt: serverTimestamp(),
        }).catch(() => {});
        const chatId = await openOrCreateDirectChat({
          currentUser,
          otherUid: listing.creatorId,
          otherName: creatorHandle,
        });
        setJoinTargetListing(null);
        setJoinMessage('');
        onOpenChat(chatId);
      } else {
        // Send tailored Link Request to listing creator
        const requestId = `${currentUser.userId}_${listing.creatorId}`;
        const sharedInterests = (listing.tags || []).filter((t) =>
          currentInterestsLower.has(t.toLowerCase()),
        );
        const batch = writeBatch(db);
        const payload: Record<string, unknown> = {
          fromUserId: currentUser.userId,
          toUserId: listing.creatorId,
          memberUids: [currentUser.userId, listing.creatorId],
          fromUsername: currentUser.username,
          fromDisplayName: currentUser.username,
          toUsername: listing.creatorUsername,
          toDisplayName: listing.creatorUsername,
          sharedInterests,
          introMessage: message,
          status: 'pending',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (currentUser.photoData) payload.fromPhotoData = currentUser.photoData;
        if (listing.creatorPhotoData) payload.toPhotoData = listing.creatorPhotoData;

        batch.set(doc(db, 'linkRequests', requestId), payload);
        batch.update(doc(db, 'discoverListings', listing.id), {
          joinRequestCount: increment(1),
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
        setJoinTargetListing(null);
        setJoinMessage('');
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `discoverListings/${listing.id}`, {
        rethrow: false,
      });
      setFeedbackError('Could not complete join request. Please try again.');
    } finally {
      setJoiningListing(false);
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
        let chatExists = false;
        try {
          const existingChat = await getDoc(chatRef);
          chatExists = existingChat.exists();
        } catch {
          chatExists = false;
        }

        const batch = writeBatch(db);
        batch.update(doc(db, 'linkRequests', req.id), {
          status: 'accepted',
          updatedAt: serverTimestamp(),
        });

        if (!chatExists) {
          batch.set(chatRef, {
            type: 'direct',
            title: '',
            description: '',
            memberUids: [uid1, uid2],
            adminUids: [uid1, uid2],
            memberNames: {
              [req.fromUserId]: toUsernameLabel(req.fromUsername, req.fromDisplayName),
              [req.toUserId]: toUsernameLabel(req.toUsername, req.toDisplayName),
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
        try {
          await batch.commit();
        } catch {
          await updateDoc(doc(db, 'linkRequests', req.id), {
            status: 'accepted',
            updatedAt: serverTimestamp(),
          });
        }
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

  const handleToggleSetupTag = (tag: string) => {
    const clean = tag.trim();
    if (!clean) return;
    if (setupTags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setSetupTags(setupTags.filter((t) => t.toLowerCase() !== clean.toLowerCase()));
    } else if (setupTags.length < 12) {
      setSetupTags([...setupTags, clean]);
    }
  };

  const handleAddSetupCustomTag = () => {
    const clean = setupCustomTag.trim().slice(0, 32);
    if (!clean) return;
    if (
      setupTags.length < 12 &&
      !setupTags.some((t) => t.toLowerCase() === clean.toLowerCase())
    ) {
      setSetupTags([...setupTags, clean]);
    }
    setSetupCustomTag('');
  };

  const handleCreateListing = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = setupTitle.trim();
    const desc = setupDescription.trim();
    if (title.length < 3 || !desc) {
      setFeedbackError('Please add a clear title and description.');
      return;
    }

    setCreatingListing(true);
    setFeedbackError(null);
    setSetupSuccessMsg(null);
    try {
      const listingId = `lst_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const selectedPreset = SUBTYPE_OPTIONS.find((s) => s.value === setupSubtype);
      const tags = setupTags.slice(0, 12);
      const payload: Record<string, unknown> = {
        kind: setupKind,
        listingSubtype: setupSubtype,
        creatorId: currentUser.userId,
        creatorUsername: currentUser.username,
        title: title.slice(0, 120),
        description: desc.slice(0, 1000),
        lookingFor: setupLookingFor.trim().slice(0, 180),
        category: selectedPreset?.label || (setupKind === 'opportunity' ? 'Opportunity' : 'Activity'),
        tags,
        tagsLower: tags.map((t) => t.toLowerCase()),
        mode: setupMode,
        areaName:
          setupMode === 'online'
            ? 'Online / Remote'
            : (setupAreaName.trim() || currentUser.locationName || 'Nearby').slice(0, 120),
        visibility: setupVisibility,
        radiusKm: Math.min(500, Math.max(1, Math.round(setupRadiusKm))),
        linkedUids: setupVisibility === 'links' ? linkedUserIds.slice(0, 100) : [],
        startDate: setupStartDate.trim().slice(0, 20),
        startTime: setupKind === 'activity' ? setupStartTime.trim().slice(0, 20) : '',
        deadlineDate: setupKind === 'opportunity' ? setupDeadlineDate.trim().slice(0, 20) : '',
        status: 'open',
        joinRequestCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (currentUser.photoData) payload.creatorPhotoData = currentUser.photoData;
      if (typeof currentUser.latitude === 'number') payload.latitude = currentUser.latitude;
      if (typeof currentUser.longitude === 'number') payload.longitude = currentUser.longitude;

      await setDoc(doc(db, 'discoverListings', listingId), payload);
      if (setupVisibility !== 'links') {
        void notifyServerEventCreated({
          id: listingId,
          title: payload.title as string,
          kind: setupKind,
          category: payload.category as string,
          creatorId: currentUser.userId,
          creatorUsername: currentUser.username,
          areaName: payload.areaName as string,
          tags,
          lookingFor: payload.lookingFor as string,
        });
      }
      setSetupTitle('');
      setSetupLookingFor('');
      setSetupDescription('');
      setSetupStartDate('');
      setSetupStartTime('');
      setSetupDeadlineDate('');
      setSetupTags([]);
      setSetupSuccessMsg(
        setupKind === 'opportunity'
          ? 'Opportunity posted! People who match will see it right away.'
          : 'Activity posted! People can now tap Join to link and chat with you.',
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'discoverListings', {
        rethrow: false,
      });
      setFeedbackError('Could not publish listing. Please check details and try again.');
    } finally {
      setCreatingListing(false);
    }
  };

  const handleToggleListingStatus = async (listing: DiscoverListing) => {
    const nextStatus = listing.status === 'open' ? 'closed' : 'open';
    try {
      await updateDoc(doc(db, 'discoverListings', listing.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
    } catch {
      setFeedbackError('Could not update listing status.');
    }
  };

  const handleDeleteListing = async (listingId: string) => {
    try {
      await deleteDoc(doc(db, 'discoverListings', listingId));
    } catch {
      setFeedbackError('Could not delete listing.');
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Compact Header & Single-Row 3-Option Switcher */}
      <header className="shrink-0 px-3 sm:px-6 py-2.5 sm:py-3 bg-white/95 dark:bg-[#171D20]/95 backdrop-blur-md border-b border-[#E4DFD6] dark:border-[#263035]">
        <div className="max-w-6xl mx-auto space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex items-baseline gap-2.5 flex-wrap">
              <h1 className="font-display text-lg sm:text-xl font-extrabold tracking-tight">
                Discover
              </h1>
              <p className="text-[11px] sm:text-xs text-[#5A6570] dark:text-[#9BA7AE] truncate">
                Meet people who share your goals, join local activities, or post opportunities on{' '}
                <YesayaWordmark />
              </p>
            </div>

            {matchingAi && (
              <div className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#A83814] dark:text-[#F4A184] shrink-0">
                <Loader2 className="w-3 h-3 animate-spin" />
                <span className="hidden sm:inline">Skumo AI matching...</span>
              </div>
            )}
          </div>

          {/* 3 Cards on Same Horizontal Row */}
          <div className="grid grid-cols-3 gap-1.5 sm:gap-2.5">
            {(
              [
                {
                  id: 'people',
                  label: 'Search for People',
                  icon: Users,
                  badge: incomingPending.length > 0 ? incomingPending.length : undefined,
                },
                {
                  id: 'activities',
                  label: 'Find An Activity or Opportunity',
                  icon: Briefcase,
                  badge: undefined,
                },
                {
                  id: 'setup',
                  label: 'Set up An Activity or Opportunity',
                  icon: PlusCircle,
                  badge: undefined,
                },
              ] as const
            ).map((opt) => {
              const active = discoverMode === opt.id;
              const Icon = opt.icon;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDiscoverMode(opt.id)}
                  className={`relative px-2 py-2 sm:px-3 sm:py-2.5 rounded-xl border text-center transition-all cursor-pointer flex flex-col items-center justify-center gap-1.5 min-h-[68px] sm:min-h-[70px] ${
                    active
                      ? 'solar-gradient text-white border-transparent shadow-xs'
                      : 'bg-[#F7F6F2] dark:bg-[#101416] border-[#E4DFD6] dark:border-[#263035] text-[#182026] dark:text-[#EBF0F2] hover:border-[#E55828]/50'
                  }`}
                >
                  {opt.badge !== undefined && (
                    <span
                      className={`absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 rounded-full text-[9px] font-mono tabular-nums font-bold flex items-center justify-center ${
                        active
                          ? 'bg-white text-[#E55828]'
                          : 'bg-[#E55828] text-white'
                      }`}
                    >
                      {opt.badge}
                    </span>
                  )}
                  <div
                    className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                      active
                        ? 'bg-white/20 text-white'
                        : 'bg-[#FCE3D7] dark:bg-[#3A2117] text-[#E55828]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  </div>
                  <span className="font-display font-bold text-[10px] sm:text-xs leading-tight text-balance">
                    {opt.label}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Compact Search & Smaller Toggle Controls (People + Activities modes) */}
          {discoverMode !== 'setup' && (
            <div className="space-y-1.5">
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
                <div className="relative flex-1 min-w-[160px]">
                  <Search className="w-3.5 h-3.5 text-[#5A6570] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      discoverMode === 'people'
                        ? 'Search @username, interest, or city...'
                        : 'Search soccer, seminar, accountant, cleaner...'
                    }
                    className="w-full h-8 pl-8 pr-7 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-xs focus:outline-none focus:border-[#E55828]"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[#5A6570] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-1.5 w-full sm:w-auto justify-between sm:justify-end">
                  <button
                    type="button"
                    onClick={() => setAnywhere((prev) => !prev)}
                    className={`h-8 px-2.5 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1 border transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                      anywhere
                        ? 'solar-gradient text-white border-transparent'
                        : 'bg-[#F7F6F2] dark:bg-[#101416] border-[#E4DFD6] dark:border-[#263035] text-[#5A6570] dark:text-[#9BA7AE]'
                    }`}
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span>{anywhere ? 'Anywhere' : `${radiusKm} km`}</span>
                  </button>

                  {discoverMode === 'people' && (
                    <div className="flex items-center gap-0.5 p-0.5 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035]">
                      {(
                        [
                          { id: 'explore', label: 'Explore' },
                          { id: 'requests', label: 'Requests', count: incomingPending.length },
                          { id: 'linked', label: 'Links', count: acceptedRequests.length },
                        ] as const
                      ).map((tab) => {
                        const active = peopleSubTab === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setPeopleSubTab(tab.id)}
                            className={`px-2 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors ${
                              active
                                ? 'bg-white dark:bg-[#171D20] text-[#E55828] shadow-2xs'
                                : 'text-[#5A6570] dark:text-[#9BA7AE]'
                            }`}
                          >
                            <span>{tab.label}</span>
                            {'count' in tab && tab.count !== undefined && tab.count > 0 && (
                              <span className="px-1 rounded-full text-[9px] font-mono tabular-nums bg-[#FCE3D7] text-[#A83814] dark:bg-[#3A2117] dark:text-[#F4A184]">
                                {tab.count}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {discoverMode === 'activities' && (
                    <div className="flex items-center gap-0.5 p-0.5 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035]">
                      {(
                        [
                          { id: 'all', label: 'All' },
                          { id: 'activity', label: 'Activities' },
                          { id: 'opportunity', label: 'Jobs / Opps' },
                        ] as const
                      ).map((f) => {
                        const active = listingKindFilter === f.id;
                        return (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => setListingKindFilter(f.id)}
                            className={`px-2 py-1 rounded-lg text-[11px] font-bold cursor-pointer whitespace-nowrap transition-colors ${
                              active
                                ? 'bg-white dark:bg-[#171D20] text-[#E55828] shadow-2xs'
                                : 'text-[#5A6570] dark:text-[#9BA7AE]'
                            }`}
                          >
                            {f.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {!anywhere && (
                <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-1">
                  {typeof currentUser.latitude !== 'number' ? (
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#5A6570] dark:text-[#9BA7AE]">
                      <span>Location needed for distance filter:</span>
                      <button
                        type="button"
                        onClick={handleEnableLocation}
                        disabled={locUpdating}
                        className="px-2.5 py-1 rounded-lg bg-[#FCE3D7] dark:bg-[#3A2117] text-[#A83814] dark:text-[#F4A184] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        {locUpdating ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <MapPin className="w-3 h-3" />
                        )}
                        <span>Use My Location</span>
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-2.5 flex-1 min-w-0">
                        <MapPin className="w-3.5 h-3.5 text-[#E55828] shrink-0" />
                        <input
                          type="range"
                          min={1}
                          max={100}
                          value={radiusKm}
                          onChange={(e) => setRadiusKm(Number(e.target.value))}
                          aria-label="Distance radius in kilometers"
                          className="flex-1 min-w-[120px] h-1.5 accent-[#E55828] cursor-pointer"
                        />
                        <span className="text-[11px] font-mono tabular-nums font-bold text-[#E55828] w-12 text-right shrink-0">
                          {radiusKm} km
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {RADIUS_PRESETS.map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setRadiusKm(preset)}
                            className={`px-2.5 py-1 rounded-lg text-[10.5px] font-mono tabular-nums font-semibold cursor-pointer whitespace-nowrap ${
                              radiusKm === preset
                                ? 'bg-[#FCE3D7] text-[#A83814] dark:bg-[#3A2117] dark:text-[#F4A184]'
                                : 'bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-[#5A6570] dark:text-[#9BA7AE]'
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
      </header>

      {/* Main Content — Maximum Vertical Space for Scannable Feed */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-6 py-2.5 sm:py-3.5">
        <div className="max-w-6xl mx-auto space-y-2.5">
          {feedbackError && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-3">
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

          {/* Slim 1-Row Quick Interest Adder (People Explore & Activities) */}
          {discoverMode !== 'setup' && !(discoverMode === 'people' && peopleSubTab !== 'explore') && (
            <section className="bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-xl px-3 py-1.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="min-w-0 flex-1 flex items-center gap-1.5 text-[11px] text-[#5A6570] dark:text-[#9BA7AE]">
                <Sparkles className="w-3.5 h-3.5 text-[#E55828] shrink-0" />
                <span className="font-semibold text-[#182026] dark:text-[#EBF0F2] shrink-0">
                  Interests:
                </span>
                <span className="truncate">
                  {currentUser.interests?.length
                    ? currentUser.interests.join(' · ')
                    : 'Add an interest so Skumo AI matches you with relevant people & jobs'}
                </span>
              </div>

              <form onSubmit={handleQuickAddInterest} className="flex items-center gap-1.5 shrink-0">
                <input
                  type="text"
                  maxLength={32}
                  value={quickInterest}
                  onChange={(e) => setQuickInterest(e.target.value)}
                  placeholder="Add interest (e.g. Auditing)"
                  className="flex-1 sm:w-44 h-7 px-2.5 rounded-lg bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-[11px] focus:outline-none focus:border-[#E55828]"
                />
                <button
                  type="submit"
                  disabled={!quickInterest.trim() || addingInterest}
                  className="h-7 px-2.5 rounded-lg solar-gradient text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50 shrink-0"
                >
                  {addingInterest ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Plus className="w-3 h-3" />
                  )}
                  <span>Add</span>
                </button>
              </form>
            </section>
          )}

          {/* MODE 1: SEARCH FOR PEOPLE */}
          {discoverMode === 'people' && peopleSubTab === 'explore' && (
            <>
              {loadingUsers ? (
                <div className="py-12 flex flex-col items-center justify-center gap-2.5 text-[#5A6570] dark:text-[#9BA7AE]">
                  <Loader2 className="w-5 h-5 animate-spin text-[#E55828]" />
                  <span className="text-xs">Loading people on <YesayaWordmark />...</span>
                </div>
              ) : filteredExploreUsers.length === 0 ? (
                <div className="bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-2xl p-8 text-center space-y-2.5">
                  <div className="w-10 h-10 rounded-xl bg-[#FCE3D7] dark:bg-[#3A2117] text-[#E55828] flex items-center justify-center mx-auto">
                    <Compass className="w-5 h-5" />
                  </div>
                  <h2 className="font-display text-base font-bold">No matching profiles yet</h2>
                  <p className="text-xs text-[#5A6570] dark:text-[#9BA7AE] max-w-md mx-auto">
                    Try widening your distance or switching to Anywhere to browse everyone on{' '}
                    <YesayaWordmark />.
                  </p>
                  {!anywhere && (
                    <button
                      type="button"
                      onClick={() => setAnywhere(true)}
                      className="px-3.5 py-1.5 rounded-xl solar-gradient text-white text-xs font-bold cursor-pointer"
                    >
                      Search Anywhere
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between px-1 text-[11px] text-[#5A6570] dark:text-[#9BA7AE]">
                    <span>
                      <strong className="font-mono tabular-nums text-[#182026] dark:text-[#EBF0F2]">
                        {filteredExploreUsers.length}
                      </strong>{' '}
                      {filteredExploreUsers.length === 1 ? 'person' : 'people'} ready to connect
                    </span>
                    <span>Tap anyone to view profile &amp; interests</span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
                    {filteredExploreUsers.map(({ user: u, shared, aiMatch, distanceKm }) => {
                      const rel = requestByOtherUid.get(u.userId);
                      const isLinked = rel?.status === 'accepted';
                      const isPendingOutgoing =
                        rel?.status === 'pending' && rel.fromUserId === currentUser.userId;
                      const isPendingIncoming =
                        rel?.status === 'pending' && rel.toUserId === currentUser.userId;
                      const presence = formatPresenceStatus(
                        presenceMap[u.userId],
                        u.updatedAt || u.createdAt,
                        viewerShowOnlineStatus,
                        u.showOnlineStatus !== false,
                      );
                      const savedName = savedLinkNames[u.userId];

                      return (
                        <article
                          key={u.userId}
                          className="bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] hover:border-[#E55828]/45 rounded-2xl px-3 py-2.5 flex items-center gap-3 transition-colors"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewUser({ user: u, shared, aiMatch, distanceKm })
                            }
                            className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                          >
                            <div className="relative shrink-0">
                              <Avatar
                                photoData={u.photoData}
                                name={savedName || cleanUsernameValue(u.username) || 'y'}
                                size="md"
                              />
                              {presence?.isOnline && (
                                <span
                                  title="Online"
                                  className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#171D20]"
                                />
                              )}
                            </div>

                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <h3 className="font-mono font-bold text-sm truncate text-[#182026] dark:text-[#EBF0F2]">
                                  {savedName || toUsernameLabel(u.username)}
                                </h3>
                                {distanceKm !== null && (
                                  <span className="text-[11px] font-mono tabular-nums text-[#E55828] font-semibold shrink-0">
                                    · {distanceKm < 1 ? '<1 km' : `${Math.round(distanceKm)} km`}
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-1.5 text-[11px] text-[#5A6570] dark:text-[#9BA7AE] truncate">
                                {presence && (
                                  <span
                                    className={
                                      presence.isOnline
                                        ? 'text-emerald-600 dark:text-emerald-400 font-semibold shrink-0'
                                        : 'shrink-0'
                                    }
                                  >
                                    {presence.label}
                                  </span>
                                )}
                                {presence && (u.locationName || shared.length > 0 || (aiMatch && aiMatch.score >= 45)) && (
                                  <span aria-hidden="true">·</span>
                                )}
                                {shared.length > 0 ? (
                                  <span className="text-[#B5411B] dark:text-[#F4A184] font-semibold truncate">
                                    {shared.length} shared: {shared.slice(0, 2).join(', ')}
                                  </span>
                                ) : aiMatch && aiMatch.score >= 45 ? (
                                  <span className="text-[#B5411B] dark:text-[#F4A184] font-semibold truncate">
                                    {aiMatch.score}% AI match
                                  </span>
                                ) : u.locationName ? (
                                  <span className="truncate">{u.locationName}</span>
                                ) : null}
                              </div>

                              {(u.bio || (u.interests && u.interests.length > 0)) && (
                                <p className="text-[11px] text-[#5A6570] dark:text-[#9BA7AE] truncate">
                                  {u.bio
                                    ? u.bio
                                    : u.interests.slice(0, 4).join(' · ')}
                                </p>
                              )}
                            </div>
                          </button>

                          <div className="shrink-0">
                            {isLinked ? (
                              <button
                                type="button"
                                onClick={() =>
                                  openDirectChatForPair(u.userId, toUsernameLabel(u.username))
                                }
                                className="min-h-[34px] px-2.5 py-1 rounded-xl bg-[#FCE3D7] dark:bg-[#3A2117] text-[#A83814] dark:text-[#F4A184] text-[11px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                <MessageCircle className="w-3.5 h-3.5" />
                                <span>Chat</span>
                              </button>
                            ) : isPendingOutgoing ? (
                              <span className="px-2.5 py-1 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-[11px] font-semibold text-[#5A6570] dark:text-[#9BA7AE] whitespace-nowrap">
                                Requested
                              </span>
                            ) : isPendingIncoming && rel ? (
                              <button
                                type="button"
                                onClick={() => handleRespondToRequest(rel, 'accepted')}
                                disabled={busyActionId === rel.id}
                                className="min-h-[34px] px-2.5 py-1 rounded-xl solar-gradient text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>Accept</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openLinkModal(u, shared)}
                                className="min-h-[34px] px-2.5 py-1 rounded-xl solar-gradient text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap"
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
                </div>
              )}
            </>
          )}

          {discoverMode === 'people' && peopleSubTab === 'requests' && (
            <div className="space-y-6">
              <section className="space-y-3">
                <h2 className="font-display text-sm font-bold text-[#5A6570] dark:text-[#9BA7AE]">
                  Incoming Requests ({incomingPending.length})
                </h2>
                {incomingPending.length === 0 ? (
                  <div className="bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-2xl p-6 text-sm text-[#5A6570] dark:text-[#9BA7AE]">
                    No pending incoming Link requests right now.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {incomingPending.map((req) => (
                      <div
                        key={req.id}
                        className="bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-3xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                      >
                        <div className="flex items-start gap-3.5 min-w-0">
                          <Avatar
                            photoData={req.fromPhotoData}
                            name={cleanUsernameValue(req.fromUsername) || 'y'}
                            size="md"
                          />
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-x-2">
                              <span className="font-mono font-bold text-sm">
                                {toUsernameLabel(req.fromUsername, req.fromDisplayName)}
                              </span>
                              <span className="text-xs text-[#5A6570] dark:text-[#9BA7AE]">
                                · {formatRelativeTime(req.createdAt)}
                              </span>
                            </div>
                            <p className="text-sm text-[#394248] dark:text-[#CBD3D7]">
                              {req.introMessage}
                            </p>
                            {req.sharedInterests && req.sharedInterests.length > 0 && (
                              <div className="text-xs text-[#E55828] font-semibold">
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
                            className="min-h-[40px] px-4 py-2 rounded-xl border border-[#E4DFD6] dark:border-[#263035] text-xs font-semibold cursor-pointer"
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
                            <span>Accept &amp; Chat</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="space-y-3">
                <h2 className="font-display text-sm font-bold text-[#5A6570] dark:text-[#9BA7AE]">
                  Sent Requests ({outgoingPending.length})
                </h2>
                {outgoingPending.length === 0 ? (
                  <div className="bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-2xl p-6 text-sm text-[#5A6570] dark:text-[#9BA7AE]">
                    No pending sent requests.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {outgoingPending.map((req) => (
                      <div
                        key={req.id}
                        className="bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-3xl p-4 flex items-center justify-between gap-4"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <Avatar
                            photoData={req.toPhotoData}
                            name={cleanUsernameValue(req.toUsername) || 'y'}
                            size="md"
                          />
                          <div className="min-w-0">
                            <div className="font-mono font-bold text-sm truncate">
                              {toUsernameLabel(req.toUsername, req.toDisplayName)}
                            </div>
                            <div className="text-xs text-[#5A6570] dark:text-[#9BA7AE] truncate">
                              Sent {formatRelativeTime(req.createdAt)}
                            </div>
                          </div>
                        </div>
                        <span className="px-3 py-1 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-xs font-semibold text-[#5A6570] dark:text-[#9BA7AE] shrink-0">
                          Requested
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {discoverMode === 'people' && peopleSubTab === 'linked' && (
            <div className="space-y-3">
              {acceptedRequests.length === 0 ? (
                <div className="bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-3xl p-10 text-center space-y-3">
                  <div className="w-12 h-12 rounded-2xl bg-[#FCE3D7] dark:bg-[#3A2117] text-[#E55828] flex items-center justify-center mx-auto">
                    <Users className="w-6 h-6" />
                  </div>
                  <h2 className="font-display text-lg font-bold">No links yet</h2>
                  <p className="text-sm text-[#5A6570] dark:text-[#9BA7AE] max-w-md mx-auto">
                    Explore people or join an activity to start chatting.
                  </p>
                  <button
                    type="button"
                    onClick={() => setPeopleSubTab('explore')}
                    className="px-4 py-2 rounded-xl solar-gradient text-white text-xs font-bold cursor-pointer"
                  >
                    Browse People
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {acceptedRequests.map((req) => {
                    const isSender = req.fromUserId === currentUser.userId;
                    const otherUid = isSender ? req.toUserId : req.fromUserId;
                    const otherUsername = isSender ? req.toUsername : req.fromUsername;
                    const otherHandle = toUsernameLabel(
                      otherUsername,
                      isSender ? req.toDisplayName : req.fromDisplayName,
                    );
                    const savedName = savedLinkNames[otherUid];
                    const otherPhoto = isSender ? req.toPhotoData : req.fromPhotoData;
                    const targetProfile = discoverableUsers.find((u) => u.userId === otherUid);
                    const presence = formatPresenceStatus(
                      presenceMap[otherUid],
                      targetProfile?.updatedAt || req.updatedAt || req.createdAt,
                      viewerShowOnlineStatus,
                      targetProfile ? targetProfile.showOnlineStatus !== false : true,
                    );

                    return (
                      <div
                        key={req.id}
                        className="bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-3xl p-4 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="relative shrink-0">
                            <Avatar
                              photoData={otherPhoto}
                              name={savedName || cleanUsernameValue(otherUsername) || 'y'}
                              size="md"
                            />
                            {presence?.isOnline && (
                              <span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#171D20]" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div
                              className={`${
                                savedName ? 'font-display' : 'font-mono'
                              } font-bold text-sm truncate flex items-center gap-1.5`}
                            >
                              <span className="truncate">{savedName || otherHandle}</span>
                              <UserCheck className="w-3.5 h-3.5 text-[#E55828] shrink-0" />
                            </div>
                            <div className="text-xs text-[#5A6570] dark:text-[#9BA7AE] truncate flex items-center gap-1">
                              <span className="font-mono">
                                {savedName ? otherHandle : 'Linked'}
                              </span>
                              {presence && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span
                                    className={
                                      presence.isOnline
                                        ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                        : ''
                                    }
                                  >
                                    {presence.label}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => openDirectChatForPair(otherUid, otherHandle)}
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

          {/* MODE 2: ACTIVITIES & OPPORTUNITIES */}
          {discoverMode === 'activities' && (
            <>
              {filteredListings.length === 0 ? (
                <div className="bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-2xl p-8 text-center space-y-2.5">
                  <div className="w-10 h-10 rounded-xl bg-[#FCE3D7] dark:bg-[#3A2117] text-[#E55828] flex items-center justify-center mx-auto">
                    <Briefcase className="w-5 h-5" />
                  </div>
                  <h2 className="font-display text-base font-bold">
                    No matching activities or opportunities yet
                  </h2>
                  <p className="text-xs text-[#5A6570] dark:text-[#9BA7AE] max-w-md mx-auto">
                    Be the first to post a game, seminar, helper role, or work offer — or widen your search to Anywhere.
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {!anywhere && (
                      <button
                        type="button"
                        onClick={() => setAnywhere(true)}
                        className="px-3.5 py-1.5 rounded-xl border border-[#E4DFD6] dark:border-[#263035] text-xs font-bold cursor-pointer"
                      >
                        Show Anywhere
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setDiscoverMode('setup')}
                      className="px-3.5 py-1.5 rounded-xl solar-gradient text-white text-xs font-bold cursor-pointer"
                    >
                      Set up An Activity or Opportunity
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between px-1 text-[11px] text-[#5A6570] dark:text-[#9BA7AE]">
                    <span>
                      <strong className="font-mono tabular-nums text-[#182026] dark:text-[#EBF0F2]">
                        {filteredListings.length}
                      </strong>{' '}
                      open {filteredListings.length === 1 ? 'listing' : 'listings'}
                    </span>
                    <span>Tap Join to send a request &amp; chat</span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
                    {filteredListings.map(({ listing, sharedTags, aiMatch, distanceKm }) => {
                      const isMine = listing.creatorId === currentUser.userId;
                      const rel = requestByOtherUid.get(listing.creatorId);
                      const isLinked = rel?.status === 'accepted';
                      const isPendingOutgoing =
                        rel?.status === 'pending' && rel.fromUserId === currentUser.userId;
                      const creatorProfile = discoverableUsers.find((u) => u.userId === listing.creatorId);
                      const presence = formatPresenceStatus(
                        presenceMap[listing.creatorId],
                        creatorProfile?.updatedAt || listing.updatedAt || listing.createdAt,
                        viewerShowOnlineStatus,
                        creatorProfile ? creatorProfile.showOnlineStatus !== false : true,
                      );

                      return (
                        <article
                          key={listing.id}
                          className="bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] hover:border-[#E55828]/45 rounded-2xl p-3.5 flex flex-col justify-between gap-2.5 transition-colors"
                        >
                          <div className="space-y-1.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-1.5 text-[11px]">
                                <span
                                  className={`font-bold ${
                                    listing.kind === 'opportunity'
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : 'text-[#E55828]'
                                  }`}
                                >
                                  {listing.category}
                                </span>
                                <span className="text-[#5A6570] dark:text-[#9BA7AE]" aria-hidden="true">
                                  ·
                                </span>
                                <span className="text-[#5A6570] dark:text-[#9BA7AE] inline-flex items-center gap-1">
                                  {listing.mode === 'online' ? (
                                    <>
                                      <Video className="w-3 h-3 text-[#E55828]" />
                                      <span>Online</span>
                                    </>
                                  ) : (
                                    <>
                                      <MapPin className="w-3 h-3 text-[#E55828]" />
                                      <span className="truncate max-w-[130px]">
                                        {listing.areaName}
                                      </span>
                                    </>
                                  )}
                                </span>
                                {distanceKm !== null && listing.mode === 'physical' && (
                                  <>
                                    <span className="text-[#5A6570] dark:text-[#9BA7AE]" aria-hidden="true">
                                      ·
                                    </span>
                                    <span className="font-mono tabular-nums text-[#E55828] font-semibold">
                                      {distanceKm < 1 ? '<1 km' : `${Math.round(distanceKm)} km`}
                                    </span>
                                  </>
                                )}
                              </div>

                              <div className="shrink-0">
                                {isMine ? (
                                  <span className="px-2 py-0.5 rounded-lg bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-[10px] font-bold text-[#5A6570]">
                                    Yours
                                  </span>
                                ) : isPendingOutgoing ? (
                                  <span className="px-2.5 py-1 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-[11px] font-semibold text-[#5A6570] dark:text-[#9BA7AE]">
                                    Requested
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => openJoinListingModal(listing)}
                                    className="min-h-[32px] px-2.5 py-1 rounded-xl solar-gradient text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap"
                                  >
                                    {isLinked ? (
                                      <>
                                        <MessageCircle className="w-3 h-3" />
                                        <span>Join &amp; Chat</span>
                                      </>
                                    ) : (
                                      <>
                                        <UserPlus className="w-3 h-3" />
                                        <span>Join</span>
                                      </>
                                    )}
                                  </button>
                                )}
                              </div>
                            </div>

                            <div
                              onClick={() => {
                                if (!isMine && !isPendingOutgoing) openJoinListingModal(listing);
                              }}
                              className={!isMine && !isPendingOutgoing ? 'cursor-pointer space-y-1' : 'space-y-1'}
                            >
                              <h3 className="font-display font-bold text-sm text-[#182026] dark:text-[#EBF0F2] line-clamp-1">
                                {listing.title}
                              </h3>

                              {listing.lookingFor && (
                                <p className="text-[11px] font-semibold text-[#E55828] line-clamp-1">
                                  Looking for: {listing.lookingFor}
                                </p>
                              )}

                              <p className="text-xs text-[#394248] dark:text-[#CBD3D7] leading-snug line-clamp-2">
                                {listing.description}
                              </p>
                            </div>

                            {(aiMatch && aiMatch.score >= 45) || sharedTags.length > 0 ? (
                              <div className="text-[11px] font-semibold text-[#B5411B] dark:text-[#F4A184] truncate">
                                {aiMatch && aiMatch.score >= 45
                                  ? `Skumo AI ${aiMatch.score}% match`
                                  : ''}
                                {aiMatch && aiMatch.score >= 45 && sharedTags.length > 0
                                  ? ' · '
                                  : ''}
                                {sharedTags.length > 0
                                  ? `Shared: ${sharedTags.slice(0, 2).join(', ')}`
                                  : ''}
                              </div>
                            ) : null}
                          </div>

                          <div className="pt-2 border-t border-[#ECE7DF] dark:border-[#263035] flex items-center justify-between gap-2 text-[11px] text-[#5A6570] dark:text-[#9BA7AE]">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <Avatar
                                photoData={listing.creatorPhotoData}
                                name={cleanUsernameValue(listing.creatorUsername) || 'y'}
                                size="xs"
                              />
                              <span className="font-mono font-semibold text-[#182026] dark:text-[#EBF0F2] truncate">
                                {toUsernameLabel(listing.creatorUsername)}
                              </span>
                              {presence && (
                                <span
                                  className={
                                    presence.isOnline
                                      ? 'text-emerald-600 dark:text-emerald-400 font-semibold truncate'
                                      : 'truncate'
                                  }
                                >
                                  · {presence.label}
                                </span>
                              )}
                            </div>

                            {(listing.startDate || listing.deadlineDate) && (
                              <span className="font-mono tabular-nums shrink-0 text-[10px]">
                                {listing.startDate
                                  ? `${listing.startDate}${listing.startTime ? ` ${listing.startTime}` : ''}`
                                  : `Due ${listing.deadlineDate}`}
                              </span>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}

          {/* MODE 3: SET UP ACTIVITY OR OPPORTUNITY */}
          {discoverMode === 'setup' && (
            <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
              <form
                onSubmit={handleCreateListing}
                className="lg:col-span-3 bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-3xl p-5 sm:p-6 space-y-5 shadow-2xs"
              >
                <div>
                  <h2 className="font-display text-lg font-bold">
                    Set up An Activity or Opportunity
                  </h2>
                  <p className="text-xs text-[#5A6570] dark:text-[#9BA7AE] mt-0.5">
                    Post a game, seminar, work offer, or job — people tap Join to link &amp; chat with you.
                  </p>
                </div>

                {setupSuccessMsg && (
                  <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-xs font-medium text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-2">
                    <span>{setupSuccessMsg}</span>
                    <button
                      type="button"
                      onClick={() => setDiscoverMode('activities')}
                      className="font-bold underline cursor-pointer shrink-0"
                    >
                      View Feed
                    </button>
                  </div>
                )}

                {/* Preset Subtype Pills */}
                <div className="space-y-2">
                  <label className="text-xs font-semibold text-[#5A6570] dark:text-[#9BA7AE]">
                    What are you setting up?
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {SUBTYPE_OPTIONS.map((opt) => {
                      const active = setupSubtype === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => {
                            setSetupSubtype(opt.value);
                            setSetupKind(opt.kind);
                          }}
                          className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
                            active
                              ? 'border-[#E55828] bg-[#FCE3D7]/45 dark:bg-[#3A2117]/60'
                              : 'border-[#E4DFD6] dark:border-[#263035] bg-[#F7F6F2] dark:bg-[#101416]'
                          }`}
                        >
                          <div className="text-xs font-bold text-[#182026] dark:text-[#EBF0F2]">
                            {opt.label}
                          </div>
                          <div className="text-[11px] text-[#5A6570] dark:text-[#9BA7AE] mt-0.5">
                            {opt.hint}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#5A6570] dark:text-[#9BA7AE] mb-1">
                      Title
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={120}
                      value={setupTitle}
                      onChange={(e) => setSetupTitle(e.target.value)}
                      placeholder={
                        setupKind === 'opportunity'
                          ? 'e.g. Looking for work as an Accountant / Need House Cleaner'
                          : 'e.g. Saturday 5-a-side Soccer / Startup Founders Seminar'
                      }
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-sm focus:outline-none focus:border-[#E55828]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#5A6570] dark:text-[#9BA7AE] mb-1">
                      Who or what are you looking for?
                    </label>
                    <input
                      type="text"
                      maxLength={180}
                      value={setupLookingFor}
                      onChange={(e) => setSetupLookingFor(e.target.value)}
                      placeholder="e.g. A reliable house cleaner, a chess opponent, a business partner..."
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-sm focus:outline-none focus:border-[#E55828]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#5A6570] dark:text-[#9BA7AE] mb-1">
                      Details
                    </label>
                    <textarea
                      rows={3}
                      required
                      maxLength={1000}
                      value={setupDescription}
                      onChange={(e) => setSetupDescription(e.target.value)}
                      placeholder="Explain what to expect, schedule, skills, or how people should collaborate..."
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-sm focus:outline-none focus:border-[#E55828] resize-none"
                    />
                  </div>
                </div>

                {/* Format + Place + Schedule */}
                <div className="p-4 rounded-2xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold">Format &amp; Schedule</span>
                    <div className="flex items-center gap-1.5">
                      {(
                        [
                          { id: 'physical', label: 'Physical / In-person' },
                          { id: 'online', label: 'Online / Remote' },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setSetupMode(m.id)}
                          className={`px-3 py-1 rounded-xl text-xs font-bold cursor-pointer ${
                            setupMode === m.id
                              ? 'solar-gradient text-white'
                              : 'bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] text-[#5A6570] dark:text-[#9BA7AE]'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {setupMode === 'physical' && (
                    <div>
                      <label className="block text-xs font-semibold text-[#5A6570] dark:text-[#9BA7AE] mb-1">
                        Place / Neighbourhood
                      </label>
                      <input
                        type="text"
                        maxLength={120}
                        value={setupAreaName}
                        onChange={(e) => setSetupAreaName(e.target.value)}
                        placeholder="e.g. Avondale Park, City Center, Austin TX"
                        className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] text-sm focus:outline-none focus:border-[#E55828]"
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#5A6570] dark:text-[#9BA7AE] mb-1">
                        Start Date
                      </label>
                      <input
                        type="date"
                        value={setupStartDate}
                        onChange={(e) => setSetupStartDate(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] text-sm focus:outline-none focus:border-[#E55828]"
                      />
                    </div>

                    {setupKind === 'activity' ? (
                      <div>
                        <label className="block text-xs font-semibold text-[#5A6570] dark:text-[#9BA7AE] mb-1">
                          Start Time
                        </label>
                        <input
                          type="time"
                          value={setupStartTime}
                          onChange={(e) => setSetupStartTime(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] text-sm focus:outline-none focus:border-[#E55828]"
                        />
                      </div>
                    ) : (
                      <div>
                        <label className="block text-xs font-semibold text-[#5A6570] dark:text-[#9BA7AE] mb-1">
                          Opportunity Deadline
                        </label>
                        <input
                          type="date"
                          value={setupDeadlineDate}
                          onChange={(e) => setSetupDeadlineDate(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] text-sm focus:outline-none focus:border-[#E55828]"
                        />
                      </div>
                    )}
                  </div>
                </div>

                {/* Audience Visibility */}
                <div className="p-4 rounded-2xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] space-y-3">
                  <div className="text-xs font-bold">Who can see this?</div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'links', label: 'Linked contacts only' },
                        { id: 'nearby', label: 'Anyone near me' },
                        { id: 'anywhere', label: 'Anyone anywhere' },
                      ] as const
                    ).map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => setSetupVisibility(v.id)}
                        className={`px-3 py-2 rounded-xl text-xs font-bold border cursor-pointer ${
                          setupVisibility === v.id
                            ? 'solar-gradient text-white border-transparent'
                            : 'bg-white dark:bg-[#171D20] border-[#E4DFD6] dark:border-[#263035] text-[#5A6570] dark:text-[#9BA7AE]'
                        }`}
                      >
                        {v.label}
                      </button>
                    ))}
                  </div>

                  {setupVisibility === 'nearby' && (
                    <div className="flex items-center gap-3 pt-1">
                      <span className="text-xs text-[#5A6570] dark:text-[#9BA7AE]">
                        Radius:
                      </span>
                      <input
                        type="range"
                        min={1}
                        max={200}
                        value={setupRadiusKm}
                        onChange={(e) => setSetupRadiusKm(Number(e.target.value))}
                        className="flex-1 accent-[#E55828] cursor-pointer"
                      />
                      <span className="text-xs font-mono font-bold text-[#E55828] w-14 text-right">
                        {setupRadiusKm} km
                      </span>
                    </div>
                  )}
                </div>

                {/* Interests / Tags */}
                <div className="space-y-2">
                  <label className="text-xs font-semibold text-[#5A6570] dark:text-[#9BA7AE]">
                    Interests / Skills Tags ({setupTags.length}/12)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      maxLength={32}
                      value={setupCustomTag}
                      onChange={(e) => setSetupCustomTag(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddSetupCustomTag();
                        }
                      }}
                      placeholder="Add tag (e.g. Bookkeeping, Soccer, Cleaning)"
                      className="flex-1 px-3 py-2 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-xs focus:outline-none focus:border-[#E55828]"
                    />
                    <button
                      type="button"
                      onClick={handleAddSetupCustomTag}
                      className="px-3.5 py-2 rounded-xl bg-[#FCE3D7] dark:bg-[#3A2117] text-[#A83814] dark:text-[#F4A184] text-xs font-bold cursor-pointer"
                    >
                      Add Tag
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {Array.from(new Set([...setupTags, ...PRESET_INTERESTS.slice(0, 12)])).map(
                      (tag) => {
                        const selected = setupTags.some(
                          (t) => t.toLowerCase() === tag.toLowerCase(),
                        );
                        return (
                          <button
                            key={tag}
                            type="button"
                            onClick={() => handleToggleSetupTag(tag)}
                            className={`px-2.5 py-1 rounded-xl text-[11px] font-semibold cursor-pointer ${
                              selected
                                ? 'solar-gradient text-white'
                                : 'bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-[#5A6570] dark:text-[#9BA7AE]'
                            }`}
                          >
                            {tag}
                          </button>
                        );
                      },
                    )}
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={creatingListing || !setupTitle.trim() || !setupDescription.trim()}
                  className="w-full py-3 rounded-2xl solar-gradient text-white text-sm font-bold shadow-sm hover:opacity-95 disabled:opacity-60 flex items-center justify-center gap-2 cursor-pointer"
                >
                  {creatingListing && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>
                    {setupKind === 'opportunity' ? 'Publish Opportunity' : 'Publish Activity'}
                  </span>
                </button>
              </form>

              {/* My Posted Activities & Opportunities */}
              <div className="lg:col-span-2 space-y-3">
                <h3 className="font-display font-bold text-sm text-[#5A6570] dark:text-[#9BA7AE]">
                  Your Posted Activities &amp; Opportunities ({myListings.length})
                </h3>
                {myListings.length === 0 ? (
                  <div className="bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-3xl p-6 text-xs text-[#5A6570] dark:text-[#9BA7AE]">
                    Anything you post appears here so you can close or delete it anytime.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {myListings.map((item) => (
                      <div
                        key={item.id}
                        className="bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-2xl p-4 space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <span className="text-[10px] font-bold uppercase text-[#E55828]">
                              {item.category} · {item.visibility}
                            </span>
                            <h4 className="font-display font-bold text-sm truncate">
                              {item.title}
                            </h4>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded-lg text-[10px] font-bold ${
                              item.status === 'open'
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400'
                            }`}
                          >
                            {item.status}
                          </span>
                        </div>
                        <p className="text-xs text-[#5A6570] dark:text-[#9BA7AE] line-clamp-2">
                          {item.description}
                        </p>
                        <div className="flex items-center justify-between pt-1">
                          <span className="text-[11px] font-mono text-[#5A6570]">
                            {item.joinRequestCount} join {item.joinRequestCount === 1 ? 'tap' : 'taps'}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleToggleListingStatus(item)}
                              className="px-2.5 py-1 rounded-lg border border-[#E4DFD6] dark:border-[#263035] text-[11px] font-semibold cursor-pointer"
                            >
                              {item.status === 'open' ? 'Close' : 'Reopen'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteListing(item.id)}
                              aria-label="Delete listing"
                              className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Send Link Request Modal (People) */}
      {targetUser && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-3xl p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3 min-w-0">
                <Avatar
                  photoData={targetUser.photoData}
                  name={cleanUsernameValue(targetUser.username) || 'y'}
                  size="md"
                />
                <div className="min-w-0">
                  <h3 className="font-display font-bold text-base truncate">
                    Link with{' '}
                    <span className="font-mono">{toUsernameLabel(targetUser.username)}</span>
                  </h3>
                  {targetUser.locationName && (
                    <p className="text-xs text-[#5A6570] dark:text-[#9BA7AE]">
                      {targetUser.locationName}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setTargetUser(null)}
                aria-label="Close"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl hover:bg-[#F7F6F2] dark:hover:bg-[#1E262A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSendLinkRequest} className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-[#5A6570] dark:text-[#9BA7AE]">
                    Intro Message
                  </label>
                  <button
                    type="button"
                    onClick={() => handleDraftIntroWithAi()}
                    disabled={draftingAi}
                    className="inline-flex items-center gap-1 text-xs font-bold text-[#E55828] hover:opacity-80 cursor-pointer disabled:opacity-60"
                  >
                    {draftingAi ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Sparkles className="w-3 h-3" />
                    )}
                    <span>Draft with Skumo AI</span>
                  </button>
                </div>
                <textarea
                  rows={3}
                  required
                  maxLength={500}
                  value={introMessage}
                  onChange={(e) => setIntroMessage(e.target.value)}
                  placeholder="Say hello and mention what you share..."
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-sm focus:outline-none focus:border-[#E55828] resize-none"
                />
                <div className="text-right text-[11px] font-mono tabular-nums text-[#5A6570] mt-1">
                  {introMessage.length}/500
                </div>
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setTargetUser(null)}
                  className="px-4 py-2 rounded-xl border border-[#E4DFD6] dark:border-[#263035] text-xs font-semibold cursor-pointer"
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

      {/* Join Activity / Opportunity Modal */}
      {joinTargetListing && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-3xl p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <span className="text-[11px] font-bold uppercase text-[#E55828]">
                  Join {joinTargetListing.kind}
                </span>
                <h3 className="font-display font-bold text-base">
                  {joinTargetListing.title}
                </h3>
                <p className="text-xs text-[#5A6570] dark:text-[#9BA7AE]">
                  Hosted by {toUsernameLabel(joinTargetListing.creatorUsername)} ·{' '}
                  {joinTargetListing.mode === 'online' ? 'Online' : joinTargetListing.areaName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setJoinTargetListing(null)}
                aria-label="Close"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl hover:bg-[#F7F6F2] dark:hover:bg-[#1E262A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-2xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] space-y-2 text-xs">
              {joinTargetListing.lookingFor && (
                <div className="font-semibold text-[#E55828]">
                  Looking for: {joinTargetListing.lookingFor}
                </div>
              )}
              <p className="text-[#394248] dark:text-[#CBD3D7] leading-relaxed">
                {joinTargetListing.description}
              </p>
              {(joinTargetListing.startDate || joinTargetListing.startTime || joinTargetListing.deadlineDate) && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#5A6570] dark:text-[#9BA7AE] pt-1">
                  {joinTargetListing.startDate && (
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="w-3 h-3 text-[#E55828]" />
                      Starts: <strong className="font-mono">{joinTargetListing.startDate}</strong>
                    </span>
                  )}
                  {joinTargetListing.startTime && (
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3 text-[#E55828]" />
                      <strong className="font-mono">{joinTargetListing.startTime}</strong>
                    </span>
                  )}
                  {joinTargetListing.deadlineDate && (
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3 text-amber-600" />
                      Deadline: <strong className="font-mono">{joinTargetListing.deadlineDate}</strong>
                    </span>
                  )}
                </div>
              )}
            </div>

            <form onSubmit={handleConfirmJoinListing} className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-[#5A6570] dark:text-[#9BA7AE]">
                    Message to organizer
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      handleDraftIntroWithAi(
                        `Write one warm, concise 1-2 sentence message (under 220 characters) asking to join "${joinTargetListing.title}" (${joinTargetListing.description}) hosted by ${toUsernameLabel(joinTargetListing.creatorUsername)}.`,
                      )
                    }
                    disabled={draftingAi}
                    className="inline-flex items-center gap-1 text-xs font-bold text-[#E55828] hover:opacity-80 cursor-pointer disabled:opacity-60"
                  >
                    {draftingAi ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Sparkles className="w-3 h-3" />
                    )}
                    <span>Draft with Skumo AI</span>
                  </button>
                </div>
                <textarea
                  rows={3}
                  required
                  maxLength={500}
                  value={joinMessage}
                  onChange={(e) => setJoinMessage(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-sm focus:outline-none focus:border-[#E55828] resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setJoinTargetListing(null)}
                  className="px-4 py-2 rounded-xl border border-[#E4DFD6] dark:border-[#263035] text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={joiningListing || !joinMessage.trim()}
                  className="px-5 py-2 rounded-xl solar-gradient text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {joiningListing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  <span>Send &amp; Join</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Person Quick-View Modal */}
      {previewUser && (() => {
        const { user: u, shared, aiMatch, distanceKm } = previewUser;
        const rel = requestByOtherUid.get(u.userId);
        const isLinked = rel?.status === 'accepted';
        const isPendingOutgoing =
          rel?.status === 'pending' && rel.fromUserId === currentUser.userId;
        const isPendingIncoming =
          rel?.status === 'pending' && rel.toUserId === currentUser.userId;
        const presence = formatPresenceStatus(
          presenceMap[u.userId],
          u.updatedAt || u.createdAt,
          viewerShowOnlineStatus,
          u.showOnlineStatus !== false,
        );
        const savedName = savedLinkNames[u.userId];

        return (
          <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="w-full max-w-md bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] rounded-3xl p-5 shadow-xl space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="relative shrink-0">
                    <Avatar
                      photoData={u.photoData}
                      name={savedName || cleanUsernameValue(u.username) || 'y'}
                      size="lg"
                    />
                    {presence?.isOnline && (
                      <span className="absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#171D20]" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-mono font-bold text-base truncate">
                      {savedName || toUsernameLabel(u.username)}
                    </h3>
                    <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-[#5A6570] dark:text-[#9BA7AE]">
                      {u.locationName && <span>{u.locationName}</span>}
                      {distanceKm !== null && (
                        <>
                          {u.locationName && <span aria-hidden="true">·</span>}
                          <span className="font-mono tabular-nums text-[#E55828] font-semibold">
                            {distanceKm < 1 ? '<1 km away' : `${Math.round(distanceKm)} km away`}
                          </span>
                        </>
                      )}
                      {presence && (
                        <>
                          {(u.locationName || distanceKm !== null) && (
                            <span aria-hidden="true">·</span>
                          )}
                          <span
                            className={
                              presence.isOnline
                                ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                : ''
                            }
                          >
                            {presence.label}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewUser(null)}
                  aria-label="Close"
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl hover:bg-[#F7F6F2] dark:hover:bg-[#1E262A] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {u.bio && (
                <p className="text-sm text-[#394248] dark:text-[#CBD3D7] leading-relaxed">
                  {u.bio}
                </p>
              )}

              {aiMatch && aiMatch.score >= 45 && (
                <div className="px-3 py-2 rounded-xl bg-[#FCE3D7]/55 dark:bg-[#3A2117]/60 border border-[#E55828]/20 text-xs flex items-start gap-2">
                  <Sparkles className="w-3.5 h-3.5 text-[#E55828] shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold text-[#A83814] dark:text-[#F4A184]">
                      AI Match {aiMatch.score}%
                    </span>
                    {aiMatch.reason && (
                      <span className="text-[#5A6570] dark:text-[#CBD3D7]">
                        {' '}
                        — {aiMatch.reason}
                      </span>
                    )}
                  </div>
                </div>
              )}

              {shared.length > 0 && (
                <div className="text-xs font-semibold text-[#B5411B] dark:text-[#F4A184]">
                  Shared interests:{' '}
                  <span className="font-normal">{shared.join(' · ')}</span>
                </div>
              )}

              {u.interests && u.interests.length > 0 && (
                <div className="pt-2 border-t border-[#ECE7DF] dark:border-[#263035] text-xs text-[#5A6570] dark:text-[#9BA7AE]">
                  <span className="font-semibold text-[#182026] dark:text-[#EBF0F2]">
                    All Interests:
                  </span>{' '}
                  {u.interests.join(' · ')}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setPreviewUser(null)}
                  className="px-4 py-2 rounded-xl border border-[#E4DFD6] dark:border-[#263035] text-xs font-semibold cursor-pointer"
                >
                  Close
                </button>
                {isLinked ? (
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewUser(null);
                      void openDirectChatForPair(u.userId, toUsernameLabel(u.username));
                    }}
                    className="px-4 py-2 rounded-xl solar-gradient text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>Open Chat</span>
                  </button>
                ) : isPendingOutgoing ? (
                  <span className="px-4 py-2 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-xs font-semibold text-[#5A6570] dark:text-[#9BA7AE]">
                    Request Sent
                  </span>
                ) : isPendingIncoming && rel ? (
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewUser(null);
                      void handleRespondToRequest(rel, 'accepted');
                    }}
                    className="px-4 py-2 rounded-xl solar-gradient text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Accept &amp; Chat</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewUser(null);
                      openLinkModal(u, shared);
                    }}
                    className="px-4 py-2 rounded-xl solar-gradient text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>Link with {toUsernameLabel(u.username)}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
