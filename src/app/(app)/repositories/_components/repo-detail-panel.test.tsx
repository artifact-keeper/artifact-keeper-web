// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/components/ui/scroll-area", () => ({
  ScrollArea: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

// Stands in for the real content, which keeps its edits in local state.
vi.mock("./repo-detail-content", () => ({
  RepoDetailContent: ({ repoKey }: { repoKey: string }) => {
    const [edit, setEdit] = useState("");
    return (
      <input aria-label={repoKey} value={edit} onChange={(e) => setEdit(e.target.value)} />
    );
  },
}));

import { RepoDetailPanel } from "./repo-detail-panel";

describe("RepoDetailPanel", () => {
  afterEach(cleanup);

  it("drops the state of one repository when another is selected (#1363)", () => {
    const { rerender } = render(<RepoDetailPanel repoKey="demo-a" onRenamed={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("demo-a"), { target: { value: "unsaved" } });

    rerender(<RepoDetailPanel repoKey="demo-b" onRenamed={vi.fn()} />);
    expect((screen.getByLabelText("demo-b") as HTMLInputElement).value).toBe("");
  });
});
