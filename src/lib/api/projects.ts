import { apiFetch, queryString } from './fetch';

/** A project (backend migration 155): a named set of repositories. */
export interface Project {
  id: string;
  key: string;
  name: string;
  description?: string | null;
}

export const projectsApi = {
  /** `GET /api/v1/projects`, admin only. The backend returns every project. */
  list: async (): Promise<Project[]> => {
    const data = await apiFetch<{ items: Project[] }>('/api/v1/projects');
    return data.items;
  },

  /**
   * Ids of the repositories in a project, through the repository listing's
   * `project` filter (backend #2472). A project rule covers exactly these.
   */
  listRepositoryIds: async (projectId: string): Promise<string[]> => {
    const ids: string[] = [];
    // The listing caps `per_page` at 100.
    for (let page = 1; ; page++) {
      const data = await apiFetch<{
        items: { id: string }[];
        pagination?: { total_pages: number };
      }>(`/api/v1/repositories${queryString({ project: projectId, page, per_page: 100 })}`);
      ids.push(...data.items.map((r) => r.id));
      if (page >= (data.pagination?.total_pages ?? 1) || data.items.length === 0) return ids;
    }
  },
};
