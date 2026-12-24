import { expect, test } from '@playwright/test';

test('releases the reviewed digest when a hosted tag moves during confirmation', async ({ page }) => {
  const artifactId = '00000000-0000-4000-8000-000000000936';
  const path = 'v2/team/service/manifests/stable';
  const reviewed = 'ab'.repeat(32);
  const replacement = 'cd'.repeat(32);
  let currentChecksum = reviewed;
  const hold = {
    source: 'hosted', artifact_id: artifactId, path, name: 'team/service', version: 'stable',
    repository_key: 'images', repository_format: 'docker', kind: 'active',
    quarantine_status: 'quarantined', quarantine_until: null, remaining_seconds: null,
    quarantine_reason: 'Awaiting review', created_at: '2026-10-01T00:00:00Z', is_blocked: true,
  };

  // The test controls when the tag moves and uses the backend's moved-tag response.
  await page.route('**/health', route => route.fulfill({ json: { status: 'healthy', version: '1.12.4', checks: {} } }));
  await page.route('**/api/v1/admin/holds/summary', route => route.fulfill({
    json: { age_gate_pending: 0, quarantine_active: 1, quarantine_rejected: 0 },
  }));
  await page.route('**/api/v1/admin/holds/quarantine?*', route => route.fulfill({
    json: { items: [hold], pagination: { total: 1 } },
  }));
  await page.route(`**/api/v1/artifacts/${artifactId}`, route => route.fulfill({
    json: { id: artifactId, path, checksum_sha256: currentChecksum },
  }));
  const endpoint = `**/api/v1/quarantine/${artifactId}/release`;
  await page.route(endpoint, route => route.fulfill({
    json: {
      artifact_id: artifactId, new_status: 'released', message: 'Released reviewed image',
      held_digest: `sha256:${reviewed}`, moved_to_digest: `sha256:${replacement}`,
    },
  }));

  await page.goto('/quarantine');
  await page.getByRole('row', { name: /team\/service/ }).getByRole('button', { name: 'Release team/service@stable in images' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(`sha256:${reviewed}`)).toBeVisible();

  currentChecksum = replacement;
  const posted = page.waitForRequest(endpoint);
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  const request = await posted;
  expect(request.method()).toBe('POST');
  expect(request.postDataJSON()).toEqual({ expected_digest: `sha256:${reviewed}` });
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/the tag now points to/i)).toContainText(`sha256:${replacement}`);
});
