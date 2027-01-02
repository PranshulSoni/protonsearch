# Changelog

## Unreleased

- New AirDrop card: send files to a nearby iPhone, which asks its owner as usual. Drag files from any window onto the island, also while it is closed, and drop them; add more, press Send and pick the iPhone. Folders go as a zip. Windows can't talk AirDrop by itself, so this works through [nekodrop](https://github.com/zheznanohana/nekodrop), a free app you install and allow once; the card says what is still to do.
- Hovering the island opens it every time after you move it. Coming back just as it closed could open an empty window, and closing it very quickly could lose its bar; the bar now also checks itself every second, so plugging in a screen or changing the scale can't leave it lost. It forgives a less exact hover, and more so between two screens.
- Quick Settings follows your PC while it is open: mute the microphone or change the volume, brightness, Wi-Fi or Bluetooth anywhere else, and the card shows it within a second.
- Night light and airplane mode are real switches where the PC has them, and energy saver lights up when it is on. A saved Wi-Fi network connects from the list. Muting the microphone also covers the one used for calls. The icons on the brightness and volume bars can be read at every level.
- Settings has one tab per subject: General, Island (place, hover, closing, speed), Shortcuts (all of them in one list), Privacy and About. Appearance keeps only how things look, with light or dark at the top and "Make your own" as a button. A plugin's settings and its shortcut start on the first screen of its page.
- Cards taller than usual are no longer cut off while the island opens, which showed most at a slow animation speed. Moving a slider in Appearance no longer resizes the island's window.
- The island fits every screen: on small ones, or with large Windows scaling, cards get as tall as there is room for and scroll inside.
- The island is much faster: it reacts to the mouse almost at once, opens and closes in one smooth movement, and the card you used last is ready before you see it. Closed, it uses next to nothing.
- Opened with the keyboard while the mouse rested in the upper middle of the screen, the island closed itself right away. It stays now.
- Publishing a plugin is one click. The page is filled in from the card itself, and nobody needs an account or GitHub. Your account page says when it is in the Store, or what it needs first.
- Swoop Developer is a second app: everything in Swoop, plus a Developer page. Review the plugins people send (look at the code, try it, accept or reject it), take plugins out of the Store, try a plugin from its folder with every save, check it against the rules, read plugin logs, and open the inspector.
- No more windows from Microsoft Edge inside Swoop, also not in plugin cards. Permission questions, saved passwords, find and print bars, alerts and pop-ups never appear, and right-click menus, dropdowns, calendars, time lists and colour pickers are Swoop's own.
- Every plugin is now one `.swoop` file with everything it needs, like a Docker image: also the Python or Node its program runs on, its packages, and the programs and models it brings. Save one from the plugin's page, send it to anyone, and it works on their PC after a double-click, without installing anything else. Plugins you already have are packed by themselves and run from their own image.
- Plugins with their own program can be in the Plugin Store. Swoop says what they may do before you install one.
- AIs that make plugins get rules for this: name every package, bring every other program and file along, and use nothing that only this PC has. Swoop checks it. `swoop plugins pack` and `pack_plugin` save the file.
- The island is easy to grab. The whole area around the slim bar can be held, and an open island has a grip where the bar was, on every card. From the left and right edges you can pull it straight off.
- Publish your own plugin to the Plugin Store from a page that shows it as others will see it: name, description, category, logo and picture, each checked before it is sent.
- Your account: click your name at the top right for your name and all the plugins you made, with where each one is: only on this PC, waiting for review, or in the Store.
- A card's colour now works on every card: also the switches, sliders and buttons of Media, Quick Settings, Weather, Git, Clipboard, Notes and Unit Converter.
- A large card makes the island grow with it, so nothing is cut off. A new name also shows on Calendar, Weather and Search, and Unit Converter's card follows its decimal places.
- Swoop's AI and agents now work with everything their app has: Claude Code, Codex and Gemini CLI keep their own instructions, web search, page reading, helpers and your skills. A follow-up to Claude Code goes on in the same session, so it still knows its files and steps. Runs may take up to an hour.
- Cards made by Swoop's AI are designed around their subject, with real data that was looked up and tried first. The guide shows how to make something special: scenes, globes, dials, cards to swipe.
- Paste anything into the Swoop and Agents message box with Ctrl+V: screenshots, pictures and any files or folders copied in Explorer. Pictures show small, and files can be sent without words.
- The closed island is the same slim bar on every edge and corner. Pointing at it always opens it, also right after it closed.
- Copying, pasting and the clipboard history no longer miss something when another program looks at the clipboard at the same moment.
- `swoop web` searches the web or gives a page as text, for AIs without a web tool. Other AI apps can check a card and see its picture with `check_plugin` before they add it.
- The island lives on any edge or corner: pull it off the top and it becomes a slim bar on the nearest side, slides along it and opens its cards from there. Drop it at the top middle and it is the notch again. Or choose Free orb in Appearance: a ball that stays wherever you drop it, on any screen.
- The Windows key can open Swoop instead of the Start menu: turn it on in setup or Settings, or press it when you change the shortcut. Win+E, Win+D and the rest still work.
- Themes: twelve looks for the whole island, its cards and the app window. Describe your own ("rainy Tokyo at night, pink neon") at the top of Appearance and the AI makes it. AI apps can make them too, and so can `swoop themes`. Text stays readable in any colours.
- New Swoop card: a bigger message box that grows as you type, files, ideas to start from, all your chats, and the AI of your choice. Answers appear while they are written, and you can copy them or try again.
- Swoop's AI has its own connections: use Claude Code, Codex or Gemini CLI with the plan you already have, one click each, or your own API key. Models are sorted by where they come from, with a search, and you choose how much each one thinks.
- Agents and Swoop are apart now. Agents work on tasks and can't change Swoop; Swoop's own AI does that, on a model of its own, also with agents turned off.
- Agents run on Claude Code, Codex, Gemini CLI or your own API keys. Pick the agent, its model and how much it thinks from the message box or the Agents page; Swoop remembers it.
- The Agents card is redesigned to match the rest: each task shows who does it and how it went, you can add files, stop or try again, and what you were typing stays when the island closes.
- A key you add now works at once: agents turn on and use it. Errors from an AI company are said in plain words, with the button that fixes them.
- Liquid glass for plugin cards: `class="glass"` on buttons, tiles, lists, tabs, switches and sliders.
- Donna and her voice are gone. The Swoop card is a typed agent that can use the whole app, make new cards and edit existing ones.
- New card: describe it to Swoop's AI, or use the MCP plugin with your own AI app. Swoop finds the AI apps on your PC, connects each with a click, tests the connection and says when the app has found Swoop. A card they make pops up on the island with an Add card button.
- Ask for a change to a card you have and the chat offers "Update card", with what you already added marked as added. Adding a card no longer flashes a window on the main screen.
- Asking for a change to a card always updates that card, Swoop's own cards included, in any chat. There is never a second one that switches the first off.
- Every update of a card is kept as a version, with what changed and a picture. Go back on the card's page, by asking Swoop's AI, or with `swoop plugins back`; a built-in card always keeps Swoop's original.
- Updating a card keeps the island and the chat open. In a chat with several updates only the newest can be added.
- A small bar at the top of the screen shows where Swoop is. Point at it or click it to open the island. Turn it off in Appearance.
- Cards made by an AI look better: ready-made layouts to start from, a kit with proper tiles, charts with labels, lists and menus, and strict checks of sizes, spacing, alignment and overlaps. Swoop's AI sees the picture of its card and fixes it before it answers.
- Quick Settings changes the brightness of a laptop's own screen, not only of other monitors. With more than one screen, click the name on the slider to choose which one it changes.
- Swoop takes a picture of every card an AI makes, checks its design in dark and light, and shows it to the AI, which has to fix what is wrong.
- Publish a plugin you made to the Plugin Store, or keep it on your PC. Swoop checks it, packs it and opens the page to send it for review.
- Plugin versions: pick any version in the Store, go back to an older one, and choose per plugin whether you want betas. Installs show each step.
- Make any card yours, plugins included: name, colours, background, size, font, corners and which parts show.
- Plugins can have many more kinds of settings: choices, sliders, colours, times, lists and more, in groups.
- A much larger UI kit and design guide for AIs that write cards: icons, charts, rings, switches, tabs and loading states.
- Edit any built-in card from its page in Plugins, or ask Swoop to. Every edit can be reset.
- New Agents, Media and Quick Settings cards. Quick Settings adds dark mode, microphone, stay awake, screenshot, project, lock, sleep and battery.
- A calmer app window: bigger card pictures, one button per page, and the rarer settings under More.
- New Plugins page. Drag cards to reorder them there, or hold the island's dots and drag in the island.
- Move the mouse to the top centre of the screen to open the island. It closes when the mouse leaves. Turn it off in Appearance.
- The island and the orb close when the mouse leaves, also after you clicked in them or opened them with the keyboard. Appearance sets how long they wait, and how fast the island moves.
- Swiping works over plugin cards, and goes on when the next card is smaller. The orb closes without a black flash, and a theme changes the whole window at once.
- `swoop`, a command line for the whole app: `swoop search`, `swoop show media`, `swoop open spotify`, `swoop remind Call Sam tomorrow 5pm`, `swoop settings set glass on`, `swoop look` for a picture, and `swoop call` for everything else. Short text for people, `--json` for programs and AI agents. `swoop help` lists it all.
- Plugins page: smaller cards, and what is off keeps its picture, in grey, in its own group.
- The Media and Quick Settings cards load three times faster.
- Focused loading: the card on screen gets everything, the ones beside it are kept ready, and the rest load when you go to them. Hundreds of cards open as smoothly as ten.
- The island opens and closes without stutter, its text no longer jumps, and clicks next to it reach the app behind. It goes to sleep soon after it closes and gives its memory back.
- An Arrange cards button on every open card, and a hint on the Plugins page, show how to change the order. The Plugin Store links to its page on GitHub.
- Smoother: the graphics card draws the app, cards keep their layout while the island changes size, and quick swipes are no longer ignored.
- Lighter: views load when opened, and the OCR runtime is downloaded with the first OCR pack instead of shipped in the app.

