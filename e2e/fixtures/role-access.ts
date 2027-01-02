import { expect, type Page } from '@playwright/test';

/**
 * Pages behind `RequireAdmin`. The admin suite asserts that each one opens and
 * every non-admin suite asserts that each one is refused, so a route that stops
 * being guarded, or stops working, fails one side or the other.
 */
export const ADMIN_ROUTES = [
  '/users',
  '/groups',
  '/settings',
  '/analytics',
  '/monitoring',
  '/backups',
  '/permissions',
] as const;

/**
 * A signed-in non-admin ends up on the 403 page.
 *
 * Assert the URL and the rendered heading, never the text of `body`: Next.js
 * inlines its route data in <script> tags, that data contains the word
 * "forbidden" on every page, and `textContent('body')` includes it. A landing
 * on /login is a failure too: it means the role's session was not valid, so
 * nothing about its permissions was tested.
 */
export async function expectForbidden(page: Page) {
  await expect(page).toHaveURL(/\/error\/403$/);
  await expect(page.getByRole('heading', { name: 'Access Denied' })).toBeVisible();
}

export async function expectAdminRoutesDenied(page: Page) {
  for (const route of ADMIN_ROUTES) {
    await page.goto(route);
    await expectForbidden(page);
  }
}

/**
 * The page itself rendered. `RequireAdmin` renders nothing until the session is
 * known, so wait for the page heading before reading the URL: checked earlier,
 * the URL is still the requested one even when a redirect is about to happen.
 */
export async function expectAdminRoutesOpen(page: Page) {
  for (const route of ADMIN_ROUTES) {
    await page.goto(route);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    expect(new URL(page.url()).pathname).toBe(route);
  }
}
