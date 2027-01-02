// @vitest-environment jsdom
import React from "react";
import { INVALID_RULE_NOTE } from "@/lib/api/curation-rules";
import {
  describe,
  it,
  expect,
  vi,
  beforeAll,
  beforeEach,
  afterEach,
} from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, within, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { serveRepositories } from "@/hooks/__mocks__/served-repositories";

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

interface MutationConfig {
  mutationFn: (...a: unknown[]) => unknown;
  onSuccess?: (...a: unknown[]) => void;
  onError?: (...a: unknown[]) => void;
}
const mutationConfigs: MutationConfig[] = [];
const mutateFns: Array<ReturnType<typeof vi.fn>> = [];
const mockInvalidate = vi.fn();
let rulesResponse: {
  data: unknown;
  isLoading?: boolean;
  isError?: boolean;
  error?: unknown;
} = { data: [], isLoading: false };

vi.mock("@/components/common/repository-picker");
vi.mock("@/hooks/use-repositories");
vi.mock("@tanstack/react-query", () => ({
  useQuery: (opts: {
    queryKey: unknown[];
    queryFn: () => unknown;
    enabled?: boolean;
  }) => {
    if (opts.enabled !== false) {
      try {
        opts.queryFn();
      } catch {
        /* ignore */
      }
    }
    return { refetch: vi.fn(), isFetching: false, ...rulesResponse };
  },
  useMutation: (config: MutationConfig) => {
    mutationConfigs.push(config);
    const mutate = vi.fn();
    mutateFns.push(mutate);
    return { mutate, isPending: false };
  },
  useQueryClient: () => ({ invalidateQueries: mockInvalidate }),
}));

const mockToastSuccess = vi.fn();
vi.mock("sonner", () => ({
  toast: {
    success: (...a: unknown[]) => mockToastSuccess(...a),
    error: vi.fn(),
  },
}));

const api = { list: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() };
vi.mock("@/lib/api/curation-rules", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/api/curation-rules")
  >("@/lib/api/curation-rules");
  return {
    ...actual,
    curationRulesApi: {
      list: (...a: unknown[]) => api.list(...a),
      get: (...a: unknown[]) => api.get(...a),
      create: (...a: unknown[]) => api.create(...a),
      update: (...a: unknown[]) => api.update(...a),
      remove: (...a: unknown[]) => api.remove(...a),
    },
  };
});
vi.mock("@/lib/api/repositories", () => ({
  repositoriesApi: { list: vi.fn() },
}));

// Native <select> stub for jsdom (project convention in this admin dir).
vi.mock("@/components/ui/select", () => ({
  Select: ({
    value,
    onValueChange,
    children,
  }: {
    value?: string;
    onValueChange?: (v: string) => void;
    children: React.ReactNode;
  }) => {
    const items: Array<{ value: string; label: string }> = [];
    let ariaLabel = "";
    React.Children.forEach(children, (c) => {
      if (!React.isValidElement(c)) return;
      const el = c as React.ReactElement<{
        "aria-label"?: string;
        children?: React.ReactNode;
      }>;
      if (el.props["aria-label"]) ariaLabel = el.props["aria-label"];
      React.Children.forEach(el.props.children, (s) => {
        if (
          React.isValidElement(s) &&
          (s.props as Record<string, unknown>).value
        ) {
          const p = s.props as { value: string; children: React.ReactNode };
          items.push({ value: p.value, label: String(p.children) });
        }
      });
    });
    return (
      <select
        aria-label={ariaLabel || undefined}
        value={value}
        onChange={(e) => onValueChange?.(e.target.value)}
      >
        <option value="" />
        {items.map((i) => (
          <option key={i.value} value={i.value}>
            {i.label}
          </option>
        ))}
      </select>
    );
  },
  SelectTrigger: ({ children, ...p }: { children: React.ReactNode }) => (
    <span {...p}>{children}</span>
  ),
  SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  SelectItem: ({
    value,
    children,
  }: {
    value: string;
    children: React.ReactNode;
  }) => <option value={value}>{children}</option>,
}));

vi.mock("@/components/ui/switch", () => ({
  Switch: ({
    checked,
    onCheckedChange,
    id,
  }: {
    checked?: boolean;
    onCheckedChange?: (v: boolean) => void;
    id?: string;
  }) => (
    <input
      type="checkbox"
      role="switch"
      id={id}
      checked={!!checked}
      onChange={(e) => onCheckedChange?.(e.target.checked)}
    />
  ),
}));

import { CurationRulesManager, toRequest, condaVersionHelp } from "./curation-rules-manager";

