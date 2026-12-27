'use strict';
const fs = require('node:fs');
const core = require('./core');
const { loadState, saveState } = require('./store');
const { serve } = require('./server');
const { runMcp } = require('./mcp');

const HELP = `GL-5 — a glass island bar for your desk: AI plan limits, timers,
to-dos, a clipboard stash and quick capture. Zero dependencies.

Usage:
  gl-5 serve [--port 4750] [--limits limits.json]   start the bar (127.0.0.1)
  gl-5 limits <file.json | https://…>               show plan/budget limits
  gl-5 quick "<line>"                               timer 10 · Dentist at 3 pm tomorrow
                                                    gh rust · 12*8+4 · todo call Sam
  gl-5 calc "<expression>"                          safe calculator (no eval)
  gl-5 stash add "<text>" | list [query] | pin <id> | remove <id>
  gl-5 todo add "<text>" | list | done <id> | remove <id>
  gl-5 timer <minutes> [label] | list | cancel <id>
  gl-5 stats                                        machine snapshot
  gl-5 demo                                         sample limits + quick lines
  gl-5 mcp                                          MCP stdio server (5 tools)

State lives in ~/.gl-5/state.json (override with GL5_HOME or --data <dir>).
Secrets are refused by the stash. Nothing leaves this machine except an
https limits URL you pass yourself.`;

function printLimits(accounts) {
  for (const account of accounts) {
    console.log(account.name);
    for (const win of account.windows) {
      const amount = win.of !== null ? `${win.used}/${win.of}` : `${win.usedPercent}% used`;
      let line = `  ${win.label}: ${win.remainingPercent}% left (${amount}) [${win.status}]`;
      if (win.resetsAt) line += ` resets ${win.resetsAt.slice(0, 16).replace('T', ' ')}`;
      console.log(line);
      if (win.pace) {
        console.log(win.pace.willLast
          ? `    pace: on track, projected ${win.pace.projectedPercent}% by reset`
          : `    pace: will run out around ${win.pace.exhaustsAt.slice(0, 16).replace('T', ' ')} `
            + `(projected ${win.pace.projectedPercent}% by reset)`);
      }
    }
  }
}

