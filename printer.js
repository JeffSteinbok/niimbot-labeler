// @ts-check
// ============================================================================
//  NIIMBOT BLE protocol
//  Packet: 55 55 | cmd | len | data... | xor(cmd,len,data) | AA AA
// ============================================================================
const SERVICE = 'e7810a71-73ae-499d-8c15-faa9aef0c3f2';
const CHAR    = 'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f';

/**
 * @typedef {{cmd: number, data: number[]}} ResponsePacket
 * @typedef {{accept: (message: ResponsePacket) => boolean, resolve: (message: ResponsePacket) => void, reject: (error: Error) => void}} Waiter
 * @typedef {{rows: Uint8Array[], width: number, head: number}} Bitmap
 * @typedef {{density: number, copies: number, protocol: string, labelType: number}} PrintOptions
 * @typedef {(fraction: number) => void} Progress
 * @typedef {EventTarget & {
 *   properties: {writeWithoutResponse: boolean}, value: DataView | null,
 *   startNotifications(): Promise<unknown>,
 *   writeValueWithoutResponse(bytes: Uint8Array): Promise<unknown>,
 *   writeValueWithResponse(bytes: Uint8Array): Promise<unknown>
 * }} Characteristic
 * @typedef {{getCharacteristic(id: string): Promise<Characteristic>}} Service
 * @typedef {{connected: boolean, connect(): Promise<{getPrimaryService(id: string): Promise<Service>}>, disconnect(): void}} Gatt
 * @typedef {EventTarget & {id?: string, name?: string, gatt: Gatt}} Device
 * @typedef {{requestDevice(options: {filters: ({services: string[]} | {namePrefix: string})[],
 *   optionalServices: string[]}): Promise<Device>}} BluetoothAdapter
 */

/** @param {number} ms */
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** @param {number} copies */
export const validCopies = copies => Number.isInteger(copies) && copies >= 1 && copies <= 99;

export class PrinterConnection {
  /** @type {Device | null} */
  device = null;
  /** @type {Characteristic | null} */
  char = null;
  /** @type {number[]} */
  rx = [];
  /** @type {Waiter[]} */
  waiters = [];
  /** @type {((printer: PrinterConnection) => void) | undefined} */
  onDisconnected;

  get connected() { return !!(this.device && this.device.gatt.connected && this.char); }

