// @ts-check
import { drawMarks } from './test-pattern.js';
import { PRINTERS, LABELS, LENGTH, HEIGHT, detectPrinterModel } from './labels.js';
import { lookupBarcode, lookupRoll } from './roll-lookup.js';
import { identifyRoll, matchesRoll, matchPreset, parseRollTag } from './roll-detection.js';
import { Printer, validCopies } from './printer.js';
import { createVirtualPrinter } from './virtual-printer.js';
import { readTemplate, writeTemplate } from './template-file.js';
import { DPMM, LIMIT_MM, calibrate, calibrationKey, inFace, parseCalibration } from './calibration.js';

/**
 * @typedef {import('./labels.js').Label} Label
 * @typedef {import('./labels.js').Model} Model
 * @typedef {import('./template-file.js').Box} Box
 * @typedef {import('./template-file.js').TextElement} TextElement
 * @typedef {import('./template-file.js').ImageElement} ImageElement
 * @typedef {import('./template-file.js').QRElement} QRElement
 * @typedef {import('./template-file.js').DesignElement} DesignElement
 * @typedef {DesignElement & {id: number}} EditorElement
 * @typedef {Box & Pick<TextElement, 'type' | 'text'> & Partial<TextElement>} StarterText
 * @typedef {{name: string, len: number, h: number, border: boolean, label?: string | null,
 *   mirror?: boolean, elements: (StarterText | DesignElement)[]}} Template
 * @typedef {{len: number, h: number, border: boolean, label: string | null, mirror: boolean,
 *   elements: EditorElement[], sel: number | null}} Editor
 * @typedef {CanvasRenderingContext2D} Context
 * @typedef {import('./printer.js').PrinterConnection} Connection
 * @typedef {import('./printer.js').Progress} Progress
 * @typedef {Awaited<ReturnType<typeof createVirtualPrinter>>} VirtualPrinter
 * @typedef {ReturnType<typeof inspectJob>} PrintResult
 * @typedef {import('./calibration.js').Calibration} Calibration
 */

/** @template {HTMLElement} T
 * @param {string} id @param {new () => T} expected @returns {T} */
function control(id, expected) {
  const node = document.getElementById(id);
  if (!(node instanceof expected)) throw Error('Missing or invalid control #' + id);
  return node;
}

/** @param {HTMLCanvasElement} canvas @param {boolean} [willReadFrequently] */
function context(canvas, willReadFrequently = false) {
  const ctx = canvas.getContext('2d', { willReadFrequently });
  if (!ctx) throw Error('Canvas rendering is unavailable.');
  return ctx;
}

/** @param {unknown} error */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

// ============================================================================
//  Design state
// ============================================================================
const FONTS = [
  ['-apple-system, "Helvetica Neue", Arial, sans-serif', 'System sans'],
  ['"Helvetica Neue", Helvetica, Arial, sans-serif', 'Helvetica'],
  ['"Avenir Next", Avenir, sans-serif', 'Avenir'],
  ['Futura, "Century Gothic", sans-serif', 'Futura'],
  ['"DIN Alternate", "DIN Condensed", sans-serif', 'DIN'],
  ['Georgia, "Times New Roman", serif', 'Georgia'],
  ['"American Typewriter", "Courier New", monospace', 'Typewriter'],
  ['Menlo, Consolas, monospace', 'Mono'],
  ['"Marker Felt", "Comic Sans MS", cursive', 'Marker'],
  ['"Bradley Hand", "Segoe Print", cursive', 'Handwriting'],
];
const SYMBOL_FONT = '"Apple Symbols", "Segoe UI Symbol", sans-serif';
const ICONS = ['★','☆','♥','✓','✗','⚠','⚡','☎','✉','⌂','✂','✈','☕','⚙','♻','❄','☀','☂','♫','➜','☐','☑','✿','☺'];

let uid = 1;
/** @type {Editor} */
const S = { label: '12x40', len: 40, h: 12, border: false, mirror: false, elements: [], sel: null };

const currentHead = () => +control('model', HTMLSelectElement).value;
/** @param {number} head */
const printerFor = head => {
  const model = PRINTERS.find(p => p.head === head);
  if (!model) throw Error('Unknown printer model.');
  return model;
};
// A test roll is temporary. Resizing it must never reflow or save the design.
/** @type {{stock: import('./calibration.js').Stock, head: number, copies: string,
 *   lengthInput: string, heightInput: string, copiesWarningHidden: boolean} | null} */
let pattern = null;
const stock = () => pattern?.stock ?? S;
const labelDef = () => LABELS.find(l => l.id === stock().label) || null;
/** @param {Label} l @param {Model} p */
const fitsPrinter = (l, p) => l.h <= p.maxStock;
// The catalog entry a bare size stands for (older designs, typed sizes). Never guesses a shape or media.
/** @param {number} len @param {number} h */
const matchLabel = (len, h) => LABELS.find(l => l.len === len && l.h === h && !l.shape && !l.media)?.id || null;

// W x H is the printable area in dots; `top` is the unprintable strip above it on the label.
const dims = () => {
  const head = currentHead(), full = Math.round(stock().h * DPMM);
  const H = Math.min(full, head);
  return { W: Math.round(stock().len * DPMM), H, head, full, top: Math.floor((full - H) / 2) };
};

// All geometry here is relative to the printable bitmap. Keep the physical
// limits separate for manual QR moves.
const BORDER = 3;
/** @param {ReturnType<typeof dims>} size @param {Label | null} def @param {number} [margin] */
function regions({ W, H, top, full }, def, margin = DPMM) {
  /** @param {number} x @param {number} y @param {number} w @param {number} h */
  const box = (x, y, w, h) => {
    const x0 = Math.max(0, Math.round(x)), y0 = Math.max(0, Math.round(y - top));
    return { x: x0, y: y0, w: Math.min(W, Math.round(x + w)) - x0, h: Math.min(H, Math.round(y - top + h)) - y0, r: 8 };
  };
  if (def?.panels) {
    // Leave half a millimetre on every side of each face for printer registration.
    const inset = margin ? DPMM / 2 : 0;
    return def.panels.map(([x, y, w, h]) =>
      box(x * DPMM + inset, y * DPMM + inset, w * DPMM - 2 * inset, h * DPMM - 2 * inset));
  }
  if (def && def.circles) {
    const radius = def.circles.d * DPMM / 2;
    const r = margin ? Math.min(radius - margin, H / 2) : radius;
    return def.circles.at.map(cx => ({ x: cx * DPMM - r, y: full / 2 - top - r, w: 2 * r, h: 2 * r, r }));
  }
  const m = Math.min(margin, Math.floor(Math.min(W, H) / 4));
  return [{ x: m, y: m, w: W - 2 * m, h: H - 2 * m, r: 8 }];
}

// Inscribe a box inside the rounded corners (a square for circles), leaving
// the entire stroke clear even for solid images or inverted text.
function areas(safe = true) {
  const size = dims(), def = labelDef(), border = safe && S.border ? BORDER : 0;
  return regions(size, def, safe ? DPMM : 0).map(({ x, y, w, h, r }) => {
    let pad = border + Math.ceil((r - border) * (1 - Math.SQRT1_2));
    // Keep the original inscribed square and head limits for saved QR codes.
    if (!safe) pad = def?.circles ? r - Math.round(r * Math.SQRT1_2) : 0;
    const y0 = Math.max(0, y + pad);
    return { x: x + pad, y: y0, w: w - 2 * pad, h: Math.min(size.H, y + h - pad) - y0 };
  });
}

/** @param {Box} el */
function nearestArea(el) {
  /** @param {Box} a */
  const gap = a => Math.abs(a.x + a.w / 2 - el.x - el.w / 2);
  return areas().reduce((best, a) => gap(a) < gap(best) ? a : best);
}

// Cable labels can copy one face onto the other, so text is only typed once.
// An element belongs to the face its centre is on, and its copy is half the label away.
const mirrored = () => S.mirror && labelDef()?.shape === 'cable';
/** @param {Box} el */
const faceOf = el => el.x + el.w / 2 < dims().W / 2 ? 0 : 1;
/** @param {Box} el */
const copyShift = el => (faceOf(el) ? -1 : 1) * dims().W / 2;

/** @param {Partial<TextElement & {id: number}>} [props] @returns {TextElement & {id: number}} */
function newText(props = {}) {
  const { W, H } = dims();
  return { id: uid++, type: 'text', x: 4, y: 4, w: W - 8, h: H - 8, text: 'Label', font: FONTS[0][0],
           auto: true, size: 32, bold: true, italic: false, align: 'center', invert: false, ...props };
}
const sel = () => S.elements.find(e => e.id === S.sel) || null;

// ============================================================================
//  Rendering (design -> 1-bit bitmap)
// ============================================================================
const design = document.createElement('canvas');
const dctx = context(design, true);
const view = control('view', HTMLCanvasElement);
const vctx = context(view);
const selectionColor = getComputedStyle(view).getPropertyValue('--accent').trim();
let scale = 3, bits = new Uint8Array(), originX = 0, originY = 0;   // origin: printable area inside the preview
/** @type {Map<string, HTMLImageElement>} */
const imgCache = new Map();   // src -> HTMLImageElement

/** @param {TextElement} el @param {number} size */
function fontStr(el, size) { return `${el.italic ? 'italic ' : ''}${el.bold ? 700 : 400} ${size}px ${el.font}`; }
/** @param {string} t */
function resolveTokens(t) {
  return t.replace(/\{date\}/gi, new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }));
}
/** @param {Context} ctx @param {string} text @param {number} maxW */
function wrapLines(ctx, text, maxW) {
  const out = [];
  for (const para of text.split('\n')) {
    const words = para.split(/ +/);
    let line = '';
    for (const w of words) {
      const t = line ? line + ' ' + w : w;
      if (line && ctx.measureText(t).width > maxW) { out.push(line); line = w; } else line = t;
    }
    out.push(line);
  }
  return out;
}
const LH = 1.12;
/** @param {number} height @param {number} size @param {number} count @param {number} index */
const lineY = (height, size, count, index) => height / 2 + (index + .5 - count / 2) * size * LH + size * .04;
/** @param {TextElement} el */
function layoutText(el) {
  // Fit inside the intersection without moving or rewriting the saved box.
  // Manual sizing, and boxes moved entirely outside the guides, stay free.
  if (el.auto) {
    const a = nearestArea(el);
    const x = Math.max(a.x, el.x), y = Math.max(a.y, el.y);
    const w = Math.min(a.x + a.w, el.x + el.w) - x, h = Math.min(a.y + a.h, el.y + el.h) - y;
    if (w > 0 && h > 0) el = { ...el, x, y, w, h };
  }
  const text = resolveTokens(el.text || '');
  dctx.textBaseline = 'middle';
  dctx.textAlign = el.align;
  const ax = el.align === 'left' ? 0 : el.align === 'right' ? el.w : el.w / 2;
  /** @param {number} size */
  const fits = size => {
    dctx.font = fontStr(el, size);
    const lines = wrapLines(dctx, text, el.w);
    // Advance width excludes overhanging ink. Fit the glyphs at their actual baselines
    // and keep a dot of clearance for rasterization, including inside an inscribed square.
    /** @type {number[]} */
    const xs = [];
    const ok = lines.length * size * LH <= el.h + 1 && lines.every((line, i) => {
      const m = dctx.measureText(line), y = lineY(el.h, size, lines.length, i);
      const left = m.actualBoundingBoxLeft + 1, right = el.w - m.actualBoundingBoxRight - 1;
      xs.push(Math.max(left, Math.min(right, ax)));
      return m.width <= el.w && left <= right &&
        y - m.actualBoundingBoxAscent >= 1 && y + m.actualBoundingBoxDescent <= el.h - 1;
    });
    return { ok, lines, xs };
  };
  if (!el.auto) { dctx.font = fontStr(el, el.size); return { box: el, size: el.size, lines: wrapLines(dctx, text, el.w), ax }; }
  let lo = 4, hi = Math.max(6, Math.floor(el.h / LH) + 2);
  while (lo < hi) { const m = Math.ceil((lo + hi) / 2); if (fits(m).ok) lo = m; else hi = m - 1; }
  const { lines, xs, ok } = fits(lo);
  return { box: el, size: lo, lines, ax, xs: ok ? xs : undefined };
}
/** @param {Context} ctx @param {TextElement} el @param {boolean} [clip] */
function drawText(ctx, el, clip = true) {
  const { size, lines, ax, xs, box } = layoutText(el);
  el = box;
  if (el.invert) { ctx.fillStyle = '#000'; ctx.fillRect(el.x, el.y, el.w, el.h); }
  ctx.fillStyle = el.invert ? '#fff' : '#000';
  ctx.font = fontStr(el, size);
  ctx.textBaseline = 'middle';
  ctx.textAlign = el.align;
  ctx.save();
  if (clip) { ctx.beginPath(); ctx.rect(el.x, el.y, el.w, el.h); ctx.clip(); }
  lines.forEach((l, i) => ctx.fillText(l, el.x + (xs?.[i] ?? ax), el.y + lineY(el.h, size, lines.length, i)));
  ctx.restore();
}
/** @param {Context} ctx @param {QRElement} el */
function drawQR(ctx, el) {
  if (!el.text) return 'Enter a link or text for the QR code.';
  if (/[\uD800-\uDFFF]/u.test(el.text)) return 'The QR text contains an incomplete Unicode character. Replace it and try again.';
  if (el.text.length > 1024) return 'QR content exceeds the limit of 1024 characters. Shorten the text.';
  try {
    // The generator defaults to taking just the low byte of each UTF-16 code unit.
    qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
    const q = qrcode(0, el.ecc || 'M');
    q.addData(el.text);
    q.make();
    const n = q.getModuleCount();
    // Leave a four-module quiet zone on every side, using whole printer dots.
    const ms = Math.floor(Math.min(el.w, el.h) / (n + 8));
    if (ms < 1) return `The QR code needs at least ${n + 8} dots per side. Enlarge it or shorten the text.`;
    const size = ms * n;
    const ox = Math.round(el.x + (el.w - size) / 2), oy = Math.round(el.y + (el.h - size) / 2);
    ctx.fillStyle = '#000';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) ctx.fillRect(ox + c * ms, oy + r * ms, ms, ms);
    return { q, n, ms, x: ox + ctx.getTransform().e, y: oy };
  } catch (e) {
    return 'Cannot encode this QR code. Shorten the text or lower the error correction level.';
  }
}

