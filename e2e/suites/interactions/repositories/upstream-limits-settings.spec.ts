import { test, expect, type APIRequestContext, type Page } from '@playwright/test';

// Upstream byte limits on a Remote (#1285), skips on a backend without the endpoint
test.describe.serial('Upstream limits settings', () => {
  const REMOTE = 'e2e-upstream-limits-remote';
  const LOCAL = 'e2e-upstream-limits-local';
  const api = `/api/v1/repositories/${REMOTE}/upstream-limits`;
  const GiB = 1024 ** 3;

  test.beforeAll(async ({ request }) => {
    // Ignore conflicts so reruns are stable
    await request.post('/api/v1/repositories', {
      data: {
        key: REMOTE,
        name: 'E2E Upstream Limits Remote',
        format: 'npm',
        repo_type: 'remote',
        upstream_url: 'https://registry.npmjs.org',
        is_public: false,
      },
    });
    await request.post('/api/v1/repositories', {
      data: { key: LOCAL, name: 'E2E Upstream Limits Local', format: 'npm', repo_type: 'local', is_public: false },
    });
  });

  test.afterAll(async ({ request }) => {
    await request.delete(`/api/v1/repositories/${REMOTE}`).catch(() => {});
    await request.delete(`/api/v1/repositories/${LOCAL}`).catch(() => {});
  });

  async function openSettings(page: Page, key: string) {
    await page.goto(`/repositories/${key}`);
    await page.getByRole('tab', { name: /settings/i }).click();
  }

  async function stored(request: APIRequestContext) {
    const body = await (await request.get(api)).json();
    return { max_object_bytes: body.max_object_bytes, bytes_per_day: body.bytes_per_day };
  }

  test('UI: an admin sets, reloads and clears the limits', async ({ page, request }) => {
    const reset = await request.put(api, { data: { max_object_bytes: null, bytes_per_day: null } });
    test.skip(!reset.ok(), `Upstream limits endpoint not available (status ${reset.status()})`);

    await openSettings(page, REMOTE);
    const section = page.locator('section[aria-labelledby="settings-upstream-limits-heading"]');
    await expect(section.getByLabel('Max object size', { exact: true })).toHaveValue('', { timeout: 15000 });
    await section.getByLabel('Max object size', { exact: true }).fill('2');
    await section.getByLabel('Daily byte budget', { exact: true }).fill('500');
    await section.getByRole('button', { name: 'Save' }).click();
    await expect
      .poll(() => stored(request))
      .toEqual({ max_object_bytes: 2 * GiB, bytes_per_day: 500 * GiB });

    await page.reload();
    await page.getByRole('tab', { name: /settings/i }).click();
    await expect(section.getByLabel('Max object size', { exact: true })).toHaveValue('2', { timeout: 15000 });
    await expect(section.getByTestId('upstream-usage')).toContainText('of 500 GiB');

    await section.getByLabel('Daily byte budget', { exact: true }).fill('');
    await section.getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => stored(request)).toEqual({ max_object_bytes: 2 * GiB, bytes_per_day: null });
    await expect(section.getByTestId('upstream-usage')).toContainText('not counted');
  });

  test('UI: a local repository has no upstream limits section', async ({ page }) => {
    await openSettings(page, LOCAL);
    await expect(page.getByRole('heading', { name: 'General', exact: true }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('heading', { name: 'Upstream Limits', exact: true })).toHaveCount(0);
  });
});
