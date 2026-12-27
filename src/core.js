'use strict';
const os = require('node:os');
const fs = require('node:fs');

/* ---------- small helpers ---------- */
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const round1 = (n) => Math.round(n * 10) / 10;

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (bytes >= 1024 && i < units.length - 1) { bytes /= 1024; i += 1; }
  return `${i === 0 ? bytes : round1(bytes)} ${units[i]}`;
}

function formatDuration(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${String(sec).padStart(2, '0')}s`;
  return `${sec}s`;
}

/* ---------- AI plan / budget limits ---------- */
// Accepted shapes (the same idea several tools already emit):
//   { "name": "Budget", "windows": [{ "label": "Tokens", "used": 40, "of": 200,
//                                      "resets_at": "2027-02-01", "minutes": 43200 }] }
//   [ <account>, ... ]   or   { "accounts": [ <account>, ... ] }
// `used` is a percentage unless `of` is present. `resets_at` may be an ISO
// date/datetime or Unix seconds. `minutes` is the length of the window.
function parseReset(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Unix seconds (values before 2001 in ms are treated as seconds too).
    return new Date(value < 1e12 ? value * 1000 : value);
  }
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw new Error(`invalid resets_at: ${value}`);
  return d;
}

function parseWindow(win, now) {
  if (!win || typeof win !== 'object') throw new Error('each limit window must be an object');
  const label = String(win.label || 'Limit');
  const usedRaw = Number(win.used);
  if (!Number.isFinite(usedRaw) || usedRaw < 0) throw new Error(`window "${label}": used must be a number >= 0`);
  let usedPercent;
  let used = null;
  let of = null;
  if (win.of !== undefined && win.of !== null) {
    of = Number(win.of);
    if (!Number.isFinite(of) || of <= 0) throw new Error(`window "${label}": of must be a number > 0`);
    used = usedRaw;
    usedPercent = (usedRaw / of) * 100;
  } else {
    usedPercent = usedRaw;
  }
  usedPercent = round1(clamp(usedPercent, 0, 999));
  const remainingPercent = round1(clamp(100 - usedPercent, 0, 100));
  const resetsAt = parseReset(win.resets_at !== undefined ? win.resets_at : win.resetsAt);
  const minutes = win.minutes === undefined || win.minutes === null ? null : Number(win.minutes);
  if (minutes !== null && (!Number.isFinite(minutes) || minutes <= 0)) {
    throw new Error(`window "${label}": minutes must be a number > 0`);
  }

  let status = 'ok';
  if (remainingPercent <= 10) status = 'critical';
  else if (remainingPercent <= 25) status = 'warn';
  if (resetsAt && resetsAt.getTime() <= now.getTime()) status = 'reset-due';

  // Pace: will this window last until it resets, at the current burn rate?
  let pace = null;
  if (resetsAt && minutes && resetsAt.getTime() > now.getTime()) {
    const windowMs = minutes * 60000;
    const startMs = resetsAt.getTime() - windowMs;
    const elapsedFraction = clamp((now.getTime() - startMs) / windowMs, 0, 1);
    if (elapsedFraction >= 0.02 && usedPercent > 0) {
      const projectedPercent = round1(usedPercent / elapsedFraction);
      const msPerPercent = (now.getTime() - startMs) / usedPercent;
      const exhaustsAt = usedPercent >= 100
        ? now
        : new Date(now.getTime() + remainingPercent * msPerPercent);
      pace = {
        elapsedPercent: round1(elapsedFraction * 100),
        projectedPercent,
        willLast: projectedPercent <= 100,
        exhaustsAt: exhaustsAt.toISOString(),
        resetsInSeconds: Math.round((resetsAt.getTime() - now.getTime()) / 1000),
      };
    }
  }

  return {
    label,
    used,
    of,
    usedPercent,
    remainingPercent,
    resetsAt: resetsAt ? resetsAt.toISOString() : null,
    minutes,
    status,
    pace,
  };
}

function parseLimits(input, now = new Date()) {
  let accounts;
  if (Array.isArray(input)) accounts = input;
  else if (input && Array.isArray(input.accounts)) accounts = input.accounts;
  else if (input && typeof input === 'object') accounts = [input];
  else throw new Error('limits data must be an account object, a list, or { accounts: [...] }');
  if (accounts.length === 0) throw new Error('limits data contains no accounts');
  return accounts.map((account, i) => {
    if (!account || typeof account !== 'object') throw new Error(`account ${i + 1} must be an object`);
    const windows = account.windows;
    if (!Array.isArray(windows) || windows.length === 0) {
      throw new Error(`account "${account.name || i + 1}": windows must be a non-empty list`);
    }
    return {
      name: String(account.name || `Account ${i + 1}`),
      windows: windows.map((w) => parseWindow(w, now)),
    };
  });
}

function ringSvg(remainingPercent, { size = 44, stroke = 5, label = '' } = {}) {
  const pct = clamp(Number(remainingPercent) || 0, 0, 100);
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const filled = (pct / 100) * c;
  const colour = pct <= 10 ? '#f87171' : pct <= 25 ? '#fbbf24' : '#34d399';
  const centre = size / 2;
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${label} ${pct}% left">`
    + `<circle cx="${centre}" cy="${centre}" r="${r}" fill="none" stroke="rgba(255,255,255,.18)" stroke-width="${stroke}"/>`
    + `<circle cx="${centre}" cy="${centre}" r="${r}" fill="none" stroke="${colour}" stroke-width="${stroke}" `
    + `stroke-linecap="round" stroke-dasharray="${filled.toFixed(2)} ${c.toFixed(2)}" `
    + `transform="rotate(-90 ${centre} ${centre})"/></svg>`;
}

