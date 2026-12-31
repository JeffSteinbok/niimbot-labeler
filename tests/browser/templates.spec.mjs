import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test, resetCalibration } from './labeler.mjs';

// Runs in the CI browser's disposable context, never in a user's profile.
test('templates round trip through the editor and rejected files leave it unchanged', async ({ page }) => {
  await page.goto('./');
  await resetCalibration(page);
  const status = page.locator('#templateStatus');
  const exportFile = async () => {
    await page.click('#menuToggle');
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 5000 }),
      page.click('#exportTpl'),
    ]);
    const file = JSON.parse(await readFile(await download.path(), 'utf8'));
    await download.delete();
    return file;
  };
  const importFile = async (buffer, success) => {
    await page.click('#menuToggle');
    const chooser = page.waitForEvent('filechooser');
    await page.click('#importTpl');
    await (await chooser).setFiles({ name: 'label.json', mimeType: 'application/json', buffer });
    await page.waitForFunction(() => !document.querySelector('#importTpl').disabled);
    assert.ok(await status.textContent());
    assert.equal(await status.getAttribute('class'), success ? 'muted' : 'warn', await status.textContent());
  };

  // Exercise every starter, including the symbol font and the mirrored cable flag.
  // Keep the bulk round trips in memory to avoid Chromium's download rate limit.
  await page.evaluate(async () => {
    const { readTemplate, writeTemplate } = await import('./template-file.js');
    const catalog = { labels: LABELS, fonts: [...FONTS.map(([font]) => font), SYMBOL_FONT] };
    for (const starter of STARTERS) {
      loadDesign(starter);
      const original = snapshot(starter.name);
      const file = await writeTemplate(original, catalog);
      const result = await readTemplate(file, catalog);
      loadDesign(result.design);
      if (JSON.stringify(snapshot(result.design.name)) !== JSON.stringify(original)) {
        throw Error('Starter did not round trip: ' + starter.name);
      }
    }
  });
  await page.locator('#tplList [data-s]').getByText('Cable flag', { exact: true }).click();
  const cable = await exportFile();
  assert.equal(cable.format, 'niimbot-labeler');
  assert.equal(cable.version, 1);
  assert.ok(!('calibration' in cable), 'zero offsets are omitted');
  assert.ok(cable.design.elements.every(e => !('id' in e)));
  await page.click('#clearBtn');
  await importFile(Buffer.from(JSON.stringify(cable)), true);
  assert.equal(await page.inputValue('#offsetX'), '0');
  assert.equal(await page.inputValue('#offsetY'), '0');
  await page.click('#previewBtn');
  await page.waitForSelector('#preview[open]');
  assert.equal(await page.textContent('#jobWarnings'), 'No problems found.');
  assert.ok(await page.evaluate(() => bits.some(Boolean) && bits.every((b, i) => b === lastResult.dots[i])));
  await page.click('#closePreview');
  console.log('PASS  Starter round trips and virtual print after cable import');

  await page.selectOption('#labelPreset', 'custom');
  await page.fill('#labelLen', '51');
  await page.fill('#tplName', 'Test <label>');
  await page.click('#saveTpl');
  const saved = await page.evaluate(() => localStorage.getItem('labeler.templates'));
  await page.fill('#tplName', 'Test <label>');
  await page.click('[data-add="line"]');
  await page.click('[data-add="qr"]');
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 20;
    canvas.getContext('2d').fillRect(2, 2, 12, 12);
    return canvas.toDataURL().split(',')[1];
  });
  const [chooseImage] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-add="image"]')]);
  await chooseImage.setFiles({ name: 'icon.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') });
  await page.waitForSelector('[data-k="dither"]');
  await page.check('[data-k="dither"]');
  const file = await exportFile();
  assert.equal(file.design.label, null);
  assert.equal(file.design.name, 'Test <label>');
  const raster = await page.evaluate(() => design.toDataURL());
  await page.click('#clearBtn');
  await importFile(Buffer.from(JSON.stringify(file)), true);
  assert.equal(await page.evaluate(() => design.toDataURL()), raster);
  assert.equal(await page.evaluate(() => localStorage.getItem('labeler.templates')), saved);
  assert.deepEqual(await exportFile(), file);
  console.log('PASS  Custom size, text, line, QR and embedded PNG preserve pixels and saved copies');

  // Wait for the good design's autosave before checking that errors are atomic.
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('labeler.current'))?.elements.some(e => e.type === 'image'));
  const state = () => page.evaluate(() => JSON.stringify([S, uid, localStorage, design.toDataURL(),
    document.querySelector('#tplName').value, Array.from(imgCache.keys())]));
  const before = await state();
  const bad = [
    Buffer.from('{'), Buffer.from([0xff]), Buffer.alloc(2 * 1024 * 1024 + 1),
    Buffer.from('null'), Buffer.from('[]'), Buffer.from('{"format":"unrelated"}'),
    Buffer.from(JSON.stringify(file).replace('"len":51', '"len":1e999')),
  ];
  for (const change of [
    f => f.version++, f => f.version = '1', f => f.protocol = 'v1',
    f => f.design.constructor = {}, f => f.design.name = [], f => f.design.border = 0,
    f => delete f.design.mirror, f => f.design.label = 'unknown', f => f.design.label = '12x40',
    f => f.design.h = -1, f => f.design.elements = Array(101).fill(f.design.elements[1]),
    (f, text) => text.type = 'unknown', (f, text) => text.id = 10, (f, text) => text.x = '" onfocus="',
    (f, text) => text.w = 0, (f, text) => text.font = 'url(invalid)', (f, text) => text.align = 'wide',
    (f, text) => text.text = 'a'.repeat(4097), (f, text, qr) => qr.ecc = 'X',
    (f, text, qr, image) => image.src = 'https://example.invalid/icon.png',
    (f, text, qr, image) => image.src = 'data:image/svg+xml,<svg/>',
    (f, text, qr, image) => image.src = 'data:image/png;base64,AAAA',
    (f, text, qr, image) => image.src = image.src.slice(0, -12),
    (f, text, qr, image) => image.threshold = 256,
  ]) {
    const copy = structuredClone(file);
    const [text, , qr, image] = copy.design.elements;
    change(copy, text, qr, image);
    bad.push(Buffer.from(JSON.stringify(copy)));
  }
  bad.push(Buffer.from(JSON.stringify(file).replace('"type":"line"', '"type":"line","__proto__":{}')));
  for (const buffer of bad) {
    await importFile(buffer, false);
    assert.equal(await state(), before, 'Rejected import changed the editor or storage');
  }
  console.log('PASS  ' + bad.length + ' invalid files rejected without changes');
});
