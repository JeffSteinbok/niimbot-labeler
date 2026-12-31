import { test, expect, chooseStarter, connectVirtual, printVirtual, expectPrint, downloadPrint, expectDefaultD101Print } from './labeler.mjs';

test('a fresh standard roll shifts the pattern once, hides design warnings and remembers an explicit zero', async ({ page }) => {
  await page.goto('./');
  await page.click('#clearBtn');
  await page.click('#addText');
  await page.fill('#prop-x', '-500');
  await expect(page.locator('#textWarn')).toContainText('cut off');
  await page.click('#calibrationTitle');
  await page.click('#calibration #testPattern');
  await expect(page.locator('#textWarn')).toBeEmpty();
  await page.click('#previewBtn');
  await expectPrint(page);
  await expectDefaultD101Print(page);
  await page.click('#closePreview');
  await page.click('#resetCalibration');
  await page.click('#testPattern');
  await expect(page.locator('#textWarn')).toContainText('cut off');
  await page.reload();
  await expect(page.locator('#offsetX')).toHaveValue('0');
  await expect(page.locator('#offsetY')).toHaveValue('0');
});

test('temporary stock, editing lock, undo and reload preserve the design', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await chooseStarter(page, 'Pantry jar');
  await page.click('#addText');
  await page.fill('#prop-text', 'Sample');
  await page.fill('#copies', '37');
  await page.waitForFunction(() => localStorage.getItem('labeler.current')?.includes('Sample'));
  const state = () => page.evaluate(() => [S, uid, localStorage.getItem('labeler.current'), localStorage.getItem('labeler.templates')]);
  const original = await state();
  const toggle = page.locator('#testPattern');
  await expect(toggle).toBeHidden();
  await page.click('#calibrationTitle');
  await expect(toggle).toHaveAccessibleName('Test Pattern');
  await toggle.press('Enter');
  await expect(toggle).toHaveAccessibleName('Back to design');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#printBtn')).toBeDisabled();
  await expect(page.locator('#preview')).toBeHidden();
  await expect(page.locator('#copies')).toBeDisabled();
  await expect(page.locator('#copies')).toHaveValue('1');
  await expect(page.locator('#clearBtn')).toBeHidden();
  await expect(page.locator('#props')).toBeHidden();
  await expect(page.locator('#border')).toBeDisabled();
  await expect(page.locator('#templates')).toHaveJSProperty('inert', true);
  await page.click('#menuToggle');
  await expect(page.locator('#importTpl')).toBeDisabled();
  await expect(page.locator('#exportTpl')).toBeDisabled();
  await expect(page.getByRole('link', { name: 'Help' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.selectOption('#labelPreset', '96:cable-12.5x109');
  await expect(page.locator('#mirror')).toBeDisabled();
  await page.locator('#stage').click();
  for (const key of ['Delete', 'ArrowRight', 'Control+z']) await page.keyboard.press(key);
  await page.fill('#labelLen', '10');
  await page.fill('#labelH', '4');
  expect(await state()).toEqual(original);
  await page.click('#calibrationTitle');
  await expect(toggle).toBeVisible();
  await toggle.click();
  await expect(page.locator('#calibrationTitle')).toBeFocused();
  await expect(page.locator('#labelPreset')).toHaveValue('192:12x40');
  await expect(page.locator('#copies')).toHaveValue('37');
  await expect(page.locator('#prop-text')).toHaveValue('Sample');
  expect(await state()).toEqual(original);
  await page.click('#undoText');
  await expect(page.locator('#undoText')).toBeHidden();
  await page.waitForFunction(() => !localStorage.getItem('labeler.current')?.includes('Sample'));
  const saved = await page.evaluate(() => snapshot('draft'));
  await page.click('#calibrationTitle');
  await toggle.click();
  await page.selectOption('#labelPreset', '96:round-14x28');
  await page.reload();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#labelPreset')).toHaveValue('192:12x40');
  expect(await page.evaluate(() => snapshot('draft'))).toEqual(saved);
});

for (const [preset, model, protocol, orientation] of [
  ['192:clear-14x25', 'D101', 'v2', 'cw'],
  ['96:cable-12.5x109', 'D11 / D110', 'v1', 'ccw'],
]) {
  test(`pattern preview and one virtual print agree on ${model} ${orientation}`, async ({ page }) => {
    await page.goto('./');
    await page.fill('#copies', '99');
    await page.click('#calibrationTitle');
    await page.click('#testPattern');
    await page.selectOption('#labelPreset', preset);
    await page.fill('#offsetX', '0.25');
    await page.fill('#offsetY', '-0.125');
    const cable = preset.includes('cable');
    const checkPrint = async () => {
      if (!cable) return expectPrint(page);
      await expect(page.locator('#preview')).toBeVisible();
      await expect(page.locator('#jobInfo')).toContainText('1 copy');
      await expect(page.locator('#jobWarnings li')).toHaveText(['The label is wider than the print head: 0.25 mm at each edge stays blank.']);
    };
    await page.getByText('Troubleshooting', { exact: true }).click();
    await page.selectOption('#orient', orientation);
    await page.click('#previewBtn');
    await checkPrint();
    await expect(page.locator('#jobInfo')).toContainText(model + ' · ' + protocol);
    await expect(page.locator('#jobInfo')).toContainText(preset.includes('clear') ? 'transparent' : 'gap');
    const preview = await downloadPrint(page);
    expect(await page.evaluate(() => {
      const { W, H, top, dots } = lastResult;
      const image = design.getContext('2d').getImageData(0, 0, W, H).data;
      return bits.some(Boolean) && bits.every((_, i) => {
        const shifted = i % W >= 2 && i < W * (H - 1) ? bits[i + W - 2] : 0;
        return dots[i + top * W] === shifted && image[4 * i] === (shifted ? 0 : 255);
      });
    })).toBe(true);
    await page.click('#closePreview');
    await connectVirtual(page, model);
    if (cable) {
      await page.fill('#offsetX', '0.625');
      await expect(page.locator('#calibrationWarn')).toContainText('outside the label faces');
      await expect(page.locator('#printBtn')).toBeDisabled();
      await expect(page.locator('#previewBtn')).toBeEnabled();
      await page.fill('#offsetX', '0.25');
    }
    await printVirtual(page);
    await expect(page.locator('#testPattern')).toBeDisabled();
    await expect(page.locator('#offsetX')).toBeDisabled();
    await expect(page.locator('#progress')).toContainText('Preparing');
    await checkPrint();
    expect((await downloadPrint(page)).equals(preview)).toBe(true);
    await page.click('#closePreview');
    await expect(page.locator('#copies')).toBeDisabled();
    await page.click('#testPattern');
    await expect(page.locator('#copies')).toHaveValue('99');
    await expect(page.locator('#copies')).toBeEnabled();
  });
}
