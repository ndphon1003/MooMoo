export type Session = {
  userId: string;
  displayName: string;
  token: string;
  expiresAt: number;
};

export type AuthResponse = {
  user: { id: string; displayName: string };
  accessToken: string;
  expiresIn: number;
};

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const key = 'moomoo.web.session.v1';

// Tab-local, deliberately not shared with other demo users or with the native app.
export function readSession(): Session | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? 'null') as Session | null;
    if (value?.token && value.userId && value.expiresAt > Date.now()) return value;
    sessionStorage.removeItem(key);
  } catch {
    // Storage may be unavailable in private browsing.
  }
  return null;
}

export function storeSession(value: Session | null) {
  try {
    if (value) sessionStorage.setItem(key, JSON.stringify(value));
    else sessionStorage.removeItem(key);
  } catch {
    // In-memory session still works.
  }
}

export function sessionFrom(auth: AuthResponse): Session {
  return {
    userId: auth.user.id,
    displayName: auth.user.displayName,
    token: auth.accessToken,
    expiresAt: Date.now() + auth.expiresIn * 1000,
  };
}

export function money(amount: string | bigint) {
  try {
    return BigInt(amount).toLocaleString('vi-VN') + ' ₫';
  } catch {
    return '—';
  }
}

export async function request<T>(
  path: string,
  token?: string,
  options: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  if (!path.startsWith('/api/') || path.startsWith('//')) throw new Error('Invalid API path');
  const headers = new Headers();
  if (token) headers.set('Authorization', 'Bearer ' + token);
  const form = options.body instanceof FormData;
  if (options.body !== undefined && !form) headers.set('Content-Type', 'application/json');
  const response = await fetch(path, {
    method: options.method ?? 'GET',
    headers,
    body: form ? (options.body as FormData) : JSON.stringify(options.body),
    signal: options.signal,
    cache: 'no-store',
    redirect: 'error',
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(
      response.status,
      data?.error?.code ?? 'http_' + response.status,
      data?.error?.message ?? 'Không thể kết nối máy chủ. Vui lòng thử lại.',
    );
  }
  return data as T;
}