const PATTERN_RULE = {
  id: "r1",
  staging_repo_id: "repo1",
  package_pattern: "left-*",
  version_constraint: "*",
  architecture: "*",
  action: "block",
  priority: 50,
  reason: "known-bad",
  rule_type: "pattern",
  config: {},
  scope: "repository",
  enabled: true,
};
const POP_RULE = {
  id: "r2",
  staging_repo_id: null,
  package_pattern: "*",
  version_constraint: "*",
  architecture: "*",
  action: "flag",
  priority: 100,
  reason: null,
  rule_type: "popularity",
  config: {
    min_downloads: 500,
    typosquat_check: true,
    homoglyph_check: true,
    affix_check: true,
    affix_max_downloads: 2000,
    max_distance: 1,
    action: "block",
  },
  scope: "global",
  enabled: false,
};
const REPOS = {
  items: [{ id: "repo1", key: "staging-npm", repo_type: "staging" }],
};

const saveMutate = () => mutateFns[mutateFns.length - 2];
const deleteMutate = () => mutateFns[mutateFns.length - 1];

beforeEach(() => {
  mutationConfigs.length = 0;
  mutateFns.length = 0;
  vi.clearAllMocks();
  rulesResponse = { data: [], isLoading: false };
  serveRepositories([]);
});
afterEach(() => cleanup());

