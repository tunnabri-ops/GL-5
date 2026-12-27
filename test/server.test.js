'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { serve } = require('../src/server');
const { callTool, TOOLS } = require('../src/mcp');

let server;
let base;
let dataDir;
let limitsFile;

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gl5-test-'));
  limitsFile = path.join(dataDir, 'limits.json');
  fs.writeFileSync(limitsFile, JSON.stringify({
    name: 'Sample plan',
    windows: [{ label: 'Weekly', used: 250, of: 1000 }],
  }));
  server = await serve({ port: 0, dataDir, limitsFile });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

async function post(route, body) {
  const res = await fetch(`${base}${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

test('serves the glass bar page', async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /GL-5/);
  assert.match(html, /backdrop-filter/);
  assert.match(html, /id="bar"/);
});

test('state endpoint includes parsed limits and stats', async () => {
  const res = await fetch(`${base}/api/state`);
  const state = await res.json();
  assert.equal(state.limits[0].name, 'Sample plan');
  assert.equal(state.limits[0].windows[0].remainingPercent, 75);
  assert.ok(state.stats.cpuCount >= 1);
  assert.ok(state.islands.includes('limits'));
});

test('quick capture applies todo, timer and calc', async () => {
  const todo = await post('/api/quick', { input: 'Dentist at 3 pm tomorrow' });
  assert.equal(todo.data.type, 'todo');
  assert.ok(todo.data.todo.id);

  const timer = await post('/api/quick', { input: 'timer 5 tea' });
  assert.equal(timer.data.timer.remainingSeconds, 300);

  const calc = await post('/api/quick', { input: '6*7' });
  assert.equal(calc.data.result, 42);
});

test('stash refuses secrets over the API too', async () => {
  const bad = await post('/api/stash', { text: 'token = abcdefghijklmnopqrstuvwxyz' });
  assert.equal(bad.status, 400);
  assert.match(bad.data.error, /secret/);

  const good = await post('/api/stash', { text: 'https://example.com/keep' });
  assert.equal(good.status, 201);
  const pinned = await post('/api/stash/pin', { id: good.data.id });
  assert.equal(pinned.data.pinned, true);
});

test('todo toggle, islands update and unknown routes', async () => {
  const created = await post('/api/todo', { text: 'ship it' });
  const toggled = await post('/api/todo/toggle', { id: created.data.id });
  assert.equal(toggled.data.done, true);

  const islands = await post('/api/islands', { islands: ['clock', 'limits', 'todo'] });
  assert.deepEqual(islands.data.islands, ['clock', 'limits', 'todo']);
  const badIslands = await post('/api/islands', { islands: ['nope'] });
  assert.equal(badIslands.status, 400);

  const missing = await post('/api/whatever', {});
  assert.equal(missing.status, 404);
});

test('limits preview parses pasted JSON without storing it', async () => {
  const preview = await post('/api/limits/preview', {
    data: { name: 'Pasted', windows: [{ label: 'Day', used: 90 }] },
  });
  assert.equal(preview.data.accounts[0].windows[0].status, 'critical');
  const state = await (await fetch(`${base}/api/state`)).json();
  assert.equal(state.limits[0].name, 'Sample plan');
});

test('mcp tools: list, limits, quick parse, stash search', () => {
  assert.equal(TOOLS.length, 5);
  const limits = callTool('gl5_limits', { data: { windows: [{ used: 25 }] } }, dataDir);
  assert.equal(limits[0].windows[0].remainingPercent, 75);
  assert.equal(callTool('gl5_quick_parse', { input: 'timer 2' }, dataDir).seconds, 120);
  const found = callTool('gl5_stash_search', { query: 'keep' }, dataDir);
  assert.equal(found.length, 1);
  assert.throws(() => callTool('gl5_nope', {}, dataDir), /unknown tool/);
});
