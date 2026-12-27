'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const core = require('../src/core');
const { defaultState } = require('../src/store');

const NOW = new Date('2026-12-27T10:00:00Z');

test('limits: percentage windows and status bands', () => {
  const [account] = core.parseLimits({
    name: 'Plan',
    windows: [
      { label: 'A', used: 40 },
      { label: 'B', used: 80 },
      { label: 'C', used: 95 },
    ],
  }, NOW);
  assert.equal(account.windows[0].remainingPercent, 60);
  assert.equal(account.windows[0].status, 'ok');
  assert.equal(account.windows[1].status, 'warn');
  assert.equal(account.windows[2].status, 'critical');
});

test('limits: used/of, list shape and accounts shape', () => {
  const fromList = core.parseLimits([{ name: 'X', windows: [{ label: 'Tokens', used: 40, of: 200 }] }], NOW);
  assert.equal(fromList[0].windows[0].usedPercent, 20);
  const fromAccounts = core.parseLimits({ accounts: [{ windows: [{ used: 10 }] }] }, NOW);
  assert.equal(fromAccounts[0].name, 'Account 1');
  assert.equal(fromAccounts[0].windows[0].label, 'Limit');
});

test('limits: pace projection says whether the window lasts', () => {
  // Halfway through a 300-minute window, 80% used -> projected 160%.
  const resets = new Date(NOW.getTime() + 150 * 60000).toISOString();
  const [account] = core.parseLimits({
    windows: [{ label: '5h', used: 80, resets_at: resets, minutes: 300 }],
  }, NOW);
  const pace = account.windows[0].pace;
  assert.equal(pace.elapsedPercent, 50);
  assert.equal(pace.projectedPercent, 160);
  assert.equal(pace.willLast, false);
  assert.ok(new Date(pace.exhaustsAt) < new Date(resets));
});

test('limits: unix resets_at and reset-due status', () => {
  const past = Math.floor((NOW.getTime() - 60000) / 1000);
  const [account] = core.parseLimits({ windows: [{ used: 10, resets_at: past }] }, NOW);
  assert.equal(account.windows[0].status, 'reset-due');
});

test('limits: invalid data is rejected with a reason', () => {
  assert.throws(() => core.parseLimits(null), /must be an account/);
  assert.throws(() => core.parseLimits({ windows: [] }), /non-empty/);
  assert.throws(() => core.parseLimits({ windows: [{ used: -1 }] }), />= 0/);
  assert.throws(() => core.parseLimits({ windows: [{ used: 1, of: 0 }] }), /> 0/);
  assert.throws(() => core.parseLimits({ windows: [{ used: 1, resets_at: 'soon-ish' }] }), /invalid resets_at/);
});

