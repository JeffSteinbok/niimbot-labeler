import { test, expect, chooseStarter, connectVirtual, printVirtual, expectPrint } from './labeler.mjs';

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
    await expect(page.locator('#printBtn')).toBeEnabled();
    await expect(page.locator('#previewBtn')).toBeEnabled();

    if (fault === 'Disconnect mid-print') {
      await expect(page.locator('#simBar')).toBeHidden();
      await connectVirtual(page);
      await page.getByLabel('Simulate').selectOption({ label: 'No problem' });
      await printVirtual(page);
      await expectPrint(page);
    }
  });
}

test('slow replies complete normally', async ({ page }) => {
  await page.getByLabel('Simulate').selectOption({ label: 'Slow replies' });
  await printVirtual(page);
  await expectPrint(page);
});

test('a lost row leaves a gap in the received job and warns in the preview', async ({ page }) => {
  await page.getByLabel('Simulate').selectOption({ label: 'Dropped row packet' });
  await printVirtual(page);
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.locator('#jobWarnings')).toContainText(/\d+ of 320 rows never arrived/);
  await expect(page.locator('#jobWarnings')).not.toContainText('No problems found.');
});