// Check the final dots, including borders, other elements and mirrored copies.
/** @param {Exclude<ReturnType<typeof drawQR>, string>} code */
function intactQR({ q, n, ms, x, y }) {
  x += raster.dx;
  y += raster.dy;
  const margin = 4 * ms, end = n * ms + margin;
  if (!areas(false).some(a => x - margin >= a.x && y - margin >= a.y &&
      x + end <= a.x + a.w && y + end <= a.y + a.h)) return false;
  const { W } = dims();
  for (let dy = -margin; dy < end; dy++) for (let dx = -margin; dx < end; dx++) {
    const r = Math.floor(dy / ms), c = Math.floor(dx / ms);
    const dark = r >= 0 && r < n && c >= 0 && c < n && q.isDark(r, c);
    if (Boolean(raster.dots[(y + dy) * W + x + dx]) !== dark) return false;
  }
  return true;
}
/** @param {Context} ctx @param {ImageElement} el */
function drawImage(ctx, el) {
  let img = imgCache.get(el.src);
  if (!img) {
    img = new Image(); img.onload = () => render(); img.src = el.src; imgCache.set(el.src, img);
  }
  if (!img.complete || !img.naturalWidth) return;
  const w = Math.max(1, Math.round(el.w)), h = Math.max(1, Math.round(el.h));
  const k = Math.min(w / img.naturalWidth, h / img.naturalHeight);
  const iw = Math.max(1, Math.round(img.naturalWidth * k)), ih = Math.max(1, Math.round(img.naturalHeight * k));
  const tmp = document.createElement('canvas'); tmp.width = iw; tmp.height = ih;
  const t = context(tmp, true);
  t.fillStyle = '#fff'; t.fillRect(0, 0, iw, ih);
  t.drawImage(img, 0, 0, iw, ih);
  const d = t.getImageData(0, 0, iw, ih), p = d.data;
  const g = new Float32Array(iw * ih);
  for (let i = 0; i < g.length; i++) {
    let v = 0.299 * p[i * 4] + 0.587 * p[i * 4 + 1] + 0.114 * p[i * 4 + 2];
    if (el.invert) v = 255 - v;
    g[i] = v;
  }
  const thr = el.threshold;
  for (let y = 0; y < ih; y++) for (let x = 0; x < iw; x++) {
    const i = y * iw + x, old = g[i], nv = old < thr ? 0 : 255;
    g[i] = nv;
    if (el.dither) {
      const err = old - nv;
      if (x + 1 < iw) g[i + 1] += err * 7 / 16;
      if (y + 1 < ih) {
        if (x > 0) g[i + iw - 1] += err * 3 / 16;
        g[i + iw] += err * 5 / 16;
        if (x + 1 < iw) g[i + iw + 1] += err * 1 / 16;
      }
    }
  }
  for (let i = 0; i < g.length; i++) { p[i * 4] = p[i * 4 + 1] = p[i * 4 + 2] = g[i]; p[i * 4 + 3] = 255; }
  t.putImageData(d, 0, 0);
  ctx.drawImage(tmp, Math.round(el.x + (el.w - iw) / 2), Math.round(el.y + (el.h - ih) / 2));
}

/** @param {Context} ctx @param {EditorElement} el @param {boolean} [clip] */
function drawElement(ctx, el, clip) {
  if (el.type === 'text') drawText(ctx, el, clip);
  else if (el.type === 'qr') return drawQR(ctx, el);
  else if (el.type === 'image') drawImage(ctx, el);
  else if (el.type === 'line') { ctx.fillStyle = '#000'; ctx.fillRect(el.x, el.y, el.w, el.h); }
}

let qrEncodingError = '', qrPrintError = '';
/** @type {ReturnType<typeof calibrate>} */
let raster;
/** @type {ReturnType<typeof drawElement>[]} */
let codes = [];
function render() {
  const { W, H } = dims();
  codes = [];
  design.width = W; design.height = H;
  dctx.fillStyle = '#fff'; dctx.fillRect(0, 0, W, H);
  for (const el of pattern ? [] : S.elements) {
    if (!mirrored()) { codes.push(drawElement(dctx, el)); continue; }
    // draw on its own face, then again on the other, each clipped at the fold
    for (const face of [faceOf(el), 1 - faceOf(el)]) {
      dctx.save();
      dctx.beginPath(); dctx.rect(face * W / 2, 0, W / 2, H); dctx.clip();
      if (face !== faceOf(el)) dctx.translate(copyShift(el), 0);
      codes.push(drawElement(dctx, el));
      dctx.restore();
    }
  }
  if (pattern) {
    drawBorder(dctx, 1);
    for (const region of regions(dims(), labelDef())) drawMarks(dctx, region, DPMM);
  } else if (S.border) drawBorder(dctx);

  // Keep the unshifted editor dots for layout and placement.
  const d = dctx.getImageData(0, 0, W, H), p = d.data;
  bits = new Uint8Array(W * H);
  for (let i = 0; i < bits.length; i++) {
    const v = 0.299 * p[i * 4] + 0.587 * p[i * 4 + 1] + 0.114 * p[i * 4 + 2];
    const b = v < 140 ? 1 : 0;
    bits[i] = b;
    p[i * 4] = p[i * 4 + 1] = p[i * 4 + 2] = b ? 24 : 255;
  }
  dctx.putImageData(d, 0, 0);

  updatePrintRaster();
  if (pattern) { syncLabelInfo(); return; }

  // view
  drawPreview();
  for (const el of S.elements) {
    const on = el.id === S.sel;
    vctx.save();
    vctx.translate(originX, originY);
    vctx.setLineDash(on ? [5, 4] : [2, 4]);
    vctx.strokeStyle = selectionColor;
    if (!on) vctx.globalAlpha = .3;
    vctx.lineWidth = on ? 1.5 : 1;
    vctx.strokeRect(el.x * scale + .5, el.y * scale + .5, el.w * scale - 1, el.h * scale - 1);
    if (mirrored()) vctx.strokeRect((el.x + copyShift(el)) * scale + .5, el.y * scale + .5, el.w * scale - 1, el.h * scale - 1);
    if (on) {
      vctx.setLineDash([]); vctx.fillStyle = selectionColor;
      vctx.fillRect((el.x + el.w) * scale - 6, (el.y + el.h) * scale - 6, 12, 12);
    }
    vctx.restore();
  }
  syncLabelInfo();
  scheduleTextWarning();
  save();
}

// Rasterize the outer and inner curves at dot centres. Thresholding an
// antialiased canvas stroke can add asymmetric dots outside a circle.
/** @param {Context} ctx */
function drawBorder(ctx, thickness = BORDER) {
  ctx.fillStyle = '#000';
  for (const { x, y, w, h, r } of regions(dims(), labelDef())) {
    for (let row = 0; row < h; row++) {
      const dy = Math.max(0, r - row - .5, r - (h - row - .5));
      /** @param {number} radius */
      const edge = radius => Math.round(r - Math.sqrt(radius * radius - dy * dy));
      const outer = edge(r);
      if (dy >= r - thickness) {
        ctx.fillRect(x + outer, y + row, w - 2 * outer, 1);
      } else {
        const inner = edge(r - thickness);
        ctx.fillRect(x + outer, y + row, inner - outer, 1);
        ctx.fillRect(x + w - inner, y + row, inner - outer, 1);
      }
    }
  }
}

/** @param {Context} ctx @param {ReturnType<typeof dims>} size @param {Label | null} def @param {number} zoom */
function drawGuides(ctx, size, def, zoom) {
  ctx.save();
  ctx.scale(zoom, zoom);
  ctx.translate(0, size.top);
  ctx.strokeStyle = '#2f5bea'; ctx.lineWidth = 1 / zoom;
  ctx.setLineDash([4 / zoom, 3 / zoom]);
  for (const { x, y, w, h, r } of regions(size, def)) {
    ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.stroke();
  }
  ctx.restore();
}

const stage = control('stage', HTMLElement);
const stackedEditor = () => getComputedStyle(stage).position === 'sticky';

// The physical label (outline, tail, unprintable strips) with the printable bitmap on top. Screen only.
function drawPreview() {
  const { W, H, full, top } = dims(), def = labelDef();
  const PAD = 2, tail = def && def.tail ? def.tail.len * DPMM : 0;
  const flipped = control('orient', HTMLSelectElement).value === 'ccw';
  const inset = 2 * (parseFloat(getComputedStyle(stage).paddingLeft) + PAD);
  const fit = (stage.clientWidth - inset) / (W + tail);
  // Fit the whole label inside the sticky preview, including on short landscape screens.
  scale = stackedEditor() ? Math.min(fit, (stage.clientHeight - inset) / full, 6)
    : fit >= 1 ? Math.min(6, Math.floor(fit), Math.floor(420 / full) || 1) : Math.max(0.25, fit);
  view.width = Math.round((W + tail) * scale) + 2 * PAD;
  view.height = Math.round(full * scale) + 2 * PAD;
  const left = PAD + (flipped ? tail * scale : 0);
  originX = left; originY = PAD + top * scale;

  /** @param {number} x @param {number} y @param {number} w @param {number} h @param {number} r */
  const rr = (x, y, w, h, r) => { const p = new Path2D(); p.roundRect(x, y, w, h, r * scale); return p; };
  /** @param {Path2D} path @param {string} color @param {number[]} [dash] */
  const stroke = (path, color, dash = []) => { vctx.setLineDash(dash); vctx.strokeStyle = color; vctx.lineWidth = 1; vctx.stroke(path); };
  const w = W * scale, h = full * scale;
  vctx.imageSmoothingEnabled = scale < 1;
  vctx.save();
  vctx.translate(left, PAD);

  // die-cut: two flag faces for cable labels, otherwise one rounded rectangle
  const body = new Path2D();
  if (def && def.shape === 'cable') { body.addPath(rr(0, 0, w / 2, h, 16)); body.addPath(rr(w / 2, 0, w / 2, h, 16)); }
  else body.addPath(rr(0, 0, w, h, 12));

  if (tail && def?.tail) {
    const th = def.tail.h * DPMM * scale;
    const path = rr(flipped ? -tail * scale : w - 8 * scale, (h - th) / 2, (tail + 8) * scale, th, 6);
    vctx.fillStyle = '#fff'; vctx.fill(path); stroke(path, '#777');
    vctx.fillStyle = '#999'; vctx.font = '11px system-ui'; vctx.textAlign = 'center'; vctx.textBaseline = 'middle';
    vctx.fillText('tail · not printed', flipped ? -tail * scale / 2 : w + tail * scale / 2, h / 2);
  }

  vctx.save();
  vctx.clip(body);
  vctx.fillStyle = '#dcdcd6'; vctx.fillRect(0, 0, w, h);       // unprintable
  vctx.drawImage(design, 0, top * scale, w, H * scale);
  if (def && def.circles) {                                    // shade the backing around the circles
    const outside = new Path2D(body);
    for (const cx of def.circles.at) {
      const x = cx * DPMM * scale, r = def.circles.d * DPMM * scale / 2;
      outside.moveTo(x + r, h / 2); outside.arc(x, h / 2, r, 0, 2 * Math.PI);
    }
    vctx.fillStyle = 'rgba(190,190,180,.55)'; vctx.fill(outside, 'evenodd');
    for (const cx of def.circles.at) {
      const c = new Path2D(); c.arc(cx * DPMM * scale, h / 2, def.circles.d * DPMM * scale / 2, 0, 2 * Math.PI); stroke(c, '#777');
    }
  }
  vctx.restore();
  stroke(body, '#777');

  if (!pattern || raster.dx || raster.dy) drawGuides(vctx, dims(), def, scale);
  if (def && def.panels) {
    const fold = new Path2D(); fold.moveTo(w / 2, 0); fold.lineTo(w / 2, h);
    vctx.setLineDash([6, 4]); vctx.strokeStyle = '#c23b22'; vctx.lineWidth = 2; vctx.stroke(fold);
  }
  vctx.restore();
}

