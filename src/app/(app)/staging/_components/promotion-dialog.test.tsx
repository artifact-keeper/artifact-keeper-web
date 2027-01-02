// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { StagingArtifact } from "@/types/promotion";
import { serveRepositories } from "@/hooks/__mocks__/served-repositories";

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  // Radix Select relies on these in jsdom.
  (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => {};
  (Element.prototype as unknown as { hasPointerCapture: () => boolean }).hasPointerCapture = () => false;
  (Element.prototype as unknown as { setPointerCapture: () => void }).setPointerCapture = () => {};
  (Element.prototype as unknown as { releasePointerCapture: () => void }).releasePointerCapture = () => {};
});

afterEach(() => cleanup());

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

vi.mock("@/components/common/repository-picker");
const mockPromoteBulk = vi.fn();
vi.mock("@/lib/api/promotion", () => ({
  promotionApi: {
    promoteBulk: (...args: unknown[]) => mockPromoteBulk(...args),
  },
}));

const mockGetReleaseTarget = vi.fn();
vi.mock("@/lib/api/repositories", () => ({
  repositoriesApi: {
    getReleaseTarget: (...args: unknown[]) => mockGetReleaseTarget(...args),
  },
}));

const mockIsAdmin = { current: false };
vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => ({ user: { is_admin: mockIsAdmin.current } }),
}));

vi.mock("@/lib/error-utils", async () => {
  const { toast } = await import("sonner");
  return { mutationErrorToast: (label: string) => () => toast.error(label) };
});

// Not under test here; keep the dialog logic isolated.
vi.mock("./artifact-list-preview", () => ({ ArtifactListPreview: () => null }));

import { PromotionDialog } from "./promotion-dialog";

const UNLINKED = { linked: false, release_repository_key: null, release_repository_id: null };
const LINKED = { linked: true, release_repository_key: "maven-release", release_repository_id: "rel-1" };

const releaseRepo = {
  id: "rel-1",
  key: "maven-release",
  name: "Maven Release",
  format: "maven",
  repo_type: "local" as const,
  is_public: true,
  storage_used_bytes: 0,
  created_at: "2025-01-01",
  updated_at: "2025-01-01",
};

function renderDialog(
  selectedArtifacts = [{ id: "a1", name: "art-1.0.0" } as StagingArtifact],
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <PromotionDialog
        open
        onOpenChange={() => {}}
        sourceRepoKey="stg"
        sourceRepoFormat="maven"
        selectedArtifacts={selectedArtifacts}
      />
    </QueryClientProvider>
  );
}

describe("PromotionDialog release-target linking (#658)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    serveRepositories([releaseRepo, { ...releaseRepo, id: "npm-1", key: "npm-release", format: "npm" }]);
    mockPromoteBulk.mockResolvedValue({ promoted: 1, total: 1, failed: 0 });
  });

  it("locks the target to the linked release repo and promotes to it", async () => {
    mockGetReleaseTarget.mockResolvedValue(LINKED);
    renderDialog();

    // Locked: shows the linked repo + badge, and no free-choice picker.
    expect(await screen.findByText("Linked release target")).toBeInTheDocument();
    expect(screen.getByText("maven-release")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Promote" }));

    await waitFor(() =>
      expect(mockPromoteBulk).toHaveBeenCalledWith(
        "stg",
        expect.objectContaining({ target_repository: "maven-release", artifact_ids: ["a1"] })
      )
    );
  });

  it("cannot promote an empty selection (#1511)", async () => {
    mockGetReleaseTarget.mockResolvedValue(LINKED);
    renderDialog([]);
    await screen.findByText("Linked release target");
    expect(screen.getByRole("button", { name: "Promote" })).toBeDisabled();
  });

  it("falls back to the free picker when no target is linked", async () => {
    mockGetReleaseTarget.mockResolvedValue(UNLINKED);
    renderDialog();

    const combo = await screen.findByRole("combobox");
    expect(screen.queryByText("Linked release target")).not.toBeInTheDocument();

    // Only repositories of the source format are offered.
    expect(Array.from((combo as HTMLSelectElement).options, (o) => o.text)).toEqual([
      "",
      "maven-release (Maven Release)",
    ]);
    fireEvent.change(combo, { target: { value: "maven-release" } });
    fireEvent.click(screen.getByRole("button", { name: "Promote" }));

    await waitFor(() =>
      expect(mockPromoteBulk).toHaveBeenCalledWith(
        "stg",
        expect.objectContaining({ target_repository: "maven-release" })
      )
    );
  });
});

