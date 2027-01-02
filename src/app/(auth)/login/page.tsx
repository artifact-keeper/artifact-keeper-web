"use client";

import { useDocumentTitle } from "@/hooks/use-document-title";

import { useState, useEffect, useMemo, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import Image from "next/image";
import { Loader2, LogIn, Shield, Terminal } from "lucide-react";
import { useAuth } from "@/providers/auth-provider";
import { toUserMessage } from "@/lib/error-utils";
import {
  INVALID_CREDENTIALS_MESSAGE,
  REPEATED_FAILURE_HINT,
  REPEATED_FAILURE_THRESHOLD,
  isCredentialRejection,
  rateLimitMessage,
  sameOriginLoginUrl,
} from "@/lib/sign-in-guards";
import { ssoApi } from "@/lib/api/sso";
import { clearSilentSsoReturnTo } from "@/lib/silent-sso";
import { useSystemConfig } from "@/providers/system-config-provider";
import type { SsoProvider } from "@/types/sso";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { Separator } from "@/components/ui/separator";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";

const loginSchema = z.object({
  username: z.string().min(1, "Username is required"),
  password: z.string().min(1, "Password is required"),
});

type LoginValues = z.infer<typeof loginSchema>;

type SelectedProvider =
  | { type: "local" }
  | { type: "ldap"; id: string; name: string };

// The authenticator's 6 digits, or a backup code (XXXX-XXXX, hyphen optional).
const SECOND_FACTOR_CODE = /^(\d{6}|[0-9A-Z]{4}-?[0-9A-Z]{4})$/;

// Names admins commonly leave at their default / placeholder value. When the
// provider's display name is one of these, "Sign in with {name}" reads as
// gibberish ("Sign in with default") — see issue #351. Match case-insensitively.
const GENERIC_PROVIDER_NAMES = new Set(["default", "primary", "main", "sso"]);

// Fallback labels by protocol when the provider's name is generic/empty —
// at least tells the user which protocol they're authenticating with.
const GENERIC_LABEL_BY_PROTOCOL: Partial<
  Record<SsoProvider["provider_type"], string>
> = {
  oidc: "Sign in with SSO (OIDC)",
  saml: "Sign in with SSO (SAML)",
};

/**
 * Which credentials tab is active (#899). `chosen` is the tab the user clicked,
 * or null before they have clicked one. The "Local" tab is the default only
 * when local login is offered at all; when the backend reports it disabled
 * (and neither `?fallback=local` nor first-time setup asks for it), the first
 * LDAP provider is selected instead, so the first form a user sees is one the
 * server will accept. A chosen tab that is no longer offered (the provider
 * list or config changed under it) falls back the same way.
 */
export function resolveSelectedProvider(
  chosen: SelectedProvider | null,
  localOffered: boolean,
  ldapProviders: readonly SsoProvider[],
): SelectedProvider {
  if (
    chosen?.type === "ldap" &&
    ldapProviders.some((p) => p.id === chosen.id)
  ) {
    return chosen;
  }
  if (chosen?.type === "local" && localOffered) return chosen;
  const first = ldapProviders[0];
  if (localOffered || !first) return { type: "local" };
  return { type: "ldap", id: first.id, name: first.name };
}

export function ssoButtonLabel(provider: SsoProvider): string {
  const name = provider.name?.trim();
  if (!name || GENERIC_PROVIDER_NAMES.has(name.toLowerCase())) {
    return GENERIC_LABEL_BY_PROTOCOL[provider.provider_type] ?? "Sign in with SSO";
  }
  return `Sign in with ${name}`;
}

function LoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { login, refreshUser, setupRequired, setupPasswordHint, totpRequired, verifyTotp, beginTotpChallenge, clearTotpRequired } = useAuth();
  const { config: systemConfig, isLoading: systemConfigLoading } =
    useSystemConfig();
  // Absent on backends predating the flag; the parser defaults it to true so
  // those deployments keep a working login form.
  const localLoginEnabled = systemConfig.auth.local_login_enabled;
  const [error, setError] = useState<string | null>(null);
  // Rejected sign-ins in this tab, whatever the username (#1239).
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [totpCode, setTotpCode] = useState("");
  const [ssoProviders, setSsoProviders] = useState<SsoProvider[]>([]);
  const [providersLoaded, setProvidersLoaded] = useState(false);
  // null until the user picks a tab; the effective tab is derived below.
  const [chosenProvider, setSelectedProvider] =
    useState<SelectedProvider | null>(null);

  useEffect(() => {
    ssoApi
      .listProviders()
      .then(setSsoProviders)
      .catch(() => {
        // Swallow the error: an unreachable SSO endpoint shouldn't block local
        // login. providersLoaded still flips so the form can render its
        // fail-safe state (showing the local form).
      })
      .finally(() => setProvidersLoaded(true));
  }, []);

  const ldapProviders = useMemo(
    () => ssoProviders.filter((p) => p.provider_type === "ldap"),
    [ssoProviders]
  );

  const redirectProviders = useMemo(
    () =>
      ssoProviders.filter(
        (p) => p.provider_type === "oidc" || p.provider_type === "saml"
      ),
    [ssoProviders]
  );

  // The local username/password form is consumed by either local password
  // login (the built-in admin account) or LDAP. `auth.local_login_enabled`
  // from GET /api/v1/system/config is the backend's own answer to "should this
  // form be offered": true when no SSO provider is enabled, and under SSO only
  // when the operator set ALLOW_LOCAL_ADMIN_LOGIN without setting
  // SSO_DISABLE_ADMIN_BREAK_GLASS. Rendering the form when it is false is
  // misleading for the ordinary user, because their credentials are rejected
  // (issue #350).
  //
  // The flag is narrower than the login endpoint's own gate, though: under SSO
  // a verified admin keeps a break-glass password path by default (backend
  // #443) that the flag deliberately does not advertise. So `?fallback=local`
  // is not a vestige of the old heuristic, it is the supported way for an admin
  // to reach a form that the server will in fact accept. Safe to expose,
  // because the endpoint enforces the policy itself and rejects everyone else.
  //
  // LDAP is orthogonal: the form is how LDAP credentials are entered, so an
  // enabled LDAP provider shows it regardless of the flag. First-time setup
  // shows it too, so an admin can complete the initial password change with
  // the bootstrap account.
  const forceLocalFallback = searchParams?.get("fallback")?.toLowerCase() === "local";
  // Whether local (non-LDAP) password login is offered, as its own form or
  // as the "Local" tab next to the LDAP providers (#899).
  const localLoginOffered =
    forceLocalFallback || setupRequired || localLoginEnabled;
  const showLocalForm = localLoginOffered || ldapProviders.length > 0;
  const selectedProvider = resolveSelectedProvider(
    chosenProvider,
    localLoginOffered,
    ldapProviders,
  );
  // The tab bar only appears when there is a choice to make: with local
  // login off and a single LDAP provider, its form is shown directly.
  const showProviderTabs =
    ldapProviders.length > (localLoginOffered ? 0 : 1);

  // Both the provider list and the system config feed the form decision, so
  // wait for both before rendering sign-in options. `?fallback=local` short
  // -circuits the wait: neither request is bounded by anything the page
  // controls, and a request that hangs rather than fails would otherwise pin
  // this to false forever and leave a permanent spinner with the escape hatch
  // trapped behind the very condition it exists to escape.
  const optionsLoaded =
    forceLocalFallback || (providersLoaded && !systemConfigLoading);

  const form = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      username: "",
      password: "",
    },
  });

  async function onSubmit(values: LoginValues) {
    setIsLoading(true);
    setError(null);
    try {
      if (selectedProvider.type === "ldap") {
        const result = await ssoApi.ldapLogin(
          selectedProvider.id,
          values.username,
          values.password
        );
        if (result.kind === "totp") {
          // artifact-keeper#5484: the directory password is one factor. The
          // component re-renders with the TOTP form, as for local login.
          beginTotpChallenge(result.totpToken);
          return;
        }
        // Tokens are set as httpOnly cookies by the backend
        await refreshUser();
        router.push("/");
      } else {
        const result = await login(
          values.username,
          values.password
        );
        if (result === "totp") {
          // Component will re-render with TOTP form
        } else if (result) {
          router.push("/change-password");
        } else {
          router.push("/");
        }
      }
    } catch (err) {
      // #1153: never echo the backend's 401 text for a password sign-in, so
      // the page cannot tell an unknown user from a wrong password. A locked
      // account gets the same 401 from the backend (#1239), so there is no
      // lockout state to show here.
      if (isCredentialRejection(err)) {
        setFailedAttempts((n) => n + 1);
        setError(INVALID_CREDENTIALS_MESSAGE);
      } else {
        setError(
          rateLimitMessage(err) ??
            toUserMessage(err, "Login failed. Please check your credentials.")
        );
      }
    } finally {
      setIsLoading(false);
    }
  }

  async function onTotpSubmit(e: React.FormEvent) {
    e.preventDefault();
    setIsLoading(true);
    setError(null);
    try {
      await verifyTotp(totpCode);
      router.push("/");
    } catch (err) {
      setError(toUserMessage(err, "Invalid TOTP code"));
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <>
      {setupRequired && (
        <Alert className="mb-4 border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/30">
          <Terminal className="size-4 text-amber-600 dark:text-amber-400" />
          <AlertTitle className="text-amber-800 dark:text-amber-200">First-Time Setup</AlertTitle>
          <AlertDescription>
            <p>A random admin password was generated. Retrieve it from the server:</p>
            {/*
              The deployment default (Docker Compose) is baked in here, but an
              operator can override the retrieval instruction via the backend's
              SETUP_PASSWORD_HINT env var (artifact-keeper#2802) so Kubernetes
              and packaged installs can show the right command. When the backend
              provides a hint we render it verbatim; otherwise the built-in
              Docker Compose instruction below is shown unchanged.
            */}
            <code className="mt-1.5 block rounded bg-amber-100 px-2 py-1.5 font-mono text-xs break-all whitespace-pre-wrap dark:bg-amber-950/50">
              {setupPasswordHint ?? "docker exec artifact-keeper-backend cat /data/storage/admin.password"}
            </code>
            <p className="mt-1.5">
              Log in with username <strong>admin</strong> and the password from the file.
            </p>
          </AlertDescription>
        </Alert>
      )}
      {searchParams?.get("password_changed") && !totpRequired && (
        <Alert className="mb-4">
          <AlertTitle>Password changed</AlertTitle>
          <AlertDescription>Sign in with your new password.</AlertDescription>
        </Alert>
      )}
      {totpRequired ? (
        <Card className="border-0 shadow-lg">
          <CardHeader className="text-center pb-2">
            <div className="mx-auto mb-4 flex size-14 items-center justify-center rounded-full bg-primary/10">
              <Shield className="size-7 text-primary" />
            </div>
            <CardTitle className="text-xl">Two-Factor Authentication</CardTitle>
            <CardDescription>Enter the 6-digit code from your authenticator app</CardDescription>
          </CardHeader>
          <CardContent>
            {error && (
              <div className="mb-4 rounded-lg bg-destructive/10 px-4 py-3 text-sm text-destructive">
                {error}
              </div>
            )}
            <form onSubmit={onTotpSubmit} className="space-y-4">
              <div className="flex justify-center">
                <Input
                  value={totpCode}
                  onChange={(e) =>
                    setTotpCode(e.target.value.replace(/[^0-9a-z-]/gi, "").toUpperCase().slice(0, 9))
                  }
                  placeholder="000000"
                  className="w-48 text-center font-mono text-2xl tracking-widest"
                  autoFocus
                  disabled={isLoading}
                />
              </div>
              <p className="text-center text-xs text-muted-foreground">
                You can also use a backup code
              </p>
              <Button type="submit" className="w-full" size="lg" disabled={isLoading || !SECOND_FACTOR_CODE.test(totpCode)}>
                {isLoading ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    Verifying...
                  </>
                ) : (
                  "Verify"
                )}
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="w-full"
                onClick={() => {
                  clearTotpRequired();
                  setTotpCode("");
                  setError(null);
                }}
              >
                Back to login
              </Button>
            </form>
          </CardContent>
        </Card>
      ) : (
        <Card className="border-0 shadow-lg">
        <CardHeader className="text-center pb-2">
          <div className="mx-auto mb-4 flex size-14 items-center justify-center">
            <Image
              src="/logo-96.png"
              alt="Artifact Keeper"
              width={48}
              height={48}
            />
          </div>
          <CardTitle className="text-xl">Artifact Keeper</CardTitle>
          <CardDescription>{setupRequired ? "Complete first-time setup" : "Sign in to your account"}</CardDescription>
        </CardHeader>
        <CardContent>
          {error && (
            <div className="mb-4 rounded-lg bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {error}
            </div>
          )}
          {failedAttempts >= REPEATED_FAILURE_THRESHOLD && (
            <p className="mb-4 text-sm text-muted-foreground">
              {REPEATED_FAILURE_HINT}
            </p>
          )}

          {optionsLoaded && showProviderTabs && (
            <div
              role="tablist"
              aria-label="Sign-in method"
              className="mb-4 flex gap-1 rounded-lg bg-muted p-1"
            >
              {localLoginOffered && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={selectedProvider.type === "local"}
                  className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                    selectedProvider.type === "local"
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                  onClick={() => setSelectedProvider({ type: "local" })}
                >
                  Local
                </button>
              )}
              {ldapProviders.map((provider) => (
                <button
                  key={provider.id}
                  type="button"
                  role="tab"
                  aria-selected={
                    selectedProvider.type === "ldap" &&
                    selectedProvider.id === provider.id
                  }
                  className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                    selectedProvider.type === "ldap" &&
                    selectedProvider.id === provider.id
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                  onClick={() =>
                    setSelectedProvider({
                      type: "ldap",
                      id: provider.id,
                      name: provider.name,
                    })
                  }
                >
                  {provider.name}
                </button>
              ))}
            </div>
          )}

          {!optionsLoaded && (
            // While the SSO providers list or the system config is in flight we
            // can't decide whether to render the form. A skeleton avoids the
            // visible flicker where the form briefly renders then disappears
            // once the real sign-in options resolve.
            <div className="flex items-center justify-center py-8" aria-busy="true">
              <Loader2 className="size-5 animate-spin text-muted-foreground" />
              <span className="sr-only">Loading sign-in options</span>
            </div>
          )}

          {optionsLoaded &&
            !showProviderTabs &&
            selectedProvider.type === "ldap" && (
              <p className="mb-4 text-center text-sm text-muted-foreground">
                Sign in with your {selectedProvider.name} account
              </p>
            )}

          {optionsLoaded && showLocalForm && (
            <Form {...form}>
              <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
                <FormField
                  control={form.control}
                  name="username"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Username</FormLabel>
                      <FormControl>
                        <Input
                          placeholder="Enter your username"
                          autoComplete="username"
                          disabled={isLoading}
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="password"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Password</FormLabel>
                      <FormControl>
                        <Input
                          type="password"
                          placeholder="Enter your password"
                          autoComplete="current-password"
                          disabled={isLoading}
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <Button
                  type="submit"
                  className="w-full"
                  size="lg"
                  disabled={isLoading}
                >
                  {isLoading ? (
                    <>
                      <Loader2 className="size-4 animate-spin" />
                      Signing in...
                    </>
                  ) : (
                    "Sign In"
                  )}
                </Button>
              </form>
            </Form>
          )}

          {optionsLoaded && !localLoginOffered && ldapProviders.length > 0 && (
            // With an LDAP provider enabled and local login not advertised,
            // every form on the page binds to LDAP, so the built-in admin had
            // no visible way back to its own password (#4857). Point at the
            // existing ?fallback=local escape hatch instead of advertising the
            // break-glass path in the backend flag: the login endpoint still
            // enforces the policy and rejects everyone but a verified admin.
            <div className="mt-3 text-center">
              <Button
                type="button"
                variant="link"
                size="sm"
                className="h-auto p-0 text-xs text-muted-foreground"
                onClick={() => router.push("/login?fallback=local")}
              >
                Sign in with a local account
              </Button>
            </div>
          )}

          {optionsLoaded && redirectProviders.length > 0 && (
            <>
              {showLocalForm && (
                <div className="relative my-4">
                  <Separator />
                  <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-card px-2 text-xs text-muted-foreground">
                    or continue with
                  </span>
                </div>
              )}
              <div className="space-y-2">
                {redirectProviders.map((provider) => (
                  <Button
                    key={provider.id}
                    variant="outline"
                    className="w-full"
                    onClick={() => {
                      const target = sameOriginLoginUrl(provider.login_url);
                      if (target === null) {
                        console.warn(
                          "Ignoring SSO provider with a cross-origin login_url",
                          provider.id
                        );
                        return;
                      }
                      // An explicit sign-in: drop a return path a silent
                      // probe left behind (one that ended on an IdP error
                      // never reached the callback to consume it), so the
                      // callback does not take this round trip for a
                      // silent one (artifact-keeper#5484).
                      clearSilentSsoReturnTo();
                      window.location.href = target;
                    }}
                  >
                    <LogIn className="size-4 mr-2" />
                    {ssoButtonLabel(provider)}
                  </Button>
                ))}
              </div>
            </>
          )}
        </CardContent>
      </Card>
      )}
    </>
  );
}

// useSearchParams() requires a Suspense boundary for static prerendering;
// wrap the inner content so /login can be statically generated. The fallback
// is a brief skeleton matching the eventual loading spinner inside the form.
export default function LoginPage() {
  useDocumentTitle("Sign In");
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center py-8" aria-busy="true">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        </div>
      }
    >
      <LoginContent />
    </Suspense>
  );
}
