import { test, expect, chooseStarter, connectVirtual, printVirtual, expectPrint, downloadPrint, resetCalibration } from './labeler.mjs';

// The download is the virtual printer's packet raster without preview decorations.
// Decode in Chromium so the tests need neither app globals nor a PNG dependency.
async function printedRows(page, width, height) {
  const cols = Math.ceil(height / 8) * 8;
  await expect(page.locator('#jobInfo')).toContainText(width + ' × ' + cols + ' dots');
  const png = await downloadPrint(page);
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([width, height]);
  return page.evaluate(async bytes => {
    const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const { width, height } = image;
    const ctx = new OffscreenCanvas(width, height).getContext('2d');
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    return Array.from({ length: height }, (_, y) => {
      let row = '';
      for (let x = 0; x < width; x++) row += pixels[(y * width + x) * 4] < 128 ? '1' : '0';
      return row;
    });
  }, new Uint8Array(png));
}

function ink(rows, x, y, width, height) {
  return rows.slice(y, y + height).reduce((sum, row) =>
    sum + row.slice(x, x + width).replaceAll('0', '').length, 0);
}

test('Appliance info prints two columns, a solid divider and all four detail lines', async ({ page }) => {
  await chooseStarter(page, 'Appliance info');
  await resetCalibration(page);
  await expect(page.locator('#labelPreset')).toHaveValue('192:12x40');
  await connectVirtual(page);
  await printVirtual(page);
  await expectPrint(page);
  const rows = await printedRows(page, 320, 96);

  // Brand and model above the lower field on the left, four separate lines on the right.
  expect(ink(rows, 13, 10, 89, 40), 'brand').toBeGreaterThan(0);
  expect(ink(rows, 103, 12, 103, 38), 'model').toBeGreaterThan(0);
  expect(ink(rows, 13, 50, 191, 36), 'lower field').toBeGreaterThan(0);
  for (let i = 0; i < 4; i++) {
    expect(ink(rows, 212, 18 + i * 15, 100, 15), 'detail line ' + (i + 1)).toBeGreaterThan(0);
  }
  expect(ink(rows, 207, 13, 2, 70), 'continuous divider').toBe(140);
  expect(ink(rows, 206, 0, 4, 96), 'clear margins around the divider').toBe(140);
  // Leave the eight-dot margin, three-dot optional border and one clear dot.
  expect(ink(rows, 0, 0, 320, 96)).toBe(ink(rows, 12, 12, 296, 72));
});

test('Name + phone prints two lines in three copies on the D101', async ({ page }) => {
  await chooseStarter(page, 'Name + phone');
  await resetCalibration(page);
  await expect(page.locator('#border')).not.toBeChecked();
  await connectVirtual(page);
  await page.locator('#copies').fill('3');
  await page.locator('#density').selectOption('3');
  await printVirtual(page);
  await expectPrint(page, 3);
  await expect(page.locator('#jobInfo')).toContainText('D101 · v2 protocol · darkness 3');
  const rows = await printedRows(page, 320, 96);
  expect(ink(rows, 4, 6, 312, 50), 'upper line').toBeGreaterThan(0);
  expect(ink(rows, 4, 56, 312, 32), 'lower line').toBeGreaterThan(0);
  // Measure the printed capitals, not the text boxes. System sans falls back to other fonts off macOS.
  const top = rows.findIndex(row => row.includes('1'));
  const bottom = rows.length - 1 - rows.findLastIndex(row => row.includes('1'));
  expect(Math.abs(top - bottom), 'vertical ink margins').toBeLessThanOrEqual(process.platform === 'darwin' ? 1 : 3);
});

test('D11 / D110 selects the classic protocol and prints two copies', async ({ page }) => {
  await chooseStarter(page, 'Name + phone');
  await page.getByText('Troubleshooting', { exact: true }).click();
  await page.locator('#model').selectOption('96');
  await connectVirtual(page, 'D11 / D110');
  await page.locator('#copies').fill('2');
  await printVirtual(page);
  await expectPrint(page, 2);
  await expect(page.locator('#jobInfo')).toContainText('D11 / D110 · v1 protocol');
  await printedRows(page, 320, 96);
});

for (const orientation of ['cw', 'ccw']) {
  test('Big & bold prints a three-dot rounded border inside a blank margin, ' + orientation, async ({ page }) => {
    await chooseStarter(page, 'Big & bold');
    await page.getByText('Troubleshooting', { exact: true }).click();
    if (orientation === 'ccw') await page.locator('#model').selectOption('96');
    else await resetCalibration(page);
    await page.locator('#orient').selectOption(orientation);
    await connectVirtual(page, orientation === 'cw' ? 'D101' : 'D11 / D110');
    await printVirtual(page);
    await expectPrint(page);
    const rows = await printedRows(page, 240, 96);
    expect(ink(rows, 0, 0, 240, 96)).toBe(ink(rows, 8, 8, 224, 80));
    for (const y of [8, 87]) {
      expect(rows[y].slice(8, 232)).toMatch(/^0{5}1+0{5}$/);
    }
    expect(rows[48].slice(0, 13)).toBe('0000000011100');
    expect(rows[48].slice(-13)).toBe('0011100000000');
    expect(ink(rows, 13, 13, 214, 70)).toBeGreaterThan(0);
  });

  test('Cable flag preview mirrors the packet image, ' + orientation, async ({ page }) => {
    await chooseStarter(page, 'Cable flag');
    await expect(page.getByLabel('Same on both faces')).toBeChecked();
    await page.getByText('Troubleshooting', { exact: true }).click();
    await page.locator('#orient').selectOption(orientation);
    await page.getByRole('button', { name: 'Print Preview' }).click();
    await expectPrint(page);
    const rows = await printedRows(page, 592, 100);
    expect(ink(rows, 0, 0, 296, 100)).toBeGreaterThan(0);
    expect(rows.every(row => row.slice(0, 296) === row.slice(296))).toBe(true);
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.locator('#status')).toHaveText('Not connected');
    await expect(page.locator('#simBar')).toBeHidden();
  });
}