## 2.0.1

- New S logo across the app, tray, icons and installer; the installer has its own branded sidebar and header.
- The UI only shrinks on small screens and never grows past its designed size.
- Security: agent answers can no longer trigger risky actions without asking; the updater download can't be swapped mid-way;
  a stricter content security policy; API keys are only sent over HTTPS (or to a model on this PC).
- Faster and lighter: indexing runs at below-normal priority, periodic rescans pause on battery, Markdown loads on demand,
  and nothing polls while the island is hidden.
- Donna is now a built-in plugin, tagged Beta and off by default; turn it on in Plugins or setup.
  While it is off, her shortcut does nothing.
- Built-in plugins carry a Release or Beta tag. A fresh install starts with only Notes and Weather on;
  setup has a new step listing the pre-installed plugins to turn on. Existing installs keep their choices.
- No telemetry: the optional anonymous usage stats are removed. Nothing is collected or sent,
  and data from earlier builds is deleted from your data folder on first start.
- Calendar: the Google Calendar connection is removed. The island calendar keeps your notes
  on this PC (no account, nothing synced), and Donna adds to and reads from it.

## 2.0.0

The first stable release of the rebuilt ProtonSearch. Everything in 2.0.0-beta, plus:

- Donna: saying only "stop" (or "that's all", "never mind", "bye") ends the conversation and turns the
  microphone off; closing her pill also silences her.
