// @ts-check
import { LABELS } from './labels.js';

/** @typedef {import('./labels.js').Label} Label */
/** @typedef {{barcode: string, type: number}} Tag */

// D101 RFID reply (niimbluelib parseRfidInfoResponse). Skip both private
// fields in place. Only the public product code and media type leave here.
/** @param {number[]} data @returns {Tag | null} */
export function parseRollTag(data) {
  const invalid = Error('Unreadable roll tag.');
  if (data.length > 255 || data.some(b => !Number.isInteger(b) || b < 0 || b > 255)) throw invalid;
  if (data.length === 1) return null;
  if (![8, 9, 13].includes(data[8])) throw invalid;
  const end = 9 + data[8];
  const barcode = String.fromCharCode(...data.slice(9, end));
  if (!/^\d+$/.test(barcode)) throw invalid;
  const serialLength = data[end];
  // Two big-endian 16-bit paper counts, then the media type. Some
  // firmware appends a capacity word and optionally a second 8-byte ID.
  const typeIndex = end + 1 + serialLength + 4;
  if (serialLength > 127 || ![0, 2, 10].includes(data.length - typeIndex - 1)) throw invalid;
  return { barcode, type: data[typeIndex] };
}

/** @param {Omit<import('./roll-lookup.js').Roll, 'name'>} roll */
export function matchPreset(roll) {
  const id = roll.oneCode === '10039' ? '1001190' : roll.oneCode;
  return LABELS.find(l => String(l.niimbotId) === id && l.len === roll.len && l.h === roll.h &&
    (l.tail?.len ?? 0) === roll.tail && roll.paperType === (l.media === 'transparent' ? 5 : 1));
}

// Verified public product aliases. These are distinct from tag serial numbers.
const products = new Map([
  ['01222281', { oneCode: '1000168', h: 12, len: 40, tail: 0, paperType: 1 }],
  ['6972842743787', { oneCode: '10039', h: 12.5, len: 74, tail: 35, paperType: 1 }],
  ['083024188', { oneCode: '10039', h: 12.5, len: 74, tail: 35, paperType: 1 }],
]);

/** @param {Tag} tag @param {import('./roll-lookup.js').Roll} [online] */
export function identifyRoll(tag, online) {
  const local = products.get(tag.barcode);
  const roll = online ?? local;
  if (!roll || roll.paperType !== tag.type) return;
  if (local && (roll.oneCode !== local.oneCode || matchPreset(roll) !== matchPreset(local))) return;
  return matchPreset(roll);
}

/** @param {Label} detected @param {{len:number,h:number}} size @param {Label | null} selected */
export function matchesRoll(detected, size, selected) {
  if (size.len !== detected.len || size.h !== detected.h) return false;
  if (selected?.id === detected.id) return true;
  // A bare custom size denotes rectangular gap stock only.
  return !selected && !detected.shape && !detected.media;
}
