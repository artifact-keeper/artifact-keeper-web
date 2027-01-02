import type { InstanceQuota } from '@/lib/quota';
import type { McpRepositorySettings } from './mcp';
import type { UpstreamMode } from '@/lib/upstream-mode';
export * from './groups';
export * from './migration';
export * from './permissions';
export * from './packages';
export * from './builds';
export * from './search';
export * from './tree';
export * from './security';
export * from './analytics';
export * from './lifecycle';
export * from './telemetry';
export * from './monitoring';
export * from './sbom';
export * from './promotion';
export * from './quality-gates';
export * from './storage';

export type {
  PeerInstance,
  PeerIdentity,
  PeerConnection,
  ReplicationMode,
  RegisterPeerRequest,
  AssignRepoRequest as PeerAssignRepoRequest,
} from '@/lib/api/replication';

export interface User {
  id: string;
  username: string;
  email: string;
  display_name?: string;
  is_admin: boolean;
  is_active?: boolean;
  must_change_password?: boolean;
  password_expires_at?: string | null;
  totp_enabled?: boolean;
  auth_provider?: string;
  /**
   * Global capabilities this user holds, e.g. `security_review`. Optional
   * because a backend older than the exception queue does not send it; treat
   * an absent list as "no capabilities" rather than as unknown, since admins
   * are authorised through `is_admin` regardless.
   */
  capabilities?: string[];
}

export interface LoginResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  token_type: string;
  must_change_password: boolean;
  totp_required?: boolean;
  totp_token?: string;
}

export interface CreateUserResponse {
  user: User;
  generated_password?: string;
}

export interface Repository extends McpRepositorySettings {
  id: string;
  key: string;
  name: string;
  description?: string;
  format: RepositoryFormat;
  /**
   * Custom layout key of the WASM plugin format handler backing this
   * repository (backend migration 065, `repositories.format_key`). Set only
   * for plugin-backed repos, which report `format: "generic"`; `null` /
   * absent for built-in formats.
   */
  format_key?: string | null;
  repo_type: RepositoryType;
  /**
   * Baseline read audience. `public` is readable by anyone including anonymous
   * callers, `internal` by any signed-in principal with no grant, `private`
   * only by grant holders.
   *
   * Optional so the UI stays safe against a backend that predates the field:
   * treat a missing value as derived from `is_public`.
   */
  visibility?: RepositoryVisibility;
  /**
   * @deprecated Equal to `visibility === "public"`. Cannot distinguish
   * `internal` from `private` — read `visibility` instead.
   */
  is_public: boolean;
  /**
   * First-class artifact versioning opt-in (#571, backend
   * artifact-keeper#2367). When true on a Generic/Mlmodel repository,
   * different-bytes re-uploads of the same path append immutable revisions
   * instead of overwriting. Optional with a `false` default so the UI is
   * safe against a backend that predates the flag.
   */
  versioning_enabled?: boolean;
  storage_used_bytes: number;
  /**
   * Virtual repositories only (backend artifact-keeper#4423, 1.11.0): the
   * combined size of the members the caller can see. A virtual repository's
   * own `storage_used_bytes` is 0 from 1.11.0 (it stores nothing); totals
   * across repositories keep summing `storage_used_bytes`. `null`/absent for
   * other types and older backends.
   */
  member_storage_used_bytes?: number | null;
  quota_bytes?: number;
  // For remote repositories
  upstream_url?: string;
  /**
   * Whether the stored `upstream_url` carries embedded userinfo credentials
   * that the backend stripped out of `upstream_url` above (artifact-keeper#4452).
   * The credentials themselves are never returned, so an editor must treat the
   * URL it was given as incomplete when this is true.
   */
  upstream_url_has_credentials?: boolean;
  upstream_auth_type?: string | null;
  upstream_auth_configured?: boolean;
  // For virtual repositories
  member_repos?: VirtualRepoMember[];
  // --- 1.6.0 format-specific config (#602) ---
  /**
   * Whether an RPM curation trusted GPG public key is configured (#2568). The
   * key material itself is never returned by the backend; this boolean is the
   * only exposure. Only meaningful for RPM-format repositories.
   */
  has_trusted_gpg_key?: boolean;
  /** Hosted RPM metadata-root depth; omitted before artifact-keeper/artifact-keeper#4216. */
  repodata_depth?: number;
  /** Backend structural/empty-repository eligibility, not an authorization grant. */
  repodata_depth_editable?: boolean;
  /** Debian/APT `Release` metadata + proxy filters (#2407/#2460/#2489/#2459). */
  apt_origin?: string;
  apt_label?: string;
  apt_release_version?: string;
  apt_description?: string;
  debian?: DebianRepoConfig;
  /** npm scope policy (#2424). Only meaningful for npm remote/virtual repos. */
  npm_allowed_scopes?: string[];
  npm_allowed_name_patterns?: string[];
  npm_allow_unscoped?: boolean;
  /**
   * Package age policy (quarantine-on-release, #265).
   * When enabled, artifacts pulled through a remote repository are held in
   * quarantine for `quarantine_duration_minutes` after their upstream release.
   */
  quarantine_enabled?: boolean;
  quarantine_duration_minutes?: number;
  /**
   * Storage backend holding this repository's content (#918, backend
   * artifact-keeper#4018). Chosen at creation and immutable afterwards.
   * Absent when the backend predates #4018; an unrecognised value is kept
   * raw so it still renders.
   */
  storage_backend?: RepositoryStorageBackend;
  created_at: string;
  updated_at: string;
}

