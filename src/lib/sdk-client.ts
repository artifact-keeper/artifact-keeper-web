/**
 * SDK client configuration for the Artifact Keeper web frontend.
 *
 * Configures the generated SDK's fetch-based client with:
 * - Cookie-based auth (httpOnly cookies sent via credentials: 'include')
 * - CSRF defense-in-depth custom header (X-Requested-With) on all requests
 * - Automatic 401 token refresh with mutex to prevent race conditions
 * - Dynamic baseUrl for remote instance proxy
 * - 403 SETUP_REQUIRED redirect to login
 *
 * Import this module (side-effect) before using any SDK functions:
 *   import '@/lib/sdk-client';
 */

import { client } from '@artifact-keeper/sdk/client';
import { redirectAfterSilentSso } from './silent-sso';
import {
  recentlyBecameVisible,
  UNFREEZE_REFRESH_RETRY_DELAY_MS,
} from './tab-unfreeze';
import {
  isIdempotentMethod,
  isOverloadStatus,
  retryOverloaded,
  withOverloadInfo,
} from './api/overload';

// ---------------------------------------------------------------------------
// CSRF defense-in-depth
// ---------------------------------------------------------------------------

/**
 * Custom header sent on every API request. Cross-site HTML forms cannot set
 * custom headers, so a request carrying this header could only have come from
 * our own JavaScript — the backend can require it on cookie-authenticated
 * mutating requests as a CSRF check (the header forces a CORS preflight that
 * cross-origin forms cannot satisfy). See the "CSRF protection" section of
 * the README for the full contract.
 */
export const CSRF_HEADER_NAME = 'X-Requested-With';
export const CSRF_HEADER_VALUE = 'XMLHttpRequest';

// ---------------------------------------------------------------------------
// Remote instance helpers
// ---------------------------------------------------------------------------

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || '';

function getActiveInstanceBaseUrl(): string {
  if (typeof window === 'undefined') return API_BASE_URL;
  try {
    const activeId = localStorage.getItem('ak_active_instance') || 'local';
    if (activeId === 'local') return API_BASE_URL;
    return `${API_BASE_URL}/api/v1/instances/${encodeURIComponent(activeId)}/proxy`;
  } catch {
    return API_BASE_URL;
  }
}

/**
 * Requests that belong to the browser's session with THIS backend and must
 * never be relayed to a remote instance, even while one is active:
 *
 * - the session endpoints (login, logout, refresh, TOTP verify, SSO): the
 *   proxy is authenticated by the local session cookie, so a login relayed
 *   to the remote could never restore it and a user whose local session
 *   expired while a remote instance was active had no way back in;
 * - the remote-instance registry itself (`/api/v1/instances...`): it lives
 *   on this backend, and a path that already carries the proxy prefix must
 *   not get it a second time (#829).
 */
const LOCAL_ONLY_PATHS = [
  /^\/api\/v1\/auth\/(login|logout|refresh|totp\/verify)\/?$/,
  /^\/api\/v1\/auth\/sso(\/|$)/,
  /^\/api\/v1\/instances(\/|$)/,
];

export function isLocalOnlyPath(pathname: string): boolean {
  return LOCAL_ONLY_PATHS.some((re) => re.test(pathname));
}

