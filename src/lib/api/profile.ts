import '@/lib/sdk-client';
import {
  getCurrentUser as sdkGetCurrentUser,
  updateUser as sdkUpdateUser,
  listUserTokens as sdkListUserTokens,
  createApiToken as sdkCreateApiToken,
  revokeApiToken as sdkRevokeApiToken,
} from '@artifact-keeper/sdk';
import type {
  UserResponse as SdkUserResponse,
  AdminUserResponse,
  ApiTokenResponse,
  CreateApiTokenRequest as SdkCreateApiTokenRequest,
  CreateApiTokenResponse as SdkCreateApiTokenResponse,
} from '@artifact-keeper/sdk';
import type { User } from '@/types';
import type {
  RepoSelector,
  PreviewRepoSelectorResponse,
} from '@/lib/api/service-accounts';
import { ApiError, apiFetch, assertData } from '@/lib/api/fetch';
import { readTokenExpiryInfo, type TokenExpiryInfo } from '@/lib/api/token-policy';
import { unwrap } from '@/lib/sdk-utils';

export interface UpdateProfileRequest {
  display_name: string;
}

export interface ApiKey {
  id: string;
  name: string;
  key_prefix: string;
  created_at: string;
  expires_at?: string;
  last_used_at?: string;
  scopes?: string[];
}

export interface CreateApiKeyRequest {
  name: string;
  expires_in_days?: number;
  scopes?: string[];
}

/**
 * A freshly minted credential. `expires_at` / `policy_applied` come from the
 * instance token expiration policy (backend artifact-keeper#3460) and are what
 * the one-time reveal reports; the pinned SDK response type predates both, so
 * they are read off the raw response (web #854).
 */
export interface CreateApiKeyResponse extends TokenExpiryInfo {
  id: string;
  token: string; // Full key, only shown once
  name: string;
}

export interface AccessToken {
  id: string;
  name: string;
  token_prefix: string;
  created_at: string;
  expires_at?: string;
  last_used_at?: string;
  scopes?: string[];
  repo_selector?: RepoSelector;
  repository_ids?: string[];
  /**
   * Whether the server's list response carried a repository restriction
   * field at all. False on backends before artifact-keeper#6943, where an
   * absent restriction means "not reported", not "all repositories".
   */
  repo_access_reported?: boolean;
}

/**
 * Exactly the fields the backend's personal-token request
 * (`CreateApiTokenRequest`) has. `repo_selector` is accepted and enforced only
 * from backend 1.11.0 (artifact-keeper#4219): before that it was dropped,
 * leaving a token the user thought was scoped unrestricted (web #902). Callers
 * must send it only to a 1.11.0+ backend and only with a real filter — the
 * backend refuses an empty selector, and unknown fields, with a 400.
 */
export interface CreateAccessTokenRequest {
  name: string;
  expires_in_days?: number;
  scopes?: string[];
  repo_selector?: RepoSelector;
}

export interface CreateAccessTokenResponse extends TokenExpiryInfo {
  id: string;
  token: string; // Full token, only shown once
  name: string;
}

function adaptUser(sdk: SdkUserResponse | AdminUserResponse): User {
  // AdminUserResponse has extra fields (is_active, must_change_password, etc.);
  // include them when present so getCurrentUser keeps existing behavior.
  const is_active = 'is_active' in sdk ? sdk.is_active : undefined;
  const must_change_password = 'must_change_password' in sdk ? sdk.must_change_password : undefined;
  const auth_provider = 'auth_provider' in sdk ? sdk.auth_provider : undefined;
  const totp_enabled = 'totp_enabled' in sdk ? sdk.totp_enabled : undefined;
  return {
    id: sdk.id,
    username: sdk.username,
    email: sdk.email,
    display_name: sdk.display_name ?? undefined,
    is_admin: sdk.is_admin,
    is_active,
    must_change_password,
    auth_provider,
    totp_enabled,
  };
}

function adaptApiKey(sdk: ApiTokenResponse): ApiKey {
  return {
    id: sdk.id,
    name: sdk.name,
    key_prefix: sdk.token_prefix,
    created_at: sdk.created_at,
    expires_at: sdk.expires_at ?? undefined,
    last_used_at: sdk.last_used_at ?? undefined,
    scopes: sdk.scopes,
  };
}

/**
 * Backend 1.12.x and 1.13.0 do not return a personal token's repository
 * restriction on the list endpoints, though they store and enforce it
 * (web #1278); artifact-keeper#6943 adds `repo_selector`. So the restriction
 * is read off the raw item when the server sends it, and
 * `repo_access_reported` says whether it did: without it nothing is known,
 * and the list must not claim the token reaches every repository.
 */
function adaptAccessToken(sdk: ApiTokenResponse): AccessToken {
  const raw = sdk as ApiTokenResponse & {
    repo_selector?: RepoSelector | null;
    repository_ids?: string[] | null;
  };
  const repo_access_reported = 'repo_selector' in raw || 'repository_ids' in raw;
  return {
    id: sdk.id,
    name: sdk.name,
    token_prefix: sdk.token_prefix,
    created_at: sdk.created_at,
    expires_at: sdk.expires_at ?? undefined,
    last_used_at: sdk.last_used_at ?? undefined,
    scopes: sdk.scopes,
    ...(raw.repo_selector ? { repo_selector: raw.repo_selector } : {}),
    ...(raw.repository_ids?.length ? { repository_ids: raw.repository_ids } : {}),
    repo_access_reported,
  };
}

function adaptCreateApiKey(sdk: SdkCreateApiTokenResponse): CreateApiKeyResponse {
  return {
    id: sdk.id,
    token: sdk.token,
    name: sdk.name,
    ...readTokenExpiryInfo(sdk),
  };
}

