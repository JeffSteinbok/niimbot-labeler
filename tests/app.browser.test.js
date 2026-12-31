import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import html from '../index.html?raw';
import qrSource from '../qrcode.js?raw';
import { LABELS, PRINTERS } from '../labels.js';
import { virtualDevice } from '../virtual-printer.js';
import { calibrationKey } from '../calibration.js';
import standard from './fixtures/roll-1000168.json';
import cable from './fixtures/roll-1001190.json';
import { rollTag } from './roll-tag.mjs';

const $ = selector => document.querySelector(selector);
const click = selector => $(selector).click();
function change(selector, value, event = 'change') {
  const field = $(selector);
  field.value = value;
  field.dispatchEvent(new Event(event, { bubbles: true }));
}
const input = (selector, value) => change(selector, value, 'input');
const preset = value => change('#labelPreset', value);
const line = (x, y, w = 1, h = 1) => ({ type: 'line', x, y, w, h });
const empty = { label: '12x40', len: 40, h: 12, elements: [] };

beforeAll(async () => {
  // Run the entry module on the real editor markup in Vitest's isolated browser.
  const doc = new DOMParser().parseFromString(html, 'text/html');
  document.body.append(...doc.body.children);
  document.head.append(Object.assign(document.createElement('script'), { textContent: qrSource }));
  localStorage.clear();
  await import('../app.js');
});

beforeEach(() => {
  localStorage.clear();
  // Raw placement and packet comparisons use an explicitly unshifted profile.
  localStorage.setItem(calibrationKey(192), JSON.stringify({ xMm: 0, yMm: 0 }));
  window.selectPrinter(192);
  change('#orient', 'cw');
  window.loadDesign(empty);
  $('#copies').value = '1';
  $('#fault').value = '';
});

afterEach(() => {
  $('#preview').close();
  if ($('#testPattern').getAttribute('aria-pressed') === 'true') click('#testPattern');
  window.sim?.disconnect();
  window.Printer.disconnect();
  vi.restoreAllMocks();
});

test('factory offsets fit every stock, printer and orientation without altering legacy settings', async () => {
  localStorage.clear();
  const legacy = 'labeler.calibration.192.12x40.12x40';
  localStorage.setItem(legacy, '{"xMm":5,"yMm":-5}');
  await window.connectVirtual();
  click('#testPattern');
  for (const { head, maxStock } of PRINTERS) {
    change('#model', head);
    const dx = head === 192 ? 3 : 0, dy = head === 192 ? -2 : 0;
    for (const stock of [...LABELS.filter(l => l.h <= maxStock), { len: 10, h: 4 }, { len: 200, h: maxStock }]) {
      if (stock.id) preset(head + ':' + stock.id);
      else {
        preset('custom');
        input('#labelLen', stock.len);
        input('#labelH', stock.h);
      }
      for (const orientation of ['cw', 'ccw']) {
        change('#orient', orientation);
        expect($('#printBtn').disabled, stock.id).toBe(false);
        const { rows, width } = window.printBitmap();
        const result = window.inspectJob({ raster: rows, cols: width, errors: [], ended: true });
        expect(result.warnings.filter(w => !w.includes('wider than the print head'))).toEqual([]);
        expect(result.calibration).toEqual({ xMm: dx / 8, yMm: dy / 8 });
        const { W, top, dots } = result;
        expect(window.bits.every((bit, i) => !bit || dots[i + (top + dy) * W + dx]), stock.id).toBe(true);
        expect(dots.reduce((n, bit) => n + bit, 0)).toBe(window.bits.reduce((n, bit) => n + bit, 0));
      }
    }
    expect(localStorage.getItem(calibrationKey(head))).toBeNull();
  }
  click('#resetCalibration');
  expect(localStorage.getItem(legacy)).toBe('{"xMm":5,"yMm":-5}');
});

test('every test pattern reaches the exact safe outline on every face, with no stray or solid ink', () => {
  click('#testPattern');
  const custom = [{ len: 10, h: 4 }, { len: 200, h: 30 }, { len: 10.125, h: 4.125 }];
  for (const { head, maxStock } of PRINTERS) {
    for (const stock of [...LABELS.filter(label => label.h <= maxStock), ...custom]) {
      if (stock.id) preset(head + ':' + stock.id);
      else {
        preset('custom');
        input('#labelLen', stock.len);
        input('#labelH', stock.h);
      }
      const W = stock.len * 8, H = Math.min(stock.h * 8, head), name = head + ':' + (stock.id ?? stock.len);
      const faces = stock.panels ? [[16, (H - 80) / 2, 264, 80, 8], [312, (H - 80) / 2, 264, 80, 8]]
        : stock.circles ? stock.circles.at.map(cx => {
          const r = stock.circles.d * 4 - 8;
          return [cx * 8 - r, H / 2 - r, 2 * r, 2 * r, r];
        }) : [[8, 8, W - 16, H - 16, 8]];
      const ink = (x, y) => window.bits[y * W + x];
      let count = 0;
      for (const [x, y, w, h, r] of faces) {
        let faceInk = 0, missed = 0, outside = 0;
        for (let row = 0; row < h; row++) for (let col = 0; col < w; col++) {
          const dx = Math.max(0, Math.abs(col + .5 - w / 2) - (w / 2 - r));
          const dy = Math.max(0, Math.abs(row + .5 - h / 2) - (h / 2 - r));
          const d = Math.hypot(dx, dy);
          if (ink(x + col, y + row)) {
            faceInk++;
            if (d > r) outside++;
          } else if (d <= r && d > r - 1) missed++;
        }
        expect({ missed, outside }, name).toEqual({ missed: 0, outside: 0 });
        expect(faceInk, name).toBeLessThan(w * h / 3);
        const cx = x + Math.floor(w / 2), cy = y + Math.floor(h / 2);
        for (const d of [-3, 0, 3]) expect(ink(cx + d, cy) && ink(cx, cy + d), name).toBe(1);
        count += faceInk;
      }
      expect(window.bits.reduce((n, bit) => n + bit, 0), name).toBe(count);
      for (const orientation of ['cw', 'ccw']) {
        change('#orient', orientation);
        const { rows, width } = window.printBitmap();
        expect(rows.length, name).toBe(W);
        const result = window.inspectJob({ raster: rows, cols: width, errors: [], ended: true });
        expect(result.dots.every((b, i) => b === (window.bits[i - result.top * W] ?? 0)), name).toBe(true);
      }
    }
  }
});

