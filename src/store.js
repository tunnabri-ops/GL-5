'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DEFAULT_ISLANDS } = require('./core');

function defaultState() {
  return { stash: [], todos: [], timers: [], islands: [...DEFAULT_ISLANDS] };
}

function statePath(dataDir) {
  const dir = dataDir || process.env.GL5_HOME || path.join(os.homedir(), '.gl-5');
  return path.join(dir, 'state.json');
}

function loadState(dataDir) {
  const file = statePath(dataDir);
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { ...defaultState(), ...parsed };
  } catch (err) {
    if (err.code === 'ENOENT') return defaultState();
    throw new Error(`cannot read ${file}: ${err.message}`);
  }
}

function saveState(state, dataDir) {
  const file = statePath(dataDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`);
  fs.renameSync(tmp, file);
  return file;
}

module.exports = { defaultState, statePath, loadState, saveState };
