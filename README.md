<p align="center">
  <img src="assets/brand/logo.png" alt="ProtonSearch logo" width="128" />
</p>

<h1 align="center">ProtonSearch</h1>

<p align="center">
  <strong>Find it. Act on it.</strong><br />
  A fast, private search launcher for Windows that lives in a Dynamic Island.
</p>

<p align="center">
  <a href="https://github.com/PranshulSoni/protonsearch/releases/latest"><img alt="Download" src="https://img.shields.io/github/v/release/PranshulSoni/protonsearch?style=for-the-badge&label=Download&color=c0392b" /></a>
  <img alt="Windows 10 and 11" src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078D4?style=for-the-badge" />
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-2ea44f?style=for-the-badge" /></a>
</p>

<p align="center">
  <img src="assets/brand/banner.png" alt="ProtonSearch: Find it. Act on it. Open-source Windows launcher." />
</p>

<p align="center">
  <a href="assets/brand/launch-2.0/video/ProtonSearch-promo-16x9.mp4"><img src="assets/brand/launch-2.0/video/poster-16x9.png" alt="Watch the ProtonSearch video" width="720" /></a><br />
  <sub>▶ Click to watch the video</sub>
</p>

## What is ProtonSearch?

Press **`Alt + Space`** anywhere in Windows. A small island drops from the top of your screen. Type what you remember (a file name, a word inside a PDF, text in a screenshot) and press **`Enter`**.

That's it. Everything is indexed on your own PC. No account, no cloud, no telemetry.

## Install

### Download (recommended)

1. Go to the [latest release](https://github.com/PranshulSoni/protonsearch/releases/latest).
2. Download **`ProtonSearch_x.y.z_x64-setup.exe`** and run it. No admin rights needed.
3. Press **`Alt + Space`**.

> **"Windows protected your PC"?** The installer is not code-signed yet, so SmartScreen may warn you. Click **More info → Run anyway**. Every release lists its SHA-256 checksum so you can verify the file.

### winget

```powershell
winget install PranshulSoni.ProtonSearch
```

*Coming soon: the package is being submitted to the winget repository.*

### Microsoft Store

*Coming soon.*

**Needs:** Windows 10 or 11, 64-bit. The Microsoft Edge WebView2 runtime is included in Windows 11 and installed automatically on Windows 10 if missing.

## How to use it

| Do this | To |
|---|---|
| `Alt + Space` | Open or close the island |
| Type anything | Search files, folders, apps, documents and screenshots |
| `↑` `↓` then `Enter` | Open the result |
| Scroll or swipe the island | Move between cards (clipboard, media, notes…) |
| `Alt + Shift + N` | New quick note |
| `Esc` | Close |

The first time you open it, a one-minute setup asks your name, which OCR engine to use, how it should look, which plugins to turn on and which shortcut you want. You can change all of it later in **Settings**.

## Features

### 🔎 Search everything

- **Files, folders and apps** by name, in under a millisecond.
- **Inside documents**: PDF, Word, Excel, PowerPoint, Markdown, text and code.
- **Inside images and screenshots** with on-device OCR. Find that screenshot by a word you remember from it.
- **Calculator and actions** right in the search box.

### 🏝️ Dynamic Island cards

- **Clipboard**: everything you copied, text and images.
- **Browser history** from every installed browser and profile.
- **Media**: play, pause and skip whatever is playing.
- **Quick settings**: Wi-Fi, Bluetooth, volume and audio output.
- **To-do and reminders** with due dates.
- **Git**: recent commits and branches in your repositories.

### 🤖 Agents

Give an AI agent a longer task (sort a folder, write a summary, research something) and let it work on its own while you keep going. Use your own provider: OpenAI, Anthropic, OpenRouter or any OpenAI-compatible endpoint. Agents are optional and only run when you start one.

### 🧩 Plugins

Built-in plugins you can turn on or off in **Plugins**, each with its own settings:

| Plugin | What it does |
|---|---|
| **Notes** | Quick notes in the island |
| **Weather** | Current weather and forecast |
| **Calendar** | A tear-off calendar to pin notes to dates |
| **Unit Converter** | `10 km to mi`, `72 f in c` |
| **Google Search** | `g your question` |
| **Google Lens** | Search part of your screen as an image |
| **Donna** *(Beta)* | A voice assistant: ask by voice or text to find files, add notes and reminders, change settings and start agents |

More plugins are available in the built-in **Plugin Store**.

### 🎨 Looks the way you like

Liquid glass or solid black, light or dark. It scales to fit small and large screens.

## Privacy

Your index, clipboard, notes and history stay on your PC in `%APPDATA%\protonsearch\v2`. ProtonSearch has **no account and no telemetry**. Features that need the internet (agents, Donna, Google Lens, weather, updates, plugin store) only connect when you use them. [PRIVACY.md](PRIVACY.md) lists exactly what each one sends and where.

## Updates

ProtonSearch tells you in the island when a new version is out. Updates come only from official releases and are verified before they install. You can also check in **Settings → General → Updates**. See [CHANGELOG.md](CHANGELOG.md) for what's new.

Coming from ProtonSearch 1.x? Your settings and index are imported on first run.

## Help

- Something not working? [Open an issue](https://github.com/PranshulSoni/protonsearch/issues).
- `Alt + Space` taken by another app? Pick another shortcut in **Settings → General**.

## For developers

Built with Tauri 2, React and Rust. To build from source you need Rust (MSVC) and Node.js:

```powershell
cd apps/desktop
npm install
npm run tauri build -- --no-bundle
```

Tests: `cargo test --workspace` and `npm test` in `apps/desktop`. Build and packaging notes are in [docs/release/BUILD.md](docs/release/BUILD.md).

## License

MIT. See [LICENSE](LICENSE). Third-party software and models are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Credits

Name and testing: [AryanMotiani](https://github.com/AryanMotiani) · Marketing: [dweep-desai](https://github.com/dweep-desai)
