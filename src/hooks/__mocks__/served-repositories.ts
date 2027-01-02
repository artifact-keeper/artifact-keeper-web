import type { Repository } from "@/types";

/** What the server holds, for the mocked picker and the mocked hooks. */
export const served: { repositories: Repository[] } = { repositories: [] };

/** Only the fields a test needs have to be given. */
export function serveRepositories(repositories: Partial<Record<keyof Repository, unknown>>[]) {
  served.repositories = repositories as Repository[];
}
