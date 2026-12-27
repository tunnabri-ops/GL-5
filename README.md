# GL-5

A glass island bar that lives in your browser: AI plan limits as rings that
empty as you use them, a focus timer, to-dos, a clipboard stash, machine
stats, and one-line quick capture — in one zero-dependency Node.js folder.
No account, no telemetry, nothing leaves your machine.

Inspired by [fursonek/smooth](https://github.com/fursonek/smooth), the glass
Windows 11 shell whose island bar keeps AI plan limits one glance away.
GL-5 takes that idea to any OS through the browser, with its own original
code.

## Quick start

Requires Node.js 18 or newer. There is nothing to install.

```sh
git clone https://github.com/tunnabri-ops/GL-5.git
cd GL-5
node bin/gl-5.js serve
# open http://127.0.0.1:4750/
```

With a limits file (re-read on every refresh, so any tool that keeps it
updated keeps the rings current):

```sh
node bin/gl-5.js serve --limits examples/limits.json
node bin/gl-5.js demo          # sample limits + quick lines, no server
```

## Plan limits

GL-5 reads the small JSON shape several tools already emit. `used` is a
percentage unless `of` is present; `resets_at` may be an ISO date/datetime
or Unix seconds; `minutes` is the length of the window:

```json
{
  "name": "Coding plan",
  "windows": [
    { "label": "5-hour window", "used": 62, "resets_at": "2026-12-27T18:00:00", "minutes": 300 },
    { "label": "Weekly", "used": 410, "of": 1000, "resets_at": "2026-12-30", "minutes": 10080 }
  ]
}
```

A list of accounts, or `{ "accounts": [...] }`, works too. For each window
GL-5 shows the percentage left, an `ok` / `warn` (≤25% left) / `critical`
(≤10% left) / `reset-due` status, and — when the window length is known —
a pace projection: whether the limit will last until it resets at the
current burn rate, and roughly when it runs out if not.

```sh
node bin/gl-5.js limits limits.json
node bin/gl-5.js limits https://example.com/my-limits.json   # https only
```

Anything that can write that file can put a limit on your bar: a cron job, a
status-line script, a budget tracker. GL-5 never signs in anywhere to fetch
limits for you.

## Quick capture

One line in, one action out — in the web panel or the CLI:

| You type | GL-5 does |
| --- | --- |
| `timer 10 tea` / `timer 90s` / `focus` | starts a timer (focus = 25 min) |
| `Dentist at 3 pm tomorrow` | adds a to-do due then |
| `todo call Sam` | adds a to-do |
| `stash https://example.com` | saves it to the stash |
| `gh glass taskbar` / `yt lo-fi` / `npm left-pad` / `web …` | search shortcut |
| `12*8+4` / `sqrt(144)` | safe calculator (hand-written parser, no `eval`) |
| anything else | web search |

## The stash

A clipboard history you control: paste text, links, colours, emails or code
snippets; they are classified, deduplicated, searchable and pinnable.
Unpinned items are capped at 100, pinned items are kept. Anything that
looks like a secret — an API key, a private key block, a `password = …`
line — is refused and never written to disk.

## CLI

```sh
node bin/gl-5.js serve [--port 4750] [--limits limits.json]
node bin/gl-5.js limits <file.json | https://…>
node bin/gl-5.js quick "<line>"
node bin/gl-5.js calc "<expression>"
node bin/gl-5.js stash add|list|pin|remove
node bin/gl-5.js todo add|list|done|remove
node bin/gl-5.js timer <minutes> [label] | list | cancel <id>
node bin/gl-5.js stats
node bin/gl-5.js mcp        # MCP stdio server, 5 read-mostly tools
```

State (stash, to-dos, timers, island layout) lives in
`~/.gl-5/state.json`, written atomically; override with `GL5_HOME` or
`--data <dir>`. The island order is configurable through
`POST /api/islands` (`clock`, `limits`, `timer`, `system`, `todo`,
`stash`, `quick`).

## MCP

`node bin/gl-5.js mcp` speaks MCP over stdio with five tools for coding
agents: `gl5_limits`, `gl5_quick_parse`, `gl5_stash_search`,
`gl5_todo_list` and `gl5_stats`. They read and parse; none of them deletes
anything.

## Honest limits

- GL-5 is a browser bar, not an OS shell: it cannot replace your taskbar,
  switch windows, read your real clipboard history, or show notifications
  from other apps. The stash holds what you paste into it.
- It does not sign in to any AI provider. Limit numbers come from a JSON
  file or https address you supply.
- The server binds to `127.0.0.1` by default and has no accounts or
  authentication — do not expose it to a network you do not trust.
- Quick-capture times understand `today` / `tomorrow` and 12/24-hour
  clocks, not full natural language.

## Tests

```sh
npm test    # 22 tests, node:test, no dependencies
```

## Licence

MIT — see [LICENSE](LICENSE).
