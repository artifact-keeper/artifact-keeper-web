import { describe, it, expect, vi, beforeEach } from "vitest";

const mockApiFetch = vi.fn();
const mockGetRepository = vi.fn();
const mockCreateRepository = vi.fn();
vi.mock("../fetch", () => ({
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
  assertData: <T,>(d: T) => d,
  narrowEnum: <T extends string>(value: string, allowed: ReadonlySet<T>, fallback: T): T =>
    allowed.has(value as T) ? (value as T) : fallback,
}));
vi.mock("@artifact-keeper/sdk", () => ({
  getRepository: (...args: unknown[]) => mockGetRepository(...args),
  createRepository: (...args: unknown[]) => mockCreateRepository(...args),
}));
vi.mock("@artifact-keeper/sdk/client", () => ({ client: {} }));
vi.mock("@/lib/sdk-client", () => ({
  getActiveInstanceBaseUrl: () => "http://localhost:8080",
}));

import { repositoriesApi } from "../repositories";

const genericRemote = (overrides: Record<string, unknown> = {}) => ({
  id: "r1",
  key: "go-dl",
  name: "Go downloads",
  format: "generic",
  repo_type: "remote",
  is_public: false,
  storage_used_bytes: 0,
  upstream_url: "https://go.dev",
  created_at: "2026-01-01",
  updated_at: "2026-01-01",
  ...overrides,
});

describe("Generic forwarded query parameters (#1287)", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([[["include", "mode"]], [[]]])("reads the list %j from the repository", async (names) => {
    mockGetRepository.mockResolvedValue({ data: genericRemote({ generic_forwarded_query_params: names }) });
    expect((await repositoriesApi.get("go-dl")).generic_forwarded_query_params).toEqual(names);
  });

  it.each([undefined, null, "mode", [1, 2]])("leaves it undefined for %j", async (value) => {
    mockGetRepository.mockResolvedValue({ data: genericRemote({ generic_forwarded_query_params: value }) });
    expect((await repositoriesApi.get("go-dl")).generic_forwarded_query_params).toBeUndefined();
  });

  it("replaces the list with PATCH and returns the updated repository", async () => {
    mockApiFetch.mockResolvedValue(genericRemote({ key: "a/b", generic_forwarded_query_params: ["mode"] }));
    const repo = await repositoriesApi.setGenericForwardedQueryParams("a/b", ["mode"]);
    expect(mockApiFetch).toHaveBeenCalledWith("/api/v1/repositories/a%2Fb", {
      method: "PATCH",
      body: JSON.stringify({ generic_forwarded_query_params: ["mode"] }),
    });
    expect(repo.generic_forwarded_query_params).toEqual(["mode"]);
  });

  it("sends an empty list to turn forwarding off", async () => {
    mockApiFetch.mockResolvedValue(genericRemote({ generic_forwarded_query_params: [] }));
    await repositoriesApi.setGenericForwardedQueryParams("go-dl", []);
    expect(mockApiFetch.mock.calls[0][1].body).toBe(JSON.stringify({ generic_forwarded_query_params: [] }));
  });

  it("sends the list on create only when names are given", async () => {
    mockCreateRepository.mockResolvedValue({ data: genericRemote() });
    const base = { key: "go-dl", name: "Go", format: "generic" as const, repo_type: "remote" as const };
    await repositoriesApi.create({ ...base, generic_forwarded_query_params: ["mode"] });
    await repositoriesApi.create({ ...base, generic_forwarded_query_params: [] });
    await repositoriesApi.create(base);
    const bodies = mockCreateRepository.mock.calls.map((c) => c[0].body);
    expect(bodies[0]).toMatchObject({ generic_forwarded_query_params: ["mode"] });
    expect(bodies[1]).not.toHaveProperty("generic_forwarded_query_params");
    expect(bodies[2]).not.toHaveProperty("generic_forwarded_query_params");
  });
});
