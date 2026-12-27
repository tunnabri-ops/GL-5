'use strict';
// Minimal MCP stdio server (JSON-RPC 2.0, newline-delimited).
// Read-mostly by design: agents can look at limits, the stash and to-dos,
// and parse a quick-capture line, but cannot delete anything.
const readline = require('node:readline');
const core = require('./core');
const { loadState } = require('./store');

const TOOLS = [
  {
    name: 'gl5_limits',
    description: 'Parse AI plan / budget limit data ({name, windows:[{label, used, of, resets_at, minutes}]}, a list, or {accounts:[...]}) into remaining percentages, status and pace projection.',
    inputSchema: {
      type: 'object',
      properties: { data: { description: 'Limit data in any accepted shape' } },
      required: ['data'],
    },
  },
  {
    name: 'gl5_quick_parse',
    description: 'Parse one quick-capture line ("timer 10", "Dentist at 3 pm tomorrow", "gh rust", "12*8+4") into a structured action without applying it.',
    inputSchema: {
      type: 'object',
      properties: { input: { type: 'string' } },
      required: ['input'],
    },
  },
  {
    name: 'gl5_stash_search',
    description: 'Search the local stash (saved clipboard items). Optional query and kind (text, link, colour, email, code).',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' }, kind: { type: 'string' } },
    },
  },
  {
    name: 'gl5_todo_list',
    description: 'List local to-dos, open first, with overdue flags.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'gl5_stats',
    description: 'Snapshot of this machine: CPU count, load, memory, disk, uptime.',
    inputSchema: { type: 'object', properties: {} },
  },
];

function callTool(name, args = {}, dataDir) {
  switch (name) {
    case 'gl5_limits': return core.parseLimits(args.data);
    case 'gl5_quick_parse': return core.parseQuick(args.input);
    case 'gl5_stash_search': return core.searchStash(loadState(dataDir), args.query, args.kind);
    case 'gl5_todo_list': return core.listTodos(loadState(dataDir));
    case 'gl5_stats': return core.systemStats();
    default: throw new Error(`unknown tool: ${name}`);
  }
}

function runMcp({ dataDir, input = process.stdin, output = process.stdout } = {}) {
  const rl = readline.createInterface({ input });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    const reply = (result) => output.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result })}\n`);
    const fail = (code, message) => output.write(
      `${JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code, message } })}\n`,
    );
    try {
      if (msg.method === 'initialize') {
        reply({
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'gl-5', version: '1.0.0' },
        });
      } else if (msg.method === 'tools/list') {
        reply({ tools: TOOLS });
      } else if (msg.method === 'tools/call') {
        const value = callTool(msg.params.name, msg.params.arguments || {}, dataDir);
        reply({ content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] });
      } else if (msg.method === 'ping') {
        reply({});
      } else if (msg.id !== undefined) {
        fail(-32601, `method not found: ${msg.method}`);
      }
    } catch (err) {
      if (msg.id !== undefined) fail(-32000, err.message);
    }
  });
  return rl;
}

module.exports = { TOOLS, callTool, runMcp };
