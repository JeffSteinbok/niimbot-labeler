// Stage only the public pages, their scripts, the shared theme and public images.
import { copyFileSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { SourceTextModule } from 'node:vm';

const site = process.argv[2];
mkdirSync(site); // Refuse to reuse a directory with stale files.

function copy(file) {
  if (realpathSync(file) !== resolve(file)) throw new Error('Unexpected symlink: ' + file);
  const dest = join(site, file);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(file, dest);
}

// Parse static imports and re-exports without executing app code.
const scripts = new Set();
function dependencies(source, parent) {
  for (const { specifier } of new SourceTextModule(source).moduleRequests) {
    if (!specifier.startsWith('./') && !specifier.startsWith('../')) {
      throw new Error('Expected a relative import in ' + parent + ': ' + specifier);
    }
    script(specifier, parent);
  }
}

function script(src, parent) {
  const file = relative('.', resolve(dirname(parent), src.split(/[?#]/)[0]));
  if (!/^(?:[\w-]+\/)*[\w.-]+\.m?js$/.test(file)) throw new Error('Unexpected script: ' + src);
  if (scripts.has(file)) return;
  scripts.add(file);
  copy(file);
  dependencies(readFileSync(file, 'utf8'), file);
}

let themeLinked = false;
for (const page of ['index.html', 'help.html']) {
  copy(page);
  const html = readFileSync(page, 'utf8');
  themeLinked ||= /<link\b[^>]*\shref\s*=\s*["'](?:\.\/)?theme\.css(?:[?#][^"']*)?["']/i.test(html);
  for (const [, attrs, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const src = attrs.match(/\ssrc\s*=\s*["']([^"']+)["']/i);
    if (src) script(src[1], page);
    else if (/\stype\s*=\s*["']module["']/i.test(attrs)) dependencies(body, page);
  }
}
if (themeLinked) copy('theme.css');
copy('favicon.ico');
copy('assets/js-logo.png');
copy('assets/niimbot.png');
copy('assets/social-preview.png');
