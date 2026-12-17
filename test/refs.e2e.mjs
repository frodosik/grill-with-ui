// Rich grill, wiring phase (docs/rich-grill-design.md): the "What changed" line from recHistory,
// the Sources row (refs) on a card and under agent messages, the code-ref snippet popover fed by
// GET /ref (sources chips and inline [[path:line]] chips alike, with its inline errors), and the
// Diagram action. Writes screenshots in both themes.
// PLAYWRIGHT_PKG=/path/to/@playwright/test/index.mjs node test/refs.e2e.mjs [outdir]
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { watchCsp } from "./csp-watch.mjs";

const { chromium } = await import(process.env.PLAYWRIGHT_PKG || "@playwright/test");
const server = join(dirname(fileURLToPath(import.meta.url)), "..", "server.mjs");
const shots = process.argv[2] || "/tmp/grill-wire";
mkdirSync(shots, { recursive: true });
// The scratch folder is the project: `new` runs there, so /ref resolves paths under it.
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "grill-refs-")));
const outside = mkdtempSync(join(tmpdir(), "grill-refs-out-"));
mkdirSync(join(scratch, "src"));
const queueTs = Array.from({ length: 90 }, (_, i) => i === 41 ? "  if (job.tries >= MAX_TRIES) return deadLetter(job);" : i === 42 ? "  await backoff(job.tries++);" : `  // queue.ts line ${i + 1}`);
writeFileSync(join(scratch, "src", "queue.ts"), ["export async function retry(job) {", ...queueTs.slice(1)].join("\n") + "\n");
writeFileSync(join(scratch, ".env"), "OPENAI_KEY=sk-secret\n");
writeFileSync(join(scratch, "logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 1, 2]));
writeFileSync(join(outside, "passwd"), "root:x:0:0\n");
symlinkSync(join(outside, "passwd"), join(scratch, "src", "escape.txt"));
const env = { ...process.env, GRILL_HOME: join(scratch, ".home") };
const cli = (args, input) => execFileSync(process.execPath, [server, ...args], { env, cwd: scratch, encoding: "utf8", input });
const { session } = JSON.parse(cli(["new", "--topic", "Refs and changes"]));
const patch = (value) => cli(["patch", "--session", session], JSON.stringify(value));
const sends = () => (existsSync(join(session, "events.jsonl")) ? readFileSync(join(session, "events.jsonl"), "utf8").split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }) : []);
const opts = [{ k: "A", text: "Retry inline in the request" }, { k: "B", text: "Queue with a fixed retry count" }, { k: "C", text: "Queue with backoff and a dead letter" }];
const flow = { type: "figure", kind: "flow", caption: "Retry path", nodes: [{ id: "q", label: "Queue" }, { id: "w", label: "Worker", col: 1 }], edges: [{ from: "q", to: "w", label: "job" }] };

