import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  doc,
  enableNetwork,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const YESAYA_DATABASE_ID =
  firebaseConfig.firestoreDatabaseId ||
  'ai-studio-android-yesaya-a0b6fa18-db9d-4f51-bf19-7af10ee3c0fc';

const app = initializeApp(firebaseConfig);

function purgeLegacyFirestoreIndexedDb(): void {
  if (typeof window === 'undefined' || !('indexedDB' in window)) return;
  try {
    const idb = window.indexedDB as IDBFactory & {
      databases?: () => Promise<Array<{ name?: string }>>;
    };
    if (typeof idb.databases === 'function') {
      void idb
        .databases()
        .then((dbs) => {
          dbs.forEach((entry) => {
            if (entry.name && entry.name.startsWith('firestore/')) {
              try {
                idb.deleteDatabase(entry.name);
              } catch {
                // Ignore deletion lock errors
              }
            }
          });
        })
        .catch(() => {});
    }
  } catch {
    // Ignore unsupported indexedDB APIs
  }
}

function createFirestoreDb() {
  purgeLegacyFirestoreIndexedDb();
  try {
    // Use memoryLocalCache to prevent IndexedDB multi-tab TargetState (ca9/b815) assertion crashes;
    // offline persistence is handled cleanly via src/lib/offlineCache.ts + service worker cache.
    return initializeFirestore(
      app,
      {
        experimentalAutoDetectLongPolling: true,
        localCache: memoryLocalCache(),
      },
      YESAYA_DATABASE_ID,
    );
  } catch {
    return getFirestore(app, YESAYA_DATABASE_ID);
  }
}

// CRITICAL: Connect explicitly to the existing Android named Firestore database ID
export const db = createFirestoreDb();
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export async function reconnectFirestoreNetwork(): Promise<void> {
  try {
    await enableNetwork(db);
  } catch {
    // Ignore transient network errors when offline
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
  options?: { rethrow?: boolean },
): FirestoreErrorInfo {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  if (options?.rethrow !== false) {
    throw new Error(JSON.stringify(errInfo));
  }
  return errInfo;
}

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      try {
        await getDocFromServer(doc(db, 'test', 'connection'));
      } catch (retryError) {
        if (
          retryError instanceof Error &&
          retryError.message.includes('the client is offline')
        ) {
          console.warn(
            'Firestore could not reach the backend yet; continuing with offline cache until connection resumes.',
          );
        }
      }
    }
  }
}

testConnection();
