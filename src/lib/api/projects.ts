import { apiFetch } from './fetch';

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
};