// ============================================================================
//  Bitmap for the print head (rotate label so it runs along the feed)
// ============================================================================
const offsetX = control('offsetX', HTMLInputElement), offsetY = control('offsetY', HTMLInputElement);
const resetCalibration = control('resetCalibration', HTMLButtonElement);
const offsetError = control('offsetError', HTMLElement);
const zero = { xMm: 0, yMm: 0 };
let calibration = zero;

/** @param {Calibration} value */
function setOffsets(value) {
  calibration = value;
  offsetX.value = String(value.xMm);
  offsetY.value = String(value.yMm);
  offsetError.hidden = true;
  offsetError.textContent = '';
}

const deviceId = () => Printer.connected ? Printer.device?.id : undefined;
const calibrationScope = () => deviceId() ? 'this connected printer' : `the ${printerFor(currentHead()).name} profile`;
function loadCalibration() {
  const id = deviceId(), profile = calibrationKey(currentHead());
  const override = id ? localStorage.getItem(calibrationKey(currentHead(), id)) : null;
  const saved = override ?? localStorage.getItem(profile);
  const initial = currentHead() === 192 ? { xMm: .375, yMm: -.25 } : zero;
  try { setOffsets(saved === null ? initial : parseCalibration(JSON.parse(saved))); }
  catch { setOffsets(zero); }
  control('offsetHint', HTMLElement).textContent =
    `Changes apply to every label on ${calibrationScope()}. Each step moves one dot (0.125 mm). Check Print Preview.`;
}

/** @param {Calibration} offsets */
function storeCalibration(offsets) {
  try { localStorage.setItem(calibrationKey(currentHead(), deviceId()), JSON.stringify(offsets)); }
  catch { throw Error('Unable to save print calibration in this browser.'); }
}

function editCalibration() {
  try {
    const next = parseCalibration({ xMm: offsetX.valueAsNumber, yMm: offsetY.valueAsNumber });
    storeCalibration(next);
    calibration = next;
    offsetError.textContent = '';
  } catch (error) {
    offsetError.textContent = messageOf(error);
  }
  offsetError.hidden = !offsetError.textContent;
  updatePrintRaster();
}
for (const input of [offsetX, offsetY]) {
  Object.assign(input, { min: -LIMIT_MM, max: LIMIT_MM, step: 1 / DPMM });
  input.oninput = editCalibration;
}
resetCalibration.onclick = () => { setOffsets(zero); editCalibration(); };

/** @param {number} count */
const clippingWarning = count => `Print Calibration cuts off ${count} ${count === 1 ? 'dot' : 'dots'} at the printable edge.`;

function updatePrintRaster() {
  raster = calibrate(bits, dims(), labelDef(), calibration);
  if (pattern) {
    // Display the final, shifted dots without shifting the source on the next edit.
    drawDots(dctx, raster.dots);
    drawPreview();
  }
  const notice = control('calibrationWarn', HTMLElement);
  notice.textContent = !offsetError.hidden ? 'Check the offsets under Printer → Print Calibration.' :
    raster.clipped ? clippingWarning(raster.clipped) :
    raster.offFace ? 'Print Calibration places ink outside the label faces.' : '';
  notice.hidden = !notice.textContent;

  // An editable template can preserve overlapping elements, but never a failed encoding.
  qrEncodingError = codes.find(code => typeof code === 'string') || '';
  qrPrintError = qrEncodingError;
  if (!qrPrintError && codes.some(code => code && typeof code !== 'string' && !intactQR(code))) {
    qrPrintError = 'Keep the QR code and its four-module margin inside the label and clear of other elements and borders.' +
      (raster.dx || raster.dy ? ' Check Print Calibration.' : '');
  }
  const warning = control('qrError', HTMLElement);
  warning.textContent = qrPrintError;
  warning.hidden = !qrPrintError;
  syncPrintActions();
}

function printBitmap() {
  if (!offsetError.hidden) throw Error(offsetError.textContent);
  if (qrPrintError) throw Error(qrPrintError);
  const { W, H, head } = dims();
  const ccw = control('orient', HTMLSelectElement).value === 'ccw';
  // Send only the label's width (whole bytes), not the whole head: niimblue does the same.
  const width = Math.min(head, Math.ceil(H / 8) * 8), off = Math.floor((width - H) / 2);
  const rows = [];
  for (let r = 0; r < W; r++) {
    const row = new Uint8Array(width / 8);
    for (let c = 0; c < width; c++) {
      const yy = c - off;
      if (yy < 0 || yy >= H) continue;
      const x = ccw ? W - 1 - r : r;
      const y = ccw ? yy : H - 1 - yy;
      if (raster.dots[y * W + x]) row[c >> 3] |= 0x80 >> (c & 7);
    }
    rows.push(row);
  }
  return { rows, width, head };
}

// ============================================================================
//  Canvas interaction
// ============================================================================
/**
 * @type {null | ({el: EditorElement, sx: number, sy: number} &
 *   ({mode: 'move', ox: number, oy: number, newSelection: boolean} | {mode: 'resize', ow: number, oh: number}))}
 */
let drag = null;
/** @param {PointerEvent} e */
const pointer = e => ({ x: (e.offsetX - originX) / scale, y: (e.offsetY - originY) / scale });
// Topmost element under the pointer, or under its copy on the other face. Thin lines get some slack.
/** @param {number} x @param {number} y */
function hitTest(x, y) {
  return [...S.elements].reverse().find(el => {
    const pad = el.type === 'line' ? 5 / scale : 0;
    /** @param {number} px */
    const at = px => px >= el.x - pad && px <= el.x + el.w + pad && y >= el.y - pad && y <= el.y + el.h + pad;
    return at(x) || (mirrored() && at(x - copyShift(el)));
  });
}
view.addEventListener('pointerdown', e => {
  const { x, y } = pointer(e);
  const s = sel();
  if (s && Math.abs(x - (s.x + s.w)) * scale < 10 && Math.abs(y - (s.y + s.h)) * scale < 10) {
    drag = { mode: 'resize', el: s, sx: x, sy: y, ow: s.w, oh: s.h };
  } else {
    const hit = hitTest(x, y);
    S.sel = hit ? hit.id : null;
    if (hit) drag = { mode: 'move', el: hit, sx: x, sy: y, ox: hit.x, oy: hit.y, newSelection: hit !== s };
    if (hit !== s) buildProps();
  }
  view.setPointerCapture(e.pointerId);
  render();
});
view.addEventListener('pointermove', e => {
  const { x, y } = pointer(e);
  if (!drag) {
    const s = sel();
    const onHandle = s && Math.abs(x - (s.x + s.w)) * scale < 10 && Math.abs(y - (s.y + s.h)) * scale < 10;
    view.style.cursor = onHandle ? 'nwse-resize' : hitTest(x, y) ? 'move' : 'default';
    return;
  }
  const el = drag.el;
  if (drag.mode === 'move') {
    el.x = Math.round(drag.ox + x - drag.sx); el.y = Math.round(drag.oy + y - drag.sy);
  } else if (el.type === 'line') {
    // only the length; thickness is set under Position
    if (drag.oh >= drag.ow) el.h = Math.max(el.w, Math.round(drag.oh + y - drag.sy));
    else el.w = Math.max(el.h, Math.round(drag.ow + x - drag.sx));
  } else {
    el.w = Math.max(8, Math.round(drag.ow + x - drag.sx)); el.h = Math.max(8, Math.round(drag.oh + y - drag.sy));
    if (el.type === 'qr') el.w = el.h = Math.max(el.w, el.h);
  }
  syncGeomInputs(el);
  render();
});
view.addEventListener('pointerup', () => {
  // Taps revisit Properties, but fine-tuning the same item should keep the current scroll position.
  if (drag?.mode === 'move' && (drag.newSelection || (drag.el.x === drag.ox && drag.el.y === drag.oy))) {
    revealProperties();
  }
  drag = null;
});
view.addEventListener('pointercancel', () => { drag = null; });

document.addEventListener('keydown', e => {
  if (pattern || appMenu.matches(':popover-open')) return;
  const tag = document.activeElement?.tagName || '';
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || document.querySelector('dialog[open]')) return;
  if (addedText && (e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
    e.preventDefault(); undoText.click(); return;
  }
  const s = sel(); if (!s) return;
  const step = e.shiftKey ? 8 : 1;
  /** @type {Record<string, number[]>} */
  const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
  if (moves[e.key]) { s.x += moves[e.key][0]; s.y += moves[e.key][1]; syncGeomInputs(s); render(); e.preventDefault(); }
  else if (e.key === 'Delete' || e.key === 'Backspace') { removeSel(); e.preventDefault(); }
});

