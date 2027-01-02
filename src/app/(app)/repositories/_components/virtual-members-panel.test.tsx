// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { serveRepositories } from "@/hooks/__mocks__/served-repositories";

const mockListMembers = vi.fn();
const mockAddMember = vi.fn();
vi.mock("@/lib/api/repositories", () => ({
  repositoriesApi: {
    listMembers: (...a: unknown[]) => mockListMembers(...a),
    addMember: (...a: unknown[]) => mockAddMember(...a),
    removeMember: vi.fn(),
    reorderMembers: vi.fn(),
  },
}));
vi.mock("@/components/common/repository-picker");

const auth = vi.hoisted(() => ({ user: { is_admin: true } }));
vi.mock("@/providers/auth-provider", () => ({ useAuth: () => auth }));

import { VirtualMembersPanel, memberTypeLabel } from "./virtual-members-panel";
import type { Repository } from "@/types";

function repo(format: string): Repository {
  return {
    id: "v",
    key: "conda-virtual",
    name: "conda-virtual",
    format,
    repo_type: "virtual",
    is_public: false,
    storage_used_bytes: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  } as Repository;
}

const MEMBERS = {
  members: [
    // Deliberately out of order: the panel sorts by priority.
    {
      id: "2", virtual_repo_id: "", member_repo_id: "r2", member_repo_key: "conda-forge",
      member_repo_name: "conda-forge proxy", member_repo_type: "remote", priority: 2,
      created_at: "2026-01-01T00:00:00Z",
    },
    {
      id: "1", virtual_repo_id: "", member_repo_id: "r1", member_repo_key: "conda-internal",
      member_repo_name: "conda-internal", member_repo_type: "local", priority: 1,
      created_at: "2026-01-01T00:00:00Z",
    },
  ],
};

function renderPanel(format: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <VirtualMembersPanel repository={repo(format)} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  mockListMembers.mockReset();
});

describe("VirtualMembersPanel", () => {
  it("lists members in priority order with their type, hosted first", async () => {
    mockListMembers.mockResolvedValue(MEMBERS);
    renderPanel("conda");
    const first = await screen.findByText("conda-internal");
    const second = screen.getByText("conda-forge");
    expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const firstRow = first.closest("div.flex.items-center.gap-3") as HTMLElement;
    expect(within(firstRow).getByText("hosted")).toBeInTheDocument();
    expect(within(firstRow).getByText("Priority 1")).toBeInTheDocument();
    // The display name is shown only when it differs from the key.
    expect(screen.getByText("conda-forge proxy")).toBeInTheDocument();
  });

  it("states the name-ownership rule for conda virtual channels", async () => {
    mockListMembers.mockResolvedValue(MEMBERS);
    renderPanel("conda");
    const note = await screen.findByTestId("conda-name-ownership-note");
    expect(note).toHaveTextContent(/Hosted members own their package names/);
    // artifact-keeper#5055: ownership outlives an allowlist that drops the package.
    expect(note).toHaveTextContent(/even when the channel's allowlist leaves the hosted package out/);
  });

  it("does not show the conda note for other formats", async () => {
    mockListMembers.mockResolvedValue(MEMBERS);
    renderPanel("npm");
    await screen.findByText("conda-internal");
    expect(screen.queryByTestId("conda-name-ownership-note")).not.toBeInTheDocument();
  });

  it("shows the server's explanation for an empty list (#1412)", async () => {
    mockListMembers.mockResolvedValue({ members: [], notice: "No member is readable by you." });
    renderPanel("npm");
    expect(await screen.findByText("No member is readable by you.")).toBeInTheDocument();
    expect(screen.queryByText("No member repositories configured.")).not.toBeInTheDocument();
  });

  it.each([true, false])("tells only non-admins what changing members needs (admin: %s, #1475)", async (isAdmin) => {
    auth.user = { is_admin: isAdmin };
    mockListMembers.mockResolvedValue(MEMBERS);
    renderPanel("npm");
    await screen.findByText("conda-internal");
    expect(!!screen.queryByText(/needs the admin permission on conda-virtual/)).toBe(!isAdmin);
    auth.user = { is_admin: true };
  });

  it("offers local and remote repositories of the format that are not members yet (#1331)", async () => {
    mockListMembers.mockResolvedValue(MEMBERS);
    mockAddMember.mockResolvedValue({});
    const conda = (id: string, repo_type: Repository["repo_type"], format = "conda") => ({
      id, key: id, name: id, format, repo_type,
    });
    serveRepositories([
      conda("conda-internal", "local"),
      conda("conda-extra", "remote"),
      conda("conda-staging", "staging"),
      conda("npm-local", "local", "npm"),
    ]);
    renderPanel("conda");
    await screen.findByText("conda-internal");
    fireEvent.click(screen.getByRole("button", { name: /add member/i }));
    const picker = await screen.findByRole("combobox", { name: "Repository to add" });
    expect(within(picker).getAllByRole("option").map((o) => (o as HTMLOptionElement).value)).toEqual([
      "",
      "conda-extra",
    ]);
    fireEvent.change(picker, { target: { value: "conda-extra" } });
    await waitFor(() => expect(mockAddMember).toHaveBeenCalled());
    expect(mockAddMember.mock.calls[0].slice(0, 2)).toEqual(["conda-virtual", "conda-extra"]);
  });

  it("labels a local member as hosted and leaves other types as sent", () => {
    expect(memberTypeLabel("local")).toBe("hosted");
    expect(memberTypeLabel("remote")).toBe("remote");
  });
});
