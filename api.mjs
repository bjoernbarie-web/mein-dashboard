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
  if (!(value > 0) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(snapshot?.[1])) throw new Error('Indexkurs nicht verfügbar');
  return { value, berlinTime: snapshot[1], source: 'finanzen.net' };
}

async function readMarkets() {
  const keys = ['dax', 'world', 'dow', 'gold', 'fx'];
  const results = await Promise.allSettled([
    indexQuote('dax'), indexQuote('msci-world'), indexQuote('dow_jones'),
    upstream('https://api.gold-api.com/price/XAU').then(res => res.json()).then(data => {
      if (!(data.price > 0) || data.currency !== 'USD' || !Number.isFinite(Date.parse(data.updatedAt))) throw new Error('Goldkurs fehlt');
      return { value: data.price, currency: 'USD', time: data.updatedAt, source: 'Gold API' };
    }),
    upstream('https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR').then(res => res.json())
  ]);
  const quotes = Object.fromEntries(keys.map((key, index) => [key, results[index].value ?? null]));
  const { fx, gold } = quotes;
  delete quotes.fx;
  quotes.gold20 = gold && fx?.base === 'USD' && fx.rates?.EUR > 0 && /^\d{4}-\d{2}-\d{2}$/.test(fx.date) ? {
    value: gold.value * fx.rates.EUR * 20 / 31.1034768,
    currency: 'EUR', time: gold.time, source: 'Gold API · EZB-Wechselkurs vom ' + fx.date
  } : null;
  return quotes;
}

let cachedMarkets;
let marketsUntil = 0;
async function markets() {
  if (Date.now() < marketsUntil) return cachedMarkets;
  const quotes = await readMarkets();
  cachedMarkets = quotes;
  marketsUntil = Date.now() + 60000;
  return quotes;
}

async function notion(env, path, method = 'GET', body) {
  const response = await upstream('https://api.notion.com/v1/' + path, {
    method,
    redirect: 'manual',
    headers: {
      Authorization: 'Bearer ' + env.NOTION_TOKEN,
      'Notion-Version': '2026-03-11',
      'Content-Type': 'application/json'
    },
    body: body && JSON.stringify(body)
  });
  return response.json();
}

const blockId = /^[a-f0-9]{8}(?:-?[a-f0-9]{4}){3}-?[a-f0-9]{12}$/i;
const normalizeId = id => id.replaceAll('-', '').toLowerCase();
const blockKinds = new Map([['to_do', 'task'], ['paragraph', 'note']]);

function itemFromBlock(block) {
  const kind = blockKinds.get(block.type);
  if (!kind || block.archived || block.in_trash) return null;
  const content = block[block.type];
  const text = content.rich_text.map(part => part.plain_text).join('');
  return { id: block.id, kind, text, done: content.checked };
}

async function notionItems(env) {
  const items = { task: [], note: [] };
  const path = 'blocks/' + env.NOTION_PAGE_ID + '/children';
  const params = new URLSearchParams({ page_size: '100' });
  for (let pageCount = 0; pageCount < 10; pageCount++) {
    const page = await notion(env, path + '?' + params);
    for (const block of page.results) {
      const item = itemFromBlock(block);
      if (item?.text.trim()) items[item.kind].push(item);
    }
    if (!page.has_more) return items;
    if (!page.next_cursor) break;
    params.set('start_cursor', page.next_cursor);
  }
  return null;
}

