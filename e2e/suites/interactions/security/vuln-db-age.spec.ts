import { test, expect, type Page, type Route } from '@playwright/test';

/**
 * Vulnerability database age and the stale warning (web #1254, backend
 * artifact-keeper#5177).
 *
 * A stale database needs a scanner whose database is weeks old and an age
 * limit set on the backend, which the E2E stack does not run, so the report
 * and the scan are stubbed at the network layer. The backend side is covered
 * by the scan-vuln-db-age tier in artifact-keeper-test.
 */

const SCAN_ID = '00000000-0000-4000-8000-0000000005c1';
const DAY = 86_400;

const STALE_REPORT = {
  checked_at: '2026-11-23T12:00:00Z',
  max_age_seconds: 7 * DAY,
  any_stale: true,
  affects_verdicts: false,
  engines: [
    {
      engine: 'trivy',
      scan_types: ['image'],
      version: 'trivy-db-v2',
      published_at: '2026-10-24T12:00:00Z',
      age_seconds: 30 * DAY,
      next_update: '2026-10-25T12:00:00Z',
      offline: true,
      source: 'adapter',
      state: 'stale',
    },
    {
      engine: 'grype',
      scan_types: ['grype'],
      version: 'grype-db-v6.0.2',
      published_at: '2026-11-23T04:10:00Z',
      age_seconds: 8 * 3600,
      next_update: null,
      offline: null,
      source: 'scanner',
      state: 'ok',
    },
  ],
};

const SCAN = {
  id: SCAN_ID,
  artifact_id: '00000000-0000-4000-8000-0000000005a1',
  artifact_name: 'app',
  artifact_version: '1.0',
  repository_id: '00000000-0000-4000-8000-0000000005d1',
  scan_type: 'image',
  status: 'completed',
  findings_count: 0,
  critical_count: 0,
  high_count: 0,
  medium_count: 0,
  low_count: 0,
  info_count: 0,
  is_reused: false,
  started_at: '2026-11-23T11:59:00Z',
  completed_at: '2026-11-23T12:00:00Z',
  created_at: '2026-11-23T11:59:00Z',
  vuln_db_version: 'trivy-db-v2',
  vuln_db_published_at: '2026-10-24T12:00:00Z',
};

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function stubReport(page: Page, body: unknown, status = 200) {
  await page.route('**/api/v1/admin/security/vuln-db', (route) => json(route, body, status));
}

test.describe('Vulnerability database age', () => {
  test('the dashboard warns about a stale database and lists each engine', async ({ page }) => {
    await stubReport(page, STALE_REPORT);
    await page.goto('/security');

    const banner = page.getByTestId('vuln-db-stale-banner');
    await expect(banner).toBeVisible({ timeout: 10000 });
    await expect(banner).toContainText('Trivy (built 30 days ago) is older than the 7-day limit');
    await expect(banner).not.toContainText('Grype');

    await expect(page.getByTestId('vuln-db-row-trivy')).toContainText('Stale');
    await expect(page.getByTestId('vuln-db-row-trivy')).toContainText('offline');
    await expect(page.getByTestId('vuln-db-row-grype')).toContainText('Current');
    await expect(page.getByTestId('vuln-db-limit')).toHaveText('Limit: 7 days');
    await expect(page.getByTestId('vuln-db-import-hint')).toContainText('PUT /api/v1/vulndb');
  });

  test('with no limit set the ages show and nothing warns', async ({ page }) => {
    await stubReport(page, {
      ...STALE_REPORT,
      max_age_seconds: null,
      any_stale: false,
      engines: STALE_REPORT.engines.map((e) => ({ ...e, state: 'ok' })),
    });
    await page.goto('/security');

    await expect(page.getByTestId('vuln-db-row-trivy')).toContainText('30 days', { timeout: 10000 });
    await expect(page.getByTestId('vuln-db-limit')).toHaveText('No age limit set');
    await expect(page.getByTestId('vuln-db-stale-banner')).toHaveCount(0);
    await expect(page.getByTestId('vuln-db-row-trivy')).toContainText('No limit');
  });

  test('a server failure says the status could not be loaded', async ({ page }) => {
    await stubReport(page, { code: 'INTERNAL', message: 'boom' }, 500);
    await page.goto('/security');

    await expect(page.getByTestId('vuln-db-error')).toContainText(
      "Couldn't load the vulnerability database status",
      { timeout: 10000 },
    );
    await expect(page.getByTestId('vuln-db-stale-banner')).toHaveCount(0);
  });

  test('a backend without the report shows neither', async ({ page }) => {
    await stubReport(page, { code: 'NOT_FOUND', message: 'not found' }, 404);
    await page.goto('/security');

    await expect(page.getByRole('button', { name: /trigger scan/i })).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('vuln-db-panel')).toHaveCount(0);
    await expect(page.getByTestId('vuln-db-stale-banner')).toHaveCount(0);
  });

  test('a scan run on a database past the limit says so', async ({ page }) => {
    await stubReport(page, STALE_REPORT);
    await page.route(`**/api/v1/security/scans/${SCAN_ID}/findings**`, (route) =>
      json(route, { items: [], total: 0 }),
    );
    await page.route(`**/api/v1/security/scans/${SCAN_ID}`, (route) => json(route, SCAN));
    await page.goto(`/security/scans/${SCAN_ID}`);

    await expect(page.getByTestId('scan-vuln-db')).toContainText('trivy-db-v2', { timeout: 10000 });
    await expect(page.getByTestId('scan-vuln-db')).toContainText('30 days before the scan');
    await expect(page.getByTestId('scan-vuln-db-stale')).toContainText(
      'built 30 days before this scan, past the current 7-day limit',
    );
  });
});