// ============================================================================
//  Properties panel
// ============================================================================
const geometry = /** @type {const} */ (['x', 'y', 'w', 'h']);
const props = control('props', HTMLElement);
function revealProperties() {
  if (!stackedEditor()) return;
  // Leave the keyboard closed on touch. Tab goes straight to the first editable field.
  const title = control('propertiesTitle', HTMLElement);
  title.focus({ preventScroll: true });
  if (title.getBoundingClientRect().top < textWarn.getBoundingClientRect().bottom) {
    title.scrollIntoView({ block: 'start' });
  } else {
    props.querySelector('textarea, input, button')?.scrollIntoView({ block: 'nearest' });
  }
}
/** @param {Box} el */
function syncGeomInputs(el) {
  for (const k of geometry) {
    const input = props.querySelector(`[data-k="${k}"]`);
    if (input instanceof HTMLInputElement) input.value = String(el[k]);
  }
}
/** @param {string} [restoreFocus] */
function buildProps(restoreFocus) {
  if (pattern) return;
  const el = sel();
  if (addedText && addedText.id !== el?.id) addedText = null;
  undoText.hidden = !addedText;
  if (!el) {
    props.innerHTML = `<p class="empty">Click something on the label to edit it, or add text, an image, a QR code or an icon from the toolbar.</p>`;
    return;
  }
  /** @param {keyof Box} k @param {string} label */
  const num = (k, label) => `<div><label for="prop-${k}">${label}</label><input id="prop-${k}" type="number" data-k="${k}" value="${el[k]}"></div>`;
  let h = '';
  if (el.type === 'text') {
    h += `<label for="prop-text">Text</label><textarea id="prop-text" data-k="text">${escapeHtml(el.text)}</textarea>
      <label for="prop-font">Font</label><select id="prop-font" data-k="font">${FONTS.map(([v, n]) => `<option value='${v}' ${v === el.font ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <label class="check"><input type="checkbox" data-k="auto" ${el.auto ? 'checked' : ''}> Auto-fit size</label>
      ${el.auto ? '' : `<label for="prop-size">Size (dots)</label><input id="prop-size" type="number" data-k="size" min="4" max="200" value="${el.size}">`}
      <span class="field-caption" id="prop-style">Style</span>
      <div class="seg" role="group" aria-labelledby="prop-style">
        <button data-toggle="bold" aria-label="Bold" aria-pressed="${el.bold}" class="${el.bold ? 'on' : ''}" style="font-weight:700">B</button>
        <button data-toggle="italic" aria-label="Italic" aria-pressed="${el.italic}" class="${el.italic ? 'on' : ''}" style="font-style:italic">I</button>
        <button data-toggle="invert" aria-label="White on black" aria-pressed="${el.invert}" class="${el.invert ? 'on' : ''}" title="White on black">◼︎</button>
      </div>
      <span class="field-caption" id="prop-align">Align</span>
      <div class="seg" role="group" aria-labelledby="prop-align">${['left', 'center', 'right'].map(a => `<button data-align="${a}" aria-pressed="${el.align === a}" class="${el.align === a ? 'on' : ''}">${a[0].toUpperCase() + a.slice(1)}</button>`).join('')}</div>`;
  } else if (el.type === 'qr') {
    h += `<label for="prop-text">QR contents (link or text)</label><textarea id="prop-text" data-k="text">${escapeHtml(el.text)}</textarea>
      <label for="prop-ecc">Error correction</label><select id="prop-ecc" data-k="ecc">${['L', 'M', 'Q', 'H'].map(v => `<option ${el.ecc === v ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <p class="muted">The 12 mm label fits short links best. Use L for denser data.</p>`;
  } else if (el.type === 'image') {
    h += `<label for="prop-threshold">Threshold</label><input id="prop-threshold" type="range" min="20" max="235" data-k="threshold" value="${el.threshold}" style="width:100%">
      <label class="check"><input type="checkbox" data-k="dither" ${el.dither ? 'checked' : ''}> Dither (for photos)</label>
      <label class="check"><input type="checkbox" data-k="invert" ${el.invert ? 'checked' : ''}> Invert</label>
      <div style="margin-top:10px"><button id="replaceImg">Replace image…</button></div>`;
  } else if (el.type === 'line') {
    h += `<p class="muted">The shorter side is the line's thickness.</p><button id="turnBtn">Turn 90°</button>`;
  }
  h += `<h2 style="margin-top:20px">Position (dots, 8 per mm)</h2><div class="grid2">${num('x', 'X')}${num('y', 'Y')}${num('w', 'Width')}${num('h', 'Height')}</div>
    <div class="row" style="margin-top:12px">${el.type === 'line' ? '' : '<button id="fillBtn">Fill label</button>'}<button id="frontBtn">Bring to front</button></div>`;
  props.innerHTML = h;
  if (restoreFocus) {
    const target = props.querySelector(restoreFocus);
    if (target instanceof HTMLElement) target.focus();
  }

  props.querySelectorAll('[data-k]').forEach(inp => {
    if (!(inp instanceof HTMLInputElement || inp instanceof HTMLSelectElement || inp instanceof HTMLTextAreaElement)) return;
    inp.addEventListener('input', () => {
      const k = inp.dataset.k;
      if (k === 'x' || k === 'y' || k === 'w' || k === 'h') {
        el[k] = +inp.value;
        if (el.type === 'qr' && (k === 'w' || k === 'h')) {
          el.w = el.h = +inp.value;
          syncGeomInputs(el);
        }
      } else if (k === 'text' && (el.type === 'text' || el.type === 'qr')) {
        el.text = inp.value;
      } else if (el.type === 'text') {
        if (k === 'font') el.font = inp.value;
        if (k === 'size') el.size = +inp.value;
        if (k === 'auto' && inp instanceof HTMLInputElement) {
          el.auto = inp.checked;
          if (!el.auto) el.size = layoutText(el).size;
          buildProps('[data-k=auto]');
        }
      } else if (el.type === 'qr' && k === 'ecc') {
        el.ecc = inp.value;
      } else if (el.type === 'image' && inp instanceof HTMLInputElement) {
        if (k === 'threshold') el.threshold = +inp.value;
        if (k === 'invert' || k === 'dither') el[k] = inp.checked;
      }
      render();
    });
  });
  props.querySelectorAll('[data-toggle]').forEach(b => {
    if (!(b instanceof HTMLButtonElement) || el.type !== 'text') return;
    const k = b.dataset.toggle;
    if (k === 'bold' || k === 'italic' || k === 'invert') {
      b.onclick = () => { el[k] = !el[k]; buildProps(`[data-toggle=${k}]`); render(); };
    }
  });
  props.querySelectorAll('[data-align]').forEach(b => {
    if (!(b instanceof HTMLButtonElement) || el.type !== 'text') return;
    const align = b.dataset.align;
    if (align === 'left' || align === 'center' || align === 'right') {
      b.onclick = () => { el.align = align; buildProps(`[data-align=${align}]`); render(); };
    }
  });
  const rep = document.getElementById('replaceImg');
  if (rep && el.type === 'image') rep.onclick = () => pickImage(src => { el.src = src; render(); });
  const turn = document.getElementById('turnBtn');
  if (turn) turn.onclick = () => {
    const cx = el.x + el.w / 2, cy = el.y + el.h / 2;
    [el.w, el.h] = [el.h, el.w];
    el.x = Math.round(cx - el.w / 2); el.y = Math.round(cy - el.h / 2);
    syncGeomInputs(el); render();
  };
  const fill = document.getElementById('fillBtn');
  if (fill) fill.onclick = () => {
    Object.assign(el, nearestArea(el));
    if (el.type === 'qr') el.w = el.h = Math.min(el.w, el.h);
    syncGeomInputs(el); render();
  };
  control('frontBtn', HTMLButtonElement).onclick = () => {
    S.elements = S.elements.filter(e => e !== el).concat(el); render();
  };
}
/** @param {string} s */
const escapeHtml = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] ?? c));

// ============================================================================
//  Toolbar
// ============================================================================
/** @param {EditorElement} el */
function add(el) { S.elements.push(el); S.sel = el.id; buildProps(); render(); revealProperties(); }
function removeSel() { S.elements = S.elements.filter(e => e.id !== S.sel); S.sel = null; buildProps(); render(); }

// A centred title can have a full-width box. Use its printed dots, not the box,
// but reserve entire QR codes (including margins), images and inverted text.
function freeTextBox() {
  const { W, H } = dims();
  const occupied = bits.slice();
  for (const el of S.elements) {
    if (el.type !== 'qr' && el.type !== 'image' && !(el.type === 'text' && el.invert)) continue;
    const left = Math.max(0, Math.floor(el.x)), right = Math.min(W, Math.ceil(el.x + el.w));
    if (left >= right) continue;
    for (let y = Math.max(0, Math.floor(el.y)); y < Math.min(H, el.y + el.h); y++) {
      occupied.fill(1, y * W + left, y * W + right);
    }
  }

  // Prefer the usual height, then smaller readable rows. Count consecutive
  // blank dots per column and keep the widest run with two dots of clearance.
  const mirror = mirrored(), faces = mirror ? areas().slice(0, 1) : areas();
  for (const h of [48, 32, 24, 16, Math.min(12, faces[0].h)]) {
    /** @type {Box | undefined} */
    let best;
    for (const a of faces) {
      const clear = new Uint16Array(a.w + 4);
      for (let y = a.y - 2; y < a.y + a.h + 2; y++) {
        let run = 0;
        for (let x = 0; x < clear.length; x++) {
          const i = y * W + a.x + x - 2;
          clear[x] = occupied[i] || (mirror && occupied[i + W / 2]) ? 0 : clear[x] + 1;
          run = clear[x] >= h + 4 ? run + 1 : 0;
          const w = run - 4;
          if (w >= 40 && (!best || w > best.w)) best = { x: a.x + x - w - 3, y: y - h - 1, w, h };
        }
      }
    }
    if (best) {
      // Leave a word space beside neighbouring ink when the new box can spare it.
      const inset = Math.min(8, Math.floor((best.w - 40) / 2));
      const area = faces.find(a => best.x >= a.x && best.x < a.x + a.w);
      if (area && best.x > area.x) { best.x += inset; best.w -= inset; }
      if (area && best.x + best.w < area.x + area.w) best.w -= inset;
      return best;
    }
  }
}

const undoText = control('undoText', HTMLButtonElement);
const textFull = control('textFull', HTMLDialogElement);
/** @type {{id: number, previous: number | null} | null} */
let addedText = null;
/** @param {Box} box */
function placeText(box) {
  const el = newText({ text: 'Text', ...box });
  addedText = { id: el.id, previous: S.sel };
  add(el);
}
undoText.onclick = () => {
  if (!addedText) return;
  const { id, previous } = addedText;
  S.elements = S.elements.filter(el => el.id !== id);
  S.sel = previous;
  buildProps(); render();
  control('addText', HTMLButtonElement).focus();
};
control('layerText', HTMLButtonElement).onclick = () => {
  textFull.close();
  const a = areas()[0];
  placeText({ ...a, h: Math.min(a.h, 48) });
};

/** @param {(src:string)=>void} cb */
function pickImage(cb) {
  const fi = control('fileIn', HTMLInputElement);
  fi.value = '';
  fi.onchange = () => {
    const f = fi.files?.[0]; if (!f) return;
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 600 / Math.max(img.width, img.height));    // keep saved designs small
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      const x = context(c); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
      x.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      if (!pattern) cb(c.toDataURL('image/png'));
    };
    img.src = URL.createObjectURL(f);
  };
  fi.click();
}

document.querySelectorAll('[data-add]').forEach(b => {
  if (!(b instanceof HTMLButtonElement)) return;
  b.onclick = () => {
    const a = areas()[0], side = Math.min(a.w, a.h);
    const t = b.dataset.add;
    if (t === 'text') {
      const box = freeTextBox();
      if (box) placeText(box);
      else textFull.showModal();
    }
    if (t === 'line') add({ id: uid++, type: 'line', ...a, x: a.x + Math.round(a.w * 0.7), w: 2 });
    if (t === 'qr') add({ id: uid++, type: 'qr', x: a.x, y: a.y, w: side, h: side, text: 'https://example.com', ecc: 'M' });
    if (t === 'image') pickImage(src => add({ id: uid++, type: 'image', ...a, w: Math.min(a.w, a.h * 1.5), src, threshold: 128, dither: false, invert: false }));
  };
});

const iconMenu = control('iconMenu', HTMLElement);
iconMenu.innerHTML = ICONS.map(i => `<button data-icon="${i}">${i}</button>`).join('');
control('iconBtn', HTMLButtonElement).onclick = e => {
  e.stopPropagation();
  iconMenu.hidden = !iconMenu.hidden;
  if (!iconMenu.hidden) iconMenu.scrollIntoView({ block: 'nearest' });
};
document.addEventListener('click', () => iconMenu.hidden = true);
iconMenu.addEventListener('click', e => {
  const ic = e.target instanceof HTMLElement && e.target.dataset.icon; if (!ic) return;
  const a = areas()[0], side = Math.min(a.w, a.h);
  add(newText({ text: ic + '︎', font: SYMBOL_FONT, bold: false, x: a.x, y: a.y, w: side, h: side }));
});
control('dupBtn', HTMLButtonElement).onclick = () => {
  const s = sel(); if (!s) return;
  const a = nearestArea(s);
  const x = Math.max(a.x, Math.min(s.x + 8, a.x + a.w - s.w));
  const y = Math.max(a.y, Math.min(s.y + 4, a.y + a.h - s.h));
  add({ ...s, id: uid++, x, y });
};
control('delBtn', HTMLButtonElement).onclick = removeSel;
control('clearBtn', HTMLButtonElement).onclick = () => {
  S.elements = []; S.sel = null; freshBlank = !S.border; buildProps(); render();
};

// ============================================================================
//  Label size
// ============================================================================
const presetSel = control('labelPreset', HTMLSelectElement);
const modelSel = control('model', HTMLSelectElement);
const modelWarn = control('modelWarn', HTMLElement);
const lengthInput = control('labelLen', HTMLInputElement), heightInput = control('labelH', HTMLInputElement);
const sizeWarn = control('sizeWarn', HTMLElement);
Object.assign(lengthInput, LENGTH);
Object.assign(heightInput, HEIGHT);

