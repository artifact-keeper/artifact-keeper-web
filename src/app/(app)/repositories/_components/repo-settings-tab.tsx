"use client";

import { useState, useMemo, useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, AlertTriangle } from "lucide-react";
import { toast } from "sonner";

import {
  repositoriesApi,
  supportsAgePolicy,
  type AgePolicyPayload,
} from "@/lib/api/repositories";
import { ageGateApi } from "@/lib/api/age-gate";
import { adminApi } from "@/lib/api/admin";
import {
  backendAtLeast,
  PROXY_AGE_POLICY_MIN,
  RECORD_ONLY_MIN,
  SCAN_POLICY_LOCK_MIN,
  isComparableVersion,
} from "@/lib/backend-version";
import { supportsVersioning } from "@/lib/api/versions";
import { useAdminSettings } from "@/hooks/use-admin-settings";
import { useAuth } from "@/providers/auth-provider";
import {
  scanConfigApi,
  SEVERITY_THRESHOLDS,
  type RepoScanConfig,
  type UpsertScanConfigRequest,
} from "@/lib/api/scan-config";
import {
  PROXY_SCAN_ACTION_LABELS,
  PROXY_SCAN_ACTION_VALUES,
  describeProxyScanAction,
  isKnownProxyScanAction,
} from "@/lib/proxy-scan-action";
import {
  SCAN_GATE_SCOPE,
  SCAN_GATE_VIRTUAL_NOTE,
  describeBlockOnPolicyViolation,
  describeSeverityThreshold,
  severityThresholdState,
} from "@/lib/scan-gate";
import { mutationErrorToast, toUserMessage } from "@/lib/error-utils";
import { useRpmRepodataCapabilities } from "@/hooks/use-rpm-repodata-capabilities";
import { parseRepodataDepth, supportsRpmRepodataDepth } from "@/lib/rpm-repodata";
import { formatBytes } from "@/lib/utils";
import { storageBackendLabel } from "@/lib/storage-backend";
import { useFormatHandlers } from "@/hooks/use-format-handlers";
import { isPluginBackedRepo, repoFormatLabel } from "@/lib/repo-format";
import { SigningSettings } from "./signing-settings";
import type {
  Repository,
  DebianRepoConfig,
  RepositoryVisibility,
} from "@/types";
import type { McpRepositorySettings } from "@/types/mcp";
import { hasMcpConfig } from "@/lib/mcp/format";
import { useFeatureFlags } from "@/providers/system-config-provider";
import { VisibilitySelect, resolveVisibility } from "./visibility-select";
import { quotaToBytes, bytesToQuota } from "./repo-dialogs";
import {
  hasRpmTrustedKeyConfig,
  hasDebianConfig,
  hasNpmScopePolicy,
} from "../_lib/constants";
import { supportsScanOnProxy } from "@/lib/scan-on-proxy-formats";
import { ScanOnProxyNote } from "./scan-on-proxy-note";
import { ReleaseTargetSettings } from "./release-target-settings";
import { UpstreamModeSettings } from "./upstream-mode-settings";
import { RoutingRulesSettings } from "./routing-rules-settings";
import { CondaAllowlistSettings } from "./conda-allowlist-settings";
import { supportsCondaAllowlist } from "@/lib/api/conda-allowlist";
import { CleanupPolicySettings } from "./cleanup-policy-settings";
import {
  RpmTrustedKeyField,
  RpmRepodataDepthField,
  DebianConfigFields,
  NpmScopePolicyFields,
  McpSettingsSection,
  useMcpSettingsForm,
  buildDebianConfigFields,
  buildNpmScopePolicyFields,
  effectiveNpmScopePolicy,
  formatList,
  EMPTY_RPM_CONFIG,
  type RpmConfigValue,
  type DebianConfigValue,
  type NpmScopePolicyValue,
} from "./format-config-fields";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Separator } from "@/components/ui/separator";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";

type QuotaUnit = "MB" | "GB";

type AgeUnit = "minutes" | "hours" | "days";

const MINUTES_PER: Record<AgeUnit, number> = { minutes: 1, hours: 60, days: 1440 };

/** Convert an age value and unit to whole minutes. Clamps negatives to 0. */
export function ageToMinutes(value: string, unit: AgeUnit): number {
  const num = Number(value);
  if (!num || num <= 0 || !Number.isFinite(num)) return 0;
  return Math.round(num * MINUTES_PER[unit]);
}

/**
 * Convert minutes back to a display value and unit: days or hours when evenly
 * divisible, otherwise the exact minutes, so a save never changes a stored
 * duration (#1497). 3 days is suggested only when none is stored.
 */
export function minutesToAge(minutes: number | undefined | null): { value: string; unit: AgeUnit } {
  if (minutes == null || minutes < 0) return { value: "3", unit: "days" };
  const unit = (["days", "hours"] as const).find((u) => minutes % MINUTES_PER[u] === 0) ?? "minutes";
  return { value: String(minutes / MINUTES_PER[unit]), unit };
}

// Backend constraints from `validate_cache_ttl` in repositories.rs: 1s..=30d.
// The constants live here (not on the SDK) so the UI can show a clear inline
// validation error before submitting; the backend would otherwise reject with
// a 400 + opaque message.
const CACHE_TTL_MIN_SECONDS = 1;
const CACHE_TTL_MAX_SECONDS = 30 * 24 * 60 * 60; // 2,592,000

// Backend constraint from `validate_min_age_days` in age_gate_service.rs:
// 0..=3650. 0 is meaningful — the "trusted remote" setting (#1558): no age
// delay, but explicit rejections still block. The constants live here (not on
// the SDK) so the UI can show a clear inline validation error before
// submitting, mirroring the cache-TTL field above.
const AGE_GATE_MIN_DAYS = 0;
const AGE_GATE_MAX_DAYS = 3650;

/**
 * Format a TTL in seconds as a short human-readable hint
 * ("24 hours", "1 day 6 hours", "30 minutes"). Used as a helper line under
 * the TTL input so operators don't have to compute "is 86400 a sensible
 * number?" in their head.
 */
function formatTtlHint(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  const day = 24 * 60 * 60;
  const hour = 60 * 60;
  const minute = 60;
  const days = Math.floor(seconds / day);
  const hours = Math.floor((seconds % day) / hour);
  const minutes = Math.floor((seconds % hour) / minute);
  const secs = seconds % minute;

  const parts: string[] = [];
  if (days) parts.push(`${days} day${days === 1 ? "" : "s"}`);
  if (hours) parts.push(`${hours} hour${hours === 1 ? "" : "s"}`);
  if (minutes) parts.push(`${minutes} minute${minutes === 1 ? "" : "s"}`);
  if (secs && parts.length === 0) parts.push(`${secs} second${secs === 1 ? "" : "s"}`);
  return parts.join(" ");
}

export interface UpdateRepositoryFields extends Partial<McpRepositorySettings> {
  key?: string;
  name?: string;
  description?: string;
  /**
   * Baseline read audience. Sent instead of `is_public`, which cannot express
   * `internal`.
   */
  visibility?: RepositoryVisibility;
  /** A number to set the quota, `null` to remove it (#1401). */
  quota_bytes?: number | null;
  /** First-class artifact versioning opt-in (#571, Generic/Mlmodel only). */
  versioning_enabled?: boolean;
  /** Replace a Remote's upstream URL (#1002, backend artifact-keeper#4467). */
  upstream_url?: string;
  // --- 1.6.0 format-specific config (#602) ---
  /** RPM curation trusted GPG key (#2568): string to set, `null` to clear. */
  trusted_gpg_key?: string | null;
  repodata_depth?: number;
  apt_origin?: string;
  apt_label?: string;
  apt_release_version?: string;
  apt_description?: string;
  debian?: DebianRepoConfig;
  npm_allowed_scopes?: string[];
  npm_allowed_name_patterns?: string[];
  npm_allow_unscoped?: boolean;
}

interface RepoSettingsTabProps {
  repository: Repository;
  /** Called with the new key after a rename, so the page can follow it (#1402). */
  onRenamed?: (newKey: string) => void;
}

