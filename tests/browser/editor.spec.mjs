import { test, expect, chooseStarter, connectVirtual, printVirtual, expectPrint, downloadPrint, resetCalibration } from './labeler.mjs';

for (const [width, height, model] of [[390, 844, 'D101'], [1440, 1050, 'D11 / D110']]) {
  test(`Pantry jar prints new text beside its title and undo restores the original on ${model}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await chooseStarter(page, 'Pantry jar');
    if (model === 'D11 / D110') {
      await page.getByText('Troubleshooting', { exact: true }).click();
      await page.locator('#model').selectOption('96');
    } else await resetCalibration(page);
    await connectVirtual(page, model);
    const original = await page.evaluate(() => Array.from(bits));
    await page.locator('#addText').click();
    await expect(page.locator('#prop-text')).toHaveValue('Text');
    await printVirtual(page);
    await expectPrint(page);
    const printed = await page.evaluate(() => Array.from(lastResult.dots));
    expect(printed.length).toBe(original.length);
    expect(original.every((v, i) => !v || printed[i])).toBe(true);
    const added = printed.flatMap((v, i) => v && !original[i] ? [i % 320] : []);
    const title = original.slice(0, 64 * 320).flatMap((v, i) => v ? [i % 320] : []);
    expect(added.length).toBeGreaterThan(0);
    expect(Math.max(...added) < Math.min(...title) || Math.min(...added) > Math.max(...title)).toBe(true);
    await page.keyboard.press('Escape');
    await page.locator('#undoText').click();
    await expect(page.locator('#addText')).toBeFocused();
    expect(await page.evaluate(() => Array.from(bits))).toEqual(original);
  });
}

test('full label allows cancellation, deliberate layering and keyboard undo', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('./');
  await page.locator('#clearBtn').click();
  await page.locator('#addText').click();
  await page.locator('[data-toggle=invert]').click();
  await page.locator('#fillBtn').click();
  const original = await page.evaluate(() => snapshot('Full'));
  const add = page.locator('#addText');
  await add.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'No clear space for text' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Delete');
  await page.keyboard.press('Escape');
  await expect(add).toBeFocused();
  expect(await page.evaluate(() => snapshot('Full'))).toEqual(original);
  await add.click();
  await dialog.getByRole('button', { name: 'Add on top' }).click();
  await expect(page.locator('#propertiesTitle')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('#prop-text')).toBeFocused();
  await page.keyboard.press('Control+z');
  expect(await page.evaluate(() => S.elements.length)).toBe(2);
  await page.locator('#propertiesTitle').focus();
  await page.keyboard.press('Control+z');
  expect(await page.evaluate(() => snapshot('Full'))).toEqual(original);
});

test('edit, autosave, reload, restore a named template and remove it', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'Clear all' }).click();
  await page.getByRole('button', { name: '+ Text', exact: true }).click();
  await page.locator('#props textarea').fill('TEST LABEL');
  await page.getByRole('button', { name: 'Duplicate' }).click();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#props [data-k=y]')).toHaveValue('16');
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
  await expect(page.locator('#printBtn')).toBeDisabled();
  await page.getByRole('button', { name: 'Clear all' }).click();
  await page.getByRole('button', { name: '+ QR code' }).click();
  await page.locator('#props textarea').fill('TEST');
  await page.locator('#props [data-k=ecc]').selectOption('H');
  await page.getByRole('button', { name: 'Print Preview' }).click();
  await expectPrint(page);
  const png = await downloadPrint(page);
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([320, 96]);
  await expect(page.locator('#status')).toHaveText('Not connected');
  await expect(page.locator('#printBtn')).toBeDisabled();
});

test.describe('with a simulated Bluetooth chooser', () => {
  test.use({ mockChooser: true });

  test('Troubleshooting switches between a paired printer and the simulator by keyboard', async ({ page }) => {
    await page.goto('./');
    await page.evaluate(async () => {
      const { virtualDevice } = await import('./virtual-printer.js');
      navigator.bluetooth.requestDevice = async () => virtualDevice('Test device');
    });
    const connect = page.locator('header #connectBtn'), status = page.locator('#status');
    const summary = page.getByText('Troubleshooting', { exact: true });
    const virtual = page.locator('#virtualBtn'), banner = page.locator('#simBar');
    await expect(virtual).toBeHidden();
    await connect.click();
    await expect(status).toHaveText('Connected');
    await expect(page.locator('#printerDetails')).toContainText('Unknown model');
    await summary.press('Enter');
    await page.keyboard.press('Tab');
    await expect(virtual).toBeFocused();
    await page.keyboard.press('Space');
    await expect(status).toHaveText('Connected: Virtual D101');
    await expect(connect).toHaveText('Connect printer');
    await expect(virtual).toHaveText('Disconnect virtual');
    await summary.press('Space');
    await expect(virtual).toBeHidden();
    await expect(banner).toContainText('nothing is printed on paper');
    await expect(banner).toBeVisible();
    await expect(page.locator('#printBtn')).toHaveText('Print (virtual)');
    await connect.click();
    await expect(status).toHaveText('Connected');
    await expect(banner).toBeHidden();
    await expect(virtual).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#printBtn')).toHaveText('Print');
    await connect.click();
    await expect(status).toHaveText('Disconnected');
    await expect(page.locator('#printBtn')).toBeDisabled();
    await expect(page.locator('#previewBtn')).toBeEnabled();
  });

  test('only an explicit connection enables Print, while Print Preview works offline', async ({ page }) => {
    await page.goto('./');
    const print = page.getByRole('button', { name: 'Print', exact: true });
    const preview = page.getByRole('button', { name: 'Print Preview', exact: true });
    await expect(print).toBeDisabled();
    await preview.focus();
    await page.keyboard.press('Tab');
    await expect(page.locator('footer a')).toBeFocused();
    await print.dispatchEvent('click');
    await page.evaluate(() => send(false));
    await preview.press('Enter');
    await expectPrint(page);
    await page.keyboard.press('Escape');
    await expect(preview).toBeFocused();
    await expect(print).toBeDisabled();
    expect(await page.evaluate(() => navigator.bluetooth.requests)).toBe(0);

    await connectVirtual(page);
    await expect(page.locator('#printBtn')).toBeEnabled();
    await page.getByText('Troubleshooting', { exact: true }).click();
    await page.locator('#virtualBtn').click();
    await expect(print).toBeDisabled();
    await page.locator('#connectBtn').click();
    await expect(page.locator('#status')).toHaveText('Not connected');
    await expect(print).toBeDisabled();
    await expect(preview).toBeEnabled();
    expect(await page.evaluate(() => navigator.bluetooth.requests)).toBe(1);
  });
});
