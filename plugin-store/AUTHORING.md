# Writing a Swoop plugin

Swoop is a Dynamic Island for Windows that people shape with plugins. **Swoop owns the frame, the look and the rules; the plugin owns everything inside.** A plugin can add:

- an **island card** (`card.html`): its own panel in the Dynamic Island, for looking at something or controlling it
- **launcher results and commands** (`main.js`): answers while the user types
- **a program of its own** (`run`): any language, any library, anything a program can do on this PC, shown on its card

Pick the card when the user wants to see or adjust something, results when typing is faster, both when both are true. No build step.

| The plugin needs | Use |
|---|---|
| Web APIs, home devices, saved data, links, copying text | `card.html` with `main.js`: plain JavaScript in a sandbox, no packages |
| Apps, files, hardware, Windows, another language or its libraries, live data | `card.html` with `run` |

A plugin can't send notifications or work while Swoop is closed. If the request needs one of those, say so instead of faking it.

## Package

```json
{
  "manifest": {
    "id": "coin-flip",
    "name": "Coin Flip",
    "version": "1.0.0",
    "description": "Type \"flip\" to toss a coin.",
    "author": "Your name",
    "apiVersion": 1,
    "permissions": ["clipboard"],
    "main": "main.js",
    "config": [{ "key": "sides", "label": "Sides", "type": "number", "default": 2 }]
  },
  "files": { "main.js": "swoop.onSearch(...)" }
}
```

- `id`: 2-40 lowercase letters, digits or dashes. It can't be a built-in plugin's id.
- `version`: `major.minor.patch`, starting at `1.0.0`. An update keeps the id and raises the version: the last number for a fix, the middle one for something new. A version that isn't finished ends in `-beta.1`, `-beta.2`...
- `apiVersion`: always `1`.
- `main` (a `.js` name) and `card` (a `.html` name): include at least one.
- The package's `files` holds the text of exactly the files the manifest names, each at most 512 KiB. Or skip the package: put `manifest.json` (only the manifest) and those files in a folder and give `create_plugin` its full path as `folder`.
- `run`, `files` and `background` in the manifest: see "run" below.
- `replaces` (optional): the id of one of Swoop's own cards. While the plugin is on, its card takes that card's place. See "Editing Swoop's own cards".
- `permissions`: only what is needed. `network` allows `fetch` to the internet in main.js, and `https:` pictures and sound in the card; `local-network` allows `fetch` to this PC and its network (Home Assistant, Ollama, a printer); `clipboard` allows copying text; `pai` lets the Swoop agent see its results and run its commands.
- `config`: the plugin's settings, shown on its page in Swoop. See "Settings". Ask for API keys here; never put one in the code.
- `parts`: parts of the card people may hide, as data-part name to label: `{"chart": "Chart"}` for `<div data-part="chart">`. Name every part that isn't essential.
- `icon`: the logo. See "Logo". Always include one.
- `sample`: example data for the plugin's picture. Always include it. See "The picture". Leave `photo` out: Swoop takes it. The whole manifest must stay under 512 KiB.
- `description`: one short line (up to 80 characters) that says what to do, such as "Type flip to toss a coin."
- `dependencies` (optional): other plugin id to minimum version.

## The picture

When you call `create_plugin`, Swoop draws the plugin with the example data in `sample`, checks it against the UI rules in dark and light, takes a picture and gives it back to you. That picture is the plugin's photo in Swoop and in the Store. If a rule is broken, nothing is saved: fix every reason and send it again.

**Look at the picture**, even when the plugin was saved. Does it look like something Apple would ship? Is it clear in one second what it shows? If text is cut off, a space is empty or things don't line up, improve it and send it again.

For a card:

```json
"sample": {
  "calls": { "forecast": { "now": 24, "sky": "Partly cloudy" } },
  "storage": { "city": "Lisbon" },
  "config": { "units": "Metric" },
  "show": { "city": "Lisbon" }
}
```

- `calls`: for each `swoop.call(name)` the card makes as it opens, what it answers.
- `storage`, `config` and `show`: what `swoop.storage.get`, `swoop.config` and `swoop.onShow` give the card.
- Only what the card uses is needed. main.js and `run` don't run for the picture, and the card has no internet there.

