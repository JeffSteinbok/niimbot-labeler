// Serves the repo, runs check.html in headless Chrome and fails unless every check passes.
import { checkTemplates } from './check-templates.mjs';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, resolve, sep } from 'node:path';

const { chromium } = createRequire(resolve(process.env.PLAYWRIGHT_DIR || '.', 'package.json'))('playwright-core');
const root = process.cwd();
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.ico': 'image/x-icon' };

const server = createServer(async (req, res) => {
  try {
    const file = join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!file.startsWith(root + sep)) throw new Error('outside the repo');
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));

const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage();
  page.on('pageerror', e => console.log('page error:', e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/check.html`);
  await page.waitForFunction(() => /^(PASS|FAIL)$/.test(document.title), null, { timeout: 120000 });
  console.log(await page.locator('#out').textContent());
  process.exitCode = await page.title() === 'PASS' ? 0 : 1;
  await checkTemplates(page);
} finally {
  await browser.close();
  server.close();
}
