# Swoop Plugin Store

Everything the Store serves lives in this folder on the `main` branch: the app reads `registry.json` and downloads packages from `packages/` (through raw.githubusercontent.com) on every Store visit and refresh. Plugins are never published as GitHub releases. The registry contains one approved version per plugin, and a change here reaches the Store without a desktop update.

To write a plugin, start with [AUTHORING.md](AUTHORING.md). To publish it:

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
       "main.js": "swoop.onSearch(query => query === 'hello' ? [{ title: 'Hello', copy: 'Hello' }] : []);"
     }
   }
   ```

2. Save it as `packages/<id>-<major>.<minor>.<patch>.psplugin.json` (for example `packages/hello-world-1.0.0.psplugin.json`). Use a new file for each version and leave older ones in place, so a listing never points at changed bytes. Each source file may be at most 512 KiB and the serialized package may be at most 4 MiB. `.gitattributes` keeps these files byte for byte (no line-ending conversion), which the hash check depends on.
3. Add or replace the registry entry with the identical `manifest` object, its `category`, and the lowercase `sha256` of the package file. Commit the package and the registry change together to `main`. On Windows, `(Get-FileHash -Algorithm SHA256 .\packages\hello-world-1.0.0.psplugin.json).Hash.ToLowerInvariant()` gives the hash.
4. Refresh the Store and confirm the entry displays the right version and permissions. Install it from the Store and confirm it appears in Plugins and works through its normal entry point.

The catalog is curated through repository changes. Third-party maintainers can submit plugin code for review through GitHub. The desktop app installs neither executables nor archives from the Store.