For a plugin that only adds to Search: `"sample": { "query": "flip", "results": [{ "title": "Heads", "subtitle": "Enter copies" }] }`.

Make up realistic data that shows the plugin at its best. Never use the user's own data, names or files: the picture may be published.

## Settings

People like to make a plugin their own, so give them real choices: what it shows, units, how often it updates, limits, defaults, what a button does. Anything you had to pick for the user is a good setting. Give each a default that works, so nothing has to be filled in first, apart from keys.

```json
"config": [
  { "key": "city", "label": "City", "type": "text", "default": "Pune", "placeholder": "London" },
  { "key": "units", "label": "Units", "type": "choice", "options": ["Metric", "Imperial"], "default": "Metric", "group": "Display" },
  { "key": "alert", "label": "Warn me about rain", "type": "boolean", "default": false, "group": "Alerts" },
  { "key": "chance", "label": "When it is at least", "type": "range", "min": 10, "max": 100, "step": 10, "unit": "%", "default": 60, "group": "Alerts", "showIf": { "alert": true } }
]
```

| `type` | The value | Also takes |
|---|---|---|
| `text`, `long` | A short line; several lines | `placeholder` |
| `secret` | A key or password, shown as dots | `placeholder` |
| `number`, `range` | A number; a slider | `min`, `max` (both required for `range`), `step`, `unit` |
| `boolean` | `true` or `false` | |
| `choice`, `many` | One option; a list of options | `options`: at least two texts |
| `color` | `"#rrggbb"` | |
| `date`, `time` | `"2026-12-28"`; `"09:30"`; `""` for none | |
| `list` | A list of short texts, one per line | `placeholder` |

Every field needs `key` (letters, digits, `_`), `label` and a `default` that fits. `description` is a line of help, `group` a heading, and `showIf` hides a field until the others have those values. Read them as `swoop.config.city` in main.js and in the card, or from the first line a program gets. Both start again when a setting changes. A button on the card opens the settings; so does `swoop.settings()`, for an "Add your key" button.

People can already change every card's name, colour, background, size, font and corners, so don't make settings for those.

## main.js: results and commands

Runs in a Web Worker. There is no DOM, `window`, `localStorage`, `indexedDB` or `navigator`; save data with `swoop.storage`. The file runs once per Swoop window, starts when a card or a search first needs it and stops after a few minutes without work, so never act on a timer in it and keep anything that must last in `swoop.storage`: work when asked.

```js
swoop.onSearch((query) => {
  if (query.trim().toLowerCase() !== "flip") return [];
  return [{ title: "Flip a coin", subtitle: "Press Enter", run: "flip", score: 90 }];
});

swoop.onCommand((id) => {
  if (id !== "flip") return null;
  const side = 1 + Math.floor(Math.random() * swoop.config.sides);
  return { copy: String(side), message: `Side ${side}, copied` };
});
```

`onSearch(query)` runs on every keystroke and returns an array (or a promise of one). Return `[]` for queries that aren't yours, so other results aren't buried. Each result needs a `title` and exactly one action, or it is dropped:

- `url`: an http(s) link to open
- `copy`: text to copy, up to 10,000 characters
- `run`: a command id (letters, digits, `.`, `_`, `-`) passed to `onCommand`

`subtitle` and `score` (default 50, higher is nearer the top) are optional. Only the first 8 results are used.

`onCommand(id)` returns `{ copy }`, `{ url }` or `{ message }`; `message` can go with `copy`. It has 2 seconds.

A search has 250 ms. Three slow or failing searches stop the plugin until it is reloaded, so never await the network in `onSearch`. Fetch in the background and answer from memory:

