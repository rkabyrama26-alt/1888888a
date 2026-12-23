import { auth } from '../lib/firebase.ts';

const AUTH_TOKEN_STORAGE_KEY = 'appbuilder_auth_token';

let memoryBearerToken: string | null = (() => {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(AUTH_TOKEN_STORAGE_KEY) : null;
  } catch {
    return null;
  }
})();

export function setMemoryAuthToken(token: string | null) {
  memoryBearerToken = token;
  try {
    if (typeof localStorage !== 'undefined') {
      if (token) {
        localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
      } else {
        localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
      }
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function getMemoryAuthToken(): string | null {
  return memoryBearerToken;
}

const PUBLIC_AUTH_PATHS = new Set([
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/forgot-password',
  '/api/auth/reset-password',
  '/api/auth/admin/status',
  '/api/auth/admin/claim',
]);

async function waitForFirebaseReady(timeoutMs = 3000): Promise<void> {
  await Promise.race([
    auth.authStateReady(),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
}

async function resolveBearerToken(): Promise<string | null> {
  if (memoryBearerToken) return memoryBearerToken;
  try {
    await waitForFirebaseReady();
    if (auth.currentUser) {
      return await auth.currentUser.getIdToken();
    }
  } catch {
    // Ignore Firebase readiness error if not signed in via Google
  }
  return null;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { requireAuth?: boolean } = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (typeof options.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const cleanPath = path.split('?')[0] || path;
  const skipImplicitAuth =
    !options.requireAuth &&
    (PUBLIC_AUTH_PATHS.has(cleanPath) || cleanPath.startsWith('/api/public/'));

  if (!headers.has('Authorization') && !skipImplicitAuth) {
    const token = await resolveBearerToken();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    } else if (options.requireAuth) {
      throw new Error('يرجى تسجيل الدخول أولاً للمتابعة.');
    }
  } else if (!headers.has('Authorization') && options.requireAuth) {
    throw new Error('يرجى تسجيل الدخول أولاً للمتابعة.');
  }

  const res = await fetch(path, {
    ...options,
    headers,
  });

  if (!res.ok) {
    if (res.status === 401 && memoryBearerToken) {
      setMemoryAuthToken(null);
    }
    let message = `خطأ في الخادم (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) message = data.error;
    } catch {
      // Ignore parse error
    }
    throw new Error(message);
  }

  return (await res.json()) as T;
}

export async function downloadBuildArtifact(buildId: number, fallbackName: string): Promise<void> {
  const token = await resolveBearerToken();
  if (!token) {
    throw new Error('يرجى تسجيل الدخول لتحميل الحزمة.');
  }

  try {
    const ticketRes = await fetch(`/api/builds/${buildId}/download-ticket`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (ticketRes.ok) {
      const data = (await ticketRes.json()) as { downloadUrl?: string; fileName?: string };
      if (data.downloadUrl) {
        const a = document.createElement('a');
        a.href = data.downloadUrl;
        a.download = data.fileName || fallbackName;
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        a.remove();
        return;
      }
    }
  } catch {
    // Fallback to authenticated blob download below
  }

  const res = await fetch(`/api/builds/${buildId}/download`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    let msg = 'تعذر تحميل ملف التطبيق.';
    try {
      const d = (await res.json()) as { error?: string };
      if (d.error) msg = d.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15_000);
}

export async function downloadAuthenticatedFile(
  path: string,
  fallbackName: string,
): Promise<void> {
  const token = await resolveBearerToken();
  if (!token) {
    throw new Error('يرجى تسجيل الدخول للمتابعة.');
  }
  const res = await fetch(path, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    let msg = 'تعذر تحميل الملف المطلوب.';
    try {
      const d = (await res.json()) as { error?: string };
      if (d.error) msg = d.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15_000);
}
