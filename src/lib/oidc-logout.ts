/**
 * OIDC RP-initiated logout (#1272, backend artifact-keeper#6505).
 *
 * From backend 1.13.0, `POST /api/v1/auth/logout` answers a JSON body that
 * carries `end_session_url` when this browser signed in through an OIDC
 * provider with `attribute_mapping.rp_initiated_logout` on: the provider's
 * `end_session_endpoint` with `client_id`, `id_token_hint` and the
 * configured `post_logout_redirect_uri`. Otherwise the body is `{}` (and on
 * 1.12.x it is empty), and sign-out stays local.
 */

/** Hosts a plain-http end-session URL may point at (a local IdP in development). */
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The `end_session_url` of a logout response body, when it is safe to send
 * the whole window to: an absolute https URL (http only on a loopback host)
 * without credentials. Anything else, including a missing or non-string
 * value, is `null`, and the sign-out stays local.
 */
export function safeEndSessionUrl(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const raw = (body as { end_session_url?: unknown }).end_session_url;
  if (typeof raw !== "string") return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  const secure =
    url.protocol === "https:" ||
    (url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname));
  return secure ? url.href : null;
}
