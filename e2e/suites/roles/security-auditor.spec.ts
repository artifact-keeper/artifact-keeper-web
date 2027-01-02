import { test, expect } from '../../fixtures/test-fixtures';
import { expectAdminRoutesDenied } from '../../fixtures/role-access';

test.describe('Security Auditor role access', () => {
  test('can access dashboard', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('domcontentloaded');
    await expect(page).not.toHaveURL(/\/login/);
  });

  test('can access repositories', async ({ page }) => {
    await page.goto('/repositories');
    await page.waitForLoadState('domcontentloaded');
    await expect(page).not.toHaveURL(/\/login|\/error/);
  });

  test('admin pages are denied', async ({ page }) => {
    await expectAdminRoutesDenied(page);
  });

  test('sidebar hides admin sections', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('domcontentloaded');

    const sidebar = page.locator('[data-slot="sidebar"]').first();
    await expect(sidebar.getByText('Overview')).toBeVisible();
    await expect(sidebar.getByText('Artifacts')).toBeVisible();
    // Security, Operations, Administration are admin-only
    await expect(sidebar.getByText('Administration')).not.toBeVisible();
  });
});
