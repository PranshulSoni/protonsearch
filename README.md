<p align="center">
  <img src="assets/brand/logo.png" alt="Swoop logo" width="128" />
</p>

<h1 align="center">Swoop</h1>

<p align="center">
  <strong>Find it. Act on it.</strong><br />
  The search launcher for Windows that finds files, apps, text inside documents and text inside screenshots, in under a millisecond, without anything leaving your PC.
</p>

<p align="center">
  <a href="https://github.com/PranshulSoni/protonsearch/releases/latest"><img alt="Download" src="https://img.shields.io/github/v/release/PranshulSoni/protonsearch?style=for-the-badge&label=Download&color=c0392b" /></a>
  <img alt="Windows 10 and 11" src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078D4?style=for-the-badge" />
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-2ea44f?style=for-the-badge" /></a>
</p>

<p align="center">
  <img src="assets/brand/banner.png" alt="Swoop: Find it. Act on it. Open-source Windows launcher." />
</p>

<p align="center">
  <a href="assets/brand/launch-2.0/video/ProtonSearch-promo-16x9.mp4"><img src="assets/brand/launch-2.0/video/preview.gif" alt="Swoop in action: search, OCR, agents and plugins" width="760" /></a><br />
  <sub>Click for the full 30-second video with sound</sub>
</p>

<p align="center">
  <a href="#install"><strong>Install</strong></a> ·
  <a href="#why-swoop">Why Swoop</a> ·
  <a href="#features">Features</a> ·
  <a href="#speed">Speed</a> ·
  <a href="#how-to-use-it">How to use it</a> ·
  <a href="#privacy">Privacy</a>
</p>

---

## What is Swoop?

Swoop is a launcher. Press **`Alt + Space`** from anywhere in Windows and a small island drops from the top of your screen. Type what you remember and press **`Enter`**.

- A file you saved last month, by part of its name.
- A PDF, by a sentence inside it.
- A screenshot, by a word that appears in the image.
- An app, a setting, a calculation, a Google search.

The same island also holds your clipboard history, music controls, notes, reminders, weather, Git activity and AI agents that work on longer tasks for you. One shortcut, one place, everything on your own PC.

## Why Swoop

Most tools on Windows do one of these things. Swoop does all of them, in one shortcut, and stays fast.

| | **Swoop** | Everything (voidtools) | Windows Search | PowerToys Run / Command Palette | Flow Launcher | Kensaku |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| File and folder names | **Yes** | Yes | Yes | Yes (via Windows Search) | Yes (via plugins) | Yes |
| Text inside documents (PDF, Office, code) | **Yes, indexed** | Slow scan, not indexed | Yes | Via Windows Search | Via plugins | Yes |
| Text inside images and screenshots (OCR) | **Yes, on-device** | No | No | No | No | Yes |
| Launch apps, run commands, calculator | **Yes** | No | Partly | Yes | Yes | No |
| Clipboard history, media, quick settings | **Yes, built in** | No | No | Partly | Via plugins | No |
| AI agents with your own provider | **Yes** | No | No | No | Via plugins | No |
| Plugins and a plugin store | **Yes** | No | No | Yes | Yes | No |
| Dynamic Island interface, liquid glass | **Yes** | No | No | No | No | No |
| No account, no telemetry | **Yes** | Yes | No | Optional | Yes | Yes |
| Open source | **Yes (MIT)** | No | No | Yes | Yes | Yes |

Everything is the classic for instant file names, but it only knows names. Windows Search reads documents, but it is slow to answer and cannot read screenshots. Launchers like PowerToys Run and Flow Launcher are fast to open but hand searching off to one of those two. Swoop has its own engine for names, content and OCR, and puts it behind a launcher with the tools you use every day.

## Features

### Search everything

<p align="center"><img src="assets/brand/readme/search.png" alt="Swoop searching files, folders and apps" width="720" /></p>