test('one millimetre ticks mirror across the centre and the top arrow stays separate on tiny labels', () => {
  click('#testPattern');
  const row = y => [...window.bits.slice(320 * y + 8, 320 * y + 312)];
  expect(row(10)).toEqual(row(85));
  expect(row(10)).toEqual(row(10).reverse());
  expect(row(10).slice(12, -12).join('')).toBe('00011000'.repeat(35));
  input('#labelLen', 10);
  input('#labelH', 4);
  const tiny = y => [...window.bits.slice((y + 8) * 80 + 8, (y + 8) * 80 + 72)];
  expect(tiny(4).slice(15, 24).some(Boolean)).toBe(false);
  expect(tiny(5).slice(15, 24).join('')).toBe('000010000');
  expect(tiny(10).slice(15, 24).some(Boolean)).toBe(false);
  const normal = window.printBitmap().rows;
  change('#orient', 'ccw');
  expect(window.printBitmap().rows).not.toEqual(normal);
});

test('a pattern bypasses design errors alone and sends one copy over the device path after explicit connection', async () => {
  const device = virtualDevice('Calibration');
  const requestDevice = vi.fn().mockResolvedValue(device);
  vi.spyOn(window, 'navigator', 'get').mockReturnValue({ bluetooth: { requestDevice } });
  window.loadDesign({ ...empty, border: true, elements: [line(-2, 4), { type: 'qr', x: 2, y: 2, w: 8, h: 8, text: '', ecc: 'M' }] });
  const original = window.snapshot('draft');
  expect($('#qrError').hidden).toBe(false);
  input('#copies', 30);
  click('#testPattern');
  await window.send(false);
  expect(requestDevice).not.toHaveBeenCalled();
  expect($('#qrError').hidden).toBe(true);
  const preview = await window.previewPrint(30);
  expect(preview.job.copies).toBe(1);
  expect(preview.warnings).toEqual([]);
  click('#closePreview');
  await $('#connectBtn').onclick();
  expect(device.job.packets).toBe(0);
  for (const [selector, value, previewAllowed] of [
    ['#labelLen', '', false], ['#labelH', 30, true], ['#offsetX', 0.1, false], ['#offsetX', 3, true],
  ]) {
    input(selector, value);
    expect($('#printBtn').disabled).toBe(true);
    expect($('#previewBtn').disabled).toBe(!previewAllowed);
    await window.send(false);
    expect(device.job.packets).toBe(0);
    preset('192:12x40');
    click('#resetCalibration');
  }
  await window.send(false);
  expect(device.job.printed).toBe(1);
  expect(device.job.raster).toEqual(preview.job.raster);
  click('#testPattern');
  expect(window.snapshot('draft')).toEqual(original);
  expect($('#qrError').hidden).toBe(false);
  expect($('#printBtn').disabled).toBe(true);
  expect($('#copies').value).toBe('30');
});

test('stock is offered on every compatible printer, with a stable unique template ID', () => {
  expect(new Set(LABELS.map(l => l.id)).size).toBe(LABELS.length);
  expect(PRINTERS.map(p => [p.head, p.protocol])).toEqual([[192, 'v2'], [96, 'v1']]);
  for (const p of PRINTERS) {
    const ids = Array.from($('#labelPreset').options, option => option.value)
      .filter(value => value.startsWith(p.head + ':'));
    expect(ids).toEqual(LABELS.filter(l => l.h <= p.maxStock).map(l => p.head + ':' + l.id));
    expect(p.head).toBe(p.headMm * 8);
  }
  preset('96:12x40');
  expect($('#protocol').value).toBe('v1');
  change('#protocol', 'v2');
  preset('192:25x25');
  change('#model', '96');
  expect($('#protocol').value).toBe('v2');
  expect($('#labelWarn').textContent).toMatch(/up to 15 mm/);
  expect($('#labelPreset').value).toBe('192:25x25');
  preset('custom');
  input('#labelLen', 30);
  input('#labelH', 14);
  expect($('#labelPreset').value).toBe('96:14x30');
});

test('preset and direct model changes update the connected simulator and the protocol on the wire', async () => {
  await window.connectVirtual();
  click('[data-add=line]');
  for (const [head, name, protocol] of [[96, 'D11 / D110', 'v1'], [192, 'D101', 'v2']]) {
    if (head === 96) preset('96:12x40');
    else change('#model', '192');
    expect($('#status').textContent).toBe('Connected: Virtual ' + name);
    expect($('#model').value).toBe(String(head));
    expect($('#protocol').value).toBe(protocol);
    const write = vi.spyOn(window.sim, 'write');
    await window.send(false);
    expect($('#jobInfo').textContent).toContain(name + ' · ' + protocol);
    const commands = write.mock.calls.map(([bytes]) => [bytes[2], ...bytes.slice(4, -3)]);
    expect(commands).toContainEqual([0x13, 1, 64, 0, 96, ...(head === 96 ? [] : [0, 1])]);
    expect(commands.some(([cmd]) => cmd === 0x15)).toBe(head === 96);
    expect(window.lastResult.dots).toEqual(window.bits);
    write.mockRestore();
    click('#closePreview');
  }
});

test('preview inspects the original dots and clipping even if the design changes before connection', async () => {
  click('[data-add=line]');
  const original = window.bits.slice();
  const pending = window.previewPrint();
  preset('96:12x22');
  change('#orient', 'ccw');
  input('[data-k=x]', -10);
  const result = await pending;
  expect(result.dots).toEqual(original);
  expect(result.warnings).toEqual([]);
  expect($('#jobInfo').textContent).toContain('D101 · v2 protocol');
});

test('invalid copy counts never open a connection, preview or send packets', async () => {
  const connect = vi.spyOn(window.Printer, 'connect').mockRejectedValue(new Error('Unexpected connection'));
  input('#copies', 1.5);
  await window.send(false);
  expect(connect).not.toHaveBeenCalled();
  await window.connectVirtual();
  const write = vi.spyOn(window.sim, 'write');
  for (const value of ['', 0, -1, 1.5, 100]) {
    input('#copies', value);
    await window.send(true);
    await window.send(false);
    expect($('#copiesWarn').hidden).toBe(false);
    expect($('#copies').value).toBe(String(value));
    expect($('#preview').open).toBe(false);
  }
  expect(write).not.toHaveBeenCalled();
  for (const value of [1, 99]) {
    input('#copies', value);
    expect($('#copiesWarn').hidden).toBe(true);
  }
});

