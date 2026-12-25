import { describe, it, expect, vi, beforeEach } from "vitest";
import type {
  SbomResponse as SdkSbomResponse,
  SbomContentResponse as SdkSbomContentResponse,
  ComponentResponse as SdkComponentResponse,
  CveHistoryEntry as SdkCveHistoryEntry,
  CveTrends as SdkCveTrends,
  LicensePolicyResponse as SdkLicensePolicyResponse,
  LicenseCheckResult as SdkLicenseCheckResult,
} from "@artifact-keeper/sdk";

vi.mock("@/lib/sdk-client", () => ({}));

const mockApiFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/fetch")>()),
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
}));

const mockGenerateSbom = vi.fn();
const mockListSboms = vi.fn();
const mockGetSbom = vi.fn();
const mockGetSbomByArtifact = vi.fn();
const mockGetSbomComponents = vi.fn();
const mockConvertSbom = vi.fn();
const mockDeleteSbom = vi.fn();
const mockGetCveHistory = vi.fn();
const mockUpdateCveStatus = vi.fn();
const mockGetCveTrends = vi.fn();
const mockListLicensePolicies = vi.fn();
const mockGetLicensePolicy = vi.fn();
const mockUpsertLicensePolicy = vi.fn();
const mockDeleteLicensePolicy = vi.fn();
const mockCheckLicenseCompliance = vi.fn();

vi.mock("@artifact-keeper/sdk", () => ({
  generateSbom: (...args: unknown[]) => mockGenerateSbom(...args),
  listSboms: (...args: unknown[]) => mockListSboms(...args),
  getSbom: (...args: unknown[]) => mockGetSbom(...args),
  getSbomByArtifact: (...args: unknown[]) => mockGetSbomByArtifact(...args),
  getSbomComponents: (...args: unknown[]) => mockGetSbomComponents(...args),
  convertSbom: (...args: unknown[]) => mockConvertSbom(...args),
  deleteSbom: (...args: unknown[]) => mockDeleteSbom(...args),
  getCveHistory: (...args: unknown[]) => mockGetCveHistory(...args),
  updateCveStatus: (...args: unknown[]) => mockUpdateCveStatus(...args),
  getCveTrends: (...args: unknown[]) => mockGetCveTrends(...args),
  listLicensePolicies: (...args: unknown[]) => mockListLicensePolicies(...args),
  getLicensePolicy: (...args: unknown[]) => mockGetLicensePolicy(...args),
  upsertLicensePolicy: (...args: unknown[]) => mockUpsertLicensePolicy(...args),
  deleteLicensePolicy: (...args: unknown[]) => mockDeleteLicensePolicy(...args),
  checkLicenseCompliance: (...args: unknown[]) =>
    mockCheckLicenseCompliance(...args),
}));

const SDK_SBOM: SdkSbomResponse = {
  id: "sbom1",
  artifact_id: "a1",
  repository_id: "repo1",
  format: "cyclonedx",
  format_version: "1.5",
  spec_version: "1.5",
  component_count: 10,
  dependency_count: 8,
  license_count: 3,
  licenses: ["MIT", "Apache-2.0"],
  content_hash: "sha256:abc",
  generator: "syft",
  generator_version: "1.0",
  generated_at: "2026-05-01T00:00:00Z",
  created_at: "2026-05-01T00:00:00Z",
};

const SDK_SBOM_CONTENT: SdkSbomContentResponse = {
  ...SDK_SBOM,
  content: { sbom: "data" },
};

const SDK_COMPONENT: SdkComponentResponse = {
  id: "c1",
  sbom_id: "sbom1",
  name: "lib-a",
  version: "1.0",
  purl: "pkg:npm/lib-a@1.0",
  cpe: null,
  component_type: "library",
  licenses: ["MIT"],
  sha256: "abc",
  sha1: null,
  md5: null,
  supplier: "vendor",
  author: "ada",
};

