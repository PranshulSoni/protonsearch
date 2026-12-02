// ProtonSearch developer dashboard (objective 14). Static page, no dependencies:
// Supabase email sign-in over its REST API, then one RPC (public.dashboard) that only
// allowlisted developers may call. ?demo shows generated data without signing in.
"use strict";

const CONFIG = window.PS_DASHBOARD || {};
const DEMO = new URLSearchParams(location.search).has("demo");
const SESSION_KEY = "ps-dashboard-session";
const $ = (id) => document.getElementById(id);
const fmt = new Intl.NumberFormat();
const ms = (v) => (v == null ? "–" : Math.round(v) + " ms");

/* ------------------------------ auth + data ------------------------------ */

function session() {
  try { return JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null"); } catch { return null; }
}

async function auth(grant, body) {
  const res = await fetch(`${CONFIG.url}/auth/v1/token?grant_type=${grant}`, {
    method: "POST",
    headers: { apikey: CONFIG.key, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error_description || json.msg || "Sign-in failed.");
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ access: json.access_token, refresh: json.refresh_token, email: json.user?.email }));
  return session();
}

async function rpc(from, to, retried = false) {
  const s = session();
  if (!s) throw new Error("Signed out.");
  const res = await fetch(`${CONFIG.url}/rest/v1/rpc/dashboard`, {
    method: "POST",
    headers: { apikey: CONFIG.key, Authorization: `Bearer ${s.access}`, "Content-Type": "application/json" },
    body: JSON.stringify({ p_from: from, p_to: to }),
  });
  if (res.status === 401 && !retried) {
    await auth("refresh_token", { refresh_token: s.refresh });
    return rpc(from, to, true);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (json.code === "42501") throw new Error("This account isn't on the developer allowlist.");
    throw new Error(json.message || "Couldn't load the metrics.");
  }
  return json;
}

/* --------------------------------- demo ---------------------------------- */

function demoData(from, to, seed = 7) {
  const days = [];
  const rand = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  for (let d = new Date(from); d <= new Date(to); d.setDate(d.getDate() + 1)) {
    const i = days.length;
    const dau = Math.round(40 + i * 1.6 + rand() * 12 - (d.getDay() % 6 === 0 ? 10 : 0));
    days.push({
      day: d.toISOString().slice(0, 10), dau, wau: Math.round(dau * 2.4), mau: Math.round(dau * 4.1),
      new_installs: Math.round(4 + rand() * 6), sessions: Math.round(dau * 2.7), errors: Math.round(rand() * 3),
      crashes: rand() > 0.85 ? 1 : 0, startup_ms: 220 + rand() * 60, search_ms: 8 + rand() * 6,
    });
  }
  const summary = (scale) => ({
    activeUsers: Math.round(160 * scale), totalInstalls: Math.round(420 * scale), newInstalls: Math.round(150 * scale),
    activeDays: Math.round(1300 * scale), avgStartupMs: 240 / scale, avgSearchMs: 11 / scale,
    events: {
      session_start: Math.round(3600 * scale), launcher_open: Math.round(2900 * scale), island_open: Math.round(2100 * scale),
      result_open: Math.round(2400 * scale), pai_ask: Math.round(410 * scale), agent_start: Math.round(95 * scale),
      calendar_event_add: Math.round(60 * scale), "card_open:notes": Math.round(520 * scale), "card_open:calendar": Math.round(330 * scale),
      "card_open:media": Math.round(610 * scale), "card_open:plugin": Math.round(140 * scale),
      plugin_command: Math.round(90 * scale), plugin_store_install: Math.round(12 * scale), plugin_install: Math.round(3 * scale),
      plugin_uninstall: Math.round(2 * scale), error: Math.round(30 * scale), crash: Math.round(3 * scale),
    },
    versions: { "2.0.0": Math.round(120 * scale), "1.1.0": Math.round(40 * scale) },
    onboardingStarted: Math.round(150 * scale), onboardingFinished: Math.round(128 * scale),
  });
  return {
    from, to, daily: days, current: summary(1), previous: summary(0.82),
    retention: days.slice(0, 6).map((d, i) => ({ cohort: d.day, installs: 10 + i, day_1: 6 + (i % 3), week_1: 4, month_1: i < 2 ? 3 : 0 })),
  };
}

/* -------------------------------- charts --------------------------------- */

