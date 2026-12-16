// Rich grill, phase 1 (docs/rich-grill-design.md): tldr, impact and breaks on a card, impact
// sorting, the Map view, the Decided drawer and the Matrix toggle. An old session renders as before.
// PLAYWRIGHT_PKG=/path/to/@playwright/test/index.mjs node test/map.e2e.mjs
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { watchCsp } from "./csp-watch.mjs";

const { chromium } = await import(process.env.PLAYWRIGHT_PKG || "@playwright/test");
const server = join(dirname(fileURLToPath(import.meta.url)), "..", "server.mjs");
const scratch = mkdtempSync(join(tmpdir(), "grill-map-"));
const env = { ...process.env, GRILL_HOME: join(scratch, "home") };
const cli = (args, input) => execFileSync(process.execPath, [server, ...args], { env, cwd: scratch, encoding: "utf8", input });
const { session } = JSON.parse(cli(["new", "--topic", "Rich grill"]));
const patch = (value) => cli(["patch", "--session", session], JSON.stringify(value));
const opt = (k, text, extra = {}) => ({ k, text, ...extra });
const r = (ux, correct, risk, cost) => ({ ux, correct, risk, cost });
// An old-style session first: no impact, tldr, breaks or levels; q2 listed before q1.
patch({ agent: { status: "waiting", handled: 0 }, questions: [
  { id: "q2", round: 1, title: "Queue", body: "Body two.", options: [opt("A", "Redis list"), opt("B", "Postgres table")], rec: { option: "A", why: "Fast." } },
  { id: "q1", round: 1, title: "Storage", body: "Body one.", options: [opt("A", "Alpha"), opt("B", "Beta")], rec: { option: "A", why: "Simple." } },
] });

const child = spawn(process.execPath, [server, "serve", "--session", session], { env, stdio: ["ignore", "pipe", "inherit"] });
const ready = await new Promise((resolve, reject) => {
  let out = ""; const t = setTimeout(() => reject(new Error("server did not become ready")), 5000);
  child.stdout.on("data", (c) => { out += c; const line = out.split("\n").find((s) => s.includes('"type":"ready"')); if (line) { clearTimeout(t); resolve(JSON.parse(line)); } });
});
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = []; page.on("pageerror", (e) => errors.push(e.message));
const csp = await watchCsp(page);
const until = async (fn, what, ms = 5000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error("timed out: " + what); await new Promise((res) => setTimeout(res, 100)); } };
let passed = 0; const ok = (cond, name) => { assert.ok(cond, name); passed++; };
const navOrder = () => page.locator(".item").evaluateAll((els) => els.map((e) => e.dataset.q));
const text = (sel) => page.locator(sel).first().textContent();
const count = (sel) => page.locator(sel).count();

