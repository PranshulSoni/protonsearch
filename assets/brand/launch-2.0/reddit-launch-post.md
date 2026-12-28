# 150+ GitHub stars later, I rebuilt my open-source Windows launcher. ProtonSearch 2.0 is out.

I built ProtonSearch because I wanted to find a file even when all I remembered was a line inside it. After the first version passed **150 GitHub stars**, I rebuilt the launcher around a **Dynamic Island for Windows**.

In 2.0, the Island drops down from the top of the screen. Type a phrase from a PDF or a screenshot to find the file. Swipe to get back something you copied, jot down a note, or set a reminder. You can also hand a longer task to a built-in AI agent and follow its progress from the Island.

[Watch the 30-second demo](https://github.com/PranshulSoni/protonsearch/blob/main/assets/brand/launch-2.0/video/ProtonSearch-promo-16x9.mp4)

**About the shortcut.** ProtonSearch uses `Alt + Space` by default, taking over the shortcut Windows normally uses to open the active window’s menu while ProtonSearch is running. Choose another shortcut during setup or in **ProtonSearch → Settings → General** to keep `Alt + Space` for Windows. [Windows shortcut reference](https://support.microsoft.com/en-gb/accessibility/windows/keyboard-shortcuts-in-windows)

## Built-in agents you can follow from the Island

Give an agent a longer job, like summarizing a folder of project documents. The task runs while you keep working, and you can check its progress or stop it from the Island. You can connect your own AI provider or use a compatible local model.

**Donna (beta)** gives you a voice or text interface for quick actions. Ask her to find a file, take a note, set a reminder, or hand a longer job to an agent. The **Plugin Store** is where you can browse add-ons, and bundled plugins like Notes, Unit Converter, and Google Lens can be enabled individually.

## How it compares with other Windows launchers

| Feature | ProtonSearch | Flow Launcher | PowerToys Command Palette |
| --- | --- | --- | --- |
| Launch apps, run commands, calculate | Included | Included | Included |
| Find files and folders | ProtonSearch’s own index | Uses Everything or Windows Search | File Search command |
| Clipboard history | Included | Community plugins, such as Clipboard+ | Included |
| Discover add-ons | Plugin Store | Plugin Store | Extension Gallery |

[ProtonSearch README](https://github.com/PranshulSoni/protonsearch) · [Flow Launcher](https://www.flowlauncher.com/) · [Clipboard+](https://www.flowlauncher.com/plugins/clipboard-plus/) · [PowerToys Command Palette](https://learn.microsoft.com/en-us/windows/powertoys/command-palette/overview)

Document indexing and screenshot OCR run on your PC. If you connect an online AI provider, agent requests go to the provider you configure.

**A speed data point.** In one documented run against 100,000 synthetic files, ProtonSearch’s warm filename queries averaged **0.45 ms**, with a **1.05 ms p95**. That measures the search engine after indexing. [Benchmark method and raw results](https://github.com/PranshulSoni/protonsearch/blob/main/docs/performance/BENCHMARKS.md)

ProtonSearch is **free and MIT-licensed** and runs on 64-bit Windows 10 and 11. [Website](https://protonsearch-windows.vercel.app/) · [Download](https://github.com/PranshulSoni/protonsearch/releases/latest) · [Source code](https://github.com/PranshulSoni/protonsearch)

If you use a launcher every day, **what’s the one workflow you’d try first in ProtonSearch?**

*Edit: Thanks for the feedback on the original comparison and the shortcut. I’ve updated the table to compare shared launcher features and clarified how to keep the Windows shortcut.*