describe("CurationRulesManager", () => {
  it("shows the empty state", () => {
    render(<CurationRulesManager />);
    expect(screen.getByText(/No curation rules yet/i)).toBeInTheDocument();
  });

  it("shows a skeleton while loading", () => {
    rulesResponse = { data: undefined, isLoading: true };
    render(<CurationRulesManager />);
    expect(screen.queryByText(/No curation rules yet/i)).not.toBeInTheDocument();
  });

  it("shows an error state with retry", () => {
    rulesResponse = {
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error("x"),
    };
    render(<CurationRulesManager />);
    expect(
      screen.getByText(/Couldn't load curation rules/i),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument();
  });

  it("lists rules across engine types with resolved scope + action", () => {
    rulesResponse = { data: [PATTERN_RULE, POP_RULE], isLoading: false };
    serveRepositories(REPOS.items);
    render(<CurationRulesManager />);
    // "Pattern" appears as both a column header and the pattern rule's type.
    expect(screen.getAllByText("Pattern").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Popularity")).toBeInTheDocument();
    expect(screen.getByText("left-*")).toBeInTheDocument();
    // repository-scoped rule resolves its repo key
    expect(screen.getByText("staging-npm")).toBeInTheDocument();
    // global-scoped rule shows "global"
    expect(screen.getByText("global")).toBeInTheDocument();
    // both rules block: one by its action, one by its config; + disabled badge
    expect(screen.getAllByText("block")).toHaveLength(2);
    expect(screen.getByText("disabled")).toBeInTheDocument();
  });

  it("creates a default pattern rule", async () => {
    const user = userEvent.setup();
    serveRepositories(REPOS.items);
    render(<CurationRulesManager />);
    await user.click(screen.getByRole("button", { name: /new rule/i }));
    await user.click(screen.getByRole("button", { name: /^Create$/i }));
    expect(saveMutate()).toHaveBeenCalledWith(
      expect.objectContaining({
        id: null,
        form: expect.objectContaining({ rule_type: "pattern" }),
      }),
    );
  });

  it("switches the config sub-form to publisher-trust and requires publishers", async () => {
    const user = userEvent.setup();
    render(<CurationRulesManager />);
    await user.click(screen.getByRole("button", { name: /new rule/i }));
    await user.selectOptions(
      screen.getByLabelText("Rule type"),
      "publisher_trust",
    );
    // sub-form is revealed
    const publishers = screen.getByLabelText(/Trusted publishers/i);
    expect(publishers).toBeInTheDocument();
    // Create is disabled until a publisher is entered
    const create = screen.getByRole("button", { name: /^Create$/i });
    expect(create).toBeDisabled();
    await user.type(publishers, "github.com/acme");
    expect(create).toBeEnabled();
    await user.click(create);
    expect(saveMutate()).toHaveBeenCalledWith(
      expect.objectContaining({
        form: expect.objectContaining({
          rule_type: "publisher_trust",
          trusted_publishers: "github.com/acme",
        }),
      }),
    );
  });

  it("reveals homoglyph/affix fields only when the typo-squat toggle is on", async () => {
    const user = userEvent.setup();
    render(<CurationRulesManager />);
    await user.click(screen.getByRole("button", { name: /new rule/i }));
    await user.selectOptions(screen.getByLabelText("Rule type"), "popularity");
    // min_downloads is always visible for popularity
    expect(screen.getByLabelText(/Min downloads/i)).toBeInTheDocument();
    // typosquat defaults on -> nested checks visible
    expect(screen.getByLabelText(/Homoglyph check/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Max edit distance/i)).toBeInTheDocument();
    // toggle typosquat off -> nested checks hidden
    await user.click(screen.getByLabelText(/Typo-squat check/i));
    expect(screen.queryByLabelText(/Homoglyph check/i)).not.toBeInTheDocument();
    // affix_max_downloads only appears once affix check is on
    await user.click(screen.getByLabelText(/Typo-squat check/i)); // back on
    expect(
      screen.queryByLabelText(/Affix max downloads/i),
    ).not.toBeInTheDocument();
    await user.click(screen.getByLabelText(/^Affix check/i));
    expect(screen.getByLabelText(/Affix max downloads/i)).toBeInTheDocument();
  });

  it.each([
    [{ action: "flag" }, "flag"],
    [{}, "flag"],
    [{ action: "block", block_typosquat: true }, "block"],
    [{ block_typosquat: true }, "flag, blocks typosquats"],
    [{ block_typosquat: true, typosquat_check: false }, "flag"],
  ])("lists a popularity rule with config %j as %s (#1466)", (config, label) => {
    rulesResponse = { data: [{ ...POP_RULE, action: "allow", config }], isLoading: false };
    render(<CurationRulesManager />);
    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.queryByText("allow")).not.toBeInTheDocument();
  });

  it("round-trips an existing popularity rule into the edit form", async () => {
    const user = userEvent.setup();
    rulesResponse = { data: [POP_RULE], isLoading: false };
    render(<CurationRulesManager />);
    await user.click(
      screen.getByRole("button", { name: /Edit popularity rule/i }),
    );
    expect((screen.getByLabelText(/Min downloads/i) as HTMLInputElement).value).toBe(
      "500",
    );
    expect(
      (screen.getByLabelText(/Max edit distance/i) as HTMLInputElement).value,
    ).toBe("1");
    expect(
      (screen.getByLabelText(/Affix max downloads/i) as HTMLInputElement).value,
    ).toBe("2000");
    await user.click(screen.getByRole("button", { name: /^Save$/i }));
    expect(saveMutate()).toHaveBeenCalledWith(
      expect.objectContaining({ id: "r2" }),
    );
  });

  it("shows the scope and repository of an existing rule read-only (#1404)", async () => {
    const user = userEvent.setup();
    rulesResponse = { data: [PATTERN_RULE], isLoading: false };
    serveRepositories(REPOS.items);
    render(<CurationRulesManager />);
    await user.click(screen.getByRole("button", { name: /Edit pattern rule/i }));
    expect(screen.getByLabelText("Scope")).toBeDisabled();
    expect(screen.getByLabelText("Scope")).toHaveValue("repository");
    expect(screen.getByLabelText("Staging repository")).toBeDisabled();
    expect(screen.getByLabelText("Staging repository")).toHaveValue("staging-npm");
    expect(screen.getByText(/Scope and repository cannot be changed/)).toBeInTheDocument();
  });

  it("lets the priority be emptied and typed again (#1478)", async () => {
    const user = userEvent.setup();
    render(<CurationRulesManager />);
    await user.click(screen.getByRole("button", { name: /New Rule/i }));
    const priority = screen.getByLabelText("Priority");
    await user.type(priority, "{Backspace}{Backspace}{Backspace}");
    expect(priority).toHaveValue(null);
    await user.type(priority, "20");
    expect(priority).toHaveValue(20);
  });

  it("deletes via confirm", async () => {
    const user = userEvent.setup();
    rulesResponse = { data: [PATTERN_RULE], isLoading: false };
    serveRepositories(REPOS.items);
    render(<CurationRulesManager />);
    await user.click(
      screen.getByRole("button", { name: /Delete pattern rule/i }),
    );
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: /^Delete$/i }));
    expect(deleteMutate()).toHaveBeenCalledWith("r1");
  });

  it("resolves an unknown repo id to the raw id in the scope badge", () => {
    rulesResponse = {
      data: [{ ...PATTERN_RULE, staging_repo_id: "ghost-repo" }],
      isLoading: false,
    };
    serveRepositories(REPOS.items); // does not contain ghost-repo
    render(<CurationRulesManager />);
    expect(screen.getByText("ghost-repo")).toBeInTheDocument();
  });

  it("captures every common + popularity field on create", async () => {
    const user = userEvent.setup();
    render(<CurationRulesManager />);
    await user.click(screen.getByRole("button", { name: /new rule/i }));
    await user.selectOptions(screen.getByLabelText("Rule type"), "popularity");
    await user.selectOptions(screen.getByLabelText("Scope"), "global");

    const pattern = screen.getByLabelText("Package pattern");
    await user.clear(pattern);
    await user.type(pattern, "ex-*");
    const version = screen.getByLabelText("Version");
    await user.clear(version);
    await user.type(version, ">=1.0.0");
    const arch = screen.getByLabelText("Architecture");
    await user.clear(arch);
    await user.type(arch, "x86_64");
    // Typed rules decide from config.action; the top-level select is hidden.
    expect(screen.queryByLabelText("Action")).not.toBeInTheDocument();
    // Number inputs carry a default and revert on clear, so drive them with a
    // single deterministic change event rather than clear+type.
    fireEvent.change(screen.getByLabelText("Priority"), {
      target: { value: "5" },
    });

    fireEvent.change(screen.getByLabelText(/Min downloads/i), {
      target: { value: "300" },
    });
    await user.selectOptions(screen.getByLabelText(/Flagged action/i), "block");
    fireEvent.change(screen.getByLabelText(/Max edit distance/i), {
      target: { value: "1" },
    });
    await user.click(screen.getByLabelText(/Homoglyph check/i));
    await user.click(screen.getByLabelText(/^Affix check/i));
    fireEvent.change(screen.getByLabelText(/Affix max downloads/i), {
      target: { value: "250" },
    });
    await user.type(screen.getByLabelText(/Popular packages/i), "react, vue");

    await user.type(screen.getByLabelText("Reason"), "squat guard");
    await user.click(screen.getByLabelText("Enabled")); // true -> false

    await user.click(screen.getByRole("button", { name: /^Create$/i }));
    const arg = saveMutate().mock.calls[0][0] as { form: Record<string, unknown> };
    expect(arg.form).toMatchObject({
      rule_type: "popularity",
      scope: "global",
      package_pattern: "ex-*",
      version_constraint: ">=1.0.0",
      architecture: "x86_64",
      action: "block",
      priority: 5,
      min_downloads: 300,
      pop_action: "block",
      max_distance: 1,
      homoglyph_check: true,
      affix_check: true,
      affix_max_downloads: 250,
      popular_packages: "react, vue",
      reason: "squat guard",
      enabled: false,
    });
  });

  it("captures publisher-trust match + action on create", async () => {
    const user = userEvent.setup();
    render(<CurationRulesManager />);
    await user.click(screen.getByRole("button", { name: /new rule/i }));
    await user.selectOptions(
      screen.getByLabelText("Rule type"),
      "publisher_trust",
    );
    await user.type(screen.getByLabelText(/Trusted publishers/i), "acme");
    await user.selectOptions(screen.getByLabelText("Match"), "metadata");
    await user.selectOptions(
      screen.getByLabelText("Publisher action"),
      "block",
    );
    await user.click(screen.getByRole("button", { name: /^Create$/i }));
    const arg = saveMutate().mock.calls[0][0] as { form: Record<string, unknown> };
    expect(arg.form).toMatchObject({
      rule_type: "publisher_trust",
      trusted_publishers: "acme",
      pt_match: "metadata",
      pt_action: "block",
    });
  });

  it("offers exactly the match modes and actions the backend accepts", async () => {
    const user = userEvent.setup();
    render(<CurationRulesManager />);
    await user.click(screen.getByRole("button", { name: /new rule/i }));
    const values = (label: string) =>
      Array.from(
        (screen.getByLabelText(label) as HTMLSelectElement).options,
      )
        .map((o) => o.value)
        .filter((v) => v !== "");
    // Pattern rules: the DB column only takes allow | block.
    expect(values("Action")).toEqual(["allow", "block"]);
    await user.selectOptions(
      screen.getByLabelText("Rule type"),
      "publisher_trust",
    );
    expect(values("Match")).toEqual(["attestation", "metadata"]);
    expect(values("Publisher action")).toEqual(["block", "allow", "flag"]);
    expect(screen.queryByLabelText("Action")).not.toBeInTheDocument();
  });

  it("explains that the metadata tier trusts declared metadata, not a signature", async () => {
    const user = userEvent.setup();
    render(<CurationRulesManager />);
    await user.click(screen.getByRole("button", { name: /new rule/i }));
    await user.selectOptions(
      screen.getByLabelText("Rule type"),
      "publisher_trust",
    );
    // Default mode is attestation; its help is scoped to what is verified.
    expect(
      screen.getByText(/verification runs for PyPI only/i),
    ).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Match"), "metadata");
    expect(
      screen.getByText(/trusts publisher metadata, not a verified signature/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/conda about.json maintainer/i)).toBeInTheDocument();
  });

  it("round-trips a publisher-trust rule into the edit form", async () => {
    const user = userEvent.setup();
    rulesResponse = {
      data: [
        {
          ...PATTERN_RULE,
          id: "pt1",
          rule_type: "publisher_trust",
          config: {
            trusted_publishers: ["p1", "p2"],
            match: "metadata",
            action: "allow",
          },
        },
      ],
      isLoading: false,
    };
    serveRepositories(REPOS.items);
    render(<CurationRulesManager />);
    await user.click(
      screen.getByRole("button", { name: /Edit publisher_trust rule/i }),
    );
    expect(
      (screen.getByLabelText(/Trusted publishers/i) as HTMLTextAreaElement)
        .value,
    ).toBe("p1, p2");
    expect((screen.getByLabelText("Match") as HTMLSelectElement).value).toBe(
      "metadata",
    );
    expect(
      (screen.getByLabelText("Publisher action") as HTMLSelectElement).value,
    ).toBe("allow");
  });

  describe("publisher-trust rules with values the backend rejects", () => {
    const INVALID_PT = {
      ...PATTERN_RULE,
      id: "pt-bad",
      rule_type: "publisher_trust",
      config: {
        trusted_publishers: ["p1"],
        match: "signature",
        action: "audit",
      },
    };
    let warn: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
      warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    });
    afterEach(() => warn.mockRestore());

    it("marks the row invalid and shows the raw values as unknown", () => {
      rulesResponse = { data: [INVALID_PT, PATTERN_RULE], isLoading: false };
      serveRepositories(REPOS.items);
      render(<CurationRulesManager />);
      const badge = screen.getByText("Invalid");
      expect(badge.closest("[title]")).toHaveAttribute(
        "title",
        'Unknown match mode "signature"; Unknown action "audit"; ' +
          INVALID_RULE_NOTE,
      );
      expect(screen.getByText("Unknown: audit")).toBeInTheDocument();
      expect(screen.getByText(/match: Unknown: signature/)).toBeInTheDocument();
      // Only the bad rule is badged.
      expect(screen.getAllByText("Invalid")).toHaveLength(1);
      expect(warn).toHaveBeenCalled();
    });

    it("badges a publisher_trust rule with no trusted publishers", () => {
      rulesResponse = {
        data: [
          {
            ...INVALID_PT,
            config: { trusted_publishers: [], match: "metadata", action: "block" },
          },
        ],
        isLoading: false,
      };
      render(<CurationRulesManager />);
      expect(screen.getByText("Invalid").closest("[title]")).toHaveAttribute(
        "title",
        "No trusted publishers; " + INVALID_RULE_NOTE,
      );
      expect(screen.getByText(/match: Declared metadata/)).toBeInTheDocument();
    });

    it("does not coerce unknown values in the edit form and blocks saving until fixed", async () => {
      const user = userEvent.setup();
      rulesResponse = { data: [INVALID_PT], isLoading: false };
      render(<CurationRulesManager />);
      await user.click(
        screen.getByRole("button", { name: /Edit publisher_trust rule/i }),
      );
      expect((screen.getByLabelText("Match") as HTMLSelectElement).value).toBe("");
      expect(
        (screen.getByLabelText("Publisher action") as HTMLSelectElement).value,
      ).toBe("");
      const alerts = screen.getAllByRole("alert");
      expect(alerts.map((a) => a.textContent).join(" ")).toMatch(
        /"signature"[\s\S]*"audit"/,
      );
      const save = screen.getByRole("button", { name: /^Save$/i });
      expect(save).toBeDisabled();
      await user.selectOptions(screen.getByLabelText("Match"), "attestation");
      expect(save).toBeDisabled();
      await user.selectOptions(screen.getByLabelText("Publisher action"), "block");
      expect(save).toBeEnabled();
      expect(screen.queryAllByRole("alert")).toHaveLength(0);
      await user.click(save);
      const arg = saveMutate().mock.calls[0][0] as {
        id: string;
        form: Parameters<typeof toRequest>[0];
      };
      expect(arg.id).toBe("pt-bad");
      expect(toRequest(arg.form)).toMatchObject({
        rule_type: "publisher_trust",
        action: "block",
        config: {
          trusted_publishers: ["p1"],
          match: "attestation",
          action: "block",
        },
      });
    });
  });

  it("cancel closes the dialog without saving", async () => {
    const user = userEvent.setup();
    render(<CurationRulesManager />);
    await user.click(screen.getByRole("button", { name: /new rule/i }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Cancel$/i }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(saveMutate()).not.toHaveBeenCalled();
  });

  it("mutation callbacks invalidate, toast, and reset (create/update/delete)", () => {
    render(<CurationRulesManager />);
    const [save, del] = mutationConfigs;
    save.onSuccess?.(undefined, { id: null });
    save.onSuccess?.(undefined, { id: "r1" });
    del.onSuccess?.();
    expect(mockInvalidate).toHaveBeenCalledTimes(3);
    expect(mockToastSuccess).toHaveBeenCalledWith("Rule created");
    expect(mockToastSuccess).toHaveBeenCalledWith("Rule updated");
    expect(mockToastSuccess).toHaveBeenCalledWith("Rule deleted");
  });

  it("save mutationFn dispatches create vs update against the api", () => {
    render(<CurationRulesManager />);
    const [save] = mutationConfigs;
    const baseForm = {
      rule_type: "popularity",
      scope: "global",
      staging_repo_id: "",
      package_pattern: "*",
      version_constraint: "*",
      architecture: "*",
      action: "flag",
      priority: 100,
      reason: "",
      enabled: true,
      trusted_publishers: "",
      pt_match: "attestation",
      pt_action: "flag",
      min_downloads: 1000,
      max_distance: 2,
      typosquat_check: true,
      homoglyph_check: false,
      affix_check: false,
      affix_max_downloads: 1000,
      pop_action: "block",
      popular_packages: "react, lodash",
    };
    save.mutationFn({ id: null, form: baseForm });
    expect(api.create).toHaveBeenCalledTimes(1);
    const createReq = api.create.mock.calls[0][0];
    expect(createReq.rule_type).toBe("popularity");
    expect(createReq.staging_repo_id).toBeNull();
    expect(createReq.config).toMatchObject({
      typosquat_check: true,
      action: "block",
      min_downloads: 1000,
      max_distance: 2,
      popular_packages: ["react", "lodash"],
    });
    save.mutationFn({ id: "r9", form: baseForm });
    expect(api.update).toHaveBeenCalledWith("r9", expect.any(Object));
  });
});

