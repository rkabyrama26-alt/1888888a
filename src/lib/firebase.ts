import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  inMemoryPersistence,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type UserCredential,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { AppProject, ProjectFile, ProjectStack, UserProfile } from '../types/app-builder.ts';
import { apiRequest } from '../utils/api.ts';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const firestoreDb = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

let persistencePromise: Promise<void> | null = null;
function ensureAuthPersistence(): Promise<void> {
  if (persistencePromise) return persistencePromise;
  persistencePromise = (async () => {
    for (const persistence of [
      browserLocalPersistence,
      browserSessionPersistence,
      inMemoryPersistence,
    ]) {
      try {
        await setPersistence(auth, persistence);
        return;
      } catch {
        // Fallback to next persistence mechanism if browser blocks cookies/storage
      }
    }
  })();
  return persistencePromise;
}

function isInsideIframe(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
}

export type GoogleSignInOutcome =
  | { status: 'authenticated'; credential: UserCredential }
  | { status: 'redirecting' };

export async function signInWithGoogle(): Promise<GoogleSignInOutcome> {
  await ensureAuthPersistence();
  try {
    const credential = await signInWithPopup(auth, googleAuthProvider, browserPopupRedirectResolver);
    return { status: 'authenticated', credential };
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    const message = err instanceof Error ? err.message : '';
    const canFallbackToRedirect =
      !isInsideIframe() &&
      (code === 'auth/popup-blocked' ||
        code === 'auth/internal-error' ||
        code === 'auth/web-storage-unsupported' ||
        message.includes('auth/popup-blocked') ||
        message.includes('auth/internal-error') ||
        message.includes('auth/web-storage-unsupported'));
    if (canFallbackToRedirect) {
      await signInWithRedirect(auth, googleAuthProvider, browserPopupRedirectResolver);
      return { status: 'redirecting' };
    }
    throw err;
  }
}

export async function completeGoogleRedirectSignIn(): Promise<UserCredential | null> {
  await ensureAuthPersistence();
  try {
    return await getRedirectResult(auth, browserPopupRedirectResolver);
  } catch {
    return null;
  }
}

export async function getGoogleRedirectOutcome(): Promise<{
  credential: UserCredential | null;
  error: unknown;
}> {
  await ensureAuthPersistence();
  try {
    const credential = await getRedirectResult(auth, browserPopupRedirectResolver);
    return { credential, error: null };
  } catch (error) {
    return { credential: null, error };
  }
}

export const logOutFirebase = () => signOut(auth);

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
): never {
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
  throw new Error(JSON.stringify(errInfo));
}

let connectionTested = false;
export async function testFirestoreConnection(): Promise<void> {
  if (connectionTested) return;
  connectionTested = true;
  try {
    await getDocFromServer(doc(firestoreDb, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

export async function syncUserAccountToFirestore(user: UserProfile): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return;
  const uid = fbUser.uid;
  const userRef = doc(firestoreDb, 'users', uid);
  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        uid,
        email: (fbUser.email || user.email).slice(0, 180),
        username: (user.username || fbUser.displayName || 'Developer').slice(0, 120),
        role: 'user',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(
        userRef,
        {
          username: (user.username || fbUser.displayName || 'Developer').slice(0, 120),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    }
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
    } catch {
      // Non-fatal fallback while server store remains authoritative
    }
  }
}

function fitSnapshotToFirestoreBudget(project: AppProject): {
  files?: ProjectFile[];
  appIcon?: string;
} {
  const maxBytes = 820_000;
  let files = Array.isArray(project.files)
    ? project.files
        .slice(0, 120)
        .map((f) => ({ path: String(f.path).slice(0, 260), content: String(f.content).slice(0, 500_000) }))
    : [];
  let appIcon =
    typeof project.appConfig.appIcon === 'string' && project.appConfig.appIcon.length <= 750_000
      ? project.appConfig.appIcon
      : undefined;

  const approxBytes = () =>
    JSON.stringify({ files, appIcon: appIcon || '' }).length;

  if (approxBytes() > maxBytes && appIcon && appIcon.length > 150_000) {
    appIcon = undefined;
  }
  if (approxBytes() > maxBytes) {
    // Keep smaller source files cleanly under 820KB
    const sorted = [...files].sort((a, b) => a.content.length - b.content.length);
    const kept: ProjectFile[] = [];
    let running = appIcon ? appIcon.length : 0;
    for (const f of sorted) {
      if (running + f.content.length + f.path.length + 32 > maxBytes) continue;
      kept.push(f);
      running += f.content.length + f.path.length + 32;
    }
    files = kept;
  }
  return { files, appIcon };
}

export async function syncProjectToFirestore(project: AppProject): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return;
  const uid = fbUser.uid;
  const docId = `proj_${project.id}`;
  const path = `users/${uid}/projects/${docId}`;
  const projRef = doc(firestoreDb, 'users', uid, 'projects', docId);
  try {
    const existing = await getDoc(projRef);
    const { files, appIcon } = fitSnapshotToFirestoreBudget(project);
    const permissions = Array.isArray(project.appConfig.permissions)
      ? project.appConfig.permissions.filter((p) => typeof p === 'string').slice(0, 40)
      : [];

    const payload: Record<string, unknown> = {
      serverProjectId: project.id,
      ownerUid: uid,
      name: project.name.slice(0, 120),
      stack: project.stack,
      packageName: project.packageName.slice(0, 128),
      versionName: project.versionName.slice(0, 32),
      versionCode: Math.max(1, project.versionCode),
      otaVersion: Math.max(1, project.appConfig.otaVersion || 1),
      identityVersion: Math.max(1, project.appConfig.identityVersion || 1),
      statusBarMode: project.appConfig.statusBarMode || (project.appConfig.fullscreen ? 'hidden' : 'default'),
      orientationMode: project.appConfig.orientationMode || 'portrait',
      autoRotateOnVideo: project.appConfig.autoRotateOnVideo !== false,
      notificationPromptEnabled: project.appConfig.notificationPromptEnabled !== false,
      hideScrollbar: project.appConfig.hideScrollbar !== false,
      splashEnabled: Boolean(project.appConfig.splashEnabled),
      splashDurationSec: Math.min(30, Math.max(1, Number(project.appConfig.splashDurationSec) || 3)),
      mediaControlsEnabled: project.appConfig.mediaControlsEnabled !== false,
      permissions,
      ...(files ? { files } : {}),
      ...(appIcon ? { appIcon } : existing.exists() ? { appIcon: deleteField() } : {}),
      ...(project.appConfig.splashMediaUrl && project.appConfig.splashMediaUrl.length <= 480_000
        ? { splashMediaUrl: project.appConfig.splashMediaUrl }
        : existing.exists()
          ? { splashMediaUrl: deleteField() }
          : {}),
      ...(project.appConfig.splashMediaType
        ? { splashMediaType: project.appConfig.splashMediaType }
        : existing.exists()
          ? { splashMediaType: deleteField() }
          : {}),
      createdAt: existing.exists() ? existing.data().createdAt || serverTimestamp() : serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(projRef, payload, { merge: existing.exists() });
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.WRITE, path);
    } catch {
      // Non-fatal cloud mirror
    }
  }
}

