import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Printer, PrinterConnection } from '../printer.js';
import { createVirtualPrinter, virtualDevice } from '../virtual-printer.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

// Exercise the real connection and its timers without waiting for a paper feed.
async function finish(promise) {
  const result = Promise.allSettled([promise]);
  await vi.runAllTimersAsync();
  const [outcome] = await result;
  if (outcome.status === 'rejected') throw outcome.reason;
  return outcome.value;
}

test('packets frame the command, byte count and XOR, including empty commands', () => {
  expect([...Printer.packet(0x21, [3])]).toEqual([0x55, 0x55, 0x21, 1, 3, 0x23, 0xaa, 0xaa]);
  expect([...Printer.packet(0x13)]).toEqual([0x55, 0x55, 0x13, 0, 0x13, 0xaa, 0xaa]);
});

test.each([96, 192])('row runs stop at 255, preserve 16-bit positions and count dots by head third (%i)', head => {
  const blank = new Uint8Array(head / 8);
  const ink = blank.slice();
  ink[0] = 0xc0;
  ink[head / 24] = 0x80;
  ink[ink.length - 1] = 0xff;
  const packets = Printer.rowPackets([...Array(256).fill(blank), ink, ink.slice(), blank], head);
  expect(packets).toEqual([
    { end: 255, bytes: Printer.packet(0x84, [0, 0, 255]) },
    { end: 256, bytes: Printer.packet(0x84, [0, 255, 1]) },
    { end: 258, bytes: Printer.packet(0x85, [1, 0, 2, 1, 8, 2, ...ink]) },
    { end: 259, bytes: Printer.packet(0x84, [1, 2, 1]) },
  ]);
});

test('the receiver resynchronizes, buffers split payloads and matches replies out of order', async () => {
  const p = new PrinterConnection();
  vi.spyOn(p, 'write').mockResolvedValue();
  const density = p.tx(0x21, [2], 0x31);
  const status = p.tx(0xa3, [1], 0xb3);
  const reply = p.packet(0xb3, [0, 1, 100, 100]);
  p.onData(Uint8Array.of(9, 0x55, 0, ...reply.slice(0, 1)));
  p.onData(reply.slice(1, 7));
  p.onData(Uint8Array.of(...reply.slice(7), ...p.packet(0x42), ...p.packet(0x31, [1])));
  await expect(status).resolves.toEqual({ cmd: 0xb3, data: [0, 1, 100, 100] });
  await expect(density).resolves.toEqual({ cmd: 0x31, data: [1] });
  const unsupported = p.tx(0x15, [0, 1], 0x16);
  p.onData(p.packet(0, [0]));
  await expect(unsupported).rejects.toThrow(/support command 0x15/);
});

const bitmap = { head: 96, width: 8, rows: [0, 0, 0xc1, 0x80].map(b => Uint8Array.of(b)) };
const options = { copies: 2, density: 3, labelType: 5, protocol: 'v2' };

test.each(['v1', 'v2'])('%s rejects invalid quantities before writing and sends both limits exactly', async protocol => {
  const p = await finish(createVirtualPrinter('Virtual'));
  const write = vi.spyOn(p, 'write');
  for (const copies of [0, -1, 1.5, 100, NaN, Infinity]) {
    await expect(p.printBitmap(bitmap, { ...options, copies, protocol })).rejects.toThrow(/whole number/);
  }
  expect(write).not.toHaveBeenCalled();
  for (const copies of [1, 99]) {
    write.mockClear();
    await finish(p.printBitmap(bitmap, { ...options, copies, protocol }));
    const commands = write.mock.calls.map(([bytes]) => [bytes[2], ...bytes.slice(4, -3)]);
    if (protocol === 'v1') expect(commands).toContainEqual([0x15, 0, copies]);
    else {
      expect(commands).toContainEqual([1, 0, copies, 0, 0, 0, 0, 0]);
      expect(commands).toContainEqual([0x13, 0, 4, 0, 8, 0, copies]);
    }
    expect(p.virtual.job).toMatchObject({ copies, printed: copies, ended: true, errors: new Set() });
  }
});

test.each(['v1', 'v2'])('%s sends the expected print, page and copy commands and reproduces every row', async protocol => {
  const p = await finish(createVirtualPrinter('Virtual'));
  const write = vi.spyOn(p, 'write');
  const progress = vi.fn();
  await finish(p.printBitmap(bitmap, { ...options, protocol }, progress));
  const commands = write.mock.calls.map(([bytes]) => [bytes[2], ...bytes.slice(4, -3)]);
  const start = protocol === 'v1' ? [
    [1, 1], [3, 1], [0x13, 0, 4, 0, 8], [0x15, 0, 2],
  ] : [
    [1, 0, 2, 0, 0, 0, 0, 0], [3, 1], [0x13, 0, 4, 0, 8, 0, 2],
  ];
  expect(commands.slice(0, 2 + start.length)).toEqual([[0x21, 3], [0x23, 5], ...start]);
  expect(commands.slice(-4)).toEqual([[0xe3, 1], [0xa3, 1], [0xa3, 1], [0xf3, 1]]);
  expect(p.virtual.job).toMatchObject({
    cols: 8, raster: bitmap.rows, printed: 2, copies: 2, density: 3, labelType: 5, ended: true, errors: new Set(),
  });
  expect(progress.mock.calls.flat()).toEqual([0.5, 0.75, 1]);
  expect(Printer.connected).toBe(false);
  p.disconnect();
  expect(p.connected).toBe(false);
});

