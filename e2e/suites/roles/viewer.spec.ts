import { test, expect } from '../../fixtures/test-fixtures';
import { expectAdminRoutesDenied } from '../../fixtures/role-access';
import { expectMcpCurationDenied } from '../../fixtures/mcp-curation-mocks';

test.describe('Viewer role access', () => {
  test('can view repositories', async ({ page }) => {
    await page.goto('/repositories');
    await page.waitForLoadState('domcontentloaded');
    await expect(page).not.toHaveURL(/\/login|\/error/);
  });

  test('can view packages', async ({ page }) => {
    await page.goto('/packages');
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
    // Admin-only sections should be hidden for non-admin users
    await expect(sidebar.getByText('Security')).not.toBeVisible();
    await expect(sidebar.getByText('Operations')).not.toBeVisible();
    await expect(sidebar.getByText('Administration')).not.toBeVisible();
  });

  test('cannot reach the MCP approval queue on /curation', async ({ page }) => {
    await expectMcpCurationDenied(page);
  });
});