patch({ agent: { status: "waiting", handled: 0 }, questions: [
  { id: "q1", round: 1, title: "How do failed parse jobs retry?", tldr: "Back off and dead-letter after three tries; the queue already counts tries.",
    body: "The retry loop is at [[src/queue.ts:42-43]]; secrets [[.env:1]], a binary [[logo.png:1]], an escape [[src/escape.txt:1]] and a gone file [[src/gone.ts:3]].",
    options: opts, rec: { option: "A", why: "Fewest moving parts." },
    refs: [{ kind: "code", path: "src/queue.ts", line: 42, note: "where a job gives up" }, { kind: "code", path: "src/queue.ts", line: 1, end: 3 },
      { kind: "web", href: "https://www.rabbitmq.com/docs/dlx", title: "Dead letter exchanges", note: "prior art" }, { kind: "web", href: "https://example.com/retries" }],
    thread: [{ who: "user", text: "Where is the retry today?" }, { who: "agent", text: "In the worker loop.", refs: [{ kind: "code", path: "src/queue.ts", line: 43 }, { kind: "web", href: "https://docs.aws.amazon.com/sqs/" }] }] },
  { id: "q2", round: 1, title: "Where do retries live?", body: "Pick one.", options: opts.slice(0, 2), rec: { option: "B", why: "Simple." } },
  { id: "q3", round: 1, title: "Retry path drawn", body: "Has a figure.", options: opts.slice(0, 2), rec: { option: "A", why: "w" }, blocks: [flow] },
  { id: "q4", round: 2, title: "Log level name", body: "Taste.", options: opts.slice(0, 2), rec: { option: "A", why: "w" }, level: "skim", levelReason: "low stakes" },
  { id: "q5", round: 2, title: "Brand colour", body: "Yours.", options: opts.slice(0, 2), rec: { option: "A", why: "w" }, level: "yours", levelReason: "taste" },
] });
// Two rec changes: A → B, then B → C. The server keeps both in recHistory.
patch({ questions: [{ id: "q1", rec: { option: "B", why: "A blocks the upload request.", changed: "Uploads time out on big PDFs." } }] });
patch({ questions: [{ id: "q1", rec: { option: "C", why: "Backoff spreads the load; the dead letter keeps the failure visible.", changed: "Q2 settled on a shared queue, so a dead letter is free." } }] });
const hist = JSON.parse(readFileSync(join(session, "state.json"), "utf8")).questions[0].recHistory;
assert.deepEqual(hist.map((h) => h.option), ["A", "B"], "the server recorded both replaced recs");

const child = spawn(process.execPath, [server, "serve", "--session", session], { env, stdio: ["ignore", "pipe", "inherit"] });
const ready = await new Promise((resolve, reject) => {
  let out = ""; const t = setTimeout(() => reject(new Error("server did not become ready")), 5000);
  child.stdout.on("data", (c) => { out += c; const line = out.split("\n").find((s) => s.includes('"type":"ready"')); if (line) { clearTimeout(t); resolve(JSON.parse(line)); } });
});
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(ready.url).origin }).catch(() => {});
const page = await context.newPage();
const errors = []; page.on("pageerror", (e) => errors.push(e.message));
const csp = await watchCsp(page);
const until = async (fn, what, ms = 8000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error("timed out: " + what); await new Promise((r) => setTimeout(r, 100)); } };
let passed = 0; const ok = (cond, name) => { assert.ok(cond, name); passed++; };
const count = (sel) => page.locator(sel).count();
const text = (sel) => page.locator(sel).first().textContent();
const open = async (id) => { await page.locator(`.item[data-q="${id}"]`).click(); await page.locator(".card h2").waitFor(); };
const pop = page.locator("#ref-pop");
const popOpen = () => page.evaluate(() => { const p = document.getElementById("ref-pop"); return !!p && !p.hidden; });
const theme = (t) => page.evaluate((x) => { document.documentElement.dataset.theme = x; }, t);

