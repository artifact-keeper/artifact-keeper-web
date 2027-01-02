import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/sdk-client", () => ({}));
vi.mock("@artifact-keeper/sdk", () => ({}));

const mockApiFetch = vi.fn();
vi.mock("@/lib/api/fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/fetch")>()),
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
}));

import { profileApi } from "../profile";

describe("profileApi.previewAccessTokenRepoSelector (#1333)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("posts the selector to the personal token preview, not the service-account one", async () => {
    const selector = { match_formats: ["npm"], match_pattern: "libs-*" };
    const response = {
      matched_repositories: [{ id: "repo-1", key: "libs-npm", format: "npm" }],
      total: 1,
    };
    mockApiFetch.mockResolvedValue(response);

    const result = await profileApi.previewAccessTokenRepoSelector(selector);

    expect(mockApiFetch).toHaveBeenCalledTimes(1);
    expect(mockApiFetch).toHaveBeenCalledWith(
      "/api/v1/auth/tokens/repo-selector/preview",
      {
        method: "POST",
        body: JSON.stringify({ repo_selector: selector }),
      }
    );
    expect(result).toEqual(response);
  });

  it("passes a refusal through to the caller", async () => {
    mockApiFetch.mockRejectedValue(new Error("Invalid repo_selector"));
    await expect(
      profileApi.previewAccessTokenRepoSelector({ match_formats: ["npm"] })
    ).rejects.toThrow("Invalid repo_selector");
  });
});
