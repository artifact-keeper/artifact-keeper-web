/**
 * Who may create and manage repositories, mirroring the backend (artifact-keeper
 * `POST /repositories`): a global admin may create anywhere, a project admin only
 * inside a project they administer, and a plain project member (read/write)
 * not at all.
 *
 * `administeredProjectIds` is the set of projects the caller can read. The
 * backend only lets a project admin read a project record, so for anyone who
 * is not a global admin that set is exactly the projects they administer.
 *
 * Known gap: a user holding a system-level `admin` permission grant may also
 * create repositories, but the API gives the web no way to see that grant, so
 * such a user is treated as unable to here.
 */
export function canCreateRepository(
  isGlobalAdmin: boolean,
  administeredProjectIds: ReadonlySet<string>,
): boolean {
  return isGlobalAdmin || administeredProjectIds.size > 0;
}

export type CreateAccess = "allowed" | "unknown" | "denied";

/**
 * What the UI knows about whether the caller may create a repository, as three
 * states rather than a yes/no, because the web cannot always tell:
 *
 * - `allowed`: a global admin, or someone who administers a project.
 * - `unknown`: not a global admin, and the project list has not loaded yet.
 *   Treated like `allowed` (the button works) so a project admin is not briefly
 *   locked out while it loads.
 * - `denied`: not a global admin and administers no project. The button is
 *   shown but disabled, with the reason. A holder of a system-level `admin`
 *   grant can still create on the backend and lands here, because the web
 *   cannot see that grant; that is why this is disabled-with-an-explanation
 *   and not hidden (#1043).
 */
export function createAccess(
  isGlobalAdmin: boolean,
  administeredProjectIds: ReadonlySet<string>,
  projectsKnown: boolean,
): CreateAccess {
  if (canCreateRepository(isGlobalAdmin, administeredProjectIds)) return "allowed";
  return projectsKnown ? "denied" : "unknown";
}

/** Edit and delete: global admins, and project admins for repositories in their project. */
export function canManageRepository(
  isGlobalAdmin: boolean,
  repoProjectId: string | undefined,
  administeredProjectIds: ReadonlySet<string>,
): boolean {
  return isGlobalAdmin || (!!repoProjectId && administeredProjectIds.has(repoProjectId));
}
