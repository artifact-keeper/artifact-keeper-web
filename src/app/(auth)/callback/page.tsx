"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/providers/auth-provider";
import { CSRF_HEADER_NAME, CSRF_HEADER_VALUE } from "@/lib/sdk-client";
import { useDocumentTitle } from "@/hooks/use-document-title";
import { totpChallengeToken } from "@/lib/totp-challenge";
import {
  clearSilentSsoAttempt,
  consumeSilentSsoReturnTo,
  markSilentSsoAttempted,
} from "@/lib/silent-sso";

function getSsoErrorMessage(errorCode: string | null): string {
  const messages: Record<string, string> = {
    access_denied: "Access was denied by the identity provider.",
    invalid_request: "The authentication request was invalid.",
    server_error: "The identity provider encountered an error.",
    temporarily_unavailable: "The identity provider is temporarily unavailable.",
    expired: "The authentication session has expired. Please try again.",
    login_failed: "The identity provider reported an error. Please try again.",
    invalid_code: "The authentication code is invalid or has expired.",
  };
  if (!errorCode) return "Authentication failed. Please try again.";
  return messages[errorCode] || "Authentication failed. Please try again.";
}

/**
 * artifact-keeper#5486: the backend redeems an exchange code only in the
 * browser that started the sign-in (an HttpOnly `ak_sso_bind_*` cookie scoped
 * to `/api/v1/auth/sso`, which `credentials: "include"` sends). A code opened
 * anywhere else is refused with 401 `AUTH_ERROR` and this message prefix; the
 * backend has no dedicated error code for it.
 */
const SSO_BROWSER_MISMATCH_PREFIX = "This sign-in was not started in this browser";

function isSsoBrowserMismatch(status: number, body: unknown): boolean {
  if (status !== 401 || typeof body !== "object" || body === null) return false;
  const message = (body as { message?: unknown }).message;
  return typeof message === "string" && message.startsWith(SSO_BROWSER_MISMATCH_PREFIX);
}

function scrubCodeFromLocation(): void {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("code")) return;
  url.searchParams.delete("code");
  window.history.replaceState(
    window.history.state,
    "",
    url.pathname + url.search + url.hash
  );
}

function CallbackHandler() {
  useDocumentTitle("Signing In");
  const router = useRouter();
  const searchParams = useSearchParams();
  const { refreshUser, beginTotpChallenge } = useAuth();

  // Captured once: the effect below scrubs `code` from the URL (#1153), and
  // Next.js syncs `history.replaceState` into `useSearchParams`, so reading it
  // live would flip to "no code received" mid-exchange.
  const [code] = useState(() => searchParams.get("code"));
  const urlError = searchParams.get("error");
  // Set by the backend when a silent (`prompt=none`) check-sso probe found no
  // live IdP session. That is the EXPECTED outcome for an anonymous visitor:
  // never an error, never an error UI. See src/lib/silent-sso.ts.
  const silentDenied = searchParams.get("silent_denied") === "1";

  // Derive error state from URL params without calling setState in the
  // effect. A silent-probe denial is NOT an error: it never renders anything
  // beyond the transient spinner.
  const immediateError = silentDenied
    ? null
    : urlError
      ? getSsoErrorMessage(urlError)
      : !code
        ? "Authentication failed. No authorization code received from the identity provider."
        : null;

  const [error, setError] = useState<string | null>(immediateError);

  useEffect(() => {
    // #1153: the code is single use; drop it from the address bar and history
    // before anything else runs, so no outcome (success, refused exchange,
    // network failure) leaves `/callback?code=...` behind. Other params
    // (`error`, `silent_denied`) are kept.
    scrubCodeFromLocation();

    if (silentDenied) {
      // Remain anonymous: record the attempt (belt-and-braces — the probe
      // initiator already recorded it before navigating) and put the visitor
      // back where they were, with no error surface of any kind.
      markSilentSsoAttempted();
      router.replace(consumeSilentSsoReturnTo() ?? "/");
      return;
    }

    if (immediateError) return;

    // Exchange the single-use code for tokens via a secure POST request
    const exchangeCode = async () => {
      try {
        const response = await fetch("/api/v1/auth/sso/exchange", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
          },
          credentials: "include",
          body: JSON.stringify({ code }),
        });

        if (!response.ok) {
          const body = await response.json().catch(() => null);
          if (isSsoBrowserMismatch(response.status, body)) {
            // The code belongs to another browser and will never work here,
            // so the only way on is a new sign-in from this browser.
            setError(
              "This sign-in was finished in a different browser than the one that started it, or it expired. Start the sign-in again from this browser."
            );
            return;
          }
          const ERROR_MESSAGES: Record<string, string> = {
            invalid_state: "SSO session expired. Please try again.",
            invalid_code: "Authorization failed. Please try again.",
            provider_error: "Identity provider returned an error.",
            user_disabled: "Your account has been disabled.",
          };
          const message =
            (body?.error && ERROR_MESSAGES[body.error]) ||
            (body?.code && ERROR_MESSAGES[body.code]) ||
            "Authentication failed. Please try again.";
          setError(message);
          return;
        }

        // A stored return path marks a silent (`prompt=none`) round trip;
        // explicit sign-ins clear it before leaving for the IdP.
        const silentReturnTo = consumeSilentSsoReturnTo();

        // artifact-keeper#5484: an account with TOTP enrolled gets no session
        // from the exchange (no cookies, empty tokens), only a TOTP token.
        const body: unknown = await Promise.resolve()
          .then(() => response.json())
          .catch(() => null);
        const totpToken = totpChallengeToken(body);
        if (totpToken !== null) {
          if (silentReturnTo !== null) {
            // A background probe must never prompt: stay anonymous as for
            // silent_denied. An explicit sign-in runs the TOTP step.
            markSilentSsoAttempted();
            router.replace(silentReturnTo);
            return;
          }
          // The login page renders the TOTP form from this state and
          // `verifyTotp` redeems the token, which sets the session cookies.
          beginTotpChallenge(totpToken);
          router.replace("/login");
          return;
        }

        // Tokens are now set as httpOnly cookies by the backend.
        // No need to store them in localStorage.
        // Signed in: reset the silent-SSO once-per-session guard so the next
        // anonymous session can probe again, and land back on the page a
        // silent attempt started from (explicit logins have no stored return
        // path and land on "/" as before).
        clearSilentSsoAttempt();
        await refreshUser();
        router.replace(silentReturnTo ?? "/");
      } catch {
        setError("Failed to complete sign-in. Please try again.");
      }
    };

    exchangeCode();
  }, [code, immediateError, silentDenied, refreshUser, beginTotpChallenge, router]);

  if (error) {
    return (
      <Card className="border-0 shadow-lg">
        <CardContent className="pt-6">
          <Alert variant="destructive">
            <AlertTitle>SSO Login Failed</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
          <div className="mt-4 flex justify-center">
            <Button variant="outline" onClick={() => router.push("/login")}>
              Back to Login
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="border-0 shadow-lg">
      <CardContent className="flex flex-col items-center justify-center py-12">
        <Loader2 className="size-8 animate-spin text-muted-foreground mb-4" />
        <p className="text-sm text-muted-foreground">
          Completing sign-in...
        </p>
      </CardContent>
    </Card>
  );
}

export default function SsoCallbackPage() {
  return (
    <Suspense
      fallback={
        <Card className="border-0 shadow-lg">
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Loader2 className="size-8 animate-spin text-muted-foreground mb-4" />
            <p className="text-sm text-muted-foreground">Loading...</p>
          </CardContent>
        </Card>
      }
    >
      <CallbackHandler />
    </Suspense>
  );
}
