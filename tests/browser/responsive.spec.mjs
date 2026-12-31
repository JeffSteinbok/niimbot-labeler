import { test, expect, chooseStarter, connectVirtual, downloadPrint, expectPrint } from './labeler.mjs';

test('Help matches the initial line and a single quarter turn', async ({ page }) => {
  await page.goto('./help.html');
  const lines = page.locator('dt').filter({ hasText: /^Lines$/ }).locator('+ dd');
  await expect(lines).toHaveText(/start vertical.*Turn 90°.*horizontal/);
  await page.goto('./');
  await page.locator('#clearBtn').click();
  await page.locator('[data-add=line]').click();
  const dimensions = () => page.locator('#prop-w, #prop-h').evaluateAll(inputs => inputs.map(i => i.valueAsNumber));
  expect(await dimensions()).toEqual([2, 74]);
  await page.locator('#turnBtn').click();
  expect(await dimensions()).toEqual([74, 2]);
});

async function expectPinnedFrame(page) {
  const { height } = page.viewportSize();
  const header = await page.locator('header').boundingBox();
  const footer = await page.locator('footer').boundingBox();
  expect(header.y).toBe(0);
  expect(footer.y + footer.height).toBe(height);
  expect(await page.locator('html').evaluate(el => el.scrollHeight)).toBe(height);
  for (const selector of ['html', '.workspace']) {
    expect(await page.locator(selector).evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
}

test.describe('stacked editor', () => {
  test.use({ hasTouch: true });
  for (const [width, height] of [[320, 568], [390, 844], [568, 320], [844, 390], [768, 1024]]) {
    test(`grouped tools and keyboard editing with a visible label at ${width} × ${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await chooseStarter(page, 'Pantry jar');
      await connectVirtual(page);
      const edit = page.getByRole('group', { name: 'Edit label' });
      await edit.scrollIntoViewIfNeeded();
      await expect(edit.getByRole('button')).toHaveText(['Duplicate', 'Delete', 'Clear all']);
      const rows = await edit.getByRole('button').evaluateAll(buttons => buttons.map(b => b.offsetTop));
      expect(new Set(rows).size).toBe(1);
      await expect(edit).toBeInViewport({ ratio: 1 });
      await page.locator('[data-add=text]').tap();
      const label = page.locator('#view');
      const text = page.locator('#prop-text');
      await expect(label).toBeInViewport({ ratio: 1 });
      await expect(text).toBeInViewport({ ratio: 1 });
      await page.keyboard.press('Tab');
      await expect(text).toBeFocused();
      if (width === 390) {
        // Simulate the reduced space available while the software keyboard is open.
        await page.setViewportSize({ width, height: 460 });
        await expect(label).toBeInViewport({ ratio: 1 });
        await expect(text).toBeInViewport({ ratio: 1 });
      }
      await text.fill('Test');
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await page.keyboard.press('Space');
      await expect(page.getByLabel('Auto-fit size')).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(page.locator('#prop-size')).toBeFocused();
      const last = page.locator('#frontBtn');
      await last.focus();
      await expect(label).toBeInViewport({ ratio: 1 });
      await expect(last).toBeInViewport({ ratio: 1 });
      const stage = await page.locator('#stage').boundingBox();
      expect((await last.boundingBox()).y).toBeGreaterThanOrEqual(stage.y + stage.height);
      await expectPinnedFrame(page);
      // Tap the new text at its placed position, not the title in the centre.
      const box = await label.boundingBox();
      const field = key => page.locator('#prop-' + key).evaluate(input => input.valueAsNumber);
      await label.tap({ position: {
        x: 2 + (await field('x') + await field('w') / 2) * (box.width - 4) / 320,
        y: 2 + (await field('y') + await field('h') / 2) * (box.height - 4) / 96,
      } });
      await expect(text).toHaveValue('Test');
      await expect(text).toBeInViewport({ ratio: 1 });
      await expectPinnedFrame(page);
    });
  }
});

for (const [width, height] of [[320, 568], [1470, 980]]) {
  test(`text clipping warns in place and still previews offline at ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('./');
    await page.locator('#clearBtn').click();
    await page.locator('#border').check();
    await page.locator('#addText').click();
    const auto = page.getByLabel('Auto-fit size');
    const text = page.locator('#prop-text');
    const warning = page.locator('#textWarn');
    await expect(warning).toHaveRole('status');
    await auto.uncheck();
    await page.locator('#prop-size').fill('32');
    await text.fill('ABC');
    await expect(warning).toBeEmpty();
    const start = await text.boundingBox();
    const long = 'ABC-ABCDEFGHIJKLMNOP';
    await text.fill(long);
    await expect(warning).toContainText('cut off');
    await expect(warning).toBeInViewport({ ratio: 1 });
    await expect(text).toBeFocused();
    expect(await text.boundingBox()).toEqual(start);
    await expect(page.locator('#prop-size')).toHaveValue('32');
    await page.locator('#previewBtn').click();
    await expect(page.locator('#jobWarnings')).toContainText(`“${long}” is cut off`);
    expect(await page.evaluate(() => lastResult.dots.every((dot, i) => dot === bits[i]))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.locator('#status')).toHaveText('Not connected');
    await text.fill('ABC');
    await expect(warning).toBeEmpty();
    await expect(page.locator('#prop-size')).toHaveValue('32');
    await text.fill(long);
    await expect(warning).toContainText('cut off');
    await auto.check();
    await expect(warning).toBeEmpty();
    await expect(text).toHaveValue(long);
    await expectPinnedFrame(page);
  });
}

test('narrow virtual preview places both actions below its title and supports enlarged text', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await chooseStarter(page, 'Appliance info');
  await connectVirtual(page);
  const preview = page.locator('#previewBtn');
  await preview.press('Enter');
  await expectPrint(page);
  for (const size of ['100%', '200%']) {
    await page.locator('html').evaluate((el, size) => el.style.fontSize = size, size);
    const title = await page.locator('#previewTitle').boundingBox();
    for (const id of ['#pngBtn', '#closePreview']) {
      const action = page.locator(id);
      expect((await action.boundingBox()).y).toBeGreaterThanOrEqual(title.y + title.height);
      await expect(action).toBeInViewport({ ratio: 1 });
    }
    await expect(page.locator('#bigView')).toBeInViewport({ ratio: 1 });
    expect(await page.locator('#preview').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await downloadPrint(page);
  await page.keyboard.press('Tab');
  await expect(page.locator('#closePreview')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(preview).toBeFocused();
});

test('print controls stay above the footer on a short desktop', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 620 });
  await chooseStarter(page, 'Pantry jar');
  const print = page.locator('#printBtn');
  await expect(print).toBeInViewport({ ratio: 1 });
  await connectVirtual(page);
  await expect(print).toBeInViewport({ ratio: 1 });
  await page.locator('[data-add=text]').click();
  await page.locator('#frontBtn').focus();
  for (const id of ['#copies', '#density', '#previewBtn', '#printBtn']) {
    await page.keyboard.press('Tab');
    const control = page.locator(id);
    await expect(control).toBeFocused();
    await expect(control).toBeInViewport({ ratio: 1 });
    expect((await control.boundingBox()).height).toBeGreaterThanOrEqual(40);
  }
  await expectPinnedFrame(page);
});

test('moving a selected item keeps the lower Properties controls in place', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 640 });
  await page.goto('./');
  await page.locator('#clearBtn').click();
  await page.locator('[data-add=text]').click();
  await page.locator('#frontBtn').focus();
  const workspace = page.locator('.workspace');
  const start = await workspace.evaluate(el => el.scrollTop);
  const label = await page.locator('#view').boundingBox();
  const x = label.x + label.width / 2, y = label.y + label.height / 4;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 12);
  await page.mouse.up();
  await expect(page.locator('#prop-y')).not.toHaveValue('11');
  expect(await workspace.evaluate(el => el.scrollTop)).toBe(start);
  await expect(page.locator('#frontBtn')).toBeInViewport({ ratio: 1 });
});

