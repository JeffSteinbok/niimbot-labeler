import { test, expect, connectVirtual } from './labeler.mjs';

test.use({ mockChooser: true });

// Exercise the physical connection path without granting access to Bluetooth.
async function chooseDevice(page, name, fail = false) {
  await page.evaluate(async ({ name, fail }) => {
    const { virtualDevice } = await import('./virtual-printer.js');
    const device = Object.assign(virtualDevice(name), { id: 'mock-device' });
    if (fail) device.gatt.connect = async () => { throw Error('Setup failed'); };
    navigator.bluetooth.requestDevice = async () => device;
  }, { name, fail });
  await page.click('#connectBtn');
  await expect(page.locator('#status')).toHaveText(fail ? 'Setup failed' : 'Connected: ' + name);
}

const draft = page => page.evaluate(() => snapshot('draft'));
const troubleshooting = page => page.getByText('Troubleshooting', { exact: true });

test('Bluetooth switches profile and printable bounds without resizing the draft or accepting another group', async ({ page }) => {
  await page.goto('./');
  const picker = page.locator('#labelPreset');
  await picker.selectOption('192:20x40');
  const before = await draft(page);
  expect(await page.evaluate(() => design.height)).toBe(160);
  await chooseDevice(page, 'NIIMBOT-d110_A1');
  await expect(page.locator('#modelInfo')).toContainText('D11 / D110');
  await expect(page.locator('#protocol')).toHaveValue('v1');
  await expect(page.locator('#offsetX')).toHaveValue('0');
  await expect(page.locator('#labelWarn')).toContainText('up to 15 mm');
  await expect(page.locator('#printBtn')).toBeDisabled();
  await expect(page.locator('#previewBtn')).toBeEnabled();
  expect(await page.evaluate(() => design.height)).toBe(96);
  await expect(picker.locator('optgroup[label="D101"]')).toBeDisabled();
  await picker.evaluate(el => {
    el.value = '192:12x40';
    el.dispatchEvent(new Event('change'));
  });
  expect(await draft(page)).toEqual(before);
  await expect(page.locator('#model')).toHaveValue('96');
  await page.click('#connectBtn');
  await expect(picker.locator('optgroup[label="D101"]')).toBeEnabled();
  await page.reload();
  await expect(page.locator('#model')).toHaveValue('96');
  await expect(page.locator('#protocol')).toHaveValue('v1');
  await expect(page.locator('#printBtn')).toBeDisabled();
  expect(await draft(page)).toEqual(before);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('NIIMBOT-d110_A1');
  await chooseDevice(page, 'D101');
  await expect(page.locator('#protocol')).toHaveValue('v2');
  await expect(page.locator('#offsetX')).toHaveValue('0.375');
  expect(await page.evaluate(() => design.height)).toBe(160);
  await expect(page.locator('#printBtn')).toBeEnabled();
});

test('failed connections leave settings intact and unrecognized names explain the manual fallback on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('./');
  const model = page.locator('#model');
  await expect(model).toBeHidden();
  await page.click('#connectBtn'); // mock chooser cancellation
  await expect(page.locator('#status')).toHaveText('Not connected');
  await chooseDevice(page, 'D11', true);
  await expect(model).toHaveValue('192');
  expect(await page.evaluate(() => localStorage.getItem('labeler.model'))).toBeNull();
  await chooseDevice(page, 'D110M');
  const warning = page.locator('#modelWarn');
  await expect(warning).toContainText('Model not recognized. Using D101');
  await expect(warning).toContainText('Troubleshooting → Model');
  await troubleshooting(page).click();
  await expect(page.getByRole('combobox', { name: 'Model', exact: true })).toBeVisible();
  expect(await page.evaluate(() => ['.workspace', '#modelWarn', '#model'].every(selector => {
    const el = document.querySelector(selector);
    return el.scrollWidth <= el.clientWidth;
  }))).toBe(true);
  await model.selectOption('96');
  await expect(warning).toBeHidden();
  await expect(page.locator('#protocol')).toHaveValue('v1');
  await page.locator('#protocol').selectOption('v2');
  await page.reload();
  await expect(model).toHaveValue('96');
  await chooseDevice(page, 'D11');
  await expect(page.locator('#protocol')).toHaveValue('v2');
  await expect(warning).toBeHidden();
  await connectVirtual(page, 'D11 / D110');
  await expect(page.locator('#protocol')).toHaveValue('v2');
});

test('Back to design keeps a newly connected model and restores unsaved input and copies', async ({ page }) => {
  await page.goto('./');
  await page.locator('#copies').fill('3');
  await page.locator('#labelLen').fill('');
  const before = await draft(page);
  await page.click('#calibrationTitle');
  await page.click('#testPattern');
  await page.locator('#labelPreset').selectOption('192:14x40');
  await chooseDevice(page, 'D11-001');
  await page.click('#testPattern');
  await expect(page.locator('#model')).toHaveValue('96');
  await expect(page.locator('#labelPreset')).toHaveValue('96:12x40');
  await expect(page.locator('#labelLen')).toHaveValue('');
  await expect(page.locator('#copies')).toHaveValue('3');
  expect(await draft(page)).toEqual(before);
  expect(await page.evaluate(() => localStorage.getItem('labeler.model'))).toBe('96');
});