test('writes fall back to acknowledgements when unacknowledged writes fail or are unavailable', async () => {
  const p = await finish(createVirtualPrinter('Virtual'));
  const fallback = vi.spyOn(p.char, 'writeValueWithResponse');
  const fast = vi.spyOn(p.char, 'writeValueWithoutResponse').mockRejectedValueOnce(new Error('Unsupported'));
  await finish(p.tx(0x21, [3], 0x31));
  p.char.properties.writeWithoutResponse = false;
  await finish(p.tx(0x23, [5], 0x33));
  expect(fast).toHaveBeenCalledTimes(1);
  expect(fallback).toHaveBeenCalledTimes(2);
  expect(p.virtual.job).toMatchObject({ density: 3, labelType: 5 });
});

test('busy firmware gets another end-page and end-print request even without quantity or status support', async () => {
  const p = new PrinterConnection();
  const busy = new Set([0xe3, 0xf3]);
  const tx = vi.spyOn(p, 'tx').mockImplementation(async cmd => {
    if (cmd === 0x15 || cmd === 0xa3) throw Error('Unsupported');
    return { data: [busy.delete(cmd) ? 0 : 1] };
  });
  vi.spyOn(p, 'write').mockResolvedValue();
  await finish(p.printBitmap(bitmap, { ...options, protocol: 'v1' }));
  expect(tx.mock.calls.map(([cmd]) => cmd).slice(-6)).toEqual([0x15, 0xe3, 0xe3, 0xa3, 0xf3, 0xf3]);
});

test.each([
  ['lid', /code 1\b/], ['paper', /code 2\b/], ['battery', /code 3\b/], ['label', /code 16\b/],
  ['noreply', /did not answer command 0xe3/], ['disconnect', /GATT Server is disconnected/i],
])('%s interrupts the job before completion', async (fault, error) => {
  const p = await finish(createVirtualPrinter('Virtual'));
  p.virtual.fault = fault;
  await expect(finish(p.printBitmap(bitmap, options))).rejects.toThrow(error);
  expect(p.virtual.job.ended).toBe(false);
  expect(p.connected).toBe(fault !== 'disconnect');
});

test('a lost run stays blank and the next slow job starts clean', async () => {
  const p = await finish(createVirtualPrinter('Virtual'));
  p.virtual.fault = 'lostrow';
  await finish(p.printBitmap(bitmap, options));
  expect(p.virtual.job.raster).toEqual([null, null, ...bitmap.rows.slice(2)]);
  p.virtual.fault = 'slow';
  await finish(p.printBitmap(bitmap, options));
  expect(p.virtual.job.raster).toEqual(bitmap.rows);
  expect(p.virtual.job.printed).toBe(2);
});

test('a failed notification subscription never exposes a usable printer', async () => {
  const device = virtualDevice('Test');
  const p = new PrinterConnection();
  const server = await finish(device.gatt.connect());
  const service = await server.getPrimaryService();
  const characteristic = await service.getCharacteristic();
  device.gatt.disconnect();
  vi.spyOn(characteristic, 'startNotifications').mockImplementationOnce(async () => {
    expect(p.connected).toBe(false);
    throw Error('Cannot receive replies');
  });
  await expect(finish(p.connect(device.bluetooth))).rejects.toThrow('Cannot receive replies');
  expect(device.gatt.connected).toBe(false);
  expect(p.connected).toBe(false);
  await finish(p.connect(device.bluetooth));
  expect(p.connected).toBe(true);
  p.disconnect();
});

test('reconnecting to the same device receives each reply once', async () => {
  const device = virtualDevice('Reconnect');
  const p = new PrinterConnection();
  await finish(p.connect(device.bluetooth));
  p.disconnect();
  await finish(p.connect(device.bluetooth));
  const receive = vi.spyOn(p, 'onData');
  await finish(p.tx(0x21, [1], 0x31));
  expect(receive).toHaveBeenCalledTimes(1);
  p.disconnect();
});

test('the virtual receiver diagnoses invalid framing, geometry and dot counts', async () => {
  const device = virtualDevice('Test');
  const p = new PrinterConnection();
  expect(await finish(p.connect(device.bluetooth))).toBe('Test');
  const corrupt = p.packet(0x84, [0, 0, 1]);
  corrupt[7] ^= 1;
  await p.write(corrupt);
  await p.write(p.packet(0x13, [0, 1, 0, 16]));
  await p.write(p.packet(0x85, [0, 0, 1, 0, 0, 2, 0xff]));
  expect([...device.job.errors]).toEqual([
    'A packet was malformed.', 'A row of dots does not match the page width.',
    'A row has the wrong black-dot count.', 'Rows were sent past the end of the page.',
  ]);
  p.disconnect();
});

test('timed out, disconnected and failed tag reads leave no waiter or partial private reply', async () => {
  const p = await finish(createVirtualPrinter('D101'));
  p.virtual.fault = 'noreply';
  const read = () => p.tx(26, [1], 27, 5500);
  const pending = read();
  const corrupt = p.packet(27, [0]);
  corrupt[5] ^= 1;
  p.onData(corrupt);
  p.onData(p.packet(27, [1, 2, 3]).slice(0, 6));
  await expect(finish(pending)).rejects.toThrow(/did not answer/);
  expect(p.waiters).toEqual([]);
  expect(p.rx).toEqual([]);
  const aborted = read();
  p.disconnect();
  await expect(aborted).rejects.toThrow(/disconnected/);
  await expect(read()).rejects.toThrow(/disconnected/);
  expect(p.waiters).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
});
