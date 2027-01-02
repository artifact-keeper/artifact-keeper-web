// For `vi.mock("@/hooks/use-repositories")`, filled by `serveRepositories`.
import { served } from "./served-repositories";

export const useRepositoryLookup = (_values: unknown, by: "id" | "key" = "id") =>
  new Map(served.repositories.map((r) => [r[by], r]));

export const useAllRepositories = () => ({ data: served.repositories, isLoading: false });
