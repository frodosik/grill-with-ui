// The free-text answer: #free grows with its text, Edit on a staged and on a recorded text answer
// (loads it into the editor, caret at the end; staging again replaces it), the large editor
// (Expand: Write | Preview with the card's own render, Esc / Close, ⌘↩ stages), a long staged
// text clipped to three lines, a long recorded answer clamped with Show all, no Edit on a pending
// answer and none once the grill is finished. Real serve, state written through the patch CLI.
// PLAYWRIGHT_PKG=/path/to/@playwright/test/index.mjs node test/answer.e2e.mjs [outdir]
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { watchCsp } from "./csp-watch.mjs";

const { chromium } = await import(process.env.PLAYWRIGHT_PKG || "@playwright/test");
const server = join(dirname(fileURLToPath(import.meta.url)), "..", "server.mjs");
const shots = process.argv[2] || "/tmp/grill-answer";
mkdirSync(shots, { recursive: true });
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "grill-answer-")));
const env = { ...process.env, GRILL_HOME: join(scratch, ".home") };
const cli = (args, input) => execFileSync(process.execPath, [server, ...args], { env, cwd: scratch, encoding: "utf8", input });
const { session } = JSON.parse(cli(["new", "--topic", "Free-text answers"]));
const patch = (value) => cli(["patch", "--session", session], JSON.stringify(value));
const events = () => (existsSync(join(session, "events.jsonl")) ? readFileSync(join(session, "events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

const longAnswer = ["### Why neither option", "", ...Array.from({ length: 30 }, (_, i) => `- Point ${i + 1}: the **queue** must survive a restart, line ${i + 1}.`)].join("\n");
patch({ agent: { status: "waiting", handled: 0 }, questions: [
  { id: "q1", round: 1, title: "Where do retries live?", options: [{ k: "A", text: "In the worker" }, { k: "B", text: "In the queue" }], rec: { option: "B", why: "Survives a restart." } },
  { id: "q2", round: 1, title: "Dead letters?", options: [{ k: "A", text: "Yes" }, { k: "B", text: "No" }], rec: { option: "A", why: "Visible failures." },
    status: "answered", answer: { kind: "text", text: longAnswer } },
  { id: "q3", round: 1, title: "Log level name", options: [{ k: "A", text: "warn" }], rec: { option: "A", why: "w" }, status: "answered", answer: { kind: "text", text: "Short: *warn*." } },
] });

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
const open = async (id) => { await page.locator(`.item[data-q="${id}"]`).click(); await until(async () => (await text(".crumb")).startsWith(id.toUpperCase()), "card " + id); };
const height = (sel) => page.locator(sel).evaluate((e) => e.getBoundingClientRect().height);
const caret = (sel) => page.locator(sel).evaluate((e) => [document.activeElement === e, e.selectionStart, e.value.length]);
const stagedText = () => page.evaluate(() => { const k = Object.keys(localStorage).find((x) => x.startsWith("grill:")); const v = JSON.parse(localStorage.getItem(k)); return v.staged.q1 && v.staged.q1.answer && v.staged.q1.answer.text; });
const edOpen = () => page.evaluate(() => !document.getElementById("editor").hidden);
const theme = (t) => page.evaluate((x) => { document.documentElement.dataset.theme = x; }, t);

try {
  await page.goto(ready.url);
  await page.locator(".card h2").waitFor();
  await open("q1");

  // Auto-grow: three lines at rest, grows with the text, stops at half the window and scrolls.
  const rest = await height("#free");
  ok(rest >= 80 && rest <= 96, "#free starts at about three lines: " + rest);
  await page.locator("#free").fill(Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join("\n"));
  const grown = await height("#free");
  ok(grown > rest + 100 && await page.locator("#free").evaluate((e) => e.scrollHeight <= e.clientHeight + 1), "it grows with its text, no inner scroll: " + grown);
  await page.locator("#free").fill(Array.from({ length: 80 }, (_, i) => `line ${i + 1}`).join("\n"));
  const capped = await height("#free");
  ok(Math.abs(capped - 450) <= 2 && await page.locator("#free").evaluate((e) => getComputedStyle(e).overflowY === "auto" && e.scrollHeight > e.clientHeight), "capped at half the window (450px), then it scrolls: " + capped);
  await page.reload(); await page.locator(".card h2").waitFor(); await open("q1");
  ok(Math.abs((await height("#free")) - 450) <= 2, "a long draft is sized on render too (after a reload)");
  await page.locator("#free").fill("");
  ok(Math.abs((await height("#free")) - rest) <= 1, "and shrinks back when emptied");

  // Stage a long text: the staged line clips it to three lines and offers edit.
  const draft = "First paragraph of a long answer that keeps going on and on about why the retries belong in the queue rather than the worker. ".repeat(6).trim();
  await page.locator("#free").fill(draft);
  await page.locator("#stage-text").click();
  ok((await stagedText()) === draft && (await page.locator("#free").inputValue()) === "", "Stage text stages the draft and empties the box");
  const st = await page.locator(".staged-line .st-q").evaluate((e) => [e.getBoundingClientRect().height, parseFloat(getComputedStyle(e).lineHeight), e.scrollHeight > e.clientHeight + 1]);
  ok(st[0] <= st[1] * 3 + 2 && st[2], "the staged text is clipped to three lines: " + st);
  ok((await text(".staged-line")).startsWith("Staged text") && await count("#edit-staged") === 1 && await count("#clear-staged") === 1, "staged line: label, edit, clear");

  // Edit the staged text: into the box, focused, caret at the end; staging again replaces it.
  await page.locator("#edit-staged").click();
  ok((await page.locator("#free").inputValue()) === draft, "edit loads the staged text into the box");
  const [focused, at, len] = await caret("#free");
  ok(focused && at === len, "focused, caret at the end");
  ok((await stagedText()) === draft, "the staged answer stays staged while you edit");
  await page.locator("#free").press("End");
  await page.keyboard.type(" Edited.");
  await page.locator("#free").press("Control+Enter");
  ok((await stagedText()) === draft + " Edited." && (await page.locator("#free").inputValue()) === "", "staging again replaces the staged answer");
  ok(await count(".staged-line") === 1, "still one staged line");

  // Expand: the large editor on the same draft; side by side on a wide screen.
  await page.locator("#edit-staged").click();
  await page.locator("#expand").click();
  ok(await edOpen() && (await page.locator("#free-big").inputValue()) === draft + " Edited.", "Expand opens the editor on the same draft");
  const [bf, bat, blen] = await caret("#free-big");
  ok(bf && bat === blen, "the editor has focus, caret at the end");
  const box = await page.locator("#editor .ed-box").boundingBox();
  ok(Math.abs(box.width - 1440 * 0.8) <= 2 && Math.abs(box.height - 900 * 0.8) <= 2, "about 80vw × 80vh: " + JSON.stringify(box));
  ok(await page.locator("#free-big").isVisible() && await page.locator("#ed-prev").isVisible() && !(await page.locator("#editor .ed-tabs").isVisible()), "wide: Write and Preview side by side, no tabs");
  const md = "### Plan\n\nRetries live in the **queue** [[src/queue.ts:4]].\n\n- one\n- two";
  await page.locator("#free-big").fill(md);
  ok(await page.locator("#ed-prev :is(h4, h5)").count() === 1 && await page.locator("#ed-prev strong").count() === 1 && await page.locator("#ed-prev li").count() === 2 && await page.locator("#ed-prev .ref-chip").count() === 1, "the preview renders markdown (heading, bold, list, chip) live");
  ok((await page.locator("#free").inputValue()) === md, "the card's box follows the editor's draft");
  for (const t of ["light", "dark"]) { await theme(t); await page.screenshot({ path: join(shots, `editor-${t}.png`) }); }
  await theme("light");
  await page.screenshot({ path: "/tmp/one-fact-editor.png" });
  // Esc closes and returns to the card's box, the same draft, caret at the end.
  await page.locator("#free-big").press("Escape");
  ok(!(await edOpen()) && (await page.locator("#free").inputValue()) === md, "Esc closes; the draft is kept");
  const [cf, cat, clen] = await caret("#free");
  ok(cf && cat === clen, "back in the card's box, caret at the end");
  ok(Math.abs((await height("#free")) - rest) > 20, "the box re-grew to the draft");
  await page.reload(); await page.locator(".card h2").waitFor(); await open("q1");
  ok((await page.locator("#free").inputValue()) === md, "the editor's draft persists (local.drafts)");

  // Narrow: Write | Preview tabs.
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.locator("#expand").click();
  ok(await page.locator("#editor .ed-tabs").isVisible() && await page.locator("#free-big").isVisible() && !(await page.locator("#ed-prev").isVisible()), "narrow: tabs, Write first");
  await page.locator('#editor [data-ed="preview"]').click();
  ok(!(await page.locator("#free-big").isVisible()) && await page.locator("#ed-prev").isVisible() && (await page.locator('#editor [data-ed="preview"]').getAttribute("aria-selected")) === "true", "the Preview tab shows the render");
  await page.screenshot({ path: join(shots, "editor-narrow-preview.png") });
  await page.locator('#editor [data-ed="write"]').click();
  ok(await page.locator("#free-big").isVisible(), "back to Write");
  await page.locator("#ed-close").click();
  ok(!(await edOpen()), "Close closes");
  await page.setViewportSize({ width: 1440, height: 900 });
  // ⌘↩ in the editor stages and closes.
  await page.locator("#expand").click();
  await page.locator("#free-big").press("Control+Enter");
  ok(!(await edOpen()) && (await stagedText()) === md && (await page.locator("#free").inputValue()) === "", "⌘↩ in the editor stages the draft and closes it");
  ok(events().length === 0, "staging never sends");

  // Send: the pending answer has no Edit; once recorded, the preview matches the card's render.
  await page.locator("#send").click();
  await until(() => events().length === 1, "send");
  await until(async () => (await count(".opt.pending.text-answer")) === 1, "pending answer");
  ok(await count(".opt.pending.text-answer .ans-edit") === 0, "no Edit on a pending answer");
  patch({ agent: { status: "waiting", handled: 1 }, questions: [{ id: "q1", status: "answered", answer: { kind: "text", text: md } }] });
  await until(async () => (await count(".opt.pending")) === 0 && (await count(".item .mark.pending")) === 0, "recorded");
  await open("q1");
  await page.locator("#free").fill(md);
  await page.locator("#expand").click();
  const pv = await page.locator("#ed-prev .ans").innerHTML(), cv = await page.locator(".opt.chosen.text-answer .ans").innerHTML();
  ok(pv === cv, "the preview is exactly the card's render of the answer:\n" + pv + "\n" + cv);
  await page.keyboard.press("Escape");
  await page.locator("#free").fill("");

  // A recorded long answer: clamped with Show all; Edit loads it; staging sends a changed answer.
  await open("q2");
  ok(await page.locator(".text-answer .ans-box").evaluate((b) => b.classList.contains("clamp")) && await page.locator(".text-answer .ans-more").isVisible() && (await text(".text-answer .ans-more")) === "Show all", "long recorded answer: clamped, Show all");
  const clampH = await height(".text-answer .ans");
  ok(clampH < 260, "clamped height: " + clampH);
  await page.locator(".text-answer .ans-more").click();
  ok(!(await page.locator(".text-answer .ans-box").evaluate((b) => b.classList.contains("clamp"))) && (await height(".text-answer .ans")) > clampH * 2 && (await text(".text-answer .ans-more")) === "Show less", "Show all shows the whole answer");
  await page.reload(); await page.locator(".card h2").waitFor(); await open("q2");
  ok(!(await page.locator(".text-answer .ans-box").evaluate((b) => b.classList.contains("clamp"))), "Show all persists");
  await page.locator(".text-answer .ans-more").click();
  ok(await page.locator(".text-answer .ans-box").evaluate((b) => b.classList.contains("clamp")), "Show less clamps it again");
  await page.locator("#edit-answer").click();
  ok((await page.locator("#free").inputValue()) === longAnswer && (await caret("#free"))[0], "Edit on the recorded answer loads it into the box, focused");
  ok(await count(".staged-line") === 0 && await count(".opt.chosen.text-answer") === 1, "nothing staged yet; the recorded answer stays");
  await page.locator("#free").press("End");
  await page.keyboard.type("\n- Point 31: added later.");
  await page.locator("#stage-text").click();
  ok((await text(".staged-line")).startsWith("Staged text") && (await text("#staged-list")).includes("Q2"), "the edited answer is staged as a new text answer");
  ok((await text(".staged-line .st-q")).startsWith("“Why neither option · Point 1: the queue must survive"), "the clipped staged text drops heading, list and bold marks: " + await text(".staged-line .st-q"));
  await page.setViewportSize({ width: 1440, height: 1600 });
  await page.locator(".card").screenshot({ path: join(shots, "card-long-answer.png") });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator("#send").click();
  await until(() => events().length === 2, "send 2");
  ok(events()[1].actions.some((a) => a.q === "q2" && a.type === "answer" && a.kind === "text" && a.text === longAnswer + "\n- Point 31: added later."), "the agent gets the changed answer");
  await until(async () => (await count(".opt.pending.text-answer")) === 1, "pending q2");
  ok(await page.locator("#edit-answer").isDisabled(), "while the new answer is on its way, Edit on the recorded one is disabled");
  patch({ agent: { status: "waiting", handled: 2 }, questions: [{ id: "q2", answer: { kind: "text", text: longAnswer + "\n- Point 31: added later." } }] });
  await until(async () => (await count(".opt.pending")) === 0, "q2 recorded");
  ok(await page.locator("#edit-answer").isEnabled(), "Edit is back once it is recorded");

  // A short recorded answer: no Show all.
  await open("q3");
  ok(!(await page.locator(".text-answer .ans-more").isVisible()) && await count("#edit-answer") === 1, "a short answer has no Show all, and has Edit");

  // The discussion box grows too.
  const tr = await height("#thread-in");
  await page.locator("#thread-in").fill(Array.from({ length: 10 }, (_, i) => `q ${i}`).join("\n"));
  ok((await height("#thread-in")) > tr + 60, "the discussion box grows with its text");
  await page.locator("#thread-in").fill("");

  // Finished: no Edit, no Expand.
  patch({ finished: { doc: "docs/x.md" } });
  await until(async () => (await count("#free")) === 0, "locked");
  ok(await count("#edit-answer") === 0 && await count("#expand") === 0 && await count(".text-answer .ans") === 1, "a finished grill shows the answer without Edit or Expand");

  ok(errors.length === 0, "no page errors: " + errors.join("; "));
  const violations = await csp();
  ok(violations.length === 0, "no CSP violations: " + violations.join("; "));
  console.log(`answer e2e: ${passed} checks passed; screenshots in ${shots}`);
} finally {
  await browser.close();
  child.kill();
}