try {
  await page.goto(ready.url);
  await page.locator(".item").first().waitFor();
  ok(JSON.stringify(await navOrder()) === '["q2","q1"]', "an old round keeps its order");
  ok((await page.locator(".item.selected").getAttribute("data-q")) === "q2", "old default selection: the first open one");
  ok(await count(".pills") === 0 && await count(".tldr") === 0 && await count(".breaks") === 0 && await count(".optview") === 0 && await count(".details") === 0, "an old card has no pills, tldr, breaks, matrix toggle or fold");
  ok((await text(".card > p.body")) === "Body two.", "an old card shows its body under the title");
  ok(await count(".imk") === 0, "no impact markers in an old nav");
  ok((await text("#decided-toggle")) === "Decided · 0" && (await text("#map-toggle")) === "Map", "Decided and Map buttons show");

  // The rich round.
  patch({ questions: [
    { id: "q1", impact: "low", level: "check", levelReason: "high stakes, clear answer", status: "answered", answer: { kind: "option", option: "B" }, durable: true, tldr: "Beta keeps it simple." },
    { id: "q2", impact: "blocker", level: "skim", levelReason: "low stakes", tldr: "Use the Postgres table you already run.", breaks: "Jobs vanish on a **Redis restart**.",
      options: [opt("A", "Redis list", { ratings: r("good", "mixed", "poor", "good"), breaks: "Lost jobs on restart." }), opt("B", "Postgres table", { ratings: r("mixed", "good", "good", "na") })] },
    { id: "q3", round: 1, title: "Naming", body: "Taste.", level: "careful", levelReason: "high stakes, close call", status: "deferred", options: [opt("A", "x")], rec: { option: "A", why: "w" } },
    { id: "q4", round: 2, deps: ["q2"], title: "Retry policy", body: "b", impact: "low", options: [opt("A", "x")], rec: { option: "A", why: "w" } },
    { id: "q5", round: 2, deps: ["q2"], title: "Which workers may claim jobs from the shared queue", body: "b", impact: "high", multi: true,
      options: [opt("A", "Web", { ratings: r("good", "good", "good", "good") }), opt("B", "Cron", { ratings: r("poor", "mixed", "good", "mixed") })], rec: { options: ["A"], why: "w" } },
    { id: "q6", round: 2, deps: ["q1"], title: "Backups", body: "b", options: [opt("A", "x")], rec: { option: "A", why: "w" } },
  ] });
  await until(async () => (await count(".item")) === 6, "rich round lands");
  ok(JSON.stringify(await navOrder()) === '["q2","q3","q1","q5","q6","q4"]', "rounds sort by impact, then level, then id");
  await page.reload(); await page.locator(".item").first().waitFor();
  ok((await page.locator(".item.selected").getAttribute("data-q")) === "q5", "default selection follows the order (high impact first in the current round)");
  ok(await count('.item[data-q="q2"] .imk.blocker') === 1 && await count('.item[data-q="q5"] .imk.high') === 1 && await count('.item[data-q="q4"] .imk') === 0 && await count('.item[data-q="q6"] .imk') === 0, "nav marks blocker and high only");

  await page.locator('.item[data-q="q2"]').click();
  ok((await text(".pills .imp.ip-blocker")) === "Blocker" && await count(".pills .imp.skim") === 1, "impact pill next to the level pill");
  ok((await page.locator(".card .breaks").innerHTML()).includes("<strong>Redis restart</strong>") && (await text(".card .breaks")).startsWith("Breaks first:"), "breaks line, markdown rendered");
  ok((await text(".card .tldr")) === "Use the Postgres table you already run.", "tldr shown");
  const order = await page.evaluate(() => { const c = document.querySelector(".card"); const i = (s) => [...c.querySelectorAll("*")].indexOf(c.querySelector(s)); return [i(".pills"), i(".breaks"), i("h2"), i(".tldr"), i(".opts"), i(".why"), i(".details")]; });
  ok(order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1])), "card order: pills, breaks, title, tldr, options, why, details " + order);
  ok(await count(".card > p.body") === 0 && !(await page.locator("details.details").evaluate((d) => d.open)), "with a tldr the body sits in a closed Details fold");
  await page.locator("details.details summary").click();
  patch({ note: "a re-render" });
  await until(async () => (await count("nav .note")) === 1, "re-render");
  ok(await page.locator("details.details").evaluate((d) => d.open), "an opened fold stays open across a re-render");
  ok((await text('.opt[data-opt="A"] .obreaks')).includes("Lost jobs on restart."), "option breaks shown in the list");

  // Matrix.
  ok(await count(".optview") === 1 && await count(".optview [data-ov=list].on") === 1, "List | Matrix toggle on a rated card, List by default");
  await page.locator('[data-ov="matrix"]').click();
  ok(await count("table.matrix .mrow") === 2 && await count(".card .opt[data-opt]") === 0, "matrix replaces the option list");
  const heads = await page.locator("table.matrix th").allTextContents();
  ok(JSON.stringify(heads) === JSON.stringify(["", "Option", "User experience", "Technical correctness", "Risk", "Cost", "Breaks first"]), "axes columns and a breaks column: " + heads);
  ok(await count('.mrow.rec[data-opt="A"]') === 1, "recommended row marked");
  ok(await count('.mrow[data-opt="A"] .chip.p') === 1 && await count('.mrow[data-opt="B"] .chip.g') === 2 && (await text('.mrow[data-opt="B"] td:nth-child(6)')) === "—", "same chip colours; na shows a dash");
  await page.locator('.mrow[data-opt="B"]').click();
  ok(await count('.mrow.staged[data-opt="B"]') === 1 && (await text("#send")) === "Send 1 to Agent", "clicking a row stages that option");
  await page.reload(); await page.locator('.item[data-q="q2"]').click();
  ok(await count("table.matrix") === 1 && await count('.mrow.staged[data-opt="B"]') === 1, "matrix preference and staging survive a reload");
  await page.locator('.item[data-q="q5"]').click();
  ok(await count("table.matrix") === 1 && await count("table.matrix th") === 6, "the preference applies to every rated card; no breaks column without option breaks");
  await page.locator('.mrow[data-opt="B"]').click(); await page.locator('.mrow[data-opt="A"]').click();
  ok(await count(".mrow.staged") === 2 && (await text(".staged-line")).includes("accept") === false && (await text(".staged-line")).includes("A + B"), "multi question: rows toggle into a set");
  await page.locator('.item[data-q="q4"]').click();
  ok(await count(".optview") === 0 && await count(".opt[data-opt]") === 1, "an unrated card keeps the list, no toggle");
  await page.locator('.item[data-q="q2"]').click();
  await page.locator('[data-ov="list"]').click();
  await page.reload(); await page.locator('.item[data-q="q2"]').click();
  ok(await count("table.matrix") === 0 && await count('.opt.staged[data-opt="B"]') === 1, "back to List, persisted");

  // Decided drawer.
  await page.locator("#decided-toggle").click();
  ok((await text("#decided-toggle")) === "Decided · 1" && await page.locator("#decided").isVisible(), "drawer opens with the count");
  const dec = page.locator('#decided .dec.answered[data-go="q1"]');
  ok(await dec.count() === 1 && (await dec.textContent()).includes("B · Beta") && await dec.locator(".durable").count() === 1 && (await dec.locator(".tl").textContent()) === "Beta keeps it simple.", "answered row: id, title, chosen option text, durable, tldr");
  ok(await count('#decided .dec.deferred[data-go="q3"]') === 1 && (await page.locator("#decided .dec-open").last().textContent()) === "4 open", "then deferred, then the open count");
  await dec.click();
  ok(!(await page.locator("#decided").isVisible()) && (await page.locator(".item.selected").getAttribute("data-q")) === "q1", "clicking a row navigates and closes");
  patch({ questions: [{ id: "q4", status: "answered", answer: { kind: "text", text: "Exponential, max 5" } }] });
  await until(async () => (await text("#decided-toggle")) === "Decided · 2", "decided updates with the poll");
  await page.locator("#decided-toggle").click();
  const ids = await page.locator("#decided .dec.answered").evaluateAll((els) => els.map((e) => e.dataset.go));
  ok(JSON.stringify(ids) === '["q1","q4"]' && (await text('#decided .dec[data-go="q4"] .pick')).includes("Exponential, max 5"), "live: the text answer lands in dependency order");
  await page.locator("header h1").click();
  ok(!(await page.locator("#decided").isVisible()), "an outside click closes the drawer");

  // Map view.
  await page.locator('.item[data-q="q6"]').click();
  await page.locator("#map-toggle").click();
  ok(await page.evaluate(() => document.body.classList.contains("map")) && !(await page.locator("main").isVisible()) && (await text("#map-toggle")) === "Questions", "Map replaces the list and the card");
  ok(await count("#map svg .node") === 6 && await count("#map svg .edge") === 3, "a node per question, an edge per dep");
  ok(await count('#map .node.sel[data-node="q6"]') === 1, "the map opens on the selected question");
  ok((await page.locator('#map .node[data-node="q2"] rect').getAttribute("stroke-width")) === "3.2" && (await page.locator('#map .node[data-node="q4"] rect').getAttribute("stroke-width")) === "1", "impact sets the border weight");
  ok((await text('#map .node[data-node="q5"] .nt')).endsWith("…"), "a long title is truncated");
  ok(await count('#map .node.answered[data-node="q1"]') === 1 && await count('#map .node.deferred[data-node="q3"]') === 1, "status classes colour the nodes");
  await page.locator('#map .node[data-node="q2"]').click();
  ok(await count("#map svg.focus") === 1 && await count('#map .node.sel[data-node="q2"]') === 1, "clicking a node selects it");
  const dim = await page.locator("#map .node.dim").evaluateAll((els) => els.map((e) => e.dataset.node).sort());
  ok(JSON.stringify(dim) === '["q1","q3","q6"]', "ancestors and descendants stay lit, the rest dims: " + dim);
  ok(await count("#map .edge.hl") === 2 && await count('#map .edge.dim[data-edge="q1>q6"]') === 1, "edges on the path highlight");
  ok((await text("aside .mapcard h4")) === "Queue" && (await text("aside .mapcard .tldr")).includes("Postgres table") && (await text("aside .mapcard .breaks")).includes("Redis restart") && (await page.locator("aside .mapcard").textContent()).includes("unlocks Q4, Q5"), "side card: title, tldr, breaks, lineage");
  ok((await page.locator("aside .mapcard").textContent()).includes("Recommended A"), "an open question's card shows the recommendation");
  await page.locator('#map .node[data-node="q5"]').click();
  ok(await count('#map .edge.hl[data-edge="q2>q5"]') === 1 && await count('#map .node.dim[data-node="q4"]') === 1, "a descendant's ancestors light up instead");
  ok(await page.locator("#map").evaluate((m) => getComputedStyle(m).overflow === "auto"), "the map scrolls when large");
  const fill = () => page.locator('#map .node[data-node="q1"] rect').evaluate((e) => getComputedStyle(e).fill);
  const light = await fill(); await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; }); const dark = await fill();
  ok(light !== dark, `nodes follow the theme (${light} vs ${dark})`);
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await page.locator("#map-open").click();
  ok(!(await page.evaluate(() => document.body.classList.contains("map"))) && (await page.locator(".item.selected").getAttribute("data-q")) === "q5" && (await text(".card h2")).startsWith("Which workers"), "Open question goes back to the card");
  ok(errors.length === 0, "no page errors: " + errors.join("; "));
  const violations = await csp();
  ok(violations.length === 0, "no CSP violations: " + violations.join("; "));
  console.log(`map e2e: ${passed} checks passed`);
} finally {
  await browser.close();
  child.kill();
}
