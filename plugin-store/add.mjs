// Adds a reviewed plugin package to the Store: node plugin-store/add.mjs <file.psplugin.json>
// Read its code first. `cargo test -p swoop the_catalog` then checks the result.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const { manifest, files, category, notes = "" } = JSON.parse(readFileSync(process.argv[2], "utf8"));
const version = /^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/;
// These become file names.
if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(manifest.id) || !version.test(manifest.version)) throw new Error("Bad id or version.");
if (!category) throw new Error("No category.");

const target = here(`packages/${manifest.id}-${manifest.version}.psplugin.json`);
if (existsSync(target)) throw new Error(`${target} exists: a published version never changes. Ask for a new version.`);
const bytes = JSON.stringify({ manifest, files }) + "\n";

const order = (release) => {
  const [, ...parts] = version.exec(release.manifest.version);
  return parts.map((part) => (part === undefined ? Infinity : Number(part)));
};
const newer = (a, b) => {
  const [x, y] = [order(a), order(b)];
  const at = x.findIndex((part, i) => part !== y[i]);
  return at < 0 ? 0 : x[at] > y[at] ? -1 : 1;
};
const beta = (release) => release.manifest.version.includes("-beta");

const registry = JSON.parse(readFileSync(here("registry.json"), "utf8"));
const listed = registry.plugins.find((release) => release.manifest.id === manifest.id);
const { versions = [], ...current } = listed ?? {};
const added = { manifest, category, sha256: createHash("sha256").update(bytes).digest("hex"), notes };
const all = [added, ...(listed ? [current] : []), ...versions].sort(newer);
// The newest stable version is the listing; the others keep only what installing them needs.
const top = all.find((release) => !beta(release)) ?? all[0];
const art = [top, added, current].find((release) => release.manifest?.photo)?.manifest ?? {};
const entry = {
  ...top,
  category,
  manifest: { ...top.manifest, icon: top.manifest.icon ?? art.icon, photo: top.manifest.photo ?? art.photo },
  versions: all.filter((release) => release !== top).map(({ manifest: { icon: _i, photo: _p, ...rest }, sha256, notes }) => ({ manifest: rest, sha256, notes })),
};
registry.plugins = [...registry.plugins.filter((release) => release !== listed), entry].sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));
writeFileSync(target, bytes);
writeFileSync(here("registry.json"), JSON.stringify(registry, null, 2) + "\n");
console.log(`Added ${manifest.name} ${manifest.version}.`);