test('custom sizes keep invalid edits out of the canvas, templates and both print paths', async () => {
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  await window.connectVirtual();
  const write = vi.spyOn(window.sim, 'write');
  preset('custom');
  for (const [len, h] of [[9, 3], [201, 12], [10, 31], [10, ''], ['', 12], [10, 3]]) {
    input('#labelLen', len);
    input('#labelH', h);
    expect($('#sizeWarn').hidden).toBe(false);
    expect($('#sizeWarn').textContent).toMatch(/10–200 mm.*4–30 mm/);
    expect(window.S.len).toBeGreaterThanOrEqual(10);
    expect(window.S.len).toBeLessThanOrEqual(200);
    expect(window.S.h).toBeGreaterThanOrEqual(4);
    expect(window.S.h).toBeLessThanOrEqual(30);
    click('#saveTpl');
    await $('#exportTpl').onclick();
    await window.send(true);
    await window.send(false);
  }
  expect(localStorage.getItem('labeler.templates')).toBeNull();
  expect(download).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  for (const [len, h] of [[10, 4], [200, 30]]) {
    input('#labelLen', len);
    input('#labelH', h);
    expect($('#sizeWarn').hidden).toBe(true);
    click('#clearBtn');
    click('[data-add=line]');
    await $('#exportTpl').onclick();
    const file = await (await fetch(download.mock.instances.at(-1).href)).json();
    expect(file.design).toMatchObject({ len, h });
    await window.send(false);
    expect(window.lastResult.job.raster).toHaveLength(len * 8);
    expect(window.lastResult.full).toBe(h * 8);
    expect(window.lastResult.dots.some(Boolean)).toBe(true);
    click('#closePreview');
  }
});

test('a locally saved out-of-bounds size can be corrected before printing', async () => {
  window.loadDesign({ label: null, len: 9, h: 3, elements: [line(8, 8)] });
  expect([window.design.width, window.design.height]).toEqual([80, 32]);
  expect([$('#labelLen').value, $('#labelH').value]).toEqual(['9', '3']);
  await window.send(true);
  expect($('#preview').open).toBe(false);
  expect($('#sizeWarn').hidden).toBe(false);
  input('#labelLen', 10);
  input('#labelH', 4);
  await window.send(true);
  expect(window.lastResult.dots[8 * 80 + 8]).toBe(1);
  expect(window.lastResult.warnings).toEqual([]);
});

test('starter layouts fit and preserve Name + phone while retired names remain valid for saved copies', () => {
  const names = window.STARTERS.map(t => t.name);
  expect(names).toContain('Name + phone');
  for (const t of window.STARTERS) {
    window.loadDesign(t);
    expect(window.clippedElements(), t.name).toEqual([]);
    expect($('#qrError').hidden, t.name).toBe(true);
    const { width, height } = window.design;
    expect(window.bits.every((b, i) => {
      if (!b) return true;
      const x = i % width, y = Math.floor(i / width);
      return t.mirror ? x % 296 >= 12 && x % 296 < 284 && y >= 6 && y < 94
        : x >= 8 && x < width - 8 && y >= 8 && y < height - 8;
    }), t.name).toBe(true);
  }
  for (const name of ['Warning', 'Name tag']) {
    expect(names).not.toContain(name);
    input('#tplName', name);
    click('#saveTpl');
    click('#clearBtn');
    click('#tplList [data-u="0"]');
    expect(window.S.elements.length).toBeGreaterThan(0);
    expect($('#tplList [data-u="0"] .name').textContent).toBe(name);
  }
  click('#tplList [data-del="0"]');
  expect(JSON.parse(localStorage.getItem('labeler.templates')).map(t => t.name)).toEqual(['Warning']);
});

test('every stock shows blue guides on a blank design without sending a single dot', () => {
  const view = $('#view');
  for (const stock of [...LABELS, { id: null, len: 10, h: 4 }, { id: null, len: 200, h: 30 }]) {
    window.loadDesign({ ...stock, label: stock.id, elements: [] });
    const pixels = view.getContext('2d').getImageData(0, 0, view.width, view.height).data;
    expect(pixels.some((v, i) => i % 4 === 2 && v > pixels[i - 2] + 35), stock.id).toBe(true);
    expect(window.printBitmap().rows.every(row => !row.some(Boolean)), stock.id).toBe(true);
  }
});

test.each([
  ['192:12x40', 320, 96], ['96:clear-14x25', 200, 96], ['192:25x25', 200, 192],
  ['custom', 80, 32],
])('%s keeps a rounded border inside the printable margin and fits new items', (stock, W, H) => {
  if (stock === 'custom') window.loadDesign({ label: null, len: 10, h: 4, elements: [] });
  else preset(stock);
  click('#border');
  const border = window.bits;
  expect(border.every((b, i) => !b || (i % W >= 8 && i % W < W - 8 &&
    i >= 8 * W && i < (H - 8) * W))).toBe(true);
  expect(border[8 * W + 8]).toBe(0);
  expect(border[10 * W + 10]).toBe(1);
  expect([...border.slice(W * H / 2 + 7, W * H / 2 + 12)]).toEqual([0, 1, 1, 1, 0]);
  for (const selector of ['#addText', '[data-add=line]', '[data-add=qr]', '[data-icon]']) {
    click('#clearBtn');
    click(selector);
    const check = () => {
      const { x, y, w, h } = window.S.elements[0];
      expect(x >= 13 && y >= 13 && w > 0 && h > 0 && x + w <= W - 13 && y + h <= H - 13).toBe(true);
    };
    check();
    if ($('#fillBtn')) { click('#fillBtn'); check(); }
    if (selector === '[data-add=qr]') expect($('#qrError').hidden).toBe(H >= 96);
  }
});

test.each(['192:round-20', '96:round-14x28'])('%s prints only the three-dot ring inside each guide', async stock => {
  preset(stock);
  click('#border');
  const { W, full, dots, def } = await window.previewPrint();
  const { at, d } = def.circles;
  expect(dots.every((b, i) => {
    const x = i % W + .5, y = Math.floor(i / W) + .5;
    const r = Math.min(...at.map(cx => Math.hypot(x - cx * 8, y - full / 2)));
    return Boolean(b) === (r <= d * 4 - 8 && r > d * 4 - 11);
  })).toBe(true);
});

test.each(['cw', 'ccw'])('cable borders keep a half-millimetre inset on each face with a blank fold and tail, %s', async orientation => {
  preset('192:cable-12.5x109');
  change('#orient', orientation);
  click('#border');
  const { dots, W, warnings } = await window.previewPrint();
  expect(W).toBe(592);
  expect(warnings).toEqual([]);
  expect(dots.every((b, i) => b === dots[i - i % W + (i + 296) % W])).toBe(true);
  expect(dots[10 * W + 16]).toBe(0);
  expect(dots[10 * W + 24]).toBe(1);
  expect([...dots.slice(50 * W + 15, 50 * W + 20)]).toEqual([0, 1, 1, 1, 0]);
  expect(dots.every((b, i) => !b || (i % 296 >= 16 && i % 296 < 280 && i >= W * 10 && i < W * 90))).toBe(true);
});

test('auto-fit respects a toggled border without rewriting the saved box or restricting manual placement', () => {
  const text = { type: 'text', x: 0, y: 0, w: 320, h: 96, text: 'A', invert: true };
  window.loadDesign({ ...empty, elements: [text] });
  const saved = window.snapshot('Original').elements;
  expect(window.bits[11 * 320 + 24]).toBe(1);
  click('#border');
  expect(window.snapshot('Original').elements).toEqual(saved);
  expect(window.bits[11 * 320 + 24]).toBe(0);
  expect(window.bits[13 * 320 + 13]).toBe(1);
  window.loadDesign({ ...empty, elements: [{ ...text, auto: false }] });
  expect(window.bits[0]).toBe(1);
});