// Leave partial entries in the fields without resizing the canvas or saving an invalid design.
function validSize(focus = false) {
  const len = lengthInput.valueAsNumber, h = heightInput.valueAsNumber;
  const validLen = len >= LENGTH.min && len <= LENGTH.max;
  const validH = h >= HEIGHT.min && h <= HEIGHT.max;
  sizeWarn.hidden = validLen && validH;
  sizeWarn.textContent = sizeWarn.hidden ? '' :
    `Enter a length of ${LENGTH.min}–${LENGTH.max} mm and a height of ${HEIGHT.min}–${HEIGHT.max} mm.`;
  if (focus && !sizeWarn.hidden) (validLen ? heightInput : lengthInput).focus();
  return sizeWarn.hidden;
}
/** @param {Label} l */
const labelSize = l => `${l.h} × ${l.len} mm` + (l.tail ? ` + ${l.tail.len} mm tail` : '');
/** @param {Label} l */
const labelName = l => labelSize(l) +
  [l.media === 'transparent' && 'transparent', l.note].filter(Boolean).map(t => ` · ${t}`).join('');
modelSel.innerHTML = PRINTERS.map(p => `<option value="${p.head}">${p.name} (prints up to ${p.headMm} mm wide)</option>`).join('');
presetSel.innerHTML = PRINTERS.map(p => `<optgroup label="${p.name}">` +
  LABELS.filter(l => fitsPrinter(l, p)).map(l => `<option value="${p.head}:${l.id}">${labelName(l)}</option>`).join('') +
  '</optgroup>').join('') + `<option value="custom">Custom size</option>`;

// Select the current label, under the current printer when that printer lists it.
function syncPicker() {
  const profile = printerFor(currentHead());
  const info = control('modelInfo', HTMLElement);
  const description = `Model: ${profile.name} · prints up to ${profile.headMm} mm wide`;
  if (info.textContent !== description) info.textContent = description;
  for (const group of presetSel.querySelectorAll('optgroup')) {
    group.disabled = Printer.connected && group.label !== profile.name;
  }
  const { label } = stock();
  const values = [...presetSel.options].map(o => o.value);
  presetSel.value = values.find(v => v === `${currentHead()}:${label}`) ||
    values.find(v => v.split(':')[1] === label) || 'custom';
}
function syncLabelInfo() {
  const p = printerFor(currentHead()), def = labelDef(), { h } = stock();
  const warn = control('labelWarn', HTMLElement), note = control('labelNote', HTMLElement);
  warn.textContent = h <= p.headMm ? '' :
    (h > p.maxStock ? `The ${p.name} takes rolls up to ${p.maxStock} mm wide. ` : '') +
    `This label is ${h} mm across but the ${p.name} prints up to ${p.headMm} mm wide, so ${(h - p.headMm) / 2} mm at each shaded edge won't print.`;
  note.textContent = [
    def?.official && `NIIMBOT: ${def.official} · ID ${def.niimbotId}`,
    def?.shape === 'cable' && def.tail && `Keep content inside the two flag faces; they fold together at the red line. The ${def.tail.len} mm tail wraps the cable.`,
  ].filter(Boolean).join('\n');
  control('mirrorRow', HTMLElement).hidden = def?.shape !== 'cable';
  control('mirror', HTMLInputElement).checked = S.mirror;
  warn.hidden = !warn.textContent; note.hidden = !note.textContent;
}
function syncSizeInputs(len = S.len, h = S.h) {
  lengthInput.value = String(len);
  heightInput.value = String(h);
  validSize();
  control('border', HTMLInputElement).checked = S.border;
  syncPicker();
}
/** @param {number|string} head */
function selectPrinter(head) {
  modelSel.value = String(head);
  loadCalibration();
  // A physical connection outlives the temporary roll in Test Pattern.
  if (pattern && Printer.connected) pattern.head = +head;
  if (!pattern || Printer.connected) localStorage.setItem('labeler.model', String(head));
  if (!localStorage.getItem('labeler.protocol')) control('protocol', HTMLSelectElement).value = printerFor(+head).protocol;
  if (sim) showConnection();
}
presetSel.onchange = () => {
  if (printing) { syncPicker(); return; }
  freshBlank = false;
  if (presetSel.value === 'custom') { stock().label = null; buildProps(); render(); return; }
  const [head, id] = presetSel.value.split(':');
  if (Printer.connected && +head !== currentHead()) { syncPicker(); return; }
  if (+head !== currentHead()) selectPrinter(head);
  const l = LABELS.find(l => l.id === id);
  if (!l) return;
  if (!pattern && l.shape === 'cable' && S.label !== l.id) S.mirror = true;
  setSize(l.len, l.h, false, l.id);
};
control('mirror', HTMLInputElement).onchange = () => {
  S.mirror = control('mirror', HTMLInputElement).checked;
  const half = dims().W / 2;
  if (S.mirror) {   // drop second-face elements that the copy would only print over
    const firsts = new Set(S.elements.filter(el => !faceOf(el)).map(el => JSON.stringify({ ...el, id: 0, x: el.x + half })));
    S.elements = S.elements.filter(el => !faceOf(el) || !firsts.has(JSON.stringify({ ...el, id: 0 })));
    if (!sel()) S.sel = null;
  } else {          // keep what was printing: make the copies real
    S.elements = S.elements.flatMap(el => [el, { ...el, id: uid++, x: el.x + copyShift(el) }]);
  }
  buildProps(); render();
};
lengthInput.oninput = heightInput.oninput = () => {
  freshBlank = false;
  if (validSize()) setSize(lengthInput.valueAsNumber, heightInput.valueAsNumber, true);
  else syncPrintActions();
};
control('border', HTMLInputElement).onchange = () => { S.border = control('border', HTMLInputElement).checked; render(); };
modelSel.onchange = () => {
  modelWarn.hidden = true;
  selectPrinter(modelSel.value); syncPicker(); buildProps(); render();
};
control('protocol', HTMLSelectElement).onchange = () => localStorage.setItem('labeler.protocol', control('protocol', HTMLSelectElement).value);
control('orient', HTMLSelectElement).onchange = () => { localStorage.setItem('labeler.orient', control('orient', HTMLSelectElement).value); render(); };

// Only the selected local preset can change editor state.
function setupRollLookup() {
  const form = control('rollForm', HTMLFormElement);
  const code = control('rollCode', HTMLInputElement);
  const result = control('rollResult', HTMLElement);
  const use = control('useRoll', HTMLButtonElement);
  control('rollLookup', HTMLDetailsElement).hidden = false;
  function clearRoll() {
    use.hidden = true;
    use.onclick = null;
    result.textContent = '';
  }
  code.oninput = clearRoll;
  for (const example of form.querySelectorAll('[data-roll]')) {
    if (!(example instanceof HTMLButtonElement)) continue;
    const id = example.dataset.roll;
    if (!id) continue;
    example.onclick = () => {
      code.value = id;
      clearRoll();
      code.focus();
    };
  }
  form.onsubmit = async event => {
    event.preventDefault();
    if (code.readOnly) return;
    code.readOnly = true;
    for (const button of form.querySelectorAll('button')) button.disabled = true;
    clearRoll();
    result.textContent = 'Looking up roll…';
    try {
      const roll = await lookupRoll(code.value);
      // Keep geometry, media settings and printer selection under local control.
      const preset = matchPreset(roll);
      result.textContent = `${roll.name} · ${roll.h} × ${roll.len} mm` +
        (roll.tail ? ` + ${roll.tail} mm tail` : '');
      if (!preset) {
        result.textContent += '. No matching preset. Check the roll before setting a size manually.';
        return;
      }
      use.hidden = false;
      use.onclick = () => {
        const option = `${currentHead()}:${preset.id}`;
        if (![...presetSel.options].some(o => o.value === option)) {
          result.textContent = 'This roll does not fit the selected printer.';
          return;
        }
        presetSel.value = option;
        presetSel.dispatchEvent(new Event('change'));
        use.hidden = true;
        result.textContent = `Selected ${labelName(preset)}.`;
        presetSel.focus();
      };
    } catch (error) {
      result.textContent = messageOf(error);
    } finally {
      code.readOnly = false;
      for (const button of form.querySelectorAll('button')) button.disabled = false;
    }
  };
}

// Detection is scoped to one physical connection. Never cache a tag in the draft.
const detectRoll = control('detectRoll', HTMLButtonElement);
const printerDetails = control('printerDetails', HTMLElement);
const rollMessage = control('detectedRoll', HTMLElement);
const useDetectedRoll = control('useDetectedRoll', HTMLButtonElement);
const lookupDetectedRoll = control('lookupDetectedRoll', HTMLButtonElement);
const confirmRoll = control('confirmRoll', HTMLButtonElement);
const supportsDetection = () => Printer.connected && detectPrinterModel(Printer.device?.name)?.head === 192;
const stockKey = () => JSON.stringify([currentHead(), stock().label, stock().len, stock().h, !!pattern]);
/** @type {import('./roll-detection.js').Tag | null} */
let tag = null;
/** @type {Label | undefined} */
let detected;
let reading = false, generation = 0, readIssue = '', confirmed = '', freshBlank = false;
const mismatch = () => detected && !matchesRoll(detected, stock(), labelDef());
const wrongMedia = () => tag && [1, 5].includes(tag.type) && tag.type !== (labelDef()?.media === 'transparent' ? 5 : 1);
const needsCheck = () => !!readIssue || !detected;
const confirmationKey = () => JSON.stringify([stockKey(), tag, readIssue]);
function rollBlocked() {
  return supportsDetection() && (reading || currentHead() !== 192 || !sizeWarn.hidden ||
    mismatch() || wrongMedia() || (needsCheck() && confirmed !== confirmationKey()));
}

// Only report what the connected printer identified. The selected stock may differ.
function loadedRoll() {
  if (!supportsDetection()) return 'Roll detection unavailable';
  if (reading) return 'Checking roll…';
  if (readIssue || !tag) return 'Roll unread';
  if (!detected) return 'Unknown roll';
  const type = detected.shape === 'cable' ? 'Cable flag' : detected.media === 'transparent' ? 'Transparent' : 'Standard';
  return `${type} · ${labelSize(detected)}`;
}

function syncDetection() {
  const panel = control('rollDetection', HTMLElement);
  panel.hidden = !Printer.connected;
  const supported = supportsDetection();
  const locked = reading || printing || connecting;
  detectRoll.hidden = !supported;
  detectRoll.disabled = locked || !supported;
  detectRoll.setAttribute('aria-busy', String(reading));
  const model = detectPrinterModel(Printer.device?.name);
  const details = Printer.connected ? `${model?.name ?? 'Unknown model'} · ${loadedRoll()}` : '';
  if (printerDetails.textContent !== details) printerDetails.textContent = details;
  if (panel.hidden) return;
  useDetectedRoll.disabled = lookupDetectedRoll.disabled = confirmRoll.disabled = locked;
  useDetectedRoll.hidden = !mismatch() || currentHead() !== 192;
  lookupDetectedRoll.hidden = !tag || !!detected;
  confirmRoll.hidden = !supported || !!mismatch() || !!wrongMedia() || !needsCheck() || confirmed === confirmationKey() || !sizeWarn.hidden;
  const def = labelDef();
  const selected = def ? labelName(def) : `${stock().h} × ${stock().len} mm custom`;
  const match = detected ? `${readIssue ? 'Last detected' : 'Detected'} ${labelName(detected)}.` : '';
  const message = !supported ? 'Roll detection unavailable. Choose the size manually.' :
    reading ? 'Checking roll…' :
    currentHead() !== 192 ? 'Choose D101 to match the connected printer.' :
    mismatch() ? `${readIssue} ${match} Selected ${selected}. Match the roll before printing.`.trim() :
    wrongMedia() ? `Detected ${tag?.type === 5 ? 'transparent' : 'gap'} stock. Selected ${selected}. Match the media before printing.` :
    needsCheck() ? (confirmed === confirmationKey() ? `Manually confirmed ${selected}.` :
      `${readIssue || 'Unknown product.'} Check the roll and confirm the selected size.`) : match;
  if (rollMessage.textContent !== message) rollMessage.textContent = message;
  rollMessage.className = rollBlocked() && !reading ? 'warn' : 'muted';
  const progress = control('progress', HTMLElement);
  if (!rollBlocked() && progress.textContent === 'Check the roll under Label.') progress.textContent = '';
}

