// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// jsdom is missing APIs that Radix Dialog relies on.
beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
});

// -- react-query mock: distinguish the plugins list from the plugin-config query --
interface MutationConfig {
  mutationFn: (...a: unknown[]) => unknown;
  onSuccess?: (...a: unknown[]) => void;
  onError?: (...a: unknown[]) => void;
}
const mutationConfigs: MutationConfig[] = [];
const mutates = Array.from({ length: 6 }, () => vi.fn());
let configQueryFn: () => unknown = () => undefined;
const mockInvalidate = vi.fn();
let pluginsResp: {
  data: unknown;
  isLoading?: boolean;
  isFetching?: boolean;
} = { data: { items: [], total: 0 }, isLoading: false };
let configResp: { data: unknown; isError?: boolean; error?: unknown } = {
  data: {},
  isError: false,
};

vi.mock("@tanstack/react-query", () => ({
  useQuery: (opts: {
    queryKey: unknown[];
    queryFn: () => unknown;
    enabled?: boolean;
  }) => {
    const key = (opts.queryKey as string[])[0];
    if (opts.enabled !== false) {
      try {
        opts.queryFn();
      } catch {
        /* ignore */
      }
    }
    if (key === "plugin-config") configQueryFn = opts.queryFn;
    return key === "plugin-config" ? configResp : pluginsResp;
  },
  useMutation: (config: MutationConfig) => {
    // The page calls its six mutations in the same order on every render.
    const mutate = mutates[mutationConfigs.length % 6];
    mutationConfigs.push(config);
    return { mutate, isPending: false };
  },
  useQueryClient: () => ({ invalidateQueries: mockInvalidate }),
}));

const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();
vi.mock("sonner", () => ({
  toast: {
    success: (...a: unknown[]) => mockToastSuccess(...a),
    error: (...a: unknown[]) => mockToastError(...a),
  },
}));

// SDK is imported for its side effect + named functions.
vi.mock("@/lib/sdk-client", () => ({}));
const sdk = vi.hoisted(() => ({
  listPlugins: vi.fn(async () => ({ data: { items: [] }, error: null })),
  getPluginConfig: vi.fn(async () => ({ data: { items: [] }, error: null })),
  enablePlugin: vi.fn(async () => ({ error: null })),
  disablePlugin: vi.fn(async () => ({ error: null })),
  uninstallPlugin: vi.fn(async () => ({ error: null })),
  updatePluginConfig: vi.fn(async () => ({ error: null })),
  installFromGit: vi.fn(async () => ({ data: { name: "p" }, error: null })),
  installFromZip: vi.fn(async () => ({ data: { name: "p" }, error: null })),
}));
vi.mock("@artifact-keeper/sdk", () => sdk);

let isAdmin = true;
vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => ({ user: { is_admin: isAdmin } }),
}));