function isRemoteInstance(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const activeId = localStorage.getItem('ak_active_instance') || 'local';
    return activeId !== 'local';
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Configure the global SDK client
// ---------------------------------------------------------------------------

// The base URL never carries the remote-instance proxy prefix: the request
// interceptor below is the one place that adds it. Setting it here too made
// every SDK request go to /api/v1/instances/<id>/proxy/api/v1/instances/<id>/
// proxy/..., which the remote answered with 404 "Remote instance not found"
// (#829).
client.setConfig({
  baseUrl: API_BASE_URL,
  credentials: 'include',
});

// ---------------------------------------------------------------------------
// Request interceptor: dynamic baseUrl for remote instances
// ---------------------------------------------------------------------------

function prepareRequest(request: Request): Request {
  // CSRF defense-in-depth: attach the custom header to every request so the
  // backend can require it on cookie-authenticated mutations. The header is
  // copied onto the request before any further rewriting so retried requests
  // (401 refresh) inherit it via request.headers.
  const headers = new Headers(request.headers);
  headers.set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE);
  const withCsrfHeader = new Request(request, { headers });

  if (typeof window === 'undefined') return withCsrfHeader;
  if (!isRemoteInstance()) return withCsrfHeader;

  const base = getActiveInstanceBaseUrl();
  if (!base) return withCsrfHeader;

  // For remote instances, prepend the proxy path prefix to the existing URL.
  // Only modify the pathname; never rewrite protocol or host to prevent
  // open redirect attacks via localStorage instance poisoning.
  const url = new URL(withCsrfHeader.url);
  const target = new URL(base, window.location.origin);
  // The API path relative to the backend root, i.e. without any path that
  // NEXT_PUBLIC_API_URL itself carries.
  const apiRoot = new URL(API_BASE_URL || '/', window.location.origin).pathname.replace(/\/$/, '');
  const apiPath = apiRoot && url.pathname.startsWith(`${apiRoot}/`)
    ? url.pathname.slice(apiRoot.length)
    : url.pathname;
  if (isLocalOnlyPath(apiPath)) return withCsrfHeader;
  url.pathname = target.pathname + apiPath;

  return new Request(url.toString(), withCsrfHeader);
}

/** When each request was sent, on the `performance.now()` clock. */
const sentAt = new WeakMap<Request, number>();

client.interceptors.request.use((request) => {
  const prepared = prepareRequest(request);
  sentAt.set(prepared, performance.now());
  return prepared;
});

/**
 * Send a request again. The body of a sent request is used up (#1380), so it
 * comes from the options of the SDK call. Cloning every request before sending
 * would also work, but turns its body into a stream that is held in memory and
 * that the browser's network tools cannot show.
 */
function repeatRequest(
  request: Request,
  { body, bodySerializer, serializedBody }: SentOptions,
): Promise<Response> {
  const content = (bodySerializer ? serializedBody : body) as BodyInit | null | undefined;
  const headers = new Headers(request.headers);
  // The boundary in it belongs to the first request.
  if (content instanceof FormData) headers.delete('Content-Type');
  return fetch(new Request(request, { headers, ...(content && { body: content }) }));
}

/** The part of the SDK's request options that holds the body. */
interface SentOptions {
  body?: unknown;
  bodySerializer?: unknown;
  serializedBody?: unknown;
}

// ---------------------------------------------------------------------------
// Token refresh mutex
// ---------------------------------------------------------------------------

/** When the last refresh succeeded, on the `performance.now()` clock. */
let refreshedAt = -Infinity;

async function attemptRefresh(): Promise<boolean> {
  try {
    // Always the local session: with a remote instance active, the proxy
    // is still authenticated by this backend's cookies (#829).
    const refreshResponse = await fetch(
      `${API_BASE_URL}/api/v1/auth/refresh`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
        },
        body: '{}',
        credentials: 'include',
      }
    );
    return refreshResponse.ok;
  } catch {
    return false;
  }
}

let inflightRefresh: Promise<boolean> | null = null;

/**
 * Refresh the session from the httpOnly refresh cookie, at most one request at
 * a time: a caller that arrives while a refresh is running gets that refresh's
 * result instead of sending a second one. Two parallel refreshes can invalidate
 * each other when the backend rotates refresh tokens, which would turn a
 * recoverable expiry into a sign-out. Used by the 401 interceptor and by the
 * auth provider's initial load (#1084).
 */