describe("PromotionDialog with a rejected artifact (artifact-keeper#7654)", () => {
  const violating = {
    id: "a1",
    name: "art-1.0.0",
    policy_status: "failing",
    policy_result: {
      passed: false,
      action: "block",
      violations: [{ rule: "cve", severity: "critical", message: "CVE-2026-0001" }],
    },
  } as unknown as StagingArtifact;

  beforeEach(() => {
    vi.clearAllMocks();
    mockIsAdmin.current = true;
    mockGetReleaseTarget.mockResolvedValue(LINKED);
  });
  afterEach(() => {
    mockIsAdmin.current = false;
  });

  it("says that it will be refused and does not offer to skip the policy", async () => {
    renderDialog([{ ...violating, policy_status: "rejected" }]);
    expect(await screen.findByText(/1 of 1 selected was rejected/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Skip policy check/)).not.toBeInTheDocument();
  });

  it("still offers the override for policy violations alone", async () => {
    renderDialog([violating]);
    expect(await screen.findByLabelText(/Skip policy check/)).toBeInTheDocument();
    expect(screen.queryByText(/rejected/)).not.toBeInTheDocument();
  });
});

describe("PromotionDialog admin override after a refusal (#1432)", () => {
  const item = (source: string, over: object) => ({
    promoted: false,
    source,
    target: "rel/x",
    policy_violations: [],
    ...over,
  });
  const byRule = (rule: string) => ({
    policy_violations: [{ rule, severity: "high", message: "no" }],
  });
  const artifacts = ["ok", "rule", "gate", "hold", "rejected", "marked"].map(
    (id) => ({ id, name: id, policy_status: id === "marked" ? "rejected" : "pending" }) as StagingArtifact,
  );
  const results = [
    item("stg/ok", { promoted: true }),
    item("stg/rule", byRule("require-signature")),
    item("stg/gate", { gate_results: [{ rule: "quality-gate", passed: false, reason: "grade F" }] }),
    item("stg/hold", { message: "Artifact is quarantined" }),
    item("stg/rejected", byRule("artifact-rejected")),
    // the quality gate refuses before the rejection is looked at
    item("stg/marked", { gate_results: [{ rule: "quality-gate", passed: false, reason: "grade F" }] }),
  ];

  async function promoteAndBeRefused() {
    renderDialog(artifacts);
    await screen.findByText("Linked release target");
    fireEvent.click(screen.getByRole("button", { name: "Promote" }));
    await screen.findByText("Promotion result");
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockIsAdmin.current = true;
    mockGetReleaseTarget.mockResolvedValue(LINKED);
    mockPromoteBulk.mockResolvedValue({ total: 6, promoted: 1, failed: 5, results });
  });
  afterEach(() => {
    mockIsAdmin.current = false;
  });

  it("repeats only what a policy refused, and only after the box is ticked", async () => {
    await promoteAndBeRefused();
    const again = screen.getByRole("button", { name: "Promote refused (2)" });
    expect(again).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/Skip policy check/));
    fireEvent.click(again);
    await waitFor(() => expect(mockPromoteBulk).toHaveBeenCalledTimes(2));
    expect(mockPromoteBulk.mock.calls[0][1].skip_policy_check).toBe(false);
    expect(mockPromoteBulk.mock.calls[1]).toEqual([
      "stg",
      expect.objectContaining({
        target_repository: "maven-release",
        artifact_ids: ["rule", "gate"],
        skip_policy_check: true,
      }),
    ]);
  });

  it("is not offered to anyone else", async () => {
    mockIsAdmin.current = false;
    await promoteAndBeRefused();
    expect(screen.queryByLabelText(/Skip policy check/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Promote refused/ })).not.toBeInTheDocument();
  });
});

