// @ts-check
import { LENGTH, HEIGHT } from './labels.js';
import { parseCalibration } from './calibration.js';

// Version 1 contains one design and optional print offsets. No device or UI state.
/** @typedef {{labels: {id: string, len: number, h: number}[], fonts: string[]}} Catalog */
/** @typedef {Record<string, unknown>} Fields */

/**
 * @typedef {{x: number, y: number, w: number, h: number}} Box
 * @typedef {Box & {type: 'text', text: string, font: string, auto: boolean, size: number,
 *   bold: boolean, italic: boolean, align: 'left' | 'center' | 'right', invert: boolean}} TextElement
 * @typedef {Box & {type: 'qr', text: string, ecc: string}} QRElement
 * @typedef {Box & {type: 'image', src: string, threshold: number, dither: boolean, invert: boolean}} ImageElement
 * @typedef {TextElement | QRElement | ImageElement | (Box & {type: 'line'})} DesignElement
 */

const FORMAT = 'niimbot-labeler';
const VERSION = 1;
const MAX_BYTES = 2 * 1024 * 1024;
const PNG = 'data:image/png;base64,';

/** @param {unknown} value @param {string} where @returns {Fields} */
function object(value, where) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(where + ' must be an object.');
  return /** @type {Fields} */ (value);
}

/** @param {Fields} value @param {string[]} keys @param {string} where */
function exact(value, keys, where) {
  for (const key of keys) {
    if (!Object.hasOwn(value, key)) throw Error(where + ' is missing ' + key + '.');
  }
  if (Object.keys(value).length !== keys.length) throw Error(where + ' has unexpected fields.');
}

/** @param {unknown} value @param {number} min @param {number} max @param {string} field */
function range(value, min, max, field) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw Error(field + ' must be between ' + min + ' and ' + max + '.');
  }
  return value;
}

/** @param {unknown} value @param {string} field */
function flag(value, field) {
  if (typeof value !== 'boolean') throw Error(field + ' must be true or false.');
  return value;
}

/** @template {string} T @param {unknown} value @param {T[]} options @param {string} field @returns {T} */
function choice(value, options, field) {
  const selected = options.find(option => option === value);
  if (selected === undefined) throw Error('Unsupported ' + field + '.');
  return selected;
}

/** @param {unknown} value @param {number} max @param {string} field */
function text(value, max, field) {
  if (typeof value !== 'string' || value.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value)) {
    throw Error(field + ' must be plain text up to ' + max + ' characters.');
  }
  return value;
}

