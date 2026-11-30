import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = resolve(fileURLToPath(new URL('.', import.meta.url)));
const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png',
  '.glsl': 'text/plain', '.webp': 'image/webp',
  '.json': 'application/json', '.md': 'text/plain; charset=utf-8' };
const autoOpen = process.argv.includes('--open');
const port = Number(process.argv.slice(2).find(arg => arg !== '--open') ?? (autoOpen ? 0 : 4173));

createServer(async (req, res) => {
  try {
    const route = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (route === '/' || route === '/demo/') {
      res.writeHead(302, { Location: route === '/' ? './demo/index.html' : './index.html' }).end();
      return;
    }
    const file = resolve(project, '.' + route);
    if (!file.startsWith(project + sep) || !(await stat(file)).isFile()) throw new Error('Missing file');
    res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    createReadStream(file).pipe(res);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(port, '127.0.0.1', function () {
  const url = `http://127.0.0.1:${this.address().port}/`;
  process.stdout.write(url + '\n');
  if (autoOpen && process.platform === 'darwin') execFile('open', [url]);
});
