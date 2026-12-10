// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/components/ui/select", async () => {
  // Radix Select does not open in jsdom; a native <select> keeps the same contract.
  const R = await import("react");
  const Item = ({ children }: { value: string; disabled?: boolean; children?: React.ReactNode }) => <>{children}</>;
  const Trigger: React.FC<{ id?: string; "aria-label"?: string; className?: string; children?: React.ReactNode }> = () => null;
  const Pass = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
  function walk(node: React.ReactNode, out: { trigger?: Record<string, unknown>; items: React.ReactElement[] }) {
    R.Children.forEach(node, (child) => {
      if (!R.isValidElement(child)) return;
      const el = child as React.ReactElement<Record<string, unknown>>;
      if (el.type === Trigger) out.trigger = el.props;
      else if (el.type === Item) out.items.push(el);
      walk(el.props.children as React.ReactNode, out);
    });
  }
  const Select = ({ value, onValueChange, children }: { value?: string; onValueChange?: (v: string) => void; children?: React.ReactNode }) => {
    const out: { trigger?: Record<string, unknown>; items: React.ReactElement[] } = { items: [] };
    walk(children, out);
    return (
      <select
        id={out.trigger?.id as string | undefined}
        aria-label={out.trigger?.["aria-label"] as string | undefined}
        value={value ?? ""}
        onChange={(e) => onValueChange?.(e.target.value)}
      >
        <option value="" />
        {out.items.map((el) => {
          const p = el.props as { value: string; disabled?: boolean; children?: React.ReactNode };
          return (
            <option key={p.value} value={p.value} disabled={p.disabled}>
              {R.Children.toArray(p.children).join("")}
            </option>
          );
        })}
      </select>
    );
  };
  return { Select, SelectTrigger: Trigger, SelectValue: () => null, SelectContent: Pass, SelectItem: Item };
});

import { ProjectFormDialog } from "../project-form-dialog";

const PROJECT = {
  id: "p1",
  key: "alpha",
  name: "Alpha",
  description: "Team Alpha",
  quota_bytes: 2 * 1024 ** 3,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

function renderDialog(props: Partial<React.ComponentProps<typeof ProjectFormDialog>> = {}) {
  const onSubmit = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <ProjectFormDialog open canEditQuota={false} onSubmit={onSubmit} onOpenChange={onOpenChange} {...props} />,
  );
  return { onSubmit, onOpenChange };
}

afterEach(cleanup);

describe("ProjectFormDialog", () => {
  it("renders nothing while closed", () => {
    renderDialog({ open: false });
    expect(screen.queryByText("Create project")).toBeNull();
  });

  it("creates a project with a lowercased key and trimmed fields", async () => {
    const { onSubmit } = renderDialog();
    expect(screen.getByText("Create project")).toBeInTheDocument();
    const create = screen.getByRole("button", { name: "Create" });
    expect(create).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Key"), "Payments");
    await userEvent.type(screen.getByLabelText("Name"), "  Payments team ");
    await userEvent.type(screen.getByLabelText("Description"), " money ");
    expect(screen.queryByLabelText("Storage quota")).toBeNull();
    await userEvent.click(create);
    expect(onSubmit).toHaveBeenCalledWith({
      key: "payments",
      name: "Payments team",
      description: "money",
      quota_bytes: undefined,
    });
  });

  it("rejects an invalid key and does not submit", async () => {
    const { onSubmit } = renderDialog();
    await userEvent.type(screen.getByLabelText("Key"), "-bad");
    await userEvent.type(screen.getByLabelText("Name"), "Bad");
    expect(screen.getByRole("alert")).toHaveTextContent(/lowercase letters/i);
    expect(screen.getByLabelText("Key")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: "Create" })).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Name"), "{enter}");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("requires a name", async () => {
    renderDialog();
    await userEvent.type(screen.getByLabelText("Key"), "ok");
    await userEvent.type(screen.getByLabelText("Name"), "   ");
    expect(screen.getByRole("button", { name: "Create" })).toBeDisabled();
  });

  it("sends a quota in the chosen unit when the caller may set it", async () => {
    const { onSubmit } = renderDialog({ canEditQuota: true });
    await userEvent.type(screen.getByLabelText("Key"), "q");
    await userEvent.type(screen.getByLabelText("Name"), "Q");
    await userEvent.type(screen.getByLabelText("Storage quota"), "1.5");
    await userEvent.selectOptions(screen.getByLabelText("Quota unit"), "TB");
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ quota_bytes: Math.round(1.5 * 1024 ** 4) }));
  });

  it("edits an existing project: key locked, fields and quota prefilled", async () => {
    const { onSubmit } = renderDialog({ project: PROJECT, canEditQuota: true });
    expect(screen.getByText("Edit project")).toBeInTheDocument();
    expect(screen.getByLabelText("Key")).toBeDisabled();
    expect(screen.getByLabelText("Key")).toHaveValue("alpha");
    expect(screen.getByLabelText("Storage quota")).toHaveValue(2);
    expect(screen.getByLabelText("Quota unit")).toHaveValue("GB");
    const name = screen.getByLabelText("Name");
    await userEvent.clear(name);
    await userEvent.type(name, "Alpha 2");
    await userEvent.clear(screen.getByLabelText("Storage quota"));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSubmit).toHaveBeenCalledWith({
      key: "alpha",
      name: "Alpha 2",
      description: "Team Alpha",
      quota_bytes: undefined,
    });
  });

  it("blocks submit while pending and closes on Cancel", async () => {
    const { onOpenChange } = renderDialog({ project: PROJECT, pending: true });
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