/* ---------- stash (clipboard history you control) ---------- */
const SECRET_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{16,}/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:password|passwd|secret|api[_-]?key|token)\s*[:=]\s*\S+/i,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}/,
];

function looksSecret(text) {
  return SECRET_PATTERNS.some((re) => re.test(text));
}

function classifyStash(text) {
  const t = text.trim();
  if (/^https?:\/\/\S+$/i.test(t)) return 'link';
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(t)) return 'colour';
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) return 'email';
  if (/[;{}()]|=>|function\s|const\s|import\s/.test(t) && t.length > 12) return 'code';
  return 'text';
}

const STASH_CAP = 100;

function addStash(state, text, now = new Date()) {
  const value = String(text || '').trim();
  if (!value) throw new Error('nothing to stash');
  if (value.length > 20000) throw new Error('stash item is too large (20,000 character limit)');
  if (looksSecret(value)) {
    throw new Error('that looks like a secret or password — GL-5 will not store it');
  }
  const existing = state.stash.findIndex((item) => item.text === value);
  let pinned = false;
  if (existing >= 0) {
    pinned = state.stash[existing].pinned;
    state.stash.splice(existing, 1);
  }
  const item = {
    id: `s${now.getTime().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`,
    text: value,
    kind: classifyStash(value),
    pinned,
    addedAt: now.toISOString(),
  };
  state.stash.unshift(item);
  // Cap unpinned items; pinned items are kept for good.
  let unpinned = 0;
  state.stash = state.stash.filter((entry) => {
    if (entry.pinned) return true;
    unpinned += 1;
    return unpinned <= STASH_CAP;
  });
  return item;
}

function searchStash(state, query, kind) {
  const q = String(query || '').trim().toLowerCase();
  return state.stash.filter((item) => {
    if (kind && item.kind !== kind) return false;
    return !q || item.text.toLowerCase().includes(q);
  });
}

/* ---------- to-dos ---------- */
function addTodo(state, text, dueAt = null, now = new Date()) {
  const value = String(text || '').trim();
  if (!value) throw new Error('to-do text is empty');
  const todo = {
    id: `t${now.getTime().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`,
    text: value,
    done: false,
    dueAt: dueAt ? new Date(dueAt).toISOString() : null,
    createdAt: now.toISOString(),
  };
  state.todos.unshift(todo);
  return todo;
}

function listTodos(state, now = new Date()) {
  return [...state.todos].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    const ad = a.dueAt ? new Date(a.dueAt).getTime() : Infinity;
    const bd = b.dueAt ? new Date(b.dueAt).getTime() : Infinity;
    if (ad !== bd) return ad - bd;
    return new Date(b.createdAt) - new Date(a.createdAt);
  }).map((todo) => ({
    ...todo,
    overdue: Boolean(!todo.done && todo.dueAt && new Date(todo.dueAt) < now),
  }));
}

/* ---------- timers / focus ---------- */
function createTimer(state, label, seconds, now = new Date()) {
  const total = Number(seconds);
  if (!Number.isFinite(total) || total <= 0 || total > 7 * 86400) {
    throw new Error('timer length must be between 1 second and 7 days');
  }
  const timer = {
    id: `m${now.getTime().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`,
    label: String(label || 'Timer'),
    totalSeconds: Math.round(total),
    startedAt: now.toISOString(),
    pausedAt: null,
    pausedSeconds: 0,
  };
  state.timers.unshift(timer);
  return timer;
}

