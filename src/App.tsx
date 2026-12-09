/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { Loader2 } from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType } from './lib/firebase';
import { timestampToMs } from './lib/geo';
import { containsEmail } from './lib/identity';
import {
  loadSavedLinkNames,
  MAX_SAVED_LINK_NAME_LENGTH,
  persistSavedLinkNames,
  type SavedLinkNamesMap,
} from './lib/savedLinks';
import type {
  ChatThread,
  LinkRequest,
  MainTab,
  StatusItem,
  UserProfile,
} from './types/yesaya';
import { AppShell } from './components/AppShell';
import { AuthGate } from './components/AuthGate';
import { ChatsView } from './components/ChatsView';
import { DiscoverView } from './components/DiscoverView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ProfileSetupModal } from './components/ProfileSetupModal';
import { ProfileView } from './components/ProfileView';
import { SkumoAiView } from './components/SkumoAiView';
import { StatusView } from './components/StatusView';
import { YesayaLogo } from './components/YesayaLogo';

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

  const [activeTab, setActiveTab] = useState<MainTab>(() =>
    invitedHandle ? 'discover' : 'chats',
  );
  const [selectedChatId, setSelectedChatId] = useState<string | null>(null);

  const [linkRequests, setLinkRequests] = useState<LinkRequest[]>([]);
  const [chats, setChats] = useState<ChatThread[]>([]);
  const [statuses, setStatuses] = useState<StatusItem[]>([]);
  const [savedLinkNames, setSavedLinkNames] = useState<SavedLinkNamesMap>({});

  // Sync dark mode class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    localStorage.setItem('yesaya_theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  // Auth Readiness Gate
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
        setSelectedChatId(null);
      } else {
        setProfileLoading(true);
      }
    });
    return unsubscribe;
  }, []);

  // Real-time listener on current user's profile doc users/{uid}
  const uid = firebaseUser?.uid;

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

  // Real-time listeners for linkRequests, chats, and statuses once profile exists
  const hasProfile = Boolean(profile?.userId);
  useEffect(() => {
    if (!authReady || !uid || !hasProfile) return;

    const reqQuery = query(
      collection(db, 'linkRequests'),
      where('memberUids', 'array-contains', uid),
      limit(100),
    );
    const unsubRequests = onSnapshot(
      reqQuery,
      (snap) => {
        const list: LinkRequest[] = [];
        snap.forEach((docSnap) => {
          list.push({
            id: docSnap.id,
            ...(docSnap.data() as Omit<LinkRequest, 'id'>),
          });
        });
        list.sort((a, b) => timestampToMs(b.updatedAt) - timestampToMs(a.updatedAt));
        setLinkRequests(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'linkRequests', { rethrow: false });
      },
    );

    const chatsQuery = query(
      collection(db, 'chats'),
      where('memberUids', 'array-contains', uid),
      limit(100),
    );
    const unsubChats = onSnapshot(
      chatsQuery,
      (snap) => {
        const list: ChatThread[] = [];
        snap.forEach((docSnap) => {
          list.push({
            id: docSnap.id,
            ...(docSnap.data() as Omit<ChatThread, 'id'>),
          });
        });
        list.sort(
          (a, b) =>
            timestampToMs(b.lastMessageAt || b.updatedAt) -
            timestampToMs(a.lastMessageAt || a.updatedAt),
        );
        setChats(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'chats', { rethrow: false });
      },
    );

    const statusesQuery = query(
      collection(db, 'statuses'),
      where('viewerUids', 'array-contains', uid),
      limit(100),
    );
    const unsubStatuses = onSnapshot(
      statusesQuery,
      (snap) => {
        const now = Date.now();
        const list: StatusItem[] = [];
        snap.forEach((docSnap) => {
          const item = {
            id: docSnap.id,
            ...(docSnap.data() as Omit<StatusItem, 'id'>),
          };
          if (item.expiresAtMs > now) {
            list.push(item);
          }
        });
        list.sort((a, b) => timestampToMs(b.createdAt) - timestampToMs(a.createdAt));
        setStatuses(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'statuses', { rethrow: false });
      },
    );

    return () => {
      unsubRequests();
      unsubChats();
      unsubStatuses();
    };
  }, [authReady, uid, hasProfile]);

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

  const toggleDarkMode = () => setDarkMode((prev) => !prev);

  if (!authReady || (firebaseUser && profileLoading)) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#FFF8F0] dark:bg-[#11100F] gap-4">
        <YesayaLogo size={56} />
        <Loader2 className="w-6 h-6 animate-spin text-[#FF5C28]" />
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
        unreadChatsCount={0}
        activeStatusesCount={unreadStatusesCount}
        hideMobileBottomNav={activeTab === 'chats' && Boolean(selectedChatId)}
      >
        {activeTab === 'chats' && (
          <ChatsView
            currentUser={profile}
            chats={chats}
            linkRequests={linkRequests}
            savedLinkNames={savedLinkNames}
            onSaveLinkName={handleSaveLinkName}
            selectedChatId={selectedChatId}
            onSelectChat={setSelectedChatId}
            onGoToDiscover={() => setActiveTab('discover')}
          />
        )}

        {activeTab === 'discover' && (
          <DiscoverView
            currentUser={profile}
            linkRequests={linkRequests}
            savedLinkNames={savedLinkNames}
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
          />
        )}

        {activeTab === 'skumo' && <SkumoAiView currentUser={profile} />}

        {activeTab === 'profile' && (
          <ProfileView
            firebaseUser={firebaseUser}
            profile={profile}
            darkMode={darkMode}
            onToggleDarkMode={toggleDarkMode}
            onEditProfile={() => setEditProfileOpen(true)}
            linkedCount={linkedCount}
          />
        )}
      </AppShell>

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
