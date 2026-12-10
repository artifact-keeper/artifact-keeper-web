"use client";

import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import type { Repository, CreateRepositoryRequest, RepositoryFormat, RepositoryType, RepositoryVisibility, VirtualRepoMemberInput } from "@/types";
import { VisibilitySelect, resolveVisibility } from "./visibility-select";
import type { FormatHandler } from "@/lib/api/format-handlers";
import type { UpstreamAuthPayload } from "@/lib/api/repositories";
import {
  FORMAT_OPTIONS,
  TYPE_OPTIONS,
  hasRpmTrustedKeyConfig,
  hasDebianConfig,
  hasNpmScopePolicy,
} from "../_lib/constants";
import { DEFAULT_UPSTREAM_URLS } from "../_lib/default-upstream-urls";
import type { UpstreamMode } from "@/lib/upstream-mode";
import { useRpmRepodataCapabilities } from "@/hooks/use-rpm-repodata-capabilities";
import { useFormatHandlers } from "@/hooks/use-format-handlers";
import { useRepositories } from "@/hooks/use-repositories";
import {
  backendSupportsMcp,
  hasMcpConfig,
  isMcpFormat,
  mcpCreatableRepoTypes,
  mcpRepoTypeSupport,
} from "@/lib/mcp/format";
import { useAuth } from "@/providers/auth-provider";
import { parseRepodataDepth, supportsRpmRepodataDepth } from "@/lib/rpm-repodata";
import { toUserMessage } from "@/lib/error-utils";

// Alphabetised copy of FORMAT_OPTIONS for the create dialog's flat dropdown.
// The source array is deliberately ordered by ecosystem group so that the
// grouped filter in repositories-content.tsx renders its headers correctly;
// here we just want a predictable A-Z list for the user.
const SORTED_FORMAT_OPTIONS = [...FORMAT_OPTIONS].sort((a, b) =>
  a.label.localeCompare(b.label),
);

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { useFeatureFlags } from "@/providers/system-config-provider";
import { useActiveProject } from "@/providers/project-provider";
import {
  RpmTrustedKeyField,
  RpmRepodataDepthField,
  DebianConfigFields,
  NpmScopePolicyFields,
  McpConfigFields,
  buildMcpCreateFields,
  mcpCreateKeys,
  seedMcpRemoteConfig,
  EMPTY_MCP_CONFIG,
  buildRpmConfigFields,
  buildDebianConfigFields,
  buildNpmScopePolicyFields,
  hasNpmScopePolicyInput,
  EMPTY_RPM_CONFIG,
  EMPTY_DEBIAN_CONFIG,
  EMPTY_NPM_SCOPE_POLICY,
  type RpmConfigValue,
  type DebianConfigValue,
  type NpmScopePolicyValue,
  type McpConfigValue,
} from "./format-config-fields";
import {
  AwsUpstreamAuthFields,
  UPSTREAM_AUTH_TYPE_OPTIONS,
  buildUpstreamAuthPayload,
  isUpstreamAuthComplete,
  upstreamAuthTypeLabel,
  EMPTY_AWS_UPSTREAM_AUTH,
  type AwsUpstreamAuthValue,
} from "./upstream-auth-fields";

type QuotaUnit = "MB" | "GB";

/** One line under the type selector for an `mcp` repository (artifact-keeper#5253). */
const MCP_TYPE_HINTS: Record<string, string> = {
  local: "Local hosts your own server.json entries, published with mcp-publisher or curl.",
  staging: "Staging holds server.json entries for review before promotion.",
  remote:
    "Remote proxies an MCP registry, deny by default: nothing is visible until approved.",
  virtual: "Virtual merges the servers of its member MCP repositories behind one URL.",
};

const BYTES_PER_MB = 1048576;
const BYTES_PER_GB = 1073741824;

/** Convert a quota value and unit to bytes. Returns null for empty/zero values. */
export function quotaToBytes(value: string, unit: QuotaUnit): number | null {
  const num = Number(value);
  if (!num || num <= 0 || !Number.isFinite(num)) return null;
  return Math.round(num * (unit === "GB" ? BYTES_PER_GB : BYTES_PER_MB));
}

/** Convert bytes to a human-friendly value and unit. Prefers GB when evenly divisible. */
export function bytesToQuota(bytes: number | undefined | null): { value: string; unit: QuotaUnit } {
  if (!bytes || bytes <= 0) return { value: "", unit: "GB" };
  if (bytes >= BYTES_PER_GB && bytes % BYTES_PER_GB === 0) {
    return { value: String(bytes / BYTES_PER_GB), unit: "GB" };
  }
  return { value: String(Math.round(bytes / BYTES_PER_MB)), unit: "MB" };
}

interface RepoDialogsProps {
  createOpen: boolean;
  onCreateOpenChange: (open: boolean) => void;
  onCreateSubmit: (data: CreateRepositoryRequest) => void;
  createPending: boolean;
  editOpen: boolean;
  onEditOpenChange: (open: boolean) => void;
  editRepo: Repository | null;
  onEditSubmit: (key: string, data: { key?: string; name: string; description: string; visibility?: RepositoryVisibility; quota_bytes?: number; project_id?: string | null }) => void;
  editPending: boolean;
  onUpstreamAuthUpdate?: (key: string, payload: UpstreamAuthPayload) => void;
  upstreamAuthPending?: boolean;
  /**
   * Result of the most recent upstream-auth save, surfaced to a live region
   * inside the edit dialog so screen readers hear the outcome (#410). The
   * save itself resolves via a parent mutation whose only feedback was a
   * visual toast, which assistive tech outside the dialog does not reliably
   * announce.
   */
  upstreamAuthStatus?: { state: "idle" | "success" | "error"; message?: string };
  deleteOpen: boolean;
  onDeleteOpenChange: (open: boolean) => void;
  deleteRepo: Repository | null;
  onDeleteConfirm: (key: string) => void;
  deletePending: boolean;
  // Available repos for virtual repo member selection
  availableRepos?: Repository[];
  /**
   * Enabled WASM plugin format handlers offered as custom layouts in the
   * create dialog's format selector (#591). Empty/omitted when no plugins
   * are installed — the plugin options are simply absent then.
   */
  pluginFormats?: FormatHandler[];
  /** Project preselected in the create dialog; falls back to the active project. */
  initialProjectId?: string;
}

