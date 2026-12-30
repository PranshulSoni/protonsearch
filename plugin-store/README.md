# Swoop Plugin Store

Everything the Store serves lives in this folder on the `main` branch: the app reads `catalog.json` and downloads packages from `packages/` (through raw.githubusercontent.com) on every Store visit and refresh. A change here reaches the Store without an app update. Until the first plugin is approved there is only `registry.json`, the list that Swoop 2.0 reads; it can't install `.swoop` files, so new plugins don't go in it.

To write a plugin, start with [AUTHORING.md](AUTHORING.md).

## Publish your plugin

1. In Swoop, click your name at the top right. **Your plugins** lists what you made: press **Publish**. (The plugin's own page has the same button.)
2. The page shows your plugin as the Store will, filled in from the card itself. Press **Publish**. No account is needed.

To change something first, open **Change what people see**: the name (2 to 30 letters, not taken by another plugin), a description of one line (15 to 80 letters), the logo (square, at least 128 pixels), the picture (at least 960 by 540), your name, and the version, **Stable** or **Beta**.

Swoop checks the plugin before it goes: the rules for cards, and that no key or folder of yours is in the code. Your account page says when it is waiting for review, in the Store, or needs a change, and why. Sent it again before the review? The newest one counts.

An update is published from the same PC. Your Swoop has a key of its own that says the plugin is yours; from another PC, the reviewer is told someone new sent it.

A plugin you don't publish stays on your PC. To give it to someone yourself, press **Save** under **As a file** on the plugin's page, and send them the `.swoop` file.

## `.swoop` files

A `.swoop` file is a plugin with everything it needs, in one file, like a Docker image: its card and code, and for a plugin with its own program the whole Python or Node, every package, and the programs and models it brings. It runs on any Windows PC with Swoop, without installing anything else. Double-click it, or use **Plugins > New card > Open a .swoop file**.

It is a zip with `swoop.json` (the format), `plugin/` (the manifest and the files it names) and `image/` (what its program needs, named in the manifest by the hash of its contents). From a terminal: `swoop plugins pack <plugin> [file]` and `swoop plugins add <file.swoop>`.

A plugin with its own program can do anything on the PC. Swoop says so before it is added, here and in the Store.

## Versions

- Every plugin has a version, such as `1.2.0`. A beta adds its number: `1.3.0-beta.1`. The beta comes before the finished `1.3.0`.
- A published version never changes. A fix is a new version.
- People get stable versions, unless they turn on betas for that plugin. They can go back to any older version.

## Review and approve (maintainers)

What people send is the plugin's source, not a `.swoop` file: a packed Python can't be read, so the Store packs it itself from what was reviewed.

Reviewing is in Swoop Developer, the same app with a **Developer** page: build it with `npm run developer` in `apps/desktop`.

1. The **Developer** page lists what waits for you. Press **Look at it**. Look at its picture, what it may do and all of its code. With `run`, read it as a program that can do anything on people's PCs: what it reads, sends, starts and deletes, which packages it lists, and where every file in `bundle` comes from. **Try it** puts it on your own island first. Reject a `bundle` you can't verify.
2. Press **Accept**. Swoop packs exactly what you read as a `.swoop` file and commits it with its hash in `catalog.json` to `main`. A file over 5 MB goes to the `plugins` release instead, a pre-release so the app's updater never sees it. The newest stable version is the listing, and the others are kept under `versions`. Or press **Reject** and say why: its author sees that.
3. Install it once from the Store. **Take out**, under **In the Store**, removes a plugin from the list; whoever has it keeps it.

This uses the GitHub sign-in of the [GitHub CLI](https://cli.github.com) on your PC (`gh auth login`), with an account that may push to this repository.

`cargo test -p swoop the_catalog` checks every package in the repository against the catalogs.

## The inbox

Plugins wait for review in a Supabase project: [`inbox/schema.sql`](inbox/schema.sql) is its database and [`inbox/index.ts`](inbox/index.ts) the one function that may touch it. Who sent a plugin is only the hash of their Swoop's random key, and the plugin itself is deleted there once it is accepted or rejected. To make someone a reviewer, add the `id` in their `%APPDATA%\protonsearch\v2\account.json` to the `reviewers` table; it is there once they opened their account page, and the **Developer** page shows it too.

Each source file may be at most 512 KiB, a plugin's source 4 MiB and its `bundle` 8 MiB; packed, 14 MiB in all. `.gitattributes` keeps packages byte for byte, which the hash check depends on. The app checks every download against the catalog's hash before it opens it.