export function RepoSettingsTab({ repository, onRenamed }: RepoSettingsTabProps) {
  const { guestAccessEnabled } = useFeatureFlags();
  const queryClient = useQueryClient();

  // Installed format handlers — resolves the custom layout name when the
  // repo is backed by a WASM plugin (#592).
  const { data: formatHandlers, isPending: formatHandlersPending } =
    useFormatHandlers();

  // -- General settings form state (override-based, like the edit dialog) --
  const defaults = useMemo(
    () => ({
      key: repository.key,
      name: repository.name,
      description: repository.description ?? "",
      visibility: resolveVisibility(repository),
      versioning_enabled: repository.versioning_enabled ?? false,
      // #1002: the backend strips userinfo out of `upstream_url` and reports
      // its presence separately, so what we were handed is not the whole URL
      // when credentials are embedded. Seeding the input with it and saving
      // would write the redacted form back and drop the credentials. In that
      // case the field starts empty and shows the redacted URL as a
      // placeholder instead, so changing it means typing it out in full and
      // leaving it alone changes nothing.
      upstream_url: repository.upstream_url_has_credentials
        ? ""
        : repository.upstream_url ?? "",
    }),
    [repository]
  );

  const [overrides, setOverrides] = useState<Partial<typeof defaults>>({});
  const form = useMemo(
    () => ({ ...defaults, ...overrides }),
    [defaults, overrides]
  );
  const keyChanged = form.key !== repository.key;

  // Quota state
  const quotaDefaults = useMemo(
    () => bytesToQuota(repository.quota_bytes),
    [repository.quota_bytes]
  );
  const [quotaOverrides, setQuotaOverrides] = useState<{
    value?: string;
    unit?: QuotaUnit;
    /** A negative or unreadable number: its text reads as empty, which removes the quota. */
    invalid?: boolean;
  }>({});
  const quotaInvalid = quotaOverrides.invalid ?? false;
  const quotaValue = quotaOverrides.value ?? quotaDefaults.value;
  const quotaUnit = quotaOverrides.unit ?? quotaDefaults.unit;

  // -- 1.6.0 format-specific config (#602) --
  const isRpm = hasRpmTrustedKeyConfig(repository.format);
  const isDebian = hasDebianConfig(repository.format, repository.repo_type);
  const isNpmScoped = hasNpmScopePolicy(
    repository.format,
    repository.repo_type
  );

  // RPM trusted GPG key (#2568). The key is write-only: the textarea always
  // starts empty and a stored key surfaces via `has_trusted_gpg_key`. Typing a
  // key replaces it; toggling "remove" clears it (three-way semantics).
  const [rpmConfig, setRpmConfig] = useState<RpmConfigValue>(EMPTY_RPM_CONFIG);
  const [rpmClear, setRpmClear] = useState(false);
  const rpmKeyTyped = rpmConfig.trusted_gpg_key.trim().length > 0;
  const rpmChanged = isRpm && (rpmKeyTyped || rpmClear);
  const hasRepodataDepth = supportsRpmRepodataDepth(repository.format, repository.repo_type);
  const repodataSupport = useRpmRepodataCapabilities(hasRepodataDepth);
  const storedDepth = repository.repodata_depth ?? 0;
  const [depthOverride, setDepthOverride] = useState<string>();
  const depthValue = depthOverride ?? String(storedDepth);
  const parsedDepth = repodataSupport.data
    ? parseRepodataDepth(depthValue, repodataSupport.data)
    : null;
  const depthChanged = hasRepodataDepth && depthOverride !== undefined &&
    (parsedDepth === null || parsedDepth !== storedDepth);
  const canEditDepth = !!repodataSupport.data && !repodataSupport.error &&
    repository.repodata_depth_editable === true;
  const depthInvalid = depthChanged && (!canEditDepth || parsedDepth === null);
  const depthError = depthChanged && parsedDepth === null && repodataSupport.data
    ? `Enter a whole number from ${repodataSupport.data.min} to ${repodataSupport.data.max}.`
    : undefined;

  // Debian/APT config (#2407/#2460/#2489/#2459), override-based like the
  // general fields so a repository prop change re-seeds the defaults.
  const debianDefaults = useMemo<DebianConfigValue>(
    () => ({
      apt_origin: repository.apt_origin ?? "",
      apt_label: repository.apt_label ?? "",
      apt_release_version: repository.apt_release_version ?? "",
      apt_description: repository.apt_description ?? "",
      distribution_paths: formatList(repository.debian?.distribution_paths),
      components: formatList(repository.debian?.components),
      architectures: formatList(repository.debian?.architectures),
    }),
    [repository]
  );
  const [debianOverrides, setDebianOverrides] = useState<
    Partial<DebianConfigValue>
  >({});
  const debianConfig = useMemo(
    () => ({ ...debianDefaults, ...debianOverrides }),
    [debianDefaults, debianOverrides]
  );
  const debianChanged =
    isDebian &&
    (Object.keys(debianConfig) as (keyof DebianConfigValue)[]).some(
      (k) => debianConfig[k] !== debianDefaults[k]
    );

  // npm scope policy (#2424).
  const npmDefaults = useMemo(
    () =>
      effectiveNpmScopePolicy({
        npm_allowed_scopes: formatList(repository.npm_allowed_scopes),
        npm_allowed_name_patterns: formatList(
          repository.npm_allowed_name_patterns
        ),
        npm_allow_unscoped: repository.npm_allow_unscoped,
      }),
    [repository]
  );
  const [npmOverrides, setNpmOverrides] = useState<
    Partial<NpmScopePolicyValue>
  >({});
  // Undefined until it is stored or the switch is used, and then left out of
  // the request: storing the shown state would turn "no policy" into one that
  // refuses every unscoped name (#1400).
  const npmAllowUnscoped =
    npmOverrides.npm_allow_unscoped ?? repository.npm_allow_unscoped;
  const npmScopePolicy = useMemo(
    () =>
      effectiveNpmScopePolicy({
        ...npmDefaults,
        ...npmOverrides,
        npm_allow_unscoped: npmAllowUnscoped,
      }),
    [npmDefaults, npmOverrides, npmAllowUnscoped]
  );
  const npmChanged =
    isNpmScoped &&
    (Object.keys(npmScopePolicy) as (keyof NpmScopePolicyValue)[]).some(
      (k) => npmScopePolicy[k] !== npmDefaults[k]
    );

  const { user } = useAuth();
  const isRepoAdmin = !!user?.is_admin;

  // MCP registry settings (artifact-keeper#5253): only changed keys are sent.
  // Only an instance administrator may set or clear the `*_locked` settings;
  // the repository response says so (`mcp_caller_can_lock`), older backends
  // do not, and then `is_admin` stands in.
  const mcpForm = useMcpSettingsForm(repository, repository.mcp_caller_can_lock ?? isRepoAdmin);
  const mcpChanged = mcpForm.changed;
  const mcpChangedFields = mcpForm.changedFields;
  const resetMcp = mcpForm.reset;

  // -- Proxy cache TTL state (#448) --
  // Only meaningful for Remote (proxy) repos; the section is hidden for
  // Local / Virtual / Staging because writes against those types are
  // rejected upstream with 400 (see is_cache_ttl_configurable). We still
  // run the GET unconditionally if the section is visible so the read uses
  // the same code path the backend tests pin (#917).
  const isRemote = repository.repo_type === "remote";
  const { data: cacheTtlData, isLoading: cacheTtlLoading } = useQuery({
    queryKey: ["cache-ttl", repository.key],
    queryFn: () => repositoriesApi.getCacheTtl(repository.key),
    enabled: isRemote,
  });
  const currentCacheTtlSeconds = cacheTtlData?.cache_ttl_seconds;
  // String-typed override so the input stays controlled while the user is
  // typing (e.g. mid-edit "8" before they finish "86400") without snapping
  // to the parsed number on every keystroke.
  const [cacheTtlOverride, setCacheTtlOverride] = useState<string | undefined>(undefined);
  const cacheTtlInputValue =
    cacheTtlOverride ??
    (currentCacheTtlSeconds != null ? String(currentCacheTtlSeconds) : "");
  const parsedCacheTtl =
    cacheTtlInputValue.trim() === "" ? null : Number(cacheTtlInputValue);
  const cacheTtlIsValid =
    parsedCacheTtl != null &&
    Number.isInteger(parsedCacheTtl) &&
    parsedCacheTtl >= CACHE_TTL_MIN_SECONDS &&
    parsedCacheTtl <= CACHE_TTL_MAX_SECONDS;
  const cacheTtlChanged =
    isRemote &&
    cacheTtlOverride !== undefined &&
    parsedCacheTtl !== currentCacheTtlSeconds;

  // First-class versioning is only offered where the backend applies it:
  // Generic/Mlmodel repositories (backend `versioning_applies`, #571).
  const versioningSupported = supportsVersioning(repository.format);

  // `scan_on_proxy` is accepted for every format but only *enforced* by the
  // handlers `GET /api/v1/formats` reports as `enforced` (static fallback list
  // on older backends; artifact-keeper#1274, #1259). Mirrors the Security tab's gate in `repo-detail-content.tsx`: on a
  // proxying repository of any other format the flag is stored and the
  // upstream bytes are served unscanned, so the toggle must not read as an
  // enableable promise of scanning. Hosted repositories proxy nothing and keep
  // the control unchanged.
  const proxiesUpstream = isRemote || repository.repo_type === "virtual";
  const scanOnProxyEnforced =
    proxiesUpstream && supportsScanOnProxy(repository.format, formatHandlers);
  const scanOnProxyUnenforced = proxiesUpstream && !scanOnProxyEnforced;
  // Hold the note back until the format list answers, so a format only the
  // backend knows is enforced does not flash "served unscanned" first.
  const showScanOnProxyNote = proxiesUpstream && !formatHandlersPending;

  // Detect whether the form has unsaved changes
  const hasChanges = useMemo(() => {
    if (form.key !== repository.key) return true;
    if (form.name !== repository.name) return true;
    if (form.description !== (repository.description ?? "")) return true;
    if (form.visibility !== resolveVisibility(repository)) return true;
    if (form.versioning_enabled !== (repository.versioning_enabled ?? false))
      return true;
    // Blank means "leave the stored URL alone", matching what handleSave
    // sends, so clearing a pre-filled field is not a pending change. Treating
    // it as one would raise the save bar for an edit that sends nothing, and
    // the bar only clears on a successful mutation.
    if (
      isRemote &&
      form.upstream_url.trim() &&
      form.upstream_url.trim() !== (repository.upstream_url ?? "")
    )
      return true;
    const currentQuotaBytes = quotaToBytes(quotaValue, quotaUnit);
    // 0 is the backend's other spelling of "no limit".
    const originalQuotaBytes = repository.quota_bytes || null;
    if (quotaInvalid || currentQuotaBytes !== originalQuotaBytes) return true;
    if (cacheTtlChanged) return true;
    if (rpmChanged || debianChanged || npmChanged || depthChanged) return true;
    if (mcpChanged) return true;
    return false;
  }, [
    form,
    isRemote,
    quotaValue,
    quotaUnit,
    quotaInvalid,
    repository,
    cacheTtlChanged,
    rpmChanged,
    depthChanged,
    debianChanged,
    npmChanged,
    mcpChanged,
  ]);

  // -- Save mutation --
  const saveMutation = useMutation({
    mutationFn: (fields: UpdateRepositoryFields) =>
      repositoriesApi.update(repository.key, fields),
    onSuccess: (updatedRepo) => {
      queryClient.invalidateQueries({ queryKey: ["repositories"] });
      // The old key is gone after a rename: refetching it would only show
      // "Repository not found", so the page moves to the new key instead.
      queryClient.invalidateQueries({ queryKey: ["repository", updatedRepo.key] });
      if (updatedRepo.key !== repository.key) onRenamed?.(updatedRepo.key);
      setOverrides({});
      setQuotaOverrides({});
      // Reset 1.6.0 format-specific config editors (#602). The RPM key is
      // write-only, so the textarea always returns to empty after a save.
      setRpmConfig(EMPTY_RPM_CONFIG);
      setDepthOverride(undefined);
      setRpmClear(false);
      setDebianOverrides({});
      setNpmOverrides({});
      resetMcp();
      toast.success("Repository settings saved");
    },
    onError: (err: unknown) => {
      // A refused deny / auto-approve glob (422 bare namespace, 400 other
      // syntax) is also shown on its field.
      mcpForm.setSaveFailure(err);
      mutationErrorToast("Failed to save repository settings")(err);
    },
  });

  // -- Cache TTL mutation (#448, separate endpoint from `update`) --
  const setCacheTtlMutation = useMutation({
    mutationFn: (seconds: number) =>
      repositoriesApi.setCacheTtl(repository.key, seconds),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["cache-ttl", repository.key] });
      setCacheTtlOverride(undefined);
      toast.success("Cache TTL saved");
    },
    onError: mutationErrorToast("Failed to save cache TTL"),
  });

  const handleSave = useCallback(async () => {
    if (depthInvalid || quotaInvalid) return;
    // The general-fields update and the cache-TTL update are two separate
    // backend endpoints, so dispatch them independently. We deliberately do
    // NOT short-circuit one on the other's failure: a bad TTL value
    // shouldn't roll back a good name change, and the per-mutation toast
    // already tells the operator which side failed. The promises are run
    // in parallel because both are idempotent and the round-trips are
    // independent.
    const fields: UpdateRepositoryFields = {};
    if (form.name !== repository.name) fields.name = form.name;
    if (form.description !== (repository.description ?? ""))
      fields.description = form.description;
    if (form.visibility !== resolveVisibility(repository))
      fields.visibility = form.visibility;
    if (form.versioning_enabled !== (repository.versioning_enabled ?? false))
      fields.versioning_enabled = form.versioning_enabled;
    if (keyChanged) fields.key = form.key;
    if (isRemote) {
      const typedUpstream = form.upstream_url.trim();
      // An empty field means "leave the stored URL alone". That is what keeps a
      // save touching only the name from wiping the URL of a Remote whose
      // credentials are embedded, since that field deliberately starts blank.
      if (typedUpstream && typedUpstream !== (repository.upstream_url ?? "")) {
        fields.upstream_url = typedUpstream;
      }
    }

    const newQuota = quotaToBytes(quotaValue, quotaUnit);
    const originalQuota = repository.quota_bytes || null;
    if (newQuota !== originalQuota) {
      fields.quota_bytes = newQuota;
    }

    // 1.6.0 format-specific config (#602). RPM key uses three-way semantics:
    // a typed key replaces, an explicit remove clears (null), else unchanged.
    if (isRpm) {
      const typedKey = rpmConfig.trusted_gpg_key.trim();
      if (typedKey) fields.trusted_gpg_key = typedKey;
      else if (rpmClear) fields.trusted_gpg_key = null;
    }
    if (depthChanged && parsedDepth !== null) fields.repodata_depth = parsedDepth;
    if (isDebian && debianChanged) {
      Object.assign(
        fields,
        buildDebianConfigFields(debianConfig, repository.repo_type, debianDefaults)
      );
    }
    if (isNpmScoped && npmChanged) {
      Object.assign(fields, buildNpmScopePolicyFields(npmScopePolicy), {
        npm_allow_unscoped: npmAllowUnscoped,
      });
    }
    if (mcpChanged) Object.assign(fields, mcpChangedFields);

    const promises: Promise<unknown>[] = [];
    if (cacheTtlChanged && cacheTtlIsValid && parsedCacheTtl != null) {
      promises.push(setCacheTtlMutation.mutateAsync(parsedCacheTtl));
      // A rename must come second, or the TTL would be sent to a key that no
      // longer exists.
      if (keyChanged) await Promise.allSettled(promises);
    }
    if (Object.keys(fields).length > 0) {
      promises.push(saveMutation.mutateAsync(fields));
    }
    // Awaited via Promise.allSettled so a 4xx on one side doesn't surface
    // as an unhandled rejection — each mutation already wired its own
    // onError toast.
    await Promise.allSettled(promises);
  }, [
    form,
    quotaValue,
    quotaUnit,
    repository,
    keyChanged,
    isRemote,
    saveMutation,
    cacheTtlChanged,
    cacheTtlIsValid,
    parsedCacheTtl,
    setCacheTtlMutation,
    isRpm,
    rpmConfig,
    rpmClear,
    isDebian,
    debianChanged,
    debianConfig,
    debianDefaults,
    isNpmScoped,
    npmChanged,
    npmScopePolicy,
    npmAllowUnscoped,
    mcpChanged,
    mcpChangedFields,
    depthInvalid,
    quotaInvalid,
    depthChanged,
    parsedDepth,
  ]);

  const handleDiscard = useCallback(() => {
    setOverrides({});
    setQuotaOverrides({});
    setCacheTtlOverride(undefined);
    setRpmConfig(EMPTY_RPM_CONFIG);
    setDepthOverride(undefined);
    setRpmClear(false);
    setDebianOverrides({});
    setNpmOverrides({});
    resetMcp();
  }, [resetMcp]);

  // -- Package age policy (#265). Quarantine-on-release for remote repos. --
  // Seeded from the persisted `quarantine_enabled` / `quarantine_duration_minutes`
  // on the repository object so the form reflects the true server state after
  // mount and after a save-then-refetch cycle (review fix #464, regression #665).
  // The override pattern mirrors the general settings so `ageDirty` stays
  // false until the operator makes an explicit change.
  const ageDefaults = useMemo(
    () => ({
      enabled: repository.quarantine_enabled ?? false,
      ...minutesToAge(repository.quarantine_duration_minutes),
    }),
    [repository.quarantine_enabled, repository.quarantine_duration_minutes],
  );

  const [ageOverrides, setAgeOverrides] = useState<{
    enabled?: boolean;
    value?: string;
    unit?: AgeUnit;
  }>({});

  const ageEnabled = ageOverrides.enabled ?? ageDefaults.enabled;
  const ageValue = ageOverrides.value ?? ageDefaults.value;
  const ageUnit = ageOverrides.unit ?? ageDefaults.unit;
  const ageDirty = "enabled" in ageOverrides || "value" in ageOverrides || "unit" in ageOverrides;

  const setAgeEnabled = (v: boolean) => {
    setAgeOverrides((o) => ({ ...o, enabled: v }));
  };
  const setAgeValue = (v: string) => {
    setAgeOverrides((o) => ({ ...o, value: v }));
  };
  const setAgeUnit = (v: AgeUnit) => {
    setAgeOverrides((o) => ({ ...o, unit: v }));
  };

  const ageMinutes = ageToMinutes(ageValue, ageUnit);
  const ageInvalid = ageEnabled && ageMinutes <= 0;
  // Switching the policy off keeps the stored duration, unless a valid new one
  // was typed. With none stored the field is left out, so nothing is invented.
  const ageDurationEdited =
    ageValue !== ageDefaults.value || ageUnit !== ageDefaults.unit;
  const ageDurationToSave =
    ageEnabled || (ageDurationEdited && ageMinutes > 0)
      ? ageMinutes
      : repository.quarantine_duration_minutes;

  // Backend 1.10.0 (artifact-keeper#3647) answers 400 to
  // `quarantine_enabled: true` on the proxying types, because proxied content
  // has no quarantine identity to release. Disabling stays accepted everywhere,
  // so remote/virtual repositories get a read-only panel that still offers the
  // turn-off path for a policy enabled before the gate existed.
  //
  // From 1.11.0 (artifact-keeper#4264) remote content carries a releasable
  // hold, so remote gets the editable form; virtual is still refused (it
  // caches nothing itself) and shows the form locked, pointing at its member
  // remotes. The version comes from the same cached `/health` query the
  // sidebar uses; an unknown version keeps the 1.10.0 behaviour.
  const { data: health, isPending: healthPending } = useQuery({
    queryKey: ["health"],
    queryFn: () => adminApi.getHealth(),
    staleTime: 5 * 60 * 1000,
  });
  const ageConfigurable = supportsAgePolicy(repository.repo_type, health?.version);
  const ageLegacyEnabled = !ageConfigurable && ageDefaults.enabled;
  const ageVirtualLocked =
    repository.repo_type === "virtual" &&
    backendAtLeast(health?.version, PROXY_AGE_POLICY_MIN);

  const ageMutation = useMutation({
    mutationFn: (payload: AgePolicyPayload) =>
      repositoriesApi.updateAgePolicy(repository.key, payload),
    onSuccess: (_result, payload) => {
      queryClient.invalidateQueries({ queryKey: ["repository", repository.key] });
      setAgeOverrides({});
      toast.success(
        payload.enabled
          ? "Package age policy enabled"
          : "Package age policy disabled"
      );
    },
    // Surfaces the backend's own rejection text (artifact-keeper#3647) rather
    // than the generic label when a proxy repository is patched anyway.
    onError: mutationErrorToast("Failed to save package age policy"),
  });

  // -- Effective upload size limit (#189). Read-only here; configured by an
  // admin on the global Settings page. Surfaced so repo owners can see the
  // ceiling that applies to uploads into this repository. --
  const { data: adminSettings } = useAdminSettings();
  const maxUploadBytes = adminSettings?.storageSettings.max_upload_size_bytes;

  // -- Scanning & enforcement (#2954 / #3003, "active blocking") --
  // Repo-admin gated: the backend PUT is admin-only, so we only render the
  // section (and only run the GET) for admins — mirroring how the quarantine
  // decisions and other admin-only controls are gated on `user?.is_admin`
  // elsewhere in the repository views. (`user` / `isRepoAdmin` are read
  // above, where the MCP form needs them.)

  const {
    data: scanConfig,
    isLoading: scanConfigLoading,
    isFetching: scanConfigFetching,
  } = useQuery({
    queryKey: ["scan-config", repository.key],
    queryFn: () => scanConfigApi.get(repository.key),
    enabled: isRepoAdmin,
  });

  // Override-based dirty tracking, like the general/debian/npm sections: the
  // loaded config is the baseline, and only the operator's explicit edits are
  // held in `scanOverrides` so a fresh load never counts as a change.
  const [scanOverrides, setScanOverrides] = useState<Partial<RepoScanConfig>>(
    {}
  );
  const scanForm: RepoScanConfig | undefined = useMemo(
    () => (scanConfig ? { ...scanConfig, ...scanOverrides } : undefined),
    [scanConfig, scanOverrides]
  );
  const scanChanged =
    !!scanConfig &&
    (Object.keys(scanOverrides) as (keyof RepoScanConfig)[]).some(
      (k) => scanOverrides[k] !== undefined && scanOverrides[k] !== scanConfig[k]
    );

  // A stored value the selects do not list (an unknown proxy scan action, or a
  // severity threshold such as `info`) gets its own option. It follows the
  // STORED value, so after picking another option the operator can still go
  // back to it, and picking it again is no change (#1194).
  const storedSeverityExtra =
    scanConfig &&
    !(SEVERITY_THRESHOLDS as readonly string[]).includes(
      scanConfig.severity_threshold
    )
      ? scanConfig.severity_threshold
      : undefined;
  const storedActionExtra =
    scanConfig && !isKnownProxyScanAction(scanConfig.proxy_scan_action)
      ? scanConfig.proxy_scan_action
      : undefined;
  // `record_only` arrived in backend 1.11.0 (artifact-keeper#3645); earlier
  // backends save it as `fail_open`, so it is not offered there (#1194). With
  // no version known, a backend that does not report `proxy_scan_action` at
  // all is old enough to rule it out. A stored `record_only` is always listed.
  // A version that does not parse (a "dev" build) is treated as unknown, and
  // Record only is not offered until the version has loaded (#1229).
  const recordOnlySupported =
    scanConfig?.proxy_scan_action === "record_only" ||
    (isComparableVersion(health?.version)
      ? backendAtLeast(health?.version, RECORD_ONLY_MIN)
      : !healthPending && scanConfig?.proxy_scan_action_reported !== false);
  // Whether the proxy scan gate uses the threshold being edited (#1255).
  const severityState = scanForm
    ? severityThresholdState(
        scanForm.block_on_policy_violation,
        scanForm.proxy_scan_action,
      )
    : "applied";
  const offeredProxyScanActions = PROXY_SCAN_ACTION_VALUES.filter(
    (action) => action !== "record_only" || recordOnlySupported
  );

  const setScanField = useCallback(
    <K extends keyof RepoScanConfig>(key: K, value: RepoScanConfig[K]) => {
      setScanOverrides((o) => ({ ...o, [key]: value }));
    },
    []
  );

  const scanConfigMutation = useMutation({
    mutationFn: (req: UpsertScanConfigRequest) =>
      scanConfigApi.update(repository.key, req),
    onSuccess: (updated) => {
      // Seed the query cache with the server's echoed row and clear the local
      // edits so the form re-baselines against what was actually persisted.
      queryClient.setQueryData(["scan-config", repository.key], updated);
      // The Security tab caches the same row under its own key.
      queryClient.invalidateQueries({
        queryKey: ["repository-security", repository.key],
      });
      setScanOverrides({});
      toast.success("Scanning & enforcement settings saved");
    },
    onError: mutationErrorToast("Failed to save scanning settings"),
  });

  const handleSaveScanConfig = useCallback(() => {
    if (!scanConfig) return;
    // Send only what the operator changed. The backend upsert merges a patch
    // over the stored row (every field is optional), so an untouched field
    // keeps its stored value. Sending the whole form wrote back whatever this
    // UI had parsed, which silently rewrote a `record_only` action (#1069).
    const patch: Record<string, unknown> = {};
    for (const key of Object.keys(scanOverrides) as (keyof RepoScanConfig)[]) {
      const value = scanOverrides[key];
      if (value !== undefined && value !== scanConfig[key]) patch[key] = value;
    }
    // The instance lock (#1185): an instance administrator's PUT without
    // `instance_locked` LOCKS the proxy scan policy, so saving any field
    // would re-lock one that was handed back. Send the current (or edited)
    // value on every instance-admin save, but only when the GET reported it,
    // and never from anyone else (the backend answers 403).
    if (isRepoAdmin && scanConfig.instance_locked !== undefined) {
      patch.instance_locked =
        scanOverrides.instance_locked ?? scanConfig.instance_locked;
    } else {
      delete patch.instance_locked;
    }
    scanConfigMutation.mutate(patch as UpsertScanConfigRequest);
  }, [isRepoAdmin, scanConfig, scanOverrides, scanConfigMutation]);

  // -- Age Gate (#701). Remote repos only: the backend PUT rejects other repo
  // types with 400 (`require_remote_repo_for_age_gate`) and is admin-only, so
  // the section mirrors the Scanning & enforcement gating above. --
  const { data: ageGateConfig, isLoading: ageGateLoading } = useQuery({
    queryKey: ["age-gate-config", repository.key],
    queryFn: () => ageGateApi.getRepoConfig(repository.key),
    enabled: isRemote && isRepoAdmin,
  });

  // Same override pattern as the cache-TTL field: a string-typed override for
  // the days input so typing stays controlled mid-edit, and an optional
  // boolean override for the toggle. A fresh load never counts as a change.
  const [ageGateEnabledOverride, setAgeGateEnabledOverride] = useState<
    boolean | undefined
  >(undefined);
  const [ageGateDaysOverride, setAgeGateDaysOverride] = useState<
    string | undefined
  >(undefined);
  // The instance-admin lock (#1038). `undefined` on a backend that does not
  // report it, in which case the control is hidden and nothing is sent.
  const [ageGateLockedOverride, setAgeGateLockedOverride] = useState<
    boolean | undefined
  >(undefined);
  const ageGateLockKnown = ageGateConfig?.instanceLocked !== undefined;
  const ageGateLocked =
    ageGateLockedOverride ?? ageGateConfig?.instanceLocked ?? false;
  const ageGateEnabled =
    ageGateEnabledOverride ?? ageGateConfig?.enabled ?? false;
  const ageGateDaysInput =
    ageGateDaysOverride ??
    (ageGateConfig ? String(ageGateConfig.minAgeDays) : "");
  const parsedAgeGateDays =
    ageGateDaysInput.trim() === "" ? null : Number(ageGateDaysInput);
  const ageGateDaysValid =
    parsedAgeGateDays != null &&
    Number.isInteger(parsedAgeGateDays) &&
    parsedAgeGateDays >= AGE_GATE_MIN_DAYS &&
    parsedAgeGateDays <= AGE_GATE_MAX_DAYS;
  const ageGateChanged =
    !!ageGateConfig &&
    ((ageGateEnabledOverride !== undefined &&
      ageGateEnabledOverride !== ageGateConfig.enabled) ||
      (ageGateDaysOverride !== undefined &&
        parsedAgeGateDays !== ageGateConfig.minAgeDays) ||
      (ageGateLockedOverride !== undefined &&
        ageGateLockedOverride !== ageGateConfig.instanceLocked));

  const ageGateMutation = useMutation({
    mutationFn: (cfg: {
      enabled: boolean;
      minAgeDays: number;
      instanceLocked?: boolean;
    }) => ageGateApi.updateRepoConfig(repository.key, cfg),
    onSuccess: (updated) => {
      // Seed the query cache with the server's echoed config and clear the
      // local edits so the form re-baselines against what was persisted.
      queryClient.setQueryData(["age-gate-config", repository.key], updated);
      setAgeGateEnabledOverride(undefined);
      setAgeGateDaysOverride(undefined);
      setAgeGateLockedOverride(undefined);
      toast.success(
        updated.enabled ? "Age gate enabled" : "Age gate settings saved"
      );
    },
    onError: mutationErrorToast("Failed to save age gate settings"),
  });

  const handleSaveAgeGate = useCallback(() => {
    if (!ageGateConfig || !ageGateDaysValid || parsedAgeGateDays == null)
      return;
    ageGateMutation.mutate({
      enabled: ageGateEnabled,
      minAgeDays: parsedAgeGateDays,
      // Always send the lock back when the backend reports one: leaving it out
      // LOCKS the policy, so saving any other field would silently re-lock one
      // that was handed back. Only an instance administrator may send it, and
      // this section is only shown to one (#1038).
      ...(ageGateLockKnown ? { instanceLocked: ageGateLocked } : {}),
    });
  }, [
    ageGateConfig,
    ageGateDaysValid,
    parsedAgeGateDays,
    ageGateEnabled,
    ageGateLockKnown,
    ageGateLocked,
    ageGateMutation,
  ]);

  // The one change every backend accepts on a type that cannot enable the
  // policy: turning off a row written before the gate existed.
  const ageDisableButton = (
    <Button
      variant="outline"
      onClick={() =>
        ageMutation.mutate({
          enabled: false,
          duration_minutes: repository.quarantine_duration_minutes,
        })
      }
      disabled={ageMutation.isPending}
    >
      {ageMutation.isPending ? (
        <>
          <Loader2 className="size-4 animate-spin" />
          Disabling...
        </>
      ) : (
        "Disable Age Policy"
      )}
    </Button>
  );

  return (
    <div className="max-w-2xl space-y-8">
      {/* -- General Settings Section -- */}
      <section aria-labelledby="settings-general-heading">
        <h3 id="settings-general-heading" className="text-base font-semibold mb-4">
          General
        </h3>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="settings-key">Repository Key</Label>
            <Input
              id="settings-key"
              value={form.key}
              onChange={(e) =>
                setOverrides((o) => ({
                  ...o,
                  key: e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, ""),
                }))
              }
              required
            />
            {keyChanged && (
              <p className="text-sm text-yellow-600 dark:text-yellow-500">
                Changing the key will update all URLs for this repository. Existing
                client configurations will need to be updated.
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="settings-name">Name</Label>
            <Input
              id="settings-name"
              value={form.name}
              onChange={(e) =>
                setOverrides((o) => ({ ...o, name: e.target.value }))
              }
              required
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="settings-description">Description</Label>
            <Textarea
              id="settings-description"
              value={form.description}
              onChange={(e) =>
                setOverrides((o) => ({ ...o, description: e.target.value }))
              }
              placeholder="Describe the purpose of this repository..."
              rows={3}
            />
          </div>

          {isRemote && (
            <div className="space-y-2">
              <Label htmlFor="settings-upstream-url">Upstream URL</Label>
              <Input
                id="settings-upstream-url"
                value={form.upstream_url}
                onChange={(e) =>
                  setOverrides((o) => ({ ...o, upstream_url: e.target.value }))
                }
                placeholder={
                  repository.upstream_url_has_credentials
                    ? repository.upstream_url
                    : "https://registry.example.com"
                }
                className="font-mono text-xs"
                autoComplete="off"
                spellCheck={false}
              />
              <p className="text-xs text-muted-foreground">
                {repository.upstream_url_has_credentials
                  ? "This upstream URL carries credentials, which are never sent back to the browser, so the field starts empty and shows the redacted URL. Leave it blank to keep the stored URL; to change it, enter the full URL including the credentials."
                  : "Leave blank to keep the stored URL."}{" "}
                Moving to a different host, scheme or port while separate
                upstream credentials are configured is refused — clear those
                first.
              </p>
            </div>
          )}

          <VisibilitySelect
            idPrefix="settings"
            value={form.visibility}
            onChange={(v) => setOverrides((o) => ({ ...o, visibility: v }))}
            guestAccessEnabled={guestAccessEnabled}
          />
        </div>
      </section>

      <Separator />

      {/* -- Storage Section -- */}
      <section aria-labelledby="settings-storage-heading">
        <h3 id="settings-storage-heading" className="text-base font-semibold mb-4">
          Storage
        </h3>
        <div className="space-y-4">
          <div className="text-sm text-muted-foreground">
            Currently using{" "}
            <span className="font-medium text-foreground">
              {formatBytes(repository.storage_used_bytes)}
            </span>
            {repository.repo_type === "virtual" &&
              typeof repository.member_storage_used_bytes === "number" && (
                <>
                  {" "}(its members hold{" "}
                  <span className="font-medium text-foreground">
                    {formatBytes(repository.member_storage_used_bytes)}
                  </span>
                  )
                </>
              )}
            {repository.quota_bytes ? (
              <>
                {" "}of{" "}
                <span className="font-medium text-foreground">
                  {formatBytes(repository.quota_bytes)}
                </span>
                {" "}quota
                {" "}
                <span className="text-xs">
                  ({Math.round(
                    (repository.storage_used_bytes / repository.quota_bytes) * 100
                  )}% used)
                </span>
              </>
            ) : (
              <> (no quota set)</>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="settings-quota">Storage Quota</Label>
            <div className="flex gap-2">
              <Input
                id="settings-quota"
                type="number"
                min="0"
                step="any"
                placeholder="No limit"
                value={quotaValue}
                onChange={(e) =>
                  setQuotaOverrides((o) => ({
                    ...o,
                    value: e.target.value,
                    invalid: !e.target.validity.valid,
                  }))
                }
                className="flex-1"
                aria-invalid={quotaInvalid}
                aria-describedby="settings-quota-error"
              />
              <Select
                value={quotaUnit}
                onValueChange={(v) =>
                  setQuotaOverrides((o) => ({ ...o, unit: v as QuotaUnit }))
                }
              >
                <SelectTrigger className="w-20">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="MB">MB</SelectItem>
                  <SelectItem value="GB">GB</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <p className="text-xs text-muted-foreground">
              Maximum storage for this repository. Leave empty for no limit.
            </p>
            <p
              id="settings-quota-error"
              role="alert"
              className="text-sm text-destructive empty:hidden"
            >
              {quotaInvalid ? "Enter a positive number, or leave the field empty for no limit." : ""}
            </p>
          </div>

          <div className="space-y-2">
            <Label>Upload Size Limit</Label>
            <Input
              value={
                maxUploadBytes == null
                  ? "Loading..."
                  : maxUploadBytes === 0
                    ? "No limit"
                    : formatBytes(maxUploadBytes)
              }
              disabled
              className="bg-muted/50"
              aria-label="Upload size limit"
            />
            <p className="text-xs text-muted-foreground">
              Maximum size for a single artifact upload. This limit is set
              instance-wide by an administrator on the Settings page and applies
              to every repository.
            </p>
          </div>
        </div>
      </section>

      <Separator />

      {/* -- Artifact Versioning Section (#571, Generic/Mlmodel only) -- */}
      {versioningSupported && (
        <>
          <section aria-labelledby="settings-versioning-heading">
            <div className="mb-4">
              <h3
                id="settings-versioning-heading"
                className="text-base font-semibold"
              >
                Artifact Versioning
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Keep an immutable revision history for artifacts in this
                repository. Re-uploading a path with different content appends
                a new revision instead of overwriting; prior revisions stay
                downloadable from the artifact&apos;s Versions tab.
              </p>
            </div>
            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label htmlFor="settings-versioning-enabled">
                  Enable versioning
                </Label>
                <p className="text-xs text-muted-foreground">
                  Applies to future uploads. Turning this off stops recording
                  new revisions; existing history remains addressable.
                </p>
              </div>
              <Switch
                id="settings-versioning-enabled"
                checked={form.versioning_enabled}
                onCheckedChange={(v) =>
                  setOverrides((o) => ({ ...o, versioning_enabled: v }))
                }
              />
            </div>
          </section>

          <Separator />
        </>
      )}

      {hasRepodataDepth && (
        <>
          <section aria-label="RPM metadata layout">
            <RpmRepodataDepthField
              idPrefix="settings"
              value={depthValue}
              onChange={setDepthOverride}
              repoKey={form.key}
              depth={depthOverride === undefined ? storedDepth : parsedDepth}
              capability={repodataSupport.data}
              disabled={!canEditDepth || saveMutation.isPending}
              error={depthError}
              notice={repodataSupport.isLoading
                ? "Checking backend Repodata Depth support..."
                : repodataSupport.error
                  ? toUserMessage(repodataSupport.error, "Cannot verify Repodata Depth support.")
                  : !repository.repodata_depth_editable
                    ? "Repodata Depth can only change on an eligible empty Local RPM repository, with no artifact history, curation, publications, or virtual membership. Other settings remain editable."
                    : undefined}
            />
          </section>
          <Separator />
        </>
      )}

      {/* -- RPM Curation Trust Section (#2568, RPM only) -- */}
      {isRpm && (
        <>
          <section aria-labelledby="settings-rpm-heading">
            <div className="mb-4">
              <h3 id="settings-rpm-heading" className="text-base font-semibold">
                RPM Curation Trust
              </h3>
            </div>
            <RpmTrustedKeyField
              idPrefix="settings"
              value={rpmConfig}
              onChange={setRpmConfig}
              hasExistingKey={
                (repository.has_trusted_gpg_key ?? false) && !rpmClear
              }
              onRemove={
                repository.has_trusted_gpg_key
                  ? () => setRpmClear(true)
                  : undefined
              }
            />
            {rpmClear && (
              <div className="mt-2 flex items-center justify-between rounded border border-destructive/40 bg-destructive/5 p-2">
                <p className="text-xs text-destructive">
                  Trusted key will be removed when you save.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setRpmClear(false)}
                >
                  Undo
                </Button>
              </div>
            )}
          </section>
          <Separator />
        </>
      )}

      {/* -- Debian/APT Section (#2407/#2460/#2489/#2459, Debian only) -- */}
      {isDebian && (
        <>
          <section aria-labelledby="settings-debian-heading">
            <div className="mb-4">
              <h3
                id="settings-debian-heading"
                className="text-base font-semibold"
              >
                Debian / APT Configuration
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                {repository.repo_type === "remote"
                  ? "Proxy distro/component/architecture filters."
                  : "Release-file metadata."}
              </p>
            </div>
            <DebianConfigFields
              idPrefix="settings"
              repoType={repository.repo_type}
              value={debianConfig}
              onChange={(v) => setDebianOverrides(v)}
            />
          </section>
          <Separator />
        </>
      )}

      {/* -- npm Scope Policy Section (#2424, npm remote/virtual only) -- */}
      {isNpmScoped && (
        <>
          <section aria-labelledby="settings-npm-heading">
            <div className="mb-4">
              <h3 id="settings-npm-heading" className="text-base font-semibold">
                npm Scope Policy
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Restrict which npm scopes and names resolve through this
                repository.
              </p>
            </div>
            <NpmScopePolicyFields
              idPrefix="settings"
              value={npmScopePolicy}
              onChange={(v) =>
                setNpmOverrides((prev) => ({
                  ...prev,
                  npm_allowed_scopes: v.npm_allowed_scopes,
                  npm_allowed_name_patterns: v.npm_allowed_name_patterns,
                  // Only a use of the switch itself counts as a choice.
                  ...(v.npm_allow_unscoped !== npmScopePolicy.npm_allow_unscoped
                    ? { npm_allow_unscoped: v.npm_allow_unscoped }
                    : {}),
                }))
              }
            />
          </section>
          <Separator />
        </>
      )}

      {/* -- MCP Registry Section (artifact-keeper#5253; admin-only editing) -- */}
      {hasMcpConfig(repository.format) && (
        <>
          <McpSettingsSection
            repository={repository}
            form={mcpForm}
            readOnly={!(isRepoAdmin || repository.mcp_caller_is_repo_admin === true)}
            canLock={repository.mcp_caller_can_lock ?? isRepoAdmin}
          />
          <Separator />
        </>
      )}

      {/* -- Package Age Policy Section (#265, proxy gate #853) -- */}
      <section aria-labelledby="settings-age-heading">
        <div className="mb-4">
          <h3 id="settings-age-heading" className="text-base font-semibold">
            Package Age Policy
          </h3>
          {ageConfigurable || ageVirtualLocked ? (
            <p className="text-xs text-muted-foreground mt-0.5">
              Hold freshly published packages in quarantine for a cooldown
              period after their release. New releases pulled from upstream are
              not served until the window passes, giving time to flag a
              compromised release before it reaches clients.
            </p>
          ) : (
            <p className="text-xs text-muted-foreground mt-0.5">
              Not available on repositories that serve proxied content.
            </p>
          )}
        </div>
        {!ageConfigurable && !ageVirtualLocked ? (
          <div className="space-y-4">
            <div
              className="flex items-start gap-2 rounded-md border p-3"
              data-testid="age-policy-proxy-note"
            >
              <AlertTriangle className="size-4 shrink-0 text-yellow-500 mt-0.5" />
              <p className="text-xs text-muted-foreground">
                Quarantine is not supported on remote (proxy) or virtual
                repositories. What they serve is recorded in the proxy cache,
                which carries no quarantine identity, so a hold has no release
                path and becomes a total block on everything not already
                cached. Enable the policy on the local or staging repository
                the content lands in instead.
              </p>
            </div>
            {ageLegacyEnabled && (
              <>
                <dl className="grid grid-cols-2 gap-y-2 text-sm">
                  <dt className="text-muted-foreground">Current state</dt>
                  <dd>Enabled</dd>
                  <dt className="text-muted-foreground">Cooldown period</dt>
                  <dd>
                    {ageValue} {ageUnit}
                  </dd>
                </dl>
                <p className="text-xs text-muted-foreground">
                  This repository still carries a policy enabled before the
                  restriction shipped. Turning it off is the only change the
                  server accepts here, and it cannot be switched back on.
                </p>
                <div className="flex justify-end">{ageDisableButton}</div>
              </>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {ageVirtualLocked && (
              <div
                className="flex items-start gap-2 rounded-md border p-3"
                data-testid="age-policy-virtual-note"
              >
                <AlertTriangle className="size-4 shrink-0 text-yellow-500 mt-0.5" />
                <p className="text-xs text-muted-foreground">
                  A virtual repository caches nothing itself; set the age
                  policy on its member Remote repositories (listed on the
                  Members tab).
                </p>
              </div>
            )}
            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label htmlFor="settings-age-enabled">Enable age policy</Label>
                <p className="text-xs text-muted-foreground">
                  Quarantine packages released within the cooldown window.
                </p>
              </div>
              <Switch
                id="settings-age-enabled"
                checked={ageEnabled}
                onCheckedChange={setAgeEnabled}
                disabled={ageVirtualLocked}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="settings-age-duration">Cooldown period</Label>
              <div className="flex gap-2">
                <Input
                  id="settings-age-duration"
                  type="number"
                  min="1"
                  step="1"
                  value={ageValue}
                  onChange={(e) => setAgeValue(e.target.value)}
                  disabled={!ageEnabled || ageVirtualLocked}
                  className="flex-1"
                  aria-invalid={ageInvalid}
                  aria-describedby="settings-age-error"
                />
                <Select
                  value={ageUnit}
                  onValueChange={(v) => setAgeUnit(v as AgeUnit)}
                  disabled={!ageEnabled || ageVirtualLocked}
                >
                  <SelectTrigger className="w-28">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {/* Listed only for a stored duration that needs it. */}
                    {ageDefaults.unit === "minutes" && (
                      <SelectItem value="minutes">Minutes</SelectItem>
                    )}
                    <SelectItem value="hours">Hours</SelectItem>
                    <SelectItem value="days">Days</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {/* Persistent live region so the validation error is announced and
                  stays associated with the input via aria-describedby. */}
              <p id="settings-age-error" role="alert" className="text-sm text-destructive empty:hidden">
                {ageInvalid
                  ? `Enter a cooldown period of at least one ${ageUnit.slice(0, -1)}.`
                  : ""}
              </p>
              {!ageInvalid && (
                <p id="settings-age-hint" className="text-xs text-muted-foreground">
                  Packages released less than this long ago are quarantined.
                </p>
              )}
            </div>

            <div className="flex justify-end gap-2">
              {ageLegacyEnabled && ageDisableButton}
              <Button
                onClick={() =>
                  ageMutation.mutate({
                    enabled: ageEnabled,
                    duration_minutes: ageDurationToSave,
                  })
                }
                disabled={
                  ageVirtualLocked ||
                  ageMutation.isPending ||
                  ageInvalid ||
                  !ageDirty
                }
              >
                {ageMutation.isPending ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  "Save Age Policy"
                )}
              </Button>
            </div>
          </div>
        )}
      </section>

      {/* Signing config writes and key creation are instance-admin only on
          the backend (require_signing_admin), like the other admin controls
          on this tab. */}
      {isRepoAdmin && <SigningSettings repository={repository} />}

      <Separator />

      {/* -- Age Gate Section (#701, remote repos, repo-admin only) -- */}
      {isRemote && isRepoAdmin && (
        <>
          <section aria-labelledby="settings-age-gate-heading">
            <div className="mb-4">
              <h3
                id="settings-age-gate-heading"
                className="text-base font-semibold"
              >
                Age Gate
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Withhold upstream releases younger than a minimum age until
                they mature or an admin approves them from the age gate review
                queue.
              </p>
            </div>

            {ageGateLoading || !ageGateConfig ? (
              <div className="space-y-3">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label htmlFor="settings-age-gate-enabled">
                      Enable age gate
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      Queue too-new releases for admin review instead of
                      serving them to clients.
                    </p>
                  </div>
                  <Switch
                    id="settings-age-gate-enabled"
                    checked={ageGateEnabled}
                    onCheckedChange={setAgeGateEnabledOverride}
                  />
                </div>

                {ageGateLockKnown && (
                  <div className="flex items-center justify-between rounded-md border p-3">
                    <div className="space-y-0.5">
                      <Label htmlFor="settings-age-gate-locked">
                        Lock this policy
                      </Label>
                      <p className="text-xs text-muted-foreground">
                        {ageGateLocked
                          ? "Locked: a repository administrator can only tighten the policy (raise the minimum age). Only an instance administrator can disable it or lower the minimum age."
                          : "Not locked: the repository's administrators can change the policy. Lock it to keep them from disabling it or lowering the minimum age."}
                      </p>
                    </div>
                    <Switch
                      id="settings-age-gate-locked"
                      checked={ageGateLocked}
                      onCheckedChange={setAgeGateLockedOverride}
                    />
                  </div>
                )}

                <div className="space-y-2">
                  <Label htmlFor="settings-age-gate-days">
                    Minimum age (days)
                  </Label>
                  <Input
                    id="settings-age-gate-days"
                    type="number"
                    min={AGE_GATE_MIN_DAYS}
                    max={AGE_GATE_MAX_DAYS}
                    step={1}
                    value={ageGateDaysInput}
                    onChange={(e) => setAgeGateDaysOverride(e.target.value)}
                    disabled={!ageGateEnabled}
                    aria-invalid={
                      ageGateDaysOverride !== undefined && !ageGateDaysValid
                    }
                    aria-describedby="settings-age-gate-days-error"
                  />
                  {/* Persistent live region, mirroring the age-policy and
                      cache-TTL fields. */}
                  <p
                    id="settings-age-gate-days-error"
                    role="alert"
                    className="text-sm text-destructive empty:hidden"
                  >
                    {ageGateDaysOverride !== undefined && !ageGateDaysValid
                      ? `Must be a whole number between ${AGE_GATE_MIN_DAYS} and ${AGE_GATE_MAX_DAYS.toLocaleString()}.`
                      : ""}
                  </p>
                  {ageGateDaysValid && (
                    <p className="text-xs text-muted-foreground">
                      Releases published fewer than this many days ago are
                      withheld. 0 disables the age delay but keeps admin
                      rejections enforced.
                    </p>
                  )}
                </div>

                <div className="flex justify-end">
                  <Button
                    onClick={handleSaveAgeGate}
                    disabled={
                      ageGateMutation.isPending ||
                      !ageGateChanged ||
                      !ageGateDaysValid
                    }
                  >
                    {ageGateMutation.isPending ? (
                      <>
                        <Loader2 className="size-4 animate-spin" />
                        Saving...
                      </>
                    ) : (
                      "Save Age Gate Settings"
                    )}
                  </Button>
                </div>
              </div>
            )}
          </section>

          <Separator />
        </>
      )}

      {/* -- Release Target Section (staging promotion, #260) -- */}
      {repository.repo_type === "staging" && (
        <>
          <ReleaseTargetSettings repository={repository} />
          <Separator />
        </>
      )}

      {/* -- Package allowlist (virtual conda channels, #971) -- */}
      {supportsCondaAllowlist(repository) && (
        <>
          <CondaAllowlistSettings repository={repository} />
          <Separator />
        </>
      )}

      {/* -- Routing Rules Section (path rewriting for proxy repos, #263) -- */}
      {(repository.repo_type === "remote" ||
        repository.repo_type === "virtual" ||
        repository.repo_type === "staging") && (
        <>
          <RoutingRulesSettings repository={repository} />
          <Separator />
        </>
      )}

      {/* -- Proxy Cache Section (#448, Remote-only) -- */}
      {isRemote && (
        <>
          {/* Upstream mode (#1094): online or cache-only, next to the TTL it
              is used with. Renders nothing on a backend without it. */}
          <UpstreamModeSettings
            repository={repository}
            canEdit={isRepoAdmin || repository.mcp_caller_is_repo_admin === true}
          />

          <section aria-labelledby="settings-cache-heading">
            <h3 id="settings-cache-heading" className="text-base font-semibold mb-4">
              Proxy Cache
            </h3>
            <div className="space-y-4">
              <p className="text-xs text-muted-foreground">
                How long the proxy keeps cached upstream artifacts before
                re-validating against upstream. Applies repository-wide; per-
                artifact eviction is available from the artifact details
                dialog.
              </p>

              <div className="space-y-2">
                <Label htmlFor="settings-cache-ttl">Cache TTL (seconds)</Label>
                {cacheTtlLoading ? (
                  <Skeleton className="h-9 w-full" />
                ) : (
                  <>
                    <Input
                      id="settings-cache-ttl"
                      type="number"
                      min={CACHE_TTL_MIN_SECONDS}
                      max={CACHE_TTL_MAX_SECONDS}
                      step={1}
                      value={cacheTtlInputValue}
                      onChange={(e) => setCacheTtlOverride(e.target.value)}
                      aria-invalid={
                        cacheTtlOverride !== undefined && !cacheTtlIsValid
                      }
                      aria-describedby="settings-cache-ttl-error"
                    />
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-muted-foreground">
                        Range: {CACHE_TTL_MIN_SECONDS}s to{" "}
                        {CACHE_TTL_MAX_SECONDS.toLocaleString()}s (30 days)
                      </span>
                      {parsedCacheTtl != null && cacheTtlIsValid && (
                        <span className="text-muted-foreground">
                          ≈ {formatTtlHint(parsedCacheTtl)}
                        </span>
                      )}
                    </div>
                    {/* Persistent live region so the validation error is
                        announced and stays associated with the input via
                        aria-describedby, mirroring the age-policy field. */}
                    <p
                      id="settings-cache-ttl-error"
                      role="alert"
                      className="text-sm text-destructive empty:hidden"
                    >
                      {cacheTtlOverride !== undefined && !cacheTtlIsValid
                        ? `Must be a whole number between ${CACHE_TTL_MIN_SECONDS} and ${CACHE_TTL_MAX_SECONDS.toLocaleString()}.`
                        : ""}
                    </p>
                  </>
                )}
              </div>
            </div>
          </section>

          <Separator />
        </>
      )}

      {/* -- Scanning & Enforcement Section (#2954 / #3003, repo-admin only) -- */}
      {isRepoAdmin && (
        <>
          <section aria-labelledby="settings-scan-heading">
            <div className="mb-4">
              <h3
                id="settings-scan-heading"
                className="text-base font-semibold"
              >
                Scanning &amp; enforcement
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Vulnerability scanning for this repository, and what the proxy
                scan gate blocks when it scans a proxied download.
              </p>
            </div>

            {scanConfigLoading || !scanForm ? (
              <div className="space-y-3">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : (
              <div className="space-y-4">
                {/* Master toggle */}
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label htmlFor="settings-scan-enabled">
                      Enable scanning
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      Turn vulnerability scanning on for this repository.
                    </p>
                  </div>
                  <Switch
                    id="settings-scan-enabled"
                    checked={scanForm.scan_enabled}
                    onCheckedChange={(v) => setScanField("scan_enabled", v)}
                  />
                </div>

                {/* Scan on upload */}
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label htmlFor="settings-scan-on-upload">
                      Scan on upload
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      Scan artifacts as they are published to this repository.
                    </p>
                  </div>
                  <Switch
                    id="settings-scan-on-upload"
                    checked={scanForm.scan_on_upload}
                    disabled={!scanForm.scan_enabled}
                    onCheckedChange={(v) => setScanField("scan_on_upload", v)}
                  />
                </div>

                {/* Scan on proxy */}
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label htmlFor="settings-scan-on-proxy">
                      Scan on proxy download
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      Scan upstream artifacts inline as they are proxied
                      through this repository.
                    </p>
                    {showScanOnProxyNote && (
                      <ScanOnProxyNote
                        id="settings-scan-on-proxy-note"
                        enforced={scanOnProxyEnforced}
                        formatLabel={repoFormatLabel(
                          repository,
                          formatHandlers,
                        ).toUpperCase()}
                      />
                    )}
                  </div>
                  <Switch
                    id="settings-scan-on-proxy"
                    checked={scanForm.scan_on_proxy}
                    // An ungated format keeps the *disable* path: a stored
                    // `true` must stay switchable so an operator can turn the
                    // illusion off.
                    disabled={
                      !scanForm.scan_enabled ||
                      (scanOnProxyUnenforced && !scanForm.scan_on_proxy)
                    }
                    aria-describedby={
                      showScanOnProxyNote
                        ? "settings-scan-on-proxy-note"
                        : undefined
                    }
                    onCheckedChange={(v) => setScanField("scan_on_proxy", v)}
                  />
                </div>

                {/* Block on policy violation */}
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label htmlFor="settings-scan-block">
                      Block on policy violation
                    </Label>
                    <p
                      id="settings-scan-block-help"
                      className="text-xs text-muted-foreground"
                    >
                      {describeBlockOnPolicyViolation(
                        scanForm.block_on_policy_violation,
                        scanForm.proxy_scan_action,
                      )}{" "}
                      {SCAN_GATE_SCOPE}
                      {repository.repo_type === "virtual" &&
                        ` ${SCAN_GATE_VIRTUAL_NOTE}`}
                    </p>
                  </div>
                  <Switch
                    id="settings-scan-block"
                    aria-describedby="settings-scan-block-help"
                    checked={scanForm.block_on_policy_violation}
                    disabled={!scanForm.scan_enabled}
                    onCheckedChange={(v) =>
                      setScanField("block_on_policy_violation", v)
                    }
                  />
                </div>

                {/* Severity threshold */}
                <div className="space-y-2">
                  <Label htmlFor="settings-scan-severity">
                    Severity threshold
                  </Label>
                  <Select
                    value={scanForm.severity_threshold}
                    onValueChange={(v) =>
                      setScanField("severity_threshold", v)
                    }
                    // The backend ignores the threshold unless the switch
                    // is on and the action enforces (#1255).
                    disabled={
                      !scanForm.scan_enabled || severityState !== "applied"
                    }
                  >
                    <SelectTrigger
                      id="settings-scan-severity"
                      className="w-40"
                      aria-label="Severity threshold"
                      aria-describedby="settings-scan-severity-help"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {SEVERITY_THRESHOLDS.map((level) => (
                        <SelectItem key={level} value={level}>
                          {level.charAt(0).toUpperCase() + level.slice(1)}
                        </SelectItem>
                      ))}
                      {/* A stored threshold this list does not offer (the
                          backend also accepts `info`) is shown as it is and
                          kept, instead of an empty select (#1069). It follows
                          the stored value, not the edited one, so it can be
                          picked again after choosing another (#1194). */}
                      {storedSeverityExtra && (
                        <SelectItem value={storedSeverityExtra}>
                          {storedSeverityExtra.charAt(0).toUpperCase() +
                            storedSeverityExtra.slice(1)}
                        </SelectItem>
                      )}
                    </SelectContent>
                  </Select>
                  <p
                    id="settings-scan-severity-help"
                    className="text-xs text-muted-foreground"
                  >
                    {describeSeverityThreshold(severityState)}
                  </p>
                </div>

                {/* Proxy scan action: fail open, fail closed or record only */}
                <div className="rounded-md border p-3 space-y-2">
                  <Label htmlFor="settings-scan-action">
                    Proxy scan action
                  </Label>
                  <Select
                    value={scanForm.proxy_scan_action}
                    onValueChange={(v) => setScanField("proxy_scan_action", v)}
                    disabled={!scanForm.scan_enabled || !scanForm.scan_on_proxy}
                  >
                    <SelectTrigger
                      id="settings-scan-action"
                      className="w-56"
                      aria-label="Proxy scan action"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {offeredProxyScanActions.map((action) => (
                        <SelectItem key={action} value={action}>
                          {PROXY_SCAN_ACTION_LABELS[action]}
                        </SelectItem>
                      ))}
                      {storedActionExtra && (
                        <SelectItem value={storedActionExtra}>
                          {`Unknown (${storedActionExtra})`}
                        </SelectItem>
                      )}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    {describeProxyScanAction(scanForm.proxy_scan_action)}
                  </p>
                  {(!scanForm.scan_enabled || !scanForm.scan_on_proxy) && (
                    <p className="text-xs text-muted-foreground">
                      Enable scanning and &ldquo;Scan on proxy download&rdquo;
                      to choose what happens to proxied downloads.
                    </p>
                  )}
                </div>

                {isRepoAdmin && scanForm.instance_locked !== undefined && (
                  <div className="flex items-center justify-between rounded-md border p-3">
                    <div className="space-y-0.5">
                      <Label htmlFor="settings-scan-locked">
                        Lock the proxy scan policy
                      </Label>
                      <p className="text-xs text-muted-foreground">
                        {scanForm.instance_locked
                          ? "Locked: a repository administrator can tighten the proxy scan policy but not weaken it (turn off scan on proxy download, move the action towards record only, or loosen the severity threshold)."
                          : "Not locked: the repository's administrators can change the proxy scan policy. Lock it to keep them from weakening it."}
                      </p>
                    </div>
                    <Switch
                      id="settings-scan-locked"
                      checked={scanForm.instance_locked}
                      onCheckedChange={(v) => setScanField("instance_locked", v)}
                    />
                  </div>
                )}

                {/* No config row yet: the backend locks the policy on an
                    instance administrator's first save (#1213). A version
                    that does not parse (a "dev" build of backend main) has
                    the lock, so the note shows there too (#1231). */}
                {isRepoAdmin &&
                  scanForm.unconfigured &&
                  (isComparableVersion(health?.version)
                    ? backendAtLeast(health?.version, SCAN_POLICY_LOCK_MIN)
                    : !healthPending && !!health?.version) && (
                    <p className="text-xs text-muted-foreground">
                      This repository has no scanning settings yet. Saving
                      them for the first time locks the proxy scan policy;
                      you can hand it back to the repository&apos;s
                      administrators afterwards with the lock switch.
                    </p>
                  )}

                <div className="flex justify-end">
                  <Button
                    onClick={handleSaveScanConfig}
                    // A save sends the stored lock back, so wait for a refetch
                    // to finish rather than send a stale one (#1213).
                    disabled={
                      scanConfigMutation.isPending ||
                      scanConfigFetching ||
                      !scanChanged
                    }
                  >
                    {scanConfigMutation.isPending ? (
                      <>
                        <Loader2 className="size-4 animate-spin" />
                        Saving...
                      </>
                    ) : (
                      "Save Scanning Settings"
                    )}
                  </Button>
                </div>
              </div>
            )}
          </section>

          <Separator />
        </>
      )}

      {/* -- Cleanup Policies Section -- */}
      <CleanupPolicySettings key={repository.id} repositoryId={repository.id} />

      <Separator />

      {/* -- Read-only Info Section -- */}
      <section aria-labelledby="settings-info-heading">
        <h3 id="settings-info-heading" className="text-base font-semibold mb-4">
          Repository Info
        </h3>
        <dl className="grid grid-cols-[140px_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Format</dt>
          <dd className="flex items-center gap-2">
            <Badge variant="secondary" className="text-xs">
              {repoFormatLabel(repository, formatHandlers).toUpperCase()}
            </Badge>
            {isPluginBackedRepo(repository) && (
              <span className="text-xs text-muted-foreground">
                Custom layout provided by a WASM plugin (generic family)
              </span>
            )}
          </dd>
          <dt className="text-muted-foreground">Type</dt>
          <dd className="capitalize">{repository.repo_type}</dd>
          {repository.storage_backend && (
            <>
              <dt className="text-muted-foreground">Storage Backend</dt>
              <dd title="Set when the repository was created; cannot be changed">
                {storageBackendLabel(repository.storage_backend)}
              </dd>
            </>
          )}
          <dt className="text-muted-foreground">Created</dt>
          <dd>{new Date(repository.created_at).toLocaleDateString()}</dd>
          <dt className="text-muted-foreground">Last Updated</dt>
          <dd>{new Date(repository.updated_at).toLocaleDateString()}</dd>
        </dl>
      </section>

      {/* -- Save / Discard bar -- */}
      {hasChanges && (
        <div className="sticky bottom-0 bg-background border-t pt-4 pb-2 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <AlertTriangle className="size-4 text-yellow-500" />
            <span>You have unsaved changes</span>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              onClick={handleDiscard}
              disabled={
                saveMutation.isPending || setCacheTtlMutation.isPending
              }
            >
              Discard
            </Button>
            <Button
              onClick={handleSave}
              disabled={
                saveMutation.isPending ||
                setCacheTtlMutation.isPending ||
                !form.name.trim() ||
                !form.key.trim() ||
                depthInvalid ||
                quotaInvalid ||
                (cacheTtlChanged && !cacheTtlIsValid)
              }
            >
              {saveMutation.isPending || setCacheTtlMutation.isPending ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Saving...
                </>
              ) : (
                "Save Changes"
              )}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
