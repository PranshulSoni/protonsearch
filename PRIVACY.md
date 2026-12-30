# Swoop privacy policy

_Applies to Swoop 2.0 for Windows. Last updated: 30 December 2026._

Swoop indexes and searches your PC on your PC. Your files, file names, search text,
clipboard, browser history, notes and reminders are stored only in your user folder and are
never sent to us. Nothing is sent anywhere unless you turn on a feature that needs the
internet; each one is listed below with exactly what it sends and to whom.

## What stays on your PC

Everything Swoop keeps is in `%APPDATA%\protonsearch\v2`:

- the search index (file names, paths, and text read from documents and images by OCR),
- settings, notes, reminders, recent activity and per-session clipboard history,
- keys you add for optional services (for example an AI provider).

The island calendar's entries are kept in the app's own browser profile on your PC
(`%LOCALAPPDATA%\com.protonssearch.v2`).

If you connect an AI app, Swoop adds its own entry to that app's settings file and changes nothing else in it.
**Disconnect** in **Plugins > New card** takes it out again. Swoop also keeps an empty file per app that has started it, to show you the connection works.

When an AI makes a plugin, Swoop takes a picture of its card with made-up example data and gives it to that AI. Nothing of yours is in the picture.

Uninstalling Swoop removes the app. To remove your data too, delete that folder.

## Features that use the internet (all optional)

| Feature | When | What is sent | Sent to |
|---|---|---|---|
| The Swoop agent and Agents | Only after you connect an AI provider | Your request; for questions about notes, your recent notes; for questions about your schedule, the next 7 days of your island calendar; results from plugins you allowed. Agents can read files you point them at and send them to the provider. | The AI provider you chose (for example OpenAI, Anthropic, OpenRouter). With Claude Code, Codex or Gemini CLI, that app sends it with your own sign-in, which Swoop never sees |
| Google Lens | Only when you select part of the screen with "lens" | The image of the area you selected | Google |
| Weather card | When the card shows weather | The city you set (or its coordinates) | Open-Meteo |
| Update check | When you check for updates, or once after each start if you turn on automatic checks | A request for the latest release | GitHub |
| Plugin Store | When you open it or install a plugin | Requests for the catalog and the plugin | GitHub |
| Publishing a plugin | Only when you press **Publish**; after that, Swoop asks now and then whether it was approved, also when you open your account page | The plugin's code, logo, picture and the name you type; they become public once it is approved. A random key that tells the Store which plugins are yours, and a scrambled form of your internet address until the review, against floods. Your settings for the plugin stay on your PC. | Swoop's inbox, hosted by Supabase; approved plugins are on GitHub |
| Plugins with the "network" permission | When you use them | Whatever that plugin sends; you approve the permission before installing | The plugin's own services |
| OCR engines | Only when you choose to download one | A download request | Hugging Face or GitHub, and PyPI for the runtime they share |
| Installing Pi or Tesseract | Only when you choose to install them | A package download request (Pi from the npm registry, Tesseract through winget) | npm or Microsoft winget sources |
| Web results and links | When you open one | The link opens in your browser | That website |

These services handle data under their own privacy policies.

## What we never do

- No telemetry, analytics or usage statistics: Swoop does not collect data about how you use it.
- No advertising, no selling or sharing of data.
- No recording of your screen, microphone or keystrokes in the background.
- No access to your files from outside your PC.

## Contact

Questions or requests: open an issue at https://github.com/PranshulSoni/protonsearch/issues.
