import { test, expect, type Page } from '@playwright/test';

// Package Search switch on a Composer Remote (#1288), skips on a backend without the setting
test.describe.serial('Composer upstream search', () => {
  const COMPOSER = 'e2e-composer-search-remote';
  const NPM = 'e2e-composer-search-npm';

  test.beforeAll(async ({ request }) => {
    // Ignore conflicts so reruns are stable
    await request.post('/api/v1/repositories', {
      data: {
        key: COMPOSER,
        name: 'E2E Composer Search Remote',
        format: 'composer',
        repo_type: 'remote',
        upstream_url: 'https://repo.packagist.org',
        is_public: false,
      },
    });
    await request.post('/api/v1/repositories', {
      data: {
        key: NPM,
        name: 'E2E Composer Search npm',
        format: 'npm',
        repo_type: 'remote',
        upstream_url: 'https://registry.npmjs.org',
        is_public: false,
      },
    });
  });

  test.afterAll(async ({ request }) => {
    await request.delete(`/api/v1/repositories/${COMPOSER}`).catch(() => {});
    await request.delete(`/api/v1/repositories/${NPM}`).catch(() => {});
  });

  async function openSettings(page: Page, key: string) {
    await page.goto(`/repositories/${key}`);
    await page.getByRole('tab', { name: /settings/i }).click();
  }

  async function stored(request: import('@playwright/test').APIRequestContext) {
    return (await (await request.get(`/api/v1/repositories/${COMPOSER}`)).json()).composer_upstream_search;
  }

  test('UI: an admin turns upstream search on and off', async ({ page, request }) => {
    const reset = await request.patch(`/api/v1/repositories/${COMPOSER}`, {
      data: { composer_upstream_search: false },
    });
    test.skip(!reset.ok() || (await stored(request)) !== false, 'Backend without composer_upstream_search');

    await openSettings(page, COMPOSER);
    const toggle = page.getByRole('switch', { name: 'Forward package search to the upstream' });
    await expect(toggle).not.toBeChecked({ timeout: 15000 });

    await toggle.click();
    await expect(toggle).toBeChecked();
    await expect.poll(() => stored(request)).toBe(true);

    await page.reload();
    await page.getByRole('tab', { name: /settings/i }).click();
    await expect(toggle).toBeChecked({ timeout: 15000 });

    await toggle.click();
    await expect(toggle).not.toBeChecked();
    await expect.poll(() => stored(request)).toBe(false);
  });

  test('UI: an npm Remote has no upstream search switch', async ({ page }) => {
    await openSettings(page, NPM);
    await expect(page.getByRole('heading', { name: 'General', exact: true }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('heading', { name: 'Package Search', exact: true })).toHaveCount(0);
  });
});
