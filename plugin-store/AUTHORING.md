# Writing a Swoop plugin

Swoop is a Dynamic Island for Windows that people shape with plugins. **Swoop owns the frame, the look and the rules; the plugin owns everything inside.** A plugin can add:

- an **island card** (`card.html`): its own panel in the Dynamic Island, for looking at something or controlling it
- **launcher results and commands** (`main.js`): answers while the user types

Pick the card when the user wants to see or adjust something, results when typing is faster, both when both are true. No build step, no packages, no imports: plain JavaScript and HTML.

What a plugin can do: call any web API, reach devices on the home network, save data, show live information, pictures and sound, open links and copy text. It can't run programs, read files, send notifications or work while Swoop is closed. If the request needs one of those, say so instead of faking it.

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
- `main` (a `.js` name) and `card` (a `.html` name): include at least one. `files` holds exactly the files named here, each at most 512 KiB.
- `permissions`: only what is needed. `network` allows `fetch` to the internet in main.js, and `https:` pictures and sound in the card; `local-network` allows `fetch` to this PC and its network (Home Assistant, Ollama, a printer); `clipboard` allows copying text; `pai` lets the assistant Donna see its results and run its commands.
- `config`: settings shown on the plugin's card in Swoop. `type` is `text`, `number` or `boolean`. Ask for API keys here; never put one in the code.
- `icon`: the logo, a square SVG with a 48x48 viewBox and a full-size rounded background, as `data:image/svg+xml,` plus the URL-encoded SVG. Always include one.
- `photo`: the picture at the top of the plugin's card, 16:9 (340x190), as a `data:image/...` URI. An SVG that shows the plugin in use works well. The whole manifest must stay under 512 KiB.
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

## card.html: an island card

Swoop draws the island, its size and animation, the plugin's logo and name, the colours and the font. **`card.html` is only the content below that header:** no `<html>`, `<head>` or title needed. The card is about 465 px wide, grows with its content, and scrolls past 350 px.

The card runs in a sandbox. It gets data by asking its own main.js:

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

In the card, `swoop` has `call(name, args)`, `storage.get/set`, `open(url)` and `copy(text)`. `open` and `copy` only work right after a click. An error nobody catches is shown to the user at the bottom of the card, so throw messages people understand.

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
4. **Swoop's colours and one accent.** Every other colour must mean something, such as a chart line. The card must work in light and dark, so never hard-code text or background colours. No gradients or glows as decoration.
5. **Always show a state:** loading (keep the old value or show "–", disable the button), empty (say what to do), error (say what happened and offer a retry). Never a blank card.
6. **Everything works by keyboard.** Real `<button>` elements, a label or `aria-label` on every input and icon button. Never remove the focus outline or catch Escape.
7. **Text is 11 px or larger;** controls are at least 34 px high.
8. **Motion explains a change,** lasts under 300 ms and uses `transform` or `opacity`. Nothing moves forever.
9. **Remember for the user.** Save their last choice with `swoop.storage` and open on it.
10. **Fit first.** Aim for under 350 px. Long lists scroll inside `list`.

Swoop checks many of these when the plugin is saved. A refused plugin comes back with every reason: fix them all and send the whole plugin again.

## Before you hand it over

- Check the logic. With Node: `new Function("swoop", code)({ config: {}, onSearch: (f) => console.log(f("flip")), onCommand() {} })`.
- Read the UI rules once more against your card: is the answer the biggest thing on it, and could any text go?
- Tell the user what to type, and which permissions it asks for.
- A new plugin made by an AI agent is saved switched off. The user reviews it and turns it on in Swoop > Plugins. Later updates to it stay on, unless they ask for a new permission.
