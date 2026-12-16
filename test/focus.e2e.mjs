// grill-3000 I2a: focus mode (F), clickable figure nodes (node ref → snippet popover) and the
// devil's advocate card in the discussion (holds / changed / did not hold, legacy pros and cons).
// Real serve, state written through the patch CLI. Writes screenshots in both themes.
// PLAYWRIGHT_PKG=/path/to/@playwright/test/index.mjs node test/focus.e2e.mjs [outdir]
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { watchCsp } from "./csp-watch.mjs";

const { chromium } = await import(process.env.PLAYWRIGHT_PKG || "@playwright/test");
const server = join(dirname(fileURLToPath(import.meta.url)), "..", "server.mjs");
const shots = process.argv[2] || "/tmp/grill-i2a";
mkdirSync(shots, { recursive: true });
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "grill-focus-")));
mkdirSync(join(scratch, "src"));
writeFileSync(join(scratch, "src", "queue.ts"), Array.from({ length: 60 }, (_, i) => i === 41 ? "  if (job.tries >= MAX_TRIES) return deadLetter(job);" : i === 42 ? "  await backoff(job.tries++);" : `  // queue.ts line ${i + 1}`).join("\n") + "\n");
const env = { ...process.env, GRILL_HOME: join(scratch, ".home") };
const cli = (args, input) => execFileSync(process.execPath, [server, ...args], { env, cwd: scratch, encoding: "utf8", input });
const { session } = JSON.parse(cli(["new", "--topic", "Focus mode"]));
const patch = (value) => cli(["patch", "--session", session], JSON.stringify(value));
const opts = [{ k: "A", text: "Three columns plus a focus mode" }, { k: "B", text: "One-column brief" }, { k: "C", text: "Map first" }];
const flow = { type: "figure", kind: "flow", caption: "Where the retry lives", nodes: [
  { id: "q", label: "Queue", note: "jobs wait here" }, { id: "w", label: "Worker retry loop", col: 1, tone: "accent", ref: "src/queue.ts:42-43" }, { id: "d", label: "Dead letter", col: 2, tone: "risk" }],
  edges: [{ from: "q", to: "w", label: "job" }, { from: "w", to: "d", label: "3 tries" }] };
const devil = (holds) => ({ against: "Five required parts **multiply tokens** on every question; on 15+ questions the agent fills them in by rote.", scenario: "A 20-question grill: on check cards the context is boilerplate, you stop reading it and miss the one limit in Q14.", holds });

patch({ agent: { status: "waiting", handled: 0 }, questions: [
  { id: "q1", round: 1, title: "What shape should the page take?", tldr: "Keep three columns and add a focus mode for wide figures.", options: opts, rec: { option: "A", why: "Keeps navigation." },
    blocks: [flow], explore: devil(true), thread: [{ who: "user", text: "Is the card too cramped?" }, { who: "agent", text: "Focus mode gives it the full width." }] },
  { id: "q2", round: 1, title: "Where does the discussion live in focus?", options: opts, rec: { option: "A", why: "Slide-over keeps the width." } },
  { id: "q3", round: 1, title: "Legacy explore table", options: opts.slice(0, 2), rec: { option: "A", why: "w" },
    explore: { rows: [{ option: "A", pros: ["Fast"], cons: ["Rigid"] }, { option: "B", pros: ["Safe"], cons: ["Slow"] }] } },
  { id: "q4", round: 2, title: "Did the rec survive?", options: opts.slice(0, 2), rec: { option: "A", why: "w" }, explore: devil(false) },
] });
// The attack on q2 won: the rec moves in the same patch as the explore (recHistory at ≥ explore.at).
patch({ questions: [{ id: "q2", explore: devil(false), rec: { option: "B", why: "A brief reads better.", changed: "The devil's advocate showed the slide-over hides wide figures." } }] });
const st = JSON.parse(readFileSync(join(session, "state.json"), "utf8"));
assert.ok(Date.parse(st.questions[1].recHistory[0].at) >= Date.parse(st.questions[1].explore.at), "rec change stamped with or after the explore");

