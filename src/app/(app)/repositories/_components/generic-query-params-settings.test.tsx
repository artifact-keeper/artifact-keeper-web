// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import type { Repository } from "@/types";
import { ApiError } from "@/lib/api/fetch";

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
    setGenericForwardedQueryParams: (...args: unknown[]) => mockSet(...args),
  },
}));

const mockHealth = vi.fn();
vi.mock("@/lib/api/admin", () => ({
  adminApi: { getHealth: () => mockHealth() },
}));

import { GenericQueryParamsSettings } from "./generic-query-params-settings";
import { toast } from "sonner";

function makeRepo(overrides: Partial<Repository> = {}): Repository {
  return {
    id: "r1",
    key: "go-dl",
    name: "Go downloads",
    format: "generic",
    repo_type: "remote",
    is_public: false,
    storage_used_bytes: 0,
    generic_forwarded_query_params: [],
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
  return data ? <GenericQueryParamsSettings repository={data} canEdit={canEdit} /> : null;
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

const input = () => screen.findByLabelText("Forwarded query parameters");
const entries = () =>
  within(screen.getByRole("list", { name: "Forwarded query parameters entries" }))
    .getAllByRole("listitem")
    .map((li) => li.textContent);

function add(field: HTMLElement, name: string) {
  fireEvent.change(field, { target: { value: name } });
  fireEvent.keyDown(field, { key: "Enter" });
}

describe("GenericQueryParamsSettings", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ["a Generic Local", { repo_type: "local" as const, generic_forwarded_query_params: undefined }],
    ["a Generic Virtual", { repo_type: "virtual" as const, generic_forwarded_query_params: undefined }],
    ["an npm Remote", { format: "npm" as const, generic_forwarded_query_params: undefined }],
  ])("renders nothing on %s", async (_label, overrides) => {
    const { container } = renderWith(makeRepo(overrides));
    await waitFor(() => expect(mockHealth).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it.each(["1.12.4", "1.13.0-rc.1"])("renders nothing on a backend reporting %s", async (version) => {
    const { container } = renderWith(makeRepo({ generic_forwarded_query_params: undefined }), { version });
    await waitFor(() => expect(mockHealth).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the list on an unknown version when the response carries it", async () => {
    renderWith(makeRepo({ generic_forwarded_query_params: ["mode"] }), { version: "dev" });
    await input();
    expect(entries()).toEqual(["mode"]);
  });

  it("shows the saved list with its help text", async () => {
    renderWith(makeRepo({ generic_forwarded_query_params: ["include", "mode"] }));
    const field = await input();
    expect(entries()).toEqual(["include", "mode"]);
    expect(field).toHaveAccessibleDescription(/each forwarded value is cached on its own/i);
    expect(field).toHaveAccessibleDescription(/artifact-keeper#6712/);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("adds a name, saves the list and reads it back", async () => {
    mockSet.mockResolvedValue(makeRepo({ generic_forwarded_query_params: ["include", "mode"] }));
    const { queryClient } = renderWith(makeRepo({ generic_forwarded_query_params: ["mode"] }));
    add(await input(), "include");
    expect(entries()).toEqual(["mode", "include"]);

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(mockSet).toHaveBeenCalledWith("go-dl", ["mode", "include"]));
    await waitFor(() => expect(entries()).toEqual(["include", "mode"]));
    expect(
      queryClient.getQueryData<Repository>(["repository", "go-dl"])?.generic_forwarded_query_params
    ).toEqual(["include", "mode"]);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(toast.success).toHaveBeenCalledWith("Forwarded query parameters saved");
  });

  it("clears the list with an empty save", async () => {
    mockSet.mockResolvedValue(makeRepo({ generic_forwarded_query_params: [] }));
    renderWith(makeRepo({ generic_forwarded_query_params: ["mode"] }));
    await input();
    fireEvent.click(screen.getByRole("button", { name: "Remove mode" }));
    expect(screen.getByText("None")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(mockSet).toHaveBeenCalledWith("go-dl", []));
  });

  it("holds Save while a typed name is not added", async () => {
    renderWith(makeRepo({ generic_forwarded_query_params: ["mode"] }));
    const field = await input();
    fireEvent.click(screen.getByRole("button", { name: "Remove mode" }));
    fireEvent.change(field, { target: { value: "include" } });
    expect(screen.getByText(/'include' is not in the list yet/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

    fireEvent.keyDown(field, { key: "Enter" });

    expect(screen.queryByText(/is not in the list yet/)).toBeNull();
    expect(screen.getByRole("button", { name: "Save" })).not.toBeDisabled();
  });

  it("discards an edit", async () => {
    renderWith(makeRepo({ generic_forwarded_query_params: ["mode"] }));
    add(await input(), "include");
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(entries()).toEqual(["mode"]);
    expect(mockSet).not.toHaveBeenCalled();
  });

  it.each([
    ["token", /never forwarded/],
    ["X-Amz-Signature", /never forwarded/],
    ["a/b", /only letters, digits/i],
    ["mode", /already in the list/i],
  ])("refuses %s before sending", async (name, message) => {
    renderWith(makeRepo({ generic_forwarded_query_params: ["mode"] }));
    add(await input(), name);
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(entries()).toEqual(["mode"]);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("refuses a 17th name", async () => {
    const full = Array.from({ length: 16 }, (_, i) => `p${i}`);
    renderWith(makeRepo({ generic_forwarded_query_params: full }));
    add(await input(), "one-more");
    expect(screen.getByRole("alert")).toHaveTextContent(/at most 16 parameters/i);
    expect(entries()).toHaveLength(16);
  });

  it("keeps the edit and shows the backend's message when it refuses", async () => {
    mockSet.mockRejectedValue(
      new ApiError(
        400,
        JSON.stringify({ code: "VALIDATION_ERROR", message: "generic_forwarded_query_params: 'Sig' is a credential" })
      )
    );
    renderWith(makeRepo());
    add(await input(), "include");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText(/Not saved:/)).toHaveTextContent(
      "Not saved: generic_forwarded_query_params: 'Sig' is a credential"
    );
    expect(entries()).toEqual(["include"]);
    expect(screen.getByRole("button", { name: "Save" })).not.toBeDisabled();
  });

  it("is read-only for a caller who cannot administer the repository", async () => {
    renderWith(makeRepo({ generic_forwarded_query_params: ["mode"] }), { canEdit: false });
    await screen.findByRole("heading", { name: "Query Forwarding" });
    expect(entries()).toEqual(["mode"]);
    expect(screen.queryByLabelText("Forwarded query parameters")).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove mode" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.getByText(/only an instance administrator/i)).toBeInTheDocument();
  });
});