```js
const cache = new Map();
swoop.onSearch((query) => {
  const match = /^gh (\S+)$/.exec(query.trim());
  if (!match) return [];
  const user = match[1];
  if (!cache.has(user)) {
    cache.set(user, null);
    fetch(`https://api.github.com/users/${encodeURIComponent(user)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => cache.set(user, data))
      .catch(() => cache.delete(user));
  }
  const data = cache.get(user);
  const url = `https://github.com/${encodeURIComponent(user)}`;
  return [{ title: data ? `${data.name || user}: ${data.followers} followers` : `Open ${user} on GitHub`, url }];
});
```

### Internet and saved data

`fetch(url, { method, headers, body })` works with any API: there are no CORS limits. `body` is text. It returns a normal `Response`, gives up after 12 seconds and reads up to 4 MB. Always check `response.ok`.

`await swoop.storage.get(key)` and `await swoop.storage.set(key, value)` keep any JSON value on this PC, shared by main.js and the card (about 500,000 characters in total). An unset key gives `undefined`.

## run: a program of its own

For anything on the PC: apps, files, hardware, Windows settings, devices, other languages' libraries. The plugin ships a program in any language, with the user's full access to the PC. You write all of its logic; Swoop starts it, stops it and carries messages between it and the card. Use `main.js` instead when that is enough: a plugin with `run` asks the user for full access.

```json
{ "card": "card.html", "run": ["powershell", "app.ps1"], "files": ["app.ps1"] }
```

- `run`: the command as a list. It starts with `powershell` (on every PC, no install), `python`, `node`, or any program on the PC. `list_plugins` says which languages this PC has. Prefer PowerShell when it does the job.
- `files`: every other file the plugin needs, up to 50 text files and 4 MB in total. Plain names, no folders.
- `background` (optional, `true`): keep running while the island is closed. Only for timers and watching something; otherwise leave it out.

The program and the card talk in lines of JSON, one object per line, UTF-8:

| Direction | Line | Meaning |
|---|---|---|
| to the program | `{"config": {"city": "Pune"}}` | Always the first line: the user's settings |
| to the program | `{"id": 1, "call": "close", "args": {"name": "Game"}}` | The card called `swoop.call("close", { name: "Game" })` |
| from the program | `{"id": 1, "value": 3}` or `{"id": 1, "error": "No game is open."}` | The answer, with the same `id`, within 15 seconds |
| from the program | `{"show": {"cpu": 14}}` | New data for the card, any time. The card gets it in `swoop.onShow((data) => ...)` |

- Swoop keeps the last `show`, so a card that opens again has data at once. Send it when something changes, at most a few times a second.
- When input ends, exit. The program starts when its card opens and stops a minute after the island closes. After three crashes the card offers "Try again".
- Save files in the folder named by the `SWOOP_DATA` environment variable, which is also the working folder. The plugin's own folder is replaced by updates; other files of the plugin sit next to the script.
- Anything printed that isn't a JSON object goes to the plugin's log. Print errors there, never settings: they can hold keys.
- Errors sent as `error` are shown to the user. Say what happened and what to do.
- Never delete, send or change something the user didn't ask for by clicking. No admin rights, no hidden or encoded commands, no installers.

### PowerShell

Windows PowerShell 5.1. Read input this way, so waiting for the card and showing live data work together:

```powershell
# app.ps1
$in = New-Object IO.StreamReader([Console]::OpenStandardInput())
$cpu = New-Object Diagnostics.PerformanceCounter('Processor', '% Processor Time', '_Total')
$config = ($in.ReadLine() | ConvertFrom-Json).config
$read = $in.ReadLineAsync()
while ($true) {
  if ($read.Wait(1000)) {
    if ($null -eq $read.Result) { exit 0 }
    $ask = $read.Result | ConvertFrom-Json
    try {
      switch ($ask.call) {
        'tasks' { Start-Process taskmgr; $value = $true }
        default { throw "This button doesn't work yet." }
      }
      @{ id = $ask.id; value = $value } | ConvertTo-Json -Compress -Depth 5
    } catch {
      @{ id = $ask.id; error = "$_" } | ConvertTo-Json -Compress
    }
    $read = $in.ReadLineAsync()
  }
  @{ show = @{ cpu = [math]::Round($cpu.NextValue()) } } | ConvertTo-Json -Compress -Depth 5
}
```

```html
<!-- card.html -->
<div class="hero" role="status"><span id="cpu">–</span><span>of your processor in use</span></div>
<progress id="bar" max="100" aria-label="Processor use"></progress>
<div class="row"><button class="primary" id="tasks">Open Task Manager</button></div>
<script>
  swoop.onShow((data) => { cpu.textContent = data.cpu + "%"; bar.value = data.cpu; });
  tasks.onclick = () => swoop.call("tasks");
