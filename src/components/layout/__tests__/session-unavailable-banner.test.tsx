// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import React from "react";

const mockRetry = vi.fn();
const authState: {
  sessionUnavailable: { retryInSeconds: number } | null;
  retrySessionCheck: () => void;
} = { sessionUnavailable: null, retrySessionCheck: () => mockRetry() };
vi.mock("@/providers/auth-provider", () => ({ useAuth: () => authState }));

import { SessionUnavailableBanner } from "../session-unavailable-banner";

afterEach(() => {
  cleanup();
  mockRetry.mockReset();
  authState.sessionUnavailable = null;
});

describe("SessionUnavailableBanner (#1281)", () => {
  it("renders nothing while the session check is not blocked", () => {
    const { container } = render(<SessionUnavailableBanner />);
    expect(container).toBeEmptyDOMElement();
  });

  it("says the server is busy and when it will check again", () => {
    authState.sessionUnavailable = { retryInSeconds: 4 };
    render(<SessionUnavailableBanner />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The server is busy, so your session could not be checked yet. Trying again in 4 seconds."
    );
    expect(screen.getByRole("alert")).not.toHaveTextContent(/sign/i);
  });

  it("uses the singular for one second and retries on demand", () => {
    authState.sessionUnavailable = { retryInSeconds: 1 };
    render(<SessionUnavailableBanner />);
    expect(screen.getByRole("alert")).toHaveTextContent("Trying again in 1 second.");
    fireEvent.click(screen.getByRole("button", { name: "Retry now" }));
    expect(mockRetry).toHaveBeenCalledTimes(1);
  });
});