export function refreshSession(): Promise<boolean> {
  if (inflightRefresh) return inflightRefresh;
  inflightRefresh = (async () => {
    let refreshed = await attemptRefresh();

    // #558: Chromium can fire the first request(s) after a frozen tab
    // reactivates before the cookie store reattaches, so the request -- and
    // the refresh it triggers -- goes out without cookies and fails
    // spuriously. When the tab only just became visible, wait a beat and try
    // the refresh once more before concluding the session is really gone.
    if (!refreshed && recentlyBecameVisible()) {
      await new Promise((resolve) =>
        setTimeout(resolve, UNFREEZE_REFRESH_RETRY_DELAY_MS)
      );
      refreshed = await attemptRefresh();
    }
    if (refreshed) refreshedAt = performance.now();
    return refreshed;
  })().finally(() => {
    inflightRefresh = null;
  });
  return inflightRefresh;
}

/**
 * Whether a 401 from `/auth/me` means the local session needs a refresh.
 *
 * With a remote instance active, `/auth/me` goes through the proxy, so its
 * 401 can come either from this backend (the local session behind the proxy
 * expired) or from the remote refusing its stored API key, and the two look
 * the same. Asking a local-only route that needs the local session tells them
 * apart: a 401 there means the local session expired; anything else means the
 * 401 came from the remote, and refreshing the local session would only
 * rotate it on every load (#1204). Without a remote instance the 401 is
 * always local.
 */
export async function localSessionExpired(): Promise<boolean> {
  return (await localSessionState()) === 'expired';
}

/**
 * The local session as `GET /api/v1/instances` sees it: `expired` on a 401,
 * `valid` on a 2xx, `unknown` otherwise (unreachable, 5xx). Without a remote
 * instance active it is reported `expired` so a 401 is always refreshed.
 */
export async function localSessionState(): Promise<'expired' | 'valid' | 'unknown'> {
  if (!isRemoteInstance()) return 'expired';
  try {
    // The remote-instance registry is local-only and needs the local session.
    // A plain fetch, so the 401 interceptor does not refresh on its own.
    const res = await fetch(`${API_BASE_URL}/api/v1/instances`, {
      headers: { [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE },
      credentials: 'include',
    });
    if (res.status === 401) return 'expired';
    return res.ok ? 'valid' : 'unknown';
  } catch {
    // Unreachable: a refresh would fail the same way.
    return 'unknown';
  }
}

/**
 * Window event fired when the active remote instance answered 401 while the
 * local session is still valid: the remote refused its stored API key
 * (#1227). The shell listens for it to say so instead of looking signed out.
 */
export const REMOTE_KEY_REJECTED_EVENT = 'ak:remote-key-rejected';

export function notifyRemoteKeyRejected(): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  window.dispatchEvent(new Event(REMOTE_KEY_REJECTED_EVENT));
}

/** Whether a request URL went through the remote-instance proxy. */
function isProxiedRequest(url: string): boolean {
  try {
    return /\/api\/v1\/instances\/[^/]+\/proxy(\/|$)/.test(new URL(url, window.location.origin).pathname);
  } catch {
    return false;
  }
}

function goToLogin(): void {
  redirectAfterSilentSso(() => {
    if (!window.location.pathname.startsWith('/login')) {
      window.location.href = '/login';
    }
  });
}

/**
 * Backend 428: the account must change its password first. `/auth/me` does not
 * report that, so after a page load this answer is the only sign of it (#1408).
 * A 428 through the remote-instance proxy is about the account at the remote,
 * which the form here cannot change.
 */
export function goToPasswordChange(url: string): void {
  if (typeof window === 'undefined' || isProxiedRequest(url)) return;
  const { pathname } = window.location;
  if (pathname.startsWith('/login') || pathname.startsWith('/change-password')) return;
  window.location.href = '/change-password';
}

/**
 * A 401 that refuses a password or two-factor code the user typed, not the
 * session. The server has checked it and may have counted it toward the
 * account lockout, so such a request must not be sent again.
 */
const TYPED_SECRET_REFUSED =
  /"message"\s*:\s*"(Invalid password|Invalid TOTP code|Current password is incorrect|Too many invalid two-factor codes)/;

