import { expect, test } from 'vitest';
import { detectPrinterModel } from '../labels.js';

test('matches complete Bluetooth model names and separated serials', () => {
  for (const [name, head] of [
    ['D101', 192], ['d11', 96], ['D110', 96], ['NIIMBOTD101', 192],
    [' Niimbot d110_A12 ', 96], ['niimbot-D11-123456', 96], ['D101:AB-01', 192],
  ]) expect(detectPrinterModel(name)?.head, name).toBe(head);
});

test('unknown, ambiguous and longer names never guess a supported profile', () => {
  for (const name of [
    undefined, null, '', 'NIIMBOT', 'Printer', 'B1', 'D110M', 'D11S', 'D1010', 'XD101',
    'NIIMBOT_D110M_002', 'D11/D110', 'D101 D11', 'D11-D101', 'D110_B1', 'D101_NIIMBOTD110',
  ]) expect(detectPrinterModel(name), name).toBeNull();
});
