// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PackageInstallCommand } from "../install-command";

const mocks = vi.hoisted(() => ({ list: vi.fn(), baseUrl: vi.fn(), copy: vi.fn() }));
vi.mock("@/lib/api/artifacts", () => ({ artifactsApi: { list: mocks.list } }));
vi.mock("@/lib/sdk-client", () => ({ getActiveInstanceBaseUrl: mocks.baseUrl }));

const props = {
  packageName: "my-dataset",
  version: "2026-08-28",
  format: "generic",
  repositoryKey: "my-generic",
};

function renderCommands(ui = <PackageInstallCommand {...props} />) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  mocks.list.mockReset();
  mocks.baseUrl.mockReturnValue("");
  mocks.copy.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: mocks.copy } });
});
afterEach(cleanup);

describe("PackageInstallCommand (#1263)", () => {
  it("copies all files across pages for exactly the selected version and shares the lookup across rows", async () => {
    mocks.list.mockResolvedValueOnce({
      items: [
        { path: "my-dataset/2026-08-28/data.tar.gz", version: "2026-08-28" },
        { path: "my-dataset/older/data.tar.gz", version: "older" },
        { path: "my-dataset-extra/2026-08-28/other.zip", version: "2026-08-28" },
      ],
      pagination: { total_pages: 2 },
    }).mockResolvedValueOnce({
      items: [
        { path: "my-dataset/2026-08-28/nested/data.tar.gz" },
        { path: "my-dataset/2026-08-280/not-this-version.zip" },
      ],
      pagination: { total_pages: 2 },
    });
    const { container } = renderCommands(<>
      <PackageInstallCommand {...props} />
      <PackageInstallCommand {...props} version="older" display="copy" />
    </>);
    expect(screen.getAllByRole("status")[0]).toHaveTextContent("Loading download commands");
    const buttons = await screen.findAllByRole("button", { name: "Copy install command" });
    expect(mocks.list).toHaveBeenNthCalledWith(2, "my-generic", {
      path_prefix: "my-dataset/", page: 2, per_page: 100,
    });
    const snippet = container.querySelector("pre")!.textContent!;
    expect(snippet.split("\n")).toHaveLength(2);
    expect(snippet).toContain("/2026-08-28/nested/data.tar.gz");
    expect(snippet).not.toContain("/v2026");
    expect(snippet).not.toMatch(/older|my-dataset-extra|not-this-version/);
    fireEvent.click(buttons[0]);
    await waitFor(() => expect(mocks.copy).toHaveBeenLastCalledWith(snippet));
    fireEvent.click(buttons[1]);
    await waitFor(() => expect(mocks.copy).toHaveBeenLastCalledWith(expect.stringContaining("/older/data.tar.gz")));
    expect(mocks.list).toHaveBeenCalledTimes(2);
  });

  it("does not fetch files for a native client command", () => {
    renderCommands(<PackageInstallCommand {...props} packageName="lodash" version="4.17.21" format="npm" />);
    expect(screen.getByText("npm install lodash@4.17.21")).toBeInTheDocument();
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("explains the token in a native command that needs one (#1371)", () => {
    const { container } = renderCommands(
      <PackageInstallCommand packageName="example.demo" version="1.0.0" format="vscode" repositoryKey="my-vscode" />,
    );
    expect(container.querySelector("pre")).toHaveTextContent(
      `${window.location.origin}/vscode/my-vscode/extensions/example/demo/1.0.0/download`,
    );
    expect(screen.getByText(/Set AK_TOKEN to an API token/)).toBeInTheDocument();
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("drops a removed file when its repository's artifacts are invalidated", async () => {
    mocks.list.mockResolvedValueOnce({
      items: [{ path: "my-dataset/2026-08-28/data.tar.gz" }],
      pagination: { total_pages: 1 },
    }).mockResolvedValueOnce({ items: [], pagination: { total_pages: 0 } });
    const client = new QueryClient();
    render(<QueryClientProvider client={client}><PackageInstallCommand {...props} /></QueryClientProvider>);
    await screen.findByRole("button", { name: "Copy install command" });
    await act(() => client.invalidateQueries({ queryKey: ["artifacts", props.repositoryKey] }));
    await screen.findByText("No files found for this version.");
    expect(screen.queryByRole("button", { name: "Copy install command" })).not.toBeInTheDocument();
  });

  it("uses the API origin and active-instance proxy for the copied URL", async () => {
    mocks.baseUrl.mockReturnValue("https://api.example/api/v1/instances/remote/proxy");
    mocks.list.mockResolvedValue({
      items: [{ path: "my-dataset/2026-08-28/data.tar.gz" }],
      pagination: { total_pages: 1 },
    });
    const { container } = renderCommands();
    await screen.findByRole("button", { name: "Copy install command" });
    expect(container.querySelector("pre")).toHaveTextContent(
      "https://api.example/api/v1/instances/remote/proxy/api/v1/repositories/my-generic/download/",
    );
  });

  it("shows a failure, not a partial copyable command, when a later page fails", async () => {
    mocks.list.mockResolvedValueOnce({
      items: [{ path: "my-dataset/2026-08-28/data.tar.gz" }],
      pagination: { total_pages: 2 },
    }).mockRejectedValueOnce(new Error("Forbidden"));
    renderCommands();
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load download commands");
    expect(screen.queryByRole("button", { name: "Copy install command" })).not.toBeInTheDocument();
  });

  it("does not invent a filename or latest version when no files or version are available", async () => {
    mocks.list.mockResolvedValue({ items: [], pagination: { total_pages: 0 } });
    renderCommands(<>
      <PackageInstallCommand {...props} />
      <PackageInstallCommand {...props} version={undefined} display="copy" />
    </>);
    await waitFor(() => expect(screen.getAllByText("No files found for this version.")).toHaveLength(2));
    expect(screen.queryByRole("button", { name: "Copy install command" })).not.toBeInTheDocument();
    expect(mocks.list).toHaveBeenCalledTimes(1);
  });

  it("does not reuse cached paths for an unspecified version", async () => {
    mocks.list.mockResolvedValue({
      items: [{ path: "my-dataset/undefined/data.tar.gz" }],
      pagination: { total_pages: 1 },
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = render(<QueryClientProvider client={client}>
      <PackageInstallCommand {...props} version="undefined" />
    </QueryClientProvider>);
    await screen.findByRole("button", { name: "Copy install command" });
    rerender(<QueryClientProvider client={client}>
      <PackageInstallCommand {...props} version={undefined} />
    </QueryClientProvider>);
    expect(screen.queryByRole("button", { name: "Copy install command" })).not.toBeInTheDocument();
  });

  it("refuses unsafe output paths instead of offering a copy button", async () => {
    mocks.list.mockResolvedValue({
      items: [{ path: "my-dataset/../escape", version: props.version }],
      pagination: { total_pages: 1 },
    });
    renderCommands();
    expect(await screen.findByText("1 file skipped: unsafe path.")).toHaveRole("status");
    expect(screen.queryByRole("button", { name: "Copy install command" })).not.toBeInTheDocument();
  });

  it("skips an unsafe path, says so, and keeps the commands for the other files", async () => {
    mocks.list.mockResolvedValue({
      items: [
        { path: "my-dataset/2026-08-28/data.tar.gz", version: props.version },
        { path: "my-dataset/../escape", version: props.version },
        { path: "my-dataset/2026-08-28//empty", version: props.version },
      ],
      pagination: { total_pages: 1 },
    });
    const { container } = renderCommands();
    await screen.findByRole("button", { name: "Copy install command" });
    const snippet = container.querySelector("pre")!.textContent!;
    expect(snippet.split("\n")).toHaveLength(1);
    expect(snippet).toContain("-o 'data.tar.gz'");
    expect(screen.getByText(/2 files skipped: unsafe path\./)).toBeInTheDocument();
    expect(screen.getByText(/For a public repository, remove the -H option\./)).toBeInTheDocument();
  });

  it("says a flat-layout format without a client command has no download command", () => {
    renderCommands(<PackageInstallCommand {...props} format="pacman" />);
    expect(screen.getByRole("status")).toHaveTextContent("No download command for this format.");
    expect(mocks.list).not.toHaveBeenCalled();
  });
});
