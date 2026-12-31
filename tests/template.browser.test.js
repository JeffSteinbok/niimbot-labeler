import { expect, test } from 'vitest';
import { LABELS } from '../labels.js';
import { readTemplate, writeTemplate } from '../template-file.js';

const catalog = { labels: LABELS, fonts: ['sans-serif'] };
const box = { x: -1, y: 2, w: 10, h: 10 };
const text = {
  type: 'text', ...box, text: 'First\nSecond ✓', font: 'sans-serif', auto: true, size: 20,
  bold: false, italic: true, align: 'left', invert: false,
};
const qr = { type: 'qr', ...box, text: 'Example', ecc: 'H' };
const line = { type: 'line', ...box, w: 1 };
const design = {
  name: 'Test', label: '12x40', len: 40, h: 12, border: false, mirror: false, elements: [text, qr, line],
};
const file = { format: 'niimbot-labeler', version: 1, design };
const read = value => readTemplate(new Blob([JSON.stringify(value)]), catalog);

test('optional calibration is exact, dot-aligned and separate from the version 1 design', async () => {
  expect((await read(file)).calibration).toBeUndefined();
  const calibration = { xMm: -5, yMm: 0.125 };
  const exported = await writeTemplate(design, catalog, calibration);
  expect(JSON.parse(await exported.text())).toEqual({ ...file, calibration });
  expect((await readTemplate(exported, catalog)).calibration).toEqual(calibration);
  for (const invalid of [
    null, false, 0, [], {}, { xMm: 0 }, { yMm: 0 }, { xMm: '1', yMm: 0 },
    { xMm: 0, yMm: false }, { xMm: 0, yMm: null }, { xMm: 0.1, yMm: 0 },
    { xMm: -5.125, yMm: 0 }, { xMm: 0, yMm: 5.125 }, { ...calibration, device: 'unexpected' },
  ]) {
    await expect(read({ ...file, calibration: invalid })).rejects.toThrow(/Calibration|offsets/);
  }
  const overflow = (await exported.text()).replace('"xMm":-5', '"xMm":1e999');
  await expect(readTemplate(new Blob([overflow]), catalog)).rejects.toThrow(/offsets/);
  await expect(writeTemplate(design, catalog, { xMm: 0, yMm: 0.01 })).rejects.toThrow(/offsets/);
});

function png(width = 2) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = 2;
  canvas.getContext('2d').fillRect(0, 0, 1, 1);
  return canvas.toDataURL();
}
const image = { type: 'image', ...box, src: png(), threshold: 100, dither: true, invert: false };

test('version 1 preserves all element types and reuses one decoded PNG for duplicate sources', async () => {
  const custom = { ...design, label: null, h: 12.5, elements: [...design.elements, image, { ...image, w: 7.5 }] };
  const blob = await writeTemplate(custom, catalog);
  expect(blob.type).toBe('application/json');
  expect(JSON.parse(await blob.text())).toEqual({ ...file, design: custom });
  const result = await readTemplate(blob, catalog);
  expect(result.design).toEqual(custom);
  expect(result.images.size).toBe(1);
  expect(result.images.get(image.src).naturalWidth).toBe(2);
  expect((await read(file)).design).toEqual(design);
});

test('bad JSON, malformed UTF-8 and oversized files fail before schema validation', async () => {
  for (const bytes of ['{', Uint8Array.of(255)]) {
    await expect(readTemplate(new Blob([bytes]), catalog)).rejects.toThrow(/UTF-8 JSON/);
  }
  await expect(readTemplate(new Blob([new Uint8Array(2 ** 21 + 1)]), catalog)).rejects.toThrow(/2 MiB/);
  await expect(read(null)).rejects.toThrow(/object/);
  await expect(read({})).rejects.toThrow(/NIIMBOT/);
  await expect(read({ ...file, version: '1' })).rejects.toThrow(/version/);
  await expect(read({ ...file, protocol: 'v1' })).rejects.toThrow(/unexpected fields/);
  await expect(read({ ...file, design: {} })).rejects.toThrow(/missing/);
});

test.each([
  [{ name: 'two\nlines' }, /single-line/],
  [{ name: '\0' }, /plain text/],
  [{ border: 0 }, /true or false/],
  [{ len: 10 }, /mismatched/],
  [{ h: 24 }, /mismatched/],
  [{ label: 'unknown' }, /Unknown label/],
  [{ elements: Array(101).fill(line) }, /100 elements/],
  [{ elements: Array(5).fill({ ...text, text: 'x'.repeat(4096) }) }, /16,384/],
  [{ elements: [{ ...qr, w: 20 }] }, /square QR/],
  [{ elements: [{ ...qr, ecc: 'X' }] }, /error correction/],
  [{ elements: [{ ...text, x: '1' }] }, /X must be between/],
  [{ elements: [{ ...text, y: -1601 }] }, /Y must be between/],
  [{ elements: [{ ...text, font: 'unknown' }] }, /font/],
  [{ elements: [{ ...line, type: 'link' }] }, /unknown type/],
  [{ elements: [{ ...image, src: 1 }] }, /embedded PNG/],
  [{ elements: [{ ...image, w: 1600, h: 1600 }] }, /smaller images/],
  [{ elements: Array.from({ length: 13 }, (_, i) => ({ ...image, src: png(i + 1) })) }, /fewer/],
])('export enforces the import rules for case %#', async (change, error) => {
  await expect(writeTemplate({ ...design, ...change }, catalog)).rejects.toThrow(error);
});

test('only bounded, static PNG data is admitted to the decoder', async () => {
  const prefix = 'data:image/png;base64,';
  const raw = atob(image.src.slice(prefix.length));
  for (const src of [
    'https://example.invalid/image.png', prefix + '*', prefix + 'AAAA', png(601),
    prefix + btoa(raw + 'extra'), prefix + btoa(raw.replace('IDAT', 'acTL')),
    prefix + btoa(raw.slice(0, 33) + raw.slice(-12)), // no decodable image
  ]) {
    await expect(read({ ...file, design: { ...design, elements: [{ ...image, src }] } })).rejects.toThrow(/embedded PNG/);
  }
});