- **Files, folders and apps by name.** Typos, partial words and out-of-order words still find the right file. Results are grouped (apps, folders, files, code, documents) and ranked by how often and how recently you use them.
- **Text inside documents.** PDF, Word, Excel, PowerPoint, Markdown, plain text and source code are indexed, so a sentence you remember is enough.
- **Text inside images and screenshots.** On-device OCR reads your screenshots and photos. Search "invoice 4471" and find the screenshot that shows it. Choose Windows OCR (built in), PP-OCR, Indra OCR or Tesseract.
- **Filters.** Narrow to Files, Folders, Apps, Web, Actions or OCR with one click.
- **Actions.** Lock, sleep, restart, empty the Recycle Bin, toggle dark mode, open Task Manager or a terminal, straight from the search box. Anything risky asks first.
- **Calculator** and unit conversions as you type.

### The Dynamic Island

<p align="center"><img src="assets/brand/readme/liquid-glass.png" alt="The Swoop Dynamic Island in liquid glass" width="720" /></p>

The island sits at the top of your screen and gets out of the way when you are done. Scroll or swipe through its cards:

- **Clipboard.** Everything you copied, text and images, searchable and one click to paste again.
- **Media.** Play, pause and skip whatever is playing.
- **Quick settings.** Wi-Fi, Bluetooth, volume and audio output.
- **Reminders and to-do.** Tasks with due dates, kept in one list.
- **Browser history** from every installed browser and profile.
- **Git.** Recent commits and branches across your repositories.

Choose **liquid glass** (the island blurs and tints what is behind it, and you set how much) or **solid black**, in light or dark mode. The island scales to fit both small laptops and large monitors.

### AI agents

<p align="center"><img src="assets/brand/readme/agents.png" alt="An AI agent working on a task in Swoop" width="720" /></p>

Agents take on longer tasks while you keep working: sort a messy Downloads folder, summarise a set of documents, research a topic, draft a reply, find every file related to a project. Each task shows its progress live in the island, keeps a history you can go back to, and can be stopped at any time.

