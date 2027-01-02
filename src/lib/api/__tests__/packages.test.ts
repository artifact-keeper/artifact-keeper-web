import { describe, it, expect, vi, beforeEach } from "vitest";
import type { PackageResponse, PackageVersionResponse } from "@artifact-keeper/sdk";

vi.mock("@/lib/sdk-client", () => ({}));

const mockListPackages = vi.fn();
const mockGetPackage = vi.fn();
const mockGetPackageVersions = vi.fn();

vi.mock("@artifact-keeper/sdk", () => ({
  listPackages: (...args: unknown[]) => mockListPackages(...args),
  getPackage: (...args: unknown[]) => mockGetPackage(...args),
  getPackageVersions: (...args: unknown[]) => mockGetPackageVersions(...args),
}));

// `?repository_key=` is absent from the pinned SDK, so that one branch of
// `get` goes through apiFetch (backend artifact-keeper#3532).
const mockApiFetch = vi.fn();
vi.mock("@/lib/api/fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/fetch")>()),
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
}));

const SDK_PACKAGE: PackageResponse = {
  id: "p1",
  repository_key: "npm-local",
  name: "lodash",
  version: "4.17.21",
  format: "npm",
  size_bytes: 1024,
  download_count: 7,
  metadata: {},
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-02T00:00:00Z",
};

const SDK_VERSION: PackageVersionResponse = {
  version: "1.0.0",
  size_bytes: 10,
  download_count: 3,
  created_at: "2026-01-01T00:00:00Z",
  checksum_sha256: "abc",
};

describe("packagesApi", () => {
  beforeEach(() => vi.clearAllMocks());

  it("list returns paginated packages", async () => {
    const data = {
      items: [SDK_PACKAGE],
      pagination: { page: 1, per_page: 20, total: 1, total_pages: 1 },
    };
    mockListPackages.mockResolvedValue({ data, error: undefined });
    const { packagesApi } = await import("../packages");
    expect(await packagesApi.list()).toEqual(data);
  });

  it("list throws on error", async () => {
    mockListPackages.mockResolvedValue({ data: undefined, error: "fail" });
    const { packagesApi } = await import("../packages");
    await expect(packagesApi.list()).rejects.toBe("fail");
  });

  it("get returns a single package", async () => {
    mockGetPackage.mockResolvedValue({ data: SDK_PACKAGE, error: undefined });
    const { packagesApi } = await import("../packages");
    expect(await packagesApi.get("p1")).toEqual(SDK_PACKAGE);
  });

  // The backend answers null when it cannot attribute downloads to a package.
  it("keeps an unknown download count null, for a package and its versions", async () => {
    mockGetPackage.mockResolvedValue({ data: { ...SDK_PACKAGE, download_count: null }, error: undefined });
    mockGetPackageVersions.mockResolvedValue({
      data: { versions: [{ ...SDK_VERSION, download_count: null }, SDK_VERSION] },
      error: undefined,
    });
    const { packagesApi } = await import("../packages");
    expect((await packagesApi.get("p1")).download_count).toBeNull();
    expect((await packagesApi.getVersions("p1")).map((v) => v.download_count)).toEqual([null, 3]);
  });

  it("get throws on error", async () => {
    mockGetPackage.mockResolvedValue({ data: undefined, error: "not found" });
    const { packagesApi } = await import("../packages");
    await expect(packagesApi.get("p1")).rejects.toBe("not found");
  });

  it("getVersions returns versions array", async () => {
    const versions = [SDK_VERSION];
    mockGetPackageVersions.mockResolvedValue({
      data: { versions },
      error: undefined,
    });
    const { packagesApi } = await import("../packages");
    expect(await packagesApi.getVersions("p1")).toEqual(versions);
  });

  it("getVersions throws on error", async () => {
    mockGetPackageVersions.mockResolvedValue({ data: undefined, error: "fail" });
    const { packagesApi } = await import("../packages");
    await expect(packagesApi.getVersions("p1")).rejects.toBe("fail");
  });
});

// Virtual repositories aggregate their members, and the aggregated listing
// reports the virtual key. The detail lookup only agrees with it when the
// virtual key travels along as `?repository_key=` (artifact-keeper#3532).
describe("packagesApi.get virtual-repo context", () => {
  beforeEach(() => vi.clearAllMocks());

  it("passes repository_key as a query param via apiFetch", async () => {
    const pkg = { ...SDK_PACKAGE, repository_key: "npm-virtual" };
    mockApiFetch.mockResolvedValue(pkg);
    const { packagesApi } = await import("../packages");

    const result = await packagesApi.get("p1", { repository_key: "npm-virtual" });

    expect(mockApiFetch).toHaveBeenCalledWith(
      "/api/v1/packages/p1?repository_key=npm-virtual",
    );
    expect(mockGetPackage).not.toHaveBeenCalled();
    expect(result.repository_key).toBe("npm-virtual");
  });

  it("encodes a repository key that needs escaping", async () => {
    mockApiFetch.mockResolvedValue(SDK_PACKAGE);
    const { packagesApi } = await import("../packages");

    await packagesApi.get("p 1", { repository_key: "npm virtual/eu" });

    expect(mockApiFetch).toHaveBeenCalledWith(
      "/api/v1/packages/p%201?repository_key=npm+virtual%2Feu",
    );
  });

  it("stays on the generated SDK operation when no repository_key is given", async () => {
    mockGetPackage.mockResolvedValue({
      data: SDK_PACKAGE,
      error: undefined,
    });
    const { packagesApi } = await import("../packages");

    await packagesApi.get("p1", {});

    expect(mockGetPackage).toHaveBeenCalledWith({ path: { id: "p1" } });
    expect(mockApiFetch).not.toHaveBeenCalled();
  });
});
