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
- `version`: `major.minor.patch`. An update keeps the id and never lowers the version.
- `apiVersion`: always `1`.
- `main` (a `.js` name) and `card` (a `.html` name): include at least one.
- The package's `files` holds the text of exactly the files the manifest names, each at most 512 KiB. Or skip the package: put `manifest.json` (only the manifest) and those files in a folder and give `create_plugin` its full path as `folder`.
- `run`, `files` and `background` in the manifest: see "run" below.
- `replaces` (optional): the id of one of Swoop's own cards. While the plugin is on, its card takes that card's place. See "Editing Swoop's own cards".
- `permissions`: only what is needed. `network` allows `fetch` to the internet in main.js, and `https:` pictures and sound in the card; `local-network` allows `fetch` to this PC and its network (Home Assistant, Ollama, a printer); `clipboard` allows copying text; `pai` lets the Swoop agent see its results and run its commands.
- `config`: settings shown on the plugin's card in Swoop. `type` is `text`, `number` or `boolean`. Ask for API keys here; never put one in the code.
- `icon`: the logo, a square SVG with a 48x48 viewBox and a full-size rounded background, as `data:image/svg+xml,` plus the URL-encoded SVG. Always include one.
- `photo`: the picture at the top of the plugin's card, 16:9 (340x190), as a `data:image/...` URI. An SVG that shows the plugin in use works well. Leave it out and Swoop draws the island card's shape with your logo and name. The whole manifest must stay under 512 KiB.
- `description`: one short line (up to 80 characters) that says what to do, such as "Type flip to toss a coin."
- `dependencies` (optional): other plugin id to minimum version.

## main.js: results and commands

Runs in a Web Worker. There is no DOM, `window`, `localStorage`, `indexedDB` or `navigator`; save data with `swoop.storage`. The file runs once per Swoop window, so never act on a timer in it: work when asked.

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

In the card, `swoop` has `call(name, args)`, `onShow(fn)` for live data from its program, `storage.get/set`, `open(url)` and `copy(text)`. `open` and `copy` only work right after a click. An error nobody catches is shown to the user at the bottom of the card, so throw messages people understand.

### UI kit

Plain HTML already looks right: `button`, `input`, `select`, `textarea`, `progress`, `h2`, `a`, `img`. Use these classes before writing CSS:

| Class | For |
|---|---|
| `hero` | The one big value: first child is large, the rest is its caption |
| `row` | Things side by side; add `grow` to what should stretch |
| `grid` of `tile` | Two to six facts: `<div class="tile"><span class="muted">Wind</span><strong>9 km/h</strong></div>` |
| `list` | `<ul class="list"><li><span class="grow">Name</span><span class="muted">3 min</span></li></ul>` |
| `button.primary` | The main action, at most one |
| `button.icon` | A square button with one symbol; needs `aria-label` |
| `badge`, `muted`, `empty`, `error` | A small label, secondary text, nothing-here text, a problem |

Colours: `var(--fg)`, `var(--fg-2)`, `var(--fg-3)` for text, `var(--raised)`, `var(--hover)`, `var(--line)` for surfaces, `var(--good)`, `var(--bad)`, `var(--accent)`. Set your own accent once: `<style>:root { --accent: #f2616b }</style>`.

### Pick one layout

| The plugin is for | Layout, top to bottom |
|---|---|
| Glancing (rates, scores, status) | `hero`, then a `grid` of up to four tiles |
| Controlling (lights, player, timer) | `hero` with the current state, then a `row` of buttons |
| Working through items (tasks, news, feeds) | `row` with an input or filter, then a `list` |
| Turning input into output (convert, translate, calculate) | `hero` with the answer, then the inputs, updating as they type |
| Following progress (habits, downloads, goals) | `hero`, then `progress`, then one button |

### UI rules

1. **One job per card.** The answer comes first and biggest; details after; actions last.
2. **Readable in one second.** At most one `hero`, one primary button and about 40 words. No intro text, no instructions, no plugin name: Swoop shows it.
3. **Say it plainly.** Sentence case, everyday words, buttons start with a verb. No jargon, codes or raw errors.
4. **The same look as every other card.** Rounded blocks of `var(--raised)` on the island, no outlines or boxes in boxes, no shadows. Let the kit set sizes and corners.
5. **Swoop's colours and one accent.** Every other colour must mean something, such as a chart line. The card must work in light and dark, so never hard-code text or background colours. No gradients or glows as decoration.
6. **Always show a state:** loading (keep the old value or show "–", disable the button), empty (say what to do), error (say what happened and offer a retry). Never a blank card.
7. **Everything works by keyboard.** Real `<button>` elements, a label or `aria-label` on every input and icon button. Never remove the focus outline or catch Escape.
8. **Text is 11 px or larger;** controls are at least 34 px high.
9. **Motion explains a change,** lasts under 300 ms and uses `transform` or `opacity`. Nothing moves forever.
10. **Remember for the user.** Save their last choice with `swoop.storage` and open on it.
11. **Fit first.** Aim for under 350 px. Long lists scroll inside `list`.

Swoop checks many of these when the plugin is saved. A refused plugin comes back with every reason: fix them all and send the whole plugin again.

## Editing Swoop's own cards

Small changes (a name, a colour, hiding a part, another size or layout) don't need a plugin: use `edit_card`. It applies at once and `reset` undoes everything. To rebuild a card completely, make a plugin with `card` and `"replaces": "weather"`.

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

- `accent` is `#rrggbb`; Swoop picks the text colour on it.
- `css` only applies inside the card, and wins over Swoop's own styles. `:scope` is the card itself. Use the colours `var(--ps-fg)`, `var(--ps-fg-2)`, `var(--ps-fg-3)`, `var(--ps-raised)`, `var(--ps-hover)` and `var(--ps-hi)` (the accent), so light and dark keep working. No `@import`, `url()` or `@keyframes`.
- `hide` and `css` replace what was there before; other fields stay. Cards are 465-520 px wide and at most 460 px high.

## Before you hand it over

- Check the logic. For main.js, with Node: `new Function("swoop", code)({ config: {}, onSearch: (f) => console.log(f("flip")), onCommand() {} })`.
- Read the UI rules once more against your card: is the answer the biggest thing on it, and could any text go?
- Tell the user what it does, what to type if it has commands, and what it asks for. Say plainly that a plugin with `run` gets full access to their PC.
- A new plugin made by an AI agent is saved switched off. The user reviews it and turns it on in Swoop > Plugins. Later updates to it stay on, unless they ask for a new permission or add `run`.