const tooltip = $("tooltip");
function showTip(html, x, y) {
  tooltip.innerHTML = html;
  tooltip.hidden = false;
  tooltip.style.left = Math.min(x + 14, innerWidth - tooltip.offsetWidth - 8) + "px";
  tooltip.style.top = y + 14 + "px";
}
const hideTip = () => (tooltip.hidden = true);

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** Line chart of one series, the previous period dashed behind it, crosshair tooltip, table view. */
function lineChart(el, label, rows, key, prevRows, format = (v) => fmt.format(Math.round(v))) {
  const W = 560, H = 180, L = 44, R = 12, T = 10, B = 24;
  const cur = rows.map((r) => r[key]);
  const prev = prevRows ? prevRows.map((r) => r[key]) : [];
  const values = [...cur, ...prev].filter((v) => v != null);
  const max = Math.max(1, ...values) * 1.1;
  const x = (i) => L + (rows.length < 2 ? 0 : (i * (W - L - R)) / (rows.length - 1));
  const y = (v) => T + (H - T - B) * (1 - v / max);
  const path = (vals) => vals.map((v, i) => (v == null ? null : `${x(i)},${y(v)}`)).filter(Boolean).map((p, i) => (i ? "L" : "M") + p).join("");
  const ticks = [0, max / 2, max].map((v) => `<line class="gridline" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${esc(format(v))}</text>`).join("");
  const step = Math.max(1, Math.ceil(rows.length / 6));
  const xLabels = rows.map((r, i) => (i % step ? "" : `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${esc(r.day.slice(5))}</text>`)).join("");
  el.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)} by day">
      <g class="axis">${ticks}${xLabels}</g>
      ${prev.length ? `<path class="line prev" d="${path(prev)}"/>` : ""}
      <path class="line" d="${path(cur)}"/>
      <line class="crosshair" y1="${T}" y2="${H - B}" visibility="hidden"/>
      <circle class="dot" r="4" visibility="hidden"/>
      <rect x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" fill="transparent"/>
    </svg>
    <div class="chart-legend"><span><i></i>${esc(label)}</span>${prev.length ? '<span><i class="prev"></i>Previous period</span>' : ""}</div>
    <details class="table-view"><summary>Table</summary><table><tr><th>Day</th><th>${esc(label)}</th>${prev.length ? "<th>Previous</th>" : ""}</tr>
      ${rows.map((r, i) => `<tr><td>${r.day}</td><td>${r[key] == null ? "–" : esc(format(r[key]))}</td>${prev.length ? `<td>${prev[i] == null ? "–" : esc(format(prev[i]))}</td>` : ""}</tr>`).join("")}
    </table></details>`;
  const svg = el.querySelector("svg");
  const hair = el.querySelector(".crosshair");
  const dot = el.querySelector(".dot");
  el.querySelector("rect").addEventListener("pointermove", (event) => {
    const box = svg.getBoundingClientRect();
    const px = ((event.clientX - box.left) / box.width) * W;
    const i = Math.max(0, Math.min(rows.length - 1, Math.round(((px - L) / (W - L - R)) * (rows.length - 1))));
    hair.setAttribute("x1", x(i)); hair.setAttribute("x2", x(i)); hair.setAttribute("visibility", "visible");
    if (cur[i] != null) { dot.setAttribute("cx", x(i)); dot.setAttribute("cy", y(cur[i])); dot.setAttribute("visibility", "visible"); }
    else dot.setAttribute("visibility", "hidden");
    showTip(`<strong>${rows[i].day}</strong><br>${esc(label)}: ${cur[i] == null ? "–" : esc(format(cur[i]))}${prev.length ? `<br>Previous: ${prev[i] == null ? "–" : esc(format(prev[i]))}` : ""}`, event.clientX, event.clientY);
  });
  el.querySelector("rect").addEventListener("pointerleave", () => {
    hair.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); hideTip();
  });
}

/** Sorted horizontal bars with values; a note when empty. */
function bars(el, entries, empty) {
  const list = entries.filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  if (!list.length) { el.innerHTML = `<p class="muted">${esc(empty)}</p>`; return; }
  const max = list[0][1];
  el.innerHTML = list.map(([k, v]) => `
    <div class="bar-row" data-tip="${esc(k)}: ${fmt.format(v)}">
      <span class="bar-label" title="${esc(k)}">${esc(k)}</span>
      <span class="bar-track"><span class="bar" style="display:block;width:${(v / max) * 100}%"></span></span>
      <span class="bar-value">${fmt.format(v)}</span>
    </div>`).join("");
  el.querySelectorAll(".bar-row").forEach((row) => {
    row.addEventListener("pointermove", (e) => showTip(row.dataset.tip, e.clientX, e.clientY));
    row.addEventListener("pointerleave", hideTip);
  });
}

/* ------------------------------ rendering -------------------------------- */

const LABELS = {
  launcher_open: "Launcher opened", island_open: "Island opened", result_open: "Result opened",
  calendar_event_add: "Calendar event added", "card_open:notes": "Notes card", "card_open:calendar": "Calendar card",
  "card_open:media": "Media card", "card_open:clipboard": "Clipboard card", "card_open:agent": "Agents card",
  "card_open:controls": "Quick Settings card", "card_open:browser": "Browser card", "card_open:git": "Git card",
  "card_open:bell": "Reminders card", "card_open:weather": "Weather card", "card_open:proton": "P.AI card",
  "card_open:plugin": "Plugin cards opened", plugin_command: "Plugin commands run",
  plugin_store_install: "Installed from the store", plugin_install: "Installed from a folder", plugin_uninstall: "Uninstalled",
  pai_ask: "P.AI questions", agent_start: "Agent runs",
};
const label = (k) => LABELS[k] || k.replace(/^result_kind:/, "Opened: ").replace(/_/g, " ");

function delta(now, before) {
  if (now == null || before == null) return "";
  if (!before) return now ? "new this period" : "no change";
  const pct = ((now - before) / before) * 100;
  return `${pct >= 0 ? "+" : ""}${pct.toFixed(0)}% vs previous`;
}

function render(data) {
  const c = data.current, p = data.previous;
  const span = data.daily.length;
  const avgDau = data.daily.reduce((s, d) => s + d.dau, 0) / Math.max(1, span);
  const finishedPct = c.onboardingStarted ? Math.round((c.onboardingFinished / c.onboardingStarted) * 100) : null;
  const ev = (o, k) => o.events?.[k] || 0;
  const tiles = [
    ["Active users", c.activeUsers, p.activeUsers],
    ["Total installs", c.totalInstalls, p.totalInstalls],
    ["New installs", c.newInstalls, p.newInstalls],
    ["Average DAU", Math.round(avgDau), null],
    ["Avg startup", c.avgStartupMs, p.avgStartupMs, ms],
    ["Avg search", c.avgSearchMs, p.avgSearchMs, ms],
    ["Errors + crashes", ev(c, "error") + ev(c, "crash"), ev(p, "error") + ev(p, "crash")],
    ["Setup finished", finishedPct, null, (v) => (v == null ? "–" : v + "%")],
  ];
  $("tiles").innerHTML = tiles.map(([name, v, before, f]) => `
    <div class="tile"><div class="tile-label">${name}</div>
      <div class="tile-value">${f ? f(v) : v == null ? "–" : fmt.format(v)}</div>
      <div class="tile-delta">${before === null ? "&nbsp;" : delta(v, before)}</div></div>`).join("");

  // Previous period aligned day by day (same length, just before).
  const prevDaily = data.previousDaily || null;
  lineChart($("chart-dau"), "DAU", data.daily, "dau", prevDaily);
  lineChart($("chart-wau"), "WAU", data.daily, "wau", prevDaily);
  lineChart($("chart-mau"), "MAU", data.daily, "mau", prevDaily);
  lineChart($("chart-installs"), "New installs", data.daily, "new_installs", prevDaily);
  lineChart($("chart-sessions"), "Sessions", data.daily, "sessions", prevDaily);
  lineChart($("chart-startup"), "Startup", data.daily, "startup_ms", prevDaily);
  lineChart($("chart-search"), "Search", data.daily, "search_ms", prevDaily, (v) => v.toFixed(1));
  lineChart($("chart-errors"), "Errors", data.daily.map((d) => ({ ...d, total: d.errors + d.crashes })), "total", prevDaily && prevDaily.map((d) => ({ ...d, total: d.errors + d.crashes })));

  const events = Object.entries(c.events || {});
  bars($("features"), events.filter(([k]) => /^(card_open:|result_kind:)|_open$|calendar_event_add/.test(k)).map(([k, v]) => [label(k), v]), "No feature use in this range yet.");
  bars($("ai"), events.filter(([k]) => k === "pai_ask" || k === "agent_start").map(([k, v]) => [label(k), v]), "No P.AI or agent use in this range yet.");
  bars($("plugins"), events.filter(([k]) => k.startsWith("plugin_") || k === "card_open:plugin").map(([k, v]) => [label(k), v]),
    "No plugin installs or use in this range yet.");
  bars($("versions"), Object.entries(c.versions || {}), "No installs reported in this range.");

  $("retention").innerHTML = data.retention.length
    ? `<table class="retention"><tr><th>Installed</th><th>Installs</th><th>Day 1</th><th>Week 1</th><th>Month 1</th></tr>${data.retention.map((r) => {
        const pct = (n) => (r.installs ? Math.round((n / r.installs) * 100) + "%" : "–");
        return `<tr><td>${r.cohort}</td><td>${r.installs}</td><td>${pct(r.day_1)}</td><td>${pct(r.week_1)}</td><td>${pct(r.month_1)}</td></tr>`;
      }).join("")}</table>`
    : '<p class="muted">No new installs in this range.</p>';

  // Plain-language summary of the range against the previous one.
  const top = events.filter(([k]) => k.startsWith("card_open:")).sort((a, b) => b[1] - a[1])[0];
  const lines = [
    `${fmt.format(c.activeUsers)} active users over ${span} days (${delta(c.activeUsers, p.activeUsers) || "no comparison"}).`,
    `${fmt.format(c.newInstalls)} new installs; ${fmt.format(c.totalInstalls)} installs in total.`,
    top ? `Most used island card: ${label(top[0])} (${fmt.format(top[1])} opens).` : "No island card use yet.",
    finishedPct == null ? "No new installs went through setup." : `${finishedPct}% of new installs finished or skipped setup.`,
    `Startup averaged ${ms(c.avgStartupMs)} and search ${ms(c.avgSearchMs)}.`,
    `${fmt.format(ev(c, "error"))} errors and ${fmt.format(ev(c, "crash"))} crashes (${delta(ev(c, "error") + ev(c, "crash"), ev(p, "error") + ev(p, "crash")) || "no comparison"}).`,
  ];
  $("summary").innerHTML = lines.map((l) => `<li>${esc(l)}</li>`).join("");
}

/* ------------------------------ page flow -------------------------------- */

const iso = (d) => d.toISOString().slice(0, 10);
function setRange(days) {
  const to = new Date();
  const from = new Date(); from.setDate(to.getDate() - days + 1);
  $("from").value = iso(from); $("to").value = iso(to);
  document.querySelectorAll("[data-days]").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.days) === days)));
}

async function load() {
  const from = $("from").value, to = $("to").value;
  $("app-error").textContent = "";
  if (!from || !to || from > to) { $("app-error").textContent = "Choose a start date before the end date."; return; }
  try {
    let data;
    if (DEMO) {
      const span = (new Date(to) - new Date(from)) / 86400000 + 1;
      const pf = new Date(from); pf.setDate(pf.getDate() - span);
      const pt = new Date(from); pt.setDate(pt.getDate() - 1);
      data = demoData(from, to);
      data.previousDaily = demoData(iso(pf), iso(pt), 31).daily.map((d) => ({ ...d, dau: Math.round(d.dau * 0.8), wau: Math.round(d.wau * 0.8), mau: Math.round(d.mau * 0.8) }));
    } else {
      const span = (new Date(to) - new Date(from)) / 86400000 + 1;
      const pf = new Date(from); pf.setDate(pf.getDate() - span);
      const pt = new Date(from); pt.setDate(pt.getDate() - 1);
      const [cur, prev] = await Promise.all([rpc(from, to), rpc(iso(pf), iso(pt))]);
      data = { ...cur, previousDaily: prev.daily };
    }
    $("range-note").textContent = `Compared with the ${data.daily.length} days before.`;
    render(data);
  } catch (error) {
    $("app-error").textContent = error.message;
  }
}

function showApp() {
  $("login").hidden = true;
  $("app").hidden = false;
  $("sign-out").hidden = DEMO;
  $("who").textContent = DEMO ? "" : session()?.email || "";
  if (DEMO) $("app").insertAdjacentHTML("afterbegin", '<p class="demo-banner">Demo data, not real usage.</p>');
  setRange(30);
  load();
}

document.querySelectorAll("[data-days]").forEach((b) => b.addEventListener("click", () => { setRange(Number(b.dataset.days)); load(); }));
["from", "to"].forEach((id) => $(id).addEventListener("change", () => {
  document.querySelectorAll("[data-days]").forEach((b) => b.setAttribute("aria-pressed", "false"));
  load();
}));
$("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("login-error").textContent = "";
  try {
    await auth("password", { email: $("email").value.trim(), password: $("password").value });
    showApp();
  } catch (error) {
    $("login-error").textContent = error.message;
  }
});
$("sign-out").addEventListener("click", () => { sessionStorage.removeItem(SESSION_KEY); location.reload(); });

if (DEMO || session()) showApp();
else if (!CONFIG.url || !CONFIG.key) $("login").hidden = false, ($("login-error").textContent = "Missing config.local.js (see README.md).");
else $("login").hidden = false;

// A tooltip never outlives a scroll.
window.addEventListener("scroll", hideTip, { passive: true });
