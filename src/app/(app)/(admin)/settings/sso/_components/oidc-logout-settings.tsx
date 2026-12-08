"use client";

import { useQuery } from "@tanstack/react-query";

import { adminApi } from "@/lib/api/admin";
import { backendAtLeast, OIDC_RP_LOGOUT_MIN } from "@/lib/backend-version";
import type { OidcAttributeMappingPatch } from "@/types/sso";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Separator } from "@/components/ui/separator";

/**
 * The OIDC provider's RP-initiated logout settings (#1272, backend
 * artifact-keeper#6505), kept under `attribute_mapping`.
 */
export interface OidcLogoutSettings {
  rpInitiatedLogout: boolean;
  postLogoutRedirectUri: string;
}

export const DEFAULT_OIDC_LOGOUT: OidcLogoutSettings = {
  rpInitiatedLogout: false,
  postLogoutRedirectUri: "",
};

/**
 * Whether the backend reads these settings: from 1.13.0, or (a build whose
 * version cannot be compared) when the provider already carries either key.
 */
export function oidcLogoutSupported(
  backendVersion: string | null | undefined,
  attributeMapping: Record<string, string> | undefined
): boolean {
  if (backendAtLeast(backendVersion, OIDC_RP_LOGOUT_MIN)) return true;
  return (
    !!attributeMapping &&
    ("rp_initiated_logout" in attributeMapping ||
      "post_logout_redirect_uri" in attributeMapping)
  );
}

/** `oidcLogoutSupported` against the backend version from the cached `/health` query. */
export function useOidcLogoutSupported(
  attributeMapping: Record<string, string> | undefined
): boolean {
  const { data: health } = useQuery({
    queryKey: ["health"],
    queryFn: () => adminApi.getHealth(),
    staleTime: 5 * 60 * 1000,
  });
  return oidcLogoutSupported(health?.version, attributeMapping);
}

/**
 * The settings of a stored provider. `ssoApi` turns every mapping value into
 * a string, so the boolean arrives as `"true"`.
 */
export function readOidcLogoutSettings(
  attributeMapping: Record<string, string> | undefined
): OidcLogoutSettings {
  return {
    rpInitiatedLogout: attributeMapping?.rp_initiated_logout === "true",
    postLogoutRedirectUri: attributeMapping?.post_logout_redirect_uri ?? "",
  };
}

/**
 * The `attribute_mapping` keys to send. `rp_initiated_logout` is always a
 * boolean, which also replaces the stringified copy spread in from the stored
 * mapping (the backend rejects a string). An empty redirect URI is `null` on
 * update, which removes the key (merge-patch), and left out on create.
 */
export function oidcLogoutMapping(
  settings: OidcLogoutSettings,
  editing: boolean
): OidcAttributeMappingPatch {
  const uri = settings.postLogoutRedirectUri.trim();
  const mapping: OidcAttributeMappingPatch = {
    rp_initiated_logout: settings.rpInitiatedLogout,
  };
  if (uri || editing) mapping.post_logout_redirect_uri = uri || null;
  return mapping;
}

export function OidcLogoutFields({
  value,
  onChange,
}: {
  value: OidcLogoutSettings;
  onChange: (value: OidcLogoutSettings) => void;
}) {
  return (
    <>
      <Separator />
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="space-y-0.5 pr-4">
            <Label htmlFor="oidc-rp-initiated-logout">
              Sign out of the identity provider
            </Label>
            <p className="text-xs text-muted-foreground">
              When a user who signed in with this provider signs out, end their
              session at the provider too, so they are not signed straight back
              in. The provider must publish an end_session_endpoint.
            </p>
          </div>
          <Switch
            id="oidc-rp-initiated-logout"
            checked={value.rpInitiatedLogout}
            onCheckedChange={(rpInitiatedLogout) =>
              onChange({ ...value, rpInitiatedLogout })
            }
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="oidc-post-logout-redirect-uri">
            Post-logout redirect URI
          </Label>
          <Input
            id="oidc-post-logout-redirect-uri"
            type="url"
            value={value.postLogoutRedirectUri}
            onChange={(e) =>
              onChange({ ...value, postLogoutRedirectUri: e.target.value })
            }
            disabled={!value.rpInitiatedLogout}
            placeholder="https://artifacts.example.com/login"
          />
          <p className="text-xs text-muted-foreground">
            Where the provider sends the browser after signing out. Register it
            with the provider; it must be on this instance&apos;s address or an
            allowed CORS origin. Leave empty for the provider&apos;s own
            signed-out page.
          </p>
        </div>
      </div>
    </>
  );
}
