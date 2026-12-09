import { test, expect } from '@playwright/test';

/**
 * The security page's Vulnerability Databases card reads a live scanner probe
 * whose answer (and timing) varies between runs, so the report is stubbed
 * with a fixed one (#1254). Its dates and ages are masked anyway.
 */
const VULN_DB_REPORT = {
  checked_at: '2026-11-23T12:00:00Z',
  max_age_seconds: 7 * 86_400,
  any_stale: true,
  affects_verdicts: false,
  engines: [
    {
      engine: 'grype',
      scan_types: ['grype'],
      version: 'grype-db-v6.0.2',
      published_at: '2026-11-23T04:10:00Z',
      age_seconds: 28_200,
      next_update: null,
      offline: null,
      source: 'scanner',
      state: 'ok',
    },
    {
      engine: 'trivy',
      scan_types: ['filesystem', 'image', 'incus'],
      version: 'trivy-db-v2',
      published_at: '2026-10-24T12:00:00Z',
      age_seconds: 30 * 86_400,
      next_update: '2026-10-25T12:00:00Z',
      offline: true,
      source: 'adapter',
      state: 'stale',
    },
  ],
};

test.describe('Visual regression: admin pages', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/v1/admin/security/vuln-db', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(VULN_DB_REPORT),
      }),
    );
  });

  const pages = [
    { name: 'users', route: '/users' },
    { name: 'groups', route: '/groups' },
    { name: 'settings', route: '/settings' },
    { name: 'security', route: '/security' },
    { name: 'analytics', route: '/analytics' },
    { name: 'monitoring', route: '/monitoring' },
    { name: 'permissions', route: '/permissions' },
    { name: 'quality-gates', route: '/quality-gates' },
    { name: 'backups', route: '/backups' },
    { name: 'lifecycle', route: '/lifecycle' },
    { name: 'telemetry', route: '/telemetry' },
    { name: 'system-health', route: '/system-health' },
  ];

  for (const { name, route } of pages) {
    test(`${name} - desktop`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.goto(route);
      await page.waitForLoadState('domcontentloaded');
      if (name === 'security') {
        await expect(page.getByTestId('vuln-db-panel')).toBeVisible({ timeout: 10000 });
      }
      await page.waitForTimeout(1000);
      await expect(page).toHaveScreenshot(`${name}-desktop-admin.png`, {
        maxDiffPixelRatio: 0.01,
        fullPage: true,
        stylePath: './e2e/visual-mask.css',
      });
    });
  }
});
