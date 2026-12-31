import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

// Serve only public app resources, even if the checkout contains local data.
const files = new Map([
  ['/index.html', 'text/html; charset=utf-8'],
  ['/help.html', 'text/html; charset=utf-8'],
  ['/theme.css', 'text/css; charset=utf-8'],
  ['/check.html', 'text/html; charset=utf-8'],
  ['/assets/js-logo.png', 'image/png'],
  ['/assets/niimbot.png', 'image/png'],
  ['/assets/social-preview.png', 'image/png'],
  ['/favicon.ico', 'image/x-icon'],
]);

createServer(async (request, response) => {
  const path = request.url.split('?')[0];
  const file = path === '/' ? '/index.html' : path;
  const type = /^\/[\w-]+(?:\.[\w-]+)*\.m?js$/.test(file) ? 'text/javascript' : files.get(file);
  if (!type) return response.writeHead(404).end();
  try {
    const data = await readFile(new URL('../..' + file, import.meta.url));
    response.writeHead(200, { 'Content-Type': type }).end(data);
  } catch {
    response.writeHead(404).end();
  }
}).listen(4173, '127.0.0.1');
