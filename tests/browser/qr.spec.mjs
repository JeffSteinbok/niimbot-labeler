import { writeFile } from 'node:fs/promises';
import jsQR from 'jsqr';
import { test, expect, chooseStarter, connectVirtual, printVirtual, expectPrint, downloadPrint } from './labeler.mjs';

// Decode the virtual printer's packet-derived PNG at one pixel per printed dot.
// Only unpack the PNG. No crop, padding, rotation, scaling or thresholding.
async function readPrint(page, png) {
  const pixels = await page.evaluate(async bytes => {
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const { width, height } = bitmap;
    const ctx = new OffscreenCanvas(width, height).getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    return Array.from(ctx.getImageData(0, 0, width, height).data);
  }, new Uint8Array(png));
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  expect([width, height]).toEqual([320, 96]);
  const scan = jsQR(Uint8ClampedArray.from(pixels), width, height, { inversionAttempts: 'dontInvert' });
  expect(scan, 'native packet print must decode').not.toBeNull();

  // The QR is the leftmost 12 mm square in these designs. The first black run
  // in its top row is the seven-module top edge of the top-left finder.
  const ink = (x, y) => pixels[4 * (y * width + x)] === 0;
  let top = 0, left = 0, run = 0;
  for (; top < height; top++) {
    for (left = 0; left < height && !ink(left, top); left++);
    if (left < height) break;
  }
  expect(top).toBeLessThan(height);
  while (left + run < height && ink(left + run, top)) run++;
  const pitch = run / 7;
  expect(Number.isInteger(pitch)).toBe(true);
  expect(pitch).toBeGreaterThanOrEqual(2);
  const size = (17 + 4 * scan.version) * pitch;
  const right = left + size, bottom = top + size;
  let margin = Math.min(left, top, width - right, height - bottom);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (!ink(x, y) || (x >= left && x < right && y >= top && y < bottom)) continue;
    margin = Math.min(margin, Math.max(left - x - 1, x - right, top - y - 1, y - bottom));
  }
  return { decoded: scan.data, bytes: scan.binaryData, width, height, version: scan.version, dotsPerModule: pitch, clearDots: margin };
}

const cases = [
  ['starter', 'https://example.com'],
  ['url', 'https://example.org/label/42'],
  ['text', 'LABEL 42'],
  ['identifier', 'ŁAB-945'],
  ['mixed', ' 東京 📦 e\u0301\nCafé '],
];

for (const [model, head] of [['D101', '192'], ['D11 / D110', '96']]) {
  for (const orientation of ['cw', 'ccw']) {
    for (const [kind, payload] of cases) {
      test(model + ' ' + orientation + ' scans the printed QR ' + kind, async ({ page }, info) => {
        if (kind === 'starter') {
          await chooseStarter(page, 'QR + caption');
        } else {
          await page.goto('./');
          await page.getByRole('button', { name: 'Clear all' }).click();
          await page.getByRole('button', { name: '+ QR code' }).click();
          await page.locator('#props textarea').fill(payload);
        }
        await page.locator('#model').selectOption(head);
        await expect(page.locator('#labelPreset')).toHaveValue(head + ':12x40');
        await page.getByText('Troubleshooting', { exact: true }).click();
        await page.locator('#orient').selectOption(orientation);
        await connectVirtual(page, model);
        await printVirtual(page);
        await expectPrint(page);
        const png = await downloadPrint(page);
        const id = [head, orientation, kind].join('-');
        await writeFile(info.outputPath(id + '.png'), png);
        const result = await readPrint(page, png);
        const report = { model, orientation, kind, payload, ...result };
        await writeFile(info.outputPath(id + '.json'), JSON.stringify(report, null, 2) + '\n');
        expect(result.decoded).toBe(payload);
        expect(result.bytes).toEqual([...Buffer.from(payload, 'utf8')]);
        // https://www.qrcode.com/en/howto/code.html
        expect(result.clearDots).toBeGreaterThanOrEqual(4 * result.dotsPerModule);
      });
    }
  }
}

test('over-capacity QR prevents preview, print and export until corrected', async ({ page }) => {
  await page.goto('./');
  await page.locator('#clearBtn').click();
  await page.locator('[data-add=qr]').click();
  await page.getByLabel('Error correction').selectOption('H');
  const text = page.getByLabel('QR contents (link or text)');
  await text.fill('A'.repeat(1500));
  await expect(page.locator('#qrError')).toContainText('1024');
  await expect(page.locator('#previewBtn')).toBeDisabled();
  await expect(page.locator('#printBtn')).toBeDisabled();
  await page.locator('#menuToggle').click();
  await page.locator('#exportTpl').click();
  await expect(page.locator('#templateStatus')).toContainText('1024');
  await connectVirtual(page);
  await expect(page.locator('#printBtn')).toBeDisabled();
  await expect(page.getByRole('dialog')).toBeHidden();
  await text.fill('ŁAB-945');
  await expect(page.locator('#qrError')).toBeHidden();
  await page.locator('#previewBtn').click();
  await expectPrint(page);
  const result = await readPrint(page, await downloadPrint(page));
  expect(result.decoded).toBe('ŁAB-945');
  expect(result.clearDots).toBeGreaterThanOrEqual(4 * result.dotsPerModule);
});

test('a mobile QR edit during printing preserves the sent payload and focuses the new error', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./');
  await page.locator('#clearBtn').click();
  await page.locator('[data-add=qr]').click();
  const text = page.locator('#prop-text');
  const original = '東京 📦 Café';
  await text.fill(original);
  await connectVirtual(page);
  await page.getByLabel('Simulate').selectOption('slow');
  const progress = page.locator('#progress');
  await expect(progress).toHaveRole('status');
  await printVirtual(page);
  await expect(progress).toContainText('Preparing…');
  await text.fill('Next label');
  await expect(page.locator('#previewBtn')).toBeDisabled();
  await expect(page.locator('#printBtn')).toBeDisabled();
  await text.fill('');
  const warning = page.locator('#qrError');
  await expect(warning).toContainText('Enter a link');
  await expectPrint(page);
  const result = await readPrint(page, await downloadPrint(page));
  expect(result.decoded).toBe(original);
  await page.keyboard.press('Escape');
  await expect(warning).toBeFocused();
  await expect(warning).toBeInViewport({ ratio: 1 });
  const stage = await page.locator('#stage').boundingBox();
  expect((await warning.boundingBox()).y).toBeGreaterThanOrEqual(stage.y + stage.height);
  await expect(page.locator('#copies')).toBeEnabled();
  await expect(page.locator('#printBtn')).toBeDisabled();
  await expect(page.locator('#previewBtn')).toBeDisabled();
  await text.fill('Next label');
  await expect(page.locator('#printBtn')).toBeEnabled();
  await expect(page.locator('#previewBtn')).toBeEnabled();
});
