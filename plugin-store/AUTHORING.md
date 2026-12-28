# Writing a Swoop plugin

A plugin is one `manifest` plus one or two text files. It can add launcher search results and commands (`main.js`), its own Dynamic Island card (`card.html`), or both. No build step, no packages, no imports: plain JavaScript and HTML.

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
- `permissions`: only what is needed. `network` allows `fetch` in main.js; `clipboard` says the plugin copies text; `pai` lets the assistant Donna see its results and run its commands.
- `config`: settings shown on the plugin's card in Swoop. `type` is `text`, `number` or `boolean`. Ask for API keys here; never put one in the code.
- `icon`: the logo, a square SVG with a 48x48 viewBox and a full-size rounded background, as `data:image/svg+xml,` plus the URL-encoded SVG. Always include one.
- `photo`: the picture at the top of the plugin's card, 16:9 (340x190), as a `data:image/...` URI. An SVG that shows the plugin in use works well. The whole manifest must stay under 512 KiB.
- `description`: one short line that says what to do, such as "Type flip to toss a coin."
- `dependencies` (optional): other plugin id to minimum version.

## main.js: results and commands

Runs in a Web Worker. There is no DOM, `window`, `localStorage`, `indexedDB` or `navigator`, and nothing is kept after a restart.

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

## card.html: an island card

One complete HTML page in a sandboxed frame, about 300 px or wider and at least 260 px tall. Put all CSS and JavaScript inline. Network requests, external scripts, fonts and images are blocked (`data:` images and fonts work), and storage isn't available. The card can't reach `main.js`, `swoop.config` or the rest of the app.

Match the island: `:root { color-scheme: light dark; font-family: "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif }`, `body { margin: 0; padding: 14px; background: transparent; color: CanvasText }`. Label inputs, support the keyboard, and keep animations smooth.

## Before you hand it over

- Check the logic. With Node: `new Function("swoop", code)({ config: {}, onSearch: (f) => console.log(f("flip")), onCommand() {} })`.
- Tell the user what to type, and which permissions it asks for.
- A new plugin made by an AI agent is saved switched off. The user reviews it and turns it on in Swoop > Plugins. Later updates to it stay on, unless they ask for a new permission.