async function readBody(request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let size = 0;
  let json = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(json + decoder.decode());
      size += value.byteLength;
      if (size > 16000) {
        await reader.cancel();
        return null;
      }
      json += decoder.decode(value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

async function authorized(request, code) {
  const encoder = new TextEncoder();
  const hash = value => crypto.subtle.digest('SHA-256', encoder.encode(value));
  const [given, expected] = await Promise.all([hash(request.headers.get('Authorization') || ''), hash('Bearer ' + code)]);
  if (crypto.subtle.timingSafeEqual) return crypto.subtle.timingSafeEqual(given, expected);
  const a = new Uint8Array(given);
  const b = new Uint8Array(expected);
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
  return difference === 0;
}

async function handleNotion(request, env, send) {
  if (!env.NOTION_TOKEN || !blockId.test(env.NOTION_PAGE_ID || '') || !/^[a-f0-9]{64}$/i.test(env.DASHBOARD_ACCESS_CODE || '')) {
    return send(503, { error: 'Notion ist noch nicht eingerichtet.' });
  }
  if (!await authorized(request, env.DASHBOARD_ACCESS_CODE)) {
    return send(401, { error: 'Zugangscode ungültig.' });
  }
  if (request.method === 'GET') {
    const items = await notionItems(env);
    return items ? send(200, items) : send(422, { error: 'Die Notion-Seite enthält zu viele Blöcke.' });
  }
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type') || '')) {
    return send(415, { error: 'JSON erforderlich.' });
  }
  const body = await readBody(request);
  if (request.method === 'POST' && ['task', 'note'].includes(body?.kind) && typeof body.text === 'string') {
    const text = body.text.trim();
    if (text && text.length <= 2000) {
      const type = body.kind === 'task' ? 'to_do' : 'paragraph';
      const page = await notion(env, 'blocks/' + env.NOTION_PAGE_ID + '/children', 'PATCH', {
        children: [{ type, [type]: { rich_text: [{ type: 'text', text: { content: text } }] } }]
      });
      return send(201, itemFromBlock(page.results[0]));
    }
  }
  if (request.method === 'PATCH' && typeof body?.id === 'string' && blockId.test(body.id)) {
    const path = 'blocks/' + body.id;
    const block = await notion(env, path);
    if (block.parent?.type !== 'page_id' || normalizeId(block.parent.page_id) !== normalizeId(env.NOTION_PAGE_ID)) {
      return send(400, { error: 'Ungültige Eingabe.' });
    }
    const item = itemFromBlock(block);
    const text = typeof body.text === 'string' && body.text.trim();
    const update = item?.kind === 'task' && typeof body.done === 'boolean' ? { to_do: { checked: body.done } }
      : item?.kind === 'note' && text && text.length <= 2000
        ? { paragraph: { rich_text: [{ type: 'text', text: { content: text } }] } }
        : null;
    if (update) return send(200, itemFromBlock(await notion(env, path, 'PATCH', update)));
  }
  return send(400, { error: 'Ungültige Eingabe.' });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    const origin = request.headers.get('Origin');
    const headers = new Headers({
      'Cache-Control': 'no-store',
      'Vary': 'Origin',
      'X-Content-Type-Options': 'nosniff'
    });
    if (origin && origin === env.DASHBOARD_WEB_ORIGIN) headers.set('Access-Control-Allow-Origin', origin);
    const send = (status, data) => Response.json(data, { status, headers });

    if (pathname !== '/api/notion' && pathname !== '/api/markets') return send(404, { error: 'Nicht gefunden.' });
    if (origin && origin !== env.DASHBOARD_WEB_ORIGIN) return send(403, { error: 'Origin nicht zugelassen.' });

    const methods = pathname === '/api/notion' ? 'GET, POST, PATCH' : 'GET';
    if (request.method === 'OPTIONS' && origin) {
      headers.set('Access-Control-Allow-Methods', methods);
      headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      return new Response(null, { status: 204, headers });
    }
    if (!methods.split(', ').includes(request.method)) {
      headers.set('Allow', methods);
      return send(405, { error: 'Methode nicht erlaubt.' });
    }
    try {
      if (pathname === '/api/notion') return await handleNotion(request, env, send);
      headers.set('Cache-Control', 'public, max-age=60');
      return send(200, await markets());
    } catch {
      return send(502, { error: 'Datenquelle vorübergehend nicht verfügbar.' });
    }
  }
};