describe("toRequest config building", () => {
  const base = {
    rule_type: "pattern" as const,
    scope: "repository" as const,
    staging_repo_id: "repo1",
    package_pattern: "  left-* ",
    version_constraint: "",
    architecture: "*",
    action: "block",
    priority: 10,
    reason: "  bad  ",
    enabled: true,
    trusted_publishers: "",
    pt_match: "attestation",
    pt_action: "flag",
    min_downloads: undefined,
    max_distance: 2,
    typosquat_check: true,
    homoglyph_check: false,
    affix_check: false,
    affix_max_downloads: 1000,
    pop_action: "flag",
    popular_packages: "",
    block_typosquat: false,
    block_unknown: false,
    download_name_checks: false,
    ascii_lookalikes: "flag" as const,
  };

  it("sends the default priority for an empty field (#1478)", () => {
    expect(toRequest({ ...base, priority: undefined }).priority).toBe(100);
    expect(toRequest({ ...base, priority: 0 }).priority).toBe(0);
  });

  it("trims patterns, defaults blanks to *, trims reason, empty config for pattern", () => {
    const req = toRequest(base);
    expect(req.package_pattern).toBe("left-*");
    expect(req.version_constraint).toBe("*");
    expect(req.reason).toBe("bad");
    expect(req.config).toEqual({});
    expect(req.staging_repo_id).toBe("repo1");
  });

  it("nulls staging_repo_id when scope is global", () => {
    const req = toRequest({ ...base, scope: "global" });
    expect(req.staging_repo_id).toBeNull();
  });

  it("builds publisher_trust config with a parsed publisher list", () => {
    const req = toRequest({
      ...base,
      rule_type: "publisher_trust",
      trusted_publishers: "a, b\n b \nc",
      pt_match: "metadata",
      pt_action: "block",
    });
    expect(req.config).toEqual({
      trusted_publishers: ["a", "b", "c"],
      match: "metadata",
      action: "block",
    });
    expect(req.action).toBe("block");
  });

  it("only ever sends allow or block as the top-level action", () => {
    // Pattern rules carry the chosen action.
    expect(toRequest({ ...base, action: "allow" }).action).toBe("allow");
    expect(toRequest({ ...base, action: "block" }).action).toBe("block");
    // Typed rules mirror their config action onto the allow|block column.
    const pt = { ...base, rule_type: "publisher_trust" as const, trusted_publishers: "a" };
    expect(toRequest({ ...pt, pt_action: "flag" }).action).toBe("allow");
    expect(toRequest({ ...pt, pt_action: "allow" }).action).toBe("allow");
    expect(toRequest({ ...pt, pt_action: "block" }).action).toBe("block");
    const pop = { ...base, rule_type: "popularity" as const };
    expect(toRequest({ ...pop, pop_action: "flag" }).action).toBe("allow");
    expect(toRequest({ ...pop, pop_action: "block" }).action).toBe("block");
  });

  it("omits affix/homoglyph/distance from popularity config when typosquat is off", () => {
    const req = toRequest({
      ...base,
      rule_type: "popularity",
      typosquat_check: false,
      pop_action: "flag",
      min_downloads: 250,
    });
    expect(req.config).toEqual({
      typosquat_check: false,
      action: "flag",
      min_downloads: 250,
    });
  });

  it("includes affix_max_downloads only when affix_check is on", () => {
    const withAffix = toRequest({
      ...base,
      rule_type: "popularity",
      typosquat_check: true,
      affix_check: true,
      affix_max_downloads: 3000,
    });
    expect(withAffix.config).toMatchObject({
      max_distance: 2,
      homoglyph_check: false,
      affix_check: true,
      affix_max_downloads: 3000,
    });
    const withoutAffix = toRequest({
      ...base,
      rule_type: "popularity",
      typosquat_check: true,
      affix_check: false,
    });
    expect(withoutAffix.config).not.toHaveProperty("affix_max_downloads");
  });
});