for (const [width, height, maxBarHeight, fontSize = '100%'] of [
  [1280, 800, 60], [1024, 620, 90], [901, 480, 130], [320, 568, 130], [568, 320, 90],
  [1280, 800, 120, '200%'], [320, 568, 180, '200%'],
]) {
  test(`print progress keeps the editor still at ${width} × ${height}, ${fontSize} text`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await chooseStarter(page, 'Pantry jar');
    await page.locator('html').evaluate((el, size) => el.style.fontSize = size, fontSize);
    await connectVirtual(page);
    const print = page.locator('#printBtn'), progress = page.locator('#progress');
    await print.evaluate(el => el.scrollIntoView({ block: 'center' }));
    const geometry = () => page.evaluate(() => Object.fromEntries([
      'html', '.workspace', '.editor', '.center', '#stage', '#view', '.printbar',
      '#copies', '#density', '#previewBtn', '#printBtn', '#progress', 'footer',
    ].map(selector => {
      const el = document.querySelector(selector);
      const { x, y, width, height } = el.getBoundingClientRect();
      return [selector, [x, y, width, height, el.scrollTop, el.scrollHeight]];
    })));
    await expect(progress).toHaveRole('status');
    await expect(progress).toBeEmpty();
    await expect(page.locator('#copies')).toHaveAccessibleName('Copies');
    await expect(page.locator('#density')).toHaveAccessibleName('Darkness');
    expect((await page.locator('.printbar').boundingBox()).height).toBeLessThanOrEqual(maxBarHeight);
    for (const id of ['copies', 'density', 'previewBtn', 'printBtn']) {
      const box = await page.locator('#' + id).boundingBox();
      expect(box.height).toBeGreaterThanOrEqual(40);
      if (id === 'copies' || id === 'density') {
        const label = await page.locator(`label[for="${id}"]`).boundingBox();
        expect(label.x + label.width).toBeLessThanOrEqual(box.x);
        expect(label.y).toBeGreaterThanOrEqual(box.y);
        expect(label.y + label.height).toBeLessThanOrEqual(box.y + box.height);
      }
    }
    if (width === 1280) {
      const status = await progress.boundingBox();
      const density = await page.locator('#density').boundingBox();
      expect(status.x).toBeGreaterThanOrEqual(density.x + density.width);
      expect(status.x + status.width).toBeLessThanOrEqual((await page.locator('#previewBtn').boundingBox()).x);
    }
    const before = await geometry();
    await print.click();
    await expect(progress).toHaveText(/^Preparing… \d+%$/);
    expect(await geometry()).toEqual(before);
    await expectPrint(page);
    expect(await geometry()).toEqual(before);
    await page.keyboard.press('Escape');
    await expect(print).toBeFocused();
    expect(await geometry()).toEqual(before);
    await expect(progress).toBeInViewport({ ratio: 1 });
    for (const selector of ['.printbar', '#progress']) {
      expect(await page.locator(selector).evaluate(el =>
        el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
    }
    await expectPinnedFrame(page);
  });
}

test('a narrow print bar gives invalid copies a full row and keeps the actions reachable', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await chooseStarter(page, 'Appliance info');
  await connectVirtual(page);
  const copies = page.locator('#copies');
  await copies.fill('1.5');
  await page.locator('#previewBtn').click();
  await expect(copies).toBeFocused();
  const warning = page.locator('#copiesWarn');
  await expect(warning).toBeVisible();
  await expect(warning).toHaveRole('alert');
  const actions = await page.locator('.print-actions').boundingBox();
  const bounds = await warning.boundingBox();
  expect(bounds.width).toBe(actions.width);
  expect(bounds.y).toBeGreaterThanOrEqual(actions.y + actions.height);
  await expect(page.locator('#progress')).toBeEmpty();
  await expect(page.getByRole('dialog')).toBeHidden();
  await copies.fill('1');
  await expect(warning).toBeHidden();
  await expectPinnedFrame(page);
});