export function RepoDialogs({
  createOpen,
  onCreateOpenChange,
  onCreateSubmit,
  createPending,
  editOpen,
  onEditOpenChange,
  editRepo,
  onEditSubmit,
  editPending,
  onUpstreamAuthUpdate,
  upstreamAuthPending = false,
  upstreamAuthStatus = { state: "idle" },
  deleteOpen,
  onDeleteOpenChange,
  deleteRepo,
  onDeleteConfirm,
  deletePending,
  availableRepos = [],
  pluginFormats = [],
  initialProjectId,
}: RepoDialogsProps) {
  const { projects, activeProject } = useActiveProject();
  const { user: currentUser } = useAuth();
  // Only a global admin may create a repository outside a project; a project
  // admin must pick one of the projects they administer (#1043).
  const requireProject = !currentUser?.is_admin && projects.length > 0;
  const defaultProjectId =
    initialProjectId ?? activeProject?.id ?? (requireProject ? projects[0]?.id : undefined);
  // Create form state
  // Private by default: matches the backend default and keeps new
  // repositories from being exposed unintentionally.
  const [createForm, setCreateForm] = useState<CreateRepositoryRequest>({
    key: "",
    name: "",
    description: "",
    format: "generic",
    repo_type: "local",
    visibility: "private" as RepositoryVisibility,
    project_id: defaultProjectId,
    upstream_url: "",
    member_repos: [],
  });

  // When guest access is disabled the backend coerces a request for `public`
  // to `private`, so the `public` OPTION is withdrawn — but the control stays,
  // because choosing between `internal` and `private` is still meaningful and
  // still the operator's call. While the config loads the provider falls back
  // to DEFAULT_SYSTEM_CONFIG (guest access enabled), so `public` renders
  // optimistically: briefly offering an option that then disappears is harmless
  // (the backend coerces anyway), whereas flashing "disabled by the operator"
  // at operators who did not disable it would be actively wrong. This matches
  // the provider's documented permissive-default philosophy.
  const { guestAccessEnabled } = useFeatureFlags();

  // For virtual repos: selected member repo keys
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);

  // Quota state for create dialog
  const [createQuotaValue, setCreateQuotaValue] = useState("");
  const [createQuotaUnit, setCreateQuotaUnit] = useState<QuotaUnit>("GB");

  // Upstream auth state for create dialog
  const [upstreamAuthType, setUpstreamAuthType] = useState<string>("none");
  const [upstreamUsername, setUpstreamUsername] = useState("");
  const [upstreamPassword, setUpstreamPassword] = useState("");
  // Upstream mode the Remote is born with (#1094). Create applies it
  // atomically (artifact-keeper#5406), so a cache-only Remote never contacts
  // its upstream, not even once.
  const [createUpstreamMode, setCreateUpstreamMode] = useState<UpstreamMode>("online");

  // 1.6.0 format-specific config state for the create dialog (#602).
  const [rpmConfig, setRpmConfig] = useState<RpmConfigValue>(EMPTY_RPM_CONFIG);
  const [repodataDepth, setRepodataDepth] = useState("0");
  const hasRepodataDepth = supportsRpmRepodataDepth(createForm.format, createForm.repo_type);
  const repodataSupport = useRpmRepodataCapabilities(createOpen && hasRepodataDepth);
  const parsedDepth = parseRepodataDepth(repodataDepth, repodataSupport.data ?? { min: 0, max: 0 });
  const depthError = hasRepodataDepth && parsedDepth === null
    ? repodataSupport.data
      ? `Enter a whole number from ${repodataSupport.data.min} to ${repodataSupport.data.max}.`
      : "Positive Repodata Depth requires confirmed backend support. Reopen the dialog after upgrading or restoring connectivity."
    : undefined;
  const [debianConfig, setDebianConfig] =
    useState<DebianConfigValue>(EMPTY_DEBIAN_CONFIG);
  const [npmScopePolicy, setNpmScopePolicy] = useState<NpmScopePolicyValue>(
    EMPTY_NPM_SCOPE_POLICY,
  );

  // MCP registry (artifact-keeper#5253). The option is offered only when
  // GET /api/v1/formats lists `mcp` (hidden while that loads). Every
  // repository type is offered unless the handler advertises a narrower
  // `capabilities.repo_types`. Only an instance administrator may set the
  // posture/probe locks (anyone else gets 403).
  const { user } = useAuth();
  const isInstanceAdmin = !!user?.is_admin;
  const { data: formatHandlers } = useFormatHandlers();
  const mcpSupported = backendSupportsMcp(formatHandlers);
  const mcpTypes = mcpCreatableRepoTypes(mcpRepoTypeSupport(formatHandlers));
  const isMcp = isMcpFormat(createForm.format);
  const [mcpConfig, setMcpConfig] = useState<McpConfigValue>(EMPTY_MCP_CONFIG);
  // Candidate backing repositories across every format, not the list page's
  // filtered page of results.
  const { data: allRepos } = useRepositories({ per_page: 1000 }, { enabled: createOpen && isMcp });
  const formatOptions = useMemo(
    () => SORTED_FORMAT_OPTIONS.filter((o) => mcpSupported || !isMcpFormat(o.value)),
    [mcpSupported],
  );
  const typeOptions = isMcp ? TYPE_OPTIONS.filter((o) => mcpTypes.includes(o.value)) : TYPE_OPTIONS;
  // The Remote wizard pre-approves the official reference servers.
  const seedMcpForType = (format: string, repoType: string) => {
    if (isMcpFormat(format) && repoType === "remote") setMcpConfig(seedMcpRemoteConfig);
  };

  /**
   * Suggest a default upstream URL when the repo type is "remote".
   * Only auto-fills if the current URL is empty or matches a known default
   * (i.e. the user hasn't typed a custom value).
   */
  const maybeSetDefaultUpstreamUrl = useCallback(
    (format: string, repoType: string, currentUrl: string) => {
      if (repoType !== "remote") return;
      const defaultUrl = DEFAULT_UPSTREAM_URLS[format] ?? "";
      const isDefault = currentUrl === "" || Object.values(DEFAULT_UPSTREAM_URLS).includes(currentUrl);
      if (isDefault && defaultUrl) {
        setCreateForm((f) => ({ ...f, upstream_url: defaultUrl }));
      }
    },
    []
  );

  // Upstream auth state for edit dialog
  const [editAuthMode, setEditAuthMode] = useState<"view" | "edit">("view");
  const [editAuthType, setEditAuthType] = useState<string>("none");
  const [editAuthUsername, setEditAuthUsername] = useState("");
  const [editAuthPassword, setEditAuthPassword] = useState("");
  // Provider settings for the dynamic AWS auth types (#857). The backend never
  // returns them on a read, so they always start empty.
  const [editAuthAws, setEditAuthAws] = useState<AwsUpstreamAuthValue>(
    EMPTY_AWS_UPSTREAM_AUTH,
  );
  const [removeAuthConfirm, setRemoveAuthConfirm] = useState(false);

  // The upstream-auth form as one value, so the completeness check and the
  // request builder read the same inputs.
  const editAuthFormValue = useMemo(
    () => ({
      username: editAuthUsername,
      password: editAuthPassword,
      aws: editAuthAws,
    }),
    [editAuthUsername, editAuthPassword, editAuthAws],
  );

  // Focus management for the upstream-auth view <-> edit toggle (#412).
  // When the user switches modes the previously focused control unmounts, so
  // focus would otherwise fall back to <body> and screen-reader / keyboard
  // users lose their place. We move focus to the first control of whichever
  // view just became visible. We target elements by id (rather than a ref)
  // because the underlying shadcn SelectTrigger does not forward a ref.
  // Skip the very first render (dialog open) so we don't steal focus from the
  // dialog's own initial focus target; only react to genuine toggles.
  const editAuthModeInitialized = useRef(false);
  useEffect(() => {
    if (!editOpen) {
      editAuthModeInitialized.current = false;
      return;
    }
    if (!editAuthModeInitialized.current) {
      editAuthModeInitialized.current = true;
      return;
    }
    const targetId =
      editAuthMode === "edit" ? "edit-upstream-auth-type" : "edit-upstream-auth-toggle";
    // Defer to the next frame so the newly-rendered control exists in the DOM.
    const id = requestAnimationFrame(() => {
      document.getElementById(targetId)?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [editAuthMode, editOpen]);

  // Quota state for edit dialog — initialized from editRepo
  const editQuotaDefaults = useMemo(() => bytesToQuota(editRepo?.quota_bytes), [editRepo]);
  const [editQuotaOverrides, setEditQuotaOverrides] = useState<{ value?: string; unit?: QuotaUnit }>({});
  const editQuotaValue = editQuotaOverrides.value ?? editQuotaDefaults.value;
  const editQuotaUnit = editQuotaOverrides.unit ?? editQuotaDefaults.unit;

  // Key validation - check if key is already taken
  const keyTaken = useMemo(() => {
    if (!createForm.key || createForm.key.length < 2) {
      return false;
    }
    return availableRepos.some(
      (r) => r.key.toLowerCase() === createForm.key.toLowerCase()
    );
  }, [createForm.key, availableRepos]);

  // Filter repos that can be members (local and remote, same format)
  const eligibleMembers = useMemo(() => {
    return availableRepos.filter(
      (r) => (r.repo_type === "local" || r.repo_type === "remote") &&
             r.format === createForm.format
    );
  }, [availableRepos, createForm.format]);

  // Edit form state — derived from editRepo, with local overrides
  const editFormDefaults = useMemo(() => ({
    key: editRepo?.key ?? "",
    name: editRepo?.name ?? "",
    description: editRepo?.description ?? "",
    visibility: editRepo ? resolveVisibility(editRepo) : ("private" as RepositoryVisibility),
    project_id: editRepo?.project_id ?? null,
  }), [editRepo]);
  const [editFormOverrides, setEditFormOverrides] = useState<{
    key?: string;
    name?: string;
    description?: string;
    visibility?: RepositoryVisibility;
    project_id?: string | null;
  }>({});
  const editForm = { ...editFormDefaults, ...editFormOverrides };
  const editKeyChanged = editRepo ? editForm.key !== editRepo.key : false;

  const resetCreateForm = () => {
    setCreateForm({
      key: "",
      name: "",
      description: "",
      format: "generic",
      repo_type: "local",
      visibility: "private" as RepositoryVisibility,
      project_id: defaultProjectId,
      upstream_url: "",
      member_repos: [],
    });
    setSelectedMembers([]);
    setCreateQuotaValue("");
    setCreateQuotaUnit("GB");
    setUpstreamAuthType("none");
    setUpstreamUsername("");
    setUpstreamPassword("");
    setCreateUpstreamMode("online");
    setRpmConfig(EMPTY_RPM_CONFIG);
    setRepodataDepth("0");
    setDebianConfig(EMPTY_DEBIAN_CONFIG);
    setNpmScopePolicy(EMPTY_NPM_SCOPE_POLICY);
    setMcpConfig(EMPTY_MCP_CONFIG);
  };

  // Reset the create form whenever the dialog opens. The parent flips
  // `createOpen` back to false programmatically on a successful submit
  // (mutation onSuccess), but Radix Dialog does NOT fire onOpenChange for
  // programmatic close — so handleCreateClose's reset path is bypassed and
  // stale form values would otherwise persist into the next open.
  useEffect(() => {
    if (createOpen) {
      // Deliberate: Radix gives no event for a programmatic open, so the reset has to follow the prop.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      resetCreateForm();
    }
    // resetCreateForm only sets local state via stable setters; safe to omit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createOpen]);

  // The project list can arrive after the dialog opened (a user who is not a
  // global admin only fetches it once the page asks), so a default that was not
  // known at open is applied once it is, unless a project is already chosen.
  const appliedProjectDefault = useRef(false);
  useEffect(() => {
    if (!createOpen) {
      appliedProjectDefault.current = false;
      return;
    }
    if (appliedProjectDefault.current || !defaultProjectId) return;
    appliedProjectDefault.current = true;
    setCreateForm((f) => (f.project_id ? f : { ...f, project_id: defaultProjectId }));
  }, [createOpen, defaultProjectId]);

  // Build member_repos array from selected keys
  const buildMemberRepos = (): VirtualRepoMemberInput[] => {
    return selectedMembers.map((key, idx) => ({
      repo_key: key,
      priority: idx + 1,
    }));
  };

  const handleCreateClose = (open: boolean) => {
    onCreateOpenChange(open);
    if (!open) {
      resetCreateForm();
    }
  };

  // --- Create Repository Dialog ---
  return (
    <>
      <Dialog open={createOpen} onOpenChange={handleCreateClose}>
        <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Create Repository</DialogTitle>
            <DialogDescription>
              Add a new artifact repository to your registry.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (depthError) return;
              if (requireProject && !createForm.project_id) return;
              // #591: a selected WASM plugin layout is submitted as
              // `format: "generic"` plus the plugin's `format_key` — the
              // backend binds plugin-backed repos that way (migration 065).
              const selectedPlugin = pluginFormats.find(
                (h) => h.format_key === createForm.format,
              );
              const submitData: CreateRepositoryRequest = {
                ...createForm,
                format: selectedPlugin ? "generic" : createForm.format,
                format_key: selectedPlugin?.format_key,
                quota_bytes: quotaToBytes(createQuotaValue, createQuotaUnit) ?? undefined,
                upstream_url: createForm.repo_type === "remote" ? createForm.upstream_url : undefined,
              };
              // #754: the backend rejects an *explicit* empty member list, so
              // a member-less virtual repo must omit `member_repos` entirely
              // (the spread above carries the form's own empty array — drop
              // the key rather than send `[]`).
              const memberRepos =
                createForm.repo_type === "virtual" ? buildMemberRepos() : [];
              if (memberRepos.length > 0) {
                submitData.member_repos = memberRepos;
              } else {
                delete submitData.member_repos;
              }
              if (createForm.repo_type === "remote" && upstreamAuthType !== "none") {
                submitData.upstream_auth_type = upstreamAuthType;
                if (upstreamAuthType === "basic") {
                  submitData.upstream_username = upstreamUsername;
                }
                submitData.upstream_password = upstreamPassword;
              }
              // Only cache-only is sent: `online` is the default, and an older
              // backend then sees the request it always did.
              if (createForm.repo_type === "remote" && createUpstreamMode === "cache_only") {
                submitData.upstream_mode = "cache_only";
              }
              // 1.6.0 format-specific config (#602): attach only the group that
              // matches the selected format so other formats send nothing.
              if (hasRpmTrustedKeyConfig(createForm.format)) {
                Object.assign(submitData, buildRpmConfigFields(rpmConfig));
              } else if (hasDebianConfig(createForm.format)) {
                Object.assign(submitData, buildDebianConfigFields(debianConfig));
              } else if (
                hasNpmScopePolicy(createForm.format, createForm.repo_type) &&
                hasNpmScopePolicyInput(npmScopePolicy)
              ) {
                // Only attach the policy when something was entered: the
                // backend gate is presence-based, and an all-empty policy is
                // not a no-op there (it denies every unscoped name).
                Object.assign(
                  submitData,
                  buildNpmScopePolicyFields(npmScopePolicy),
                );
              }
              if (hasMcpConfig(createForm.format)) {
                Object.assign(
                  submitData,
                  buildMcpCreateFields(mcpConfig, createForm.repo_type, isInstanceAdmin),
                );
              }
              if (hasRepodataDepth && parsedDepth !== null && parsedDepth > 0) {
                submitData.repodata_depth = parsedDepth;
              }
              onCreateSubmit(submitData);
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="create-key">Key</Label>
              <Input
                id="create-key"
                placeholder="my-repo"
                value={createForm.key}
                onChange={(e) =>
                  setCreateForm((f) => ({ ...f, key: e.target.value }))
                }
                required
                aria-required="true"
                aria-invalid={keyTaken}
                aria-describedby={keyTaken ? "create-key-error" : undefined}
                className={keyTaken ? "border-red-500 focus-visible:ring-red-500" : ""}
              />
              {keyTaken && (
                <p id="create-key-error" role="alert" className="text-sm text-red-500">
                  Repository key &quot;{createForm.key}&quot; is already taken. Please choose a different key.
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="create-name">Name</Label>
              <Input
                id="create-name"
                placeholder="My Repository"
                value={createForm.name}
                onChange={(e) =>
                  setCreateForm((f) => ({ ...f, name: e.target.value }))
                }
                required
                aria-required="true"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="create-desc">Description</Label>
              <Textarea
                id="create-desc"
                placeholder="Optional description..."
                value={createForm.description}
                onChange={(e) =>
                  setCreateForm((f) => ({ ...f, description: e.target.value }))
                }
                rows={2}
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Format</Label>
                <Select
                  value={createForm.format}
                  onValueChange={(v) => {
                    setRepodataDepth("0");
                    // An `mcp` repository cannot keep a type the backend
                    // refuses for it; fall back to Local.
                    const repoType =
                      isMcpFormat(v) && !mcpTypes.includes(createForm.repo_type)
                        ? "local"
                        : createForm.repo_type;
                    setCreateForm((f) => ({
                      ...f,
                      format: v as RepositoryFormat,
                      repo_type: repoType,
                    }));
                    maybeSetDefaultUpstreamUrl(v, repoType, createForm.upstream_url ?? "");
                    seedMcpForType(v, repoType);
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {formatOptions.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                    {/* #591: custom layouts from installed WASM plugins,
                        labeled as plugin-provided; absent when none. */}
                    {pluginFormats.map((h) => (
                      <SelectItem key={h.format_key} value={h.format_key}>
                        {`Custom (plugin: ${h.display_name})`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Type</Label>
                <Select
                  value={createForm.repo_type}
                  onValueChange={(v) => {
                    setRepodataDepth("0");
                    setCreateForm((f) => ({
                      ...f,
                      repo_type: v as RepositoryType,
                    }));
                    maybeSetDefaultUpstreamUrl(createForm.format, v, createForm.upstream_url ?? "");
                    seedMcpForType(createForm.format, v);
                    if (v !== "remote") {
                      setUpstreamAuthType("none");
                      setUpstreamUsername("");
                      setUpstreamPassword("");
                    }
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {typeOptions.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {isMcp && MCP_TYPE_HINTS[createForm.repo_type] && (
              <p className="text-xs text-muted-foreground" data-testid="mcp-type-hint">
                {MCP_TYPE_HINTS[createForm.repo_type]}
              </p>
            )}
            {/* Staging repository: inline hint */}
            {createForm.repo_type === "staging" && (
              <p className="text-xs text-muted-foreground">
                Staging repos hold artifacts for review before promotion to a release repository.
                Configure promotion rules after creation.
              </p>
            )}
            {/* Remote repository: upstream URL */}
            {createForm.repo_type === "remote" && (
              <div className="space-y-2">
                <Label htmlFor="create-upstream">Upstream URL</Label>
                <Input
                  id="create-upstream"
                  placeholder={DEFAULT_UPSTREAM_URLS[createForm.format] ?? "https://upstream-registry.example.com"}
                  value={createForm.upstream_url || ""}
                  onChange={(e) =>
                    setCreateForm((f) => ({ ...f, upstream_url: e.target.value }))
                  }
                  required
                />
                <p className="text-xs text-muted-foreground">
                  The upstream registry URL to proxy requests to.
                </p>
              </div>
            )}

            {/* Remote repository: upstream authentication */}
            {createForm.repo_type === "remote" && (
              <div className="space-y-3">
                <Label htmlFor="create-upstream-auth-type">Upstream Authentication</Label>
                <Select value={upstreamAuthType} onValueChange={setUpstreamAuthType}>
                  <SelectTrigger className="w-full" id="create-upstream-auth-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">None</SelectItem>
                    <SelectItem value="basic">Basic (username + password)</SelectItem>
                    <SelectItem value="bearer">Bearer token</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Credentials are stored encrypted and used when fetching artifacts from the upstream registry.
                </p>

                {upstreamAuthType === "basic" && (
                  <>
                    <Label htmlFor="create-upstream-username">Username</Label>
                    <Input
                      id="create-upstream-username"
                      placeholder="Username"
                      required
                      value={upstreamUsername}
                      onChange={(e) => setUpstreamUsername(e.target.value)}
                      autoComplete="off"
                    />
                    <Label htmlFor="create-upstream-password">Password</Label>
                    <Input
                      id="create-upstream-password"
                      type="password"
                      placeholder="Password or access token"
                      required
                      value={upstreamPassword}
                      onChange={(e) => setUpstreamPassword(e.target.value)}
                      autoComplete="off"
                    />
                  </>
                )}

                {upstreamAuthType === "bearer" && (
                  <>
                    <Label htmlFor="create-upstream-token">Token</Label>
                    <Input
                      id="create-upstream-token"
                      type="password"
                      placeholder="Bearer token"
                      required
                      value={upstreamPassword}
                      onChange={(e) => setUpstreamPassword(e.target.value)}
                      autoComplete="off"
                    />
                  </>
                )}
              </div>
            )}

            {/* Remote repository: upstream mode (#1094) */}
            {createForm.repo_type === "remote" && (
              <div className="space-y-2">
                <Label htmlFor="create-upstream-mode">Upstream Mode</Label>
                <Select
                  value={createUpstreamMode}
                  onValueChange={(v) => setCreateUpstreamMode(v as UpstreamMode)}
                >
                  <SelectTrigger className="w-full" id="create-upstream-mode">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="online">Online (proxy the upstream)</SelectItem>
                    <SelectItem value="cache_only">Cache-only (never contact the upstream)</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  {createUpstreamMode === "cache_only"
                    ? "Serves only what is already in its cache, and a cache miss returns 404. Put it online later in its settings to fetch from the upstream."
                    : "Fetches cache misses from the upstream and caches them."}
                </p>
              </div>
            )}

            {/* Virtual repository: member selection */}
            {createForm.repo_type === "virtual" && (
              <div className="space-y-2">
                <Label>Member Repositories</Label>
                {eligibleMembers.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No {createForm.format} local or remote repositories available. Create some first.
                  </p>
                ) : (
                  <div className="border rounded-md p-2 max-h-40 overflow-y-auto space-y-1">
                    {eligibleMembers.map((repo) => (
                      <label
                        key={repo.key}
                        className="flex items-center gap-2 p-1 hover:bg-muted rounded cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={selectedMembers.includes(repo.key)}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedMembers((m) => [...m, repo.key]);
                            } else {
                              setSelectedMembers((m) => m.filter((k) => k !== repo.key));
                            }
                          }}
                          className="rounded"
                        />
                        <span className="text-sm">{repo.name}</span>
                        <span className="text-xs text-muted-foreground">({repo.repo_type})</span>
                      </label>
                    ))}
                  </div>
                )}
                <p className="text-xs text-muted-foreground">
                  Select repositories to aggregate. Order determines priority.
                </p>
              </div>
            )}

            {hasRepodataDepth && (
              <div className="space-y-3 border-t pt-4">
                <RpmRepodataDepthField
                  idPrefix="create"
                  value={repodataDepth}
                  onChange={setRepodataDepth}
                  repoKey={createForm.key}
                  depth={parsedDepth}
                  capability={repodataSupport.data}
                  disabled={!repodataSupport.data || !!repodataSupport.error || createPending}
                  error={depthError}
                  notice={repodataSupport.isLoading
                    ? "Checking backend Repodata Depth support..."
                    : repodataSupport.error
                      ? toUserMessage(repodataSupport.error, "Cannot verify Repodata Depth support.")
                      : undefined}
                />
              </div>
            )}

            {/* RPM curation trusted GPG key (#2568) */}
            {hasRpmTrustedKeyConfig(createForm.format) && (
              <div className="space-y-3 border-t pt-4">
                <RpmTrustedKeyField
                  idPrefix="create"
                  value={rpmConfig}
                  onChange={setRpmConfig}
                />
              </div>
            )}

            {/* Advanced Debian/APT config (#2407/#2460/#2489/#2459) */}
            {hasDebianConfig(createForm.format) && (
              <div className="space-y-3 border-t pt-4">
                <Label>Debian / APT Configuration</Label>
                <DebianConfigFields
                  idPrefix="create"
                  value={debianConfig}
                  onChange={setDebianConfig}
                />
              </div>
            )}

            {/* npm scope policy (#2424) */}
            {hasNpmScopePolicy(createForm.format, createForm.repo_type) && (
              <div className="space-y-3 border-t pt-4">
                <Label>npm Scope Policy</Label>
                <NpmScopePolicyFields
                  idPrefix="create"
                  value={npmScopePolicy}
                  onChange={setNpmScopePolicy}
                />
              </div>
            )}

            {/* MCP registry options (artifact-keeper#5253) */}
            {hasMcpConfig(createForm.format) && (
              <div className="space-y-3 border-t pt-4">
                <Label>MCP Options</Label>
                <McpConfigFields
                  idPrefix="create"
                  repoType={createForm.repo_type}
                  value={mcpConfig}
                  onChange={setMcpConfig}
                  repositories={allRepos?.items ?? []}
                  visibleKeys={mcpCreateKeys(createForm.repo_type)}
                  canLock={isInstanceAdmin}
                  offerOfficialPreset
                />
              </div>
            )}

            <VisibilitySelect
              idPrefix="create"
              // `visibility` is optional on the request type (a client may
              // omit it and let the server default), but the control is always
              // driven; the form seeds it to "private" on mount and on reset.
              value={createForm.visibility ?? "private"}
              onChange={(v) => setCreateForm((f) => ({ ...f, visibility: v }))}
              guestAccessEnabled={guestAccessEnabled}
            />
            {projects.length > 0 && (
              <div className="space-y-2">
                <Label htmlFor="create-project">Project</Label>
                <Select
                  value={createForm.project_id ?? "__none__"}
                  onValueChange={(v) =>
                    setCreateForm((f) => {
                      const prefixes = projects.map((p) => `${p.key}-`);
                      const next = projects.find((p) => p.id === v);
                      // Suggest the project's key prefix, but never overwrite a key the user typed.
                      const suggest = f.key === "" || prefixes.includes(f.key);
                      return {
                        ...f,
                        project_id: next?.id,
                        key: suggest ? (next ? `${next.key}-` : "") : f.key,
                      };
                    })
                  }
                >
                  <SelectTrigger id="create-project">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {!requireProject && <SelectItem value="__none__">No project</SelectItem>}
                    {projects.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {`${p.name} (${p.key})`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {requireProject && (
                  <p className="text-xs text-muted-foreground">
                    You can create repositories in the projects you administer.
                  </p>
                )}
                {createForm.project_id && (
                  <p className="text-xs text-muted-foreground">
                    Name it{" "}
                    <code>{projects.find((p) => p.id === createForm.project_id)?.key}-...</code>{" "}
                    by convention. Project members get access to this repository.
                  </p>
                )}
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="create-quota">Storage Quota</Label>
              <div className="flex gap-2">
                <Input
                  id="create-quota"
                  type="number"
                  min="0"
                  step="any"
                  placeholder="No limit"
                  value={createQuotaValue}
                  onChange={(e) => setCreateQuotaValue(e.target.value)}
                  className="flex-1"
                />
                <Select
                  value={createQuotaUnit}
                  onValueChange={(v) => setCreateQuotaUnit(v as QuotaUnit)}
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
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                type="button"
                onClick={() => handleCreateClose(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={createPending || keyTaken || !!depthError || (requireProject && !createForm.project_id)}
              >
                {createPending ? "Creating..." : "Create"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* -- Edit Repository Dialog -- */}
      <Dialog open={editOpen} onOpenChange={(open) => {
        if (!open) {
          setEditFormOverrides({});
          setEditQuotaOverrides({});
          setEditAuthMode("view");
          setEditAuthType("none");
          setEditAuthUsername("");
          setEditAuthPassword("");
          setRemoveAuthConfirm(false);
        }
        onEditOpenChange(open);
      }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Edit Repository: {editRepo?.key}</DialogTitle>
            <DialogDescription>
              Update the repository name, description, or visibility.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (editRepo) {
                const { key: formKey, visibility, project_id: projectId, ...rest } = editForm;
                onEditSubmit(editRepo.key, {
                  ...rest,
                  ...(editKeyChanged ? { key: formKey } : {}),
                  // Only when changed: resending an unchanged `public` while
                  // guest access is disabled makes the backend coerce the
                  // repository to `private` on an unrelated edit.
                  ...(visibility !== resolveVisibility(editRepo) ? { visibility } : {}),
                  quota_bytes: quotaToBytes(editQuotaValue, editQuotaUnit) ?? undefined,
                  // Only when changed: null takes the repository out of its
                  // project, and omitting leaves the assignment alone.
                  ...(projectId !== (editRepo.project_id ?? null) ? { project_id: projectId } : {}),
                });
              }
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="edit-key">Key (URL slug)</Label>
              <Input
                id="edit-key"
                value={editForm.key}
                onChange={(e) =>
                  setEditFormOverrides((f) => ({ ...f, key: e.target.value.toLowerCase() }))
                }
                required
                aria-required="true"
                aria-describedby={editKeyChanged ? "edit-key-warning" : undefined}
              />
              {editKeyChanged && (
                <p
                  id="edit-key-warning"
                  role="status"
                  className="text-sm text-yellow-600 dark:text-yellow-500"
                >
                  Changing the key will update all URLs for this repository.
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-name">Name</Label>
              <Input
                id="edit-name"
                value={editForm.name}
                onChange={(e) =>
                  setEditFormOverrides((f) => ({ ...f, name: e.target.value }))
                }
                required
                aria-required="true"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-desc">Description</Label>
              <Textarea
                id="edit-desc"
                value={editForm.description}
                onChange={(e) =>
                  setEditFormOverrides((f) => ({ ...f, description: e.target.value }))
                }
                rows={2}
              />
            </div>
            <VisibilitySelect
              idPrefix="edit"
              value={editForm.visibility}
              onChange={(v) =>
                setEditFormOverrides((f) => ({ ...f, visibility: v }))
              }
              guestAccessEnabled={guestAccessEnabled}
            />
            {projects.length > 0 && (
              <div className="space-y-2">
                <Label htmlFor="edit-project">Project</Label>
                <Select
                  value={editForm.project_id ?? "__none__"}
                  onValueChange={(v) =>
                    setEditFormOverrides((f) => ({ ...f, project_id: v === "__none__" ? null : v }))
                  }
                >
                  <SelectTrigger id="edit-project">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">No project</SelectItem>
                    {projects.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {`${p.name} (${p.key})`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Moving a repository changes who can access it: project members gain or lose
                  access. The key and package-client URLs stay the same.
                </p>
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="edit-quota">Storage Quota</Label>
              <div className="flex gap-2">
                <Input
                  id="edit-quota"
                  type="number"
                  min="0"
                  step="any"
                  placeholder="No limit"
                  value={editQuotaValue}
                  onChange={(e) => setEditQuotaOverrides((o) => ({ ...o, value: e.target.value }))}
                  className="flex-1"
                />
                <Select
                  value={editQuotaUnit}
                  onValueChange={(v) => setEditQuotaOverrides((o) => ({ ...o, unit: v as QuotaUnit }))}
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
            </div>

            {/* Upstream authentication for remote repos (saved separately from main form) */}
            {editRepo?.repo_type === "remote" && (
              <div className="space-y-3 border-t pt-4">
                <Label>Upstream Authentication</Label>
                <p className="text-xs text-muted-foreground">
                  Credentials are stored encrypted and saved separately from other repository settings.
                </p>

                {/*
                  #410: Announce the outcome of the upstream-auth save to
                  assistive technology. The save resolves via a parent mutation
                  whose only feedback was a visual toast; this polite live
                  region (role="status") gives screen-reader users the result
                  inside the dialog where their focus already is. The error
                  case uses role="alert" semantics via aria-live="assertive".
                */}
                <div
                  data-testid="upstream-auth-status"
                  role={upstreamAuthStatus.state === "error" ? "alert" : "status"}
                  aria-live={upstreamAuthStatus.state === "error" ? "assertive" : "polite"}
                  className={
                    upstreamAuthStatus.state === "error"
                      ? "text-sm text-destructive"
                      : "text-sm text-emerald-600 dark:text-emerald-500"
                  }
                >
                  {upstreamAuthStatus.state !== "idle" && upstreamAuthStatus.message
                    ? upstreamAuthStatus.message
                    : ""}
                </div>

                {editAuthMode === "view" ? (
                  <div className="space-y-2">
                    {editRepo.upstream_auth_configured ? (
                      <div className="flex items-center justify-between">
                        <p className="text-sm text-muted-foreground">
                          Authentication configured ({upstreamAuthTypeLabel(editRepo.upstream_auth_type)})
                        </p>
                        <div className="flex gap-2">
                          <Button
                            id="edit-upstream-auth-toggle"
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setEditAuthMode("edit");
                              setEditAuthType(editRepo.upstream_auth_type ?? "basic");
                              setEditAuthAws(EMPTY_AWS_UPSTREAM_AUTH);
                            }}
                          >
                            Change
                          </Button>
                          <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            disabled={upstreamAuthPending || removeAuthConfirm}
                            onClick={() => setRemoveAuthConfirm(true)}
                          >
                            Remove
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between">
                        <p className="text-sm text-muted-foreground">
                          No authentication configured
                        </p>
                        <Button
                          id="edit-upstream-auth-toggle"
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setEditAuthMode("edit")}
                        >
                          Configure
                        </Button>
                      </div>
                    )}
                    {removeAuthConfirm && (
                      <div className="flex items-center gap-2 rounded border border-destructive/50 bg-destructive/5 p-2">
                        <p className="text-xs text-destructive flex-1">
                          Removing credentials will cause upstream requests to fail if the registry requires authentication.
                        </p>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setRemoveAuthConfirm(false)}
                        >
                          Keep
                        </Button>
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          disabled={upstreamAuthPending}
                          onClick={() => {
                            if (onUpstreamAuthUpdate) {
                              onUpstreamAuthUpdate(editRepo.key, { auth_type: "none" });
                            }
                            setRemoveAuthConfirm(false);
                          }}
                        >
                          Confirm Remove
                        </Button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    <Label htmlFor="edit-upstream-auth-type">Authentication type</Label>
                    <Select value={editAuthType} onValueChange={setEditAuthType}>
                      <SelectTrigger
                        className="w-full"
                        id="edit-upstream-auth-type"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {UPSTREAM_AUTH_TYPE_OPTIONS.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    {editAuthType === "basic" && (
                      <>
                        <Label htmlFor="edit-upstream-username">Username</Label>
                        <Input
                          id="edit-upstream-username"
                          placeholder="Username"
                          required
                          value={editAuthUsername}
                          onChange={(e) => setEditAuthUsername(e.target.value)}
                          autoComplete="off"
                        />
                        <Label htmlFor="edit-upstream-password">Password</Label>
                        <Input
                          id="edit-upstream-password"
                          type="password"
                          placeholder="Password or access token"
                          required
                          value={editAuthPassword}
                          onChange={(e) => setEditAuthPassword(e.target.value)}
                          autoComplete="off"
                        />
                      </>
                    )}

                    {editAuthType === "bearer" && (
                      <>
                        <Label htmlFor="edit-upstream-token">Token</Label>
                        <Input
                          id="edit-upstream-token"
                          type="password"
                          placeholder="Bearer token"
                          required
                          value={editAuthPassword}
                          onChange={(e) => setEditAuthPassword(e.target.value)}
                          autoComplete="off"
                        />
                      </>
                    )}

                    <AwsUpstreamAuthFields
                      authType={editAuthType}
                      value={editAuthAws}
                      onChange={setEditAuthAws}
                      idPrefix="edit-upstream"
                    />

                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setEditAuthMode("view");
                          setEditAuthType("none");
                          setEditAuthUsername("");
                          setEditAuthPassword("");
                          setEditAuthAws(EMPTY_AWS_UPSTREAM_AUTH);
                        }}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={
                          upstreamAuthPending ||
                          !isUpstreamAuthComplete(editAuthType, editAuthFormValue)
                        }
                        onClick={() => {
                          if (onUpstreamAuthUpdate && editRepo) {
                            onUpstreamAuthUpdate(
                              editRepo.key,
                              buildUpstreamAuthPayload(editAuthType, editAuthFormValue),
                            );
                          }
                        }}
                      >
                        {upstreamAuthPending ? "Saving..." : "Save Authentication"}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <DialogFooter>
              <Button
                variant="outline"
                type="button"
                onClick={() => onEditOpenChange(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={editPending}>
                {editPending ? "Saving..." : "Save Changes"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* -- Delete Confirm Dialog -- */}
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={onDeleteOpenChange}
        title="Delete Repository"
        description={`Deleting "${deleteRepo?.key}" will permanently remove all artifacts and metadata. This action cannot be undone.`}
        typeToConfirm={deleteRepo?.key}
        confirmText="Delete Repository"
        danger
        loading={deletePending}
        onConfirm={() => {
          if (deleteRepo) onDeleteConfirm(deleteRepo.key);
        }}
      />
    </>
  );
}
