// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { PageHeader } from "../page-header";

afterEach(cleanup);

describe("PageHeader", () => {
  it("keeps room for the title and lets the actions wrap below it (#1491)", () => {
    render(<PageHeader title="Lifecycle Policies" actions={<button>New Policy</button>} />);
    const title = screen.getByRole("heading", { name: "Lifecycle Policies" }).parentElement!;
    expect(title.parentElement).toHaveClass("flex-wrap");
    expect(title).toHaveClass("basis-64");
    expect(screen.getByRole("button").parentElement).toHaveClass("flex-wrap", "max-w-full");
  });
});
