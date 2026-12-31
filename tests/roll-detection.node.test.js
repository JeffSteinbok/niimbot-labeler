import { expect, test, vi } from 'vitest';
import { identifyRoll, matchesRoll, parseRollTag } from '../roll-detection.js';
import { lookupBarcode } from '../roll-lookup.js';
import { rollTag } from './roll-tag.mjs';
import standard from './fixtures/roll-1000168.json';
import cable from './fixtures/roll-1001190.json';

test.each([
  ['01222281', '12x40', '1000168', '01222281', standard],
  ['6972842743787', 'cable-12.5x109', '10039', '083024188', cable],
  ['083024188', 'cable-12.5x109', '10039', '083024188', cable],
])('resolves %s locally and validates the corresponding public lookup', async (barcode, id, materialModelSn, alias, fixture) => {
  const packet = rollTag(barcode);
  expect(packet.length).toBe(31 + barcode.length);
  const tag = parseRollTag(packet);
  expect(tag).toEqual({ barcode, type: 1 });
  for (const n of [2, 10]) expect(parseRollTag([...packet, ...Array(n).fill(9)])).toEqual(tag);
  expect(identifyRoll(tag)?.id).toBe(id);
  expect(identifyRoll({ ...tag, type: 5 })).toBeUndefined();
  const value = structuredClone(fixture);
  value.data.profile.extrain = { materialModelSn, barcodeCategoryMap: { barcode: alias } };
  const request = vi.fn(async () => Response.json(value));
  const roll = await lookupBarcode(barcode, request);
  expect(request.mock.calls[0][1]).toMatchObject({
    body: JSON.stringify({ oneCode: barcode }), credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
  });
  expect(identifyRoll(tag, roll)?.id).toBe(id);
  for (const fields of [{ oneCode: '123' }, { h: 8 }, { len: 90 }, { tail: 4 }, { paperType: 5 }]) {
    expect(identifyRoll(tag, { ...roll, ...fields })).toBeUndefined();
  }
  value.data.profile.extrain.barcodeCategoryMap.barcode = '12345678';
  await expect(lookupBarcode(barcode, request)).rejects.toThrow(/unexpected/);
});

test('malformed, missing and unrecognized tags cannot select a preset or send private fields', async () => {
  const valid = rollTag('01222281');
  expect(parseRollTag([0])).toBeNull();
  expect(identifyRoll(parseRollTag(rollTag('99999999')))).toBeUndefined();
  const request = vi.fn();
  for (const code of ['AB345678', '1234567', '1234567890', '1111111111111111']) {
    expect(() => parseRollTag(rollTag(code))).toThrow(/Unreadable/);
    await expect(lookupBarcode(code, request)).rejects.toThrow(/Invalid/);
  }
  expect(request).not.toHaveBeenCalled();
  for (const bad of [[], [1, 2], valid.slice(0, 17), valid.slice(0, -1), valid.with(17, 255),
    valid.with(1, -1), valid.with(3, 1.5), [...valid, 1], Array(256).fill(0)]) {
    expect(() => parseRollTag(bad)).toThrow(/Unreadable/);
  }
});

test('only plain rectangular gap stock accepts an exact custom size', () => {
  const gap = identifyRoll(parseRollTag(rollTag('01222281')));
  const flag = identifyRoll(parseRollTag(rollTag('083024188')));
  expect(matchesRoll(gap, gap, null)).toBe(true);
  expect(matchesRoll(gap, { ...gap, h: 12.01 }, null)).toBe(false);
  expect(matchesRoll(gap, { ...gap, len: 39.99 }, null)).toBe(false);
  expect(matchesRoll(flag, flag, null)).toBe(false);
  expect(matchesRoll(flag, flag, flag)).toBe(true);
  expect(matchesRoll(gap, gap, { ...gap, id: 'clear', media: 'transparent' })).toBe(false);
  expect(matchesRoll(gap, gap, { ...gap, id: 'circles', shape: 'round' })).toBe(false);
});