// Every popularity key the backend reads (1.13.0, popularity.rs), plus one it
// does not know, so a save can be checked for anything it drops (#1283).
const FULL_POP_CONFIG = {
  min_downloads: 500,
  window: "month",
  typosquat_check: true,
  max_distance: 1,
  homoglyph_check: true,
  affix_check: true,
  affix_max_downloads: 2000,
  action: "block",
  block_unknown: true,
  block_typosquat: true,
  download_name_checks: true,
  ascii_lookalikes: "block",
  popular_packages: ["click", "requests"],
  future_key: { nested: [1, 2] },
};
const FULL_POP_RULE = {
  ...POP_RULE,
  id: "r7",
  reason: "typosquats",
  config: FULL_POP_CONFIG,
};

/** Open the edit dialog for `rule`, apply `edit`, save, and return the PUT body. */
async function saveEdited(
  rule: Record<string, unknown>,
  edit: (user: ReturnType<typeof userEvent.setup>) => Promise<void>,
) {
  const user = userEvent.setup();
  rulesResponse = { data: [rule], isLoading: false };
  render(<CurationRulesManager />);
  await user.click(
    screen.getByRole("button", {
      name: new RegExp(`Edit ${String(rule.rule_type)} rule`),
    }),
  );
  await edit(user);
  await user.click(screen.getByRole("button", { name: /^Save$/i }));
  expect(saveMutate()).toHaveBeenCalledTimes(1);
  mutationConfigs[0].mutationFn(saveMutate().mock.calls[0][0]);
  expect(api.update).toHaveBeenCalledTimes(1);
  const [id, body] = api.update.mock.calls[0];
  expect(id).toBe(rule.id);
  return body as { reason: string; config: Record<string, unknown> };
}