function timerState(timer, now = new Date()) {
  const end = timer.pausedAt ? new Date(timer.pausedAt) : now;
  const elapsed = Math.max(0, (end - new Date(timer.startedAt)) / 1000 - (timer.pausedSeconds || 0));
  const remaining = Math.max(0, timer.totalSeconds - elapsed);
  return {
    ...timer,
    elapsedSeconds: Math.floor(Math.min(elapsed, timer.totalSeconds)),
    remainingSeconds: Math.ceil(remaining),
    progressPercent: round1(clamp((elapsed / timer.totalSeconds) * 100, 0, 100)),
    done: remaining <= 0,
    paused: Boolean(timer.pausedAt),
  };
}

function pauseTimer(state, id, now = new Date()) {
  const timer = state.timers.find((t) => t.id === id);
  if (!timer) throw new Error(`no timer with id ${id}`);
  if (timer.pausedAt) {
    timer.pausedSeconds = (timer.pausedSeconds || 0) + (now - new Date(timer.pausedAt)) / 1000;
    timer.pausedAt = null;
  } else {
    timer.pausedAt = now.toISOString();
  }
  return timerState(timer, now);
}

/* ---------- safe calculator (no eval) ---------- */
function calc(expression) {
  const src = String(expression || '').trim();
  if (!src) throw new Error('empty expression');
  if (src.length > 200) throw new Error('expression is too long');
  let pos = 0;
  const peek = () => src[pos];
  const skip = () => { while (src[pos] === ' ') pos += 1; };

  function parseExpr() {
    let value = parseTerm();
    for (;;) {
      skip();
      if (peek() === '+') { pos += 1; value += parseTerm(); }
      else if (peek() === '-') { pos += 1; value -= parseTerm(); }
      else return value;
    }
  }
  function parseTerm() {
    let value = parseFactor();
    for (;;) {
      skip();
      if (peek() === '*') { pos += 1; value *= parseFactor(); }
      else if (peek() === '/') {
        pos += 1;
        const divisor = parseFactor();
        if (divisor === 0) throw new Error('division by zero');
        value /= divisor;
      } else if (peek() === '%') { pos += 1; value %= parseFactor(); }
      else return value;
    }
  }
  function parseFactor() {
    skip();
    if (peek() === '-') { pos += 1; return -parseFactor(); }
    if (peek() === '+') { pos += 1; return parseFactor(); }
    let value = parseAtom();
    skip();
    if (peek() === '^') { pos += 1; value = value ** parseFactor(); }
    return value;
  }
  function parseAtom() {
    skip();
    if (peek() === '(') {
      pos += 1;
      const value = parseExpr();
      skip();
      if (peek() !== ')') throw new Error('missing closing bracket');
      pos += 1;
      return value;
    }
    const number = /^[0-9]*\.?[0-9]+/.exec(src.slice(pos));
    if (number) { pos += number[0].length; return Number(number[0]); }
    const name = /^[a-zA-Z]+/.exec(src.slice(pos));
    if (name) {
      const fn = name[0].toLowerCase();
      pos += name[0].length;
      if (fn === 'pi') return Math.PI;
      if (fn === 'e') return Math.E;
      const fns = { sqrt: Math.sqrt, abs: Math.abs, round: Math.round, floor: Math.floor, ceil: Math.ceil };
      if (!fns[fn]) throw new Error(`unknown name: ${fn}`);
      skip();
      if (peek() !== '(') throw new Error(`${fn} needs brackets, e.g. ${fn}(4)`);
      pos += 1;
      const arg = parseExpr();
      skip();
      if (peek() !== ')') throw new Error('missing closing bracket');
      pos += 1;
      return fns[fn](arg);
    }
    throw new Error(`unexpected character: ${peek() || '(end)'}`);
  }

  const result = parseExpr();
  skip();
  if (pos < src.length) throw new Error(`unexpected trailing text: ${src.slice(pos)}`);
  if (!Number.isFinite(result)) throw new Error('result is not a finite number');
  return Math.round(result * 1e10) / 1e10;
}

/* ---------- quick capture: one line in, one action out ---------- */
const SEARCH_ENGINES = {
  gh: { name: 'GitHub', url: (q) => `https://github.com/search?q=${encodeURIComponent(q)}` },
  yt: { name: 'YouTube', url: (q) => `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}` },
  web: { name: 'Web', url: (q) => `https://duckduckgo.com/?q=${encodeURIComponent(q)}` },
  npm: { name: 'npm', url: (q) => `https://www.npmjs.com/search?q=${encodeURIComponent(q)}` },
};