// pickImage produces static PNGs up to 600 × 600. Check dimensions before handing
// any data to an image decoder, and never assign a file-supplied URL to an image.
/** @param {unknown} src @param {string} where */
async function decodePNG(src, where) {
  const error = Error(where + ' needs an embedded PNG up to 600 × 600 pixels.');
  if (typeof src !== 'string' || !src.startsWith(PNG)) throw error;
  const encoded = src.slice(PNG.length);
  let raw;
  try { raw = atob(encoded); } catch { throw error; }
  if (raw.length < 45 || btoa(raw) !== encoded || !raw.startsWith('\x89PNG\r\n\x1a\n\0\0\0\rIHDR')) throw error;
  const bytes = Uint8Array.from(raw, c => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  const width = view.getUint32(16), height = view.getUint32(20);
  if (!width || !height || width > 600 || height > 600) throw error;

  // Reject animation, compressed metadata and data after the final chunk.
  let offset = 33;
  while (offset + 12 <= raw.length) {
    const size = view.getUint32(offset);
    const kind = raw.slice(offset + 4, offset + 8);
    if (kind === 'IEND') break;
    if (!['IDAT', 'sRGB', 'gAMA', 'cHRM', 'pHYs', 'PLTE', 'tRNS', 'sBIT'].includes(kind)) throw error;
    offset += 12 + size;
  }
  if (offset + 12 !== raw.length || !raw.endsWith('\0\0\0\0IEND\xaeB\x60\x82')) throw error;
  const image = new Image();
  image.src = PNG + encoded;
  try { await image.decode(); } catch { throw error; }
  if (image.naturalWidth !== width || image.naturalHeight !== height) throw error;
  return image;
}

/** @param {unknown} value @param {number} index @param {Catalog} catalog @returns {DesignElement} */
function element(value, index, catalog) {
  const where = 'Element ' + (index + 1);
  const e = object(value, where);
  const keys = ['type', 'x', 'y', 'w', 'h'];
  // Positions may be negative, and image widths can be fractional.
  const box = {
    x: range(e.x, -1600, 1600, where + ' X'), y: range(e.y, -1600, 1600, where + ' Y'),
    w: range(e.w, 1, 1600, where + ' width'), h: range(e.h, 1, 1600, where + ' height'),
  };
  switch (e.type) {
    case 'line':
      exact(e, keys, where);
      return { type: e.type, ...box };
    case 'text':
      exact(e, [...keys, 'text', 'font', 'auto', 'size', 'bold', 'italic', 'align', 'invert'], where);
      return { type: e.type, ...box, text: text(e.text, 4096, where + ' text'),
        font: choice(e.font, catalog.fonts, where + ' font'), auto: flag(e.auto, where + ' auto'),
        size: range(e.size, 4, 200, where + ' size'), bold: flag(e.bold, where + ' bold'),
        italic: flag(e.italic, where + ' italic'), align: choice(e.align, ['left', 'center', 'right'], where + ' alignment'),
        invert: flag(e.invert, where + ' invert') };
    case 'qr':
      exact(e, [...keys, 'text', 'ecc'], where);
      if (box.w !== box.h) throw Error(where + ' needs a square QR code.');
      return { type: e.type, ...box, text: text(e.text, 1024, where + ' QR content'),
        ecc: choice(e.ecc, ['L', 'M', 'Q', 'H'], where + ' error correction') };
    case 'image':
      exact(e, [...keys, 'src', 'threshold', 'dither', 'invert'], where);
      if (typeof e.src !== 'string') throw Error(where + ' needs an embedded PNG.');
      return { type: e.type, ...box, src: e.src, threshold: range(e.threshold, 20, 235, where + ' threshold'),
        dither: flag(e.dither, where + ' dither'), invert: flag(e.invert, where + ' invert') };
    default:
      throw Error(where + ' has an unknown type.');
  }
}

/** Validate in isolation, including image decoding, before the editor changes.
 * @param {Blob} file @param {Catalog} catalog */
export async function readTemplate(file, catalog) {
  if (file.size > MAX_BYTES) throw Error('Use a template file no larger than 2 MiB.');
  const bytes = await file.arrayBuffer();
  /** @type {unknown} */
  let parsed;
  try { parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw Error('Choose a valid UTF-8 JSON file exported by the labeler.'); }
  const root = object(parsed, 'File');
  if (root.format !== FORMAT) throw Error('Choose a NIIMBOT Labeler template.');
  if (root.version !== VERSION) throw Error('Unsupported template version. This labeler reads version 1.');
  const hasCalibration = Object.hasOwn(root, 'calibration');
  exact(root, ['format', 'version', 'design', ...(hasCalibration ? ['calibration'] : [])], 'File');
  const calibration = hasCalibration ? parseCalibration(root.calibration) : undefined;
  const d = object(root.design, 'Design');
  exact(d, ['name', 'label', 'len', 'h', 'border', 'mirror', 'elements'], 'Design');
  const name = text(d.name, 120, 'Template name');
  if (!name.trim() || /[\r\n\t]/.test(name)) throw Error('Use a single-line template name.');
  const len = range(d.len, LENGTH.min, LENGTH.max, 'Length in mm');
  const h = range(d.h, HEIGHT.min, HEIGHT.max, 'Height in mm');
  const label = d.label === null ? null : catalog.labels.find(l => l.id === d.label);
  if (label === undefined || (label && (label.len !== len || label.h !== h))) {
    throw Error('Unknown label or mismatched dimensions. Check the label catalog.');
  }
  const border = flag(d.border, 'Border'), mirror = flag(d.mirror, 'Mirror');
  if (!Array.isArray(d.elements) || d.elements.length > 100) throw Error('Use a list of up to 100 elements.');
  const elements = d.elements.map((value, i) => element(value, i, catalog));
  /** @type {Map<string, HTMLImageElement>} */
  const images = new Map();
  let characters = 0, pixels = 0;
  for (const [i, e] of elements.entries()) {
    if ('text' in e) characters += e.text.length;
    if (characters > 16384) throw Error('Use at most 16,384 characters across the label.');
    if (e.type === 'image') {
      pixels += e.w * e.h;
      if (pixels > 2000000 || (!images.has(e.src) && images.size >= 12)) throw Error('Use fewer or smaller images.');
      if (!images.has(e.src)) images.set(e.src, await decodePNG(e.src, 'Element ' + (i + 1)));
    }
  }
  return { design: { name, label: label?.id ?? null, len, h, border, mirror, elements }, images, calibration };
}

/** Export only files that this editor can import again.
 * @param {unknown} design @param {Catalog} catalog @param {import('./calibration.js').Calibration} [calibration] */
export async function writeTemplate(design, catalog, calibration) {
  const file = new Blob([JSON.stringify({ format: FORMAT, version: VERSION, design, calibration })], { type: 'application/json' });
  await readTemplate(file, catalog);
  return file;
}
