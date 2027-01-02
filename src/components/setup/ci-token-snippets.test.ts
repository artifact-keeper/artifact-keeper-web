// @vitest-environment jsdom
import { describe, it, expect } from "vitest";

import type { Repository } from "@/types";
import type { RepoSetupContent, SetupStep } from "./repo-setup-guide";
import { buildCiTokenSnippets } from "./ci-token-snippets";

const TOKEN = "abcd1234_0123456789abcdef0123456789abcdef";
const USER = "svc-ci-my-repo";

function makeRepo(overrides: Partial<Repository> = {}): Repository {
  return {
    id: "r1",
    key: "my-repo",
    name: "My Repo",
    format: "maven",
    repo_type: "local",
    is_public: false,
    storage_used_bytes: 0,
    created_at: "2025-01-01T00:00:00Z",
    updated_at: "2025-01-01T00:00:00Z",
    ...overrides,
  };
}

function steps(content: RepoSetupContent, variant?: string): SetupStep[] {
  if (content.kind === "steps") return content.steps;
  const v = content.variants.find((x) => x.key === variant);
  if (!v) throw new Error(`no variant ${variant}`);
  return v.steps;
}

function allCode(s: SetupStep[]): string {
  return s.map((x) => x.code ?? "").join("\n");
}

function allText(content: RepoSetupContent): string {
  const list = content.kind === "steps" ? [content.steps] : content.variants.map((v) => v.steps);
  return list
    .flat()
    .map((s) => `${s.description ?? ""}\n${s.code ?? ""}`)
    .join("\n");
}

describe("buildCiTokenSnippets", () => {
  it("never leaves a placeholder behind, for any format", () => {
    const formats = [
      "maven", "gradle", "npm", "pypi", "docker", "helm", "generic", "cargo", "nuget", "conda",
    ] as const;
    for (const format of formats) {
      const text = allText(buildCiTokenSnippets(makeRepo({ format }), TOKEN, USER));
      expect(text, format).not.toContain("YOUR_TOKEN");
      expect(text, format).not.toContain("YOUR_USERNAME");
    }
  });

  it("puts the token in Maven settings.xml as the password, with a note on the username", () => {
    const code = allCode(steps(buildCiTokenSnippets(makeRepo(), TOKEN, USER), "maven"));
    expect(code).toContain(`<password>${TOKEN}</password>`);
    expect(code).toContain(`<username>${USER}</username>`);
    expect(code).toContain("<!-- Any username works. The token is the password. -->");
  });

  it("fills the Gradle Kotlin DSL credentials", () => {
    const code = allCode(steps(buildCiTokenSnippets(makeRepo(), TOKEN, USER), "gradle-kotlin"));
    expect(code).toContain(`myRepoPassword=${TOKEN}`);
    expect(code).toContain("# Any username works. The token is the password.");
    expect(code).toContain('url = uri("');
  });

  it("writes the token into .npmrc and the npm CLI config", () => {
    const content = buildCiTokenSnippets(makeRepo({ format: "npm" }), TOKEN, USER);
    // The .npmrc file form is the pnpm / Bun variant; npm itself uses `npm config set`.
    expect(allCode(steps(content, "pnpm"))).toContain(`/npm/my-repo/:_authToken=${TOKEN}`);
    expect(allCode(steps(content, "npm"))).toContain(`/npm/my-repo/:_authToken ${TOKEN}`);
  });

  it("gives pip an authenticated index URL and twine the token as password", () => {
    const content = buildCiTokenSnippets(makeRepo({ format: "pypi" }), TOKEN, USER);
    expect(allCode(steps(content, "pip"))).toContain(`://${USER}:${TOKEN}@`);
    const twine = allCode(steps(content, "twine"));
    expect(twine).toContain(`password = ${TOKEN}`);
    expect(twine).toContain("# Any username works. The token is the password.");
  });

  it("logs docker in without a prompt, reading the token from stdin", () => {
    const code = allCode(steps(buildCiTokenSnippets(makeRepo({ format: "docker" }), TOKEN, USER)));
    expect(code).toMatch(
      new RegExp(`echo '${TOKEN}' \\| docker login \\S+ --username ${USER} --password-stdin`),
    );
    expect(code).toContain("# Any username works. The token is the password.");
  });

  it("gives helm credentials for the repository and for the chart upload", () => {
    const code = allCode(steps(buildCiTokenSnippets(makeRepo({ format: "helm" }), TOKEN, USER)));
    expect(code).toContain(`--username ${USER} --password ${TOKEN}`);
    expect(code).toContain(`-u ${USER}:${TOKEN}`);
    expect(code).not.toContain("helm registry login");
  });

  it.each(["local", "remote"] as const)("logs helm in to the OCI registry of a %s repository", (repo_type) => {
    const code = allCode(steps(buildCiTokenSnippets(makeRepo({ format: "helm_oci", repo_type }), TOKEN, USER)));
    expect(code).toMatch(
      new RegExp(`echo '${TOKEN}' \\| helm registry login \\S+ --username ${USER} --password-stdin`),
    );
    expect(code.match(/helm registry login/g)).toHaveLength(1);
  });

  it("uses the token as a bearer token for generic curl", () => {
    const code = allCode(steps(buildCiTokenSnippets(makeRepo({ format: "generic" }), TOKEN, USER)));
    expect(code).toContain(`Authorization: Bearer ${TOKEN}`);
    expect(code).toContain("/api/v1/repositories/my-repo/");
  });

  it("keeps the token out of the prose", () => {
    const content = buildCiTokenSnippets(makeRepo({ format: "conda" }), TOKEN, USER);
    const descriptions = (content.kind === "variants" ? content.variants : [])
      .flatMap((v) => v.steps)
      .map((s) => s.description ?? "")
      .join("\n");
    expect(descriptions).not.toContain(TOKEN);
  });
});