describe("PromotionDialog gate results (conda walkthrough)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetReleaseTarget.mockResolvedValue(LINKED);
  });

  it("keeps the dialog open with each rule's decision when an artifact is refused", async () => {
    mockPromoteBulk.mockResolvedValue({
      total: 2,
      promoted: 1,
      failed: 1,
      results: [
        {
          promoted: true,
          source: "conda-staging/noarch/acme-report-1.0.0-py_0.conda",
          target: "conda-internal/noarch/acme-report-1.0.0-py_0.conda",
          policy_violations: [],
          gate_results: [
            { rule: "require-signature", passed: true, reason: "verified with key SHA256:k" },
            { rule: "cve-severity-threshold", passed: true },
          ],
        },
        {
          promoted: false,
          source: "conda-staging/noarch/acme-unsigned-1.0.0-py_0.conda",
          target: "conda-internal/noarch/acme-unsigned-1.0.0-py_0.conda",
          policy_violations: [],
          gate_results: [{ rule: "require-signature", passed: false, reason: "no attestation stored" }],
        },
      ],
    });
    renderDialog();
    await screen.findByText("Linked release target");
    fireEvent.click(screen.getByRole("button", { name: "Promote" }));

    expect(await screen.findByText("Promotion result")).toBeInTheDocument();
    expect(screen.getByText("Refused")).toBeInTheDocument();
    expect(screen.getByText(/no attestation stored/)).toBeInTheDocument();
    expect(screen.getAllByText("Verified signature or attestation")).toHaveLength(2);
  });

  it("falls back to the server message when gate_results is absent", async () => {
    mockPromoteBulk.mockResolvedValue({
      total: 1,
      promoted: 0,
      failed: 1,
      results: [
        {
          promoted: false,
          source: "stg/a",
          target: "maven-release/a",
          policy_violations: [],
          message: "Promotion blocked by policy violations",
        },
      ],
    });
    renderDialog();
    await screen.findByText("Linked release target");
    fireEvent.click(screen.getByRole("button", { name: "Promote" }));
    expect(await screen.findByText("Promotion blocked by policy violations")).toBeInTheDocument();
  });

  it("lists each blocked artifact's violations with rule and severity (#917)", async () => {
    mockPromoteBulk.mockResolvedValue({
      total: 2,
      promoted: 1,
      failed: 1,
      results: [
        { promoted: true, source: "stg/a", target: "rel/a", policy_violations: [] },
        {
          promoted: false,
          source: "stg/b",
          target: "rel/b",
          message: "Promotion blocked by policy violations",
          policy_violations: [
            { rule: "policy-predicate", severity: "high", message: "channel conda-forge is not allowed" },
            { rule: "cve", severity: "critical", message: "CVE-2026-0001" },
          ],
        },
      ],
    });
    renderDialog();
    await screen.findByText("Linked release target");
    fireEvent.click(screen.getByRole("button", { name: "Promote" }));
    const list = await screen.findByTestId("promotion-violations");
    expect(list).toHaveTextContent("high");
    expect(list).toHaveTextContent("Scan policy predicate: channel conda-forge is not allowed");
    expect(list).toHaveTextContent("critical");
    expect(screen.getByText("Promoted")).toBeInTheDocument();
    expect(screen.getByText("Refused")).toBeInTheDocument();
    expect(screen.getByText(/Promoted 1 of 2/)).toBeInTheDocument();
  });

  it("folds a failed gate's violations into its row with the worst severity", async () => {
    mockPromoteBulk.mockResolvedValue({
      total: 1,
      promoted: 0,
      failed: 1,
      results: [
        {
          promoted: false,
          source: "stg/a",
          target: "rel/a",
          policy_violations: [
            { rule: "cve-severity-threshold", severity: "high", message: "Found 7 high" },
            { rule: "cve-severity-threshold", severity: "critical", message: "Found 1 critical" },
          ],
          gate_results: [
            { rule: "cve-severity-threshold", passed: false, reason: "Found 7 high; Found 1 critical" },
            { rule: "license-compliance", passed: true, reason: "no license is known" },
          ],
        },
      ],
    });
    renderDialog();
    await screen.findByText("Linked release target");
    fireEvent.click(screen.getByRole("button", { name: "Promote" }));
    expect(await screen.findByText(/Found 7 high; Found 1 critical/)).toBeInTheDocument();
    expect(screen.getByText("critical")).toBeInTheDocument();
    expect(screen.queryByTestId("promotion-violations")).toBeNull();
    // a passed rule does not mean that the license is allowed (artifact-keeper#7692)
    expect(screen.getByText("License")).toBeInTheDocument();
  });
});

