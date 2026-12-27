---
name: gl-5
description: Show AI plan / budget limits as rings with pace projection, run timers and to-dos, search a local clipboard stash, and parse one-line quick capture. Use when a user asks how much of a plan limit is left, whether it will last until reset, or wants a timer, to-do or stash lookup without a GUI.
---

# GL-5

Zero-dependency Node.js tool. Run from the repository root; no install step.

## Limits

```sh
node bin/gl-5.js limits limits.json
node bin/gl-5.js limits https://example.com/my-limits.json
```

Input shape: `{ "name": "...", "windows": [{ "label": "...", "used": 62,
"of": 1000, "resets_at": "2026-12-30", "minutes": 10080 }] }`, a list of
accounts, or `{ "accounts": [...] }`. `used` is a percentage unless `of` is
present. Output includes percentage left, status (`ok`/`warn`/`critical`/
`reset-due`) and, when `minutes` is known, whether the window lasts until
reset at the current pace.

To put a limit on the bar, write that JSON to a file and start
`node bin/gl-5.js serve --limits <file>`; the file is re-read on refresh.

## Quick capture, stash, to-dos, timers

```sh
node bin/gl-5.js quick "timer 10 tea"
node bin/gl-5.js quick "Dentist at 3 pm tomorrow"
node bin/gl-5.js stash list <query>
node bin/gl-5.js todo list
node bin/gl-5.js timer list
node bin/gl-5.js stats
```

The stash refuses anything that looks like a secret; never try to store
keys or passwords in it.

## MCP

`node bin/gl-5.js mcp` — stdio MCP server with `gl5_limits`,
`gl5_quick_parse`, `gl5_stash_search`, `gl5_todo_list`, `gl5_stats`.
Read-mostly: no tool deletes anything.
