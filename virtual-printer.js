// @ts-check
import { Printer, PrinterConnection, sleep } from './printer.js';

/**
 * @typedef {{raster: (Uint8Array | null)[], cols: number, copies: number, density: number,
 *   labelType: number, packets: number, printed: number, ended: boolean, errors: Set<string>}} Job
 */

// ============================================================================
//  Virtual printer: a stand-in Bluetooth device the whole app can talk to
// ============================================================================
// It looks like Web Bluetooth, so Printer.connect and the print code run unchanged, and it answers
// with niimbluelib's response codes. The label is rebuilt from the packets alone, never from the
// design canvas. `device.fault` simulates a failure in the next job.
/** @param {string} name */
export function virtualDevice(name) {
  /** @type {Record<number, number>} */
  const replies = { 0x21: 0x31, 0x23: 0x33, 0x01: 0x02, 0x03: 0x04, 0x13: 0x14, 0x15: 0x16, 0xE3: 0xE4, 0xA3: 0xB3, 0xF3: 0xF4 };
  /** @type {Record<string, number>} */
  const errorCodes = { lid: 0x01, paper: 0x02, battery: 0x03, label: 0x10 };
  /** @param {Uint8Array} bytes */
  const ones = bytes => bytes.reduce((n, b) => { for (; b; b >>= 1) n += b & 1; return n; }, 0);
  /** @returns {Job} */
  const newJob = () => ({ raster: [], cols: 0, copies: 1, density: 0, labelType: 0, packets: 0, printed: 0, ended: false, errors: new Set() });
  let failed = false;

  /** @param {number} cmd @param {number[]} data */
  const notify = (cmd, data) => {
    setTimeout(() => {
      if (!device.gatt.connected) return;
      char.value = new DataView(Printer.packet(cmd, data).buffer);
      char.dispatchEvent(new Event('characteristicvaluechanged'));
    }, device.fault === 'slow' ? 800 : 0);
  };

  /** @param {Uint8Array} bytes */
  const receive = async bytes => {
    if (!device.gatt.connected) throw new Error('GATT Server is disconnected.');
    const cmd = bytes[2], len = bytes[3], d = Array.from(bytes.slice(4, 4 + len));
    if (cmd === 26) {
      if (device.fault !== 'noreply') notify(27, device.rollTag);
      return;
    }
    if (cmd === 0x21) { device.job = newJob(); failed = false; }
    const job = device.job;
    job.packets++;
    if (bytes[0] !== 0x55 || bytes[1] !== 0x55 || bytes.length !== len + 7 || bytes[len + 5] !== 0xAA ||
        bytes[len + 6] !== 0xAA || d.reduce((x, b) => x ^ b, cmd ^ len) !== bytes[len + 4]) {
      job.errors.add('A packet was malformed.');
      return;
    }
    /** @param {number} i */
    const u16 = i => d[i] << 8 | d[i + 1];
    if (cmd === 0x21) job.density = d[0];
    if (cmd === 0x23) job.labelType = d[0];
    if (cmd === 0x01 && d.length === 7) job.copies = u16(0);
    if (cmd === 0x15) job.copies = u16(0);
    if (cmd === 0x13) { job.raster = Array(u16(0)).fill(null); job.cols = u16(2); }
    if (cmd === 0xF3) job.ended = true;
    if (cmd === 0x84 || cmd === 0x85) {
      const pos = u16(0), n = cmd === 0x84 ? d[2] : d[5];
      const row = cmd === 0x84 ? new Uint8Array(job.cols / 8) : Uint8Array.from(d.slice(6));
      if (row.length * 8 !== job.cols) job.errors.add('A row of dots does not match the page width.');
      if (cmd === 0x85 && d[2] + d[3] + d[4] !== ones(row)) job.errors.add('A row has the wrong black-dot count.');
      if (pos + n > job.raster.length) job.errors.add('Rows were sent past the end of the page.');
      const halfway = !failed && pos + n >= job.raster.length * 0.4;
      if (halfway && device.fault === 'disconnect') { failed = true; device.gatt.disconnect(); return; }
      if (halfway && device.fault === 'lostrow') { failed = true; return; }
      for (let r = pos; r < Math.min(pos + n, job.raster.length); r++) job.raster[r] = row;
    }
    if (!replies[cmd]) return;
    if (cmd === 0x01 && errorCodes[device.fault]) return notify(0xDB, [errorCodes[device.fault]]);
    if (cmd === 0xE3 && device.fault === 'noreply') return;
    if (cmd === 0xA3) {   // one more copy comes out each time the app asks
      job.printed = Math.min(job.copies, job.printed + 1);
      return notify(replies[cmd], [job.printed >> 8, job.printed & 255, 100, 100]);
    }
    notify(replies[cmd], [1]);
  };

  /** @type {import('./printer.js').Characteristic} */
  const char = Object.assign(new EventTarget(), {
    value: null,
    properties: { writeWithoutResponse: true }, startNotifications: async () => {},
    writeValueWithoutResponse: receive, writeValueWithResponse: receive,
  });
  /** @type {import("./printer.js").Gatt} */
  const gatt = {
    connected: false,
    async connect() {
      await sleep(300);
      this.connected = true;
      return { getPrimaryService: async () => ({ getCharacteristic: async () => char }) };
    },
    disconnect() {
      if (!this.connected) return;
      this.connected = false;
      device.dispatchEvent(new Event('gattserverdisconnected'));
    },
  };
  const device = Object.assign(new EventTarget(), {
    name, fault: '', job: newJob(), gatt, rollTag: [0],
    bluetooth: { requestDevice: async () => device },
  });
  return device;
}

// A separate connection keeps the real printer and every preview independent.
/** @param {string} name */
export async function createVirtualPrinter(name) {
  const device = virtualDevice(name);
  const printer = Object.assign(new PrinterConnection(), { virtual: device });
  await printer.connect(device.bluetooth);
  return printer;
}
