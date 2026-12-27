'use strict';
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const core = require('./core');
const { loadState, saveState } = require('./store');

const INDEX = path.join(__dirname, '..', 'public', 'index.html');
const MAX_BODY = 256 * 1024;

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('body must be JSON')); }
    });
    req.on('error', reject);
  });
}

function readLimitsFile(file) {
  if (!file) return null;
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  return core.parseLimits(parsed);
}

function createServer({ dataDir, limitsFile } = {}) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const route = `${req.method} ${url.pathname}`;
    try {
      if (route === 'GET /' || route === 'GET /index.html') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(fs.readFileSync(INDEX, 'utf8'));
        return;
      }
      if (route === 'GET /api/stats') return sendJson(res, 200, core.systemStats());
      if (route === 'GET /api/state') {
        const state = loadState(dataDir);
        let limits = null;
        let limitsError = null;
        try { limits = readLimitsFile(limitsFile); } catch (err) { limitsError = err.message; }
        return sendJson(res, 200, {
          islands: state.islands,
          stash: state.stash,
          todos: core.listTodos(state),
          timers: state.timers.map((t) => core.timerState(t)),
          limits,
          limitsError,
          stats: core.systemStats(),
        });
      }

      const body = await readBody(req);
      const state = loadState(dataDir);
      const persist = () => saveState(state, dataDir);

      switch (route) {
        case 'POST /api/stash': {
          const item = core.addStash(state, body.text);
          persist();
          return sendJson(res, 201, item);
        }
        case 'POST /api/stash/pin': {
          const item = state.stash.find((entry) => entry.id === body.id);
          if (!item) return sendJson(res, 404, { error: 'no such stash item' });
          item.pinned = !item.pinned;
          persist();
          return sendJson(res, 200, item);
        }
        case 'POST /api/stash/remove': {
          const before = state.stash.length;
          state.stash = state.stash.filter((entry) => entry.id !== body.id);
          if (state.stash.length === before) return sendJson(res, 404, { error: 'no such stash item' });
          persist();
          return sendJson(res, 200, { removed: true });
        }
        case 'POST /api/todo': {
          const todo = core.addTodo(state, body.text, body.dueAt || null);
          persist();
          return sendJson(res, 201, todo);
        }
        case 'POST /api/todo/toggle': {
          const todo = state.todos.find((entry) => entry.id === body.id);
          if (!todo) return sendJson(res, 404, { error: 'no such to-do' });
          todo.done = !todo.done;
          persist();
          return sendJson(res, 200, todo);
        }
        case 'POST /api/todo/remove': {
          const before = state.todos.length;
          state.todos = state.todos.filter((entry) => entry.id !== body.id);
          if (state.todos.length === before) return sendJson(res, 404, { error: 'no such to-do' });
          persist();
          return sendJson(res, 200, { removed: true });
        }
        case 'POST /api/timer': {
          const timer = core.createTimer(state, body.label, body.seconds);
          persist();
          return sendJson(res, 201, core.timerState(timer));
        }
        case 'POST /api/timer/pause': {
          const timer = core.pauseTimer(state, body.id);
          persist();
          return sendJson(res, 200, timer);
        }
        case 'POST /api/timer/remove': {
          const before = state.timers.length;
          state.timers = state.timers.filter((entry) => entry.id !== body.id);
          if (state.timers.length === before) return sendJson(res, 404, { error: 'no such timer' });
          persist();
          return sendJson(res, 200, { removed: true });
        }
        case 'POST /api/islands': {
          state.islands = core.validateIslands(body.islands);
          persist();
          return sendJson(res, 200, { islands: state.islands });
        }
        case 'POST /api/limits/preview':
          return sendJson(res, 200, { accounts: core.parseLimits(body.data) });
        case 'POST /api/quick': {
          const action = core.parseQuick(body.input);
          if (action.type === 'todo') {
            action.todo = core.addTodo(state, action.text, action.dueAt);
            persist();
          } else if (action.type === 'timer') {
            action.timer = core.timerState(core.createTimer(state, action.label, action.seconds));
            persist();
          } else if (action.type === 'stash') {
            action.item = core.addStash(state, action.text);
            persist();
          }
          return sendJson(res, 200, action);
        }
        default:
          return sendJson(res, 404, { error: `no route for ${route}` });
      }
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  });
}

function serve({ port = 4750, host = '127.0.0.1', dataDir, limitsFile } = {}) {
  const server = createServer({ dataDir, limitsFile });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve(server));
  });
}

module.exports = { createServer, serve };