function clearDetection() {
  generation++;
  reading = false;
  tag = null;
  detected = undefined;
  readIssue = confirmed = '';
  rollMessage.textContent = '';
}

function applyDetected() {
  if (!supportsDetection() || !detected || currentHead() !== 192 || printing || reading) return;
  presetSel.value = `${currentHead()}:${detected.id}`;
  presetSel.dispatchEvent(new Event('change'));
}
useDetectedRoll.onclick = applyDetected;
confirmRoll.onclick = () => {
  if (reading || printing || mismatch() || wrongMedia() || !validSize(true)) return;
  confirmed = confirmationKey();
  syncPrintActions();
};

/** @param {'detect'|'lookup'|'preflight'} action */
async function checkRoll(action) {
  if (!supportsDetection() || reading || (printing && action !== 'preflight')) return false;
  const token = ++generation, before = stockKey(), device = Printer.device;
  reading = true;
  if (action !== 'preflight') confirmed = '';
  syncPrintActions();
  try {
    if (action === 'lookup') {
      if (!tag) return false;
      const product = await lookupBarcode(tag.barcode);
      if (token !== generation) return false;
      detected = identifyRoll(tag, product);
      readIssue = detected ? '' : 'No matching preset.';
    } else {
      const reply = await Printer.tx(26, [1], 27, 5500);
      if (token !== generation || !Printer.connected || device !== Printer.device) return false;
      const next = parseRollTag(reply.data);
      if (next) {
        const same = next.barcode === tag?.barcode && next.type === tag.type;
        detected = identifyRoll(next) ?? (same ? detected : undefined);
        if (!same || detected) readIssue = '';
      } else {
        readIssue = 'No roll tag found.';
      }
      tag = next;
    }
  } catch {
    if (token !== generation) return false;
    // A transient failure must not erase evidence of a mismatch.
    readIssue = action === 'lookup' ? 'No verified match from NIIMBOT.' : 'Could not read the tag. Try Refresh roll again.';
  } finally {
    if (token === generation) {
      reading = false;
      syncPrintActions();
    }
  }
  if (token !== generation || !Printer.connected || device !== Printer.device) return false;
  if (action !== 'preflight' && detected && !readIssue && currentHead() === 192 &&
      sizeWarn.hidden && before === stockKey() && stock().label !== detected.id) {
    if (matchesRoll(detected, stock(), labelDef())) {
      // An exact custom rectangle needs only a preset ID, never a layout reflow.
      stock().label = detected.id;
      syncPicker(); render();
    } else if (freshBlank && !pattern && !S.elements.length && !S.border) applyDetected();
  }
  const allowed = before === stockKey() && !rollBlocked();
  if (action === 'preflight') confirmed = '';
  return allowed;
}
detectRoll.onclick = async () => {
  if (detectRoll.disabled) return;
  const focused = document.activeElement === detectRoll;
  await checkRoll('detect');
  if (focused && document.activeElement === document.body) detectRoll.focus({ preventScroll: true });
};
lookupDetectedRoll.onclick = () => checkRoll('lookup');

// Preserve a filled layout across size changes, including a single mirrored face.
const frame = () => labelDef()?.panels && !mirrored() ? { x: 0, y: 0, w: dims().W, h: dims().H } : areas()[0];
/** @param {number} len @param {number} h @param {boolean} fromInput @param {string|null} [label] */
function setSize(len, h, fromInput, label = matchLabel(len, h)) {
  if (pattern) {
    pattern.stock = { len, h, label };
    if (fromInput) syncPicker(); else syncSizeInputs(len, h);
    render();
    return;
  }
  const wasMirrored = mirrored();
  if (wasMirrored) for (const el of S.elements) if (faceOf(el)) el.x += copyShift(el);
  const before = frame();
  S.len = len; S.h = h; S.label = label;
  const after = frame();
  // keep elements that were spanning the label spanning the new size
  const axes = /** @type {const} */ ([['x', 'w', 'h'], ['y', 'h', 'w']]);
  for (const el of S.elements) {
    for (const [p, s, other] of axes) {
      const near = el[p] - before[p], far = before[p] + before[s] - el[p] - el[s];
      if (far > 4 || (el.type === 'line' && el[s] < el[other])) continue;
      if (near <= 12) el[p] = after[p] + near;
      el[s] = Math.max(Math.min(8, after[s]), after[p] + after[s] - el[p] - far);
    }
    if (el.type === 'qr') el.w = el.h = Math.min(el.w, el.h);
    if (mirrored() && !wasMirrored) {   // move everything onto the first face
      el.w = Math.min(el.w, after.w);
      el.x = Math.max(after.x, Math.min(el.x, after.x + after.w - el.w));
    }
  }
  if (!fromInput) syncSizeInputs(); else syncPicker();
  buildProps(); render();
}

// ============================================================================
//  Templates & autosave
// ============================================================================
/** @type {Template[]} */
const STARTERS = [
  { name: 'Pantry jar', len: 40, h: 12, border: false, elements: [
    { type: 'text', x: 11, y: 11, w: 298, h: 51, text: 'Flour', bold: true },
    { type: 'text', x: 11, y: 64, w: 298, h: 21, text: '{date}', bold: false } ] },
  { name: 'Big & bold', len: 30, h: 12, border: true, elements: [
    { type: 'text', x: 13, y: 13, w: 214, h: 70, text: 'Label', bold: true } ] },
  { name: 'QR + caption', len: 40, h: 12, border: false, elements: [
    { type: 'qr', x: 11, y: 11, w: 74, h: 74, text: 'https://example.com', ecc: 'M' },
    { type: 'text', x: 102, y: 11, w: 207, h: 74, text: 'Scan me', bold: true, align: 'left' } ] },
  { name: 'Cable flag', label: 'cable-12.5x109', len: 74, h: 12.5, border: false, mirror: true, elements: [
    { type: 'text', x: 14, y: 8, w: 268, h: 84, text: 'ROOM NAME', auto: false, size: 32, bold: false } ] },
  { name: 'Name + phone', label: '12x40', len: 40, h: 12, border: false, elements: [
    { type: 'text', x: 4, y: 6, w: 312, h: 50, text: 'YOUR NAME', auto: false, size: 42, bold: false },
    { type: 'text', x: 4, y: 56, w: 312, h: 32, text: 'YOUR PHONE', auto: false, size: 27, bold: false } ] },
  { name: 'Appliance info', label: '12x40', len: 40, h: 12, border: false, elements: [
    { type: 'text', x: 13, y: 10, w: 89, h: 40, text: 'Brand', font: FONTS[5][0], auto: false, size: 27, align: 'left' },
    { type: 'text', x: 103, y: 12, w: 103, h: 38, text: 'X100 ABC', auto: false, size: 22, bold: false, align: 'left' },
    { type: 'text', x: 13, y: 50, w: 191, h: 36, text: 'SN: EXAMPLE', auto: false, size: 23, bold: false, align: 'left' },
    { type: 'line', x: 207, y: 13, w: 2, h: 70 },
    { type: 'text', x: 212, y: 10, w: 100, h: 76, text: 'Type: XX00\nMFG: MM/YYYY\n000V~00Hz\n0.0 kW 00 A', auto: false, size: 13, bold: false, align: 'left' } ] },
];
/** @returns {Template[]} */
const userTpls = () => JSON.parse(localStorage.getItem('labeler.templates') || '[]');
/** @param {string} name */
function snapshot(name) {
  return { name, label: S.label, len: S.len, h: S.h, border: S.border, mirror: S.mirror, elements: S.elements.map(({ id, ...rest }) => rest) };
}
/** @param {Template} t */
function loadDesign(t) {
  freshBlank = false;
  // Older locally saved designs may have out-of-range dimensions. Keep them editable.
  S.len = Math.min(LENGTH.max, Math.max(LENGTH.min, t.len));
  S.h = Math.min(HEIGHT.max, Math.max(HEIGHT.min, t.h));
  S.border = !!t.border; S.mirror = !!t.mirror; S.sel = null;
  // designs saved before label types have no `label`; a catalog entry whose size changed is custom
  const def = LABELS.find(l => l.id === t.label);
  S.label = t.label === undefined ? matchLabel(t.len, t.h) : def && def.len === t.len && def.h === t.h ? def.id : null;
  S.elements = t.elements.map(e => e.type === 'text' ? newText({ ...e, id: uid++ }) : { ...e, id: uid++ });
  syncSizeInputs(t.len, t.h); buildProps(); render();
}
function listTemplates() {
  const ul = control('tplList', HTMLElement);
  const mine = userTpls();
  ul.innerHTML =
    mine.map((t, i) => `<li data-u="${i}"><span class="name">${escapeHtml(t.name)}</span><span class="tag">${t.len}×${t.h}</span><button class="x" data-del="${i}" title="Delete">✕</button></li>`).join('') +
    STARTERS.map((t, i) => `<li data-s="${i}"><span class="name">${t.name}</span><span class="tag">starter</span></li>`).join('');
  ul.onclick = e => {
    if (!(e.target instanceof HTMLElement)) return;
    const del = e.target.dataset.del;
    if (del !== undefined) {
      const all = userTpls(); all.splice(+del, 1);
      localStorage.setItem('labeler.templates', JSON.stringify(all)); listTemplates(); return;
    }
    const li = e.target.closest('li'); if (!li) return;
    loadDesign(li.dataset.u !== undefined ? userTpls()[+li.dataset.u] : STARTERS[Number(li.dataset.s)]);
  };
}
control('saveTpl', HTMLButtonElement).onclick = () => {
  if (!validSize(true)) return;
  const inp = control('tplName', HTMLInputElement);
  const name = inp.value.trim() || `Label ${new Date().toLocaleString()}`;
  const all = userTpls().filter(t => t.name !== name);
  all.unshift(snapshot(name));
  try { localStorage.setItem('labeler.templates', JSON.stringify(all)); }
  catch (e) { setStatus('Storage full: delete some templates that have images', 'err'); return; }
  inp.value = ''; listTemplates();
};

/** @type {number | undefined} */
let saveTimer;
function save() {
  if (S.elements.length || S.border) freshBlank = false;
  clearTimeout(saveTimer);
  if (!sizeWarn.hidden) return;
  saveTimer = setTimeout(() => { try { localStorage.setItem('labeler.current', JSON.stringify(snapshot('current'))); } catch (e) {} }, 300);
}

// Each preview uses its own connection, separate from the selected printer.
async function newVirtualPrinter() {
  const printer = await createVirtualPrinter('Virtual ' + printerFor(currentHead()).name);
  printer.onDisconnected = onDisconnected;
  return printer;
}

// Keep the raster scan out of pointer moves and rapid typing. Announce only changes
// in clipping state, even when several boxes are cut off or the text keeps changing.
const textWarn = control('textWarn', HTMLElement);
/** @type {number | undefined} */
let textWarnTimer;
function scheduleTextWarning() {
  clearTimeout(textWarnTimer);
  textWarnTimer = setTimeout(() => {
    const text = S.elements.filter(el => el.type === 'text');
    const clipped = text.length > 0 && text.some(clippingTest());
    const message = clipped ? 'Some text is cut off. Check the preview.' : '';
    if (textWarn.textContent !== message) textWarn.textContent = message;
  }, 150);
}

function clippedElements() {
  return S.elements.filter(clippingTest());
}

// Elements that lose ink: past their own box, the printable area or (mirrored) the fold.
/** @returns {(el: EditorElement) => boolean} */
function clippingTest() {
  const { W, H } = dims(), M = 400;
  const c = document.createElement('canvas'); c.width = W + 2 * M; c.height = H + 2 * M;
  const g = context(c, true);
  return el => {
    let x0 = 0, x1 = W, y0 = 0, y1 = H;
    if (mirrored()) { x0 = faceOf(el) * W / 2; x1 = x0 + W / 2; }
    if (el.x >= x1 || el.y >= y1 || el.x + el.w <= x0 || el.y + el.h <= y0) return true;
    if (el.type === 'text') {
      x0 = Math.max(x0, el.x); x1 = Math.min(x1, el.x + el.w); y0 = Math.max(y0, el.y); y1 = Math.min(y1, el.y + el.h);
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.setTransform(1, 0, 0, 1, M, M);
    drawElement(g, el, false);
    const p = g.getImageData(0, 0, c.width, c.height).data;
    for (let i = 0; i < p.length; i += 4) {
      if (0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2] >= 140) continue;
      const x = i / 4 % c.width - M, y = Math.floor(i / 4 / c.width) - M;
      if (x < Math.floor(x0) || x >= Math.ceil(x1) || y < Math.floor(y0) || y >= Math.ceil(y1)) return true;
    }
    return false;
  };
}

