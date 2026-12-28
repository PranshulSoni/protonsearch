# Program Plugins: Implementation Plan

**Goal:** Anyone describes a card and their AI agent builds it. The agent owns all the logic, in any language, with full use of the PC. Swoop owns the card: the island, the UI elements, the layout and the design rules.

**Status:** Proposed. Nothing here is built. It continues the uncommitted UI kit, rules and card bridge on branch `swoop`.

## What exists and what is missing

| Part | Today |
|---|---|
| Card frame, UI kit, layouts, UI rules | Done (`card-kit.html`, `plugin_rules.rs`, `AUTHORING.md`) |
| Creating a plugin through MCP or a Swoop agent | Done. New plugins wait switched off |
| A card talking to its logic (`swoop.call`) | Done, but the logic can only be sandboxed JavaScript |
| **Logic as a real program, in any language** | **Missing** |
| **Live updates pushed to the card** | **Missing** |
| **Plugins with more than two files** | **Missing** |
| **An agent seeing why its plugin failed** | **Missing** |

## How it will work

```
 the agent's program  <-- JSON lines -->  Swoop  <-- messages -->  card.html
 any language, full PC access             starts, stops,           sandboxed,
 (the AI's part)                          passes messages          UI kit and rules
```

A plugin names its program in the manifest:

```json
{ "run": ["python", "app.py"], "card": "card.html" }
```

The first word is `python`, `node`, `powershell` or a file in the plugin's folder. The program reads one JSON message per line and prints one per line:

| Direction | Message | Meaning |
|---|---|---|
| to program | `{"config": {"city": "Pune"}}` | First line: the user's settings |
| to program | `{"id": 1, "call": "closeGames", "args": {}}` | The card asked for something |
| from program | `{"id": 1, "value": 3}` or `{"id": 1, "error": "No games are open."}` | The answer |
| from program | `{"show": {"temp": 62}}` | New data for the card, any time |
| from program | `{"alert": "GPU is too hot"}` | Open the island and say this |

In the card, `swoop.call("closeGames")` works as it does now, and `swoop.onShow((data) => ...)` receives live data. Swoop keeps the last `show`, so a card opens with data already on it.

There is no Swoop library to install. Any language that can read and print a line works.

## Decisions

1. **Two kinds of logic.** `main.js` stays for plugins that need no PC access (converters, web APIs, launcher results): sandboxed, no warning. `run` is for everything else. The guide tells agents to use `main.js` when it is enough, so the warning keeps its meaning.
2. **One clear permission.** A plugin with `run` shows "Runs its own program with full access to your PC" and must be turned on by the user, once. There is no prompt per command: Swoop can't limit such a program, and pretending otherwise would mislead.
3. **Updates follow today's rule.** An agent's update to its own approved plugin stays on. This gives agents no new power: Swoop's agents already run PowerShell, and outside agents have their own shell. A plugin changed by anyone else, or one that gains `run`, switches off until approved.
4. **One process per plugin,** owned by the Rust side, not one per window.
5. **It runs when needed.** The program starts when its card first opens and stops 60 seconds after the island closes. `"background": true` keeps it running while Swoop runs, for timers and alerts, and the card on the Plugins page says so.
6. **Nothing is left behind.** Each program goes in a Windows job object that dies with Swoop, even if Swoop crashes. The agent code's `taskkill` can't promise that.
7. **Languages.** PowerShell is on every PC. Python runs through `uv`, which fetches Python and any packages listed at the top of the script. Node is used if installed. If something is missing, the card says what and offers to install it with winget, as Swoop already does for Tesseract.
8. **The card stays sandboxed HTML with the UI kit.** No second, JSON-described UI system.

## Phases

Each phase ends usable and tested. Phases 1 and 2 together are the first version worth showing people.

### Phase 1: Run a program behind a card

- Manifest: `run`, `background`. Plugins may hold up to 50 text files, 4 MB in total, plain names only (`plugins.rs`).
- New `plugin_program.rs`: start, stop, job object, message passing, 15-second call timeout, up to 3 restarts, then "stopped" with a Restart button. Output lines are capped at 1 MB. The process never opens a console window.
- A folder that survives updates, given to the program as `SWOOP_DATA`.
- `swoop.call` goes to the program when there is one; `swoop.onShow` added to the kit. All programs stop in the existing exit hook.
- Plugins page: the full-access line, and a confirmation when turning such a plugin on.

**Done when:** a PowerShell card shows live CPU use and a button closes Notepad, in the real app. Tests cover call, error, push, timeout, crash and restart. Killing Swoop leaves no process behind.

### Phase 2: Agents build it well

- `AUTHORING.md`: when to use `run`, the message table, and one full example each in PowerShell and Python.
- `create_plugin` also accepts a `folder`, through MCP and in Swoop. A Swoop agent then writes normal files instead of squeezing a whole program into one line of JSON, which is the weakest step today.
- Each plugin keeps a short log: program output, errors, card errors. A new MCP tool, `plugin_status`, returns it with whether the plugin is on and running. Swoop's own agent reads the same file.
- `list_plugins` also reports which languages this PC has.
- `plugin_rules.rs`: checks for `run` (the file exists, `onShow` or `call` is used, no waiting loop without a pause where that is easy to spot).

**Done when:** a real Claude Code session and a real Swoop agent each build a working card from one sentence, and each fixes a deliberately broken one from `plugin_status` alone. This needs your Claude Code login and an AI provider for Swoop working again.

### Phase 3: Feel like a Dynamic Island

- `alert` opens the island with the plugin's logo and message, reusing the reminder alert. At most one every 10 seconds per plugin, and each plugin can be muted.
- Setting type `secret` for API keys: hidden on screen, encrypted with Windows (DPAPI) instead of plain text.
- `plugin_status` can include a picture of the card, so agents that see images can check their own design.

**Done when:** a Python timer in the background pops the island open when it ends.

### Phase 4: Share them

- "Share" on a plugin you made saves the package file the Store needs.
- Program plugins allowed in the Plugin Store as readable source only: no `.exe`, no hidden code, checked by you before merging, labelled "Full access". Every Store update asks again.
- Microsoft Store: the listing must describe plugins that run programs. Policy 10.2 allows downloaded code only when it matches the described features. The packaged app also needs a command alias so `--mcp` can be started from outside.

**Done when:** a program plugin installs from a test registry, and an update switches it off until approved.

## Risks

| Risk | What we do |
|---|---|
| A harmful plugin | Honest warning, off by default, source-only Store with review. Swoop can't contain a program once it runs |
| Antivirus blocks scripts | Plain readable files, no encoded commands. Unsigned `.exe` files may still be blocked, so the guide prefers scripts |
| Python or Node missing | PowerShell as the guide's default; one-click install for the rest |
| Programs that eat CPU or battery | Stopped when the island closes unless `background`; the Plugins page shows what is running |
| Swoop agents on weak models write poor plugins | Rule checks, the log and "Ask the agent to fix it" |

## Not in this plan

- A small always-visible pill for live activities, like a running timer. It is the natural next step after Phase 3, but it changes how the island itself behaves.
- Limiting what a program can do. That needs a separate Windows sandbox and would break "anything".
- Program plugins adding launcher results. `main.js` covers those.
