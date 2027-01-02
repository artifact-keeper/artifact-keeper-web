import { test, expect, type APIRequestContext } from '@playwright/test';

/**
 * The Download button of a Remote npm repository that scans on proxy (#1330).
 *
 * The generic download route refuses a proxied file of a scan-on-proxy
 * enforced format there with `403 scan_on_proxy_route_required`
 * (artifact-keeper#4442), and a browser navigation cannot show that body, so
 * the button ended as a failed download with no message. It now downloads
 * through the npm route, with a ticket bound to that path.
 *
 * The repository is owned by this test and pulls one small tarball from
 * registry.npmjs.org, so an upstream outage skips rather than fails.
 */
test.describe('Download on a Remote that scans on proxy', () => {
  const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const KEY = `e2e-npm-sop-${RUN}`;
  const PACKAGE = 'is-odd';
  const VERSION = '3.0.1';
  const FILE = `${PACKAGE}-${VERSION}.tgz`;
  const PATH = `${PACKAGE}/-/${FILE}`;

  async function pullThrough(request: APIRequestContext): Promise<boolean> {
    const resp = await request.get(`/npm/${KEY}/${PATH}`);
    return resp.ok();
  }

  test.beforeEach(async ({ request }) => {
    const resp = await request.post('/api/v1/repositories', {
      data: {
        key: KEY,
        name: KEY,
        format: 'npm',
        repo_type: 'remote',
        upstream_url: 'https://registry.npmjs.org',
        is_public: true,
      },
    });
    expect(resp.ok(), `create ${KEY}: ${resp.status()} ${await resp.text()}`).toBeTruthy();
    const sec = await request.put(`/api/v1/repositories/${KEY}/security`, {
      data: { scan_enabled: true, scan_on_proxy: true, proxy_scan_action: 'record_only' },
    });
    expect(sec.ok(), `scan config: ${sec.status()} ${await sec.text()}`).toBeTruthy();
  });

  test.afterEach(async ({ request }) => {
    await request.delete(`/api/v1/repositories/${KEY}`).catch(() => {});
  });

  test('#1330: the Artifacts tab downloads a proxied tarball through the npm route', async ({
    page,
    request,
  }) => {
    test.skip(!(await pullThrough(request)), 'registry.npmjs.org unavailable');
    const generic = await request.get(`/api/v1/repositories/${KEY}/download/${PATH}`);
    test.skip(
      generic.status() !== 403,
      `the generic route served the file (${generic.status()}), this backend does not refuse it`,
    );

    await page.goto(`/repositories/${KEY}?tab=artifacts`);
    const main = page.getByRole('main');
    const button = main.getByRole('button', { name: `Download ${FILE}`, exact: true });
    await expect(button).toBeVisible({ timeout: 15000 });

    const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
    expect(download.suggestedFilename()).toBe(FILE);
    const url = new URL(download.url());
    expect(url.pathname).toBe(`/npm/${KEY}/${PATH}`);
    expect(url.searchParams.get('ticket')).toBeTruthy();
    expect(await download.failure()).toBeNull();
  });
});
