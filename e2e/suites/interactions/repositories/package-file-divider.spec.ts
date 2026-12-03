import { expect, test } from '@playwright/test';

/**
 * #1268: react-resizable-panels v4 reads bare numeric sizes as pixels, so the
 * file tree was capped at 50px. Dragging the divider must move it both ways.
 */
test.describe('Package Files divider (#1268)', () => {
  test('the package Files divider can widen and narrow the file tree', async ({ page }) => {
    const repo = { key: 'preview-local', name: 'Preview', format: 'generic', repo_type: 'local', is_public: true };
    const pkg = {
      id: 'preview-package', name: 'example', repository_key: repo.key, format: repo.format,
      version: '1', created_at: '2026-01-01', updated_at: '2026-01-01',
    };
    const file = { id: 'file', name: 'sample.bin', path: `${repo.key}/example/sample.bin`, type: 'file', has_children: false };
    const pagination = { page: 1, per_page: 20, total: 1, total_pages: 1 };
    await page.route('**/api/v1/repositories?*', r => r.fulfill({ json: { items: [repo], pagination } }));
    await page.route(`**/api/v1/repositories/${repo.key}`, r => r.fulfill({ json: repo }));
    await page.route('**/api/v1/packages?*', r => r.fulfill({ json: { items: [pkg], pagination } }));
    await page.route(`**/api/v1/packages/${pkg.id}?*`, r => r.fulfill({ json: pkg }));
    await page.route(`**/api/v1/packages/${pkg.id}/versions`, r => r.fulfill({ json: { versions: [] } }));
    await page.route('**/api/v1/tree?*', r => r.fulfill({ json: { nodes: [file] } }));
    await page.route('**/api/v1/tree/content?*', r => r.fulfill({ contentType: 'application/octet-stream', body: Buffer.alloc(8) }));

    await page.goto(`/repositories?selected=${repo.key}&tab=packages`);
    await page.getByRole('button', { name: pkg.name, exact: true }).click();
    await page.getByRole('tab', { name: 'Files', exact: true }).click();
    await page.getByRole('button', { name: file.name }).click();

    const divider = page.getByRole('tabpanel', { name: 'Files', exact: true }).getByRole('separator');
    await divider.scrollIntoViewIfNeeded();
    const box = (await divider.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 60, y, { steps: 5 });
    await expect.poll(() => divider.evaluate(el => el.getBoundingClientRect().x)).toBeGreaterThan(box.x + 45);
    await page.mouse.move(x - 60, y, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => divider.evaluate(el => el.getBoundingClientRect().x)).toBeLessThan(box.x - 45);
  });
});