/**
 * Sign-in routes: a 401 here answers the sign-in itself, and repeating it would
 * check the password or code twice. `/auth/me` is how the auth provider asks
 * whether anyone is signed in; it refreshes on its own (#1084).
 */
const SIGN_IN_PATHS = /\/api\/v1\/auth\/(me|refresh|login|totp\/verify|sso)([/?]|$)/;

/** Whether `/auth/me` has named a signed-in user since the page was loaded. */
let signedIn = false;

/**
 * Handle a 401: refresh the session if it has expired. Resolves `true` when
 * the request can be sent once more. A request sent before the last successful
 * refresh only needs repeating, so parallel 401s cause one refresh however late
 * they arrive.
 *
 * When the refresh fails, the browser goes to /login if `loginNeeded`. By
 * default that is only when a session has ended: an anonymous visitor of an
 * instance with guest access stays on the page.
 */
export async function renewSession(
  url: string,
  body: string,
  sentAt: number,
  loginNeeded = signedIn,
): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (SIGN_IN_PATHS.test(url) || TYPED_SECRET_REFUSED.test(body)) return false;

  // A 401 relayed through the remote-instance proxy comes either from this
  // backend (the local session expired) or from the remote refusing its
  // stored API key. Refresh only in the first case; in the second, refreshing
  // would rotate the local session on every remote request and then send a
  // signed-in user to /login (#1227).
  if (sentAt > refreshedAt && isProxiedRequest(url)) {
    const local = await localSessionState();
    if (local !== 'expired' && sentAt > refreshedAt) {
      if (local === 'valid') notifyRemoteKeyRejected();
      return false;
    }
  }

  // The #558 unfreeze retry lives inside `refreshSession`.
  if (sentAt <= refreshedAt || (await refreshSession())) return true;
  if (loginNeeded) goToLogin();
  return false;
}

// ---------------------------------------------------------------------------
// Response interceptor: 401 refresh + 403 SETUP_REQUIRED
// ---------------------------------------------------------------------------

client.interceptors.response.use(async (response, request, options) => {
  // --- 403 SETUP_REQUIRED redirect ---
  if (
    response.status === 403 &&
    typeof window !== 'undefined' &&
    !window.location.pathname.startsWith('/login') &&
    !window.location.pathname.startsWith('/change-password')
  ) {
    try {
      const cloned = response.clone();
      const body = await cloned.json();
      if (body?.error === 'SETUP_REQUIRED') {
        window.location.href = '/login';
        return response;
      }
    } catch {
      // Not JSON, ignore
    }
  }

  if (response.status === 428) goToPasswordChange(request.url);

  if (response.ok && /\/api\/v1\/auth\/me$/.test(request.url)) signedIn = true;
  if (/\/api\/v1\/auth\/logout$/.test(request.url)) signedIn = false;

  // --- 401 token refresh ---
  if (response.status !== 401 || typeof window === 'undefined') return response;

  const body = await response.clone().text().catch(() => '');
  if (!(await renewSession(request.url, body, sentAt.get(request) ?? Infinity, true))) return response;

  // Cookies are updated by the refresh response.
  return repeatRequest(request, options);
});

// ---------------------------------------------------------------------------
// Overload: 503 / 429 retry for GET and HEAD, and the status on the error
// ---------------------------------------------------------------------------

// Registered after the 401 interceptor, which passes a 503 or 429 through
// untouched. GET and HEAD carry no body, so the request can be sent again as
// is; mutations are never resent (#1281).
client.interceptors.response.use(async (response, request) => {
  if (!isOverloadStatus(response.status) || !isIdempotentMethod(request.method)) {
    return response;
  }
  return retryOverloaded(response, () => fetch(new Request(request)), {
    method: request.method,
    signal: request.signal,
  });
});

// The SDK throws only the response body. Put the status and Retry-After on
// it so the UI can say "busy, try again in N seconds" for a shed mutation and
// TanStack Query does not retry what was already retried.
client.interceptors.error.use((error, response) => withOverloadInfo(error, response));

export { client };
export { getActiveInstanceBaseUrl };