/**
 * Storage backends the backend accepts (`SUPPORTED_STORAGE_BACKENDS` in
 * backend `config.rs`).
 */
export type KnownStorageBackend = 'filesystem' | 's3' | 'azure' | 'gcs';

/**
 * A repository's storage backend, narrowed. `known: false` carries a value
 * the UI does not recognise so it can be shown verbatim instead of dropped.
 */
export type RepositoryStorageBackend =
  | { known: true; value: KnownStorageBackend }
  | { known: false; value: string };

/**
 * Debian/APT proxy filter allowlists (#2407). Empty or `["*"]` selects
 * everything (today's full-proxy behaviour); otherwise only exact matches are
 * proxied. Mirrors the SDK `DebianRepositoryConfig` fields the UI edits.
 */
export interface DebianRepoConfig {
  distribution_paths?: string[];
  components?: string[];
  architectures?: string[];
}

export type RepositoryFormat =
  | 'maven'
  | 'gradle'
  | 'pypi'
  | 'npm'
  | 'docker'
  | 'helm'
  | 'rpm'
  | 'debian'
  | 'go'
  | 'nuget'
  | 'rubygems'
  | 'conan'
  | 'cargo'
  | 'generic'
  | 'github'
  | 'mise'
  | 'aqua'
  | 'podman'
  | 'buildx'
  | 'oras'
  | 'wasm_oci'
  | 'helm_oci'
  | 'poetry'
  | 'jupyter'
  | 'conda'
  | 'yarn'
  | 'bower'
  | 'pnpm'
  | 'chocolatey'
  | 'powershell'
  | 'terraform'
  | 'opentofu'
  | 'alpine'
  | 'conda_native'
  | 'composer'
  | 'hex'
  | 'cocoapods'
  | 'swift'
  | 'pub'
  | 'sbt'
  | 'chef'
  | 'puppet'
  | 'ansible'
  | 'gitlfs'
  | 'vscode'
  | 'jetbrains'
  | 'agentplugins'
  | 'mcp'
  | 'huggingface'
  | 'mlmodel'
  | 'cran'
  | 'vagrant'
  | 'opkg'
  | 'pacman'
  | 'p2'
  | 'bazel'
  | 'protobuf'
  | 'incus'
  | 'lxc';

export type RepositoryType = 'local' | 'remote' | 'virtual' | 'staging';

/**
 * Baseline read audience of a repository.
 *
 * Orthogonal to grants: this is who may read BEFORE any grant is consulted,
 * and it never confers write, delete, or admin.
 */
export type RepositoryVisibility = "public" | "internal" | "private";

export interface CreateRepositoryRequest extends McpRepositorySettings {
  key: string;
  name: string;
  description?: string;
  format: RepositoryFormat;
  /**
   * WASM plugin layout to back this repository with (backend migration 065).
   * When set, `format` must be `"generic"`; the backend binds the repo to the
   * plugin format handler with this key. Omit for built-in formats.
   */
  format_key?: string;
  repo_type: RepositoryType;
  /** Baseline read audience. Preferred over the legacy `is_public` flag. */
  visibility?: RepositoryVisibility;
  /** @deprecated Send `visibility` instead. Means `visibility === "public"`. */
  is_public?: boolean;
  /** Opt a Generic/Mlmodel repository into first-class versioning (#571). */
  versioning_enabled?: boolean;
  /** `null` removes the stored quota (update only). Omit to leave it unchanged. */
  quota_bytes?: number | null;
  // For remote repositories
  upstream_url?: string;
  upstream_auth_type?: string;
  upstream_username?: string;
  upstream_password?: string;
  /**
   * Remote only: the upstream mode the repository is born with (#1094,
   * artifact-keeper#5406). `cache_only` never contacts the upstream. Omit for
   * the default, `online`.
   */
  upstream_mode?: UpstreamMode;
  // For virtual repositories - array of member repo keys with priorities
  member_repos?: VirtualRepoMemberInput[];
  // --- 1.6.0 format-specific config (#602) ---
  /**
   * RPM curation trusted GPG *public* key (#2568). Write-only: ASCII-armored
   * public key block to set, `null` to clear (update only). Only valid for
   * RPM-format repositories.
   */
  trusted_gpg_key?: string | null;
  /** Hosted RPM metadata-root depth. Omit on update to leave unchanged. */
  repodata_depth?: number;
  /** Debian/APT `Release` metadata (#2460). */
  apt_origin?: string | null;
  apt_label?: string | null;
  apt_release_version?: string | null;
  apt_description?: string | null;
  /** Debian/APT proxy distro filters (#2407). */
  debian?: DebianRepoConfig | null;
  /** npm scope policy (#2424). */
  npm_allowed_scopes?: string[] | null;
  npm_allowed_name_patterns?: string[] | null;
  npm_allow_unscoped?: boolean | null;
}

