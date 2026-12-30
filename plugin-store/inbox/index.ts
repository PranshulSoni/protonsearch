// The Plugin Store's inbox: a Supabase function where plugins wait for review (see README.md).
// Nobody signs in. Each Swoop has a random key of its own; only its hash is kept here, and it says
// which plugins are whose. A reviewer is a key in the `reviewers` table.
//   GET  /inbox            what this key sent and, for a reviewer, everything that waits
//   POST /inbox            a package (gzip), described by the X-Swoop-Plugin header
//   GET  /inbox?id=        a waiting package, for a reviewer
//   POST /inbox?id=        a reviewer's answer: {"live": true} or {"live": false, "reason": "..."}
import { createClient } from "npm:@supabase/supabase-js@2";

const MAX_BYTES = 14 * 1024 * 1024;
/** Together, so a flood can't fill the free plan's 1 GB. */
const MAX_WAITING_BYTES = 700 * 1024 * 1024;
const MAX_WAITING_EACH = 10;
const MAX_A_DAY = 20;

const secrets = Deno.env.get("SUPABASE_SECRET_KEYS");
const secret = secrets ? JSON.parse(secrets).default : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(Deno.env.get("SUPABASE_URL")!, secret, { auth: { persistSession: false } });
const files = db.storage.from("plugins");

const hash = async (text: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
const say = (status: number, body: unknown) => Response.json(body, { status });
const no = (status: number, error: string) => say(status, { error });
/** A database answer, or a stop. */
function must<T>({ data, error }: { data: T; error: unknown }): T {
  if (error) throw error;
  return data;
}

Deno.serve(async (req) => {
  try {
    const key = req.headers.get("x-swoop-key") ?? "";
    if (!/^[0-9a-f]{64}$/.test(key)) return no(401, "This needs Swoop.");
    const sender = await hash(key);
    const reviewer = must(await db.from("reviewers").select("key").eq("key", sender)).length > 0;
    const id = new URL(req.url).searchParams.get("id");
    if (id) {
      if (!reviewer) return no(403, "Only a reviewer can do this.");
      if (!/^[0-9a-f-]{36}$/.test(id)) return no(400, "No such plugin.");
      return req.method === "GET" ? await open(id) : await decide(id, await req.json());
    }
    return req.method === "GET" ? await mine(sender, reviewer) : await send(req, sender);
  } catch (error) {
    console.error(error);
    return no(500, "The Store's inbox had a problem. Try again in a minute.");
  }
});

async function mine(sender: string, reviewer: boolean) {
  const sent = must(await db.from("submissions").select("plugin, version, state, reason").eq("sender", sender).neq("state", "replaced").order("created_at", { ascending: false }).limit(200))!;
  const rows = reviewer ? must(await db.from("submissions").select("id, plugin, version, name, sender, created_at").eq("state", "waiting").order("created_at").limit(100))! : [];
  // Someone else published this plugin before: the reviewer has to know.
  const live = rows.length ? must(await db.from("submissions").select("plugin, sender").eq("state", "live").in("plugin", rows.map((row) => row.plugin)))! : [];
  const waiting = rows.map(({ sender: from, ...row }) => {
    const before = live.filter((one) => one.plugin === row.plugin);
    return { ...row, stranger: before.length > 0 && !before.some((one) => one.sender === from) };
  });
  return say(200, { reviewer, sent, waiting });
}

async function send(req: Request, sender: string) {
  let about: { plugin: string; version: string; name: string };
  try {
    about = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(req.headers.get("x-swoop-plugin") ?? ""), (c) => c.charCodeAt(0))));
  } catch {
    return no(400, "The plugin has no name.");
  }
  const { plugin, version, name } = about;
  // Read before any answer: one that comes while the file is still being sent gets lost.
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(plugin) || !/^\d+\.\d+\.\d+(-beta\.\d+)?$/.test(version) || version.length > 40 || typeof name !== "string" || !name || name.length > 60) {
    return no(400, "The plugin's name or version can't be used.");
  }
  const net = await hash(`${secret} ${req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? ""}`);
  const today = new Date(Date.now() - 86_400_000).toISOString();
  const count = async (column: "net" | "sender", value: string) => {
    const { count, error } = await db.from("submissions").select("id", { count: "exact", head: true }).eq(column, value).gt("created_at", today);
    if (error) throw error;
    return count ?? 0;
  };
  if ((await count("net", net)) >= MAX_A_DAY || (await count("sender", sender)) >= MAX_A_DAY) return no(429, "That's a lot of plugins for one day. Try again tomorrow.");
  const waiting = must(await db.from("submissions").select("id, plugin, sender, bytes").eq("state", "waiting"))!;
  const old = waiting.filter((one) => one.sender === sender && one.plugin === plugin).map((one) => one.id);
  if (waiting.filter((one) => one.sender === sender).length - old.length >= MAX_WAITING_EACH) return no(429, "You have many plugins waiting already. Try again once some are reviewed.");

  if (!bytes.length || bytes.length > MAX_BYTES || bytes[0] !== 0x1f || bytes[1] !== 0x8b) return no(400, "The plugin didn't arrive whole. Try again.");
  if (waiting.reduce((all, one) => all + one.bytes, bytes.length) > MAX_WAITING_BYTES) return no(503, "The Store's inbox is full. Try again in a few days.");

  const id = crypto.randomUUID();
  must(await files.upload(id, bytes, { contentType: "application/gzip" }));
  const { error } = await db.from("submissions").insert({ id, plugin, version, name, sender, net, bytes: bytes.length });
  if (error) {
    await files.remove([id]);
    throw error;
  }
  // Sent again before it was reviewed: the newest one counts.
  if (old.length) {
    must(await db.from("submissions").update({ state: "replaced", net: null, decided_at: new Date().toISOString() }).in("id", old).eq("state", "waiting"));
    await files.remove(old);
  }
  return say(201, { id });
}

async function open(id: string) {
  const row = must(await db.from("submissions").select("id").eq("id", id).eq("state", "waiting"))!;
  const { data } = row.length ? await files.download(id) : { data: null };
  return data ? new Response(data, { headers: { "content-type": "application/octet-stream" } }) : no(404, "It isn't waiting any more. A newer one may have come in.");
}

async function decide(id: string, { live, reason }: { live?: unknown; reason?: unknown }) {
  if (typeof live !== "boolean" || (!live && !String(reason ?? "").trim())) return no(400, "Say why it can't be in the Store.");
  const change = { state: live ? "live" : "refused", reason: live ? "" : String(reason).trim().slice(0, 500), net: null, decided_at: new Date().toISOString() };
  // Approving one that was replaced a moment ago still counts: it is in the Store by now.
  const done = must(await db.from("submissions").update(change).eq("id", id).in("state", live ? ["waiting", "replaced"] : ["waiting"]).select("id"))!;
  if (!done.length) return no(404, "It isn't waiting any more. A newer one may have come in.");
  await files.remove([id]);
  return say(200, {});
}
