import { describe, it, expect } from "vitest";
import {
  ARTIFACT_READ_SCOPE,
  scopesReadArtifacts,
  tokenLacksArtifactRead,
} from "../token-scopes";

describe("scopesReadArtifacts (#1279)", () => {
  it.each([
    [["read:artifacts"]],
    [["write:artifacts"]],
    [["admin"]],
    [["*"]],
    // Bare action parents cover `read:artifacts` / `write:artifacts` in the
    // backend's scopes_grant_access, so legacy tokens holding them still read.
    [["read"]],
    [["write"]],
    [["delete:artifacts", "read:artifacts"]],
    [["trigger:sync", "write:artifacts"]],
  ])("%j reads artifacts", (scopes) => {
    expect(scopesReadArtifacts(scopes)).toBe(true);
  });

  it.each([
    [[]],
    [["delete:artifacts"]],
    [["promote:artifacts"]],
    [["trigger:sync"]],
    [["read:repositories", "write:repositories"]],
    [["read:users"]],
    [["write:findings"]],
    // Near misses are not wildcards.
    [["Admin"]],
    [["read:artifact"]],
    [["artifacts"]],
  ])("%j does not read artifacts", (scopes) => {
    expect(scopesReadArtifacts(scopes)).toBe(false);
  });

  it("the one-click fix scope reads", () => {
    expect(scopesReadArtifacts([ARTIFACT_READ_SCOPE])).toBe(true);
  });
});

describe("tokenLacksArtifactRead (#1279)", () => {
  it("marks a token whose scopes cannot read, including an empty list", () => {
    expect(tokenLacksArtifactRead(["delete:artifacts"])).toBe(true);
    expect(tokenLacksArtifactRead(["trigger:sync"])).toBe(true);
    expect(tokenLacksArtifactRead([])).toBe(true);
  });

  it("does not mark a token that reads", () => {
    expect(tokenLacksArtifactRead(["read:artifacts"])).toBe(false);
    expect(tokenLacksArtifactRead(["*"])).toBe(false);
  });

  it("does not mark a token whose scopes are unknown", () => {
    expect(tokenLacksArtifactRead(undefined)).toBe(false);
    expect(tokenLacksArtifactRead(null)).toBe(false);
  });
});
