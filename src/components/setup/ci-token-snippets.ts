import type { Repository } from "@/types";
import {
  getRepoSetupContent,
  type RepoSetupContent,
  type SetupStep,
} from "@/components/setup/repo-setup-guide";

/**
 * Client snippets for a freshly minted CI token (artifact-keeper#6944).
 *
 * This does not write snippets of its own: it takes the repository's Setup
 * guide content (`getRepoSetupContent`, the same generator the Setup tab and
 * the central Setup page render) and fills in the real credentials, so the
 * two can never drift apart. Only the few steps that log in without a
 * credential (docker login, helm registry login, helm repo add, pip's index URL) are rewritten to
 * carry one, because a CI job cannot answer an interactive prompt.
 */

const TOKEN_PLACEHOLDER = "YOUR_TOKEN";
const USERNAME_PLACEHOLDER = "YOUR_USERNAME";
/** Clients that take a username and a password ignore the username for an API token. */
const PASSWORD_NOTE = "Any username works. The token is the password.";

/** True when a snippet carries both a username and the token as a password. */
function takesUsernameAndPassword(code: string): boolean {
  return (
    code.includes(TOKEN_PLACEHOLDER) &&
    (code.includes(USERNAME_PLACEHOLDER) || code.includes("__token__") || /Username=/.test(code))
  );
}

/** Prefix a snippet with a comment in the syntax its file uses. */
function withComment(code: string, note: string): string {
  if (code.trimStart().startsWith("<")) return `<!-- ${note} -->\n${code}`;
  return `# ${note}\n${code}`;
}

/** Shell-quote a value for single-quoted use. */
function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * Give a credential-less login step a credential. Applied before the
 * placeholders are filled in, so it only ever writes placeholders itself.
 */
function addCredentials(code: string): string {
  return code
    .split("\n")
    .map((line) => {
      const docker = /^docker login (\S+)$/.exec(line);
      if (docker) {
        return `echo ${TOKEN_PLACEHOLDER} | docker login ${docker[1]} --username ${USERNAME_PLACEHOLDER} --password-stdin`;
      }
      const helm = /^helm repo add (\S+) (\S+)$/.exec(line);
      if (helm) {
        return `helm repo add ${helm[1]} ${helm[2]} --username ${USERNAME_PLACEHOLDER} --password ${TOKEN_PLACEHOLDER}`;
      }
      const helmLogin = /^helm registry login (\S+)$/.exec(line);
      if (helmLogin) {
        return `echo ${TOKEN_PLACEHOLDER} | helm registry login ${helmLogin[1]} --username ${USERNAME_PLACEHOLDER} --password-stdin`;
      }
      const pipIndex = /^index-url = (https?):\/\/(.+)$/.exec(line);
      if (pipIndex) {
        return `index-url = ${pipIndex[1]}://${USERNAME_PLACEHOLDER}:${TOKEN_PLACEHOLDER}@${pipIndex[2]}`;
      }
      const pipInstall = /^pip install --index-url (https?):\/\/(\S+) (.+)$/.exec(line);
      if (pipInstall) {
        return `pip install --index-url ${pipInstall[1]}://${USERNAME_PLACEHOLDER}:${TOKEN_PLACEHOLDER}@${pipInstall[2]} ${pipInstall[3]}`;
      }
      return line;
    })
    .join("\n");
}

function fillStep(step: SetupStep, token: string, username: string): SetupStep {
  const description = step.description
    ?.replaceAll(TOKEN_PLACEHOLDER, "the token")
    .replaceAll(USERNAME_PLACEHOLDER, "the username");
  if (step.code === undefined) return { ...step, description };

  let code = addCredentials(step.code);
  if (takesUsernameAndPassword(code)) code = withComment(code, PASSWORD_NOTE);
  // docker/helm read the token from stdin, so it must be shell-quoted there.
  code = code
    .replaceAll(`echo ${TOKEN_PLACEHOLDER} |`, `echo ${shellQuote(token)} |`)
    .replaceAll(TOKEN_PLACEHOLDER, token)
    .replaceAll(USERNAME_PLACEHOLDER, username);
  return { ...step, code, description };
}

/**
 * The repository's Setup guide content with `token` and `username` filled in.
 * `username` should be the service account's username; any value works for
 * the clients that take one, and using the real one keeps logs readable.
 */
export function buildCiTokenSnippets(
  repo: Repository,
  token: string,
  username: string,
): RepoSetupContent {
  const content = getRepoSetupContent(repo);
  const fill = (steps: SetupStep[]) => steps.map((s) => fillStep(s, token, username));
  if (content.kind === "variants") {
    return {
      ...content,
      variants: content.variants.map((v) => ({ ...v, steps: fill(v.steps) })),
    };
  }
  return { kind: "steps", steps: fill(content.steps) };
}