test('ring svg reflects the remaining percentage and colour band', () => {
  assert.match(core.ringSvg(90), /#34d399/);
  assert.match(core.ringSvg(20), /#fbbf24/);
  assert.match(core.ringSvg(5), /#f87171/);
  assert.match(core.ringSvg(50, { label: 'Weekly' }), /aria-label="Weekly 50% left"/);
});

test('stash: classify, dedupe to front, pin survives the cap', () => {
  const state = defaultState();
  core.addStash(state, 'https://example.com/page', NOW);
  core.addStash(state, '#3b82f6', NOW);
  assert.equal(state.stash[0].kind, 'colour');
  core.addStash(state, 'https://example.com/page', NOW);
  assert.equal(state.stash.length, 2);
  assert.equal(state.stash[0].kind, 'link');

  const pinned = core.addStash(state, 'keep me', NOW);
  pinned.pinned = true;
  for (let i = 0; i < core.STASH_CAP + 5; i += 1) core.addStash(state, `item ${i}`, NOW);
  assert.ok(state.stash.some((item) => item.text === 'keep me'));
  assert.equal(state.stash.filter((item) => !item.pinned).length, core.STASH_CAP);
});

test('stash: secrets are refused, search filters by text and kind', () => {
  const state = defaultState();
  assert.throws(() => core.addStash(state, `sk-${'a'.repeat(24)}`), /secret/);
  assert.throws(() => core.addStash(state, 'password = hunter2'), /secret/);
  assert.equal(state.stash.length, 0);
  core.addStash(state, 'meeting notes about glass', NOW);
  core.addStash(state, 'https://example.com/glass', NOW);
  assert.equal(core.searchStash(state, 'glass').length, 2);
  assert.equal(core.searchStash(state, 'glass', 'link').length, 1);
  assert.equal(core.searchStash(state, 'absent').length, 0);
});

test('todos: open first, earliest due first, overdue flagged', () => {
  const state = defaultState();
  core.addTodo(state, 'later', '2026-12-29T10:00:00Z', NOW);
  const overdue = core.addTodo(state, 'overdue', '2026-12-26T10:00:00Z', NOW);
  const done = core.addTodo(state, 'done already', null, NOW);
  done.done = true;
  const listed = core.listTodos(state, NOW);
  assert.deepEqual(listed.map((t) => t.text), ['overdue', 'later', 'done already']);
  assert.equal(listed[0].id, overdue.id);
  assert.equal(listed[0].overdue, true);
  assert.equal(listed[1].overdue, false);
});

test('timers: remaining, progress, pause and resume', () => {
  const state = defaultState();
  const timer = core.createTimer(state, 'Tea', 600, NOW);
  const at = (seconds) => new Date(NOW.getTime() + seconds * 1000);
  assert.equal(core.timerState(timer, at(60)).remainingSeconds, 540);
  assert.equal(core.timerState(timer, at(300)).progressPercent, 50);
  assert.equal(core.timerState(timer, at(601)).done, true);

  core.pauseTimer(state, timer.id, at(60));
  assert.equal(core.timerState(timer, at(3600)).remainingSeconds, 540);
  core.pauseTimer(state, timer.id, at(120));
  assert.equal(core.timerState(timer, at(180)).remainingSeconds, 480);
  assert.throws(() => core.createTimer(state, 'bad', 0), /between/);
});

test('calc: arithmetic, brackets, powers, functions — no eval', () => {
  assert.equal(core.calc('12*8+4'), 100);
  assert.equal(core.calc('(2+3)^2'), 25);
  assert.equal(core.calc('sqrt(144) + abs(-3)'), 15);
  assert.equal(core.calc('-5 + 10 % 3'), -4);
  assert.equal(core.calc('1/4'), 0.25);
  assert.throws(() => core.calc('1/0'), /division by zero/);
  assert.throws(() => core.calc('process.exit()'), /unknown name/);
  assert.throws(() => core.calc('2 +'), /unexpected/);
});

test('quick: timers, focus, todo, stash and search shortcuts', () => {
  assert.deepEqual(core.parseQuick('timer 10 tea', NOW), { type: 'timer', label: 'tea', seconds: 600 });
  assert.deepEqual(core.parseQuick('timer 90s', NOW), { type: 'timer', label: 'Timer', seconds: 90 });
  assert.deepEqual(core.parseQuick('focus', NOW), { type: 'timer', label: 'Focus', seconds: 1500 });
  assert.equal(core.parseQuick('todo call Sam', NOW).type, 'todo');
  assert.equal(core.parseQuick('stash https://example.com', NOW).type, 'stash');
  const gh = core.parseQuick('gh glass taskbar', NOW);
  assert.equal(gh.engine, 'GitHub');
  assert.match(gh.url, /github\.com\/search\?q=glass%20taskbar/);
});

test('quick: natural due times and calculator lines', () => {
  const dentist = core.parseQuick('Dentist at 3 pm tomorrow', NOW);
  assert.equal(dentist.type, 'todo');
  assert.equal(dentist.text, 'Dentist');
  const due = new Date(dentist.dueAt);
  assert.equal(due.getHours(), 15);
  assert.equal(due.getDate(), new Date(NOW).getDate() + 1);

  const call = core.parseQuick('Call Sam tomorrow at 9', NOW);
  assert.equal(new Date(call.dueAt).getHours(), 9);

  assert.deepEqual(core.parseQuick('12*8+4', NOW), { type: 'calc', expression: '12*8+4', result: 100 });
  assert.equal(core.parseQuick('how do islands work', NOW).type, 'search');
});

test('islands: layout validation', () => {
  assert.deepEqual(core.validateIslands(['clock', 'limits']), ['clock', 'limits']);
  assert.throws(() => core.validateIslands(['clock', 'clock']), /duplicate/);
  assert.throws(() => core.validateIslands(['weather']), /unknown island/);
  assert.throws(() => core.validateIslands([]), /non-empty/);
});

test('formatting and system stats', () => {
  assert.equal(core.formatBytes(1536), '1.5 KB');
  assert.equal(core.formatDuration(3661), '1h 1m');
  assert.equal(core.formatDuration(65), '1m 05s');
  const stats = core.systemStats();
  assert.ok(stats.cpuCount >= 1);
  assert.ok(stats.memory.usedPercent >= 0 && stats.memory.usedPercent <= 100);
  assert.ok(stats.uptimeSeconds >= 0);
});
