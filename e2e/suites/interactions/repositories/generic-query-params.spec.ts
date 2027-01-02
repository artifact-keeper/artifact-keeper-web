import { test, expect, type APIRequestContext, type Page } from '@playwright/test';

// Forwarded query parameters on a Generic Remote (#1287), skips on a backend without the setting
test.describe.serial('Generic Remote forwarded query parameters', () => {
  const GENERIC = 'e2e-query-params-remote';
  const NPM = 'e2e-query-params-npm';

  test.beforeAll(async ({ request }) => {
    // Ignore conflicts so reruns are stable
    await request.post('/api/v1/repositories', {
      data: {
        key: GENERIC,
        name: 'E2E Query Params Remote',
        format: 'generic',
        repo_type: 'remote',
        upstream_url: 'https://go.dev',
        is_public: false,
      },
    });
    await request.post('/api/v1/repositories', {
      data: {
        key: NPM,
        name: 'E2E Query Params npm',
        format: 'npm',
        repo_type: 'remote',
        upstream_url: 'https://registry.npmjs.org',
        is_public: false,
      },
    });
  });

  test.afterAll(async ({ request }) => {
    await request.delete(`/api/v1/repositories/${GENERIC}`).catch(() => {});
    await request.delete(`/api/v1/repositories/${NPM}`).catch(() => {});
  });

  async function openSettings(page: Page, key: string) {
    await page.goto(`/repositories/${key}`);
    await page.getByRole('tab', { name: /settings/i }).click();
  }

  async function stored(request: APIRequestContext) {
    return (await (await request.get(`/api/v1/repositories/${GENERIC}`)).json()).generic_forwarded_query_params;
  }

  test('UI: an admin sets, reloads and clears the list', async ({ page, request }) => {
    const reset = await request.patch(`/api/v1/repositories/${GENERIC}`, {
      data: { generic_forwarded_query_params: [] },
    });
    test.skip(!reset.ok() || !Array.isArray(await stored(request)), 'Backend without generic_forwarded_query_params');

    await openSettings(page, GENERIC);
    const section = page.locator('section[aria-labelledby="settings-query-params-heading"]');
    const field = section.getByLabel('Forwarded query parameters', { exact: true });
    await expect(field).toBeVisible({ timeout: 15000 });

    await field.fill('token');
    await field.press('Enter');
    await expect(section.getByRole('alert')).toContainText('never forwarded');

    await field.fill('mode');
    await field.press('Enter');
    await section.getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => stored(request)).toEqual(['mode']);

    await page.reload();
    await page.getByRole('tab', { name: /settings/i }).click();
    await expect(section.getByRole('button', { name: 'Remove mode' })).toBeVisible({ timeout: 15000 });

    await section.getByRole('button', { name: 'Remove mode' }).click();
    await section.getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => stored(request)).toEqual([]);
  });

  test('UI: an npm Remote has no query forwarding section', async ({ page }) => {
    await openSettings(page, NPM);
    await expect(page.getByRole('heading', { name: 'General', exact: true }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('heading', { name: 'Query Forwarding', exact: true })).toHaveCount(0);
  });
});
