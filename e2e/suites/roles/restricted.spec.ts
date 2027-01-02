import { test, expect } from '../../fixtures/test-fixtures';
import { expectAdminRoutesDenied } from '../../fixtures/role-access';

test.describe('Restricted role access', () => {
  test('can access dashboard', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('domcontentloaded');
    await expect(page).not.toHaveURL(/\/login/);
  });

  test('can access own profile', async ({ page }) => {
    await page.goto('/profile');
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
    // Admin-only sections should be hidden
    await expect(sidebar.getByText('Administration')).not.toBeVisible();
  });
});