const SDK_CVE: SdkCveHistoryEntry = {
  id: "cve-1",
  artifact_id: "a1",
  sbom_id: "sbom1",
  component_id: "c1",
  scan_result_id: null,
  cve_id: "CVE-2024-001",
  affected_component: "lib-a",
  affected_version: "1.0",
  fixed_version: "1.0.1",
  severity: "high",
  cvss_score: 7.5,
  cve_published_at: "2024-09-01T00:00:00Z",
  first_detected_at: "2026-04-01T00:00:00Z",
  last_detected_at: "2026-05-01T00:00:00Z",
  status: "open",
  acknowledged_by: null,
  acknowledged_at: null,
  acknowledged_reason: null,
  created_at: "2026-04-01T00:00:00Z",
  updated_at: "2026-05-01T00:00:00Z",
};

const SDK_TRENDS: SdkCveTrends = {
  total_cves: 10,
  open_cves: 5,
  fixed_cves: 3,
  acknowledged_cves: 2,
  critical_count: 1,
  high_count: 4,
  medium_count: 3,
  low_count: 2,
  avg_days_to_fix: 15.5,
  timeline: [
    {
      cve_id: "CVE-2024-001",
      severity: "high",
      affected_component: "lib-a",
      cve_published_at: "2024-09-01T00:00:00Z",
      first_detected_at: "2026-04-01T00:00:00Z",
      status: "open",
      days_exposed: 30,
    },
  ],
};

const SDK_POLICY: SdkLicensePolicyResponse = {
  id: "lp1",
  repository_id: "repo1",
  name: "default",
  description: "block GPL",
  allowed_licenses: ["MIT", "Apache-2.0"],
  denied_licenses: ["GPL-3.0"],
  allow_unknown: false,
  action: "block",
  is_enabled: true,
  created_at: "2026-04-01T00:00:00Z",
  updated_at: "2026-05-01T00:00:00Z",
};