// -- lightweight UI mocks so Radix-heavy primitives render deterministically --
vi.mock("@/components/common/data-table", () => ({
  DataTable: ({
    columns,
    data,
  }: {
    columns: Array<{ id: string; cell?: (row: unknown) => React.ReactNode }>;
    data: unknown[];
  }) => (
    <table>
      <tbody>
        {data.map((row, i) => (
          <tr key={i}>
            {columns.map((c) => (
              <td key={c.id}>{c.cell ? c.cell(row) : null}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  ),
}));

const passthrough = vi.hoisted(
  () =>
    ({ children }: { children?: React.ReactNode }) =>
      children,
);
vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: passthrough,
  TooltipTrigger: passthrough,
  // Wrap content in its own element so each tooltip label is individually
  // queryable by text (bare-string children would merge into one node).
  TooltipContent: ({ children }: { children?: React.ReactNode }) => (
    <span>{children}</span>
  ),
}));
vi.mock("@/components/ui/tabs", () => ({
  Tabs: passthrough,
  TabsList: passthrough,
  TabsTrigger: passthrough,
  TabsContent: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/ui/select", () => ({
  Select: passthrough,
  SelectTrigger: passthrough,
  SelectValue: passthrough,
  SelectContent: passthrough,
  SelectItem: passthrough,
}));
vi.mock("@/components/common/page-header", () => ({
  PageHeader: ({ actions }: { actions?: React.ReactNode }) => <div>{actions}</div>,
}));
vi.mock("@/components/common/empty-state", () => ({
  EmptyState: ({ title }: { title?: string }) => <div>{title}</div>,
}));
vi.mock("@/components/common/status-badge", () => ({
  StatusBadge: ({ status }: { status?: string }) => <span>{status}</span>,
}));

import PluginsPage from "./page";

const PLUGIN = {
  id: "p1",
  name: "acme-handler",
  version: "1.0.0",
  plugin_type: "format_handler" as const,
  status: "active" as const,
  installed_at: "2026-06-01T00:00:00Z",
  updated_at: "2026-06-01T00:00:00Z",
};

beforeEach(() => {
  mutationConfigs.length = 0;
  vi.clearAllMocks();
  isAdmin = true;
  pluginsResp = { data: { items: [PLUGIN], total: 1 }, isLoading: false };
  configResp = { data: {}, isError: false };
});
afterEach(() => cleanup());

describe("PluginsPage — Configure gating (#2512)", () => {
  it("shows the Configure affordance to admins", () => {
    render(<PluginsPage />);
    expect(
      screen.getByRole("button", { name: /configure acme-handler/i }),
    ).toBeInTheDocument();
  });

  it("hides the Configure affordance from non-admins", () => {
    isAdmin = false;
    render(<PluginsPage />);
    expect(
      screen.queryByRole("button", { name: /configure acme-handler/i }),
    ).not.toBeInTheDocument();
  });

  it("offers a non-admin no action the server refuses (#1472)", () => {
    isAdmin = false;
    render(<PluginsPage />);
    expect(screen.getByText("acme-handler")).toBeInTheDocument();
    for (const label of ["Install Plugin", "Disable", "Uninstall"]) {
      expect(screen.queryByText(label)).not.toBeInTheDocument();
    }
  });

  it("does not fetch plugin config for non-admins (query disabled)", () => {
    isAdmin = false;
    render(<PluginsPage />);
    expect(sdk.getPluginConfig).not.toHaveBeenCalled();
  });
});

describe("PluginsPage — config 403 handling", () => {
  it("shows a not-authorized state when the config fetch is forbidden", async () => {
    const user = userEvent.setup();
    configResp = { data: undefined, isError: true, error: { status: 403 } };
    render(<PluginsPage />);
    await user.click(
      screen.getByRole("button", { name: /configure acme-handler/i }),
    );
    expect(
      await screen.findByText(/don't have permission to view or edit/i),
    ).toBeInTheDocument();
  });

  it("shows a generic error state for a non-403 config failure", async () => {
    const user = userEvent.setup();
    configResp = { data: undefined, isError: true, error: new Error("boom") };
    render(<PluginsPage />);
    await user.click(
      screen.getByRole("button", { name: /configure acme-handler/i }),
    );
    expect(await screen.findByText("boom")).toBeInTheDocument();
  });

  it("renders the config form when the fetch succeeds", async () => {
    const user = userEvent.setup();
    configResp = {
      data: {
        plugin_id: "p1",
        config: { room: "r1", retries: 3 },
        schema: { properties: { room: { type: "string", description: "Chat room" } } },
      },
      isError: false,
    };
    render(<PluginsPage />);
    await user.click(
      screen.getByRole("button", { name: /configure acme-handler/i }),
    );
    expect(await screen.findByLabelText("room")).toHaveValue("r1");
    expect(screen.getByText("Chat room")).toBeInTheDocument();
    expect(screen.getByLabelText("retries")).toHaveValue("3");

    // Saving keeps the untouched number a number (#1425).
    await user.clear(screen.getByLabelText("room"));
    await user.type(screen.getByLabelText("room"), "r2");
    await user.click(screen.getByRole("button", { name: "Save Configuration" }));
    expect(mutates[3]).toHaveBeenCalledWith({ id: "p1", config: { room: "r2", retries: 3 } });
  });

  it("reads the config as the server sends it (#1425)", async () => {
    const user = userEvent.setup();
    render(<PluginsPage />);
    const answer = { plugin_id: "p1", config: { room: "r1" }, schema: null };
    sdk.getPluginConfig.mockResolvedValue({ data: answer, error: null } as never);
    await user.click(
      screen.getByRole("button", { name: /configure acme-handler/i }),
    );
    await expect(configQueryFn()).resolves.toEqual(answer);
  });

  it("save-config mutation reports a 403 via an error toast (graceful)", () => {
    render(<PluginsPage />);
    // order: enable, disable, uninstall, saveConfig, installGit, installZip
    const saveConfig = mutationConfigs[3];
    saveConfig.onError?.({ status: 403 });
    expect(mockToastError).toHaveBeenCalledTimes(1);
  });
});

describe("PluginsPage - ZIP upload (#1424)", () => {
  it("hands the file to the SDK in a plain object", () => {
    render(<PluginsPage />);
    const file = new File(["zip"], "plugin.zip");
    mutationConfigs[5].mutationFn(file);
    expect(sdk.installFromZip).toHaveBeenCalledWith({ body: { file } });
  });
});