export const profileApi = {
  get: async (): Promise<User> => {
    const data = await unwrap(sdkGetCurrentUser());
    return adaptUser(assertData(data, 'profileApi.get'));
  },

  /** How the signed-in account signs in; `GET /auth/me` does not say. */
  getAuthProvider: async (): Promise<string> => {
    const data = await apiFetch<AdminUserResponse>('/api/v1/users/me');
    return assertData(data, 'profileApi.getAuthProvider').auth_provider;
  },

  update: async ({ display_name }: UpdateProfileRequest): Promise<User> => {
    // Backend 1.13.9 (artifact-keeper#7666); any other field is a 400 there.
    try {
      const data = await apiFetch<AdminUserResponse>('/api/v1/users/me', {
        method: 'PATCH',
        body: JSON.stringify({ display_name }),
      });
      return adaptUser(assertData(data, 'profileApi.update'));
    } catch (err) {
      if (!(err instanceof ApiError) || ![404, 405].includes(err.status)) throw err;
    }
    // Older backends only have the route for administrators.
    const { data: me, error: meError } = await sdkGetCurrentUser();
    if (meError) throw meError;
    const meData = assertData(me, 'profileApi.update.me');
    const data = await unwrap(sdkUpdateUser({
      path: { id: meData.id },
      body: { display_name },
    }));
    return adaptUser(assertData(data, 'profileApi.update'));
  },

  // API Keys
  listApiKeys: async (): Promise<ApiKey[]> => {
    const { data: me, error: meError } = await sdkGetCurrentUser();
    if (meError) throw meError;
    const meData = assertData(me, 'profileApi.listApiKeys.me');
    const data = await unwrap(sdkListUserTokens({ path: { id: meData.id } }));
    // The SDK contract is { items: ApiTokenResponse[] } — use assertData to
    // surface a missing wrapper (empty body, network proxy strip, etc.) and
    // tolerate a wrapper with no `items` field as an empty list.
    const wrapper = assertData(data, 'profileApi.listApiKeys');
    return (wrapper.items ?? []).map(adaptApiKey);
  },

  createApiKey: async (reqData: CreateApiKeyRequest): Promise<CreateApiKeyResponse> => {
    // Omit `scopes` entirely when the caller didn't pass it — the backend
    // treats `[]` and "not provided" differently for token creation.
    type SdkCreateApiTokenRequestPartial = Omit<SdkCreateApiTokenRequest, 'scopes'> & {
      scopes?: string[];
    };
    const body: SdkCreateApiTokenRequestPartial = {
      name: reqData.name,
      expires_in_days: reqData.expires_in_days,
      ...(reqData.scopes !== undefined ? { scopes: reqData.scopes } : {}),
    };
    // SDK type marks `scopes` required, but the backend treats omission as
    // "no scopes" — we want that signal preserved when the caller didn't pass it.
    const data = await unwrap(sdkCreateApiToken({ body: body as SdkCreateApiTokenRequest }));
    return adaptCreateApiKey(assertData(data, 'profileApi.createApiKey'));
  },

  deleteApiKey: async (keyId: string): Promise<void> => {
    await unwrap(sdkRevokeApiToken({ path: { token_id: keyId } }));
  },

  // Access Tokens
  listAccessTokens: async (): Promise<AccessToken[]> => {
    const { data: me, error: meError } = await sdkGetCurrentUser();
    if (meError) throw meError;
    const meData = assertData(me, 'profileApi.listAccessTokens.me');
    const data = await unwrap(sdkListUserTokens({ path: { id: meData.id } }));
    const wrapper = assertData(data, 'profileApi.listAccessTokens');
    return (wrapper.items ?? []).map(adaptAccessToken);
  },

  createAccessToken: async (
    reqData: CreateAccessTokenRequest
  ): Promise<CreateAccessTokenResponse> => {
    // Pick the backend's fields by name rather than spreading the request, so
    // nothing else (a `repository_ids` smuggled in through a cast) reaches the
    // wire, where `deny_unknown_fields` makes it a 400 (web #902). The SDK
    // types `repo_selector` as free-form JSON, hence the narrowed `satisfies`.
    const body = {
      name: reqData.name,
      expires_in_days: reqData.expires_in_days,
      ...(reqData.scopes !== undefined ? { scopes: reqData.scopes } : {}),
      ...(reqData.repo_selector !== undefined
        ? { repo_selector: reqData.repo_selector }
        : {}),
    } satisfies Partial<Omit<SdkCreateApiTokenRequest, 'repo_selector'>> & { repo_selector?: RepoSelector };
    const data = await unwrap(sdkCreateApiToken({ body: body as SdkCreateApiTokenRequest }));
    const result = assertData(data, 'profileApi.createAccessToken');
    return {
      id: result.id,
      token: result.token,
      name: result.name,
      ...readTokenExpiryInfo(result),
    };
  },

  deleteAccessToken: async (tokenId: string): Promise<void> => {
    await unwrap(sdkRevokeApiToken({ path: { token_id: tokenId } }));
  },

  /**
   * The repositories a personal token's `repo_selector` matches, limited to
   * the ones the caller can read. Only on a backend at or above
   * `PERSONAL_TOKEN_PREVIEW_MIN` (artifact-keeper#7530). The service-account
   * preview is admin only (web #1333)
   */
  previewAccessTokenRepoSelector: async (
    selector: RepoSelector
  ): Promise<PreviewRepoSelectorResponse> => {
    return apiFetch<PreviewRepoSelectorResponse>(
      '/api/v1/auth/tokens/repo-selector/preview',
      {
        method: 'POST',
        body: JSON.stringify({ repo_selector: selector }),
      }
    );
  },
};

