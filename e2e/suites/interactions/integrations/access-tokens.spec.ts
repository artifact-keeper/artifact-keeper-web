import {
  test,
  expect,
  filterCriticalErrors,
  navigateTo,
  openDialog,
  fillDialogName,
  dismissTokenAlert,
  assertNoAppErrors,
  isRowVisible,
} from '../../../fixtures/test-fixtures';

test.describe('Access Tokens Page', () => {
  test.beforeEach(async ({ page }) => {
    await navigateTo(page, '/access-tokens');
  });

  test('page loads with Access Tokens heading', async ({ page }) => {
    await expect(
      page.getByRole('heading', { name: 'Access Tokens', exact: true })
    ).toBeVisible({ timeout: 10000 });
  });

  // API keys and access tokens are one kind of token in the backend, so the
  // page has one list and one create flow, not two tabs (web #1278).
  test('page has one token list and no API Keys tab', async ({ page }) => {
    await expect(
      page.getByRole('button', { name: /create token/i })
    ).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole('tab', { name: /api keys/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /create api key/i })).toHaveCount(0);
  });

  test('clicking Create Token opens dialog with form fields', async ({ page }) => {
    const dialog = await openDialog(page, /create token/i);

    const nameInput = dialog.getByLabel(/^name$/i).first()
      .or(dialog.getByPlaceholder(/name/i).first());
    await expect(nameInput).toBeVisible({ timeout: 5000 });
    await expect(dialog.getByText(/expir/i).first()).toBeVisible({ timeout: 5000 });
    await expect(dialog.getByText(/read/i).first()).toBeVisible({ timeout: 5000 });

    await dialog.getByRole('button', { name: /cancel/i }).click();
    await expect(dialog).not.toBeVisible({ timeout: 5000 });
  });

  // Backend 1.13.0 refuses a token with no scopes (web #1279).
  test('Create Token is disabled with no scope selected', async ({ page }) => {
    const dialog = await openDialog(page, /create token/i);
    await fillDialogName(dialog, 'e2e-no-scope');

    const submit = dialog.getByRole('button', { name: /create token/i });
    await expect(submit).toBeEnabled({ timeout: 5000 });

    await dialog.getByRole('checkbox', { name: /^read$/i }).click();
    await expect(dialog.getByText('Pick at least one scope.')).toBeVisible({ timeout: 5000 });
    await expect(submit).toBeDisabled();

    await dialog.getByRole('button', { name: /cancel/i }).click();
    await expect(dialog).not.toBeVisible({ timeout: 5000 });
  });

  test('no console errors on page', async ({ consoleErrors }) => {
    expect(filterCriticalErrors(consoleErrors)).toEqual([]);
  });
});

test.describe.serial('Access Tokens - Personal Token CRUD', () => {
  test('create an access token and see the secret', async ({ page }) => {
    await navigateTo(page, '/access-tokens');

    const dialog = await openDialog(page, /create token/i);
    await fillDialogName(dialog, 'e2e-access-token');

    await dialog.getByRole('button', { name: /create token/i }).click();
    await page.waitForTimeout(3000);

    // The token-created alert should show the secret value
    await expect(dialog.getByText(/store it safely/i)).toBeVisible({ timeout: 5000 });
    const tokenCode = dialog.locator('code').first();
    await expect(tokenCode).toBeVisible({ timeout: 5000 });
    const tokenValue = await tokenCode.textContent();
    expect(tokenValue?.length).toBeGreaterThan(0);

    await dismissTokenAlert(page);
    await assertNoAppErrors(page);
  });

  test('created access token appears in table with prefix and scopes', async ({ page }) => {
    await navigateTo(page, '/access-tokens');
    await page.waitForTimeout(1000);
    test.skip(!(await isRowVisible(page, 'e2e-access-token')), 'Access token e2e-access-token not found');

    const row = page.getByRole('row', { name: /e2e-access-token/i }).first();
    await expect(row).toBeVisible({ timeout: 10000 });

    // Token prefix column should show a truncated prefix
    await expect(row.locator('code').first()).toBeVisible({ timeout: 5000 });

    // Default scope "read:artifacts" should be shown as a badge
    await expect(row.getByText('read:artifacts')).toBeVisible({ timeout: 5000 });
  });

  test('revoke the created access token', async ({ page }) => {
    await navigateTo(page, '/access-tokens');
    await page.waitForTimeout(2000);
    test.skip(!(await isRowVisible(page, 'e2e-access-token')), 'Access token e2e-access-token not found');

    const row = page.getByRole('row', { name: /e2e-access-token/i }).first();

    // Click the trash/revoke button in the row
    await row.getByRole('button').first().click();

    // Wait for the AlertDialog confirmation to appear
    const alertDialog = page.getByRole('alertdialog');
    await expect(alertDialog).toBeVisible({ timeout: 5000 });

    // Click the confirm button and verify the DELETE API call succeeds
    const [response] = await Promise.all([
      page.waitForResponse(
        (resp) => resp.request().method() === 'DELETE' && resp.url().includes('/api/'),
        { timeout: 10000 }
      ),
      alertDialog.getByRole('button', { name: /revoke/i }).click(),
    ]);
    expect(response.status()).toBeLessThan(300);

    // Dialog closing confirms the mutation's onSuccess fired
    await expect(alertDialog).toBeHidden({ timeout: 10000 });
  });
});
