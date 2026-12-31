import { test, expect, chooseStarter, expectPrint, downloadPrint } from './labeler.mjs';

test('edit, autosave, reload, restore a named template and remove it', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'Clear all' }).click();
  await page.getByRole('button', { name: '+ Text', exact: true }).click();
  await page.locator('#props textarea').fill('TEST LABEL');
  await page.getByRole('button', { name: 'Duplicate' }).click();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#props [data-k=y]')).toHaveValue('9');
  await page.keyboard.press('Delete');
  await page.getByPlaceholder('Name this design').fill('Test template');
  await page.locator('#saveTpl').click();
  const saved = page.locator('#tplList [data-u]').filter({ hasText: 'Test template' });
  await expect(saved).toBeVisible();
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('labeler.current'))?.elements.map(el => el.text)
  )).toEqual(['TEST LABEL']);
  await page.reload();
  const canvas = page.locator('#view');
  await canvas.click();
  await expect(page.locator('#props textarea')).toHaveValue('TEST LABEL');
  await page.getByRole('button', { name: 'Clear all' }).click();
  await saved.locator('.name').click();
  await canvas.click();
  await expect(page.locator('#props textarea')).toHaveValue('TEST LABEL');
  await saved.getByTitle('Delete').click();
  await page.reload();
  await expect(saved).toHaveCount(0);
  await expect(page.locator('#tplList [data-s]').getByText('Appliance info')).toBeVisible();
});

test('saved designs named Warning and Name tag survive independently of the starter list', async ({ page }) => {
  await page.goto('./');
  const names = ['Warning', 'Name tag'];
  for (const name of names) {
    await page.getByRole('button', { name: 'Clear all' }).click();
    await page.getByRole('button', { name: '+ Text', exact: true }).click();
    await page.locator('#props textarea').fill('Saved ' + name);
    await page.locator('#tplName').fill(name);
    await page.locator('#saveTpl').click();
  }
  await page.reload();
  for (const name of names) {
    await page.locator('#tplList [data-s]').getByText('Name + phone', { exact: true }).click();
    await page.locator('#tplList [data-u]').getByText(name, { exact: true }).click();
    await page.locator('#view').click();
    await expect(page.locator('#props textarea')).toHaveValue('Saved ' + name);
  }
});

test('changing to cable stock mirrors the design and toggling preserves both faces', async ({ page }) => {
  await chooseStarter(page, 'Name + phone');
  await page.locator('#labelPreset').selectOption('192:cable-12.5x109');
  const mirror = page.getByLabel('Same on both faces');
  await expect(mirror).toBeChecked();
  const saved = () => page.evaluate(() => {
    const design = JSON.parse(localStorage.getItem('labeler.current'));
    return [design?.len, design?.mirror, design?.elements.length];
  });
  await expect.poll(saved).toEqual([74, true, 2]);
  await mirror.uncheck();
  await expect.poll(saved).toEqual([74, false, 4]);
  await mirror.check();
  await expect.poll(saved).toEqual([74, true, 2]);
});

test('preview an edited QR code without connecting and download its label as PNG', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'Clear all' }).click();
  await page.getByRole('button', { name: '+ QR code' }).click();
  await page.locator('#props textarea').fill('TEST');
  await page.locator('#props [data-k=ecc]').selectOption('H');
  await page.getByRole('button', { name: 'Preview print' }).click();
  await expectPrint(page);
  const png = await downloadPrint(page);
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([320, 96]);
  await expect(page.locator('#status')).toHaveText('Not connected');
});
