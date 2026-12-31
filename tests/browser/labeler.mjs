import { buffer } from 'node:stream/consumers';
import { test as base, expect } from '@playwright/test';

export { expect };

export const test = base.extend({
  mockChooser: [false, { option: true }],
  page: async ({ page, baseURL, mockChooser }, use) => {
    // Keep each fresh browser context offline outside the selected app directory.
    await page.context().route('**/*', route => {
      const request = route.request();
      return request.method() === 'GET' && request.url().startsWith(baseURL)
        ? route.continue() : route.abort();
    });
    await page.addInitScript(mock => {
      const bluetooth = mock ? {
        requests: 0,
        async requestDevice() {
          this.requests++;
          throw new DOMException('Chooser cancelled', 'NotFoundError');
        },
      } : undefined;
      Object.defineProperty(navigator, 'bluetooth', { value: bluetooth });
    }, mockChooser);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await use(page);
    expect(errors).toEqual([]);
  },
});

export async function chooseStarter(page, name) {
  await page.goto('./');
  await page.locator('#tplList [data-s]').getByText(name, { exact: true }).click();
}

// Use the UI when comparing the raw design coordinates with a packet image.
export async function resetCalibration(page) {
  await page.click('#calibrationTitle');
  await page.click('#resetCalibration');
  await page.click('#calibrationTitle');
}

export async function expectDefaultD101Print(page) {
  // The standard roll starts three dots to the right and two dots up.
  expect(await page.evaluate(() => {
    const { W, H, dots } = lastResult;
    return W === 320 && H === 96 && dots.every((dot, i) => {
      const x = i % W - 3, y = Math.floor(i / W) + 2;
      return dot === (x < 0 || y >= H ? 0 : bits[y * W + x]);
    });
  })).toBe(true);
}

export async function connectVirtual(page, model = 'D101') {
  const summary = page.getByText('Troubleshooting', { exact: true });
  const wasOpen = await summary.evaluate(el => el.parentElement.open);
  if (!wasOpen) await summary.click();
  await page.getByRole('button', { name: 'Virtual printer', exact: true }).click();
  await expect(page.locator('#status')).toHaveText('Connected: Virtual ' + model);
  await expect(page.locator('#simBar')).toBeVisible();
  await expect(page.locator('#virtualBtn')).toHaveAttribute('aria-pressed', 'true');
  if (!wasOpen) await summary.click();
  await expect(page.locator('#connectBtn')).toBeEnabled({ enabled: await page.evaluate(() => !!navigator.bluetooth) });
}

export async function printVirtual(page) {
  await page.getByRole('button', { name: 'Print (virtual)', exact: true }).click();
}

export async function expectPrint(page, copies = 1) {
  await expect(page.getByRole('dialog', { name: 'Print Preview', exact: true })).toBeVisible();
  await expect(page.locator('#progress')).toContainText('No label was printed');
  await expect(page.locator('#jobWarnings')).toHaveText('No problems found.');
  await expect(page.locator('#jobInfo')).toContainText(copies === 1 ? '1 copy' : copies + ' copies');
}

export async function downloadPrint(page) {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PNG' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('virtual-print.png');
  const png = await buffer(await file.createReadStream());
  expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return png;
}