export interface VirtualRepoMemberInput {
  repo_key: string;
  priority: number;
}

export interface VirtualRepoMember {
  id: string;
  virtual_repo_id: string;
  member_repo_id: string;
  member_repo_key: string;
  /** Display name of the member repository; absent on older adapters. */
  member_repo_name?: string;
  /** `local`, `remote`, `staging` or `virtual`, as the backend reports it. */
  member_repo_type?: string;
  priority: number;
  created_at: string;
}

export interface VirtualMembersResponse {
  members: VirtualRepoMember[];
  /**
   * Why the list is empty for this caller (`X-AK-Virtual-Members-Notice`). Also
   * sent for a repository without members, so it must be shown as it is.
   */
  notice?: string;
}

export interface Artifact {
  id: string;
  repository_key: string;
  path: string;
  name: string;
  version?: string;
  size_bytes: number;
  checksum_sha256: string;
  content_type: string;
  download_count: number;
  /**
   * Quarantine state, serialized on every artifact payload from a current
   * backend (artifact-keeper#2966): the repository artifacts listing, the
   * by-id and the by-path responses all carry `quarantine_status`
   * ("quarantined", "rejected", a scan-lifecycle state, or
   * "not_quarantined"), with `quarantine_until` present only for timed
   * holds. Optional here only so an older backend that serializes neither
   * degrades to "unknown" instead of crashing. The listing never carries
   * `is_blocked` or the reason — the reason is disclosed only by
   * `GET /api/v1/quarantine/{id}`. Read these through `@/lib/quarantine`
   * rather than testing them directly (#650, #697).
   */
  quarantine_status?: string | null;
  quarantine_until?: string | null;
  created_at: string;
  metadata?: Record<string, unknown>;
  /**
   * When the proxy cache entry for this artifact was last written. Only
   * populated for Remote (proxy) repositories whose backend has been
   * upgraded with artifact-keeper#1541 (the new optional fields on
   * `ArtifactResponse`). Renders the "Cached" row in the artifact details
   * dialog when present.
   */
  cache_cached_at?: string | null;
  /**
   * When the proxy cache entry for this artifact will expire and be
   * re-validated against upstream. Same gating as `cache_cached_at`.
   * Renders the "Cache expires" row in the artifact details dialog when
   * present.
   */
  cache_expires_at?: string | null;
  /**
   * Whether this artifact supports SBOM generation and security scanning.
   * `false` for proxy-cached remote artifacts (synthetic ids, no `artifacts`
   * row → the backend returns 404 for SBOM/scan), `true` for hosted
   * artifacts (artifact-keeper#2292, backend PR #2291). Optional: the
   * generated SDK type and older/pre-upgrade responses may omit it, in which
   * case callers must treat the artifact as analyzable — see
   * `isArtifactAnalyzable` in `@/lib/artifact-analyzable`.
   */
  analyzable?: boolean;
  /**
   * Where the artifact's bytes came from: the immutable origin record the
   * backend stamps at ingest (artifact-keeper#4135). Only the per-artifact
   * detail endpoints populate it; listings serialize `null`, and an older
   * backend omits it. Since artifact-keeper#4190 a promoted or approved copy
   * keeps the source artifact's origin, so `origin.repository_key` can name a
   * repository other than `repository_key`.
   */
  origin?: ArtifactOrigin | null;
  /** Uploader's username, on the by-id detail response (#3271). */
  uploaded_by_username?: string | null;
}

/**
 * How an artifact entered the registry (artifact-keeper#4135). `unknown`
 * stands in for a kind this web build does not model yet; the raw value is
 * kept on `ArtifactOrigin.raw_kind` so it can still be shown.
 */
export type ArtifactOriginKind = 'hosted' | 'proxy' | 'virtual' | 'migration' | 'unknown';

export interface ArtifactOrigin {
  kind: ArtifactOriginKind;
  /** The kind string exactly as the backend sent it. */
  raw_kind: string;
  /** Repository the artifact was uploaded to, fetched through, or imported into. */
  repository_key: string;
  /**
   * Normalized URL of the upstream system that supplied the bytes (a proxy's
   * upstream, a migration's source system). Absent for hosted uploads.
   */
  upstream_url?: string;
}

