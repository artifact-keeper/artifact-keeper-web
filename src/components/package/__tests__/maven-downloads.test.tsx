// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { MavenDownloads, MavenFileActions, useLocalMaven } from "../maven-downloads";
import { PackageFileTree } from "../file-tree";

const { get, children, ticket } = vi.hoisted(() => ({
  get: vi.fn(), children: vi.fn(), ticket: vi.fn(),
}));
vi.mock("@/lib/api/repositories", () => ({ repositoriesApi: { get } }));
vi.mock("@/lib/api/tree", () => ({ treeApi: { getChildren: children } }));
vi.mock("@/lib/api/artifacts", () => ({
  artifactsApi: {
    createDownloadTicket: ticket,
    getDownloadUrl: (repo: string, path: string) => `/download/${repo}/${path}`,
    getAbsoluteDownloadUrl: (repo: string, path: string) => `https://example.org/download/${repo}/${path}`,
  },
}));

const repo = "releases";
const name = "org.example:demo";
const version = "1.0-SNAPSHOT";
const path = "org/example/demo/1.0-SNAPSHOT";
const file = "demo-1.0-20260101.123456-2+sources.jar";
const node = { id: "1", name: file, path: `${repo}/${path}/${file}`, type: "artifact", has_children: false };

function mount(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><TooltipProvider>{ui}</TooltipProvider></QueryClientProvider>);
}

function Gate({ format }: { format: string }) {
  return useLocalMaven(repo, format) ? <span>enabled</span> : null;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

describe("local Maven downloads", () => {
  it.each(["remote", "virtual", "local"])("checks the %s repository type", async (repo_type) => {
    get.mockResolvedValue({ repo_type });
    mount(<Gate format="maven" />);
    await waitFor(() => expect(get).toHaveBeenCalledWith(repo));
    if (repo_type === "local") expect(await screen.findByText("enabled")).toBeTruthy();
    else expect(screen.queryByText("enabled")).toBeNull();
  });

  it("skips repository requests for other formats", () => {
    mount(<Gate format="npm" />);
    expect(get).not.toHaveBeenCalled();
  });

  it("loads on demand and binds a ticket to the chosen timestamped file only", async () => {
    children.mockResolvedValue([
      { ...node, name: "nested", type: "folder", has_children: true },
      { ...node, name: "demo.pom", path: `${repo}/${path}/demo.pom` }, node,
    ]);
    ticket.mockResolvedValue("temporary");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    mount(<MavenDownloads repo={repo} name={name} version={version} />);
    expect(children).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Download files/ }));
    fireEvent.click(await screen.findByRole("button", { name: `Download ${file}` }));
    expect(children).toHaveBeenCalledWith({ repository_key: repo, path, include_metadata: true });
    expect(screen.queryByText("nested")).toBeNull();
    const encoded = path + "/" + encodeURIComponent(file);
    expect(ticket).toHaveBeenCalledWith(repo, encoded);
    await waitFor(() => expect(click).toHaveBeenCalledOnce());
    expect(click.mock.instances[0]).toMatchObject({ download: file });
    expect((click.mock.instances[0] as HTMLAnchorElement).getAttribute("href")).toBe(`/download/${repo}/${encoded}?ticket=temporary`);
  });

  it("copies a permanent URL in Files without requesting a ticket", async () => {
    children.mockResolvedValue([node]);
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    mount(<PackageFileTree repositoryKey={repo} packageName={name} format="maven"
      renderFileActions={(item) => <MavenFileActions repo={repo} node={item} />} />);
    fireEvent.click(await screen.findByRole("button", { name: /Copy download URL/ }));
    expect(writeText).toHaveBeenCalledWith(`https://example.org/download/${repo}/${path}/${encodeURIComponent(file)}`);
    expect(ticket).not.toHaveBeenCalled();
  });

  it("never guesses a filename when the directory is empty", async () => {
    children.mockResolvedValue([]);
    mount(<MavenDownloads repo={repo} name={name} version={version} />);
    fireEvent.click(screen.getByRole("button", { name: /Download files/ }));
    expect(await screen.findByText(/No files found/)).toBeTruthy();
    expect(ticket).not.toHaveBeenCalled();
  });
});
