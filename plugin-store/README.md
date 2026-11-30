# ProtonSearch Plugin Store

The app reads `registry.json` from the `2.0.0` branch on every Store visit and refresh. The registry contains one approved release per plugin. A registry change reaches the Store without a desktop update.

1. Prepare a UTF-8 JSON package with the plugin manifest and a map of its main and card filenames to their text contents. Include exactly the files named by the manifest.

   ```json
   {
     "manifest": {
       "id": "hello-world",
       "name": "Hello World",
       "description": "A sample search plugin.",
       "author": "Example developer",
       "version": "1.0.0",
       "apiVersion": 1,
       "main": "main.js"
     },
     "files": {
       "main.js": "protonsearch.onSearch(query => query === 'hello' ? [{ title: 'Hello', copy: 'Hello' }] : []);"
     }
   }
   ```

2. Name the asset `<id>.psplugin.json`. The ProtonSearch maintainers review contributions and publish the asset on a GitHub release tagged `plugin-<id>-v<major>.<minor>.<patch>` in this repository. Publish plugin releases as prereleases (with `--prerelease --latest=false` in GitHub CLI) so they cannot replace the latest desktop installer. Use a new version and tag for each update. Each source file may be at most 512 KiB and the serialized package may be at most 4 MiB.
3. Add or replace the registry entry with the identical `manifest` object, its `category`, and the lowercase `sha256` of the exact uploaded package bytes. Publish the release before listing it. On Windows, `(Get-FileHash -Algorithm SHA256 .\hello-world.psplugin.json).Hash.ToLowerInvariant()` gives the hash.
4. Refresh the Store and confirm the entry displays the right version and permissions. Install it from the Store and confirm it appears in Plugins and works through its normal entry point.

The catalog is curated through repository changes. Third-party maintainers can submit plugin code for review through GitHub. The desktop app installs neither executables nor archives from the Store.
