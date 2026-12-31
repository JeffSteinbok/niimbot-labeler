import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';

test('Pages stages the editor with both calibration modules', () => {
  const root = mkdtempSync(join(tmpdir(), 'labeler-pages-'));
  try {
    const site = join(root, 'site');
    execFileSync(process.execPath, ['--experimental-vm-modules', '.github/scripts/stage-pages.mjs', site], { stdio: 'pipe' });
    for (const file of ['app.js', 'calibration.js', 'test-pattern.js']) {
      expect(readFileSync(join(site, file), 'utf8')).toBe(readFileSync(file, 'utf8'));
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Pages includes the shared theme and preview but excludes tooling and unrelated styles', () => {
  const root = mkdtempSync(join(tmpdir(), 'labeler-pages-'));
  try {
    mkdirSync(join(root, 'assets'));
    const link = '<link rel="stylesheet" href="theme.css">';
    const theme = ':root { --accent: #cc302b; }';
    for (const page of ['index.html', 'help.html']) writeFileSync(join(root, page), link);
    writeFileSync(join(root, 'theme.css'), theme);
    for (const file of ['favicon.ico', 'assets/js-logo.png', 'assets/niimbot.png', 'assets/social-preview.png',
      'package.json', 'check.html', 'vitest.config.mjs', 'test.css']) {
      writeFileSync(join(root, file), '');
    }

    const site = join(root, 'site');
    execFileSync(process.execPath, ['--experimental-vm-modules', resolve('.github/scripts/stage-pages.mjs'), site],
      { cwd: root, stdio: 'pipe' });
    expect(readdirSync(site).sort()).toEqual(['assets', 'favicon.ico', 'help.html', 'index.html', 'theme.css']);
    expect(readFileSync(join(site, 'theme.css'), 'utf8')).toBe(theme);
    expect(readdirSync(join(site, 'assets'))).toContain('social-preview.png');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
