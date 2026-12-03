import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import api from './api.mjs';

const port = Number(process.env.PORT || 3000);
const localOrigin = 'http://localhost:' + port;
const env = { DASHBOARD_WEB_ORIGIN: localOrigin, ...process.env };
const files = new Map([
  ['/', ['index.html', 'text/html']], ['/index.html', ['index.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']], ['/lists.js', ['lists.js', 'text/javascript']],
  ['/dashboard.js', ['dashboard.js', 'text/javascript']]
]);

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, localOrigin);
    if (url.pathname.startsWith('/api/')) {
      const body = ['GET', 'HEAD'].includes(req.method) ? undefined : Readable.toWeb(req);
      const response = await api.fetch(new Request(url, { method: req.method, headers: req.headers, body, duplex: 'half' }), env);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    const file = files.get(url.pathname);
    if (req.method !== 'GET' || !file) {
      res.writeHead(file ? 405 : 404).end();
      return;
    }
    const bytes = await readFile(new URL(file[0], import.meta.url));
    res.writeHead(200, { 'Content-Type': file[1] + '; charset=utf-8', 'X-Content-Type-Options': 'nosniff' }).end(bytes);
  } catch {
    res.writeHead(500).end();
  }
}).listen(port, '0.0.0.0', () => console.log('Dashboard auf Port ' + port));