- **Your provider, your key.** OpenAI, Anthropic, OpenRouter or any OpenAI-compatible endpoint, including local models. Your key stays on your PC, and a remote endpoint must use HTTPS.
- **You stay in control.** Every step an agent takes (each file it reads, each command it runs) shows up live, and you can stop it at any time. Agents can't change Swoop itself; its own AI does that, below.
- **Your choice of agent.** Claude Code, Codex or Gemini CLI with the plan you already have, or your own API keys, which run on [Pi](https://www.npmjs.com/package/@earendil-works/pi-coding-agent), an open-source agent runtime Swoop sets up when you add a key.
- Agents are optional and never run unless you start one.

### The Swoop agent

Type what you want in the Swoop card and it does it: find a file, set a reminder, change a setting, make a new card, or restyle one that is already there. "Make the Media card green" works, and so does "make a card that shows my CPU and memory".

It runs on the AI you connect in the card: Claude Code, Codex or Gemini CLI with the plan you already have, an API key of your own, or a local model. Pick the model, and how much it thinks, next to the message box.

You can also edit cards yourself: open any card's page in **Plugins** and choose **Edit this card**. Every edit can be reset.

### Plugins

<p align="center"><img src="assets/brand/readme/plugins.png" alt="The Swoop Plugins page" width="720" /></p>

Swoop is built to grow. Every plugin can be turned on or off, and its settings live inside its own card. Drag the cards on the Plugins page to reorder them, or hold the dots in the island and drag there.

| Plugin | What it does |
|---|---|
| **Notes** | Quick notes in the island. `Alt + Shift + N` starts a new one. |
| **AirDrop** | Drag files onto the island and send them to a nearby iPhone. Needs [nekodrop](https://github.com/zheznanohana/nekodrop), a free app. |
| **Weather** | Current weather and the forecast for your city. |
| **Calendar** | See your month, and pin notes to a day. |
| **Unit Converter** | `10 km to mi`, `72 f in c`, data sizes and more. |
| **Google Search** | Type `g` and a question to search Google. |
| **Google Lens** | Select part of your screen and search it as an image. |
| **Swoop** | The agent described above. |

#### Let an AI agent build your plugin

Swoop gives every plugin its frame, look and rules, and the agent builds the rest. Plugins can call web APIs, talk to devices on your network, save data, and add cards to the island or results to the launcher.

- **In Swoop:** open the Swoop card and describe what you want, such as "make a card that flips a coin". When it finishes, click **Add card**. Ask for a change later, in any chat, and click **Update card**.
- **In the AI app you already use:** open **Plugins > New card**, choose **Use MCP plugin** and click **Connect**. Swoop finds Claude, Claude Code, Codex, Cursor, VS Code (Copilot), Gemini CLI, Antigravity, Windsurf and OpenCode on your PC and adds itself, tests the connection and tells you when the app has found it. Then ask for a card there; it pops up on your island with an **Add card** button.
- **In any other MCP client:** click **Copy setup** on the same page, or add a stdio server that runs `Swoop.exe` with the argument `--mcp`:

```json
{ "mcpServers": { "swoop": { "command": "C:\\path\\to\\Swoop.exe", "args": ["--mcp"] } } }
```

New plugins arrive switched off, and the island asks before adding one. After that, your agent's updates load within a few seconds; one that asks for a new permission switches the plugin off again until you approve it.

More plugins arrive through the built-in **Plugin Store**, where you can pick a version or try betas, and publish your own. Every package is checked against its published SHA-256 before it installs, and plugins only get the permissions they declare.

## Command line

Swoop puts a `swoop` command in your PATH the first time it starts. It does what the app does, so you, a script or an AI agent never need to click:

```powershell
swoop search holiday photos
swoop show media
swoop plugins off weather
swoop cards edit weather name="My sky" accent=#ff8800
swoop open spotify
swoop remind Pay rent friday 9am monthly
swoop settings set glass on
swoop look app window.png
```

`swoop` alone shows a few examples, `swoop help` every command, and `swoop help plugins` one of them. Answers are short text; `--json` gives programs and AI agents all the data. The exit code is 0 when it worked, and errors say what to do. `swoop call` lists and runs every function Swoop has. Commands that give a plugin access or delete something need `--yes`. It only works for you, on this PC.

## Speed

Swoop has its own search engine, written in Rust, and it is built for speed first.

| | **Swoop** (measured) | Kensaku (published) |
|---|---|---|
| File name search, 100,000 files | **0.42 ms** average, p99 about 1.5 ms | 3.1 to 18 ms average |
| File name search, 1,000,000 files | **2.5 ms** average, 7.2 ms p95 | not published |
| Memory per indexed file | **about 127 bytes** | about 128 bytes |
| Folder scan | **about 16,000 files/s** | about 10,000 files/s |
| OCR | **about 39 screenshots/s** (4 parallel workers) | about 17 screenshots/s |

That means results update on every keystroke, even with a million files, and a whole drive of screenshots becomes searchable in minutes.

Swoop numbers come from our open benchmark harness (`crates/ps-bench`) on an AMD Ryzen AI 9 laptop with synthetic corpora of 100,000 and 1,000,000 files; the full method and raw results are in [docs/performance](docs/performance/BENCHMARKS.md). Kensaku's numbers are the ones it publishes for Windows. They come from different machines, so treat the comparison as a guide, not a lab test. Everything and Windows Search do not offer a scriptable interface we could measure the same way, so they are compared on features above, not on milliseconds.

## Install

### Microsoft Store

<a href="https://apps.microsoft.com/detail/9P41X37F6T1J?mode=direct"><img src="https://get.microsoft.com/images/en-us%20dark.svg" width="200" alt="Get it from Microsoft Store"/></a>

Free, signed by Microsoft, installs without a security warning and updates itself.

### One command (PowerShell)

```powershell
irm https://raw.githubusercontent.com/PranshulSoni/protonsearch/main/scripts/install.ps1 | iex
```

Downloads the latest installer from GitHub, checks it against the release's `SHA256SUMS.txt` and runs it. No "Windows protected your PC" warning. [Read the script](scripts/install.ps1) first if you like.

### Download

1. Go to the [latest release](https://github.com/PranshulSoni/protonsearch/releases/latest).
2. Download **`Swoop_x.y.z_x64-setup.exe`** and run it. Windows may ask for permission to install.
3. Press **`Alt + Space`**.

> **"Windows protected your PC"?** The installer is not code-signed yet, so SmartScreen may warn you. Click **More info**, then **Run anyway**, or use the command above. Every release lists the installer's SHA-256 checksum so you can check the file is the real one.

### winget (coming soon)

```powershell
winget install PranshulSoni.ProtonSearch
```

Works once Microsoft approves the package ([microsoft/winget-pkgs#497721](https://github.com/microsoft/winget-pkgs/pull/497721)).

### Requirements

- Windows 10 or Windows 11, 64-bit.
- Microsoft Edge WebView2. It is part of Windows 11; on Windows 10 the installer adds it if it is missing.

Coming from ProtonSearch? Your settings and index are brought over on first run, and your old data is left untouched.

## How to use it

| Press | To |
|---|---|
| `Alt + Space` | Open or close the island |
| Type | Search files, folders, apps, documents and screenshots |
| `Up` / `Down`, then `Enter` | Open a result |
| Scroll or swipe on the island | Move between cards: clipboard, media, notes and more |
| `Alt + Shift + N` | Start a quick note |
| `Esc` | Close |

**First run.** A one-minute setup asks for your name, an OCR engine, a look (liquid glass or black, light or dark), which plugins to turn on, and your shortcut. Change any of it later in **Settings**.

**Choosing what gets indexed.** Open **Plugins → Search → Folders & index** to add or remove folders, turn document or screenshot reading on or off, and exclude anything private.

**Shortcut taken?** If another app already uses `Alt + Space`, pick a different shortcut in **Settings**.

## Privacy

Swoop is local-first.

- Your index, clipboard history, notes, reminders and browser history are stored only on your PC, in `%APPDATA%\protonsearch\v2`.
- There is **no account and no telemetry**. Swoop does not collect anything about you or how you use it.
- OCR and document reading run on your PC. Your files are never uploaded.
- Features that need the internet only connect when you use them: agents (to the AI provider you chose), Google Search and Lens, weather, update checks and the Plugin Store. A plugin you publish is sent for review and becomes public; nothing else of yours goes with it.

[PRIVACY.md](PRIVACY.md) lists exactly what each of those features sends, and where.

## Updates

When a new version is out, Swoop tells you in the island. Updates come only from official releases on this page and are verified before they install. You can also check in **Settings → Updates**. See [CHANGELOG.md](CHANGELOG.md) for what changed.

## Help and feedback

- Found a bug or have an idea? [Open an issue](https://github.com/PranshulSoni/protonsearch/issues).
- Like Swoop? Star the repository; it helps more people find it.

## For developers

Swoop is built with Tauri 2, React and Rust. To build from source you need Rust (MSVC toolchain) and Node.js:

```powershell
cd apps/desktop
npm install
npm run tauri build -- --no-bundle
```

Run the tests with `cargo test --workspace` and, in `apps/desktop`, `npm test`. Build and packaging notes are in [docs/release/BUILD.md](docs/release/BUILD.md). Want to write a plugin? Read [plugin-store/AUTHORING.md](plugin-store/AUTHORING.md).

## License

MIT. See [LICENSE](LICENSE). Third-party software and models are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Star history

<a href="https://star-history.com/#PranshulSoni/protonsearch&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=PranshulSoni/protonsearch&type=Date&theme=dark" />
    <img alt="Star history chart" src="https://api.star-history.com/svg?repos=PranshulSoni/protonsearch&type=Date" />
  </picture>
</a>
