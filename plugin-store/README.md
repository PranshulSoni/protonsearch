# Swoop Plugin Store

Everything the Store serves lives in this folder on the `main` branch: the app reads `registry.json` and downloads packages from `packages/` (through raw.githubusercontent.com) on every Store visit and refresh. A change here reaches the Store without an app update.

To write a plugin, start with [AUTHORING.md](AUTHORING.md).

## Publish your plugin

1. In Swoop, open Plugins, then your plugin, then **Share > Publish**.
2. Fill in your name, a category, the version, and whether it is **Stable** or **Beta**. Swoop checks the plugin (its rules, its logo and screenshot, and that no key or folder of yours is in the code) and saves `<id>-<version>.psplugin.json` in Downloads.
3. Swoop opens a GitHub issue. Drag the file in and press Create. Nothing is sent before that.

A plugin you don't publish stays on your PC. Plugins with their own program (`run`) can't be in the Store yet.

## Versions

- Every plugin has a version, such as `1.2.0`. A beta adds its number: `1.3.0-beta.1`. The beta comes before the finished `1.3.0`.
- A published version never changes. A fix is a new version.
- People get stable versions, unless they turn on betas for that plugin. They can go back to any older version.

## Review and add a plugin (maintainers)

1. Download the file from the issue and read all of its code.
2. `node plugin-store/add.mjs <file>` saves the package, works out its hash and updates `registry.json`: the newest stable version is the listing, and the other versions are kept under `versions`.
3. `cargo test -p swoop the_catalog` checks every package against the catalog.
4. Commit the package and `registry.json` together to `main`, then install it once from the Store.

Each source file may be at most 512 KiB and a plugin 4 MiB. `.gitattributes` keeps packages byte for byte, which the hash check depends on. The app installs neither executables nor archives from the Store.
