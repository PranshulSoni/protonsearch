// Adds a reviewed plugin to the Store: node plugin-store/add.mjs <file.psplugin.json> <Swoop.exe>
// Swoop packs it as a .swoop file, with everything its program needs.
// Read its code first. `cargo test -p swoop the_catalog` then checks the result.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const [, , source, swoop] = process.argv;
if (!source || !swoop) throw new Error("node plugin-store/add.mjs <file.psplugin.json> <Swoop.exe>");
const { files, bundle = {}, category, notes = "", ...sent } = JSON.parse(readFileSync(source, "utf8"));
const version = /^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/;
// These become file names.
let { manifest } = sent;
if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(manifest.id) || !version.test(manifest.version)) throw new Error("Bad id or version.");
if (!category) throw new Error("No category.");

const name = `${manifest.id}-${manifest.version}`;
const work = mkdtempSync(join(tmpdir(), "swoop-add-"));
const folder = join(work, "plugin");
const write = (path, body) => {
  const target = resolve(folder, path);
  // The names come from whoever sent it.
  if (!target.startsWith(folder + sep)) throw new Error(`Bad file name: ${path}`);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, body);
};
for (const [path, body] of Object.entries(bundle)) write(path, Buffer.from(body, "base64"));
for (const [path, body] of Object.entries(files)) write(path, body);
write("manifest.json", JSON.stringify(manifest));
const packed = join(work, `${name}.swoop`);
if (spawnSync(resolve(swoop), ["--pack", folder, packed], { stdio: "inherit" }).status !== 0) {
  throw new Error(existsSync(`${packed}.error.txt`) ? readFileSync(`${packed}.error.txt`, "utf8") : "Swoop couldn't pack it.");
}
const bytes = readFileSync(packed);
// The manifest as packed: it names its image now.
manifest = JSON.parse(readFileSync(`${packed}.json`, "utf8"));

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
const added = { manifest, category, sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length, notes };
if ([current, ...versions].some((release) => release.manifest?.version === manifest.version)) throw new Error(`${name} is in the Store: a published version never changes. Ask for a new version.`);
const all = [added, ...(listed ? [current] : []), ...versions].sort(newer);
// The newest stable version is the listing; the others keep only what installing them needs.
const top = all.find((release) => !beta(release)) ?? all[0];
const art = [top, added, current].find((release) => release.manifest?.photo)?.manifest ?? {};
const entry = {
  ...top,
  category,
  manifest: { ...top.manifest, icon: top.manifest.icon ?? art.icon, photo: top.manifest.photo ?? art.photo },
  versions: all.filter((release) => release !== top).map(({ manifest: { icon: _i, photo: _p, ...rest }, sha256, size, notes }) => ({ manifest: rest, sha256, size, notes })),
};
registry.plugins = [...registry.plugins.filter((release) => release !== listed), entry].sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));
writeFileSync(here("registry.json"), JSON.stringify(registry, null, 2) + "\n");
if (bytes.length <= 5 * 1024 * 1024) {
  copyFileSync(packed, here(`packages/${basename(packed)}`));
  rmSync(work, { recursive: true });
} else {
  console.log(`Upload it before you push registry.json:\n  gh release upload plugins "${packed}"`);
}
console.log(`Added ${manifest.name} ${manifest.version} (${(bytes.length / 1048576).toFixed(1)} MB).`);