export async function deleteProjectFromFirestore(projectId: number, packageName?: string): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return;
  const uid = fbUser.uid;
  const docId = `proj_${projectId}`;
  const path = `users/${uid}/projects/${docId}`;
  try {
    await deleteDoc(doc(firestoreDb, 'users', uid, 'projects', docId));
    if (packageName) {
      const q = query(
        collection(firestoreDb, 'users', uid, 'projects'),
        where('ownerUid', '==', uid),
        where('packageName', '==', packageName.toLowerCase()),
        limit(10),
      );
      const snap = await getDocs(q);
      await Promise.all(snap.docs.map((d) => deleteDoc(d.ref)));
    }
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.DELETE, path);
    } catch {
      // Non-fatal cloud mirror
    }
  }
}

export interface CloudSavedProjectSnapshot {
  serverProjectId: number;
  name: string;
  stack: ProjectStack;
  packageName: string;
  versionName: string;
  versionCode: number;
  files?: ProjectFile[];
  appConfig: {
    otaVersion?: number;
    identityVersion?: number;
    statusBarMode?: 'default' | 'transparent' | 'hidden';
    orientationMode?: 'portrait' | 'landscape' | 'auto';
    autoRotateOnVideo?: boolean;
    notificationPromptEnabled?: boolean;
    hideScrollbar?: boolean;
    splashEnabled?: boolean;
    splashMediaUrl?: string;
    splashMediaType?: 'image' | 'video';
    splashDurationSec?: number;
    mediaControlsEnabled?: boolean;
    appIcon?: string;
    permissions?: string[];
  };
}

export async function listSyncedFirestoreProjects(): Promise<CloudSavedProjectSnapshot[]> {
  const fbUser = auth.currentUser;
  if (!fbUser) return [];
  const uid = fbUser.uid;
  const path = `users/${uid}/projects`;
  try {
    const q = query(collection(firestoreDb, path), where('ownerUid', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        serverProjectId: Number(data.serverProjectId || 0),
        name: String(data.name || ''),
        stack: (data.stack || 'web') as ProjectStack,
        packageName: String(data.packageName || ''),
        versionName: String(data.versionName || '1.0.0'),
        versionCode: Number(data.versionCode || 1),
        files: Array.isArray(data.files) ? (data.files as ProjectFile[]) : undefined,
        appConfig: {
          otaVersion: Number(data.otaVersion || 1),
          identityVersion: Number(data.identityVersion || 1),
          statusBarMode: data.statusBarMode,
          orientationMode: data.orientationMode,
          autoRotateOnVideo: data.autoRotateOnVideo,
          notificationPromptEnabled: data.notificationPromptEnabled,
          hideScrollbar: data.hideScrollbar,
          splashEnabled: data.splashEnabled,
          splashMediaUrl: data.splashMediaUrl,
          splashMediaType: data.splashMediaType,
          splashDurationSec: data.splashDurationSec,
          mediaControlsEnabled: data.mediaControlsEnabled,
          appIcon: data.appIcon,
          permissions: Array.isArray(data.permissions) ? data.permissions : undefined,
        },
      };
    });
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.LIST, path);
    } catch {
      return [];
    }
  }
}

export async function restoreProjectsFromFirestore(): Promise<number> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return 0;
  try {
    const cloudProjects = await listSyncedFirestoreProjects();
    if (cloudProjects.length === 0) return 0;
    const res = await apiRequest<{ restoredCount: number }>('/api/projects/restore-from-cloud', {
      method: 'POST',
      requireAuth: true,
      body: JSON.stringify({ projects: cloudProjects }),
    });
    return res.restoredCount || 0;
  } catch {
    return 0;
  }
}
