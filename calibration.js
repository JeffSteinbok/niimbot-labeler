// @ts-check
/** @typedef {{xMm: number, yMm: number}} Calibration */
/** @typedef {{label: string | null, len: number, h: number}} Stock */

export const DPMM = 8;
export const LIMIT_MM = 5;

/** @param {unknown} value @returns {Calibration} */
export function parseCalibration(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !Object.hasOwn(value, 'xMm') || !Object.hasOwn(value, 'yMm') || Object.keys(value).length !== 2) {
    throw Error('Calibration needs exactly xMm and yMm.');
  }
  const { xMm, yMm } = /** @type {Record<string, unknown>} */ (value);
  if (!validOffset(xMm) || !validOffset(yMm)) {
    throw Error(`Enter offsets from −${LIMIT_MM} to ${LIMIT_MM} mm in ${1 / DPMM} mm steps.`);
  }
  return { xMm, yMm };
}

/** @param {unknown} value @returns {value is number} */
function validOffset(value) {
  return typeof value === 'number' && Math.abs(value) <= LIMIT_MM && Number.isInteger(value * DPMM);
}

// The opaque Web Bluetooth ID belongs only in the local storage key.
/** @param {number} head @param {string} [deviceId] */
export function calibrationKey(head, deviceId) {
  return deviceId ? `labeler.calibration.device.${deviceId}` : `labeler.calibration.profile.${head}`;
}

/** @param {import('./labels.js').Label | null} def @param {number} full
 * @param {number} x @param {number} y */
export function inFace(def, full, x, y) {
  if (def?.panels) return def.panels.some(([px, py, pw, ph]) =>
    x >= Math.floor(px * DPMM) && x < Math.ceil((px + pw) * DPMM) && y >= Math.floor(py * DPMM) && y < Math.ceil((py + ph) * DPMM));
  const circles = def?.circles;
  if (circles) return circles.at.some(cx => Math.hypot(x + .5 - cx * DPMM, y + .5 - full / 2) <= circles.d * DPMM / 2);
  return true;
}

// Always translate from the complete upright design, including both cable faces and the border.
/** @param {Uint8Array} source @param {{W:number,H:number,top:number,full:number}} size
 * @param {import('./labels.js').Label | null} def @param {Calibration} offset */
export function calibrate(source, { W, H, top, full }, def, { xMm, yMm }) {
  const dx = xMm * DPMM, dy = yMm * DPMM;
  if (!dx && !dy) return { dots: source, dx, dy, clipped: 0, offFace: 0 };
  const dots = new Uint8Array(source.length);
  let clipped = 0, offFace = 0;
  for (let i = 0; i < source.length; i++) {
    if (!source[i]) continue;
    const x = i % W + dx, y = Math.floor(i / W) + dy;
    if (x < 0 || x >= W || y < 0 || y >= H) { clipped++; continue; }
    dots[y * W + x] = 1;
    if (!inFace(def, full, x, y + top)) offFace++;
  }
  return { dots, dx, dy, clipped, offFace };
}