export interface PaginatedResponse<T> {
  items: T[];
  pagination: {
    page: number;
    per_page: number;
    total: number;
    total_pages: number;
  };
}

/**
 * A Maven/Gradle component grouped by GAV (groupId, artifactId, version).
 * Returned by `GET /api/v1/repositories/:key/artifacts?group_by=maven_component`
 * (backend PR artifact-keeper#701, issue #254).
 */
export interface MavenComponent {
  /** Representative artifact ID (the first file in the group). */
  id: string;
  /** Maven groupId with dots (e.g. `org.junit.jupiter`). */
  group_id: string;
  /** Maven artifactId (e.g. `junit-jupiter-api`). */
  artifact_id: string;
  /** Maven version string (e.g. `5.11.0`). */
  version: string;
  /** Repository key this component belongs to. */
  repository_key: string;
  /** Repository format — always `maven` or `gradle`. */
  format: string;
  /** Total size in bytes across all files in this component. */
  size_bytes: number;
  /** Total download count across all files in this component. */
  download_count: number;
  /** Earliest creation timestamp among the component files. */
  created_at: string;
  /** Individual filenames belonging to this component (jar, pom, checksums, …). */
  artifact_files: string[];
}

/**
 * A Docker/OCI tag rollup grouped server-side by (image, tag).
 * Returned by `GET /api/v1/repositories/:key/artifacts?group_by=docker_tag`
 * (backend PR artifact-keeper#1336, issue artifact-keeper#1193).
 */
export interface DockerTag {
  /** Artifact ID of the tag's manifest row (usable for scan triggers). */
  id: string;
  /** Repository key this tag belongs to. */
  repository_key: string;
  /** Image path under the registry, e.g. `library/node`. */
  image: string;
  /** Tag portion, e.g. `14`, `latest`. */
  tag: string;
  /** Full manifest digest (`sha256:…`). */
  manifest_digest: string;
  /**
   * Total size in bytes for the tag. For multi-arch indexes the backend
   * folds in each child manifest's size, so this reflects what a pull
   * actually downloads — not just the manifest document size.
   */
  total_size_bytes: number;
  /** Layer count — currently always 0 (backend does not persist it yet). */
  layer_count: number;
  /**
   * True when the manifest is an image index / manifest list. A single-arch
   * BuildKit image with attestations is an index too, see `platform_count`.
   */
  is_index: boolean;
  /**
   * Distinct image platforms the tag serves, attestation manifests left out
   * (backend 1.14.0). `null` when the backend does not know (an index it
   * recorded before then), absent on older backends.
   */
  platform_count?: number | null;
  /** Timestamp of the most recent push of this tag. */
  last_pushed_at: string;
  /**
   * Scan rollup across all scanners for the tag's manifest artifact:
   * `completed` | `partial` | `failed` | `running` | `pending`, or
   * absent when never scanned.
   */
  scan_status?: string | null;
}

/**
 * Extended pagination response for grouped artifact listings.  Identical to
 * `PaginatedResponse<Artifact>` plus the optional grouping array the backend
 * populates for the requested `group_by` mode.
 */
export interface GroupedArtifactListResponse extends PaginatedResponse<Artifact> {
  /** Present only when `group_by=maven_component` was requested. */
  components?: MavenComponent[];
  /** Present only when `group_by=docker_tag` was requested. */
  docker_tags?: DockerTag[];
}

export interface HealthResponse {
  status: string;
  version: string;
  commit?: string;
  dirty?: boolean;
  checks: {
    database: { status: string; message?: string };
    storage: { status: string; message?: string };
    security_scanner?: { status: string; message?: string };
    /**
     * Search backend health. As of backend 1.2.0 the search index migrated
     * from Meilisearch to OpenSearch and the health payload exposes this under
     * `opensearch`. Older backends used `meilisearch`. Both are kept here so the
     * UI renders the "Search Engine" card regardless of which backend answers.
     */
    opensearch?: { status: string; message?: string };
    meilisearch?: { status: string; message?: string };
  };
}

export interface AdminStats {
  total_repositories: number;
  total_artifacts: number;
  total_storage_bytes: number;
  total_users: number;
  // Proxy artifact counts are disjoint from total_artifacts (no `artifacts` row).
  // Proxy bytes are already included in total_storage_bytes. 0 on older backends.
  proxy_artifact_count: number;
  proxy_storage_bytes: number;
  // Instance-wide storage and transfer quotas; null when the backend does not
  // report them (older backend). Optional so hand-built fixtures stay valid.
  quota?: InstanceQuota | null;
}

export interface ApiError {
  code: string;
  message: string;
}
