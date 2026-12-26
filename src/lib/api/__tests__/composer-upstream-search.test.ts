import { describe, it, expect, vi, beforeEach } from "vitest";

const mockApiFetch = vi.fn();
const mockGetRepository = vi.fn();
vi.mock("../fetch", () => ({
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
  assertData: <T,>(d: T) => d,
  narrowEnum: <T extends string>(value: string, allowed: ReadonlySet<T>, fallback: T): T =>
    allowed.has(value as T) ? (value as T) : fallback,
}));
vi.mock("@artifact-keeper/sdk", () => ({
  getRepository: (...args: unknown[]) => mockGetRepository(...args),
}));
vi.mock("@artifact-keeper/sdk/client", () => ({ client: {} }));
vi.mock("@/lib/sdk-client", () => ({
  getActiveInstanceBaseUrl: () => "http://localhost:8080",
}));

import { repositoriesApi } from "../repositories";

const composerRemote = (overrides: Record<string, unknown> = {}) => ({
  id: "r1",
  key: "packagist",
  name: "Packagist",
  format: "composer",
  repo_type: "remote",
  is_public: false,
  storage_used_bytes: 0,
  upstream_url: "https://repo.packagist.org",
  created_at: "2026-01-01",
  updated_at: "2026-01-01",
  ...overrides,
});

describe("Composer upstream search (#1288)", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([true, false])("reads composer_upstream_search %s from the repository", async (value) => {
    mockGetRepository.mockResolvedValue({ data: composerRemote({ composer_upstream_search: value }) });
    expect((await repositoriesApi.get("packagist")).composer_upstream_search).toBe(value);
  });

  it.each([undefined, null, "true"])("leaves it undefined for %j", async (value) => {
    mockGetRepository.mockResolvedValue({ data: composerRemote({ composer_upstream_search: value }) });
    expect((await repositoriesApi.get("packagist")).composer_upstream_search).toBeUndefined();
  });

  it("sends only the switch with PATCH and returns the updated repository", async () => {
    mockApiFetch.mockResolvedValue(composerRemote({ key: "a/b", composer_upstream_search: true }));
    const repo = await repositoriesApi.setComposerUpstreamSearch("a/b", true);
    expect(mockApiFetch).toHaveBeenCalledWith("/api/v1/repositories/a%2Fb", {
      method: "PATCH",
      body: JSON.stringify({ composer_upstream_search: true }),
    });
    expect(repo.composer_upstream_search).toBe(true);
  });

  it("propagates the backend refusal", async () => {
    mockApiFetch.mockRejectedValue(new Error("composer_upstream_search is only valid for Composer remote repositories"));
    await expect(repositoriesApi.setComposerUpstreamSearch("npm-remote", true)).rejects.toThrow(/only valid/);
  });
});
