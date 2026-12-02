import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const { NOTION_TOKEN, NOTION_PAGE_ID, DASHBOARD_ACCESS_CODE, DASHBOARD_WEB_ORIGIN, PORT = 3000 } = process.env;
const notionConfigured = NOTION_TOKEN && NOTION_PAGE_ID && DASHBOARD_ACCESS_CODE?.length >= 24;
const staticFiles = new Map([
  ['/', ['index.html', 'text/html']], ['/index.html', ['index.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']], ['/lists.js', ['lists.js', 'text/javascript']],
  ['/dashboard.js', ['dashboard.js', 'text/javascript']]
]);

async function upstream(url, options) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error('Datenquelle HTTP ' + response.status);
  return response;
}

async function indexQuote(slug) {
  const response = await upstream('https://www.finanzen.net/index/' + slug);
  const html = await response.text();
  const snapshot = html.match(/id="snapshot-value-fst-current-0"[\s\S]*?<time class="snapshot__time" datetime="([^"]+)"/);
  const value = Number(snapshot?.[0].match(/class="snapshot__value"[^>]*>\s*([\d.,]+)\s*</)?.[1].replaceAll('.', '').replace(',', '.'));
  if (!Number.isFinite(value) || !snapshot?.[1]) throw new Error('Indexkurs nicht verfügbar');
  return { value, berlinTime: snapshot[1], source: 'finanzen.net' };
}

async function readMarkets() {
  const keys = ['dax', 'world', 'dow', 'gold', 'fx'];
  const results = await Promise.allSettled([
    indexQuote('dax'), indexQuote('msci-world'), indexQuote('dow_jones'),
    upstream('https://api.gold-api.com/price/XAU').then(res => res.json()).then(data => {
      if (!Number.isFinite(data.price) || !Number.isFinite(Date.parse(data.updatedAt))) throw new Error('Goldkurs fehlt');
      return { value: data.price, currency: 'USD', time: data.updatedAt, source: 'Gold API' };
    }),
    upstream('https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR').then(res => res.json())
  ]);
  const quotes = Object.fromEntries(keys.map((key, index) => [key, results[index].value ?? null]));
  const { fx, gold } = quotes;
  delete quotes.fx;
  quotes.gold20 = gold && Number.isFinite(fx?.rates?.EUR) ? {
    value: gold.value * fx.rates.EUR * 20 / 31.1034768,
    currency: 'EUR', time: gold.time, source: 'EZB-Wechselkurs vom ' + fx.date
  } : null;
  return quotes;
}

let cachedMarkets;
let marketsUntil = 0;
async function markets() {
  if (Date.now() >= marketsUntil) {
    marketsUntil = Date.now() + 60000;
    cachedMarkets = readMarkets();
  }
  return cachedMarkets;
}

function send(res, status, data, type = 'application/json') {
  res.writeHead(status, {
    'Content-Type': type + '; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer'
  });
  res.end(type === 'application/json' ? JSON.stringify(data) : data);
}

async function notion(path, method = 'GET', body) {
  const response = await upstream('https://api.notion.com/v1/' + path, {
    method,
    headers: {
      Authorization: 'Bearer ' + NOTION_TOKEN,
      'Notion-Version': '2022-06-28',
      'Content-Type': 'application/json'
    },
    body: body && JSON.stringify(body)
  });
  return response.json();
}

async function notionItems() {
  const items = { task: [], note: [] };
  let cursor;
  do {
    const params = new URLSearchParams({ page_size: '100' });
    if (cursor) params.set('start_cursor', cursor);
    const page = await notion('blocks/' + encodeURIComponent(NOTION_PAGE_ID) + '/children?' + params);
    for (const block of page.results) {
      const kind = { to_do: 'task', paragraph: 'note' }[block.type];
      if (!kind || block.archived) continue;
      const content = block[block.type];
      const text = content.rich_text.map(part => part.plain_text).join('');
      if (text.trim()) items[kind].push({ id: block.id, text, done: content.checked });
    }
    cursor = page.next_cursor;
  } while (cursor);
  return items;
}

async function parseBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16000) return null;
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return null;
  }
}

const digest = value => createHash('sha256').update(value).digest();
async function handleNotion(req, res) {
  if (!notionConfigured) return send(res, 503, { error: 'Notion fehlt' });
  if (!timingSafeEqual(digest(req.headers.authorization || ''), digest('Bearer ' + DASHBOARD_ACCESS_CODE))) {
    return send(res, 401, { error: 'Zugang erforderlich' });
  }
  if (req.method === 'GET') return send(res, 200, await notionItems());
  if (!['POST', 'PATCH'].includes(req.method)) return send(res, 405, { error: 'Methode nicht erlaubt' });
  const body = await parseBody(req);
  if (req.method === 'POST' && ['task', 'note'].includes(body?.kind) && typeof body.text === 'string' && body.text.trim() && body.text.length <= 2000) {
    const type = body.kind === 'task' ? 'to_do' : 'paragraph';
    await notion('blocks/' + encodeURIComponent(NOTION_PAGE_ID) + '/children', 'PATCH', {
      children: [{ type, [type]: { rich_text: [{ type: 'text', text: { content: body.text.trim() } }] } }]
    });
  } else if (req.method === 'PATCH' && typeof body?.done === 'boolean' && (await notionItems()).task.some(task => task.id === body.id)) {
    await notion('blocks/' + encodeURIComponent(body.id), 'PATCH', { to_do: { checked: body.done } });
  } else {
    return send(res, 400, { error: 'Ungültige Eingabe' });
  }
  return send(res, 200, await notionItems());
}

createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (['/api/notion', '/api/markets'].includes(pathname) && DASHBOARD_WEB_ORIGIN) {
      res.setHeader('Vary', 'Origin');
      if (req.headers.origin === DASHBOARD_WEB_ORIGIN) {
        res.setHeader('Access-Control-Allow-Origin', DASHBOARD_WEB_ORIGIN);
        if (req.method === 'OPTIONS') {
          res.writeHead(204, {
            'Access-Control-Allow-Methods': pathname === '/api/notion' ? 'GET, POST, PATCH' : 'GET',
            'Access-Control-Allow-Headers': 'Authorization, Content-Type'
          });
          return res.end();
        }
      }
    }
    if (pathname === '/api/notion') return await handleNotion(req, res);
    if (req.method !== 'GET') return send(res, 405, { error: 'Methode nicht erlaubt' });
    if (pathname === '/api/markets') return send(res, 200, await markets());
    const file = staticFiles.get(pathname);
    if (!file) return send(res, 404, { error: 'Nicht gefunden' });
    return send(res, 200, await readFile(new URL(file[0], import.meta.url)), file[1]);
  } catch (error) {
    console.error(error.message);
    send(res, 502, { error: 'Datenquelle nicht verfügbar' });
  }
}).listen(Number(PORT), '0.0.0.0', () => console.log('Dashboard auf Port ' + PORT));
