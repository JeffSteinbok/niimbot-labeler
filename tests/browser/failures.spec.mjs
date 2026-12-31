import { test, expect, chooseStarter, connectVirtual, printVirtual, expectPrint, downloadPrint, expectDefaultD101Print } from './labeler.mjs';

test.beforeEach(async ({ page }) => {
  await chooseStarter(page, 'Name + phone');
  await connectVirtual(page);
});

for (const [fault, message] of [
  ['Lid open', /code 1\b/],
  ['No paper', /code 2\b/],
  ['Low battery', /code 3\b/],
  ['Wrong label', /code 16\b/],
  ['Dropped reply', /did not answer command 0xe3/],
  ['Disconnect mid-print', /disconnected during the print/],
]) {
  test(fault + ' reports the failure without showing a successful print', async ({ page }) => {
    await page.getByLabel('Simulate').selectOption({ label: fault });
    await printVirtual(page);
    await expect(page.locator('#status')).toHaveText(message);
    await expect(page.locator('#progress')).toBeEmpty();
    await expect(page.locator('#preview')).toBeHidden();
    await expect(page.locator('#printBtn')).toBeEnabled({ enabled: fault !== 'Disconnect mid-print' });
    await expect(page.locator('#previewBtn')).toBeEnabled();
    await expect(page.locator('#connectBtn')).toBeDisabled();

    if (fault === 'Disconnect mid-print') {
      await expect(page.locator('#simBar')).toBeHidden();
      await connectVirtual(page);
      await page.getByLabel('Simulate').selectOption({ label: 'No problem' });
      await printVirtual(page);
      await expectPrint(page);
    }
  });
}

test.describe('with a simulated Bluetooth chooser', () => {
  test.use({ mockChooser: true });

  test('connection changes cannot interrupt a send and recover on success and failure', async ({ page }) => {
    const connect = page.locator('#connectBtn'), virtual = page.locator('#virtualBtn');
    await printVirtual(page);
    await expect(page.locator('#progress')).toContainText('Preparing…');
    await expect(connect).toBeDisabled();
    await expect(virtual).toBeDisabled();
    await page.locator('header .gh').focus();
    await page.keyboard.press('Tab');
    await expect(page.locator('#menuToggle')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#importTpl')).toBeDisabled();
    await expect(page.locator('#exportTpl')).toBeDisabled();
    await page.keyboard.press('Escape');
    // Bypass the browser's disabled-button behaviour to exercise the handlers too.
    await connect.dispatchEvent('click');
    await virtual.dispatchEvent('click');
    await expectPrint(page);
    await expect(page.locator('#jobInfo')).toContainText('D101 · v2 protocol');
    await expectDefaultD101Print(page);
    await page.locator('#closePreview').click();
    await expect(page.locator('#status')).toHaveText('Connected: Virtual D101');
    await expect(connect).toBeEnabled();
    await expect(virtual).toBeEnabled();

    await page.getByLabel('Simulate').selectOption({ label: 'No paper' });
    await printVirtual(page);
    await expect(page.locator('#status')).toHaveText(/code 2\b/);
    await expect(connect).toBeEnabled();
    await expect(virtual).toBeEnabled();
    expect(await page.evaluate(() => navigator.bluetooth.requests)).toBe(0);
  });
});

test('a slow print keeps its original stock, profile and full PNG', async ({ page }) => {
  await page.getByLabel('Simulate').selectOption({ label: 'Slow replies' });
  await printVirtual(page);
  await expect(page.locator('#progress')).toContainText('Preparing…');
  for (const id of ['labelPreset', 'labelLen', 'labelH', 'model', 'useRoll', 'protocol', 'orient']) {
    await expect(page.locator('#' + id)).toBeDisabled();
  }
  await page.locator('#labelPreset').evaluate(select => {
    select.value = '96:12x22';
    select.dispatchEvent(new Event('change'));
  });
  await expect(page.locator('#labelPreset')).toHaveValue('192:12x40');
  await expectPrint(page);
  await expect(page.locator('#jobInfo')).toContainText('D101 · v2 protocol');
  const png = await downloadPrint(page);
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([320, 96]);
  await expectDefaultD101Print(page);
  await page.locator('#closePreview').click();
  await expect(page.locator('#labelPreset')).toBeEnabled();
});

test('a lost row leaves a gap in the received job and warns in the preview', async ({ page }) => {
  await page.getByLabel('Simulate').selectOption({ label: 'Dropped row packet' });
  await printVirtual(page);
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.locator('#jobWarnings')).toContainText(/\d+ of 320 rows never arrived/);
  await expect(page.locator('#jobWarnings')).not.toContainText('No problems found.');
});
