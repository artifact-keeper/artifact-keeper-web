import { test, expect, type Page } from '@playwright/test';

test.describe('Replication Page', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/replication');
  });

  test('page loads with Replication heading', async ({ page }) => {
    await expect(page.getByRole('heading', { name: 'Replication' })).toBeVisible({ timeout: 10000 });
  });

  test('stats cards are visible', async ({ page }) => {
    const totalPeers = page.getByText(/total peers/i);
    const online = page.getByText(/online/i);
    const syncing = page.getByText(/syncing/i);
    const cacheUsage = page.getByText(/cache usage/i);

    await expect(totalPeers.first()).toBeVisible({ timeout: 10000 });
    await expect(online.first()).toBeVisible({ timeout: 10000 });
    await expect(syncing.first()).toBeVisible({ timeout: 10000 });
    await expect(cacheUsage.first()).toBeVisible({ timeout: 10000 });
  });

  test('page content shows peer info or empty state', async ({ page }) => {
    // Wait for page to fully load (auth may take a moment)
    await expect(page.getByRole('heading', { name: 'Replication' })).toBeVisible({ timeout: 15000 });

    // The page should show peer data, tabs, or an empty state
    const peerCards = page.locator('[data-slot="card"]').filter({ hasText: /.+/ });
    const emptyState = page.getByText(/no peers/i).or(page.getByText(/no replication/i)).or(page.getByText(/empty/i));
    const tabs = page.locator('[role="tablist"]');

    const hasPeers = await peerCards.first().isVisible({ timeout: 5000 }).catch(() => false);
    const hasEmpty = await emptyState.first().isVisible({ timeout: 3000 }).catch(() => false);
    const hasTabs = await tabs.first().isVisible({ timeout: 3000 }).catch(() => false);

    expect(hasPeers || hasEmpty || hasTabs).toBeTruthy();
  });

  test('Subscriptions tab loads and shows peer selector', async ({ page }) => {
    const subscriptionsTab = page.locator('[role="tablist"]').getByRole('tab', { name: /subscriptions/i });
    await expect(subscriptionsTab).toBeVisible({ timeout: 10000 });
    await subscriptionsTab.click();
    await page.waitForTimeout(1000);

    // Look for peer selector (combobox, select, or button acting as selector)
    const peerSelector = page.getByRole('combobox').or(
      page.locator('select, button').filter({ hasText: /peer|select peer|node/i })
    );
    const emptyState = page.getByText(/no peers/i).or(page.getByText(/no subscriptions/i)).or(page.getByText(/select a peer/i));

    const hasSelector = await peerSelector.first().isVisible({ timeout: 5000 }).catch(() => false);
    const hasEmpty = await emptyState.first().isVisible({ timeout: 3000 }).catch(() => false);

    expect(hasSelector || hasEmpty).toBeTruthy();

    // If peer selector exists, check for repository table or save button
    if (hasSelector) {
      const repoTable = page.locator('table').or(page.getByText(/repository/i));
      const saveButton = page.getByRole('button', { name: /save/i });

      const hasTable = await repoTable.first().isVisible({ timeout: 3000 }).catch(() => false);
      const hasSave = await saveButton.isVisible({ timeout: 3000 }).catch(() => false);

      // At least the structure should be present
      expect(hasTable || hasSave).toBeTruthy();
    }
  });

  test('Topology tab loads and shows connections', async ({ page }) => {
    const topologyTab = page.locator('[role="tablist"]').getByRole('tab', { name: /topology/i });
    await expect(topologyTab).toBeVisible({ timeout: 10000 });
    await topologyTab.click();
    await page.waitForTimeout(1000);

    // Look for peer selector or connections table
    const peerSelector = page.getByRole('combobox').or(
      page.locator('select, button').filter({ hasText: /peer|select peer|node/i })
    );
    const connectionsTable = page.locator('table');
    const emptyState = page.getByText(/no peers/i).or(page.getByText(/no connections/i)).or(page.getByText(/no topology/i));

    const hasSelector = await peerSelector.first().isVisible({ timeout: 5000 }).catch(() => false);
    const hasTable = await connectionsTable.first().isVisible({ timeout: 3000 }).catch(() => false);
    const hasEmpty = await emptyState.first().isVisible({ timeout: 3000 }).catch(() => false);

    expect(hasSelector || hasTable || hasEmpty).toBeTruthy();

    // If table exists, check for expected columns
    if (hasTable) {
      const targetPeer = page.getByText(/target peer/i);
      const status = page.getByText(/status/i);
      const latency = page.getByText(/latency/i);
      const bandwidth = page.getByText(/bandwidth/i);

      const hasTargetPeer = await targetPeer.first().isVisible({ timeout: 3000 }).catch(() => false);
      const hasStatus = await status.first().isVisible({ timeout: 3000 }).catch(() => false);
      const hasLatency = await latency.first().isVisible({ timeout: 3000 }).catch(() => false);
      const hasBandwidth = await bandwidth.first().isVisible({ timeout: 3000 }).catch(() => false);

      // At least some columns should be present
      expect(hasTargetPeer || hasStatus || hasLatency || hasBandwidth).toBeTruthy();
    }
  });

  test('page remains stable after interaction', async ({ page }) => {
    // Verify the page is interactive - click on a tab and verify heading persists
    const tabList = page.locator('[role="tablist"]');
    const tabs = tabList.getByRole('tab');
    const tabCount = await tabs.count();
    if (tabCount > 1) {
      await tabs.nth(1).click();
      await page.waitForTimeout(500);
      await tabs.nth(0).click();
    }
    await expect(page.getByRole('heading', { name: 'Replication' })).toBeVisible({ timeout: 10000 });
  });

  test('no console errors on page load', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        errors.push(msg.text());
      }
    });

    await page.goto('/replication');
    await page.waitForTimeout(3000);

    const criticalErrors = errors.filter(
      (e) => !e.includes('favicon') && !e.includes('net::') && !e.includes('Failed to load resource')
    );
    expect(criticalErrors).toEqual([]);
  });
});

