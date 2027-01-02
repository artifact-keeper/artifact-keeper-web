// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { FileViewer, type FileViewerProps } from "../file-viewer";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

// Mock treeApi.getContent
vi.mock("@/lib/api/tree", () => ({
  treeApi: {
    getContent: vi.fn(),
  },
}));

// Mock shiki highlighter - resolve immediately with a stub
vi.mock("@/lib/shiki", () => ({
  getHighlighter: vi.fn(() =>
    Promise.resolve({
      codeToHtml: (_code: string, _opts: unknown) =>
        '<pre class="shiki"><code>highlighted</code></pre>',
    })
  ),
}));

// Mock react-markdown with a simple pass-through
vi.mock("react-markdown", () => ({
  __esModule: true,
  default: ({ children }: { children: string }) => (
    <div data-testid="react-markdown">{children}</div>
  ),
}));

// Mock lucide-react icons to simple spans so we don't pull in SVG rendering
vi.mock("lucide-react", () => ({
  Download: (props: Record<string, unknown>) => (
    <span data-testid="icon-download" {...props} />
  ),
  X: (props: Record<string, unknown>) => (
    <span data-testid="icon-x" {...props} />
  ),
  FileWarning: (props: Record<string, unknown>) => (
    <span data-testid="icon-file-warning" {...props} />
  ),
  Loader2: (props: Record<string, unknown>) => (
    <span data-testid="icon-loader" {...props} />
  ),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

import { treeApi } from "@/lib/api/tree";

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
}

function renderFileViewer(overrides: Partial<FileViewerProps> = {}) {
  const props: FileViewerProps = {
    repositoryKey: "my-repo",
    filePath: "src/index.js",
    fileName: "index.js",
    fileSize: 1024,
    onClose: vi.fn(),
    ...overrides,
  };

  const queryClient = createQueryClient();

  const result = render(
    <QueryClientProvider client={queryClient}>
      <FileViewer {...props} />
    </QueryClientProvider>
  );

  return { ...result, props };
}

/** Create an ArrayBuffer from a string. */
function textBuffer(text: string): ArrayBuffer {
  return new TextEncoder().encode(text).buffer as ArrayBuffer;
}

/** Create an ArrayBuffer with binary (non-text) content. */
function binaryBuffer(): ArrayBuffer {
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x0d, 0x0a, 0x1a, 0x0a])
    .buffer as ArrayBuffer;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("FileViewer", () => {
  // ---- Header rendering ----

  it("renders the header with file name, size, download link, and close button", () => {
    // For a .js file the component will fetch content; mock it as pending
    (treeApi.getContent as Mock).mockReturnValue(new Promise(() => {}));

    renderFileViewer({ fileName: "index.js", fileSize: 2048 });

    // File name
    expect(screen.getByText("index.js")).toBeInTheDocument();
    // Formatted size (2 KiB)
    expect(screen.getByText("2 KiB")).toBeInTheDocument();
    // Download link
    const downloadLink = screen.getByRole("link", { name: /download .+/i });
    expect(downloadLink).toBeInTheDocument();
    expect(downloadLink).toHaveAttribute(
      "href",
      "/api/v1/repositories/my-repo/download/src/index.js"
    );
    // Close button
    expect(screen.getByRole("button", { name: /close file viewer/i })).toBeInTheDocument();
  });

  // ---- Loading state ----

  it("shows loading state while content is fetching", () => {
    (treeApi.getContent as Mock).mockReturnValue(new Promise(() => {}));

    renderFileViewer();

    expect(screen.getByText("Loading file...")).toBeInTheDocument();
  });

  // ---- Code renderer ----

  it("renders syntax-highlighted content for a .js file", async () => {
    const code = 'console.log("hello");';
    (treeApi.getContent as Mock).mockResolvedValue({
      data: textBuffer(code),
      contentType: "text/javascript",
      totalSize: code.length,
    });

    renderFileViewer({ fileName: "app.js", filePath: "src/app.js" });

    // Wait for the highlighted HTML to appear
    await waitFor(() => {
      expect(screen.getByText("highlighted")).toBeInTheDocument();
    });
  });

  // ---- Markdown renderer ----

  it("renders markdown content through ReactMarkdown", async () => {
    const md = "# Hello World";
    (treeApi.getContent as Mock).mockResolvedValue({
      data: textBuffer(md),
      contentType: "text/markdown",
      totalSize: md.length,
    });

    renderFileViewer({
      fileName: "README.md",
      filePath: "README.md",
    });

    await waitFor(() => {
      expect(screen.getByTestId("react-markdown")).toBeInTheDocument();
      expect(screen.getByText("# Hello World")).toBeInTheDocument();
    });
  });

  // ---- Image renderer ----

  it("encodes the path in the download URL (#1403)", () => {
    renderFileViewer({ fileName: "logo#1.png", filePath: "assets/logo#1.png" });
    expect(screen.getByRole("img")).toHaveAttribute(
      "src",
      "/api/v1/repositories/my-repo/download/assets/logo%231.png",
    );
  });

  it("renders an img tag with the download URL for image files", () => {
    // Image files skip fetch entirely, so getContent should not be called
    renderFileViewer({
      fileName: "logo.png",
      filePath: "assets/logo.png",
    });

    const img = screen.getByRole("img");
    expect(img).toHaveAttribute(
      "src",
      "/api/v1/repositories/my-repo/download/assets/logo.png"
    );
    expect(img).toHaveAttribute("alt", "logo.png");
    expect(treeApi.getContent).not.toHaveBeenCalled();
  });

  // ---- PDF renderer (#1282) ----

  describe("PDF preview", () => {
    const PDF_BYTES = "%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n";
    let fetchMock: Mock;
    let createObjectURL: Mock;
    let revokeObjectURL: Mock;
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;

    beforeEach(() => {
      fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
      createObjectURL = vi.fn(() => "blob:pdf-preview");
      revokeObjectURL = vi.fn();
      URL.createObjectURL = createObjectURL as unknown as typeof URL.createObjectURL;
      URL.revokeObjectURL = revokeObjectURL as unknown as typeof URL.revokeObjectURL;
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    });

    function renderPdf(overrides: Partial<FileViewerProps> = {}) {
      return renderFileViewer({
        fileName: "report.pdf",
        filePath: "docs/report.pdf",
        fileSize: PDF_BYTES.length,
        ...overrides,
      });
    }

    it("renders the PDF from a blob: URL, not the download URL", async () => {
      fetchMock.mockResolvedValue(
        new Response(PDF_BYTES, {
          status: 200,
          headers: {
            "content-type": "application/pdf",
            "content-security-policy": "sandbox; default-src 'none'; frame-ancestors 'none'",
          },
        }),
      );

      renderPdf();

      expect(screen.getByText("Loading preview...")).toBeInTheDocument();
      await waitFor(() => {
        expect(
          document.querySelector('object[type="application/pdf"]'),
        ).toHaveAttribute("data", "blob:pdf-preview");
      });

      expect(fetchMock).toHaveBeenCalledWith(
        "/api/v1/repositories/my-repo/download/docs/report.pdf",
        expect.objectContaining({ credentials: "include" }),
      );
      const blob = createObjectURL.mock.calls[0][0] as Blob;
      expect(blob.type).toBe("application/pdf");
      expect(blob.size).toBe(PDF_BYTES.length);
      expect(treeApi.getContent).not.toHaveBeenCalled();
    });

    it("types the blob as application/pdf whatever the server sent", async () => {
      fetchMock.mockResolvedValue(
        new Response(PDF_BYTES, {
          status: 200,
          headers: { "content-type": "application/octet-stream" },
        }),
      );

      renderPdf();

      await waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(1));
      expect((createObjectURL.mock.calls[0][0] as Blob).type).toBe(
        "application/pdf",
      );
    });

    it("revokes the blob URL on unmount", async () => {
      fetchMock.mockResolvedValue(new Response(PDF_BYTES, { status: 200 }));

      const { unmount } = renderPdf();
      await waitFor(() => {
        expect(
          document.querySelector('object[type="application/pdf"]'),
        ).toHaveAttribute("data", "blob:pdf-preview");
      });
      expect(revokeObjectURL).not.toHaveBeenCalled();

      unmount();

      expect(revokeObjectURL).toHaveBeenCalledWith("blob:pdf-preview");
    });

    it("aborts the fetch and creates no blob when unmounted while loading", async () => {
      let signal: AbortSignal | undefined;
      fetchMock.mockImplementation((_url: string, init: RequestInit) => {
        signal = init.signal ?? undefined;
        return new Promise(() => {});
      });

      const { unmount } = renderPdf();
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      unmount();

      expect(signal?.aborted).toBe(true);
      expect(createObjectURL).not.toHaveBeenCalled();
    });

    it("shows the download message when the fetch fails", async () => {
      fetchMock.mockResolvedValue(new Response("forbidden", { status: 403 }));

      renderPdf();

      await waitFor(() => {
        expect(
          screen.getByText(/Preview is not available in this browser/),
        ).toBeInTheDocument();
      });
      expect(screen.getByRole("link", { name: "Download the file" })).toHaveAttribute(
        "href",
        "/api/v1/repositories/my-repo/download/docs/report.pdf",
      );
      expect(document.querySelector("object")).toBeNull();
      expect(createObjectURL).not.toHaveBeenCalled();
    });

    it("shows the download message when the network request rejects", async () => {
      fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

      renderPdf();

      await waitFor(() => {
        expect(
          screen.getByText(/Preview is not available in this browser/),
        ).toBeInTheDocument();
      });
      expect(document.querySelector("object")).toBeNull();
    });

    it("shows the download message when the bytes are not a PDF", async () => {
      fetchMock.mockResolvedValue(
        new Response("<html><script>alert(1)</script></html>", { status: 200 }),
      );

      renderPdf();

      await waitFor(() => {
        expect(
          screen.getByText(/Preview is not available in this browser/),
        ).toBeInTheDocument();
      });
      expect(createObjectURL).not.toHaveBeenCalled();
    });

    it("does not fetch a PDF larger than the preview cap", () => {
      renderPdf({ fileSize: 26 * 1024 * 1024 });

      expect(
        screen.getByText(/Preview is not available in this browser/),
      ).toBeInTheDocument();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(document.querySelector("object")).toBeNull();
    });

    it("stops when the response declares a length above the cap", async () => {
      fetchMock.mockResolvedValue(
        new Response(PDF_BYTES, {
          status: 200,
          headers: { "content-length": String(26 * 1024 * 1024) },
        }),
      );

      renderPdf({ fileSize: undefined });

      await waitFor(() => {
        expect(
          screen.getByText(/Preview is not available in this browser/),
        ).toBeInTheDocument();
      });
      expect(createObjectURL).not.toHaveBeenCalled();
    });

    it("stops reading a body that grows past the cap", async () => {
      const chunk = new Uint8Array(1024 * 1024);
      chunk.set(new TextEncoder().encode("%PDF-1.7\n"));
      let sent = 0;
      const cancel = vi.fn();
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          sent++;
          controller.enqueue(chunk);
        },
        cancel,
      });
      fetchMock.mockResolvedValue(new Response(body, { status: 200 }));

      renderPdf({ fileSize: undefined });

      await waitFor(() => {
        expect(
          screen.getByText(/Preview is not available in this browser/),
        ).toBeInTheDocument();
      });
      expect(cancel).toHaveBeenCalled();
      expect(sent).toBeLessThan(30);
      expect(createObjectURL).not.toHaveBeenCalled();
    });
  });

  // ---- Binary renderer ----

  it("renders hex dump for unknown binary file types", async () => {
    const buf = binaryBuffer();
    (treeApi.getContent as Mock).mockResolvedValue({
      data: buf,
      contentType: "application/octet-stream",
      totalSize: buf.byteLength,
    });

    renderFileViewer({
      fileName: "data.bin",
      filePath: "data.bin",
    });

    await waitFor(() => {
      // The binary renderer shows "Binary file (X B)"
      expect(screen.getByText(/Binary file/)).toBeInTheDocument();
    });

    // A hex dump should include the offset prefix
    expect(screen.getByText(/00000000/)).toBeInTheDocument();
  });

  // ---- Close button ----

  it("calls onClose when the close button is clicked", async () => {
    (treeApi.getContent as Mock).mockReturnValue(new Promise(() => {}));

    const { props } = renderFileViewer();
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: /close file viewer/i }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  // ---- Download link ----

  it("has a download link with the correct href", () => {
    (treeApi.getContent as Mock).mockReturnValue(new Promise(() => {}));

    renderFileViewer({
      repositoryKey: "npm-local",
      filePath: "package/lib/index.js",
      fileName: "index.js",
    });

    const downloadLink = screen.getByRole("link", { name: /download .+/i });
    expect(downloadLink.tagName).toBe("A");
    expect(downloadLink).toHaveAttribute(
      "href",
      "/api/v1/repositories/npm-local/download/package/lib/index.js"
    );
  });

  it("links the download to the format route when one is given (#1330)", () => {
    (treeApi.getContent as Mock).mockReturnValue(new Promise(() => {}));

    renderFileViewer({
      repositoryKey: "npm-remote",
      filePath: "is-odd/-/is-odd-3.0.1.tgz",
      fileName: "is-odd-3.0.1.tgz",
      downloadPath: "/npm/npm-remote/is-odd/-/is-odd-3.0.1.tgz",
    });

    expect(screen.getByRole("link", { name: /download .+/i })).toHaveAttribute(
      "href",
      "/npm/npm-remote/is-odd/-/is-odd-3.0.1.tgz"
    );
  });
});
