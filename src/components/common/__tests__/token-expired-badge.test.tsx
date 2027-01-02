// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { TokenExpiredBadge } from "../token-expired-badge";

describe("TokenExpiredBadge (#1479)", () => {
  afterEach(() => cleanup());

  it.each([
    ["a past date", "2020-01-01T00:00:00Z", true],
    ["a future date", "2999-01-01T00:00:00Z", false],
    ["no expiry", null, false],
    ["a missing expiry", undefined, false],
  ])("for %s", (_name, expiresAt, shown) => {
    render(<TokenExpiredBadge expiresAt={expiresAt} />);
    expect(screen.queryByText("Expired") !== null).toBe(shown);
  });
});