test.each(['cw', 'ccw'])('%s rotates asymmetric corner dots and centres 100 dots in 13 bytes', orientation => {
  window.loadDesign({ len: 74, h: 12.5, label: 'cable-12.5x109', elements: [line(0, 0), line(590, 99)] });
  change('#orient', orientation);
  const { rows, width, head } = window.printBitmap();
  expect([rows.length, width, head]).toEqual([592, 104, 192]);
  const ink = rows.flatMap((row, r) => [...row].flatMap((byte, i) => byte ? [[r, i, byte]] : []));
  // Two padding bits at either edge, most significant bit first.
  expect(ink).toEqual(orientation === 'cw' ? [[0, 12, 4], [590, 0, 32]] : [[1, 12, 4], [591, 0, 32]]);
  const result = window.inspectJob({ raster: rows, cols: width, errors: [], ended: true });
  expect(result.dots).toEqual(window.bits);
  expect(result.warnings.join(' ')).toMatch(/outside the flag faces/);
});

test.each([
  [192, 'cw', 3, -5], [192, 'ccw', -3, 5], [96, 'cw', -3, 5], [96, 'ccw', 3, -5],
])('calibration on %i %s moves the finished dots once before packing', async (head, orientation, dx, dy) => {
  change('#model', head);
  change('#orient', orientation);
  window.loadDesign({ ...empty, elements: [line(32, 12), line(311, 65)] });
  const editor = window.design.toDataURL(), original = window.bits.slice();
  const before = window.snapshot('original');
  input('#offsetX', dx / 8);
  input('#offsetY', dy / 8);
  const expected = new Uint8Array(320 * 96);
  expected[(12 + dy) * 320 + 32 + dx] = expected[(65 + dy) * 320 + 311 + dx] = 1;
  const { rows } = window.printBitmap();
  const row = orientation === 'cw' ? 32 + dx : 319 - (32 + dx);
  const col = orientation === 'cw' ? 95 - (12 + dy) : 12 + dy;
  expect(rows[row][col >> 3]).toBe(128 >> (col % 8));
  window.render();
  const preview = await window.previewPrint();
  expect(preview.job.raster).toEqual(rows);
  expect(preview.dots).toEqual(expected);
  expect(preview.warnings).toEqual([]);
  expect(window.snapshot('original')).toEqual(before);
  expect(window.design.toDataURL()).toBe(editor);
  expect(window.bits).toEqual(original);
  click('#resetCalibration');
  expect(window.inspectJob({ ...preview.job, raster: window.printBitmap().rows }).dots).toEqual(original);
});

test('border and both cable faces shift together and lost ink never wraps', async () => {
  window.loadDesign({ len: 74, h: 12.5, label: 'cable-12.5x109', mirror: true, border: true,
    elements: [line(40, 20, 5, 4), line(295, 10)] });
  const expected = new Uint8Array(592 * 100);
  let lost = 0;
  window.bits.forEach((bit, i) => {
    if (!bit) return;
    if (i % 592 >= 576 || i < 8 * 592) lost++;
    else expected[i + 16 - 8 * 592] = 1;
  });
  input('#offsetX', 2);
  input('#offsetY', -1);
  expect(lost).toBeGreaterThan(0);
  expect($('#calibrationWarn').textContent).toContain('cuts off ' + lost);
  const result = await window.previewPrint();
  expect(result.dots).toEqual(expected);
  expect(result.warnings.join(' ')).toContain('cuts off ' + lost);
  expect(result.warnings.join(' ')).toContain('outside the flag faces');
  expect(result.dots[12 * 592 + 56]).toBe(1);
  expect(result.dots[12 * 592 + 352]).toBe(1);
});

test('even a one-dot loss of a QR quiet zone blocks both actions, including mirrored flags', async () => {
  await window.connectVirtual();
  const print = vi.spyOn(window.sim, 'printBitmap');
  for (const stock of [empty, { len: 74, h: 12.5, label: 'cable-12.5x109', mirror: true }]) {
    const qr = { type: 'qr', x: stock.mirror ? 12 : 0, y: 10, w: 29, h: 29, text: 'A', ecc: 'M' };
    window.loadDesign({ ...stock, elements: [qr] });
    expect($('#printBtn').disabled).toBe(false);
    input('#offsetX', -0.125);
    expect($('#qrError').textContent).toContain('four-module margin');
    expect($('#printBtn').disabled).toBe(true);
    expect($('#previewBtn').disabled).toBe(true);
    expect(() => window.printBitmap()).toThrow(/Print Calibration/);
    await window.send(true);
    await window.send(false);
    input('#offsetX', 0.125);
    expect($('#printBtn').disabled).toBe(false);
  }
  expect(print).not.toHaveBeenCalled();
});

test('calibration follows the model across all stocks and custom dimensions and ignores corrupt local entries', async () => {
  const offsets = () => [$('#offsetX').valueAsNumber, $('#offsetY').valueAsNumber];
  input('#offsetX', 0.125);
  preset('96:12x40');
  expect(offsets()).toEqual([0, 0]);
  input('#offsetY', -1);
  preset('custom');
  expect(offsets()).toEqual([0, -1]);
  input('#labelLen', 41.5);
  input('#offsetY', 2);
  input('#labelH', 11.5);
  expect(offsets()).toEqual([0, 2]);
  preset('96:12x40');
  expect(offsets()).toEqual([0, 2]);
  click('#resetCalibration');
  change('#model', 192);
  expect(offsets()).toEqual([0.125, 0]);
  preset('192:cable-12.5x109');
  expect(offsets()).toEqual([0.125, 0]);
  preset('96:12x40');
  expect(offsets()).toEqual([0, 0]);
  change('#model', 192);
  const key = calibrationKey(192), previous = localStorage.getItem(key);
  for (const invalid of ['', '0.1', '-5.125', '6']) {
    input('#offsetY', invalid);
    expect($('#offsetError').hidden).toBe(false);
    expect($('#previewBtn').disabled).toBe(true);
    expect(() => window.printBitmap()).toThrow(/offsets/);
    await $('#exportTpl').onclick();
    expect($('#templateStatus').textContent).toMatch(/offsets/);
    expect(localStorage.getItem(key)).toBe(previous);
  }
  for (const bad of ['{', '{"xMm":1,"yMm":null}', '{"xMm":0,"yMm":2,"extra":1}']) {
    localStorage.setItem(key, bad);
    change('#model', 192);
    expect(offsets()).toEqual([0, 0]);
    expect($('#previewBtn').disabled).toBe(false);
  }
});

