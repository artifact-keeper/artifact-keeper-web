export interface SsoProvider {
  id: string;
  name: string;
  provider_type: "oidc" | "ldap" | "saml";
  login_url: string;
}

export interface OidcConfig {
  id: string;
  name: string;
  issuer_url: string;
  client_id: string;
  has_secret: boolean;
  scopes: string[];
  attribute_mapping: Record<string, string>;
  auto_create_users: boolean;
  /**
   * When true, values from the OIDC `groups` claim are reflected into
   * Artifact Keeper group memberships on login (auto-creating matching
   * groups for this provider); operator-managed groups are left unchanged.
   * When false, legacy role mapping is used. Backend field
   * `oidc_configs.map_groups_to_groups` (artifact-keeper#1879). Defensive
   * default `false` on backends that predate the field.
   */
  map_groups_to_groups: boolean;
  is_enabled: boolean;
  // Backend migration 144 (artifact-keeper PR #TBD). When true, the OIDC
  // provider accepts ID tokens signed with RSA keys shorter than 2048
  // bits via a restricted RS256/384/512 PKCS#1 v1.5 fallback. Below the
  // OWASP ASVS 4.0 baseline; default false on existing rows.
  allow_legacy_rsa_keys: boolean;
  created_at: string;
  updated_at: string;
}

export interface LdapConfig {
  id: string;
  name: string;
  server_url: string;
  bind_dn: string | null;
  has_secret: boolean;
  user_base_dn: string;
  user_filter: string;
  username_attribute: string;
  email_attribute: string;
  display_name_attribute: string;
  groups_attribute: string;
  group_base_dn: string | null;
  group_filter: string | null;
  admin_group_dn: string | null;
  use_starttls: boolean;
  is_enabled: boolean;
  priority: number;
  created_at: string;
  updated_at: string;
}

export interface SamlConfig {
  id: string;
  name: string;
  /**
   * Optional URL-safe alias the public SAML login and ACS routes accept in
   * place of `id` (backend migration 218, artifact-keeper#2583), so the ACS
   * URL registered at the IdP survives a deployment rebuilt from scratch.
   * `null` for every provider that predates the column and for any whose
   * operator has not opted in; those stay addressable by `id` only.
   */
  slug: string | null;
  entity_id: string;
  sso_url: string;
  slo_url: string | null;
  has_certificate: boolean;
  sp_entity_id: string;
  name_id_format: string;
  attribute_mapping: Record<string, string>;
  sign_requests: boolean;
  require_signed_assertions: boolean;
  admin_group: string | null;
  /**
   * Opt-in (backend migration 139): emit an absolute AssertionConsumer
   * ServiceURL in the SAML AuthnRequest for stricter IdPs that reject the
   * historical relative path. Off by default (pre-138 wire format).
   * Defensive default `false` on backends that predate the field.
   */
  use_absolute_acs_url: boolean;
  /**
   * When true, values from the SAML assertion's groups attribute are
   * reflected into Artifact Keeper group memberships on login
   * (auto-creating matching groups for this provider); operator-managed
   * groups are left unchanged. When false, legacy role mapping is used.
   * Backend field `saml_configs.map_groups_to_groups`
   * (artifact-keeper#2333, implemented in #2448). Defensive default
   * `false` on backends that predate the field.
   */
  map_groups_to_groups: boolean;
  is_enabled: boolean;
  created_at: string;
  updated_at: string;
}

export interface LdapTestResult {
  success: boolean;
  message: string;
  response_time_ms: number | null;
}

/**
 * An OIDC `attribute_mapping` as sent on create/update: claim names are
 * strings, `rp_initiated_logout` is a boolean, and `null` removes a key on
 * update (merge-patch, artifact-keeper#1191; #1272).
 */
export type OidcAttributeMappingPatch = Record<string, string | boolean | null>;

export interface CreateOidcConfigRequest {
  name: string;
  issuer_url: string;
  client_id: string;
  client_secret: string;
  scopes?: string[];
  attribute_mapping?: OidcAttributeMappingPatch;
  auto_create_users?: boolean;
  map_groups_to_groups?: boolean;
  allow_legacy_rsa_keys?: boolean;
}

export interface UpdateOidcConfigRequest {
  name?: string;
  issuer_url?: string;
  client_id?: string;
  client_secret?: string;
  scopes?: string[];
  attribute_mapping?: OidcAttributeMappingPatch;
  auto_create_users?: boolean;
  map_groups_to_groups?: boolean;
  allow_legacy_rsa_keys?: boolean;
}

export interface CreateLdapConfigRequest {
  name: string;
  server_url: string;
  bind_dn?: string;
  bind_password?: string;
  user_base_dn: string;
  user_filter?: string;
  username_attribute?: string;
  email_attribute?: string;
  display_name_attribute?: string;
  groups_attribute?: string;
  group_base_dn?: string;
  group_filter?: string;
  admin_group_dn?: string;
  use_starttls?: boolean;
  priority?: number;
}

export interface UpdateLdapConfigRequest {
  name?: string;
  server_url?: string;
  bind_dn?: string;
  bind_password?: string;
  user_base_dn?: string;
  user_filter?: string;
  username_attribute?: string;
  email_attribute?: string;
  display_name_attribute?: string;
  groups_attribute?: string;
  group_base_dn?: string;
  group_filter?: string;
  admin_group_dn?: string;
  use_starttls?: boolean;
  priority?: number;
}

export interface CreateSamlConfigRequest {
  name: string;
  /**
   * URL-safe alias for the public SAML routes (artifact-keeper#2583). Must
   * match `^[a-z0-9][a-z0-9_-]*$`, be at most 64 characters, not look like
   * a UUID, and be unique across SAML providers — a collision is a 409.
   * Omit to keep the provider addressable by its id only.
   */
  slug?: string;
  entity_id: string;
  sso_url: string;
  slo_url?: string;
  certificate: string;
  sp_entity_id?: string;
  name_id_format?: string;
  attribute_mapping?: Record<string, string>;
  sign_requests?: boolean;
  require_signed_assertions?: boolean;
  admin_group?: string;
  use_absolute_acs_url?: boolean;
  map_groups_to_groups?: boolean;
}

export interface UpdateSamlConfigRequest {
  name?: string;
  /**
   * Set or change the alias (artifact-keeper#2583). Omitting it preserves
   * the stored value, so a slug can be replaced but never cleared through
   * this endpoint — an ACS URL the IdP is already configured with cannot be
   * removed by an update that simply forgot to mention it.
   */
  slug?: string;
  entity_id?: string;
  sso_url?: string;
  slo_url?: string;
  certificate?: string;
  sp_entity_id?: string;
  name_id_format?: string;
  attribute_mapping?: Record<string, string>;
  sign_requests?: boolean;
  require_signed_assertions?: boolean;
  admin_group?: string;
  use_absolute_acs_url?: boolean;
  map_groups_to_groups?: boolean;
}