describe("sbomApi", () => {
  beforeEach(() => vi.clearAllMocks());

  it("generate returns SBOM response", async () => {
    mockGenerateSbom.mockResolvedValue({ data: SDK_SBOM, error: undefined });
    const mod = await import("../sbom");
    const out = await mod.sbomApi.generate({ artifact_id: "a1" });
    expect(out.id).toBe("sbom1");
    expect(out.licenses).toEqual(["MIT", "Apache-2.0"]);
  });

  it("generate throws on error", async () => {
    mockGenerateSbom.mockResolvedValue({ data: undefined, error: "fail" });
    const mod = await import("../sbom");
    await expect(mod.sbomApi.generate({ artifact_id: "a1" })).rejects.toBe("fail");
  });

  it("list returns SBOMs", async () => {
    mockListSboms.mockResolvedValue({ data: [SDK_SBOM], error: undefined });
    const mod = await import("../sbom");
    const out = await mod.sbomApi.list();
    expect(out[0].id).toBe("sbom1");
  });

  it("list normalizes optional+nullable fields to null (#359)", async () => {
    mockListSboms.mockResolvedValue({
      data: [
        {
          ...SDK_SBOM,
          spec_version: undefined,
          generator: undefined,
          generator_version: undefined,
        },
      ],
      error: undefined,
    });
    const mod = await import("../sbom");
    const out = await mod.sbomApi.list();
    expect(out[0].spec_version).toBeNull();
    expect(out[0].generator).toBeNull();
    expect(out[0].generator_version).toBeNull();
  });

  it("list throws on error", async () => {
    mockListSboms.mockResolvedValue({ data: undefined, error: "fail" });
    const mod = await import("../sbom");
    await expect(mod.sbomApi.list()).rejects.toBe("fail");
  });

  it("get returns SBOM content", async () => {
    mockGetSbom.mockResolvedValue({ data: SDK_SBOM_CONTENT, error: undefined });
    const mod = await import("../sbom");
    const out = await mod.sbomApi.get("sbom1");
    expect(out.id).toBe("sbom1");
    expect(out.content).toEqual({ sbom: "data" });
  });

  it("get throws on error", async () => {
    mockGetSbom.mockResolvedValue({ data: undefined, error: "fail" });
    const mod = await import("../sbom");
    await expect(mod.sbomApi.get("sbom1")).rejects.toBe("fail");
  });

  it("getByArtifact returns SBOM content", async () => {
    mockGetSbomByArtifact.mockResolvedValue({
      data: SDK_SBOM_CONTENT,
      error: undefined,
    });
    const mod = await import("../sbom");
    const out = await mod.sbomApi.getByArtifact("a1");
    expect(out.id).toBe("sbom1");
  });

  it("getByArtifact does not pass query (SDK has none)", async () => {
    mockGetSbomByArtifact.mockResolvedValue({
      data: SDK_SBOM_CONTENT,
      error: undefined,
    });
    const mod = await import("../sbom");
    await mod.sbomApi.getByArtifact("a1");
    expect(mockGetSbomByArtifact).toHaveBeenCalledWith({
      path: { artifact_id: "a1" },
    });
  });

  it("getByArtifact throws on error", async () => {
    mockGetSbomByArtifact.mockResolvedValue({ data: undefined, error: "fail" });
    const mod = await import("../sbom");
    await expect(mod.sbomApi.getByArtifact("a1")).rejects.toBe("fail");
  });

  it("getComponents returns components", async () => {
    mockGetSbomComponents.mockResolvedValue({
      data: [SDK_COMPONENT],
      error: undefined,
    });
    const mod = await import("../sbom");
    const out = await mod.sbomApi.getComponents("sbom1");
    expect(out[0].name).toBe("lib-a");
    expect(out[0].cpe).toBeNull();
  });

  it("getComponents throws on error", async () => {
    mockGetSbomComponents.mockResolvedValue({ data: undefined, error: "fail" });
    const mod = await import("../sbom");
    await expect(mod.sbomApi.getComponents("sbom1")).rejects.toBe("fail");
  });

  it("getComponentsPage sends page and per_page and maps the paged shape", async () => {
    mockApiFetch.mockResolvedValue({
      items: [SDK_COMPONENT],
      pagination: { page: 2, per_page: 10, total: 55, total_pages: 6 },
    });
    const mod = await import("../sbom");
    const out = await mod.sbomApi.getComponentsPage("sbom 1", {
      page: 2,
      perPage: 10,
    });
    expect(mockApiFetch).toHaveBeenCalledWith(
      "/api/v1/sbom/sbom%201/components?page=2&per_page=10",
    );
    expect(out.items[0].name).toBe("lib-a");
    expect(out.items[0].cpe).toBeNull();
    expect(out.pagination).toEqual({
      page: 2,
      per_page: 10,
      total: 55,
      total_pages: 6,
    });
  });

  it("getComponentsPage slices a bare array client-side", async () => {
    const all = Array.from({ length: 25 }, (_, i) => ({
      ...SDK_COMPONENT,
      id: `c${i + 1}`,
      name: `lib-${i + 1}`,
    }));
    mockApiFetch.mockResolvedValue(all);
    const mod = await import("../sbom");
    const out = await mod.sbomApi.getComponentsPage("sbom1", {
      page: 3,
      perPage: 10,
    });
    expect(out.items.map((c) => c.id)).toEqual([
      "c21",
      "c22",
      "c23",
      "c24",
      "c25",
    ]);
    expect(out.pagination).toEqual({
      page: 3,
      per_page: 10,
      total: 25,
      total_pages: 3,
    });
  });

  it("getComponentsPage reports one page for an empty bare array", async () => {
    mockApiFetch.mockResolvedValue([]);
    const mod = await import("../sbom");
    const out = await mod.sbomApi.getComponentsPage("sbom1", {
      page: 1,
      perPage: 10,
    });
    expect(out.items).toEqual([]);
    expect(out.pagination.total).toBe(0);
    expect(out.pagination.total_pages).toBe(1);
  });

  it("getComponentsPage propagates HTTP errors", async () => {
    mockApiFetch.mockRejectedValue(new Error("API error 500: boom"));
    const mod = await import("../sbom");
    await expect(
      mod.sbomApi.getComponentsPage("sbom1", { page: 1, perPage: 10 }),
    ).rejects.toThrow("API error 500");
  });

  it("getComponentsPage rejects an unexpected body", async () => {
    mockApiFetch.mockResolvedValue({ nope: true });
    const mod = await import("../sbom");
    await expect(
      mod.sbomApi.getComponentsPage("sbom1", { page: 1, perPage: 10 }),
    ).rejects.toThrow(/Unexpected response shape/);
  });

  it("convert returns converted SBOM", async () => {
    mockConvertSbom.mockResolvedValue({ data: SDK_SBOM, error: undefined });
    const mod = await import("../sbom");
    const out = await mod.sbomApi.convert("sbom1", { target_format: "spdx" });
    expect(out.id).toBe("sbom1");
  });

  it("convert throws on error", async () => {
    mockConvertSbom.mockResolvedValue({ data: undefined, error: "fail" });
    const mod = await import("../sbom");
    await expect(
      mod.sbomApi.convert("sbom1", { target_format: "spdx" }),
    ).rejects.toBe("fail");
  });

  it("delete calls SDK", async () => {
    mockDeleteSbom.mockResolvedValue({ error: undefined });
    const mod = await import("../sbom");
    await mod.sbomApi.delete("sbom1");
    expect(mockDeleteSbom).toHaveBeenCalled();
  });

  it("delete throws on error", async () => {
    mockDeleteSbom.mockResolvedValue({ error: "fail" });
    const mod = await import("../sbom");
    await expect(mod.sbomApi.delete("sbom1")).rejects.toBe("fail");
  });

  it("getCveHistory returns entries", async () => {
    mockGetCveHistory.mockResolvedValue({ data: [SDK_CVE], error: undefined });
    const mod = await import("../sbom");
    const out = await mod.sbomApi.getCveHistory("a1");
    expect(out[0].cve_id).toBe("CVE-2024-001");
  });

  it("getCveHistory throws on error", async () => {
    mockGetCveHistory.mockResolvedValue({ data: undefined, error: "fail" });
    const mod = await import("../sbom");
    await expect(mod.sbomApi.getCveHistory("a1")).rejects.toBe("fail");
  });

  it("updateCveStatus returns updated entry", async () => {
    mockUpdateCveStatus.mockResolvedValue({ data: SDK_CVE, error: undefined });
    const mod = await import("../sbom");
    const out = await mod.sbomApi.updateCveStatus("cve1", { status: "fixed" });
    expect(out.cve_id).toBe("CVE-2024-001");
  });

  it("updateCveStatus reports the decisions a revoke left in force", async () => {
    mockUpdateCveStatus.mockResolvedValue({
      data: { ...SDK_CVE, status: "open", acknowledgements_left_effective: 2 },
      error: undefined,
    });
    const mod = await import("../sbom");
    const out = await mod.sbomApi.updateCveStatus("cve1", { status: "open" });
    expect(out.acknowledgements_left_effective).toBe(2);
  });

  it("updateCveStatus throws on error", async () => {
    mockUpdateCveStatus.mockResolvedValue({ data: undefined, error: "fail" });
    const mod = await import("../sbom");
    await expect(
      mod.sbomApi.updateCveStatus("cve1", { status: "fixed" }),
    ).rejects.toBe("fail");
  });

  it("getCveTrends returns trends", async () => {
    mockGetCveTrends.mockResolvedValue({ data: SDK_TRENDS, error: undefined });
    const mod = await import("../sbom");
    const out = await mod.sbomApi.getCveTrends();
    expect(out.total_cves).toBe(10);
    expect(out.timeline[0].cve_id).toBe("CVE-2024-001");
  });

  it("getCveTrends throws on error", async () => {
    mockGetCveTrends.mockResolvedValue({ data: undefined, error: "fail" });
    const mod = await import("../sbom");
    await expect(mod.sbomApi.getCveTrends()).rejects.toBe("fail");
  });

  it("listPolicies returns policies", async () => {
    mockListLicensePolicies.mockResolvedValue({
      data: [SDK_POLICY],
      error: undefined,
    });
    const mod = await import("../sbom");
    const out = await mod.sbomApi.listPolicies();
    expect(out[0].id).toBe("lp1");
  });

  it("listPolicies throws on error", async () => {
    mockListLicensePolicies.mockResolvedValue({
      data: undefined,
      error: "fail",
    });
    const mod = await import("../sbom");
    await expect(mod.sbomApi.listPolicies()).rejects.toBe("fail");
  });

  it("getPolicy returns policy", async () => {
    mockGetLicensePolicy.mockResolvedValue({ data: SDK_POLICY, error: undefined });
    const mod = await import("../sbom");
    const out = await mod.sbomApi.getPolicy("lp1");
    expect(out.id).toBe("lp1");
  });

  it("getPolicy throws on error", async () => {
    mockGetLicensePolicy.mockResolvedValue({ data: undefined, error: "fail" });
    const mod = await import("../sbom");
    await expect(mod.sbomApi.getPolicy("lp1")).rejects.toBe("fail");
  });

  it("upsertPolicy returns policy", async () => {
    mockUpsertLicensePolicy.mockResolvedValue({
      data: SDK_POLICY,
      error: undefined,
    });
    const mod = await import("../sbom");
    const out = await mod.sbomApi.upsertPolicy({
      name: "default",
      allowed_licenses: ["MIT"],
      denied_licenses: ["GPL-3.0"],
    });
    expect(out.id).toBe("lp1");
  });

  it("upsertPolicy throws on error", async () => {
    mockUpsertLicensePolicy.mockResolvedValue({
      data: undefined,
      error: "fail",
    });
    const mod = await import("../sbom");
    await expect(
      mod.sbomApi.upsertPolicy({
        name: "x",
        allowed_licenses: [],
        denied_licenses: [],
      }),
    ).rejects.toBe("fail");
  });

  it("deletePolicy calls SDK", async () => {
    mockDeleteLicensePolicy.mockResolvedValue({ error: undefined });
    const mod = await import("../sbom");
    await mod.sbomApi.deletePolicy("lp1");
    expect(mockDeleteLicensePolicy).toHaveBeenCalled();
  });

  it("deletePolicy throws on error", async () => {
    mockDeleteLicensePolicy.mockResolvedValue({ error: "fail" });
    const mod = await import("../sbom");
    await expect(mod.sbomApi.deletePolicy("lp1")).rejects.toBe("fail");
  });

  it("checkCompliance synthesizes action and violation reasons (#359)", async () => {
    // SDK returns string[] for violations and has no `action` field; the
    // adapter synthesizes both. See sbom.ts for full rationale.
    const sdkResult: SdkLicenseCheckResult = {
      compliant: false,
      violations: ["GPL-3.0", "AGPL-3.0"],
      warnings: ["unverified license"],
    };
    mockCheckLicenseCompliance.mockResolvedValue({
      data: sdkResult,
      error: undefined,
    });
    const mod = await import("../sbom");
    const out = await mod.sbomApi.checkCompliance({ licenses: ["GPL-3.0"] });
    expect(out.compliant).toBe(false);
    expect(out.action).toBe("block");
    expect(out.violations).toEqual([
      { license: "GPL-3.0", reason: "" },
      { license: "AGPL-3.0", reason: "" },
    ]);
    expect(out.warnings).toEqual(["unverified license"]);
  });

  it("checkCompliance synthesizes allow action when compliant (#359)", async () => {
    mockCheckLicenseCompliance.mockResolvedValue({
      data: { compliant: true, violations: [], warnings: [] },
      error: undefined,
    });
    const mod = await import("../sbom");
    const out = await mod.sbomApi.checkCompliance({ licenses: ["MIT"] });
    expect(out.compliant).toBe(true);
    expect(out.action).toBe("allow");
  });

  it("checkCompliance throws on error", async () => {
    mockCheckLicenseCompliance.mockResolvedValue({
      data: undefined,
      error: "fail",
    });
    const mod = await import("../sbom");
    await expect(
      mod.sbomApi.checkCompliance({ licenses: ["MIT"] }),
    ).rejects.toBe("fail");
  });
});
