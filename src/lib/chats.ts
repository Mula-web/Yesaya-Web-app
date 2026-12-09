import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { toUsernameLabel } from './identity';
import type { ChatThread, UserProfile } from '../types/yesaya';

export async function openOrCreateDirectChat(params: {
  currentUser: UserProfile;
  otherUid: string;
  otherName: string;
  existingChats?: ChatThread[];
}): Promise<string> {
  const { currentUser, otherUid, otherName, existingChats = [] } = params;
  const [uid1, uid2] = [currentUser.userId, otherUid].sort();
  const deterministicId = `dm_${uid1}_${uid2}`;

  // 1. Reuse any existing 1:1 chat already loaded in memory
  const inMemory = existingChats.find(
    (c) =>
      c.id === deterministicId ||
      (c.type === 'direct' &&
        c.memberUids.includes(currentUser.userId) &&
        c.memberUids.includes(otherUid)),
  );
  if (inMemory) {
    return inMemory.id;
  }

  // 2. Probe server safely — ignore permission-denied on non-existent docs
  // (Firestore rules checking `resource.data` without `resource == null` deny `get` when absent)
  const chatRef = doc(db, 'chats', deterministicId);
  try {
    const snap = await getDoc(chatRef);
    if (snap.exists()) {
      return deterministicId;
    }
  } catch {
    // Proceed to creation if doc is missing or unreadable before creation
  }

  // 3. Create the direct chat document matching the Android schema
  const basePayload = {
    type: 'direct' as const,
    title: '',
    description: '',
    memberUids: [uid1, uid2],
    memberNames: {
      [currentUser.userId]: toUsernameLabel(currentUser.username),
      [otherUid]: toUsernameLabel(otherName, otherName),
    },
    lastMessageText: '',
    lastMessageType: 'none' as const,
    lastMessageSenderId: '',
    lastMessageAt: serverTimestamp(),
    createdBy: currentUser.userId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(chatRef, {
      ...basePayload,
      adminUids: [uid1, uid2],
    });
    return deterministicId;
  } catch (err) {
    // Fallback in case rules restrict adminUids to the creator on creation
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
      try {
        await setDoc(chatRef, {
          ...basePayload,
          adminUids: [currentUser.userId],
        });
        return deterministicId;
      } catch (retryErr) {
        handleFirestoreError(retryErr, OperationType.CREATE, `chats/${deterministicId}`, {
          rethrow: false,
        });
        throw retryErr;
      }
    }
    handleFirestoreError(err, OperationType.CREATE, `chats/${deterministicId}`, {
      rethrow: false,
    });
    throw err;
  }
}
