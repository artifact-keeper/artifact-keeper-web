// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { StagingArtifact } from "@/types/promotion";

vi.mock("@/lib/api/promotion", () => ({ promotionApi: { rejectArtifact: vi.fn() } }));
vi.mock("./artifact-list-preview", () => ({ ArtifactListPreview: () => null }));

import { RejectionDialog } from "./rejection-dialog";

afterEach(() => cleanup());

function renderDialog(selectedArtifacts: StagingArtifact[]) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RejectionDialog open onOpenChange={() => {}} sourceRepoKey="stg" selectedArtifacts={selectedArtifacts} />
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "broken" } });
}

describe("RejectionDialog (#1511)", () => {
  it("can be confirmed for a selected artifact", () => {
    renderDialog([{ id: "a1", name: "a" } as StagingArtifact]);
    expect(screen.getByRole("button", { name: "Reject Artifact" })).toBeEnabled();
  });

  it("cannot be confirmed for an empty selection", () => {
    renderDialog([]);
    expect(screen.getByRole("button", { name: "Reject Artifact" })).toBeDisabled();
  });
});
