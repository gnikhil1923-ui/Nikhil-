import { initializeApp } from 'firebase/app';
import {
  Auth,
  GoogleAuthProvider,
  browserLocalPersistence,
  browserPopupRedirectResolver,
  getAuth,
  getRedirectResult,
  indexedDBLocalPersistence,
  initializeAuth,
  setPersistence,
  signInAnonymously,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from 'firebase/auth';
import {
  CACHE_SIZE_UNLIMITED,
  doc,
  enableNetwork,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
  waitForPendingWrites,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

function createFirestoreDb() {
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
          cacheSizeBytes: CACHE_SIZE_UNLIMITED,
        }),
        experimentalForceLongPolling: true,
        experimentalLongPollingOptions: {
          timeoutSeconds: 25,
        },
        ignoreUndefinedProperties: true,
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    try {
      return initializeFirestore(
        app,
        {
          localCache: memoryLocalCache(),
          experimentalForceLongPolling: true,
          experimentalLongPollingOptions: {
            timeoutSeconds: 25,
          },
          ignoreUndefinedProperties: true,
        },
        firebaseConfig.firestoreDatabaseId
      );
    } catch {
      return getFirestore(app, firebaseConfig.firestoreDatabaseId);
    }
  }
}

function createPersistentAuth(): Auth {
  try {
    return initializeAuth(app, {
      persistence: [indexedDBLocalPersistence, browserLocalPersistence],
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    const existing = getAuth(app);
    void setPersistence(existing, indexedDBLocalPersistence)
      .catch(() => setPersistence(existing, browserLocalPersistence))
      .catch(() => undefined);
    return existing;
  }
}

export const db = createFirestoreDb();
export const auth = createPersistentAuth();
void getRedirectResult(auth).catch(() => undefined);

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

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

export function getFirestoreErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    return String((error as { code?: unknown }).code ?? '').toLowerCase();
  }
  return '';
}

export function isTransientFirestoreError(error: unknown): boolean {
  const code = getFirestoreErrorCode(error);
  if (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    code === 'aborted' ||
    code === 'cancelled' ||
    code === 'resource-exhausted' ||
    code === 'failed-precondition' ||
    code === 'internal' ||
    code === 'unknown'
  ) {
    return true;
  }
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    msg.includes('client is offline') ||
    msg.includes('network') ||
    msg.includes('fetch') ||
    msg.includes('unavailable') ||
    msg.includes('timeout') ||
    msg.includes('aborted')
  );
}

export function isPermissionFirestoreError(error: unknown): boolean {
  const code = getFirestoreErrorCode(error);
  if (code === 'permission-denied' || code === 'unauthenticated') {
    return true;
  }
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return msg.includes('missing or insufficient permissions') || msg.includes('permission-denied');
}

export function buildFirestoreErrorInfo(
  error: unknown,
  operationType: OperationType,
  path: string | null
): FirestoreErrorInfo {
  return {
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
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo = buildFirestoreErrorInfo(error, operationType, path);
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function waitForVisibleTab(): Promise<void> {
  if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
    return;
  }
  await new Promise<void>((resolve) => {
    const onVis = () => {
      if (document.visibilityState !== 'hidden') {
        document.removeEventListener('visibilitychange', onVis);
        resolve();
      }
    };
    document.addEventListener('visibilitychange', onVis);
  });
}

async function waitForConnectionReady(): Promise<void> {
  if (typeof document !== 'undefined' && document.readyState !== 'complete') {
    await new Promise<void>((resolve) => {
      const done = () => {
        window.removeEventListener('load', done);
        resolve();
      };
      window.addEventListener('load', done, { once: true });
      window.setTimeout(done, 1500);
    });
  }
  await waitForVisibleTab();
  // Brief settle so cold mobile/proxy handshakes don't collide with module boot
  await new Promise((resolve) => setTimeout(resolve, 1200));
}

async function testConnection() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }
  await waitForConnectionReady();
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (isPermissionFirestoreError(error)) {
      // Backend answered with 403 PERMISSION_DENIED — connection is healthy
      return;
    }
    const isOfflineMsg =
      error instanceof Error && error.message.toLowerCase().includes('client is offline');
    if (isOfflineMsg || isTransientFirestoreError(error)) {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return;
      }
      await waitForVisibleTab();
      try {
        await getDocFromServer(doc(db, 'test', 'connection'));
      } catch (retryError) {
        if (isPermissionFirestoreError(retryError)) {
          return;
        }
        if (
          retryError instanceof Error &&
          retryError.message.toLowerCase().includes('client is offline')
        ) {
          console.error('Please check your Firebase configuration.');
        }
      }
    }
  }
}

void testConnection();

let lastReconnectAttemptMs = 0;

export async function forceReconnectAndFlushCloud(force = false): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }
  const now = Date.now();
  if (!force && now - lastReconnectAttemptMs < 5000) {
    return;
  }
  lastReconnectAttemptMs = now;
  if (force) {
    await enableNetwork(db).catch(() => undefined);
  }
  await Promise.race([
    waitForPendingWrites(db),
    new Promise((resolve) => setTimeout(resolve, 6000)),
  ]).catch(() => undefined);
}

export async function signInWithGoogle() {
  await setPersistence(auth, indexedDBLocalPersistence)
    .catch(() => setPersistence(auth, browserLocalPersistence))
    .catch(() => undefined);
  try {
    return await signInWithPopup(auth, googleProvider);
  } catch (err: unknown) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: string }).code ?? '')
        : '';
    if (
      code === 'auth/popup-blocked' ||
      code === 'auth/operation-not-supported-in-this-environment'
    ) {
      await signInWithRedirect(auth, googleProvider);
      return null;
    }
    throw err;
  }
}

export function isAnonymousAuthDisabledError(err: unknown): boolean {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: string }).code ?? '').toLowerCase()
      : '';
  return code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation';
}

export async function signInAsPairedDevice() {
  await setPersistence(auth, indexedDBLocalPersistence)
    .catch(() => setPersistence(auth, browserLocalPersistence))
    .catch(() => undefined);
  return signInAnonymously(auth);
}

export async function signOutAccount() {
  return signOut(auth);
}