describe("editing a popularity rule keeps its config (#1283)", () => {
  it("saving an edit of the reason sends every stored config key back unchanged", async () => {
    const body = await saveEdited(FULL_POP_RULE, async (user) => {
      const reason = screen.getByLabelText("Reason");
      await user.clear(reason);
      await user.type(reason, "edited");
    });
    expect(body.reason).toBe("edited");
    expect(body.config).toEqual(FULL_POP_CONFIG);
  });

  it("keeps keys under a toggle that is switched off, and writes the toggle", async () => {
    const body = await saveEdited(FULL_POP_RULE, async (user) => {
      await user.click(screen.getByLabelText(/Typo-squat check/i));
      await user.selectOptions(screen.getByLabelText("Flagged action"), "flag");
    });
    expect(body.config).toEqual({
      ...FULL_POP_CONFIG,
      typosquat_check: false,
      action: "flag",
    });
  });

  it("shows the stored values of the four download and blocking controls", async () => {
    const user = userEvent.setup();
    rulesResponse = { data: [FULL_POP_RULE], isLoading: false };
    render(<CurationRulesManager />);
    await user.click(screen.getByRole("button", { name: /Edit popularity rule/i }));
    expect(screen.getByLabelText(/Block when the download count is unknown/i)).toBeChecked();
    expect(screen.getByLabelText(/Block typosquat matches/i)).toBeChecked();
    expect(screen.getByLabelText(/Also check Remote and Virtual downloads/i)).toBeChecked();
    expect(
      (screen.getByLabelText("All-ASCII lookalikes on downloads") as HTMLSelectElement).value,
    ).toBe("block");
  });

  it("round-trips changes to the four controls", async () => {
    const body = await saveEdited(FULL_POP_RULE, async (user) => {
      await user.selectOptions(
        screen.getByLabelText("All-ASCII lookalikes on downloads"),
        "flag",
      );
      await user.click(screen.getByLabelText(/Block when the download count is unknown/i));
    });
    expect(body.config).toEqual({
      ...FULL_POP_CONFIG,
      ascii_lookalikes: "flag",
      block_unknown: false,
    });
  });

  it("offers the ASCII lookalike choice only with blocking and download checks on", async () => {
    const user = userEvent.setup();
    render(<CurationRulesManager />);
    await user.click(screen.getByRole("button", { name: /new rule/i }));
    await user.selectOptions(screen.getByLabelText("Rule type"), "popularity");
    const ascii = () => screen.queryByLabelText("All-ASCII lookalikes on downloads");
    expect(screen.queryByLabelText(/download count is unknown/i)).not.toBeInTheDocument();
    expect(ascii()).not.toBeInTheDocument();
    await user.click(screen.getByLabelText(/Block typosquat matches/i));
    expect(ascii()).not.toBeInTheDocument();
    await user.click(screen.getByLabelText(/Also check Remote and Virtual downloads/i));
    expect(ascii()).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Flagged action"), "block");
    expect(screen.getByLabelText(/download count is unknown/i)).toBeInTheDocument();
  });

  it("an upgraded rule without the toggles on keeps its stamped ascii_lookalikes", async () => {
    const stamped = {
      ...FULL_POP_RULE,
      config: { block_typosquat: true, ascii_lookalikes: "block" },
    };
    const body = await saveEdited(stamped, async () => {});
    // download_name_checks is off, so the choice is hidden and the stored
    // value goes back as it was.
    expect(body.config).toMatchObject({
      block_typosquat: true,
      download_name_checks: false,
      ascii_lookalikes: "block",
      // Missing sub-checks keep the backend default (on), not the form's.
      homoglyph_check: true,
      affix_check: true,
    });
  });
});

