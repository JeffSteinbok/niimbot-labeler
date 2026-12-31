// @ts-check
// NIIMBOT calls the public roll ID "oneCode" in requests and "materialModelSn" in replies.
const endpoint = 'https://print.niimbot.com/api/template/getCloudTemplateByOneCode';

/** @typedef {{ oneCode: string, name: string, len: number, h: number, tail: number, paperType: number }} Roll */

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function record(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** @param {unknown} value @param {string} code @param {boolean} barcode @returns {Roll} */
function readRoll(value, code, barcode) {
  const invalid = new Error('NIIMBOT returned unexpected roll details. Choose a size manually.');
  if (!record(value)) throw invalid;
  if (value.code !== 1 || value.status_code !== 1 || value.data === null) {
    throw new Error('No roll found. Check the ID or choose a size manually.');
  }
  const data = value.data;
  if (!record(data) || !record(data.profile) || !record(data.profile.extrain)) throw invalid;
  const { materialModelSn: oneCode, barcodeCategoryMap } = data.profile.extrain;
  if (typeof oneCode !== 'string' || !/^\d+$/.test(oneCode)) throw invalid;
  if (barcode) {
    if (!record(barcodeCategoryMap) || (barcodeCategoryMap.barcode !== code &&
        !(code === '6972842743787' && barcodeCategoryMap.barcode === '083024188' && oneCode === '10039'))) throw invalid;
  } else if (oneCode !== code) throw invalid;

  // The API's width is along the feed. A cable tail is extra, outside the printable length.
  const { width: len, height: h, isCable, cableLength: tail, paperType } = data;
  if (typeof len !== 'number' || !(len >= 10 && len <= 200) ||
      typeof h !== 'number' || !(h >= 4 && h <= 30) ||
      typeof tail !== 'number' || !(tail >= 0 && tail <= 200) || isCable !== (tail > 0) ||
      typeof paperType !== 'number' || !Number.isSafeInteger(paperType) || paperType < 0) throw invalid;

  const names = /** @type {unknown[]} */ (Array.isArray(data.names) ? data.names : []);
  const english = names.find(n => record(n) && n.languageCode === 'en');
  const name = record(english) && english.name ? english.name : data.name;
  if (typeof name !== 'string' || !name.trim() || name.length > 120 || /[\x00-\x1f\x7f]/.test(name)) throw invalid;
  return { oneCode, name: name.trim(), len, h, tail, paperType };
}

/**
 * Fetch only after an explicit lookup. Never send cookies, printer details or the design.
 * @param {string} oneCode
 * @param {typeof fetch} [request]
 * @returns {Promise<Roll>}
 */
export async function lookupRoll(oneCode, request = fetch) {
  if (typeof oneCode !== 'string' || !/^(?:[0-9]{5}|[0-9]{7})$/.test(oneCode)) {
    throw new Error('Enter a five- or seven-digit NIIMBOT roll ID.');
  }
  return requestRoll(oneCode, request, false);
}

/** @param {string} barcode @param {typeof fetch} [request] */
export async function lookupBarcode(barcode, request = fetch) {
  if (typeof barcode !== 'string' || !/^(?:\d{8,9}|\d{13})$/.test(barcode)) throw Error('Invalid product barcode.');
  return requestRoll(barcode, request, true);
}

/** @param {string} oneCode @param {typeof fetch} request @param {boolean} barcode */
async function requestRoll(oneCode, request, barcode) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await request(endpoint, {
      method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json', 'niimbot-user-agent': 'AppVersionName/999.0.0' },
      body: JSON.stringify({ oneCode }), signal: controller.signal,
    });
    if (!response.ok) throw new Error(`NIIMBOT returned HTTP ${response.status}. Try again later.`);
    const value = /** @type {unknown} */ (await response.json());
    return readRoll(value, oneCode, barcode);
  } catch (error) {
    if (controller.signal.aborted) throw new Error('NIIMBOT took too long to respond. Try again.');
    if (error instanceof TypeError) throw new Error('Could not reach NIIMBOT. Check your connection or choose a size manually.');
    if (error instanceof SyntaxError) throw new Error('NIIMBOT returned an unreadable response. Try again later.');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