test('25 mm stock centres the D101 print area and clips ink past the 192-dot head', async () => {
  window.loadDesign({ label: '25x25', len: 25, h: 25, elements: [line(0, -2, 1, 4), line(199, 191, 1, 3)] });
  const result = await window.previewPrint();
  expect([result.full, result.H, result.top, result.job.cols]).toEqual([200, 192, 4, 192]);
  expect(result.dots.reduce((n, b) => n + b, 0)).toBe(3);
  expect([result.dots[800], result.dots[1000], result.dots[195 * 200 + 199]]).toEqual([1, 1, 1]);
  expect(result.warnings.join(' ')).toMatch(/0.5 mm at each edge/);
  expect(result.warnings.filter(w => w.includes('cut off'))).toHaveLength(2);
  input('#trueScale', 120);
  expect(localStorage.getItem('labeler.trueScale')).toBe('120');
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  click('#pngBtn');
  expect(download.mock.instances[0].download).toBe('virtual-print.png');
  click('#closePreview');
});

test('changing to cable stock fits text to one face and mirrors it without duplicating saved elements', async () => {
  click('[data-add=text]');
  click('#fillBtn');
  preset('192:cable-12.5x109');
  expect(window.S.mirror).toBe(true);
  click('#border');
  click('#mirror');
  expect(window.S.elements[1].x - window.S.elements[0].x).toBe(296);
  click('#mirror');
  expect(window.S.elements).toHaveLength(1);
  input('[data-k=x]', 312);
  change('#orient', 'ccw');
  const { dots } = await window.previewPrint();
  expect(dots.some(Boolean)).toBe(true);
  expect(dots.every((bit, i) => bit === dots[i - i % 592 + (i % 592 + 296) % 592])).toBe(true);
  preset('192:12x40');
  expect(window.S.elements[0].x).toBeLessThan(296);
});

test.each(['192:round-20', '96:round-14x28'])('%s fills a circle with all the auto-fit ink intact', async stock => {
  preset(stock);
  click('[data-add=text]');
  input('[data-k=text]', 'QA');
  click('#fillBtn');
  const result = await window.previewPrint();
  const { dots, W, top, H, warnings } = result;
  expect(warnings.filter(w => !w.includes('wider than the print head'))).toEqual([]);
  expect(dots.some(Boolean)).toBe(true);
  expect(dots.slice(W * top, W * (top + H))).toEqual(window.bits);
  const { d, at } = LABELS.find(l => stock.endsWith(':' + l.id)).circles;
  expect(dots.every((dot, i) => !dot ||
    Math.hypot(i % W + .5 - at[0] * 8, Math.floor(i / W) + .5 - result.full / 2) <= d * 4)).toBe(true);
  click('#closePreview');
  click('[data-k=auto]');
  input('[data-k=size]', 150);
  expect(window.clippedElements()).toContain(window.S.elements[0]);
});

test('the inline warning tracks every text box and only announces a change once', () => {
  const warning = $('#textWarn');
  const text = { type: 'text', x: 4, y: 4, w: 100, h: 40, auto: false, size: 30, text: 'TOO-WIDE' };
  vi.useFakeTimers();
  try {
    const settle = () => vi.advanceTimersByTime(300);
    window.loadDesign({ ...empty, elements: [text, { ...text, y: 50 }, line(-10, 0)] });
    settle();
    expect(warning.textContent).toContain('cut off');
    const announcement = warning.firstChild;
    const [first, second] = window.S.elements;
    first.text = 'OK';
    second.text += '-STILL';
    window.render();
    settle();
    expect(window.clippedElements()).toEqual([second, window.S.elements[2]]);
    expect(warning.firstChild).toBe(announcement);
    second.auto = true;
    window.render();
    settle();
    expect(warning.textContent).toBe('');
    expect(second.size).toBe(30);
    second.x = -100;
    window.render();
    settle();
    expect(warning.textContent).toContain('cut off');
    click('#clearBtn');
    settle();
    expect(warning.textContent).toBe('');
  } finally {
    vi.useRealTimers();
  }
});

test('round stock inscribes a square QR code and warns about ink outside the circles', async () => {
  preset('192:round-14x28');
  click('#border');
  click('[data-add=qr]');
  input('[data-k=ecc]', 'H');
  input('[data-k=text]', 'QR');
  input('[data-k=w]', 44);
  expect($('[data-k=h]').value).toBe('44');
  input('[data-k=x]', 140);
  click('#fillBtn');
  expect(window.S.elements[0]).toMatchObject({ x: 140, y: 28, w: 56, h: 56 });
  expect($('#qrError').hidden).toBe(true);
  input('[data-k=x]', 0);
  input('[data-k=y]', 0);
  await expect(window.previewPrint()).rejects.toThrow(/four-module margin/);
  click('#fillBtn');
  click('[data-add=line]');
  input('[data-k=x]', 0);
  const result = await window.previewPrint();
  expect(result.warnings.join(' ')).toContain('outside the circles');
});

test('an invalid QR blocks the whole job before connection, packet writes or template download', async () => {
  const connect = vi.spyOn(window.Printer, 'connect').mockRejectedValue(Error('unexpected connection'));
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  click('[data-add=qr]');
  input('[data-k=ecc]', 'H');
  input('[data-k=text]', 'A'.repeat(1500));
  expect(window.bits.some(Boolean)).toBe(false);
  await window.send(false);
  expect(connect).not.toHaveBeenCalled();
  await window.connectVirtual();
  const print = vi.spyOn(window.sim, 'printBitmap');
  for (const [payload, error] of [
    ['A'.repeat(1500), /1024/],
    ['界'.repeat(500), /Cannot encode/], // under the character limit, over H's UTF-8 capacity
    ['A'.repeat(500), /dots per side/],
    ['\ud800', /incomplete Unicode/],
    ['', /Enter a link/],
  ]) {
    input('[data-k=text]', payload);
    expect($('#qrError').textContent).toMatch(error);
    expect($('#printBtn').disabled).toBe(true);
    expect($('#previewBtn').disabled).toBe(true);
    expect(() => window.printBitmap()).toThrow(error);
    await window.send(false);
    await window.send(true);
    click('#exportTpl');
    await vi.waitFor(() => expect($('#templateStatus').textContent).toMatch(error));
  }
  click('[data-add=line]'); // selecting another element must not clear the error
  await expect(window.previewPrint()).rejects.toThrow(/Enter a link/);
  expect(print).not.toHaveBeenCalled();
  expect(download).not.toHaveBeenCalled();
  expect($('#preview').open).toBe(false);
  click('#clearBtn');
  expect($('#qrError').hidden).toBe(true);
  expect($('#printBtn').disabled).toBe(false);
});