const child = spawn(process.execPath, [server, "serve", "--session", session], { env, stdio: ["ignore", "pipe", "inherit"] });
const ready = await new Promise((resolve, reject) => {
  let out = ""; const t = setTimeout(() => reject(new Error("server did not become ready")), 5000);
  child.stdout.on("data", (c) => { out += c; const line = out.split("\n").find((s) => s.includes('"type":"ready"')); if (line) { clearTimeout(t); resolve(JSON.parse(line)); } });
});
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const errors = []; page.on("pageerror", (e) => errors.push(e.message));
const csp = await watchCsp(page);
const until = async (fn, what, ms = 8000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error("timed out: " + what); await new Promise((r) => setTimeout(r, 100)); } };
let passed = 0; const ok = (cond, name) => { assert.ok(cond, name); passed++; };
const count = (sel) => page.locator(sel).count();
const text = async (sel) => ((await page.locator(sel).first().textContent()) || "").replace(/\s+/g, " ").trim();
const isFocus = () => page.evaluate(() => document.body.classList.contains("focus"));
const isSlide = () => page.evaluate(() => document.body.classList.contains("slide"));
const asideShown = () => page.evaluate(() => { const a = document.getElementById("aside"); const r = a.getBoundingClientRect(); return getComputedStyle(a).visibility === "visible" && r.right <= innerWidth + 1 && r.left < innerWidth - 100; });
const settle = () => page.waitForTimeout(260); // the slide-over transition is .2s
const theme = (t) => page.evaluate((x) => { document.documentElement.dataset.theme = x; }, t);
const popOpen = () => page.evaluate(() => { const p = document.getElementById("ref-pop"); return !!p && !p.hidden; });

