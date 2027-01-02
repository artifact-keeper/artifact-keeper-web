/**
 * @vitest-environment jsdom
 *
 * Regression test for #406 — "Changing OIDC settings in the frontend
 * overwrites OIDC settings that are already in the db".
 *
 * The bug: when an OIDC provider has `attribute_mapping` entries beyond
 * the five inputs rendered by the form (username, email, display_name,
 * groups, admin_group), the edit-save flow rebuilds `attribute_mapping`
 * from scratch using only the form state and PUTs that to the backend,
 * silently discarding the additional mapping keys (e.g. anything set via
 * env vars or by a previous version of the UI).
 *
 * This test mounts the SSO page, opens the edit dialog on a provider
 * whose attribute_mapping contains an extra "custom_claim" key the form
 * does NOT render, changes only the Name field, submits, and asserts
 * the outbound update payload preserves that extra mapping key (or, as
 * a valid alternative, the update is sent as a partial that does not
 * include attribute_mapping at all — true PATCH semantics).
 *
 * Either outcome would fix the user-visible bug. The current code
 * does neither — it sends a fully-rebuilt attribute_mapping containing
 * only the five form-rendered keys — so this test FAILS on main.
 */
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockUseAuth = vi.fn();
vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => mockUseAuth(),
}));

const mockSsoApi = {
  listProviders: vi.fn(),
  listOidc: vi.fn(),
  getOidc: vi.fn(),
  createOidc: vi.fn(),
  updateOidc: vi.fn(),
  deleteOidc: vi.fn(),
  enableOidc: vi.fn(),
  disableOidc: vi.fn(),
  listLdap: vi.fn(),
  getLdap: vi.fn(),
  createLdap: vi.fn(),
  updateLdap: vi.fn(),
  deleteLdap: vi.fn(),
  enableLdap: vi.fn(),
  disableLdap: vi.fn(),
  testLdap: vi.fn(),
  ldapLogin: vi.fn(),
  listSaml: vi.fn(),
  getSaml: vi.fn(),
  createSaml: vi.fn(),
  updateSaml: vi.fn(),
  deleteSaml: vi.fn(),
  enableSaml: vi.fn(),
  disableSaml: vi.fn(),
  exchangeCode: vi.fn(),
};
vi.mock("@/lib/api/sso", () => ({
  ssoApi: mockSsoApi,
}));