try {
  await page.goto(ready.url);
  await open("q1");

  // What changed: only the latest change under the why; the full history lives in the Path tab.
  const changed = (await text(".card .rec-changed")).replace(/\s+/g, " ").trim();
  ok(/^What changed ?Was B → now C · because Q2 settled on a shared queue, so a dead letter is free\. · \d{1,2}:\d\d/.test(changed), "what changed: was → now · because · time: " + changed);
  ok(await count(".card .rec-hist") === 0 && await count(".card .rec-changed") === 1, "no History fold on the card");
  const order = await page.evaluate(() => { const c = document.querySelector(".card"); const i = (s) => [...c.querySelectorAll("*")].indexOf(c.querySelector(s)); return [i(".why"), i(".rec-changed"), i(".details")]; });
  ok(order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1])), "order: why, what changed, Details " + order);
  ok(await count(".card .sources") === 0 && await count(".card .srcfold") === 0, "no Sources on the card: they live in the Path tab");
  const msgSrc = page.locator("aside .msg.agent .sources");
  ok(await msgSrc.locator(".ref-chip").count() === 1 && (await msgSrc.locator(".src-host").textContent()) === "docs.aws.amazon.com", "an agent message carries its own sources row");

  // The Path tab: every change, newest first (from → to · because · time).
  await page.locator('aside .tab[data-tab="path"]').click();
  const steps = (await page.locator("aside .ps-hist li").allTextContents()).map((t) => t.replace(/\s+/g, " ").trim());
  ok(steps.length === 2 && /^Was B → now C · because Q2 settled/.test(steps[0]) && /^Was A → now B · because Uploads time out on big PDFs\. · \d{1,2}:\d\d/.test(steps[1]), "path history, newest first: " + JSON.stringify(steps));
  // Sources in the Path tab: the refs first (code chips path:line, web chips with the domain first).
  const src = page.locator("aside .ps-src .sources");
  ok(JSON.stringify((await src.locator(".ref-chip").allTextContents()).slice(0, 2)) === JSON.stringify(["src/queue.ts:42", "src/queue.ts:1-3"]), "code chips read path:line");
  ok(JSON.stringify(await src.locator(".src-chip.web .src-host").allTextContents()) === JSON.stringify(["rabbitmq.com", "example.com"]) && (await src.locator(".src-chip.web .src-t").first().textContent()) === "Dead letter exchanges", "web chips: domain, then title");
  ok((await src.locator(".src-chip.web").first().getAttribute("target")) === "_blank" && (await src.locator(".src-chip.web").first().getAttribute("rel")) === "noopener noreferrer", "web chips open safely in a new tab");

  // The snippet popover from a sources chip.
  await src.locator(".ref-chip").first().click();
  await pop.locator("table").waitFor();
  ok((await pop.locator(".rp-path").textContent()) === "src/queue.ts:42" && (await pop.locator(".rp-note").textContent()) === "where a job gives up", "popover header: path:line and the ref's note");
  const nums = await pop.locator("td.ln").allTextContents();
  ok(nums.join() === "36,37,38,39,40,41,42,43,44,45,46,47,48", "± 6 lines of context with line numbers: " + nums.join());
  ok(JSON.stringify(await pop.locator("tr.hl td.ln").allTextContents()) === '["42"]' && (await pop.locator("tr.hl td.lc").textContent()).includes("deadLetter(job)"), "the referenced line is highlighted");
  ok((await pop.locator(".rp-f").textContent()) === "Lines 36–48 of 90", "footer: shown range and total");
  ok(await pop.evaluate((p) => getComputedStyle(p.querySelector("td.lc")).fontFamily.includes("monospace")), "monospace");
  await theme("light");
  await page.screenshot({ path: join(shots, "popover-light.png") });
  await theme("dark");
  await page.screenshot({ path: join(shots, "popover-dark.png") });
  await pop.screenshot({ path: join(shots, "popover-only-dark.png") });
  await theme("light");
  await pop.locator(".rp-copy").click();
  ok(await until(async () => (await pop.locator(".rp-copy").textContent()) === "Copied", "copy confirms"), "copy path:line confirms");
  ok(await page.evaluate(() => navigator.clipboard.readText()).then((t) => t === "src/queue.ts:42", () => true), "the clipboard holds path:line");
  await page.keyboard.press("Escape");
  ok(!(await popOpen()), "Esc closes the popover");

  // A range chip highlights the range; a click outside closes.
  await src.locator(".ref-chip").nth(1).click();
  await pop.locator("table").waitFor();
  ok(JSON.stringify(await pop.locator("tr.hl td.ln").allTextContents()) === '["1","2","3"]', "a range highlights every line in it");
  await page.locator(".card h2").click();
  ok(!(await popOpen()), "a click outside closes the popover");

  // Inline [[path:line]] chips in markdown open the same popover; errors show inline.
  await page.locator("details.details summary").click();
  const body = page.locator(".card .details .body");
  await body.locator('.ref-chip[data-path="src/queue.ts"]').click();
  await pop.locator("table").waitFor();
  ok(JSON.stringify(await pop.locator("tr.hl td.ln").allTextContents()) === '["42","43"]' && (await pop.locator(".rp-path").textContent()) === "src/queue.ts:42-43", "an inline chip opens the snippet with its range");
  for (const [p, re] of [[".env", /^denied/], ["logo.png", /^binary file$/], ["src/escape.txt", /^outside the project$/], ["src/gone.ts", /^not found$/]]) {
    await body.locator(`.ref-chip[data-path="${p}"]`).click();
    await pop.locator(".rp-err").waitFor();
    ok(re.test(await pop.locator(".rp-err").textContent()) && await pop.locator("table").count() === 0, `${p}: the error shows inline: ${await pop.locator(".rp-err").textContent()}`);
  }
  await page.keyboard.press("Escape");
  // The poll re-renders the card; an open popover stays.
  await page.locator('aside .tab[data-tab="talk"]').click();
  await msgSrc.locator(".ref-chip").click();
  await pop.locator("table").waitFor();
  patch({ note: "a re-render" });
  await page.locator("nav .note").waitFor();
  ok(await popOpen() && (await pop.locator(".rp-path").textContent()) === "src/queue.ts:43", "a thread chip opens it, and a re-render keeps it open");
  await page.keyboard.press("Escape");

  // Screenshots: what changed + sources (card top), the thread's sources, both themes.
  for (const t of ["light", "dark"]) {
    await theme(t);
    const box = await page.locator(".card .why").boundingBox(), end = await page.locator(".card .details").boundingBox();
    await page.screenshot({ path: join(shots, `changed-sources-${t}.png`), clip: { x: box.x - 16, y: box.y - 16, width: 712, height: end.y + end.height - box.y + 32 } });
    await page.locator("aside").screenshot({ path: join(shots, `thread-sources-${t}.png`) });
  }
  await theme("light");

  // Diagram: shown with options, immediate, pending until handled, "again" once a figure exists.
  ok(await count(".title-row #explore + #diagram") === 1 && (await text("#diagram")) === "Diagram", "Diagram sits next to Explore deeper");
  await open("q3");
  ok((await text("#diagram")) === "Diagram again", "a question with a figure offers Diagram again");
  await open("q2");
  await page.locator("#diagram").click();
  const ev = await until(() => sends().find((e) => e.actions.some((a) => a.type === "figure")), "figure send");
  ok(JSON.stringify(ev.actions) === JSON.stringify([{ q: "q2", type: "figure" }]), "one click, one event: {q, type: figure}");
  // The event lands in events.jsonl before the page records it as pending: wait for the page.
  await page.locator("#diagram .spin").waitFor();
  ok(await page.locator("#diagram").isDisabled() && (await text("#diagram")).includes("Diagramming…"), "the button spins, disabled");
  ok(await page.locator("#explore").isDisabled() && (await text("#send")) === "Send to Agent", "other sends wait; nothing staged");
  ok(await count('.item[data-q="q2"] .mark.pending') === 0, "the nav does not mark it as a sent answer");
  await page.reload(); await open("q2");
  ok((await text("#diagram")).includes("Diagramming…"), "the pending state survives a reload");
  patch({ agent: { status: "waiting", handled: ev.seq }, questions: [{ id: "q2", blocks: [flow] }] });
  await until(async () => (await text("#diagram")) === "Diagram again" && await page.locator("#diagram").isEnabled(), "diagram handled");
  ok(await count(".card .b-fig svg") === 1, "handled: the figure shows, the button offers Diagram again");

  // No Diagram on skim or your-call questions (a figure is for structural differences).
  for (const id of ["q4", "q5"]) { await open(id); ok(await count("#diagram") === 0 && await count("#explore") === 1, `${id}: Explore deeper but no Diagram`); }
  // One POST in flight: a double click on Explore deeper sends one event, not two.
  await open("q4");
  const before = sends().length;
  await page.locator("#explore").evaluate((b) => { b.click(); b.click(); });
  await until(() => sends().length > before, "explore send");
  await page.locator("#explore .spin").waitFor();
  ok(sends().slice(before).length === 1 && sends().slice(before)[0].actions[0].type === "explore", "a double click sends one explore event");

  ok(errors.length === 0, "no page errors: " + errors.join("; "));
  const violations = await csp();
  ok(violations.length === 0, "no CSP violations (figures, popover, chips): " + violations.join("; "));
  console.log(`refs e2e: ${passed} checks passed; screenshots in ${shots}`);
} finally {
  await browser.close();
  child.kill();
}