/**
 * Peer failure signals (web #1289, backend artifact-keeper#6565). The E2E stack
 * has no failing peer, so the peer list is stubbed at the network layer.
 */
const PEER = {
  endpoint_url: 'https://peer.example.com',
  status: 'online',
  region: null,
  cache_size_bytes: 0,
  cache_used_bytes: 0,
  cache_usage_percent: 0,
  is_local: false,
  last_heartbeat_at: null,
  last_sync_at: null,
  created_at: '2026-01-01T00:00:00Z',
};

async function stubPeers(page: Page, items: object[]) {
  await page.route(/\/api\/v1\/peers(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items, total: items.length }),
    }),
  );
}

test.describe('Replication peer failure signals', () => {
  test('a failing peer in backoff is marked and a healthy one is not', async ({ page }) => {
    await stubPeers(page, [
      {
        ...PEER,
        id: '00000000-0000-4000-8000-000000001289',
        name: 'peer-failing',
        consecutive_failures: 3,
        backoff_until: new Date(Date.now() + 3_600_000).toISOString(),
        transfer_failures_total: 12,
      },
      {
        ...PEER,
        id: '00000000-0000-4000-8000-000000001290',
        name: 'peer-healthy',
        consecutive_failures: 0,
        backoff_until: null,
        transfer_failures_total: 0,
      },
    ]);
    await page.goto('/replication');

    const failing = page.getByTestId('peer-card-00000000-0000-4000-8000-000000001289');
    await expect(failing.getByTestId('peer-failures')).toHaveText('3 failures in a row', { timeout: 10000 });
    await expect(failing.getByTestId('peer-backoff')).toContainText('Backing off until');
    await expect(failing.getByTestId('peer-transfer-failures')).toContainText('12');

    const healthy = page.getByTestId('peer-card-00000000-0000-4000-8000-000000001290');
    await expect(healthy.getByTestId('peer-transfer-failures')).toContainText('0');
    await expect(healthy.getByTestId('peer-failures')).toHaveCount(0);
    await expect(healthy.getByTestId('peer-backoff')).toHaveCount(0);
  });

  test('a backend without the fields shows the cards as before', async ({ page }) => {
    await stubPeers(page, [
      { ...PEER, id: '00000000-0000-4000-8000-000000001291', name: 'peer-old' },
    ]);
    await page.goto('/replication');

    const card = page.getByTestId('peer-card-00000000-0000-4000-8000-000000001291');
    await expect(card.getByText('Heartbeat')).toBeVisible({ timeout: 10000 });
    await expect(card.getByTestId('peer-failures')).toHaveCount(0);
    await expect(card.getByTestId('peer-backoff')).toHaveCount(0);
    await expect(card.getByTestId('peer-transfer-failures')).toHaveCount(0);
  });
});
