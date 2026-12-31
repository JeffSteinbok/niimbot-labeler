import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, vi } from 'vitest';
import { lookupRoll } from '../roll-lookup.js';

// Recorded public roll responses, reduced to size, product ID and display fields.
// No network access, image URLs, tracking fields or printer data in these tests.
const fixture = code => JSON.parse(readFileSync(new URL(`./fixtures/roll-${code}.json`, import.meta.url), 'utf8'));
const reply = value => async () => Response.json(value);

test('the request only sends the roll ID and reads the standard roll', async () => {
  const roll = await lookupRoll('1000168', async (url, init) => {
    assert.equal(url, 'https://print.niimbot.com/api/template/getCloudTemplateByOneCode');
    assert.equal(init.method, 'POST');
    assert.equal(init.credentials, 'omit');
    assert.equal(init.referrerPolicy, 'no-referrer');
    assert.equal(init.redirect, 'error');
    assert.deepEqual(init.headers, {
      'Content-Type': 'application/json', 'niimbot-user-agent': 'AppVersionName/999.0.0',
    });
    assert.deepEqual(JSON.parse(init.body), { oneCode: '1000168' });
    return Response.json(fixture('1000168'));
  });
  assert.deepEqual(roll, {
    oneCode: '1000168', name: 'T12*40-155WHITE', len: 40, h: 12, tail: 0, paperType: 1,
  });
});

test('cable tail stays outside the printable area', async () => {
  const roll = await lookupRoll('1001190', reply(fixture('1001190')));
  assert.deepEqual(roll, {
    oneCode: '1001190', name: 'T12.5*74+35-65White INNPRO', len: 74, h: 12.5, tail: 35, paperType: 1,
  });
});

test('invalid IDs never leave the browser', async () => {
  for (const code of ['', '100016', '10001680', '100016x', ' 1000168', 1000168, null]) {
    await assert.rejects(lookupRoll(code, () => assert.fail('unexpected fetch')), /seven-digit/);
  }
});

test('wrong IDs, failed API responses and invalid roll geometry are rejected', async () => {
  const cable = fixture('1001190');
  for (const value of [null, [], {}, { ...cable, code: 0 }, { ...cable, status_code: 0 },
    { ...cable, data: null }, fixture('1000168')]) {
    await assert.rejects(lookupRoll('1001190', reply(value)), /unexpected|No roll/);
  }
  for (const fields of [{ width: '74' }, { width: 201 }, { height: 0 }, { height: null },
    { cableLength: -1 }, { isCable: false }, { profile: {} }, { paperType: '1' },
    { names: [], name: '' }, { names: [{ languageCode: 'en', name: 'x'.repeat(121) }] }]) {
    const data = { ...cable.data, ...fields };
    await assert.rejects(lookupRoll('1001190', reply({ ...cable, data })), /unexpected/);
  }
});

test('network, HTTP and JSON errors give useful messages', async () => {
  await assert.rejects(lookupRoll('1001190', async () => { throw new TypeError('Failed to fetch'); }), /Could not reach/);
  await assert.rejects(lookupRoll('1001190', async () => new Response('', { status: 503 })), /HTTP 503/);
  await assert.rejects(lookupRoll('1001190', async () => new Response('<html>')), /unreadable/);
});

test('a stalled lookup times out', async () => {
  vi.useFakeTimers();
  try {
    const lookup = lookupRoll('1000168', (_, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
    }));
    vi.advanceTimersByTime(10000);
    await assert.rejects(lookup, /too long/);
  } finally {
    vi.useRealTimers();
  }
});
