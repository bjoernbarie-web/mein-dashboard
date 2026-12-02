import assert from 'node:assert/strict';
import test from 'node:test';
import api from '../api.mjs';

const origin = 'https://bjoernbarie-web.github.io';
const pageId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const taskId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const noteId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const foreignId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const env = { DASHBOARD_WEB_ORIGIN: origin, NOTION_PAGE_ID: pageId, NOTION_TOKEN: 'test-token', DASHBOARD_ACCESS_CODE: 'ab'.repeat(32) };
const access = 'Bearer ' + env.DASHBOARD_ACCESS_CODE;

function request(route, { method = 'GET', from = origin, authorization = access, body } = {}, config = env) {
  return api.fetch(new Request('https://worker.example/api/' + route, {
    method,
    headers: { Origin: from, Authorization: authorization, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  }), config);
}

function block(id, type, text, checked, parent = pageId) {
  return { id, type, parent: { type: 'page_id', page_id: parent },
    [type]: { rich_text: [{ plain_text: text }], checked } };
}

test('rejects foreign origins, missing authorization, invalid configuration and malformed input before contacting Notion', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected upstream request'); });
  const cors = await request('notion', { method: 'OPTIONS', authorization: '' });
  assert.equal(cors.status, 204);
  assert.equal(cors.headers.get('Access-Control-Allow-Origin'), origin);
  assert.match(cors.headers.get('Access-Control-Allow-Headers'), /Authorization/);
  const denied = await request('notion', { from: origin + '.example' });
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get('Access-Control-Allow-Origin'), null);
  const auth = await request('notion', { authorization: '' });
  assert.equal(auth.status, 401);
  assert.equal(auth.headers.get('Cache-Control'), 'no-store');
  assert.equal((await request('notion', {}, { ...env, NOTION_TOKEN: '' })).status, 503);
  assert.equal((await request('notion', { method: 'DELETE' })).status, 405);
  assert.equal((await request('notion', { method: 'POST', body: { kind: 'note', text: 'a'.repeat(2001) } })).status, 400);
  assert.equal((await request('notion', { method: 'POST', body: { kind: 'note', text: 'a'.repeat(17000) } })).status, 400);
  assert.equal((await request('notion', { method: 'PATCH', body: { id: '../../search', done: true } })).status, 400);
  assert.equal(upstream.mock.callCount(), 0);
});

test('paginates Notion, adds tasks and notes, and edits only direct blocks of the configured page', async t => {
  let task = block(taskId, 'to_do', 'Familientermin klären', false);
  let note = block(noteId, 'paragraph', 'Notiz');
  const foreign = block(foreignId, 'to_do', 'Andere Seite', false, foreignId);
  let foreignWrites = 0;
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    assert.equal(url.origin, 'https://api.notion.com');
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    assert.equal(options.headers['Notion-Version'], '2026-03-11');
    assert.equal(options.redirect, 'manual');
    const id = url.pathname.split('/')[3];
    if (url.pathname.endsWith('/children')) {
      assert.equal(id, pageId);
      if (options.method === 'PATCH') {
        const [child] = JSON.parse(options.body).children;
        const text = child[child.type].rich_text[0].text.content;
        return Response.json({ results: [block(noteId, child.type, text, false)] });
      }
      return url.searchParams.has('start_cursor')
        ? Response.json({ results: [note], has_more: false, next_cursor: null })
        : Response.json({ results: [task, { ...note, in_trash: true }], has_more: true, next_cursor: 'next' });
    }
    if (options.method === 'GET') return Response.json({ [taskId]: task, [noteId]: note, [foreignId]: foreign }[id]);
    const changes = JSON.parse(options.body);
    if (id === taskId) {
      task = block(taskId, 'to_do', 'Familientermin klären', changes.to_do.checked);
      return Response.json(task);
    }
    if (id === noteId) {
      note = block(noteId, 'paragraph', changes.paragraph.rich_text[0].text.content);
      return Response.json(note);
    }
    foreignWrites++;
    return Response.json(foreign);
  });
  const initial = await request('notion');
  const { task: tasks, note: notes } = await initial.json();
  assert.equal(tasks.length, 1);
  assert.equal(notes.length, 1);
  assert.equal(tasks[0].done, false);
  for (const kind of ['note', 'task']) {
    const created = await request('notion', { method: 'POST', body: { kind, text: ' Neu ' } });
    assert.equal(created.status, 201);
    assert.equal((await created.json()).text, 'Neu');
  }
  const done = await request('notion', { method: 'PATCH', body: { id: taskId, done: true } });
  assert.equal((await done.json()).done, true);
  const edited = await request('notion', { method: 'PATCH', body: { id: noteId, text: 'Neue Zeile\nZweite Zeile' } });
  assert.equal((await edited.json()).text, 'Neue Zeile\nZweite Zeile');
  assert.equal((await request('notion', { method: 'PATCH', body: { id: foreignId, done: true } })).status, 400);
  assert.equal(foreignWrites, 0);
});

test('limits Notion pagination and keeps upstream error details private', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json({
    results: [], has_more: true, next_cursor: 'next'
  }));
  assert.equal((await request('notion')).status, 422);
  assert.equal(upstream.mock.callCount(), 10);
  upstream.mock.mockImplementation(async () => new Response('private response', { status: 429 }));
  const limited = await request('notion');
  assert.equal(limited.status, 502);
  assert.doesNotMatch(await limited.text(), /private|test-token/);
  upstream.mock.mockImplementation(async () => Response.redirect('https://different.example/', 302));
  assert.equal((await request('notion')).status, 502);
  assert.equal(upstream.mock.callCount(), 12);
});

test('provides available quotes, source timestamps, gold conversion and caching during partial failure', async t => {
  const timestamp = '2026-12-02T15:18:15Z';
  const upstream = t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input);
    if (url.pathname.endsWith('/msci-world')) return new Response(null, { status: 503 });
    if (url.hostname === 'api.gold-api.com') return Response.json({ price: 3500, currency: 'USD', updatedAt: timestamp });
    if (url.hostname === 'api.frankfurter.dev') return Response.json({ date: '2026-12-01', base: 'USD', rates: { EUR: 0.9 } });
    return new Response('<div id="snapshot-value-fst-current-0" class="snapshot__value">12.345,67</div><time class="snapshot__time" datetime="2026-12-02T16:18:15">');
  });
  const markets = await request('markets', { authorization: '' });
  const quotes = await markets.json();
  assert.equal(markets.headers.get('Cache-Control'), 'public, max-age=60');
  assert.equal(quotes.world, null);
  assert.deepEqual(quotes.dax, { value: 12345.67, berlinTime: '2026-12-02T16:18:15', source: 'finanzen.net' });
  assert.equal(quotes.dow.value, 12345.67);
  assert.equal(quotes.gold.time, timestamp);
  assert.equal(quotes.gold20.value, 3500 * 0.9 * 20 / 31.1034768);
  assert.match(quotes.gold20.source, /2026-12-01/);
  assert.deepEqual(await (await request('markets')).json(), quotes);
  assert.equal(upstream.mock.callCount(), 5);
});
