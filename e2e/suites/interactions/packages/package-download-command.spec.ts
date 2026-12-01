import { test, expect } from '@playwright/test';

const pkg = {
  id: '00000000-0000-4000-8000-000000001263',
  repository_key: 'my-generic',
  name: 'my-dataset',
  version: '2026-08-28',
  format: 'generic',
  size_bytes: 100,
  download_count: 0,
  created_at: '2026-08-28T00:00:00Z',
  updated_at: '2026-08-28T00:00:00Z',
};

test.beforeEach(async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.route('**/api/v1/repositories/my-generic', (route) =>
    route.fulfill({ json: { id: 'repo-1', key: pkg.repository_key, name: 'My Generic', format: 'generic', repo_type: 'local', storage_backend: 'filesystem' } }),
  );
  await page.route('**/api/v1/packages?*', (route) =>
    route.fulfill({ json: { items: [pkg], pagination: { page: 1, per_page: 20, total: 1, total_pages: 1 } } }),
  );
  await page.route(`**/api/v1/packages/${pkg.id}*`, (route) =>
    route.fulfill({ json: pkg }),
  );
  await page.route(`**/api/v1/packages/${pkg.id}/versions`, (route) =>
    route.fulfill({ json: {
      versions: [pkg.version, '2026-08-01'].map((version) => ({
        version, size_bytes: 100, download_count: 0,
        created_at: `${version}T00:00:00Z`, checksum_sha256: 'a'.repeat(64),
      })),
    } }),
  );
  await page.route('**/api/v1/repositories/my-generic/artifacts?*', (route) =>
    route.fulfill({ json: {
      items: [
        { ...pkg, path: 'my-dataset/2026-08-28/data.tar.gz', checksum_sha256: 'a'.repeat(64), content_type: 'application/gzip' },
        { ...pkg, path: 'my-dataset/2026-08-28/nested/data.tar.gz', checksum_sha256: 'b'.repeat(64), content_type: 'application/gzip' },
        { ...pkg, version: '2026-08-01', path: 'my-dataset/2026-08-01/old.tar.gz', checksum_sha256: 'c'.repeat(64), content_type: 'application/gzip' },
      ],
      pagination: { page: 1, per_page: 100, total: 3, total_pages: 1 },
    } }),
  );

});

for (const view of ['repository', 'standalone']) {
  test(`Generic ${view} overview and version rows copy the actual files`, async ({ page }) => {
    if (view === 'repository') {
      await page.goto('/repositories/my-generic?tab=packages');
      await page.getByText(pkg.name, { exact: true }).filter({ visible: true }).first().click();
    } else {
      await page.goto(`/packages/${pkg.id}`);
    }

    const snippet = page.locator('pre').first();
    await expect(snippet).toContainText('ak artifact pull');
    await expect(snippet).toContainText('curl -fLO');
    await expect(snippet).toContainText(' || curl -fLO');
    await expect(snippet).not.toContainText('--no-clobber');
    await expect(snippet).toContainText('/my-dataset/2026-08-28/nested/data.tar.gz');
    await expect(snippet).not.toContainText('old.tar.gz');
    const command = await snippet.textContent();
    expect(command!.indexOf('ak artifact pull')).toBeLessThan(command!.indexOf('curl -fLO'));
    await page.setViewportSize({ width: 320, height: 900 });
    expect(await snippet.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    const snippetBounds = await snippet.boundingBox();
    const copyBounds = await page.getByRole('button', { name: 'Copy install command' }).first().boundingBox();
    expect(snippetBounds).not.toBeNull();
    expect(copyBounds).not.toBeNull();
    expect(copyBounds!.x).toBeGreaterThanOrEqual(snippetBounds!.x + snippetBounds!.width);
    await page.getByRole('button', { name: 'Copy install command' }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(command);

    await page.getByRole('tab', { name: /Versions/ }).click();
    const oldVersion = page.getByRole('row').filter({ has: page.getByText('2026-08-01', { exact: true }) });
    await oldVersion.getByRole('button', { name: 'Copy install command' }).click();
    const oldCommand = await page.evaluate(() => navigator.clipboard.readText());
    expect(oldCommand).toContain('/my-dataset/2026-08-01/old.tar.gz');
    expect(oldCommand).not.toContain('/2026-08-28/');
  });
}