</script>
```

### Python

Runs through uv, which installs the packages listed at the top of the script. The first start can take a minute, so show a loading state.

```python
# app.py
# /// script
# dependencies = ["psutil"]
# ///
import json, sys, threading, time
import psutil

lock = threading.Lock()

def send(message):
    with lock:
        print(json.dumps(message), flush=True)

def live():
    while True:
        memory = psutil.virtual_memory()
        send({"show": {"percent": memory.percent, "free": round(memory.available / 2**30, 1)}})
        time.sleep(2)

config = json.loads(sys.stdin.readline())["config"]
threading.Thread(target=live, daemon=True).start()
for line in sys.stdin:
    ask = json.loads(line)
    try:
        if ask["call"] == "heaviest":
            apps = sorted(psutil.process_iter(["name", "memory_percent"]), key=lambda p: p.info["memory_percent"] or 0, reverse=True)
            send({"id": ask["id"], "value": [p.info["name"] for p in apps[:3]]})
        else:
            send({"id": ask["id"], "error": "This button doesn't work yet."})
    except Exception as error:
        send({"id": ask["id"], "error": f"That didn't work: {error}"})
```

### Build and fix it

1. Write `manifest.json` and the files in a new folder.
2. Test the program alone. It must print a `show` and then exit: `'{"config":{}}' | powershell -NoProfile -ExecutionPolicy Bypass -File app.ps1` or `'{"config":{}}' | uv run --no-project app.py`.
3. Save it with `create_plugin` and the folder's full path.
4. When it is on, `plugin_status` returns its log: what it printed, how it ended, failed calls and errors on the card. If something is wrong, fix the files in the folder and save again.

## card.html: an island card

Swoop draws the island, its size and animation, the plugin's logo and name, the colours and the font. **`card.html` is only the content below that header:** no `<html>`, `<head>` or title needed. The card is about 465 px wide, grows with its content, and scrolls past 350 px.

The card runs in a sandbox. It gets data by asking its own main.js, or its program if it has `run`:

```js
// main.js
swoop.onCall(async (name, args) => {
  if (name === "rate") {
    const response = await fetch(`https://open.er-api.com/v6/latest/${encodeURIComponent(args.from)}`);
    if (!response.ok) throw new Error("Couldn't get the rate. Try again.");
    return (await response.json()).rates[args.to];
  }
});
```

```html
<!-- card.html -->
<div class="hero" role="status"><span id="rate">–</span><span>EUR for 1 USD</span></div>
<div class="row"><button class="primary" id="refresh">Refresh</button></div>
<script>
  const load = async () => {
    refresh.disabled = true;
    try { rate.textContent = (await swoop.call("rate", { from: "USD", to: "EUR" })).toFixed(3); }
    finally { refresh.disabled = false; }
  };
  refresh.onclick = load;
  load();