// Capture the stock and clipping checks alongside the bitmap, before any asynchronous writes.
function inspectionSettings() {
  const clipped = pattern ? [] : clippedElements().map(el => {
    if (el.type === 'line') return 'A line';
    if (el.type === 'image') return 'An image';
    return `“${el.text.split('\n')[0].slice(0, 30)}”`;
  });
  return { ...dims(), def: labelDef(), testPattern: !!pattern, flipped: control('orient', HTMLSelectElement).value === 'ccw',
    protocol: control('protocol', HTMLSelectElement).value, clipped, calibration, lostDots: raster.clipped };
}

// Lay the received rows on the label (centred across it, row 0 at the leading end) and list problems.
/** @param {import('./virtual-printer.js').Job} job */
function inspectJob(job, settings = inspectionSettings()) {
  const { W, H, head, full, top, def, flipped } = settings;
  const dots = new Uint8Array(W * full);
  const cols = job.cols;
  const shift = cols >= full ? Math.floor((cols - full) / 2) : -Math.floor((full - cols) / 2);
  let sent = 0, offLabel = 0, offFace = 0;
  job.raster.forEach((row, r) => row && row.forEach((byte, i) => {
    for (let b = 0; b < 8; b++) {
      if (!(byte & 0x80 >> b)) continue;
      sent++;
      let x = r, y = full - 1 - (i * 8 + b - shift);
      if (flipped) { x = W - 1 - x; y = full - 1 - y; }
      if (x < 0 || x >= W || y < 0 || y >= full) { offLabel++; continue; }
      dots[y * W + x] = 1;
      if (!inFace(def, full, x, y)) offFace++;
    }
  }));

  const warnings = [...job.errors];
  if (settings.lostDots) warnings.push(clippingWarning(settings.lostDots));
  const missing = job.raster.filter(r => !r).length;
  if (missing) warnings.push(`${missing} of ${job.raster.length} rows never arrived.`);
  if (job.raster.length !== W) warnings.push(`The job is ${job.raster.length} rows long; this label is ${W}.`);
  if (cols > head) warnings.push(`Rows are ${cols} dots wide but the print head has ${head}.`);
  else if (cols > Math.ceil(H / 8) * 8) warnings.push(`Rows are ${cols} dots wide for a ${H}-dot label. A D101 has printed only part of a job sent that way.`);
  if (!job.ended) warnings.push('The job was never finished.');
  if (!sent) warnings.push('Nothing would print: the label is blank.');
  if (offLabel) warnings.push(`${offLabel} dots miss the label.`);
  if (offFace && def) warnings.push(`${offFace} dots print outside the ${def.shape === 'cable' ? 'flag faces' : 'circles'}.`);
  for (const name of settings.clipped) {
    warnings.push(`${name} is cut off: part of it will not print.`);
  }
  if (full > H) warnings.push(`The label is wider than the print head: ${top / DPMM} mm at each edge stays blank.`);
  return { ...settings, dots, warnings, job };
}

// Draw the printed label on its backing at `k` screen pixels per dot.
/** @param {HTMLCanvasElement} canvas @param {PrintResult} r @param {number} k @param {number} cssPerDot @param {boolean} marks */
function drawResult(canvas, r, k, cssPerDot, marks) {
  const { def, W, full, top, H } = r;
  const tail = def?.tail ? def.tail.len * DPMM : 0, gap = 3 * DPMM, pad = 8;
  const w = (W + tail + 2 * gap), h = full + 2 * pad;
  canvas.width = Math.round(w * k); canvas.height = Math.round(h * k);
  canvas.style.width = `${w * cssPerDot}px`; canvas.style.height = `${h * cssPerDot}px`;
  const g = context(canvas);
  g.scale(k, k);
  g.fillStyle = '#d9cfae'; g.fillRect(0, 0, w, h);                 // backing paper
  const left = gap + (r.flipped ? tail : 0);
  g.translate(left, pad);
  g.fillStyle = '#fff'; g.strokeStyle = '#777'; g.lineWidth = 1;
  /** @param {number} x @param {number} y @param {number} bw @param {number} bh @param {number} rad */
  const box = (x, y, bw, bh, rad) => { g.beginPath(); g.roundRect(x, y, bw, bh, rad); g.fill(); g.stroke(); };
  // neighbouring labels, so the gap between them shows
  if (!tail) for (const x of [-left - 8, W + gap]) box(x, 0, left - gap + 8, full, 12);
  if (tail && def?.tail) {
    const th = def.tail.h * DPMM;
    box(r.flipped ? -tail : W - 8, (full - th) / 2, tail + 8, th, 6);
  }
  if (def?.shape === 'cable') { box(0, 0, W / 2, full, 16); box(W / 2, 0, W / 2, full, 16); }
  else box(0, 0, W, full, 12);

  g.fillStyle = '#000';
  for (let y = 0; y < full; y++) for (let x = 0; x < W; x++) if (r.dots[y * W + x]) g.fillRect(x, y, 1, 1);
  if (!marks) return;
  g.fillStyle = 'rgba(194,59,34,.25)';
  if (top > 0) { g.fillRect(0, 0, W, top); g.fillRect(0, top + H, W, full - top - H); }   // unprintable
  /** @param {number} x @param {number} y @param {number} bw @param {number} bh @param {string} color */
  const dashed = (x, y, bw, bh, color) => { g.setLineDash([4, 3]); g.strokeStyle = color; g.strokeRect(x, y, bw, bh); };
  dashed(.5, top + .5, W - 1, H - 1, '#1f8a4c');
  if (!r.testPattern || r.calibration.xMm || r.calibration.yMm) drawGuides(g, r, def, 1);
  if (def?.circles) for (const cx of def.circles.at) {
    g.setLineDash([]); g.strokeStyle = '#777'; g.beginPath(); g.arc(cx * DPMM, full / 2, def.circles.d * DPMM / 2, 0, 2 * Math.PI); g.stroke();
  }
  if (tail) {
    g.setLineDash([]); g.fillStyle = '#999'; g.font = '14px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('tail · not printed', r.flipped ? -tail / 2 : W + tail / 2, full / 2);
  }
}

/** @type {PrintResult | null} */
let lastResult = null;
const trueScale = () => +control('trueScale', HTMLInputElement).value / 100;
function drawResults() {
  if (!lastResult) return;
  const r = lastResult, mm = 96 / 25.4 * trueScale();   // CSS pixels per mm
  control('ruler', HTMLElement).style.width = `${50 * mm}px`;
  const wide = r.W + (r.def?.tail?.len || 0) * DPMM + 48;
  drawResult(control('bigView', HTMLCanvasElement), r, 4, Math.min(4, 820 / wide), true);
  drawResult(control('trueView', HTMLCanvasElement), r, 3, mm / DPMM, false);
}
/** @param {PrintResult} r */
function showResult(r) {
  lastResult = r;
  const { job } = r;
  control('jobInfo', HTMLElement).textContent =
    `${printerFor(r.head).name} · ${r.protocol} protocol · darkness ${job.density} · ` +
    `${job.labelType === 5 ? 'transparent' : 'gap'} stock · ${job.copies} cop${job.copies > 1 ? 'ies' : 'y'} · ` +
    `${job.raster.length} × ${job.cols} dots in ${job.packets} packets` +
    (r.calibration.xMm || r.calibration.yMm ? ` · X ${r.calibration.xMm} mm, Y ${r.calibration.yMm} mm` : '');
  const list = control('jobWarnings', HTMLElement);
  list.replaceChildren(...(r.warnings.length ? r.warnings : ['No problems found.']).map(t => Object.assign(document.createElement('li'), { textContent: t })));
  list.className = r.warnings.length ? 'warn' : 'muted';
  drawResults();
  const dialog = control('preview', HTMLDialogElement);
  if (!dialog.open) dialog.showModal();
}

// The same steps for a real and a virtual printer.
/** @param {number} copies */
function prepareJob(copies) {
  render();
  const options = {
    density: +control('density', HTMLSelectElement).value, copies: pattern ? 1 : copies,
    protocol: control('protocol', HTMLSelectElement).value,
    labelType: labelDef()?.media === 'transparent' ? 5 : 1,
  };
  return { bitmap: printBitmap(), options };
}
// Use a throwaway connection for previews unless the user selected a virtual printer.
/** @param {number} [copies] @param {Progress} [onProgress] @param {VirtualPrinter | null} [connected] */
async function previewPrint(copies = 1, onProgress, connected = null) {
  const { bitmap, options } = prepareJob(copies);
  const settings = inspectionSettings();
  const printer = connected || await newVirtualPrinter();
  try {
    await printer.printBitmap(bitmap, options, onProgress);
    const result = inspectJob(printer.virtual.job, settings);
    showResult(result);
    return result;
  } finally { if (!connected) printer.disconnect(); }
}