test('a QR needs room for its margin even after moves, scaling and overprinting', () => {
  const qr = { type: 'qr', x: 0, y: 0, w: 29, h: 29, text: 'A', ecc: 'M' };
  for (const elements of [
    [{ ...qr, w: 28, h: 28 }], [{ ...qr, x: -1 }], [{ ...qr, y: 68 }],
    [line(3, 4), qr], [qr, line(25, 4)], [qr, line(5, 5)],
  ]) {
    window.loadDesign({ ...empty, elements });
    expect(() => window.printBitmap()).toThrow(/QR code/);
  }
  window.loadDesign({ ...empty, elements: [qr, line(29, 4)] });
  expect($('#qrError').hidden).toBe(true);
  click('#border');
  expect($('#qrError').textContent).toMatch(/four-module margin/);
  click('#clearBtn');
  preset('192:cable-12.5x109');
  click('[data-add=qr]');
  expect($('#previewBtn').disabled).toBe(false);
  expect(window.bits.some(Boolean)).toBe(true);
  expect(window.bits.every((bit, i) => bit === window.bits[i - i % 592 + (i % 592 + 296) % 592])).toBe(true);
});

test('new text uses clear ink space without moving or rewriting saved elements', () => {
  window.loadDesign(window.STARTERS.find(t => t.name === 'Pantry jar'));
  const original = window.snapshot('Original');
  const before = window.bits.slice();
  click('[data-add=text]');
  const added = window.S.elements.at(-1);
  expect(window.snapshot('Original').elements.slice(0, 2)).toEqual(original.elements);
  expect(added.w).toBeGreaterThanOrEqual(40);
  for (let y = added.y; y < added.y + added.h; y++) {
    expect(before.slice(y * 320 + added.x, y * 320 + added.x + added.w).some(Boolean)).toBe(false);
  }
  const placed = window.snapshot('Placed');
  click('#undoText');
  expect(window.snapshot('Original')).toEqual(original);
  expect(window.bits).toEqual(before);
  click('[data-add=text]');
  expect(window.snapshot('Placed')).toEqual(placed);
  input('#prop-x', 120); // Intentional overlap is allowed, including when reloading a design.
  const layered = window.snapshot('Layered');
  window.loadDesign(layered);
  expect(window.snapshot('Layered')).toEqual(layered);
  expect($('#undoText').hidden).toBe(true);
});

test('text placement protects QR margins and uses the other circle when needed', () => {
  preset('96:round-14x28');
  click('[data-add=qr]');
  const qr = window.S.elements[0];
  click('[data-add=text]');
  expect(window.S.elements[1].x).toBeGreaterThan(112);
  expect($('#qrError').hidden).toBe(true);
  expect(window.clippedElements()).toEqual([]);
  click('#undoText');
  expect(window.S.sel).toBe(qr.id);
});

test('text on mirrored flags avoids the occupied portion of either face', () => {
  preset('192:cable-12.5x109');
  click('[data-add=line]');
  input('#prop-x', 308);
  input('#prop-w', 180);
  click('[data-add=text]');
  const added = window.S.elements[1];
  expect(added.x).toBeGreaterThanOrEqual(192);
  expect(added.x + added.w).toBeLessThanOrEqual(284);
  expect(window.bits.every((v, i) => v === window.bits[i - i % 592 + (i + 296) % 592])).toBe(true);
});

test('a narrow free row fits a smaller text box and a full label waits for confirmation', () => {
  window.loadDesign({ ...empty, elements: [line(0, 0, 320, 70)] });
  click('[data-add=text]');
  expect(window.S.elements[1]).toMatchObject({ y: 72, h: 12 });
  click('#undoText');
  window.loadDesign({ ...empty, elements: [line(0, 0, 320, 96)] });
  click('[data-add=text]');
  expect($('#textFull').open).toBe(true);
  expect(window.S.elements).toHaveLength(1);
  click('#layerText');
  expect($('#textFull').open).toBe(false);
  expect(window.S.elements).toHaveLength(2);
  click('#undoText');
  expect(window.S.elements).toHaveLength(1);
});

test('text formatting, wrapping, ordering and deletion apply only to the selection', () => {
  click('[data-add=text]');
  input('[data-k=font]', window.FONTS[1][0]);
  input('[data-k=text]', 'A & <B> "C"\n{date}');
  click('[data-toggle=italic]');
  click('[data-toggle=bold]');
  click('[data-toggle=invert]');
  click('[data-align=left]');
  click('[data-align=right]');
  click('[data-k=auto]');
  input('[data-k=size]', 24);
  input('[data-k=w]', 35);
  const first = window.S.elements[0];
  expect(first).toMatchObject({ auto: false, bold: false, italic: true, invert: true, align: 'right' });
  expect(window.layoutText(first).lines.length).toBeGreaterThan(2);
  click('[data-toggle=invert]');
  expect(window.clippedElements()).toContain(first);
  click('[data-k=auto]');
  click('#dupBtn');
  click('#frontBtn');
  expect(window.S.elements[1].x).toBe(first.x + 8);
  const press = key => document.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey: true }));
  press('ArrowLeft');
  expect(window.S.elements[1].x).toBe(first.x);
  press('Backspace');
  expect(window.S.elements).toEqual([first]);
  click('#iconBtn');
  click('[data-icon]');
  expect(window.S.elements[1].font).toMatch(/Symbol/);
  click('#delBtn');
  expect(window.S.elements).toEqual([first]);
});

test('dragging moves and resizes the selected item, preserving line thickness and square QR codes', () => {
  const view = $('#view');
  const scale = (view.width - 4) / 320;
  // Synthetic pointers have no native capture target.
  vi.spyOn(view, 'setPointerCapture').mockImplementation(() => {});
  function pointer(type, x, y) {
    const event = new PointerEvent(type);
    Object.defineProperties(event, { offsetX: { value: 2 + scale * x }, offsetY: { value: 2 + scale * y } });
    view.dispatchEvent(event);
  }
  function drag(x, y, dx, dy) {
    pointer('pointermove', x, y);
    pointer('pointerdown', x, y);
    pointer('pointermove', x + dx, y + dy);
    pointer('pointerup', x + dx, y + dy);
  }
  click('[data-add=line]');
  const divider = window.S.elements[0];
  drag(221, 40, -10, 2);
  expect(divider).toMatchObject({ x: 210, y: 13 });
  drag(212, 87, 10, -20);
  expect(divider).toMatchObject({ w: 2, h: 54 });
  click('#turnBtn');
  drag(divider.x + 54, divider.y + 2, 12, 10);
  expect(divider).toMatchObject({ w: 66, h: 2 });
  click('[data-add=qr]');
  drag(85, 85, -10, -20);
  expect(window.S.elements[1]).toMatchObject({ w: 64, h: 64 });
  drag(300, 50, 0, 0);
  expect(window.S.sel).toBeNull();
});

function chooseFile(selector, file) {
  const transfer = new DataTransfer();
  transfer.items.add(file);
  $(selector).files = transfer.files;
  $(selector).dispatchEvent(new Event('change'));
}

