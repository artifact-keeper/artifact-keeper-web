import { test, expect } from '@playwright/test';

test('local Maven package actions download only the selected file (#1269)', async ({ page }) => {
  const id = '00000000-0000-4000-8000-000000001269';
  const repo = 'example-local';
  const root = 'org/example/widget';
  const version = '2.0-SNAPSHOT';
  const file = 'widget-2.0-20260101.120000-3.jar';
  const created_at = '2026-01-01T00:00:00Z';
  const pkg = {
    id, repository_key: repo, name: 'org.example:widget', version, format: 'maven',
    size_bytes: 4096, download_count: 0, created_at, updated_at: created_at,
  };
  await page.route(`**/api/v1/packages/${id}`, route => route.fulfill({ json: pkg }));
  await page.route(`**/api/v1/packages/${id}/versions`, route => route.fulfill({
    json: { versions: [version, '1.0'].map(v => ({ ...pkg, version: v })) },
  }));
  await page.route(`**/api/v1/repositories/${repo}`, route => route.fulfill({
    json: { key: repo, name: repo, format: 'maven', repo_type: 'local' },
  }));
  await page.route('**/api/v1/tree?**', route => {
    const path = new URL(route.request().url()).searchParams.get('path');
    const folder = path === root;
    const names = folder ? [version] : path === root + '/1.0' ? ['widget-1.0.pom'] : [file, 'widget.pom'];
    return route.fulfill({ json: { nodes: names.map(name => ({
      id: name, name, type: folder ? 'folder' : 'file', has_children: folder,
      path: `${repo}/${path}/${name}`,
    })) } });
  });
  const resource = `/api/v1/repositories/${repo}/download/${root}/${version}/${file}`;
  await page.route('**/api/v1/auth/ticket', route => {
    expect(route.request().postDataJSON().resource_path).toBe(resource);
    return route.fulfill({ json: { ticket: 'test-ticket' } });
  });
  await page.route(`**${resource}?ticket=test-ticket`, route => route.fulfill({
    contentType: 'application/octet-stream', body: 'test content',
  }));

  await page.goto(`/packages/${id}`);
  await page.getByRole('button', { name: `Download files for ${version}` }).first().click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: `Download ${file}` }).click();
  expect((await download).suggestedFilename()).toBe(file);
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: /Versions/ }).click();
  await page.getByRole('button', { name: 'Download files for 1.0' }).click();
  await expect(page.getByRole('button', { name: 'Download widget-1.0.pom' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Files' }).click();
  await page.getByRole('tabpanel').getByRole('button', { name: version }).click();
  await expect(page.getByRole('button', { name: `Copy download URL for ${file}` })).toBeVisible();
});