  async connect(bluetooth = navigator.bluetooth) {
    if (!bluetooth) throw new Error('Web Bluetooth is unavailable.');
    const device = await bluetooth.requestDevice({
      filters: [{ services: [SERVICE] }, ...['D1', 'd1', 'B', 'NIIMBOT', 'Niimbot', 'niimbot'].map(namePrefix => ({ namePrefix }))],
      optionalServices: [SERVICE],
    });
    // A GATT link alone is not ready to print until it can receive replies.
    let characteristic;
    try {
      const server = await device.gatt.connect();
      const svc = await server.getPrimaryService(SERVICE);
      characteristic = await svc.getCharacteristic(CHAR);
      await characteristic.startNotifications();
      if (!device.gatt.connected) throw new Error('GATT Server is disconnected.');
    } catch (error) {
      device.gatt.disconnect();
      throw error;
    }
    this.device = device;
    this.char = characteristic;
    const receive = () => {
      if (this.char !== characteristic) return;
      const value = characteristic.value;
      if (value) this.onData(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
    };
    characteristic.addEventListener('characteristicvaluechanged', receive);
    device.addEventListener('gattserverdisconnected', () => {
      characteristic.removeEventListener('characteristicvaluechanged', receive);
      if (this.device !== device || this.char !== characteristic) return;
      this.char = null;
      this.rx.length = 0;
      for (const waiter of this.waiters.splice(0)) waiter.reject(new Error('GATT Server is disconnected.'));
      this.onDisconnected?.(this);
    }, { once: true });
    return device.name || 'Printer';
  }

  disconnect() { if (this.device && this.device.gatt.connected) this.device.gatt.disconnect(); }

  /** @param {number} cmd @param {number[]} [data] */
  packet(cmd, data = []) {
    const out = new Uint8Array(data.length + 7);
    out[0] = 0x55; out[1] = 0x55; out[2] = cmd; out[3] = data.length;
    let x = cmd ^ data.length;
    for (let i = 0; i < data.length; i++) { out[4 + i] = data[i]; x ^= data[i]; }
    out[4 + data.length] = x; out[5 + data.length] = 0xAA; out[6 + data.length] = 0xAA;
    return out;
  }

  /** @param {Uint8Array} bytes */
  onData(bytes) {
    this.rx.push(...bytes);
    while (true) {
      let s = 0;
      while (s + 1 < this.rx.length && !(this.rx[s] === 0x55 && this.rx[s + 1] === 0x55)) s++;
      if (s) this.rx.splice(0, s);
      if (this.rx.length < 7) return;
      const len = this.rx[3], total = len + 7;
      if (this.rx.length < total) return;
      const pkt = this.rx.splice(0, total);
      if (pkt.at(-1) !== 0xaa || pkt.at(-2) !== 0xaa || pkt.slice(2, -2).reduce((a, b) => a ^ b)) continue;
      const msg = { cmd: pkt[2], data: pkt.slice(4, 4 + len) };
      const i = this.waiters.findIndex(w => w.accept(msg));
      if (i >= 0) this.waiters.splice(i, 1)[0].resolve(msg);
    }
  }

  /** @param {Uint8Array} bytes */
  async write(bytes) {
    const char = this.char;
    if (!char) throw new Error('GATT Server is disconnected.');
    try {
      if (char.properties.writeWithoutResponse) await char.writeValueWithoutResponse(bytes);
      else await char.writeValueWithResponse(bytes);
    } catch (e) {
      if (this.char !== char) throw e;
      await char.writeValueWithResponse(bytes);
    }
  }

  // Send a command and wait for the matching response code.
  /** @param {number} cmd @param {number[]} data @param {number} respCmd @param {number} [timeout] */
  async tx(cmd, data, respCmd, timeout = 2000) {
    /** @type {Waiter | undefined} */
    let waiter;
    /** @type {number | undefined} */
    let timer;
    /** @type {Promise<ResponsePacket>} */
    const p = new Promise((resolve, reject) => {
      waiter = { accept: m => m.cmd === respCmd || m.cmd === 0xDB || m.cmd === 0x00, resolve, reject };
      this.waiters.push(waiter);
      timer = setTimeout(() => reject(new Error(`Printer did not answer command 0x${cmd.toString(16)}`)), timeout);
    });
    let msg;
    try {
      [msg] = await Promise.all([p, this.write(this.packet(cmd, data))]);
    } finally {
      clearTimeout(timer);
      const i = waiter ? this.waiters.indexOf(waiter) : -1;
      if (i >= 0) this.waiters.splice(i, 1);
      if (respCmd === 27) this.rx.length = 0;
    }
    if (msg.cmd === 0xDB) throw new Error(`Printer reported an error (code ${msg.data[0]}). Is the cover closed and the label roll inserted?`);
    if (msg.cmd === 0x00) throw new Error(`Printer doesn't support command 0x${cmd.toString(16)}. Try the other protocol under Troubleshooting.`);
    return msg;
  }

  // One packet per run of identical rows: 0x84 for blank runs, 0x85 otherwise (as niimbluelib sends them).
  // `head` sets the three per-row black-dot counts, one for each third of the print head.
  /** @param {Uint8Array[]} rows @param {number} head */
  rowPackets(rows, head) {
    const chunk = head / 24, out = [];
    /** @param {Uint8Array} bytes */
    const ones = bytes => bytes.reduce((n, b) => { for (; b; b >>= 1) n += b & 1; return n; }, 0);
    for (let y = 0, n; y < rows.length; y += n) {
      const row = rows[y];
      for (n = 1; n < 255 && y + n < rows.length && rows[y + n].every((b, i) => b === row[i]); n++);
      const pos = [(y >> 8) & 255, y & 255];
      const counts = [0, 1, 2].map(i => ones(row.subarray(i * chunk, (i + 1) * chunk)));
      out.push({ end: y + n, bytes: row.some(b => b)
        ? this.packet(0x85, [...pos, ...counts, n, ...row])
        : this.packet(0x84, [...pos, n]) });
    }
    return out;
  }

  /** @param {Bitmap} bitmap @param {PrintOptions} options @param {Progress} [onProgress] */
  async printBitmap({ rows, width, head }, { density, copies, protocol, labelType }, onProgress) {
    if (!validCopies(copies)) throw RangeError('Copies must be a whole number from 1 to 99.');
    /** @param {number} n */
    const u16 = n => [(n >> 8) & 255, n & 255];
    const height = rows.length;
    await this.tx(0x21, [density], 0x31);            // set density
    await this.tx(0x23, [labelType], 0x33);          // label type: 1 gap, 5 transparent
    if (protocol === 'v2') {
      await this.tx(0x01, [...u16(copies), 0, 0, 0, 0, 0], 0x02);   // start print (7-byte)
      await this.tx(0x03, [1], 0x04);                               // start page
      await this.tx(0x13, [...u16(height), ...u16(width), ...u16(copies)], 0x14);
    } else {
      await this.tx(0x01, [1], 0x02);                // start print
      await this.tx(0x03, [1], 0x04);                // start page
      await this.tx(0x13, [...u16(height), ...u16(width)], 0x14);   // rows, cols
      try { await this.tx(0x15, u16(copies), 0x16, 800); } catch (e) { /* not all firmware has quantity */ }
    }

    for (const p of this.rowPackets(rows, head)) {
      await this.write(p.bytes);
      await sleep(10);        // writes are unacknowledged; sending faster can lose rows
      onProgress && onProgress(p.end / height);
    }

    let ok = false;
    for (let i = 0; i < 40 && !ok; i++) {            // end page
      const r = await this.tx(0xE3, [1], 0xE4);
      ok = r.data[0] !== 0;
      if (!ok) await sleep(60);
    }

    const deadline = Date.now() + 8000 + copies * 4000;   // wait for paper to come out
    while (Date.now() < deadline) {
      try {
        const s = await this.tx(0xA3, [1], 0xB3, 1000);
        const page = (s.data[0] << 8) | s.data[1];
        if (page >= copies) break;
      } catch (e) { break; }
      await sleep(250);
    }

    for (let i = 0; i < 40; i++) {                    // end print
      const r = await this.tx(0xF3, [1], 0xF4);
      if (r.data[0] !== 0) break;
      await sleep(100);
    }
  }
}

export const Printer = new PrinterConnection();
