import { test, expect } from './labeler.mjs';

test('check.html passes the full in-browser print harness', async ({ page }) => {
  test.setTimeout(135_000);
  const response = await page.goto('check.html');
  test.skip(!!process.env.PLAYWRIGHT_BASE_URL && response.status() === 404,
    'The site-only Pages artifact excludes the local print harness.');
  expect(response.ok()).toBe(true);
  await expect(page).toHaveTitle(/^(PASS|FAIL)$/, { timeout: 120_000 });
  const report = await page.locator('#out').innerText();
  expect(await page.title(), report).toBe('PASS');
  expect(report).toMatch(/^ALL PASSED\n/);
  expect(report).not.toMatch(/^FAIL/m);
  for (const check of [
    'cw: printed label matches', 'ccw: printed label matches', 'warns about rows padded',
    'warns about text too big', 'warns about text across the fold', 'a dropped row packet',
    'D11 classic protocol', 'choosing the cable label mirrors', 'samples fit their boxes',
  ]) expect(report).toContain('PASS  ' + check);
});