describe("promotion scan_state (artifact-keeper#5224)", () => {
  it("needs review when the verdict did not travel or a decision stayed behind", async () => {
    const { promotionNeedsReview } = await import("./promotion-result");
    const base = {
      promoted: true,
      source: "a",
      target: "b",
      policy_violations: [],
    };
    const bulk = (scan_state: unknown) => ({
      total: 1,
      promoted: 1,
      failed: 0,
      results: [{ ...base, scan_state }],
    });
    const clean = {
      verdict_carried: true,
      verdict_not_carried_reason: null,
      acknowledgements_carried: 0,
      acknowledgements_left_behind: 0,
    };
    expect(promotionNeedsReview(bulk(clean) as never)).toBe(false);
    expect(promotionNeedsReview(bulk(undefined) as never)).toBe(false);
    expect(
      promotionNeedsReview(
        bulk({ ...clean, verdict_carried: false, verdict_not_carried_reason: "x" }) as never,
      ),
    ).toBe(true);
    expect(
      promotionNeedsReview(bulk({ ...clean, acknowledgements_left_behind: 1 }) as never),
    ).toBe(true);
  });

  it("says why a verdict was not carried and what that means in the target", async () => {
    const { PromotionResult } = await import("./promotion-result");
    render(
      <PromotionResult
        result={{
          total: 1,
          promoted: 1,
          failed: 0,
          results: [
            {
              promoted: true,
              source: "a",
              target: "b",
              policy_violations: [],
              scan_state: {
                verdict_carried: false,
                verdict_not_carried_reason: "the clean verdict is older than a day",
                acknowledgements_carried: 1,
                acknowledgements_left_behind: 2,
              },
            },
          ],
        }}
      />,
    );
    const state = screen.getByTestId("promotion-scan-state");
    expect(state).toHaveTextContent("the clean verdict is older than a day");
    expect(state).toHaveTextContent(/unscanned/i);
    expect(state).toHaveTextContent(/block_unscanned/);
    expect(state).toHaveTextContent(/1 acknowledgement carried/i);
    expect(state).toHaveTextContent(/2 acknowledgements left behind/i);
    expect(state).toHaveTextContent(/open in the target/i);
  });

  it("says when the verdict travelled", async () => {
    const { PromotionResult } = await import("./promotion-result");
    render(
      <PromotionResult
        result={{
          total: 1,
          promoted: 1,
          failed: 0,
          results: [
            {
              promoted: true,
              source: "a",
              target: "b",
              policy_violations: [],
              scan_state: {
                verdict_carried: true,
                verdict_not_carried_reason: null,
                acknowledgements_carried: 0,
                acknowledgements_left_behind: 0,
              },
            },
          ],
        }}
      />,
    );
    expect(screen.getByTestId("promotion-scan-state")).toHaveTextContent(
      /scan verdict carried/i,
    );
  });

  it("says nothing about a verdict for a refused promotion", async () => {
    const { PromotionResult } = await import("./promotion-result");
    render(
      <PromotionResult
        result={{
          total: 1,
          promoted: 0,
          failed: 1,
          results: [
            {
              promoted: false,
              source: "a",
              target: "b",
              policy_violations: [],
            },
          ],
        }}
      />,
    );
    expect(screen.queryByTestId("promotion-scan-state")).toBeNull();
  });
});
