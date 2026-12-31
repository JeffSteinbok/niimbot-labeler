import { readFile } from 'node:fs/promises';
import { test, expect, connectVirtual, printVirtual, expectPrint, downloadPrint } from './labeler.mjs';

test('keyboard offsets persist and disconnected preview matches repeat virtual prints and native PNG', async ({ page }) => {
  await page.goto('./');
  await page.locator('#clearBtn').click();
  await page.locator('[data-add=line]').click();
  await page.getByText('Print Calibration', { exact: true }).click();
  const x = page.getByLabel('Horizontal X (mm)'), y = page.getByLabel('Vertical Y (mm)');
  await x.press('ArrowRight'); // Editing an offset must not nudge the selected element.
  const design = () => page.evaluate(() => [snapshot('saved'), document.querySelector('#view').toDataURL()]);
  const original = await design();
  await x.press('ArrowUp');
  await y.press('ArrowDown');
  await expect(x).toHaveValue('0.125');
  await expect(y).toHaveValue('-0.125');
  expect(await design()).toEqual(original);
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('labeler.current'))?.elements[0]?.type === 'line');
  await page.reload();
  await expect(x).toHaveValue('0.125');
  await expect(y).toHaveValue('-0.125');
  await expect(page.locator('#printBtn')).toBeDisabled();
  await page.locator('#previewBtn').click();
  await expectPrint(page);
  const rows = () => page.evaluate(() => lastResult.job.raster.map(row => [...row]));
  const preview = await rows();
  const png = await downloadPrint(page);
  expect(await page.evaluate(async bytes => {
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const { width, height } = bitmap;
    const ctx = new OffscreenCanvas(width, height).getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    return width === 320 && height === 96 && bits.some(Boolean) && lastResult.dots.every((dot, i) => {
      const source = i % width && i < width * (height - 1) ? bits[i + width - 1] : 0;
      return dot === source && pixels[i * 4] === (dot ? 0 : 255);
    });
  }, new Uint8Array(png))).toBe(true);
  await page.locator('#closePreview').click();
  await connectVirtual(page);
  await printVirtual(page);
  await expectPrint(page);
  expect(await rows()).toEqual(preview);
  expect((await downloadPrint(page)).equals(png)).toBe(true);
});

test('JSON calibration is optional and imports only on explicit consent for the target stock', async ({ page }) => {
  await page.goto('./');
  await page.getByText('Print Calibration', { exact: true }).click();
  await page.fill('#labelLen', '51');
  await page.fill('#offsetX', '-1');
  await page.fill('#offsetY', '0.375');
  const download = page.waitForEvent('download');
  await page.click('#exportTpl');
  const file = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(Object.keys(file).sort()).toEqual(['calibration', 'design', 'format', 'version']);
  expect(file.calibration).toEqual({ xMm: -1, yMm: 0.375 });
  expect(file.design.label).toBeNull();
  expect(file.design).not.toHaveProperty('calibration');
  await page.fill('#offsetX', '1');
  await page.selectOption('#labelPreset', '192:12x40');
  await page.fill('#offsetY', '-0.5');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('labeler.current'))?.label === '12x40');
  const state = () => page.evaluate(() => JSON.stringify([S, uid, localStorage, design.toDataURL(), document.querySelector('#tplName').value]));
  const before = await state();
  const load = data => page.setInputFiles('#templateFile', {
    name: 'example.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)),
  });
  const dialog = page.locator('#importCalibration');
  const apply = dialog.getByRole('checkbox');
  const done = () => expect(page.locator('#importTpl')).toBeEnabled();
  await load({ ...file, calibration: { ...file.calibration, pairing: 'unexpected' } });
  await done();
  await expect(page.locator('#templateStatus')).toHaveClass('warn');
  expect(await state()).toEqual(before);
  for (const cancel of ['button', 'escape']) {
    await load(file);
    await expect(apply).not.toBeChecked();
    await apply.check();
    if (cancel === 'escape') await page.keyboard.press('Escape');
    else await dialog.getByText('Cancel').click();
    await done();
    expect(await state()).toEqual(before);
  }
  for (const consent of [false, true]) {
    await load(file);
    await expect(apply).not.toBeChecked();
    if (consent) await apply.check();
    await dialog.getByRole('button', { name: 'Import design' }).click();
    await done();
    await expect(page.locator('#labelLen')).toHaveValue('51');
    await expect(page.locator('#offsetX')).toHaveValue(consent ? '-1' : '1');
    await expect(page.locator('#offsetY')).toHaveValue('0.375');
    await page.selectOption('#labelPreset', '192:12x40');
    await expect(page.locator('#offsetY')).toHaveValue('-0.5');
    await expect(page.locator('#offsetX')).toHaveValue('0');
  }
  delete file.calibration;
  await load(file);
  await done();
  await expect(page.locator('#offsetX')).toHaveValue('-1');
});