control('trueScale', HTMLInputElement).value = localStorage.getItem('labeler.trueScale') || '100';
control('trueScale', HTMLInputElement).oninput = () => { localStorage.setItem('labeler.trueScale', control('trueScale', HTMLInputElement).value); drawResults(); };
control('closePreview', HTMLButtonElement).onclick = () => control('preview', HTMLDialogElement).close();
/** @param {Context} ctx @param {Uint8Array} dots */
function drawDots(ctx, dots) {
  const img = ctx.createImageData(ctx.canvas.width, ctx.canvas.height);
  for (let i = 0; i < dots.length; i++) {
    img.data.fill(dots[i] ? 0 : 255, i * 4, i * 4 + 3);
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}
control('pngBtn', HTMLButtonElement).onclick = () => {
  if (!lastResult) return;
  const { dots, W, full } = lastResult;
  const c = document.createElement('canvas'); c.width = W; c.height = full;
  drawDots(context(c), dots);
  Object.assign(document.createElement('a'), { href: c.toDataURL('image/png'), download: 'virtual-print.png' }).click();
};

// ============================================================================
//  Connect & print
// ============================================================================
const statusEl = control('status', HTMLElement);
const connection = control('connection', HTMLElement);
const connectBtn = control('connectBtn', HTMLButtonElement);
const virtualBtn = control('virtualBtn', HTMLButtonElement);
const printBtn = control('printBtn', HTMLButtonElement), previewBtn = control('previewBtn', HTMLButtonElement);
const open = control('importTpl', HTMLButtonElement);
const download = control('exportTpl', HTMLButtonElement);
let transferring = false;
/** @type {VirtualPrinter | null} */
let sim = null;   // the connected virtual printer, if any
let connecting = false, printing = false;
/** @param {string} text @param {string} [kind] */
function setStatus(text, kind = '') {
  if (statusEl.textContent !== text) statusEl.textContent = text;
  connection.className = 'pill ' + kind;
}
function showConnection(idle = 'Not connected') {
  if (sim) {
    sim.virtual.name = 'Virtual ' + printerFor(currentHead()).name;
    setStatus(`Connected: ${sim.virtual.name}`, 'busy');
  } else if (Printer.connected) setStatus('Connected', 'ok');
  else setStatus(idle, idle === 'Not connected' ? 'idle' : '');
  connectBtn.textContent = Printer.connected ? 'Disconnect' : 'Connect printer';
  virtualBtn.textContent = sim ? 'Disconnect virtual' : 'Virtual printer';
  virtualBtn.setAttribute('aria-pressed', String(!!sim));
  printBtn.textContent = sim ? 'Print (virtual)' : 'Print';
  control('simBar', HTMLElement).hidden = !sim;
  syncPrintActions();
}
Printer.onDisconnected = onDisconnected;
/** @param {Connection} printer */
function onDisconnected(printer) {
  if (printer === sim) sim = null;
  else if (printer !== Printer) return;   // a preview's throwaway printer
  if (printer === Printer) {
    clearDetection();
    modelWarn.hidden = true;
    syncPicker();
    loadCalibration();
    updatePrintRaster();
  }
  showConnection('Disconnected');
}

/** @param {boolean} virtual */
async function toggleConnection(virtual) {
  if (printing || connecting || (!virtual && !navigator.bluetooth)) return;
  if (virtual && sim) return sim.disconnect();
  if (!virtual && Printer.connected) return Printer.disconnect();
  connecting = true;
  syncPrintActions();
  try {
    (sim || Printer).disconnect();
    setStatus('Connecting…', 'busy');
    if (virtual) sim = await newVirtualPrinter();
    else {
      await Printer.connect();
      clearDetection();
      const detected = detectPrinterModel(Printer.device?.name);
      selectPrinter(detected?.head ?? pattern?.head ?? currentHead());
      modelWarn.hidden = !!detected;
      if (!detected) modelWarn.textContent = `Model not recognized. Using ${printerFor(currentHead()).name}. Check Printer → Troubleshooting → Model.`;
      syncPicker();
      render();
    }
    showConnection();
  } catch (e) {
    if (e instanceof Error && e.name === 'NotFoundError') showConnection();
    else setStatus(messageOf(e), 'err');
  } finally {
    connecting = false;
    syncPrintActions();
  }
  if (!virtual && supportsDetection()) await checkRoll('detect');
}
const connectVirtual = () => toggleConnection(true);
virtualBtn.onclick = connectVirtual;
connectBtn.onclick = () => toggleConnection(false);

const copiesInput = control('copies', HTMLInputElement), copiesWarn = control('copiesWarn', HTMLElement);
copiesInput.oninput = () => { copiesWarn.hidden = validCopies(copiesInput.valueAsNumber); };
const testPattern = control('testPattern', HTMLButtonElement);
const calibrationPanel = control('calibration', HTMLDetailsElement);
const calibrationTitle = control('calibrationTitle', HTMLElement);
// Keep the exit visible even if the user collapses Print Calibration.
calibrationPanel.ontoggle = () => {
  if (pattern && !calibrationPanel.open) calibrationPanel.after(testPattern);
  else calibrationTitle.after(testPattern);
};
testPattern.onclick = () => {
  drag = null;
  if (pattern) {
    const previous = pattern;
    if (currentHead() !== previous.head) selectPrinter(previous.head);
    pattern = null;
    copiesInput.value = previous.copies;
    copiesWarn.hidden = previous.copiesWarningHidden;
    lengthInput.value = previous.lengthInput;
    heightInput.value = previous.heightInput;
    validSize();
    syncPicker();
    if (!calibrationPanel.open) {
      calibrationTitle.after(testPattern);
      calibrationTitle.focus();
    }
  } else {
    clearTimeout(textWarnTimer);
    textWarn.textContent = '';
    pattern = { stock: { label: S.label, len: S.len, h: S.h }, head: currentHead(),
      copies: copiesInput.value, copiesWarningHidden: !!copiesWarn.hidden,
      lengthInput: lengthInput.value, heightInput: heightInput.value };
    copiesInput.value = '1';
    copiesWarn.hidden = true;
  }
  const active = !!pattern;
  testPattern.textContent = active ? 'Back to design' : 'Test Pattern';
  testPattern.setAttribute('aria-pressed', String(active));
  document.body.classList.toggle('testing', active);
  control('templates', HTMLElement).inert = view.inert = active;
  for (const id of ['border', 'mirror']) control(id, HTMLInputElement).disabled = active;
  control('progress', HTMLElement).textContent = '';
  render();
};

/** @param {boolean} preview */
function canSend(preview) {
  if (!preview && rollBlocked()) return false;
  if (pattern && !sizeWarn.hidden) return false;
  if (!preview && Printer.connected && stock().h > printerFor(currentHead()).maxStock) return false;
  if (pattern && !preview && (pattern.stock.h > printerFor(currentHead()).maxStock || raster.clipped || raster.offFace)) return false;
  return !printing && offsetError.hidden && !qrPrintError && (preview || (!connecting && (sim || Printer).connected));
}
function syncPrintActions() {
  open.disabled = download.disabled = transferring || printing || connecting || !!pattern;
  syncDetection();
  testPattern.disabled = printing;
  copiesInput.disabled = printing || !!pattern;
  printBtn.disabled = !canSend(false);
  previewBtn.disabled = !canSend(true);
  connectBtn.disabled = printing || connecting || !navigator.bluetooth;
  virtualBtn.disabled = printing || connecting;
}
/** @param {boolean} active */
function setPrinting(active) {
  printing = active;
  syncPrintActions();
  for (const field of [modelSel, presetSel, lengthInput, heightInput, offsetX, offsetY, resetCalibration,
    control('useRoll', HTMLButtonElement), control('protocol', HTMLSelectElement),
    control('orient', HTMLSelectElement), control('density', HTMLSelectElement)]) field.disabled = active;
  control('tplList', HTMLElement).inert = active;
}
/** @param {boolean} preview */
async function send(preview) {
  if (!canSend(preview)) return;
  const progress = control('progress', HTMLElement);
  progress.textContent = '';
  if (!validSize(true)) return;
  const copies = pattern ? 1 : copiesInput.valueAsNumber;
  copiesWarn.hidden = validCopies(copies);
  if (!copiesWarn.hidden) {
    copiesInput.focus();
    return;
  }
  const simulator = sim;
  const printer = simulator || (preview ? null : Printer);
  setPrinting(true);
  /** @param {number} f */
  const onProgress = f => progress.textContent = `Preparing… ${Math.round(f * 100)}%`;
  try {
    progress.textContent = 'Preparing…';
    if (printer === Printer) {
      const { bitmap, options } = prepareJob(copies);
      if (supportsDetection()) {
        progress.textContent = 'Checking roll…';
        if (!await checkRoll('preflight')) {
          progress.textContent = 'Check the roll under Label.';
          return;
        }
        progress.textContent = 'Preparing…';
      }
      await Printer.printBitmap(bitmap, options, onProgress);
      progress.textContent = `Printed ${copies} label${copies > 1 ? 's' : ''} ✓`;
    } else {
      if (simulator) {
        simulator.virtual.fault = control('fault', HTMLSelectElement).value;
        showConnection();
      }
      await previewPrint(copies, onProgress, simulator);
      progress.textContent = control('virtualDone', HTMLElement).textContent;
    }
  } catch (e) {
    progress.textContent = '';
    // a dropped link otherwise surfaces as a TypeError from the missing characteristic
    const lost = printer && !printer.connected;
    setStatus(lost ? 'The printer disconnected during the print. Reconnect and try again.' : messageOf(e), 'err');
    console.error(e);
  } finally {
    setPrinting(false);
    // Disabling the initiating button during the job clears the dialog's native return focus.
    const dialog = control('preview', HTMLDialogElement);
    if (dialog.open) dialog.addEventListener('close', () => {
      const trigger = preview ? previewBtn : printBtn;
      if (qrPrintError) control('qrError', HTMLElement).focus();
      else (trigger.disabled ? previewBtn : trigger).focus({ preventScroll: true });
    }, { once: true });
  }
}
printBtn.onclick = () => send(false);
previewBtn.onclick = () => send(true);

// ============================================================================
//  Boot
// ============================================================================
if (!navigator.bluetooth) control('btBanner', HTMLElement).hidden = false;
for (const [k, id] of [['labeler.model', 'model'], ['labeler.protocol', 'protocol'], ['labeler.orient', 'orient']]) {
  const v = localStorage.getItem(k); if (v) control(id, HTMLSelectElement).value = v;
}
if (!localStorage.getItem('labeler.protocol')) control('protocol', HTMLSelectElement).value = printerFor(currentHead()).protocol;
loadCalibration();
setupRollLookup();
listTemplates();
const saved = JSON.parse(localStorage.getItem('labeler.current') || 'null');
loadDesign(saved && saved.elements ? saved : STARTERS[0]);   // 12 × 40 for a new label
window.addEventListener('resize', () => {
  render();
  // A software keyboard can shrink the workspace after a field has received focus.
  const active = document.activeElement;
  if (active && props.contains(active) && stackedEditor()) active.scrollIntoView({ block: 'nearest' });
});
document.fonts && document.fonts.ready.then(render);

const catalog = { labels: LABELS, fonts: [...FONTS.map(([font]) => font), SYMBOL_FONT] };
const name = control('tplName', HTMLInputElement);
const appMenu = control('appMenu', HTMLElement);
const menuToggle = control('menuToggle', HTMLButtonElement);
// Close before opening a file picker or focusing an invalid field.
appMenu.addEventListener('click', event => {
  if (event.target instanceof Element && event.target.closest('button:enabled, a')) {
    appMenu.hidePopover();
    menuToggle.focus({ preventScroll: true });
  }
}, true);
const picker = control('templateFile', HTMLInputElement);
const status = control('templateStatus', HTMLElement);
control('dismissNotice', HTMLButtonElement).onclick = () => {
  report('');
  menuToggle.focus({ preventScroll: true });
};

/** @param {string} message @param {boolean} [error] */
function report(message, error = false) {
  status.className = error ? 'warn' : 'muted';
  status.textContent = message;
}
/** @param {()=>Promise<void>} action */
async function transfer(action) {
  if (open.disabled) return;
  transferring = true;
  syncPrintActions();
  report('');
  try { await action(); }
  catch (error) { report(messageOf(error), true); }
  finally { transferring = false; syncPrintActions(); }
}

download.onclick = () => transfer(async () => {
  if (!validSize(true)) return;
  if (!offsetError.hidden) throw Error(offsetError.textContent);
  if (qrEncodingError) throw Error(qrEncodingError);
  const offsets = calibration.xMm || calibration.yMm ? calibration : undefined;
  const file = await writeTemplate(snapshot(name.value.trim() || 'Label'), catalog, offsets);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = 'label-template.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  report(`Exported the current design${offsets ? ' with print offsets' : ''}. Check the file before sharing.`);
});

/** @param {Calibration} offsets */
async function chooseCalibration(offsets) {
  const dialog = control('importCalibration', HTMLDialogElement);
  const apply = control('applyCalibration', HTMLInputElement);
  apply.checked = false;
  dialog.returnValue = '';
  control('importHint', HTMLElement).textContent =
    `This file includes X ${offsets.xMm} mm and Y ${offsets.yMm} mm. Keep your settings or apply these offsets to every label on ${calibrationScope()} in this browser.`;
  dialog.showModal();
  await new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }));
  return dialog.returnValue !== 'import' ? 'cancel' : apply.checked ? 'apply' : 'keep';
}

open.onclick = () => { if (!open.disabled) picker.click(); };
picker.onchange = () => {
  const file = picker.files?.[0];
  picker.value = '';
  if (!file) return;
  transfer(async () => {
    const state = () => JSON.stringify([snapshot(name.value), currentHead(), offsetX.value, offsetY.value]);
    const before = state();
    const target = deviceId();
    const checkUnchanged = () => {
      if (target !== deviceId() || connecting) throw Error('The selected printer changed. Try importing again.');
      if (before !== state() || printing || pattern) {
        throw Error('The design changed or a print is running. Try importing again.');
      }
    };
    const { design, images, calibration } = await readTemplate(file, catalog);
    checkUnchanged();
    if (calibration) {
      const choice = await chooseCalibration(calibration);
      if (choice === 'cancel') { report('Import cancelled.'); return; }
      checkUnchanged();
      if (choice === 'apply') {
        storeCalibration(calibration);
        setOffsets(calibration);
      }
    }
    imgCache.clear();
    images.forEach((image, src) => imgCache.set(src, image));
    loadDesign(design);
    name.value = design.name;
    report('Imported the current design. Save it under a new name to keep a separate copy.');
  });
};

// check.html and the browser round-trip checks use the original script bindings.
// Accessors keep values current when a render or a connection replaces them.
Object.assign(window, {
  PRINTERS, LABELS, FONTS, SYMBOL_FONT, STARTERS, S, design, imgCache, Printer,
  statusEl, virtualBtn, printBtn, presetSel, selectPrinter, loadDesign, snapshot,
  layoutText, clippedElements, render, printBitmap, inspectJob, newVirtualPrinter,
  previewPrint, connectVirtual, send,
});
Object.defineProperties(window, {
  bits: { get: () => bits },
  uid: { get: () => uid },
  sim: { get: () => sim },
  lastResult: { get: () => lastResult },
});
