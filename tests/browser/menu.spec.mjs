import { test, expect, connectVirtual } from './labeler.mjs';

test('Menu supports keyboard navigation without editing the selected element', async ({ page }) => {
  await page.goto('./');
  await page.click('#clearBtn');
  await page.click('#addText');
  const design = () => page.evaluate(() => snapshot('draft'));
  const before = await design();
  const toggle = page.getByRole('button', { name: 'Menu', exact: true });
  const menu = page.locator('#appMenu');
  await toggle.press('Enter');
  for (const name of ['Import Settings', 'Export Settings', 'Help']) {
    await page.keyboard.press('Tab');
    await expect(menu.getByRole(name === 'Help' ? 'link' : 'button', { name, exact: true })).toBeFocused();
  }
  for (const key of ['ArrowLeft', 'Delete', 'Control+z', 'Escape']) await page.keyboard.press(key);
  await expect(menu).toBeHidden();
  await expect(toggle).toBeFocused();
  expect(await design()).toEqual(before);
  await toggle.press('Space');
  const popup = page.waitForEvent('popup');
  await menu.getByRole('link', { name: 'Help' }).click();
  const help = await popup;
  await expect(help).toHaveURL(/\/help\.html$/);
  await expect(help.getByText('Export Settings', { exact: true })).toBeVisible();
  expect(await help.evaluate(() => window.opener)).toBeNull();
  await help.close();
  await expect(menu).toBeHidden();
  await expect(toggle).toBeFocused();
});

test.describe('compact header', () => {
  test.use({ hasTouch: true });
  for (const [width, height] of [[320, 568], [390, 844], [568, 320], [768, 1024], [1280, 800]]) {
    test(`touch menu and connection status at ${width} × ${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto('./');
      const header = page.locator('header'), menu = page.locator('#appMenu');
      const toggle = page.locator('#menuToggle');
      const narrow = width <= 620;
      expect((await header.boundingBox()).height).toBe(narrow ? 49 : 51);
      await toggle.tap();
      await expect(menu).toBeInViewport({ ratio: 1 });
      await expect(menu.getByRole('link', { name: 'GitHub' })).toBeVisible({ visible: narrow });
      await expect(header.locator('.gh')).toBeVisible({ visible: !narrow });
      for (const action of await header.locator('button:visible, a:visible').all()) {
        const box = await action.boundingBox();
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(40);
      }
      await header.locator('h1').tap();
      await expect(menu).toBeHidden();
      await connectVirtual(page);
      await expect(page.locator('#status')).toBeInViewport({ ratio: 1 });
      await expect(toggle).toBeInViewport({ ratio: 1 });
      expect(await header.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    });
  }
});

test('file errors are visible on a phone and dismiss back to Menu', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('./');
  const toggle = page.locator('#menuToggle');
  await toggle.click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import Settings' }).click();
  await (await chooser).setFiles({ name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{') });
  await expect(page.locator('#appMenu')).toBeHidden();
  await expect(page.locator('#templateStatus')).toHaveClass('warn');
  await expect(page.locator('#templateStatus')).toBeInViewport({ ratio: 1 });
  await expect(toggle).toBeFocused();
  await page.getByRole('button', { name: 'Dismiss file message' }).click();
  await expect(page.locator('#templateStatus')).toBeHidden();
  await expect(toggle).toBeFocused();
});