</script>
```

In the card, `swoop` has `call(name, args)`, `onShow(fn)` for live data from its program, `config`, `storage.get/set`, `open(url)`, `copy(text)`, `toast(text)` for a short "Saved", `ago(date)` for "5 minutes ago", and `settings()`. `open` and `copy` only work right after a click. An error nobody catches is shown to the user at the bottom of the card, so throw messages people understand.

### UI kit

Plain HTML already looks right: `button`, `input`, `select`, `textarea`, `progress`, `h2`, `a`, `img`, `details`, `kbd`. Use these before writing CSS; a card rarely needs more than three lines of its own.

**Text:** `hero` (the one big value: its first child is large, the rest is the caption), `title`, `muted`, `number` (digits that don't jump), `truncate`, `good`, `warn`, `bad`.

**Layout**

| Class | For |
|---|---|
| `row` | Things side by side; `grow` on what should stretch; add `wrap`, `spread` or `center` |
| `split` | Two equal halves, such as a chart next to facts |
| `grid` of `tile` | Two to six facts: `<div class="tile"><span class="muted">Wind</span><strong>9 km/h</strong></div>`. `tile tint` for the one that matters |
| `strip` | A row that scrolls sideways, for tiles or pictures |
| `list` | `<ul class="list"><li><span class="grow">Name</span><span class="muted">3 min</span></li></ul>`; `done` on a finished one |
| `art` | A 52 px picture or icon at the start of a row; `art big` is 96 px |

**Controls**

| Markup | For |
|---|---|
| `button.primary` | The main action, at most one |
| `button.icon` with a `<sw-icon>` | A round button; needs `aria-label`. Add `big` for play or start |
| `button.danger` | Something that removes |
| `segmented` of `button`s with `aria-pressed` | Two to four views or modes |
| `button.toggle` with `aria-pressed` | A large on/off tile with an icon and a name |
| `<input type="checkbox" class="switch">` | An on/off setting in a list |
| `<input type="range">` | A level, such as volume |

**Liquid glass:** add `glass` to a `button`, `toggle`, `segmented`, `tile`, `list`, `art`, `switch` or range: `<button class="glass">Pause</button>`, `<div class="segmented glass">`. It is the island's own glass, in dark and light, and works with `primary` and `tint`. Use it for the controls people touch, or for one group of tiles; when everything is glass, nothing stands out. For a block of your own, use `class="glass"` with your `border-radius`, or `box-shadow: var(--glass-edge)` for only the edge. Never add `backdrop-filter`: there is nothing behind a card to blur, and it makes the island slow.

**Showing data**

```html
<sw-icon name="cloud-rain"></sw-icon>
<sw-ring value="72" max="100" aria-label="Battery">72%</sw-ring>
<sw-chart values="3,5,4,8" labels="Mon,Tue,Wed,Thu" unit=" mm" aria-label="Rain this week"></sw-chart>
<sw-chart type="bars" values="3,5,4,8" aria-label="Visits"></sw-chart>
```

Change them with `setAttribute("value", ...)` or `setAttribute("values", list.join())`: they redraw, and a chart shows each value under the pointer. `badge` and `badge accent` are small labels; `dot good`, `dot warn` and `dot bad` a status, always next to a word. `skeleton` on an element shows it is loading; `empty` is nothing-here text, `error` a problem.

Icons (`name`), drawn in the text's colour; add `filled` for a solid one: activity, alarm-clock, arrow-down, arrow-left, arrow-right, arrow-up, arrow-up-right, battery, bell, bluetooth, book, bookmark, bot, calendar, camera, chart-line, check, chevron-down, chevron-left, chevron-right, chevron-up, circle, clock, cloud, cloud-rain, code, coffee, copy, cpu, credit-card, database, dollar-sign, download, droplet, ellipsis, external-link, eye, file, flame, folder, gamepad-2, gauge, gift, git-branch, globe, hard-drive, hash, headphones, heart, house, image, info, key, laptop, leaf, lightbulb, link, list, lock, mail, map-pin, memory-stick, message-circle, mic, minus, monitor, moon, music, newspaper, package, palette, pause, pencil, phone, plane, play, plug, plus, power, printer, refresh-cw, repeat, rocket, rotate-ccw, search, send, server, settings, share, shopping-cart, shuffle, skip-back, skip-forward, smartphone, smile, snowflake, sparkles, speaker, square, star, sun, table, tag, target, terminal, thermometer, thumbs-up, timer, trash-2, trending-down, trending-up, triangle-alert, trophy, truck, tv, umbrella, upload, user, users, video, volume-2, wallet, wifi, wind, wrench, x, zap.

Colours: `var(--fg)`, `var(--fg-2)`, `var(--fg-3)` for text, `var(--raised)`, `var(--hover)`, `var(--line)` for surfaces, `var(--tint)` for a soft accent surface, `var(--good)`, `var(--warn)`, `var(--bad)`, `var(--accent)`, and `var(--on-accent)` for text on the accent. Set your own accent once: `<style>:root { --accent: #f2616b }</style>`. For corners use `calc(16px * var(--round))`, so the user's choice of corners works.

### Pick one layout

| The plugin is for | Layout, top to bottom |
|---|---|
| Glancing (rates, scores, status) | `hero`, then a `grid` of up to four tiles |
| Watching something change (stocks, weather, sensors) | `hero` with the change in `good` or `bad`, `sw-chart`, a `segmented` for the period |
| Controlling (lights, player, timer) | The current state, then a `row` of round buttons or a `grid` of `toggle`s |
| Working through items (tasks, news, feeds) | `row` with an input or filter, then a `list` |
| Turning input into output (convert, translate, calculate) | `hero` with the answer, then the inputs, updating as they type |
| Following progress (habits, downloads, goals) | `split`: `sw-ring` on the left, facts and one button on the right |
| One thing with a picture (track, person, place) | `row`: `art big`, then `title`, `muted` and buttons |

### UI rules

Swoop's rules, drawn from Apple's Human Interface Guidelines (widgets, Live Activities, charts, app icons), Microsoft's Fluent 2 and WCAG 2.2, and fitted to a small card people glance at.

**What to show**

1. **One job per card.** The answer comes first and biggest; details after; actions last. Leave out what doesn't help with that job.
2. **Readable in one second.** At most one `hero`, one primary button and about 40 words. No intro text, no instructions, no plugin name: Swoop shows it.
3. **Neither empty nor packed.** If it looks bare, show the change over time or what comes next. If it looks full, remove a fact before making anything smaller; swap words for a chart, ring or icon.
4. **Say it plainly.** Sentence case, everyday words, buttons start with a verb. Round numbers and give the unit. No jargon, codes or raw errors.

**How it looks**

5. **Three levels of text, no more:** large for the answer, 14 px for content, 12 px for the rest. Use size, weight and `--fg-2` for importance, not colour. Nothing under 11 px.
6. **Space in steps of 4:** 4 or 8 px inside a group, 12 px between groups. Things that belong together sit closer together; use space, not lines or boxes, to separate them. Line everything up on the same left edge.
7. **The same look as every other card.** Blocks of `var(--raised)` on the island, or the kit's `glass`; no outlines, no boxes in boxes, no shadows of your own. Inner corners are rounder than sharp and never rounder than what they sit in.
8. **Swoop's colours and one accent,** on what matters most only. Every other colour must mean something, and never alone: add a word, sign or icon. The card must work in light and dark, so never hard-code text or background colours. No gradients or glows as decoration, and icons from the kit, not emoji.
9. **Contrast:** at least 4.5:1 for text and 3:1 for large text, icons and chart marks.
10. **Charts:** bars to compare amounts, starting at 0; a line for a trend; a ring for part of a whole. One series, few labels, and the latest value written out next to it.

**How it behaves**

11. **Always show a state:** loading (keep the old value, or `skeleton`), empty (say what to do), error (say what happened and offer a retry), and no key yet (a button to `swoop.settings()`). Never a blank card.
12. **Answer every click at once:** a pressed state, a changed value or `swoop.toast("Saved")`. Disable a button while it works. Let people undo instead of asking "Are you sure?".
13. **Everything works by keyboard.** Real `<button>` elements, a label or `aria-label` on every input, icon button, ring and chart. Never remove the focus outline or catch Escape.
14. **Easy to hit:** controls are at least 34 px high, with 8 px between them.
15. **Motion explains a change,** lasts 100 to 300 ms, easing out, and uses `transform` or `opacity`. Nothing moves forever.
16. **Remember for the user.** Save their last choice with `swoop.storage` and open on it.
17. **Fit first.** Aim for under 350 px. Long lists scroll inside `list`.

Swoop checks many of these when the plugin is saved. A refused plugin comes back with every reason: fix them all and send the whole plugin again.

## Logo

Every plugin has its own, and it must look at home next to the logos of real apps, at 20 px and at 48 px.

- A square SVG, `viewBox="0 0 48 48"`, as `data:image/svg+xml,` plus the URL-encoded SVG, under 12 KB.
- Background: `<rect width="48" height="48" rx="11" fill="...">`, in one strong colour or a soft gradient between two neighbouring ones. Not black, white or grey, and not a colour another of the user's plugins has.
- On it, one symbol for what the plugin does, 24 to 30 px wide and centred. A concrete thing (a moon, a coin, a wave), not a letter, a word or a generic sparkle, robot or gear.
- At most four shapes, filled or with strokes of 3 px or more, round ends. White or a pale tint of the background, at least 3:1 against it.
- No text, no emoji, no outer shadow, no thin detail, no brand's own logo unless the plugin is for that brand.

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="#5b7cfa"/><stop offset="1" stop-color="#3a4fd0"/></linearGradient></defs><rect width="48" height="48" rx="11" fill="url(#g)"/><path d="M33 27.5A11.5 11.5 0 1 1 20.5 15a9 9 0 0 0 12.5 12.5Z" fill="#fff"/></svg>
```

## Editing Swoop's own cards

Small changes (a name, a colour, another size or font, hiding a part, another layout) don't need a plugin: use `edit_card`. It applies at once and `reset` undoes everything. It also works on a plugin's card, with `"card": "plugin:<id>"`; the parts to hide are the ones in its manifest. To rebuild a card completely, make a plugin with `card` and `"replaces": "weather"`.

| Card | Parts you can hide, and style with `[data-part="..."]` |
|---|---|
| `media` | `artwork`, `album`, `progress`, `controls`, `volume`, `output` |
| `weather` | `hours`, `details` |
| `quick-settings` | `connections`, `sliders`, `toggles`, `actions`, `output` |
| `calendar` | `month`, `plan` |
| `reminders` | `add`, `filters`, `list` |
| `notes` | `list` |
| `clipboard` | `filters`, `list` |
| `browser` | `search`, `filters`, `list` |
| `git` | `filters`, `list` |
| `agents` | `add`, `working`, `recent` |
| `swoop` | `suggestions`, `chat`, `add` |
| `search`, `opensky` | none; name, colour and CSS still work |

Every card also has `header`. Hide only what the user asked to hide.

```json
{ "card": "weather", "accent": "#ff9500", "hide": ["details"], "css": "[data-part=hours] { padding-top: 14px }" }
```

- `accent` is `#rrggbb`; Swoop picks the text colour on it. `background` is a colour washed over the top of the card.
- `size` is `small`, `large` or `larger`; `font` is `serif`, `mono`, `narrow` or `hand`; `corners` is `square`. An empty text puts Swoop's own back.
- `css` only applies inside the card, and wins over Swoop's own styles. `:scope` is the card itself. Use the colours `var(--ps-fg)`, `var(--ps-fg-2)`, `var(--ps-fg-3)`, `var(--ps-raised)`, `var(--ps-hover)` and `var(--ps-hi)` (the accent), so light and dark keep working. No `@import`, `url()` or `@keyframes`.
- `hide` and `css` replace what was there before; other fields stay. Cards are 465-520 px wide and at most 460 px high.

## Themes

A theme is the look of the whole island and the app window. `make_theme` makes one and puts it on; `use_theme` puts on one that exists (`list_plugins` names them).

```json
{ "name": "Rainy Tokyo", "background": ["#0d1424", "#2a1238"], "text": "#eef2ff", "accent": "#ff5fa8", "glow": "#c22f86", "pattern": "glow" }
```

- `background`: one to three colours that blend, all dark or all light. Deep or pale with a hint of colour looks better than pure black, grey or a bright colour.
- `accent`: one lively colour for buttons and highlights that stands out from the background.
- Optional: `glow` (light around the island), `pattern` (`stars`, `glow`, `grid`, `lines`, `dots`, `grain`), `font` (`serif`, `mono`, `narrow`, `hand`), `corners` (`soft`, `square`), `cardColors` (each card keeps its own accent) and `css` for the rest. Pick only what fits the idea; two of them are often enough.
- Swoop works out every other colour from these, and moves text and accents until they can be read.

Plugin cards take on the theme by themselves when they use the kit's colours (`var(--fg)`, `var(--raised)`, `var(--accent)`...), so never fix colours in a card that should follow it.

## Before you hand it over

- Check the logic. For main.js, with Node: `new Function("swoop", code)({ config: {}, onSearch: (f) => console.log(f("flip")), onCommand() {} })`.
- Read the UI rules once more against your card: is the answer the biggest thing on it, and could any text go?
- Tell the user what it does, what to type if it has commands, and what it asks for. Say plainly that a plugin with `run` gets full access to their PC.
- A new plugin made by an AI agent is saved switched off. The user reviews it and turns it on in Swoop > Plugins. Later updates to it stay on, unless they ask for a new permission or add `run`.