async function loadLimitsSource(source) {
  if (/^https:\/\//i.test(source)) {
    const res = await fetch(source, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`fetching limits failed: HTTP ${res.status}`);
    return res.json();
  }
  if (/^http:\/\//i.test(source)) throw new Error('limits URLs must use https');
  return JSON.parse(fs.readFileSync(source, 'utf8'));
}

async function main(argv) {
  const args = [...argv];
  let dataDir;
  const dataIndex = args.indexOf('--data');
  if (dataIndex >= 0) {
    dataDir = args[dataIndex + 1];
    args.splice(dataIndex, 2);
  }
  const [command, ...rest] = args;

  switch (command) {
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      console.log(HELP);
      return;

    case 'serve': {
      let port = 4750;
      let limitsFile;
      for (let i = 0; i < rest.length; i += 1) {
        if (rest[i] === '--port') port = Number(rest[++i]);
        else if (rest[i] === '--limits') limitsFile = rest[++i];
        else throw new Error(`unknown serve option: ${rest[i]}`);
      }
      const server = await serve({ port, dataDir, limitsFile });
      console.log(`GL-5 bar at http://127.0.0.1:${server.address().port}/ (Ctrl+C to stop)`);
      if (limitsFile) console.log(`Limits read from ${limitsFile} on every refresh.`);
      return;
    }

    case 'limits': {
      if (!rest[0]) throw new Error('usage: gl-5 limits <file.json | https://…>');
      printLimits(core.parseLimits(await loadLimitsSource(rest[0])));
      return;
    }

    case 'quick': {
      const action = core.parseQuick(rest.join(' '));
      const state = loadState(dataDir);
      if (action.type === 'todo') {
        const todo = core.addTodo(state, action.text, action.dueAt);
        saveState(state, dataDir);
        console.log(`To-do added: ${todo.text}${todo.dueAt ? ` (due ${todo.dueAt})` : ''} [${todo.id}]`);
      } else if (action.type === 'timer') {
        const timer = core.createTimer(state, action.label, action.seconds);
        saveState(state, dataDir);
        console.log(`Timer started: ${timer.label}, ${core.formatDuration(timer.totalSeconds)} [${timer.id}]`);
      } else if (action.type === 'stash') {
        const item = core.addStash(state, action.text);
        saveState(state, dataDir);
        console.log(`Stashed (${item.kind}): ${item.text} [${item.id}]`);
      } else if (action.type === 'calc') {
        console.log(`${action.expression} = ${action.result}`);
      } else {
        console.log(`${action.engine} search: ${action.url}`);
      }
      return;
    }

    case 'calc':
      console.log(core.calc(rest.join(' ')));
      return;

    case 'stash': {
      const state = loadState(dataDir);
      const [sub, ...tail] = rest;
      if (sub === 'add') {
        const item = core.addStash(state, tail.join(' '));
        saveState(state, dataDir);
        console.log(`Stashed (${item.kind}) [${item.id}]: ${item.text}`);
      } else if (sub === 'list' || sub === undefined) {
        const items = core.searchStash(state, tail.join(' '));
        if (items.length === 0) console.log('Stash is empty.');
        for (const item of items) {
          console.log(`${item.pinned ? '📌' : '  '} [${item.id}] (${item.kind}) ${item.text}`);
        }
      } else if (sub === 'pin') {
        const item = state.stash.find((entry) => entry.id === tail[0]);
        if (!item) throw new Error(`no stash item with id ${tail[0]}`);
        item.pinned = !item.pinned;
        saveState(state, dataDir);
        console.log(`${item.pinned ? 'Pinned' : 'Unpinned'}: ${item.text}`);
      } else if (sub === 'remove') {
        const before = state.stash.length;
        state.stash = state.stash.filter((entry) => entry.id !== tail[0]);
        if (state.stash.length === before) throw new Error(`no stash item with id ${tail[0]}`);
        saveState(state, dataDir);
        console.log('Removed.');
      } else {
        throw new Error('usage: gl-5 stash add|list|pin|remove');
      }
      return;
    }

    case 'todo': {
      const state = loadState(dataDir);
      const [sub, ...tail] = rest;
      if (sub === 'add') {
        const todo = core.addTodo(state, tail.join(' '));
        saveState(state, dataDir);
        console.log(`To-do added [${todo.id}]: ${todo.text}`);
      } else if (sub === 'list' || sub === undefined) {
        const todos = core.listTodos(state);
        if (todos.length === 0) console.log('No to-dos.');
        for (const todo of todos) {
          const due = todo.dueAt ? ` due ${todo.dueAt.slice(0, 16).replace('T', ' ')}${todo.overdue ? ' (overdue)' : ''}` : '';
          console.log(`${todo.done ? '[x]' : '[ ]'} [${todo.id}] ${todo.text}${due}`);
        }
      } else if (sub === 'done') {
        const todo = state.todos.find((entry) => entry.id === tail[0]);
        if (!todo) throw new Error(`no to-do with id ${tail[0]}`);
        todo.done = !todo.done;
        saveState(state, dataDir);
        console.log(`${todo.done ? 'Done' : 'Reopened'}: ${todo.text}`);
      } else if (sub === 'remove') {
        const before = state.todos.length;
        state.todos = state.todos.filter((entry) => entry.id !== tail[0]);
        if (state.todos.length === before) throw new Error(`no to-do with id ${tail[0]}`);
        saveState(state, dataDir);
        console.log('Removed.');
      } else {
        throw new Error('usage: gl-5 todo add|list|done|remove');
      }
      return;
    }

    case 'timer': {
      const state = loadState(dataDir);
      if (rest[0] === 'list' || rest.length === 0) {
        const timers = state.timers.map((t) => core.timerState(t));
        if (timers.length === 0) console.log('No timers.');
        for (const timer of timers) {
          console.log(`[${timer.id}] ${timer.label}: `
            + `${timer.done ? 'done' : `${core.formatDuration(timer.remainingSeconds)} left`}`
            + `${timer.paused ? ' (paused)' : ''}`);
        }
      } else if (rest[0] === 'cancel') {
        const before = state.timers.length;
        state.timers = state.timers.filter((entry) => entry.id !== rest[1]);
        if (state.timers.length === before) throw new Error(`no timer with id ${rest[1]}`);
        saveState(state, dataDir);
        console.log('Timer cancelled.');
      } else {
        const minutes = Number(rest[0]);
        if (!Number.isFinite(minutes) || minutes <= 0) {
          throw new Error('usage: gl-5 timer <minutes> [label] | list | cancel <id>');
        }
        const timer = core.createTimer(state, rest.slice(1).join(' ') || 'Timer', minutes * 60);
        saveState(state, dataDir);
        console.log(`Timer started: ${timer.label}, ${core.formatDuration(timer.totalSeconds)} [${timer.id}]`);
      }
      return;
    }

    case 'stats': {
      const stats = core.systemStats();
      console.log(`${stats.hostname} · ${stats.platform} · ${stats.cpuCount} CPUs · load ${stats.loadAverage.join(' ')}`);
      console.log(`Memory ${stats.memory.usedPercent}% used `
        + `(${core.formatBytes(stats.memory.totalBytes - stats.memory.freeBytes)} of ${core.formatBytes(stats.memory.totalBytes)})`);
      if (stats.disk) {
        console.log(`Disk ${stats.disk.usedPercent}% used (${core.formatBytes(stats.disk.freeBytes)} free)`);
      }
      console.log(`Uptime ${core.formatDuration(stats.uptimeSeconds)}`);
      return;
    }

    case 'demo': {
      const now = new Date();
      const inFiveHours = new Date(now.getTime() + 5 * 3600 * 1000);
      printLimits(core.parseLimits({
        accounts: [
          {
            name: 'Coding plan (sample)',
            windows: [
              { label: '5-hour window', used: 62, resets_at: inFiveHours.toISOString(), minutes: 300 },
              { label: 'Weekly', used: 410, of: 1000, resets_at: new Date(now.getTime() + 3 * 86400 * 1000).toISOString(), minutes: 10080 },
            ],
          },
          { name: 'API budget (sample)', windows: [{ label: 'Tokens', used: 184, of: 200 }] },
        ],
      }, now));
      console.log('\nQuick lines:');
      for (const line of ['timer 10 tea', 'Dentist at 3 pm tomorrow', 'gh glass taskbar', '12*8+4']) {
        console.log(`  ${line}  ->  ${JSON.stringify(core.parseQuick(line, now))}`);
      }
      return;
    }

    case 'mcp':
      runMcp({ dataDir });
      return;

    default:
      throw new Error(`unknown command: ${command}\n\n${HELP}`);
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`gl-5: ${err.message}`);
    process.exitCode = 1;
  });
}

module.exports = { main, printLimits, loadLimitsSource, HELP };
