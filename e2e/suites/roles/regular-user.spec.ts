import { test, expect } from '../../fixtures/test-fixtures';
import { expectAdminRoutesDenied } from '../../fixtures/role-access';
import { expectMcpCurationDenied } from '../../fixtures/mcp-curation-mocks';

test.describe('Developer role access', () => {
  test('can access repositories', async ({ page }) => {
    await page.goto('/repositories');
    await page.waitForLoadState('domcontentloaded');
    await expect(page).not.toHaveURL(/\/login|\/error/);
    await expect(page.getByText(/repositor/i).first()).toBeVisible();
  });

  test('can access packages', async ({ page }) => {
    await page.goto('/packages');
    await page.waitForLoadState('domcontentloaded');
    await expect(page).not.toHaveURL(/\/login|\/error/);
  });

  test('can access profile', async ({ page }) => {
    await page.goto('/profile');
    await page.waitForLoadState('domcontentloaded');
    await expect(page).not.toHaveURL(/\/login|\/error/);
  });

  test('admin pages are denied', async ({ page }) => {
    await expectAdminRoutesDenied(page);
  });

  test('sidebar hides admin sections', async ({ page }) => {
    await page.goto('/');
    const sidebar = page.locator('[data-slot="sidebar"]').first();
    // Wait for the sidebar first: nothing is visible before it renders.
    await expect(sidebar.getByText('Overview')).toBeVisible();
    await expect(sidebar.getByText('Artifacts')).toBeVisible();
    await expect(sidebar.getByText('Security')).not.toBeVisible();
    await expect(sidebar.getByText('Operations')).not.toBeVisible();
    await expect(sidebar.getByText('Administration')).not.toBeVisible();
  });

  test('cannot reach the MCP approval queue on /curation', async ({ page }) => {
    await expectMcpCurationDenied(page);
  });
});