function parseClock(text, now) {
  // "3 pm tomorrow", "15:30 today", "tomorrow at 9", "9am"
  const lower = text.toLowerCase();
  const match = /(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/.exec(lower);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = match[2] ? Number(match[2]) : 0;
  if (match[3] === 'pm' && hour < 12) hour += 12;
  if (match[3] === 'am' && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return null;
  const when = new Date(now);
  when.setHours(hour, minute, 0, 0);
  if (lower.includes('tomorrow')) when.setDate(when.getDate() + 1);
  else if (!lower.includes('today') && when <= now) when.setDate(when.getDate() + 1);
  return when;
}

function parseQuick(input, now = new Date()) {
  const text = String(input || '').trim();
  if (!text) throw new Error('nothing to parse');

  let m = /^timer\s+(\d+(?:\.\d+)?)\s*(s|sec|seconds?|m|min|minutes?|h|hours?)?(?:\s+(.+))?$/i.exec(text);
  if (m) {
    const unit = (m[2] || 'm').toLowerCase();
    const factor = unit.startsWith('s') ? 1 : unit.startsWith('h') ? 3600 : 60;
    return { type: 'timer', label: (m[3] || 'Timer').trim(), seconds: Math.round(Number(m[1]) * factor) };
  }
  m = /^(?:focus|pomodoro)(?:\s+(\d+))?$/i.exec(text);
  if (m) return { type: 'timer', label: 'Focus', seconds: (m[1] ? Number(m[1]) : 25) * 60 };

  m = /^todo\s+(.+)$/i.exec(text);
  if (m) return { type: 'todo', text: m[1].trim(), dueAt: null };

  m = /^stash\s+([\s\S]+)$/i.exec(text);
  if (m) return { type: 'stash', text: m[1].trim() };

  m = /^(gh|yt|web|npm)\s+(.+)$/i.exec(text);
  if (m) {
    const engine = SEARCH_ENGINES[m[1].toLowerCase()];
    return { type: 'search', engine: engine.name, query: m[2].trim(), url: engine.url(m[2].trim()) };
  }

  // "Dentist at 3 pm tomorrow" / "Call Sam tomorrow at 9"
  m = /^(.+?)\s+(?:at\s+)?((?:\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*(?:today|tomorrow)?)|(?:today|tomorrow)\s+at\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?)$/i.exec(text);
  if (m && /\d/.test(m[2]) && !/^[\d\s+\-*/().%^]+$/.test(text)) {
    const when = parseClock(m[2], now);
    if (when) return { type: 'todo', text: m[1].trim(), dueAt: when.toISOString() };
  }

  if (/^[0-9\s+\-*/().%^a-z]+$/i.test(text) && /\d/.test(text) && /[+\-*/%^]/.test(text)) {
    try {
      return { type: 'calc', expression: text, result: calc(text) };
    } catch { /* fall through to search */ }
  }

  return { type: 'search', engine: 'Web', query: text, url: SEARCH_ENGINES.web.url(text) };
}

/* ---------- islands (bar layout) ---------- */
const DEFAULT_ISLANDS = ['clock', 'limits', 'timer', 'system', 'todo', 'stash', 'quick'];
const KNOWN_ISLANDS = new Set(DEFAULT_ISLANDS);

function validateIslands(list) {
  if (!Array.isArray(list) || list.length === 0) throw new Error('islands must be a non-empty list');
  const seen = new Set();
  for (const name of list) {
    if (!KNOWN_ISLANDS.has(name)) throw new Error(`unknown island: ${name} (known: ${[...KNOWN_ISLANDS].join(', ')})`);
    if (seen.has(name)) throw new Error(`duplicate island: ${name}`);
    seen.add(name);
  }
  return [...list];
}

/* ---------- system snapshot ---------- */
function systemStats() {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  let disk = null;
  try {
    const stats = fs.statfsSync(os.homedir());
    disk = {
      totalBytes: stats.blocks * stats.bsize,
      freeBytes: stats.bavail * stats.bsize,
    };
    disk.usedPercent = round1((1 - disk.freeBytes / disk.totalBytes) * 100);
  } catch { disk = null; }
  return {
    hostname: os.hostname(),
    platform: `${os.platform()} ${os.arch()}`,
    cpuCount: os.cpus().length,
    loadAverage: os.loadavg().map(round1),
    memory: {
      totalBytes: totalMem,
      freeBytes: freeMem,
      usedPercent: round1((1 - freeMem / totalMem) * 100),
    },
    disk,
    uptimeSeconds: Math.round(os.uptime()),
  };
}

module.exports = {
  clamp, round1, formatBytes, formatDuration,
  parseLimits, ringSvg,
  looksSecret, classifyStash, addStash, searchStash, STASH_CAP,
  addTodo, listTodos,
  createTimer, timerState, pauseTimer,
  calc, parseQuick, parseClock, SEARCH_ENGINES,
  DEFAULT_ISLANDS, validateIslands,
  systemStats,
};