// The backend version gates the OIDC logout settings (#1272). Defaults to a
// 1.12 backend, which predates them.
const mockGetHealth = vi.fn();
vi.mock("@/lib/api/admin", () => ({
  adminApi: { getHealth: () => mockGetHealth() },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

vi.mock("@/lib/error-utils", () => ({
  toUserMessage: (e: unknown) => String(e),
  mutationErrorToast: () => () => {},
}));

// Mocked UI primitives so the dialog/tabs render predictably in jsdom.
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
    open ? <div role="dialog">{children}</div> : null,
  DialogContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
  DialogDescription: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
  DialogFooter: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("@/components/ui/tabs", () => ({
  Tabs: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  TabsList: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  TabsTrigger: ({ children }: { children: React.ReactNode }) => <button>{children}</button>,
  TabsContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("@/components/ui/select", () => {
  const Select = ({
    value,
    onValueChange,
    children,
  }: {
    value?: string;
    onValueChange?: (v: string) => void;
    children: React.ReactNode;
  }) => (
    <select value={value ?? ""} onChange={(e) => onValueChange?.(e.target.value)}>
      {children}
    </select>
  );
  return {
    Select,
    SelectTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    SelectValue: () => null,
    SelectContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => (
      <option value={value}>{children}</option>
    ),
  };
});

vi.mock("@/components/ui/switch", () => ({
  Switch: ({
    id,
    checked,
    onCheckedChange,
  }: {
    id?: string;
    checked?: boolean;
    onCheckedChange?: (v: boolean) => void;
  }) => (
    <input
      type="checkbox"
      id={id}
      checked={checked ?? false}
      onChange={(e) => onCheckedChange?.(e.target.checked)}
    />
  ),
}));

vi.mock("@/components/common/confirm-dialog", () => ({
  ConfirmDialog: ({
    open,
    onConfirm,
    title,
  }: {
    open: boolean;
    onConfirm: () => void;
    title: string;
  }) =>
    open ? (
      <div data-testid="confirm-dialog">
        <span>{title}</span>
        <button onClick={onConfirm}>Confirm</button>
      </div>
    ) : null,
}));

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const ADMIN_USER = {
  id: "user-1",
  username: "admin",
  email: "admin@example.com",
  display_name: "Admin",
  is_admin: true,
};

/**
 * An OIDC provider whose `attribute_mapping` contains a key the form does
 * NOT render — `custom_claim`. The bug: editing & saving will drop this.
 */
const OIDC_WITH_EXTRA_MAPPING = {
  id: "oidc-1",
  name: "Corporate IdP",
  issuer_url: "https://idp.example.com",
  client_id: "client-abc",
  has_secret: true,
  scopes: ["openid", "profile", "email"],
  attribute_mapping: {
    username: "preferred_username",
    email: "email",
    display_name: "name",
    groups: "groups",
    admin_group: "artifact-keeper-admins",
    // Key the UI does NOT expose — must be preserved across an update.
    custom_claim: "department_code",
  },
  auto_create_users: true,
  map_groups_to_groups: false,
  allow_legacy_rsa_keys: false,
  is_enabled: true,
  created_at: "2025-01-01T00:00:00Z",
  updated_at: "2025-01-01T00:00:00Z",
};

/**
 * A SAML provider with the same hazard as the OIDC fixture above. The SAML
 * tab's handleSubmit builds attribute_mapping from only the four form-
 * rendered claim inputs (username/email/display_name/groups), so without
 * a spread of editTarget.attribute_mapping any extra keys (e.g. a
 * department_code claim the backend wrote) get wiped on every save.
 */
const SAML_WITH_EXTRA_MAPPING = {
  id: "saml-1",
  name: "Corporate SAML IdP",
  entity_id: "urn:example:idp",
  sso_url: "https://idp.example.com/sso",
  slo_url: undefined,
  sp_entity_id: "urn:artifact-keeper",
  name_id_format: "emailAddress",
  has_certificate: true,
  attribute_mapping: {
    username: "username",
    email: "email",
    display_name: "displayName",
    groups: "groups",
    // Key the UI does NOT expose — must be preserved across an update.
    custom_claim: "department_code",
  },
  admin_group: "artifact-keeper-admins",
  sign_requests: true,
  require_signed_assertions: true,
  use_absolute_acs_url: false,
  map_groups_to_groups: false,
  is_enabled: true,
  created_at: "2025-01-01T00:00:00Z",
  updated_at: "2025-01-01T00:00:00Z",
};

/**
 * A SAML provider that already has IdP group mapping switched on. Used to
 * prove the edit dialog reflects the stored value rather than always
 * starting from the create-time default of off (#588).
 */
const SAML_WITH_GROUP_MAPPING_ENABLED = {
  ...SAML_WITH_EXTRA_MAPPING,
  id: "saml-2",
  name: "Group Mapped SAML IdP",
  map_groups_to_groups: true,
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function newQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

let SsoSettingsPage: React.ComponentType;

async function renderPage() {
  const qc = newQueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <SsoSettingsPage />
    </QueryClientProvider>,
  );
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

beforeEach(async () => {
  vi.clearAllMocks();
  mockUseAuth.mockReturnValue({ user: ADMIN_USER });
  mockGetHealth.mockResolvedValue({ status: "healthy", version: "1.12.6" });
  mockSsoApi.listOidc.mockResolvedValue([OIDC_WITH_EXTRA_MAPPING]);
  mockSsoApi.listLdap.mockResolvedValue([]);
  mockSsoApi.listSaml.mockResolvedValue([SAML_WITH_EXTRA_MAPPING]);
  mockSsoApi.updateOidc.mockResolvedValue(OIDC_WITH_EXTRA_MAPPING);
  mockSsoApi.updateSaml.mockResolvedValue(SAML_WITH_EXTRA_MAPPING);

  // Lazy-import the page so all vi.mocks are applied first.
  const mod = await import("../page");
  SsoSettingsPage = mod.default;
});

afterEach(() => {
  cleanup();
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("SSO OIDC update preserves attribute_mapping (regression #406)", () => {
  it("preserves attribute_mapping entries the form does not render when only the name is changed", async () => {
    const user = userEvent.setup();
    await renderPage();

    // Wait for the provider name to appear in the table.
    await waitFor(() => {
      expect(screen.getByText("Corporate IdP")).toBeTruthy();
    });

    // Open the edit dialog via its aria-label.
    const editBtn = screen.getByRole("button", {
      name: /Edit OIDC provider Corporate IdP/i,
    });
    await user.click(editBtn);

    // Dialog open — confirm by title.
    await waitFor(() => {
      expect(screen.getByText("Edit OIDC Provider")).toBeTruthy();
    });

    // Change only the Name field.
    const nameInput = screen.getByLabelText(/^Name$/i) as HTMLInputElement;
    await user.clear(nameInput);
    await user.type(nameInput, "Corporate IdP (renamed)");

    // Submit.
    const saveBtn = screen.getByRole("button", { name: /Save Changes/i });
    await user.click(saveBtn);

    // The update must have been invoked.
    await waitFor(() => {
      expect(mockSsoApi.updateOidc).toHaveBeenCalledTimes(1);
    });

    const [id, payload] = mockSsoApi.updateOidc.mock.calls[0] as [
      string,
      { name?: string; attribute_mapping?: Record<string, string> },
    ];
    expect(id).toBe("oidc-1");
    expect(payload.name).toBe("Corporate IdP (renamed)");

    // Either of the following counts as "doesn't overwrite":
    //  (a) PATCH semantics — attribute_mapping is not sent at all.
    //  (b) Full update — but the extra `custom_claim` key is preserved.
    const mapping = payload.attribute_mapping;
    if (mapping !== undefined) {
      expect(mapping).toMatchObject({
        custom_claim: "department_code",
      });
    }
    // If mapping is undefined we accept that as PATCH semantics — pass.
  });
});

describe("SSO SAML update preserves attribute_mapping (regression #406 sibling)", () => {
  it("preserves attribute_mapping entries the SAML form does not render when only the name is changed", async () => {
    // Same wholesale-overwrite hazard as the OIDC tab — surfaced during the
    // round-3 adversarial review of PR for #406. SAML's handleSubmit
    // rebuilds attribute_mapping from only the four form-rendered claim
    // inputs (username/email/display_name/groups), so without spreading
    // editTarget.attribute_mapping any extra keys (custom_claim here)
    // get wiped on every save.
    const user = userEvent.setup();
    await renderPage();

    // Wait for the SAML provider name to appear (Tabs mock renders all
    // tab contents inline so the SAML row is in the DOM alongside OIDC).
    await waitFor(() => {
      expect(screen.getByText("Corporate SAML IdP")).toBeTruthy();
    });

    // Open the SAML edit dialog via its aria-label.
    const editBtn = screen.getByRole("button", {
      name: /Edit SAML provider Corporate SAML IdP/i,
    });
    await user.click(editBtn);

    await waitFor(() => {
      expect(screen.getByText("Edit SAML Provider")).toBeTruthy();
    });

    // Change only the Name field — claim mapping inputs left untouched.
    const nameInput = screen.getByLabelText(/^Name$/i) as HTMLInputElement;
    await user.clear(nameInput);
    await user.type(nameInput, "Corporate SAML IdP (renamed)");

    const saveBtn = screen.getByRole("button", { name: /Save Changes/i });
    await user.click(saveBtn);

    await waitFor(() => {
      expect(mockSsoApi.updateSaml).toHaveBeenCalledTimes(1);
    });

    const [id, payload] = mockSsoApi.updateSaml.mock.calls[0] as [
      string,
      { name?: string; attribute_mapping?: Record<string, string> },
    ];
    expect(id).toBe("saml-1");
    expect(payload.name).toBe("Corporate SAML IdP (renamed)");

    // Either of the following counts as "doesn't overwrite":
    //  (a) PATCH semantics — attribute_mapping is not sent at all.
    //  (b) Full update — but the extra `custom_claim` key is preserved.
    const mapping = payload.attribute_mapping;
    if (mapping !== undefined) {
      expect(mapping).toMatchObject({
        custom_claim: "department_code",
      });
    }
  });
});

describe("SSO OIDC claim keys match backend (#516)", () => {
  it("writes username_claim/email_claim/groups_claim and drops the legacy bare keys", async () => {
    const user = userEvent.setup();
    await renderPage();

    await waitFor(() => {
      expect(screen.getByText("Corporate IdP")).toBeTruthy();
    });

    await user.click(
      screen.getByRole("button", { name: /Edit OIDC provider Corporate IdP/i }),
    );
    await waitFor(() => {
      expect(screen.getByText("Edit OIDC Provider")).toBeTruthy();
    });

    await user.click(screen.getByRole("button", { name: /Save Changes/i }));

    await waitFor(() => {
      expect(mockSsoApi.updateOidc).toHaveBeenCalledTimes(1);
    });

    const [, payload] = mockSsoApi.updateOidc.mock.calls[0] as [
      string,
      { attribute_mapping?: Record<string, string> },
    ];
    const mapping = payload.attribute_mapping ?? {};

    // Backend (sso.rs::resolve_oidc_claim_name) reads the `_claim` keys.
    expect(mapping.username_claim).toBe("preferred_username");
    expect(mapping.email_claim).toBe("email");
    expect(mapping.groups_claim).toBe("groups");
    expect(mapping.display_name_claim).toBe("name");

    // The legacy bare keys the backend silently ignored must be gone.
    expect(mapping.username).toBeUndefined();
    expect(mapping.email).toBeUndefined();
    expect(mapping.groups).toBeUndefined();
    expect(mapping.display_name).toBeUndefined();

    // Unrelated keys still round-trip (regression #406).
    expect(mapping.custom_claim).toBe("department_code");
  });
});

describe("SSO OIDC map_groups_to_groups toggle (#534)", () => {
  it("sends map_groups_to_groups=true when the operator enables it", async () => {
    const user = userEvent.setup();
    await renderPage();

    await waitFor(() => {
      expect(screen.getByText("Corporate IdP")).toBeTruthy();
    });

    await user.click(
      screen.getByRole("button", {
        name: /Edit OIDC provider Corporate IdP/i,
      }),
    );
    await waitFor(() => {
      expect(screen.getByText("Edit OIDC Provider")).toBeTruthy();
    });

    const mapGroupsToggle = screen.getByLabelText(
      /Map OIDC groups to local groups/i,
    ) as HTMLInputElement;
    // Sourced from the loaded config (fixture: false).
    expect(mapGroupsToggle.checked).toBe(false);
    await user.click(mapGroupsToggle);

    await user.click(screen.getByRole("button", { name: /Save Changes/i }));

    await waitFor(() => {
      expect(mockSsoApi.updateOidc).toHaveBeenCalledTimes(1);
    });

    const [, payload] = mockSsoApi.updateOidc.mock.calls[0] as [
      string,
      { map_groups_to_groups?: boolean },
    ];
    expect(payload.map_groups_to_groups).toBe(true);
  });
});

describe("SSO SAML use_absolute_acs_url toggle (#521)", () => {
  it("sends use_absolute_acs_url=true when the operator enables it", async () => {
    const user = userEvent.setup();
    await renderPage();

    await waitFor(() => {
      expect(screen.getByText("Corporate SAML IdP")).toBeTruthy();
    });

    await user.click(
      screen.getByRole("button", {
        name: /Edit SAML provider Corporate SAML IdP/i,
      }),
    );
    await waitFor(() => {
      expect(screen.getByText("Edit SAML Provider")).toBeTruthy();
    });

    const acsToggle = screen.getByLabelText(
      /Use absolute ACS URL/i,
    ) as HTMLInputElement;
    expect(acsToggle.checked).toBe(false);
    await user.click(acsToggle);

    await user.click(screen.getByRole("button", { name: /Save Changes/i }));

    await waitFor(() => {
      expect(mockSsoApi.updateSaml).toHaveBeenCalledTimes(1);
    });

    const [, payload] = mockSsoApi.updateSaml.mock.calls[0] as [
      string,
      { use_absolute_acs_url?: boolean },
    ];
    expect(payload.use_absolute_acs_url).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// SAML map_groups_to_groups opt-in (#588, backend#2448)
//
// Mirrors the OIDC toggle from #534. Queries go through role + accessible
// name so the assertions also pin the Label htmlFor -> Switch id wiring that
// gives the control its accessible name; a toggle rendered without that
// association fails these tests rather than silently shipping unlabelled.
// ---------------------------------------------------------------------------

const SAML_MAP_GROUPS_LABEL = /Map IdP groups to Artifact Keeper groups/i;

describe("SSO SAML map_groups_to_groups toggle (#588)", () => {
  it("defaults to off on a new provider and sends map_groups_to_groups=true once enabled", async () => {
    // Empty SAML list so the create flow is reachable by a unique button
    // name ("Add SAML Provider" only renders in the SAML empty state).
    mockSsoApi.listSaml.mockResolvedValue([]);
    mockSsoApi.createSaml.mockResolvedValue(SAML_WITH_GROUP_MAPPING_ENABLED);

    const user = userEvent.setup();
    await renderPage();

    await waitFor(() => {
      expect(screen.getByText("No SAML providers configured.")).toBeTruthy();
    });

    await user.click(
      screen.getByRole("button", { name: /Add SAML Provider/i }),
    );
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Add SAML Provider" }),
      ).toBeTruthy();
    });

    const toggle = screen.getByRole("checkbox", {
      name: SAML_MAP_GROUPS_LABEL,
    }) as HTMLInputElement;
    // Default OFF on create.
    expect(toggle.checked).toBe(false);

    // Fill the fields the Create button gates on.
    await user.type(screen.getByLabelText(/^Name$/i), "New SAML IdP");
    await user.type(
      screen.getByLabelText(/^Entity ID$/i),
      "urn:example:new-idp",
    );
    await user.type(
      screen.getByLabelText(/^SSO URL$/i),
      "https://idp.example.com/sso",
    );
    await user.type(screen.getByLabelText(/^Certificate$/i), "cert-pem-body");

    await user.click(toggle);
    expect(toggle.checked).toBe(true);

    await user.click(screen.getByRole("button", { name: /Create Provider/i }));

    await waitFor(() => {
      expect(mockSsoApi.createSaml).toHaveBeenCalledTimes(1);
    });

    const [payload] = mockSsoApi.createSaml.mock.calls[0] as [
      { map_groups_to_groups?: boolean },
    ];
    expect(payload.map_groups_to_groups).toBe(true);
  });

  it("shows the stored value when editing a provider that already has it enabled", async () => {
    // Round-trip check: the toggle must be sourced from SamlConfigResponse,
    // not reset to the create-time default.
    mockSsoApi.listSaml.mockResolvedValue([SAML_WITH_GROUP_MAPPING_ENABLED]);

    const user = userEvent.setup();
    await renderPage();

    await waitFor(() => {
      expect(screen.getByText("Group Mapped SAML IdP")).toBeTruthy();
    });

    await user.click(
      screen.getByRole("button", {
        name: /Edit SAML provider Group Mapped SAML IdP/i,
      }),
    );
    await waitFor(() => {
      expect(screen.getByText("Edit SAML Provider")).toBeTruthy();
    });

    const toggle = screen.getByRole("checkbox", {
      name: SAML_MAP_GROUPS_LABEL,
    }) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
  });

  it("echoes the stored value back on an edit that does not touch the toggle", async () => {
    // Renaming a provider must not silently switch group mapping off.
    mockSsoApi.listSaml.mockResolvedValue([SAML_WITH_GROUP_MAPPING_ENABLED]);
    mockSsoApi.updateSaml.mockResolvedValue(SAML_WITH_GROUP_MAPPING_ENABLED);

    const user = userEvent.setup();
    await renderPage();

    await waitFor(() => {
      expect(screen.getByText("Group Mapped SAML IdP")).toBeTruthy();
    });

    await user.click(
      screen.getByRole("button", {
        name: /Edit SAML provider Group Mapped SAML IdP/i,
      }),
    );
    await waitFor(() => {
      expect(screen.getByText("Edit SAML Provider")).toBeTruthy();
    });

    const nameInput = screen.getByLabelText(/^Name$/i) as HTMLInputElement;
    await user.clear(nameInput);
    await user.type(nameInput, "Group Mapped SAML IdP (renamed)");

    await user.click(screen.getByRole("button", { name: /Save Changes/i }));

    await waitFor(() => {
      expect(mockSsoApi.updateSaml).toHaveBeenCalledTimes(1);
    });

    const [id, payload] = mockSsoApi.updateSaml.mock.calls[0] as [
      string,
      { map_groups_to_groups?: boolean },
    ];
    expect(id).toBe("saml-2");
    expect(payload.map_groups_to_groups).toBe(true);
  });

  it("sends map_groups_to_groups=true when the operator enables it on an existing provider", async () => {
    const user = userEvent.setup();
    await renderPage();

    await waitFor(() => {
      expect(screen.getByText("Corporate SAML IdP")).toBeTruthy();
    });

    await user.click(
      screen.getByRole("button", {
        name: /Edit SAML provider Corporate SAML IdP/i,
      }),
    );
    await waitFor(() => {
      expect(screen.getByText("Edit SAML Provider")).toBeTruthy();
    });

    const toggle = screen.getByRole("checkbox", {
      name: SAML_MAP_GROUPS_LABEL,
    }) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    await user.click(toggle);

    await user.click(screen.getByRole("button", { name: /Save Changes/i }));

    await waitFor(() => {
      expect(mockSsoApi.updateSaml).toHaveBeenCalledTimes(1);
    });

    const [, payload] = mockSsoApi.updateSaml.mock.calls[0] as [
      string,
      { map_groups_to_groups?: boolean },
    ];
    expect(payload.map_groups_to_groups).toBe(true);
  });

  it("explains group matching and per-login reconciliation in the help text", async () => {
    // Operators need to know which assertion attribute drives the mapping
    // and that memberships are reconciled (removals at the IdP propagate).
    const user = userEvent.setup();
    await renderPage();

    await waitFor(() => {
      expect(screen.getByText("Corporate SAML IdP")).toBeTruthy();
    });

    await user.click(
      screen.getByRole("button", {
        name: /Edit SAML provider Corporate SAML IdP/i,
      }),
    );
    await waitFor(() => {
      expect(screen.getByText("Edit SAML Provider")).toBeTruthy();
    });

    // Resolved by its content, not a test id, so the assertions below fail if
    // the paragraph is reworded rather than silently following a hook.
    const help =
      screen.getByText(/attribute_mapping\.groups/i).textContent ?? "";
    expect(help).toMatch(/auto-created/i);
    expect(help).toMatch(/reconciled on every login/i);
    expect(help).toMatch(/removing a group at the IdP/i);
    // Backend #2759 ownership guard (sso.rs): a name collision with a group
    // this provider did not create returns no row and membership is refused
    // with only a tracing::warn!, so nothing surfaces in the UI. Operators
    // have to learn that from the help text or not at all.
    expect(help).toMatch(/never reused/i);
    expect(help).toMatch(/refused/i);
  });
});

// ---------------------------------------------------------------------------
// OIDC allow_legacy_rsa_keys opt-in (artifact-keeper backend migration 144)
// ---------------------------------------------------------------------------

describe("SSO OIDC allow_legacy_rsa_keys toggle", () => {
  it("preserves the existing allow_legacy_rsa_keys value on an unrelated edit", async () => {
    // Regression: editing an unrelated field (e.g. Name) must not flip the
    // legacy-RSA flag on or off — the toggle's initial state is sourced
    // from the loaded provider, and the submit payload must echo it back.
    const user = userEvent.setup();
    await renderPage();

    await waitFor(() => {
      expect(screen.getByText("Corporate IdP")).toBeTruthy();
    });

    const editBtn = screen.getByRole("button", {
      name: /Edit OIDC provider Corporate IdP/i,
    });
    await user.click(editBtn);

    await waitFor(() => {
      expect(screen.getByText("Edit OIDC Provider")).toBeTruthy();
    });

    const nameInput = screen.getByLabelText(/^Name$/i) as HTMLInputElement;
    await user.clear(nameInput);
    await user.type(nameInput, "Corporate IdP (renamed)");

    const saveBtn = screen.getByRole("button", { name: /Save Changes/i });
    await user.click(saveBtn);

    await waitFor(() => {
      expect(mockSsoApi.updateOidc).toHaveBeenCalledTimes(1);
    });

    const [, payload] = mockSsoApi.updateOidc.mock.calls[0] as [
      string,
      { allow_legacy_rsa_keys?: boolean },
    ];
    expect(payload.allow_legacy_rsa_keys).toBe(false);
  });

  it("propagates the toggled value into the update payload", async () => {
    // The toggle starts off (as in the fixture); the operator turns it on
    // because their IdP is a legacy 1024-bit RSA IdP and saves. The
    // outbound payload must carry `true`.
    const user = userEvent.setup();
    await renderPage();

    await waitFor(() => {
      expect(screen.getByText("Corporate IdP")).toBeTruthy();
    });

    const editBtn = screen.getByRole("button", {
      name: /Edit OIDC provider Corporate IdP/i,
    });
    await user.click(editBtn);

    await waitFor(() => {
      expect(screen.getByText("Edit OIDC Provider")).toBeTruthy();
    });

    // Flip the new switch on via its label text.
    const toggle = screen.getByLabelText(
      /Allow legacy RSA keys/i,
    ) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    await user.click(toggle);
    expect(toggle.checked).toBe(true);

    const saveBtn = screen.getByRole("button", { name: /Save Changes/i });
    await user.click(saveBtn);

    await waitFor(() => {
      expect(mockSsoApi.updateOidc).toHaveBeenCalledTimes(1);
    });

    const [, payload] = mockSsoApi.updateOidc.mock.calls[0] as [
      string,
      { allow_legacy_rsa_keys?: boolean },
    ];
    expect(payload.allow_legacy_rsa_keys).toBe(true);
  });

  it("surfaces the OWASP-baseline warning in the toggle help text", async () => {
    // Reviewers asking "why is this opt-in" should land directly on the
    // amber warning — pin its wording so a future refactor cannot quietly
    // soften it.
    const user = userEvent.setup();
    await renderPage();

    await waitFor(() => {
      expect(screen.getByText("Corporate IdP")).toBeTruthy();
    });

    const editBtn = screen.getByRole("button", {
      name: /Edit OIDC provider Corporate IdP/i,
    });
    await user.click(editBtn);

    await waitFor(() => {
      expect(screen.getByText("Edit OIDC Provider")).toBeTruthy();
    });

    expect(
      screen.getByText(/Below the OWASP ASVS 4\.0 baseline/i),
    ).toBeTruthy();
  });
});

describe("SSO OIDC clearing the admin group (#1359)", () => {
  it("sends null, which removes the key under the backend's merge-patch", async () => {
    const user = userEvent.setup();
    await renderPage();
    await user.click(
      await screen.findByRole("button", { name: /Edit OIDC provider Corporate IdP/i }),
    );
    await user.clear(await screen.findByDisplayValue("artifact-keeper-admins"));
    await user.click(screen.getByRole("button", { name: /Save Changes/i }));
    await waitFor(() => {
      expect(mockSsoApi.updateOidc).toHaveBeenCalledTimes(1);
    });
    const [, payload] = mockSsoApi.updateOidc.mock.calls[0];
    expect(payload.attribute_mapping.admin_group).toBeNull();
    expect(payload.attribute_mapping.custom_claim).toBe("department_code");
  });
});

describe("SSO OIDC identity provider sign-out settings (#1272)", () => {
  const LOGOUT_SWITCH = /Sign out of the identity provider/i;
  const REDIRECT_URI = /Post-logout redirect URI/i;

  async function openEditDialog() {
    const user = userEvent.setup();
    await renderPage();
    await waitFor(() => {
      expect(screen.getByText("Corporate IdP")).toBeTruthy();
    });
    await user.click(
      screen.getByRole("button", { name: /Edit OIDC provider Corporate IdP/i }),
    );
    await waitFor(() => {
      expect(screen.getByText("Edit OIDC Provider")).toBeTruthy();
    });
    return user;
  }

  async function savedMapping(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("button", { name: /Save Changes/i }));
    await waitFor(() => {
      expect(mockSsoApi.updateOidc).toHaveBeenCalledTimes(1);
    });
    const [, payload] = mockSsoApi.updateOidc.mock.calls[0] as [
      string,
      { attribute_mapping?: Record<string, unknown> },
    ];
    return payload.attribute_mapping ?? {};
  }

  it("hides the settings and sends neither key on a backend before 1.13.0", async () => {
    const user = await openEditDialog();
    // Give the /health query time to settle before asserting absence.
    await waitFor(() => expect(mockGetHealth).toHaveBeenCalled());
    expect(screen.queryByLabelText(LOGOUT_SWITCH)).toBeNull();
    expect(screen.queryByLabelText(REDIRECT_URI)).toBeNull();
    const mapping = await savedMapping(user);
    expect(mapping).not.toHaveProperty("rp_initiated_logout");
    expect(mapping).not.toHaveProperty("post_logout_redirect_uri");
  });

  it("shows the settings on backend 1.13.0, off by default, and clears an empty URI", async () => {
    mockGetHealth.mockResolvedValue({ status: "healthy", version: "1.13.0" });
    const user = await openEditDialog();
    const toggle = (await screen.findByLabelText(LOGOUT_SWITCH)) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    // The URI only matters while the switch is on.
    expect((screen.getByLabelText(REDIRECT_URI) as HTMLInputElement).disabled).toBe(true);
    const mapping = await savedMapping(user);
    expect(mapping.rp_initiated_logout).toBe(false);
    // null removes the key under the backend's merge-patch.
    expect(mapping.post_logout_redirect_uri).toBeNull();
    expect(mapping.custom_claim).toBe("department_code");
  });

  it("sends the switch as a boolean and the trimmed redirect URI", async () => {
    mockGetHealth.mockResolvedValue({ status: "healthy", version: "1.13.2" });
    const user = await openEditDialog();
    await user.click(await screen.findByLabelText(LOGOUT_SWITCH));
    await user.type(
      screen.getByLabelText(REDIRECT_URI),
      "  https://ak.example.com/login ",
    );
    const mapping = await savedMapping(user);
    expect(mapping.rp_initiated_logout).toBe(true);
    expect(mapping.post_logout_redirect_uri).toBe("https://ak.example.com/login");
  });

  it("shows stored settings when the provider carries them, whatever the version", async () => {
    // ssoApi stringifies mapping values, so the stored boolean arrives as "true".
    mockGetHealth.mockResolvedValue({ status: "healthy", version: "dev" });
    mockSsoApi.listOidc.mockResolvedValue([
      {
        ...OIDC_WITH_EXTRA_MAPPING,
        attribute_mapping: {
          ...OIDC_WITH_EXTRA_MAPPING.attribute_mapping,
          rp_initiated_logout: "true",
          post_logout_redirect_uri: "https://ak.example.com/",
        },
      },
    ]);
    const user = await openEditDialog();
    expect(((await screen.findByLabelText(LOGOUT_SWITCH)) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText(REDIRECT_URI) as HTMLInputElement).value).toBe(
      "https://ak.example.com/",
    );
    const mapping = await savedMapping(user);
    // A boolean again, not the stringified copy (the backend rejects "true").
    expect(mapping.rp_initiated_logout).toBe(true);
    expect(mapping.post_logout_redirect_uri).toBe("https://ak.example.com/");
  });

  it("leaves an empty redirect URI out of a new provider", async () => {
    mockGetHealth.mockResolvedValue({ status: "healthy", version: "1.13.0" });
    mockSsoApi.createOidc.mockResolvedValue(OIDC_WITH_EXTRA_MAPPING);
    const user = userEvent.setup();
    await renderPage();
    await waitFor(() => {
      expect(screen.getByText("Corporate IdP")).toBeTruthy();
    });
    await user.click(screen.getAllByRole("button", { name: /^Add Provider$/i })[0]);
    await user.type(screen.getByLabelText(/^Name$/i), "New IdP");
    await user.type(screen.getByLabelText(/Issuer URL/i), "https://idp.example.com");
    await user.type(screen.getByLabelText(/Client ID/i), "client");
    await user.type(screen.getByLabelText(/Client Secret/i), "secret");
    await user.click(await screen.findByLabelText(LOGOUT_SWITCH));
    await user.click(screen.getByRole("button", { name: /Create Provider/i }));
    await waitFor(() => {
      expect(mockSsoApi.createOidc).toHaveBeenCalledTimes(1);
    });
    const [payload] = mockSsoApi.createOidc.mock.calls[0] as [
      { attribute_mapping?: Record<string, unknown> },
    ];
    expect(payload.attribute_mapping?.rp_initiated_logout).toBe(true);
    expect(payload.attribute_mapping).not.toHaveProperty("post_logout_redirect_uri");
    expect(payload.attribute_mapping).not.toHaveProperty("admin_group");
  });

  it("removes an emptied claim, so that the default applies (#1498)", async () => {
    const user = userEvent.setup();
    await renderPage();
    await user.click(
      await screen.findByRole("button", { name: /Edit OIDC provider Corporate IdP/i }),
    );
    await user.clear(await screen.findByLabelText("Username Claim"));
    await user.click(screen.getByRole("button", { name: /Save Changes/i }));

    await waitFor(() => expect(mockSsoApi.updateOidc).toHaveBeenCalledTimes(1));
    const [, payload] = mockSsoApi.updateOidc.mock.calls[0];
    expect(payload.attribute_mapping.username_claim).toBeNull();
    expect(payload.attribute_mapping.email_claim).toBe("email");
  });
});

describe("SSO clearing optional fields (#1361)", () => {
  const LDAP = {
    id: "ldap-1",
    name: "Directory",
    server_url: "ldaps://ldap.example.com",
    bind_dn: "cn=reader,dc=example",
    has_bind_password: true,
    user_base_dn: "ou=people,dc=example",
    user_filter: "(uid={0})",
    group_base_dn: "ou=groups,dc=example",
    group_filter: "(member={0})",
    username_attribute: "uid",
    email_attribute: "mail",
    display_name_attribute: "cn",
    groups_attribute: "memberOf",
    admin_group_dn: null,
    use_starttls: false,
    is_enabled: true,
    priority: 0,
  };

  async function edit(kind: "LDAP" | "SAML", name: string, labels: RegExp[]) {
    const user = userEvent.setup();
    await renderPage();
    await user.click(
      await screen.findByRole("button", { name: `Edit ${kind} provider ${name}` }),
    );
    for (const label of labels) await user.clear(screen.getByLabelText(label));
    await user.click(screen.getByRole("button", { name: /Save Changes/i }));
  }

  beforeEach(() => {
    mockSsoApi.listLdap.mockResolvedValue([LDAP]);
    mockSsoApi.updateLdap.mockResolvedValue(LDAP);
  });

  it("sends an empty string for an emptied field, and omits one that was never set", async () => {
    mockGetHealth.mockResolvedValue({ status: "healthy", version: "1.13.12" });
    await edit("LDAP", "Directory", [/^Bind DN$/, /^Group Filter$/]);
    await waitFor(() => expect(mockSsoApi.updateLdap).toHaveBeenCalledTimes(1));
    const [, payload] = mockSsoApi.updateLdap.mock.calls[0];
    expect(payload).toMatchObject({
      bind_dn: "",
      group_filter: "",
      group_base_dn: "ou=groups,dc=example",
    });
    expect(payload.admin_group_dn).toBeUndefined();
  });

  it("clears the SAML admin group on a server that supports it", async () => {
    mockGetHealth.mockResolvedValue({ status: "healthy", version: "1.13.12" });
    await edit("SAML", "Corporate SAML IdP", [/^Admin Group$/]);
    await waitFor(() => expect(mockSsoApi.updateSaml).toHaveBeenCalledTimes(1));
    expect(mockSsoApi.updateSaml.mock.calls[0][1].admin_group).toBe("");
  });

  it.each([
    ["an older server", { status: "healthy", version: "1.13.11" }],
    ["a server of unknown version", { status: "healthy" }],
  ])("saves nothing and says why on %s", async (_, health) => {
    const { toast } = await import("sonner");
    mockGetHealth.mockResolvedValue(health);
    await edit("SAML", "Corporate SAML IdP", [/^Admin Group$/]);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("cannot clear: Admin Group")),
    );
    cleanup();
    await edit("LDAP", "Directory", [/^Bind DN$/]);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("cannot clear: Bind DN")),
    );
    expect(mockSsoApi.updateSaml).not.toHaveBeenCalled();
    expect(mockSsoApi.updateLdap).not.toHaveBeenCalled();
  });

  it("still clears the group filter on an older server, where that is harmless", async () => {
    await edit("LDAP", "Directory", [/^Group Filter$/]);
    await waitFor(() => expect(mockSsoApi.updateLdap).toHaveBeenCalledTimes(1));
    expect(mockSsoApi.updateLdap.mock.calls[0][1].group_filter).toBe("");
  });
});