describe("toRequest with a stored config (#1283)", () => {
  const form = {
    rule_type: "popularity" as const,
    scope: "global" as const,
    staging_repo_id: "",
    package_pattern: "*",
    version_constraint: "*",
    architecture: "*",
    action: "block",
    priority: 100,
    reason: "",
    enabled: true,
    trusted_publishers: "",
    pt_match: "attestation",
    pt_action: "flag",
    min_downloads: undefined,
    max_distance: 2,
    typosquat_check: true,
    homoglyph_check: true,
    affix_check: false,
    affix_max_downloads: 1000,
    pop_action: "flag",
    popular_packages: "",
    block_typosquat: false,
    block_unknown: false,
    download_name_checks: false,
    ascii_lookalikes: "flag" as const,
  };

  it("removes a cleared min_downloads or popular list so the backend default applies", () => {
    const req = toRequest({
      ...form,
      stored: {
        rule_type: "popularity",
        config: { min_downloads: 10, popular_packages: ["a"], window: "month" },
      },
    });
    expect(req.config).not.toHaveProperty("min_downloads");
    expect(req.config).not.toHaveProperty("popular_packages");
    expect(req.config).toHaveProperty("window", "month");
  });

  it("starts from an empty config when the rule type was changed", () => {
    const req = toRequest({
      ...form,
      rule_type: "pattern",
      stored: { rule_type: "popularity", config: FULL_POP_CONFIG },
    });
    expect(req.config).toEqual({});
  });

  it("keeps unknown keys of a publisher_trust rule", () => {
    const req = toRequest({
      ...form,
      rule_type: "publisher_trust",
      trusted_publishers: "acme",
      stored: {
        rule_type: "publisher_trust",
        config: { trusted_publishers: ["old"], match: "attestation", action: "flag", note: "x" },
      },
    });
    expect(req.config).toEqual({
      trusted_publishers: ["acme"],
      match: "attestation",
      action: "flag",
      note: "x",
    });
  });
});

