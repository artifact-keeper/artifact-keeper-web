// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import type { Repository } from "@/types";

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => cleanup());

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const mockSet = vi.fn();
vi.mock("@/lib/api/repositories", () => ({
  repositoriesApi: {
    setComposerUpstreamSearch: (...args: unknown[]) => mockSet(...args),
  },
}));

const mockHealth = vi.fn();
vi.mock("@/lib/api/admin", () => ({
  adminApi: { getHealth: () => mockHealth() },
}));

vi.mock("@/lib/error-utils", async () => {
  const { toast } = await import("sonner");
  return {
    mutationErrorToast: (label: string) => () => {
      toast.error(label);
    },
  };
});

import {
  ComposerUpstreamSearchSettings,
  supportsComposerUpstreamSearch,
} from "./composer-upstream-search-settings";
import { toast } from "sonner";

function makeRepo(overrides: Partial<Repository> = {}): Repository {
  return {
    id: "r1",
    key: "packagist",
    name: "Packagist",
    format: "composer",
    repo_type: "remote",
    is_public: false,
    storage_used_bytes: 0,
    composer_upstream_search: false,
    created_at: "2026-01-01",
    updated_at: "2026-01-01",
    ...overrides,
  };
}

/** Reads the repository from the query cache, as the repository page does. */
function FromCache({ repoKey, canEdit }: { repoKey: string; canEdit: boolean }) {
  const { data } = useQuery<Repository>({
    queryKey: ["repository", repoKey],
    queryFn: () => new Promise<Repository>(() => {}),
  });
  return data ? <ComposerUpstreamSearchSettings repository={data} canEdit={canEdit} /> : null;
}

function renderWith(repo: Repository, { canEdit = true, version = "1.13.0" } = {}) {
  mockHealth.mockResolvedValue({ status: "healthy", version });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  queryClient.setQueryData(["repository", repo.key], repo);
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <FromCache repoKey={repo.key} canEdit={canEdit} />
    </QueryClientProvider>
  );
  return { ...utils, queryClient };
}

const toggle = () => screen.findByRole("switch", { name: /forward package search to the upstream/i });

describe("supportsComposerUpstreamSearch", () => {
  const composer = makeRepo({ composer_upstream_search: undefined });

  it.each([
    ["1.13.0", true],
    ["1.13.4", true],
    ["2.0.0", true],
    ["1.12.4", false],
    ["1.13.0-rc.1", false],
    ["dev", false],
    [undefined, false],
  ])("on a backend reporting %s: %s", (version, expected) => {
    expect(supportsComposerUpstreamSearch(composer, version)).toBe(expected);
  });

  it("applies on an unknown version when the response carries the setting", () => {
    expect(supportsComposerUpstreamSearch(makeRepo(), "dev")).toBe(true);
  });

  it.each([
    ["a Composer Local", { repo_type: "local" as const }],
    ["a Composer Virtual", { repo_type: "virtual" as const }],
    ["an npm Remote", { format: "npm" as const }],
  ])("never applies on %s", (_label, overrides) => {
    expect(supportsComposerUpstreamSearch(makeRepo(overrides), "1.13.0")).toBe(false);
  });
});

describe("ComposerUpstreamSearchSettings", () => {
  beforeEach(() => vi.clearAllMocks());

  it("renders nothing on a Remote of another format", async () => {
    const { container } = renderWith(makeRepo({ format: "npm", composer_upstream_search: undefined }));
    await waitFor(() => expect(mockHealth).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing on a backend before 1.13.0", async () => {
    const { container } = renderWith(makeRepo({ composer_upstream_search: undefined }), {
      version: "1.12.4",
    });
    await waitFor(() => expect(mockHealth).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the stored setting with its help text", async () => {
    renderWith(makeRepo({ composer_upstream_search: true }));
    const sw = await toggle();
    expect(sw).toBeChecked();
    expect(sw).toHaveAccessibleDescription(/sends the search term to the upstream/i);
  });

  it("turns forwarding on and reads it back from the response", async () => {
    mockSet.mockResolvedValue(makeRepo({ composer_upstream_search: true }));
    const { queryClient } = renderWith(makeRepo());
    const sw = await toggle();
    expect(sw).not.toBeChecked();

    fireEvent.click(sw);

    await waitFor(() => expect(mockSet).toHaveBeenCalledWith("packagist", true));
    await waitFor(() => expect(sw).toBeChecked());
    expect(queryClient.getQueryData<Repository>(["repository", "packagist"])?.composer_upstream_search).toBe(true);
    expect(toast.success).toHaveBeenCalledWith("Package search is forwarded to the upstream");
  });

  it("turns forwarding off", async () => {
    mockSet.mockResolvedValue(makeRepo({ composer_upstream_search: false }));
    renderWith(makeRepo({ composer_upstream_search: true }));
    const sw = await toggle();

    fireEvent.click(sw);

    await waitFor(() => expect(mockSet).toHaveBeenCalledWith("packagist", false));
    await waitFor(() => expect(sw).not.toBeChecked());
    expect(toast.success).toHaveBeenCalledWith("Package search stays on this instance");
  });

  it("keeps the stored setting when the backend refuses", async () => {
    mockSet.mockRejectedValue(new Error("403"));
    renderWith(makeRepo());
    const sw = await toggle();

    fireEvent.click(sw);

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Failed to change upstream search"));
    expect(sw).not.toBeChecked();
    expect(sw).not.toBeDisabled();
  });

  it("is read-only for a caller who cannot administer the repository", async () => {
    renderWith(makeRepo({ composer_upstream_search: true }), { canEdit: false });
    const sw = await toggle();
    expect(sw).toBeChecked();
    expect(sw).toBeDisabled();
    expect(screen.getByText(/only an instance administrator/i)).toBeInTheDocument();
  });
});
