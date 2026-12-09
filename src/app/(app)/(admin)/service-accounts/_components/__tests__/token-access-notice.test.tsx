// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import type { Permission } from "@/lib/api/permissions";

const mockPreview = vi.fn();
vi.mock("@/lib/api/service-accounts", () => ({
  serviceAccountsApi: { previewRepoSelector: (...a: unknown[]) => mockPreview(...a) },
}));

const mockProjectRepos = vi.fn();
vi.mock("@/lib/api/projects", () => ({
  projectsApi: { listRepositoryIds: (...a: unknown[]) => mockProjectRepos(...a) },
}));

import { TokenAccessNotice } from "../token-access-notice";

const ACCOUNT = { id: "sa-1", username: "svc-ci" };

const grant = (target_type: Permission["target_type"], target_id: string): Permission => ({
  id: `p-${target_id}`,
  principal_type: "service_account",
  principal_id: "sa-1",
  target_type,
  target_id,
  actions: ["read", "write"],
  created_at: "",
  updated_at: "",
});

function renderNotice(props: Partial<React.ComponentProps<typeof TokenAccessNotice>> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TokenAccessNotice account={ACCOUNT} grants={[]} selector={{}} {...props} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockPreview.mockResolvedValue({
    matched_repositories: [
      { id: "r1", key: "maven-releases", format: "maven" },
      { id: "r2", key: "maven-snapshots", format: "maven" },
      { id: "r3", key: "maven-team", format: "maven" },
    ],
    total: 3,
  });
  mockProjectRepos.mockResolvedValue(["r3"]);
});
afterEach(() => cleanup());

describe("TokenAccessNotice", () => {
  it("says scopes and limits never add access", () => {
    renderNotice({ grants: [grant("repository", "r1")] });
    expect(screen.getByText(/They never add access/)).toBeInTheDocument();
  });

  it("warns that a token for an account with no grants is refused everywhere", () => {
    renderNotice();
    expect(screen.getByText(/this token will be refused everywhere/)).toBeInTheDocument();
    expect(mockPreview).not.toHaveBeenCalled();
  });

  it("flags matched repositories the account has no grant on, counting project grants", async () => {
    renderNotice({
      grants: [grant("repository", "r1"), grant("project", "proj-1")],
      selector: { match_formats: ["maven"] },
    });
    expect(
      await screen.findByText(/svc-ci has no grant on maven-snapshots\. This token cannot work there/),
    ).toBeInTheDocument();
    expect(mockProjectRepos).toHaveBeenCalledWith("proj-1");
    expect(screen.queryByText(/no grant on .*maven-releases/)).toBeNull();
  });

  it("says nothing more when every matched repository is granted", async () => {
    renderNotice({
      grants: [grant("repository", "r1"), grant("repository", "r2"), grant("repository", "r3")],
      selector: { match_pattern: "maven-*" },
    });
    await waitFor(() => expect(mockPreview).toHaveBeenCalled());
    expect(screen.queryByText(/cannot work there/)).toBeNull();
  });

  it("does not guess while the account's grants are still loading", () => {
    renderNotice({ grantsLoading: true, selector: { match_formats: ["maven"] } });
    expect(screen.queryByText(/refused everywhere/)).toBeNull();
    expect(mockPreview).not.toHaveBeenCalled();
  });
});
