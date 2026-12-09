// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mockPush = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mockPush }) }));

const mockLogout = vi.fn();
vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => ({
    user: { id: "u1", username: "oidc-user", display_name: "OIDC User" },
    isAuthenticated: true,
    logout: mockLogout,
  }),
}));

// Render the menu inline so its items are clickable without a portal.
vi.mock("@/components/ui/dropdown-menu", () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
  return {
    DropdownMenu: Pass,
    DropdownMenuContent: Pass,
    DropdownMenuSeparator: () => null,
    DropdownMenuTrigger: Pass,
    DropdownMenuItem: ({ children, onClick }: { children?: React.ReactNode; onClick?: () => void }) => (
      <button role="menuitem" onClick={onClick}>{children}</button>
    ),
  };
});
vi.mock("@/components/ui/sidebar", () => ({ SidebarTrigger: () => null }));
vi.mock("@/components/search/quick-search", () => ({ QuickSearch: () => null }));
vi.mock("../instance-switcher", () => ({ InstanceSwitcher: () => null }));
vi.mock("../theme-menu", () => ({ ThemeMenu: () => null }));

import { AppHeader } from "../app-header";

describe("AppHeader sign-out (#1272)", () => {
  beforeEach(() => {
    mockPush.mockReset();
    mockLogout.mockReset();
  });
  afterEach(() => cleanup());

  it("returns to the dashboard after a local sign-out", async () => {
    mockLogout.mockResolvedValue(false);
    render(<AppHeader />);
    await userEvent.click(screen.getByRole("menuitem", { name: /logout/i }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/"));
  });

  it("does not navigate in the app while the browser goes to the identity provider", async () => {
    mockLogout.mockResolvedValue(true);
    render(<AppHeader />);
    await userEvent.click(screen.getByRole("menuitem", { name: /logout/i }));
    await waitFor(() => expect(mockLogout).toHaveBeenCalled());
    expect(mockPush).not.toHaveBeenCalled();
  });
});