- Plugin Store: plugins are served from this repository's main branch (plugin-store/) instead of
  GitHub releases, still checked by SHA-256 before installing.

## 2.0.0-beta

A rebuild of ProtonSearch: a new app around a Dynamic Island at the top of the screen.
Beta: expect rough edges, and please report them on GitHub.

### Search
- Files, folders and apps by name, with a fast filename index.
- Text inside documents (PDF, Office, Markdown, code) and images (OCR), per location.
- OCR engines to choose from: Windows OCR (built in), PP-OCRv6, Indra and Tesseract.
- Browser history, clipboard, recent files and Git activity as search sources.
- Google Lens: type `lens`, drag around anything on screen, and Google Lens searches it.

### Dynamic Island
- Cards you swipe or scroll through: clipboard, browser, media, quick settings, reminders,
  notes, Google Calendar, weather, Git and agents, plus cards from plugins.
- Liquid glass look, light and dark themes.
- Reminders and new-version alerts pop up in the island.

### Donna (voice assistant)
- Ask by voice or text to search, open files and apps, change settings, add notes,
  reminders and calendar events, and start agents. Rename her in Settings.
- After a search she shows the results; Escape brings her back.
- Say "stop" (or "that's all", "never mind") to end the conversation and turn the mic off.

### Plugins
- Plugins add search results, commands and island cards, each in its own sandbox with
  explicit permissions. Install from the Plugin Store or a folder; each has its own card
  with on/off, settings and uninstall.

### Setup, updates and privacy
- First-run setup: what to search, OCR, appearance, folders, shortcuts and privacy.
- In-app updates from official stable releases, verified before install.
- Optional anonymous usage stats (off by default). See PRIVACY.md.

### Performance
- Faster startup (Git sources scanned in parallel), lower OCR memory peaks, and no
  repeated OCR of unreadable images.

### Known limitations
- Windows 10 and 11 only.
- The installer is not code-signed yet, so Windows SmartScreen may warn on first run.
- Beta builds only update to the next stable release, not to later betas.