test('dithering and inversion survive a JSON export and reimport with the decoded image', async () => {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 8;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#777';
  ctx.fillRect(0, 0, 4, 8);
  const icon = new File([await new Promise(resolve => canvas.toBlob(resolve))], 'icon.png', { type: 'image/png' });
  vi.spyOn($('#fileIn'), 'click').mockImplementation(() => {});
  vi.spyOn($('#templateFile'), 'click').mockImplementation(() => {});
  click('[data-add=image]');
  chooseFile('#fileIn', icon);
  await vi.waitFor(() => expect(window.bits.some(Boolean)).toBe(true));
  expect(window.S.elements[0]).toMatchObject({ x: 11, y: 11, w: 111, h: 74 });
  click('#border');
  click('#fillBtn');
  expect(window.S.elements[0]).toMatchObject({ x: 13, y: 13, w: 294, h: 70 });
  click('#border');
  input('[data-k=threshold]', 150);
  click('[data-k=dither]');
  click('[data-k=invert]');
  click('#replaceImg');
  ctx.fillRect(0, 0, 6, 8);
  const src = window.S.elements[0].src;
  chooseFile('#fileIn', new File([await new Promise(resolve => canvas.toBlob(resolve))], 'replacement.png'));
  await vi.waitFor(() => expect(window.S.elements[0].src).not.toBe(src));
  await window.imgCache.get(window.S.elements[0].src).decode();
  window.render();
  const pixels = window.bits.slice();
  const anchor = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  input('#tplName', 'Icon');
  await $('#exportTpl').onclick();
  expect(anchor.mock.instances[0].download).toBe('label-template.json');
  const exported = await (await fetch(anchor.mock.instances[0].href)).blob();
  click('#clearBtn');
  expect(window.bits.some(Boolean)).toBe(false);
  click('#importTpl');
  chooseFile('#templateFile', new File([exported], 'icon.json'));
  await vi.waitFor(() => expect($('#importTpl').disabled).toBe(false));
  expect($('#templateStatus').textContent).toMatch(/Imported/);
  expect(window.S.elements[0]).toMatchObject({ threshold: 150, dither: true, invert: true });
  expect(window.bits).toEqual(pixels);
});

test('an edit during an asynchronous import is not overwritten', async () => {
  const current = window.snapshot('Before');
  const blob = JSON.stringify({ format: 'niimbot-labeler', version: 1, design: current });
  chooseFile('#templateFile', new File([blob], 'test.json'));
  click('[data-add=line]');
  await vi.waitFor(() => expect($('#importTpl').disabled).toBe(false));
  expect($('#templateStatus').textContent).toMatch(/design changed/);
  expect(window.S.elements[0].type).toBe('line');
});

test('inspection reports missing, stray and oversized rows without losing earlier printer errors', () => {
  const job = { raster: [null, Uint8Array.of(128)], cols: 200, errors: ['Bad checksum'], ended: false };
  const { warnings } = window.inspectJob(job);
  for (const message of ['Bad checksum', 'never arrived', 'rows long', 'print head', 'never finished', 'miss the label']) {
    expect(warnings.join(' ')).toContain(message);
  }
  const wide = window.inspectJob({ ...job, cols: 192, raster: [new Uint8Array(24)] });
  expect(wide.warnings.join(' ')).toMatch(/192 dots wide/);
  expect(wide.warnings.join(' ')).toMatch(/blank/);
});

test('a failed job unlocks settings without enabling a QR that became invalid during the job', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  click('[data-add=qr]');
  await window.connectVirtual();
  $('#fault').value = 'paper';
  const pending = window.send(false);
  input('[data-k=text]', '');
  await pending;
  expect($('#status').textContent).toContain('code 2');
  expect($('#progress').textContent).toBe('');
  expect($('#model').disabled).toBe(false);
  expect($('#printBtn').disabled).toBe(true);
  expect($('#previewBtn').disabled).toBe(true);
  input('[data-k=text]', 'Valid again');
  expect($('#printBtn').disabled).toBe(false);
  expect($('#previewBtn').disabled).toBe(false);
});

test('virtual printing uses selected stock, reports failures and re-enables controls', async () => {
  preset('192:clear-14x25');
  click('[data-add=line]');
  const { w, h } = window.S.elements[0];
  click('#turnBtn');
  expect(window.S.elements[0]).toMatchObject({ w: h, h: w });
  await window.connectVirtual();
  $('#copies').value = '2';
  await window.send(false);
  expect(window.lastResult.job).toMatchObject({ copies: 2, labelType: 5 });
  expect($('#jobInfo').textContent).toContain('transparent');
  click('#closePreview');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  $('#fault').value = 'lid';
  await window.send(false);
  expect($('#status').textContent).toContain('code 1');
  expect($('#printBtn').disabled).toBe(false);
  click('#virtualBtn');
  expect($('#simBar').hidden).toBe(true);
});

test('the device path handles cancellation, connection errors and a complete print on a fake GATT server', async () => {
  const device = virtualDevice('Test device');
  const requestDevice = vi.fn().mockRejectedValueOnce(new DOMException('Cancelled', 'NotFoundError'))
    .mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValue(device);
  vi.spyOn(window, 'navigator', 'get').mockReturnValue({ bluetooth: { requestDevice } });
  const connect = $('#connectBtn'), print = $('#printBtn');
  await window.send(false);
  expect(requestDevice).not.toHaveBeenCalled();
  await connect.onclick();
  expect($('#status').textContent).toBe('Not connected');
  expect(print.disabled).toBe(true);
  await connect.onclick();
  expect($('#status').textContent).toBe('Unavailable');
  expect(print.disabled).toBe(true);
  const pending = connect.onclick();
  expect($('#status').textContent).toBe('Connecting…');
  expect(print.disabled).toBe(true);
  await print.onclick();
  await connect.onclick();
  await window.connectVirtual();
  await pending;
  expect(requestDevice).toHaveBeenCalledTimes(3);
  expect(device.job.packets).toBe(0);
  expect(print.disabled).toBe(false);
  const job = print.onclick();
  expect($('#progress').textContent).toBe('Preparing…');
  expect(print.disabled).toBe(true);
  await job;
  expect(device.job.printed).toBe(1);
  expect($('#progress').textContent).toContain('Printed 1 label');
  expect(print.disabled).toBe(false);
  device.gatt.disconnect();
  expect(print.disabled).toBe(true);
  await print.onclick();
  expect(requestDevice).toHaveBeenCalledTimes(3);
  await connect.onclick();
  expect(print.disabled).toBe(false);
  click('#connectBtn');
  expect(print.disabled).toBe(true);
  expect($('#previewBtn').disabled).toBe(false);
});

