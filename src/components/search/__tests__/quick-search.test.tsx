// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { push, quickSearch } = vi.hoisted(() => ({ push: vi.fn(), quickSearch: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/api/search", () => ({ searchApi: { quickSearch } }));

import { QuickSearch } from "../quick-search";

function artifact(id: string, name: string, path: string) {
  return { id, type: "artifact", name, path, repository_key: "files", created_at: "2026-01-01T00:00:00Z" };
}

// cmdk itself is not mocked: its own filter and selection are what these tests are about.
describe("QuickSearch", () => {
  beforeEach(() => {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    Element.prototype.scrollIntoView = vi.fn();
    vi.clearAllMocks();
  });
  afterEach(cleanup);

  async function typeQuery(text: string) {
    const user = userEvent.setup();
    render(<QuickSearch open onOpenChange={vi.fn()} />);
    await user.type(screen.getByRole("combobox"), text);
    return user;
  }

  it("lists every hit of the server, also those that match by path or version (#1365)", async () => {
    quickSearch.mockResolvedValue([
      artifact("a1", "demo-05.bin", "dir/demo-05.bin"),
      artifact("a2", "other.txt", "x/0.0.8/other.txt"),
    ]);
    await typeQuery("dir/demo-05");

    expect(await screen.findByText("demo-05.bin")).toBeInTheDocument();
    expect(screen.getByText("other.txt")).toBeInTheDocument();
    expect(screen.getByText("Search for more results...")).toBeInTheDocument();
  });

  it("does not keep the hits of the previous query while the next one runs (#1365)", async () => {
    quickSearch.mockResolvedValueOnce([artifact("a1", "demo-05.bin", "dir/demo-05.bin")]);
    const user = await typeQuery("demo");
    await screen.findByText("demo-05.bin");

    quickSearch.mockReturnValue(new Promise(() => {}));
    await user.type(screen.getByRole("combobox"), "x");
    expect(screen.queryByText("demo-05.bin")).not.toBeInTheDocument();
  });

  it("ignores a late answer to an older query (#1365)", async () => {
    let answerFirst: (hits: unknown[]) => void = () => {};
    quickSearch.mockReturnValueOnce(new Promise((resolve) => { answerFirst = resolve; }));
    const user = await typeQuery("demo");
    await waitFor(() => expect(quickSearch).toHaveBeenCalledTimes(1));

    quickSearch.mockResolvedValueOnce([artifact("a2", "demox.bin", "demox.bin")]);
    await user.type(screen.getByRole("combobox"), "x");
    await screen.findByText("demox.bin");
    answerFirst([artifact("a1", "demo-05.bin", "dir/demo-05.bin")]);

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.getByText("demox.bin")).toBeInTheDocument();
    expect(screen.queryByText("demo-05.bin")).not.toBeInTheDocument();
  });

  it("selects one row at a time among hits with the same name (#1449)", async () => {
    quickSearch.mockResolvedValue([
      artifact("jar", "demo", "com/example/demo/1.0.0/demo-1.0.0.jar"),
      artifact("pom", "demo", "com/example/demo/1.0.0/demo-1.0.0.pom"),
      artifact("tools", "demo-tools", "com/example/demo-tools/1.0.0/demo-tools-1.0.0.jar"),
    ]);
    const user = await typeQuery("demo");
    await screen.findByText("demo-tools");
    const selected = () =>
      screen.getAllByRole("option").filter((o) => o.getAttribute("data-selected") === "true");

    expect(selected()).toHaveLength(1);
    await user.keyboard("{ArrowDown}");
    expect(selected()).toHaveLength(1);
    expect(selected()[0]).toHaveTextContent("demo-1.0.0.pom");

    await user.keyboard("{Enter}");
    expect(push).toHaveBeenCalledWith(
      `/repositories/files?path=${encodeURIComponent("com/example/demo/1.0.0/demo-1.0.0.pom")}`
    );
  });

  it("says that the search failed and can try again (#1369)", async () => {
    quickSearch.mockRejectedValueOnce(new Error("503"));
    const user = await typeQuery("demo");

    expect(await screen.findByRole("alert")).toHaveTextContent("The search failed.");
    expect(screen.queryByText(/No results found/)).not.toBeInTheDocument();

    quickSearch.mockResolvedValueOnce([artifact("a1", "demo.txt", "demo.txt")]);
    await user.click(screen.getByText("Try again"));
    expect(await screen.findByText("demo.txt")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