describe("conda version-constraint help (#916)", () => {
  const CONDA_REPOS = {
    items: [
      { id: "c1", key: "conda-staging", repo_type: "staging", format: "conda" },
      { id: "n1", key: "staging-npm", repo_type: "staging", format: "npm" },
    ],
  };

  it("decides from the target repository's format, and always for global rules", () => {
    const repos = CONDA_REPOS.items;
    expect(condaVersionHelp({ scope: "repository", staging_repo_id: "c1" }, repos)).toBe(true);
    expect(condaVersionHelp({ scope: "repository", staging_repo_id: "n1" }, repos)).toBe(false);
    expect(condaVersionHelp({ scope: "repository", staging_repo_id: "" }, repos)).toBe(false);
    expect(condaVersionHelp({ scope: "global", staging_repo_id: "" }, repos)).toBe(true);
  });

  it("shows the examples once a conda staging repository is picked", async () => {
    const user = userEvent.setup();
    serveRepositories(CONDA_REPOS.items);
    render(<CurationRulesManager />);
    await user.click(screen.getByRole("button", { name: /new rule/i }));
    expect(screen.queryByTestId("conda-version-help")).toBeNull();
    await user.selectOptions(screen.getByLabelText("Staging repository"), "c1");
    const help = screen.getByTestId("conda-version-help");
    expect(help).toHaveTextContent("1.2.*");
    expect(help).toHaveTextContent(">=1.2,<2");
    expect(help).toHaveTextContent(/Build strings/);
  });
});