test('a roll lookup changes nothing before confirmation and never applies mismatched data', async () => {
  const request = vi.spyOn(window, 'fetch').mockRejectedValue(new Error('Unexpected request'));
  const submit = async response => {
    request.mockResolvedValueOnce(response);
    $('#rollForm').requestSubmit();
    await vi.waitFor(() => expect($('#rollCode').readOnly).toBe(false));
  };
  click('[data-roll="1001190"]');
  expect(request).not.toHaveBeenCalled();
  await submit(Response.json(cable));
  expect($('#rollResult').textContent).toContain('35 mm tail');
  expect(window.S.label).toBe('12x40');
  click('#useRoll');
  expect(window.S.label).toBe('cable-12.5x109');
  click('[data-roll="1000168"]');
  await submit(Response.json({ ...standard, data: { ...standard.data, width: 41 } }));
  expect($('#useRoll').hidden).toBe(true);
  expect($('#rollResult').textContent).toMatch(/No matching preset/);
  await submit(new Response('', { status: 500 }));
  expect($('#rollResult').textContent).toContain('500');
  expect(window.S.label).toBe('cable-12.5x109');
  input('#rollCode', '10039');
  const alternate = structuredClone(cable);
  alternate.data.profile.extrain.materialModelSn = '10039';
  await submit(Response.json(alternate));
  expect($('#useRoll').hidden).toBe(false);
  expect($('#rollResult').textContent).toContain('35 mm tail');
});

async function fakeRoll(data) {
  const device = virtualDevice('D101');
  device.rollTag = data;
  vi.spyOn(window, 'navigator', 'get').mockReturnValue({ bluetooth: device.bluetooth });
  await $('#connectBtn').onclick();
  return device;
}

test('D101 identifies stock locally, keeps the draft and enforces shape, size and transient mismatch locks', async () => {
  const request = vi.spyOn(window, 'fetch').mockRejectedValue(Error('unexpected fetch'));
  const tx = vi.spyOn(window.Printer, 'tx');
  window.loadDesign({ ...empty, elements: [line(40, 40)] });
  const original = JSON.stringify(window.S);
  const device = await fakeRoll(rollTag('6972842743787'));
  expect(tx).toHaveBeenCalledWith(26, [1], 27, 5500);
  expect(JSON.stringify(window.S)).toBe(original);
  expect($('#printBtn').disabled).toBe(true);
  expect($('#previewBtn').disabled).toBe(false);
  await window.send(false);
  expect(tx).toHaveBeenCalledTimes(1);
  for (const data of [[0], [1, 2]]) {
    device.rollTag = data;
    await $('#detectRoll').onclick();
    expect($('#detectedRoll').textContent).toContain('Last detected 12.5 × 74 mm + 35 mm tail');
    expect($('#confirmRoll').hidden).toBe(true);
    expect($('#printBtn').disabled).toBe(true);
  }
  tx.mockRejectedValueOnce(Error('timeout'));
  await $('#detectRoll').onclick();
  expect($('#printBtn').disabled).toBe(true);
  device.rollTag = rollTag('083024188');
  await $('#detectRoll').onclick();
  click('#useDetectedRoll');
  expect($('#printBtn').disabled).toBe(false);
  preset('custom');
  expect($('#printBtn').disabled).toBe(true);
  device.rollTag = rollTag('01222281');
  preset('192:12x40');
  preset('custom');
  const elements = JSON.stringify(window.S.elements);
  await $('#detectRoll').onclick();
  expect(window.S.label).toBe('12x40');
  expect(JSON.stringify(window.S.elements)).toBe(elements);
  expect($('#printBtn').disabled).toBe(false);
  input('#labelLen', '');
  expect($('#printBtn').disabled).toBe(true);
  input('#labelLen', '40.001');
  expect($('#printBtn').disabled).toBe(true);
  input('#labelLen', '40');
  expect($('#printBtn').disabled).toBe(false);
  expect(request).not.toHaveBeenCalled();
  expect(device.job.packets).toBe(0);
});

test('unknown roll requires consent for barcode-only lookup and manual fallback is limited to one job', async () => {
  const request = vi.spyOn(window, 'fetch').mockRejectedValue(Error('unexpected fetch'));
  const device = await fakeRoll(rollTag('99999999'));
  expect(request).not.toHaveBeenCalled();
  expect($('#lookupDetectedRoll').hidden).toBe(false);
  expect($('#printBtn').disabled).toBe(true);
  await $('#lookupDetectedRoll').onclick();
  expect($('#detectedRoll').textContent).toContain('No verified match');
  const response = structuredClone(standard);
  response.data.profile.extrain.barcodeCategoryMap = { barcode: '99999999' };
  request.mockResolvedValueOnce(Response.json(response));
  await $('#lookupDetectedRoll').onclick();
  expect(request.mock.calls[1][1].body).toBe('{"oneCode":"99999999"}');
  expect($('#printBtn').disabled).toBe(false);
  expect(JSON.stringify(localStorage) + document.body.textContent).not.toContain('AAAAAAAAAAAAAAAA');
  device.rollTag = rollTag('99999999', 5);
  await window.send(false);
  expect($('#printBtn').disabled).toBe(true);
  expect($('#confirmRoll').hidden).toBe(true);
  expect($('#detectedRoll').textContent).toContain('transparent');
  preset('192:clear-14x40');
  click('#confirmRoll');
  expect($('#printBtn').disabled).toBe(false);
  device.rollTag = [0];
  await window.send(false);
  expect(device.job.packets).toBe(0);
  expect($('#detectedRoll').textContent).toContain('No roll tag');
  click('#confirmRoll');
  await window.send(false);
  expect(device.job.printed).toBe(1);
  expect($('#printBtn').disabled).toBe(true);
  expect(request).toHaveBeenCalledTimes(2);
});

test('detecting a fresh blank respects user edits, serializes reads and discards late results', async () => {
  click('#clearBtn');
  const device = await fakeRoll(rollTag('6972842743787'));
  expect(window.S.label).toBe('cable-12.5x109');
  const tx = vi.spyOn(window.Printer, 'tx');
  const pending = Promise.withResolvers();
  tx.mockReturnValueOnce(pending.promise);
  const detect = $('#detectRoll').onclick();
  expect($('#detectRoll').disabled).toBe(true);
  expect($('#printBtn').disabled).toBe(true);
  await $('#detectRoll').onclick();
  await window.send(false);
  expect(tx).toHaveBeenCalledTimes(1);
  preset('192:14x40');
  pending.resolve({ data: rollTag('01222281') });
  await detect;
  expect(window.S.label).toBe('14x40');
  expect($('#printBtn').disabled).toBe(true);
  const late = Promise.withResolvers();
  tx.mockReturnValueOnce(late.promise);
  const stale = $('#detectRoll').onclick();
  device.gatt.disconnect();
  device.rollTag = rollTag('083024188');
  await $('#connectBtn').onclick();
  late.resolve({ data: rollTag('01222281') });
  await stale;
  expect($('#detectedRoll').textContent).toContain('12.5 × 74 mm + 35 mm tail');
  expect(window.S.label).toBe('14x40');
  expect(device.job.packets).toBe(0);
});
