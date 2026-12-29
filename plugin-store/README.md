# Swoop Plugin Store

Everything the Store serves lives in this folder on the `main` branch: the app reads `registry.json` and downloads packages from `packages/` (through raw.githubusercontent.com) on every Store visit and refresh. A change here reaches the Store without an app update.

To write a plugin, start with [AUTHORING.md](AUTHORING.md).

## Publish your plugin

1. In Swoop, click your name at the top right. **Your plugins** lists what you made: press **Publish**. (The plugin's own page has the same button.)
2. The page shows your plugin as the Store will. Fill in:
   - **Name**: 2 to 30 letters, and not the name of another plugin.
   - **Description**: one line of 15 to 80 letters that says what it does.
   - **Logo** and **picture**: Swoop uses the plugin's own logo and the picture it took of the card, with made-up data. You can choose others: a square logo of at least 128 pixels, and a picture of at least 960 by 540.
   - **Category**, **your name**, the **version**, and whether it is **Stable** or **Beta**.
3. Press **Send for review**. Swoop checks the plugin first: the rules for cards, and that no key or folder of yours is in the code. Without a GitHub account in Swoop it saves the file in Downloads and opens GitHub, where you drag it in and press Create.

Your account page says when it is waiting for review and when it is in the Store.

A plugin you don't publish stays on your PC. Plugins with their own program (`run`) can't be in the Store yet.

## Versions

- Every plugin has a version, such as `1.2.0`. A beta adds its number: `1.3.0-beta.1`. The beta comes before the finished `1.3.0`.
- A published version never changes. A fix is a new version.
- People get stable versions, unless they turn on betas for that plugin. They can go back to any older version.

## Signing in (maintainers)

Swoop has no server. "Sign in" is GitHub's device sign-in for a GitHub App owned by this repository's owner:

1. On GitHub: Settings > Developer settings > GitHub Apps > New GitHub App. Turn **Webhook** off, turn **Enable Device Flow** on, and turn **Expire user authorization tokens** off.
2. Permissions: Repository > **Issues: Read and write**, Account > **Gists: Read and write**. Nothing else.
3. Install it on this repository only.
4. Put its Client ID (not a secret) in `CLIENT_ID` in `apps/desktop/src-tauri/src/account.rs`.

While `CLIENT_ID` is empty, Swoop doesn't offer signing in, and publishing goes through the GitHub page. A person who signs in lets Swoop open issues here and make gists for them, and nothing in their own repositories.

## Review and add a plugin (maintainers)

1. Download the file from the issue (the attachment, or the "Package" link) and read all of its code. Look at its name, logo and picture too.
2. `node plugin-store/add.mjs <file>` saves the package, works out its hash and updates `registry.json`: the newest stable version is the listing, and the other versions are kept under `versions`.
3. `cargo test -p swoop the_catalog` checks every package against the catalog.
4. Commit the package and `registry.json` together to `main`, then install it once from the Store.

Each source file may be at most 512 KiB and a plugin 4 MiB. `.gitattributes` keeps packages byte for byte, which the hash check depends on. The app installs neither executables nor archives from the Store.
