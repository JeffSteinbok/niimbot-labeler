// @ts-check
// ============================================================================
//  Printers and label stock. Edit this file to add labels you own.
// ============================================================================
// Custom stock bounds in mm, shared by the editor and template files.
export const LENGTH = { min: 10, max: 200 };
export const HEIGHT = { min: 4, max: 30 };

//  head      printable width in dots (8 per mm)
//  maxStock  widest roll the printer takes, mm
//  protocol  default protocol for the printer
/** @typedef {{head: number, name: string, headMm: number, maxStock: number, protocol: 'v1' | 'v2'}} Model */
/** @type {Model[]} */
export const PRINTERS = [
  { head: 192, name: 'D101', headMm: 24, maxStock: 25, protocol: 'v2' },
  { head: 96, name: 'D11 / D110', headMm: 12, maxStock: 15, protocol: 'v1' },
];

// A name is only a hint. Require a complete model before any separated serial
// and reject conflicting model tokens, including unsupported variants.
/** @param {string | undefined | null} name */
export function detectPrinterModel(name) {
  const [model, ...serial] = (name ?? '').trim().toUpperCase()
    .replace(/^NIIMBOT[\s_.:-]*/, '').split(/[\s_.:-]+/);
  if (serial.some(part => !/^[A-Z0-9]+$/.test(part) || /^(?:NIIMBOT)?[DB]\d/.test(part))) return null;
  const profile = PRINTERS.find(p => p.name.split(' / ').includes(model));
  return profile ? { ...profile, name: model } : null;
}

//  id     saved in templates, so don't rename one once used
//  h      label width across the print head, mm (the first number in "12 x 40")
//  len    printable length along the feed, mm (the second number; excludes any tail)
//  shape  'rect' (default), 'round' or 'cable'
//  media  'gap' (default) or 'transparent'
//  circles  round only: diameter d and centres along the length, mm
//  tail     cable only: unprinted wrap strip after the flags, mm
//  panels   cable only: the two flag faces [x, y, width, height], mm; same size, len/2 apart
//  note     extra name shown in the picker
//  official   the stock's name in the NIIMBOT app, when known
//  niimbotId  its ID in the NIIMBOT app, when known
//
//  Labels are listed under every printer whose maxStock is at least h, in this order.
/**
 * @typedef {{id: string, len: number, h: number, note?: string, official?: string, niimbotId?: number,
 *   media?: 'gap' | 'transparent', shape?: 'rect' | 'cable' | 'round', circles?: {d: number, at: number[]},
 *   tail?: {len: number, h: number}, panels?: [number, number, number, number][]}} Label
 */
/** @type {Label[]} */
export const LABELS = [
  { id: '12x40', len: 40, h: 12, note: 'standard roll', official: 'T12*40-155WHITE', niimbotId: 1000168 },
  { id: 'cable-12.5x109', len: 74, h: 12.5, shape: 'cable', note: 'cable flag',
    official: 'T12.5*74+35-65White INNPRO', niimbotId: 1001190,
    tail: { len: 35, h: 7 }, panels: [[1.5, 0.7, 34, 11.1], [38.5, 0.7, 34, 11.1]] },

  { id: '12x22', len: 22, h: 12 },
  { id: '12x30', len: 30, h: 12 },
  { id: '13x70', len: 70, h: 13 },
  { id: '14x22', len: 22, h: 14 },
  { id: '14x30', len: 30, h: 14 },
  { id: '14x40', len: 40, h: 14 },
  { id: '14x50', len: 50, h: 14 },
  { id: '14x60', len: 60, h: 14 },
  { id: '14x70', len: 70, h: 14 },
  { id: '15x26', len: 26, h: 15 },
  { id: '15x30', len: 30, h: 15 },
  { id: '15x50', len: 50, h: 15 },
  { id: 'round-14x28', len: 28, h: 14, shape: 'round', circles: { d: 13, at: [7, 21] }, note: 'two 13 mm circles' },

  { id: '20x30', len: 30, h: 20 },
  { id: '20x40', len: 40, h: 20 },
  { id: '20x45', len: 45, h: 20 },
  { id: 'round-20', len: 20, h: 20, shape: 'round', circles: { d: 20, at: [10] }, note: '20 mm circle' },

  // 25 mm stock is 1 mm wider than the D101 prints: 0.5 mm at each edge stays blank
  { id: '25x25', len: 25, h: 25 },
  { id: '25x30', len: 30, h: 25 },
  { id: '25x40', len: 40, h: 25 },
  { id: '25x50', len: 50, h: 25 },
  { id: '25x60', len: 60, h: 25 },

  { id: 'clear-14x25', len: 25, h: 14, media: 'transparent' },
  { id: 'clear-14x30', len: 30, h: 14, media: 'transparent' },
  { id: 'clear-14x40', len: 40, h: 14, media: 'transparent' },
  { id: 'clear-14x50', len: 50, h: 14, media: 'transparent' },
  { id: 'clear-14x60', len: 60, h: 14, media: 'transparent' },
  { id: 'clear-20x40', len: 40, h: 20, media: 'transparent' },
];