try {
  await page.goto(ready.url);
  await page.locator(".card h2").waitFor();
  ok(await page.locator("#focus-toggle").isVisible() && (await text("#focus-toggle .fl")) === "Focus" && (await text("#focus-toggle kbd")) === "F" && !(await isFocus()), "Focus button with an F hint in the header; off by default");
  for (const t of ["light", "dark"]) { await theme(t); await page.screenshot({ path: join(shots, `normal-${t}.png`) }); }
  await theme("light");

  // Toggle with the button, then with F.
  const cardW0 = (await page.locator(".card").boundingBox()).width;
  await page.locator("#focus-toggle").click();
  ok(await isFocus() && (await page.locator("#focus-toggle").getAttribute("aria-pressed")) === "true", "button turns focus on");
  ok(!(await page.locator("nav").isVisible()) && await page.locator("#qstrip").isVisible(), "the question list gives way to the strip");
  ok(await count("#qstrip .qs-i") === 4 && (await page.locator("#qstrip .qs-i").allTextContents()).map((s) => s.replace(/[^Q\d].*$/, "")).join(" ") === "Q1 Q2 Q3 Q4", "strip lists Q1 · Q2 · Q3 · Q4");
  ok(await count("#qstrip .qs-sep") === 2 && await count("#qstrip .qs-r") === 2, "dots between questions, a label per round");
  ok(!(await asideShown()), "the discussion is out of the way in focus");
  const mainBox = await page.locator("main").boundingBox(), cardW1 = (await page.locator(".card").boundingBox()).width;
  ok(mainBox.width > 1400 && cardW1 > cardW0 + 200, `card spans the width (${cardW0} → ${cardW1}, main ${mainBox.width})`);
  await page.keyboard.press("f");
  ok(!(await isFocus()) && await page.locator("nav").isVisible() && await asideShown(), "F turns focus off: three columns back");
  await page.keyboard.press("F");
  ok(await isFocus(), "F (shift) turns it on again");
  await page.keyboard.press("Control+f").catch(() => {});
  ok(await isFocus(), "with a modifier F is left to the browser");

  // Typing an f in a text box never toggles.
  await page.locator("#free").click();
  await page.keyboard.type("fff");
  ok(await isFocus() && (await page.locator("#free").inputValue()) === "fff", "F is ignored while typing in a textarea");
  await page.locator("#free").fill("");
  await page.locator(".card h2").click();

  // Strip navigation: status colours and the current question.
  ok((await page.locator('#qstrip .qs-i[data-q="q4"]').getAttribute("class")).includes("selected") && await count("#qstrip .qs-i.selected") === 1, "current question (the open one in the current round) highlighted");
  ok((await page.locator('#qstrip .qs-i[data-q="q1"]').getAttribute("class")).includes("open"), "status class on strip items");
  await page.locator('#qstrip .qs-i[data-q="q2"]').click();
  ok((await text(".card h2")) === "Where does the discussion live in focus?" && (await page.locator('#qstrip .qs-i[data-q="q2"]').getAttribute("aria-current")) === "true", "a click in the strip navigates");
  await page.locator('#qstrip .qs-i[data-q="q1"]').click();
  ok((await text("#slide-open")) === "Discussion · 2", "Discussion button counts the thread");

  // Slide-over: open with the button, close with Esc; open again, close with a click outside.
  await page.locator("#slide-open").click(); await settle();
  ok(await isSlide() && await asideShown(), "Discussion opens the slide-over from the right");
  const ab = await page.locator("aside").boundingBox();
  ok(Math.abs(ab.x + ab.width - 1440) < 2 && ab.width <= 520 && ab.y < mainBox.y, "slide-over sits on the right edge over the card");
  for (const t of ["light", "dark"]) { await theme(t); await page.screenshot({ path: join(shots, `slide-${t}.png`) }); }
  await theme("light");
  // Devil's advocate: the recommendation held.
  ok(await count("aside .devil") === 1 && (await text("aside .devil .verdict")) === "Recommendation holds", "devil's advocate card, rec holds");
  ok((await page.locator("aside .devil .devil-k").allTextContents()).join("|") === "Strongest case against|How it fails" && (await text("aside .devil")).includes("multiply tokens"), "strongest case against and how it fails, markdown rendered");
  ok(await count("aside .devil strong") === 1, "markdown bold in the case against");
  await page.locator("aside textarea").click();
  ok(await isSlide(), "a click inside the panel keeps it open");
  await page.keyboard.press("Escape"); await settle();
  ok(!(await isSlide()) && !(await asideShown()) && await isFocus(), "Esc closes the slide-over, focus stays");
  await page.locator("#slide-open").click(); await settle();
  await page.locator("aside .slide-x").click(); await settle();
  ok(!(await isSlide()), "× closes the slide-over");
  await page.locator("#slide-open").click(); await settle();
  await page.locator(".card .tldr").click(); await settle();
  ok(!(await isSlide()), "a click on the card outside closes the slide-over");

  // Devil's advocate verdicts on the other questions, opened through the slide-over.
  const devilOf = async (id) => { await page.locator(`#qstrip .qs-i[data-q="${id}"]`).click(); if (!(await isSlide())) await page.locator("#slide-open").click(); await settle(); };
  await devilOf("q2");
  ok((await text("aside .devil .verdict")) === "Recommendation changed · now B" && await count("aside .devil .v-changed") === 1, "rec changed after the attack: changed badge");
  await devilOf("q3");
  ok(await count("aside .devil") === 0 && await count("aside table.procon tbody tr") === 2 && (await text("aside .explore-head")).startsWith("Pros and cons"), "legacy rows still render as the pros and cons table");
  await devilOf("q4");
  ok((await text("aside .devil .verdict")) === "Recommendation did not hold", "holds false with no rec change yet");
  ok((await text("#explore")) === "Devil's advocate", "the button reads Devil's advocate");
  await page.keyboard.press("Escape"); await settle();

  // Persistence: focus survives a reload; the slide-over does not.
  await page.reload(); await page.locator(".card h2").waitFor();
  ok(await isFocus() && !(await isSlide()) && await page.locator("#qstrip").isVisible(), "focus persists after reload");

  // The Map view is never in focus; back on the questions it is again.
  await page.locator("#map-toggle").click();
  ok(!(await isFocus()) && await page.locator("#map").isVisible() && !(await page.locator("#focus-toggle").isVisible()), "Map view: no focus layout, no Focus button");
  await page.keyboard.press("f");
  ok(!(await isFocus()) && await page.locator("#map").isVisible(), "F does nothing on the Map");
  await page.locator("#map-toggle").click();
  ok(await isFocus(), "back on the questions focus applies again");

  // Node ref: the figure node opens the snippet popover like a chip.
  await page.locator('#qstrip .qs-i[data-q="q1"]').click();
  const node = page.locator('.card .b-fig .fig-ref[data-ref="src/queue.ts:42-43"]');
  ok(await node.count() === 1 && await count(".card .b-fig [data-ref]") === 1 && await count(".card .fig-ref-mark") === 1, "only the node with a ref is a link, with a corner mark");
  ok((await node.evaluate((g) => getComputedStyle(g).cursor)) === "pointer", "pointer cursor on the node");
  await node.click();
  await until(() => page.evaluate(() => !!document.querySelector("#ref-pop tr.hl")), "snippet loaded");
  ok(await popOpen() && (await text("#ref-pop .rp-path")) === "src/queue.ts:42-43", "node click opens the popover for its ref");
  ok((await page.locator("#ref-pop tr.hl .lc").allTextContents()).join("\n").includes("deadLetter(job)") && await count("#ref-pop tr.hl") === 2, "the snippet highlights the node's lines");
  for (const t of ["light", "dark"]) { await theme(t); await page.screenshot({ path: join(shots, `focus-node-ref-${t}.png`) }); }
  await page.keyboard.press("Escape");
  ok(!(await popOpen()) && await isFocus(), "Esc closes the popover first");
  await node.focus(); await page.keyboard.press("Enter");
  await until(popOpen, "keyboard opens the popover");
  ok(await popOpen(), "Enter on a focused node opens the popover");
  await page.keyboard.press("Escape");
  await page.mouse.move(0, 0);
  for (const t of ["light", "dark"]) { await theme(t); await page.screenshot({ path: join(shots, `focus-${t}.png`) }); }

  // The figure export ignores refs.
  const svg = cli(["figure", "--session", session, "--q", "q1", "--out", join(scratch, "q1.svg")]) && readFileSync(join(scratch, "q1.svg"), "utf8");
  ok(svg.includes("Worker retry loop") && !svg.includes("data-ref") && !svg.includes("src/queue.ts"), "exported SVG has no node refs");

  // A narrow screen (< 761px) has no focus layout: the preference waits, F does nothing, and the
  // window growing again brings focus back without a reload.
  await page.setViewportSize({ width: 390, height: 800 }); await settle();
  ok(!(await isFocus()) && !(await isSlide()) && !(await page.locator("#focus-toggle").isVisible()) && await page.locator("nav").isVisible(), "narrow: no focus layout, no Focus button, the list is back");
  await page.locator(".card h2").click();
  await page.keyboard.press("f");
  ok(!(await isFocus()) && await page.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith("grill:")))).focus === true), "narrow: F does nothing, the preference is kept");
  const sumQ = await page.evaluate(() => [...document.querySelectorAll("nav .item[data-q]")].map((e) => e.dataset.q));
  let opened = false;
  for (const id of sumQ) {
    await page.locator(`nav .item[data-q="${id}"]`).click();
    if (!(await count(".card .pathsum a"))) continue;
    await page.evaluate(() => scrollTo(0, 0));
    await page.locator(".card .pathsum a").click(); await settle();
    const r = await page.locator("aside").boundingBox(), vh = 800;
    ok(!(await isSlide()) && (await text("aside .tab.on")).startsWith("Path to decision") && r.y < vh && r.y + r.height > 0, `narrow: open path → the Path tab, scrolled into view (${id}, aside at y=${Math.round(r.y)})`);
    opened = true; break;
  }
  ok(opened, "a card with a path summary to open on the narrow screen");
  await page.locator('aside .tab[data-tab="talk"]').click();
  await page.setViewportSize({ width: 1440, height: 900 }); await settle();
  ok(await isFocus() && await page.locator("#focus-toggle").isVisible() && !(await isSlide()), "wide again: focus is back (resize, no reload), the slide-over closed");

  // Off again with the button.
  await page.locator("#focus-toggle").click();
  ok(!(await isFocus()) && await page.locator("nav").isVisible(), "the button turns focus off");

  ok(errors.length === 0, "no page errors: " + errors.join("; "));
  const violations = await csp();
  ok(violations.length === 0, "no CSP violations: " + violations.join("; "));
  console.log(`focus e2e: ${passed} checks passed; screenshots in ${shots}`);
} finally {
  await browser.close();
  child.kill();
}
