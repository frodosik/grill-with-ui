// The self-contained card (docs/grill-3000-design.md, implementation brief items 1–6, 8, 9, 14):
// option pros / cons / price with More arguments, the question context block (now · limits ·
// affects), the computed Already decided line with the agent's context.decided, the folded grill
// context, unknowns, the path summary and openPath, chips in the new fields, the Sources fold,
// density by level and persisted fold overrides. An old card renders as before. Screenshots in
// both themes.
// PLAYWRIGHT_PKG=/path/to/@playwright/test/index.mjs node test/card.e2e.mjs [outdir]
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { watchCsp } from "./csp-watch.mjs";

const { chromium } = await import(process.env.PLAYWRIGHT_PKG || "@playwright/test");
const server = join(dirname(fileURLToPath(import.meta.url)), "..", "server.mjs");
const shots = process.argv[2] || "/tmp/grill-card";
mkdirSync(shots, { recursive: true });
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "grill-card-")));
mkdirSync(join(scratch, "src"));
writeFileSync(join(scratch, "src", "page.ts"), Array.from({ length: 60 }, (_, i) => `// page.ts line ${i + 1}`).join("\n") + "\n");
writeFileSync(join(scratch, "src", "stack.md"), Array.from({ length: 20 }, (_, i) => `stack line ${i + 1}`).join("\n") + "\n");
const env = { ...process.env, GRILL_HOME: join(scratch, ".home") };
const cli = (args, input) => execFileSync(process.execPath, [server, ...args], { env, cwd: scratch, encoding: "utf8", input });
const { session } = JSON.parse(cli(["new", "--topic", "Self-contained card"]));
const patch = (value) => cli(["patch", "--session", session], JSON.stringify(value));

const long = "Every card row costs tokens on each question and the card column is about 560 px wide, so anything that wraps here pushes the options below the fold on a laptop screen.";
const rich = {
  id: "q3", round: 2, deps: ["q1", "q2", "q4"], title: "What must every card carry to be self-contained?",
  tldr: "Four parts: **context**, for and against per option, what is already decided, what is unknown, under a first-screen budget.",
  breaks: "You decide from memory and miss a limit the agent knew but did not show.",
  impact: "high", level: "check", levelReason: "real stakes, clear answer",
  body: "The body sits in Details.",
  context: { now: "Pros and cons appear only after Explore deeper, in the side panel [[src/page.ts:12-14]].", limits: long, affects: "You on every future grill, and the agent that writes the cards.",
    decided: "Three columns keep the card at its current width, so the budget matters." },
  options: [
    { k: "A", text: "**Context block** at the top of the card", ratings: { ux: "good", correct: "good", risk: "good", cost: "mixed" },
      pros: ["You see why a generally good option does not fit here.", "One place for limits [[src/page.ts:30]]."], cons: ["The card grows by three lines before the options."], price: "+3 lines and ~100 tokens per card.",
      fit: "You grill **alone** and come back to a card days later.", undo: "Drop the block from the template; old cards keep rendering.",
      breaks: "A long limits row pushes the options below the fold.", detail: "A longer note on the context block." },
    { k: "B", text: "**For and against** under each option", ratings: { ux: "good", correct: "good", risk: "good", cost: "mixed" },
      pros: ["The recommendation stops looking like the only sane pick."], cons: ["Five options × three lines is half a screen.", "The strongest con may hide."], price: "+3 lines per option." },
    { k: "C", text: "Leave it to the prose", ratings: { ux: "poor", correct: "mixed", risk: "poor", cost: "good" }, breaks: "The limit hides in paragraph three." },
  ],
  rec: { option: "A", why: "A closes the gap the user hit first: limits the agent knew but did not show." },
  unknowns: [{ text: "Does the first screen fit 1280 × 800?", how: "Open this card in normal and focus mode and screenshot it [[src/page.ts:40]]." },
    { text: "Is three lines of context enough to decide without memory?", how: "After two grills, say where it fell short.", userOnly: true }],
  refs: [{ kind: "code", path: "src/page.ts", line: 12 }, { kind: "web", href: "https://adr.github.io/", title: "ADRs" }],
};
patch({ agent: { status: "waiting", handled: 0 },
  // The grill glossary: a card's Terms fold shows the entries its own text uses.
  terms: [{ term: "Explore deeper", def: "The old action that put **pros and cons** in the side panel." }, { term: "ADR", def: "Architecture decision record." },
    { term: "first screen", def: "What the card shows before you scroll or open a fold." }, { term: "Details", def: "The card's fold for the body." },
    { term: "токен", def: "Единица текста для модели." }, { term: "карт", def: "Не слово, а начало слова." }, { term: "pack file", def: "One file holding many objects." }],
  context: { product: "grill-with-ui: a local page for grilling a design with an agent.", stack: "Zero-dependency Node; static `page.html` [[src/stack.md:3]].", limits: "No build step; the agent writes JSON only." },
  questions: [
    { id: "q1", round: 1, title: "Page shape", body: "b", status: "answered", answer: { kind: "accept" }, options: [{ k: "A", text: "Three columns + **focus mode** for wide figures and tables everywhere on the page" }, { k: "B", text: "Brief" }], rec: { option: "A", why: "w" } },
    { id: "q2", round: 1, title: "Research", body: "b", status: "answered", answer: { kind: "text", text: "Hybrid: one summary line in the card and a Path tab in the side panel, never a wall of text" }, options: [{ k: "A", text: "x" }], rec: { option: "A", why: "w" } },
    { id: "q4", round: 1, title: "Not yet", body: "b", options: [{ k: "A", text: "x" }], rec: { option: "A", why: "w" } },
    rich,
    { ...rich, id: "q5", level: "careful", levelReason: "high stakes, close call", impact: "high", title: "Careful copy" },
    { ...rich, id: "q6", level: "skim", levelReason: "low stakes", impact: "low", title: "Skim copy" },
    { ...rich, id: "q7", level: undefined, levelReason: undefined, impact: "blocker", title: "Blocker copy" },
    { id: "q9", round: 2, title: "Один токен на карточку?", body: "b", options: [{ k: "A", text: "Да" }, { k: "B", text: "Нет: two pack files" }], rec: { option: "A", why: "w" } },
    { id: "q8", round: 2, deps: ["q1"], title: "Old card", body: "Plain body with [[src/page.ts:5]].", options: [{ k: "A", text: "Alpha", detail: "Old detail." }, { k: "B", text: "Beta" }],
      rec: { option: "A", why: "Simple." }, refs: [{ kind: "code", path: "src/page.ts", line: 5 }] },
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
const isOpen = (sel) => page.locator(sel).first().evaluate((d) => d.open);
const open = async (id) => { await page.locator(`.item[data-q="${id}"]`).click(); await page.locator(`.card h2`).waitFor(); await until(async () => (await text(".crumb")).startsWith(id.toUpperCase()), "card " + id); };
// A fold's toggle event is queued after the click: wait for it before a reload.
const settle = () => page.evaluate(() => new Promise((r) => setTimeout(r, 50)));
const theme = (t) => page.evaluate((x) => { document.documentElement.dataset.theme = x; }, t);
const pop = page.locator("#ref-pop");

try {
  await page.goto(ready.url);
  await open("q3");

  // 2. Context block right under the breaks line, before the title: now · limits · affects.
  const order = await page.evaluate(() => { const c = document.querySelector(".card"); const i = (s) => [...c.querySelectorAll("*")].indexOf(c.querySelector(s)); return [i(".breaks"), i(".ctx"), i("h2"), i(".tldr"), i(".terms"), i(".opts"), i(".why"), i(".pathsum"), i(".unk"), i(".details")]; });
  ok(order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1])), "order: breaks, context, title, tldr, terms, options, why, path, unknowns, Details " + order);

  // Terms: the glossary entries this card's own text uses (not the body, not a ref title), folded under the tldr.
  ok((await text(".card .terms summary")) === "Terms · Explore deeper, first screen" && !(await isOpen(".card .terms")), "terms fold: computed entries, folded: " + await text(".card .terms summary"));
  await page.locator(".card .terms summary").click(); await settle();
  ok(JSON.stringify(await page.locator(".card .terms dt").allTextContents()) === '["Explore deeper","first screen"]' && (await page.locator(".card .terms dd strong").first().textContent()) === "pros and cons", "a definition list, the def as inline markdown");
  await page.reload(); await open("q3");
  ok(await isOpen(".card .terms"), "an opened Terms fold survives a reload");
  await page.locator(".card .terms summary").click(); await settle();
  ok(await count(".card .srcfold") === 0 && await count(".card .sources") === 0, "no Sources on the card: they moved to the Path tab");
  ok(JSON.stringify(await page.locator(".ctx .ctx-l").allTextContents()) === JSON.stringify(["Now", "Limits", "Affects", "Already decided", "Product", "Stack", "Limits"]), "context rows, then decided, then the grill context rows");
  ok((await text(".ctx-now .ctx-v")).startsWith("Pros and cons appear only after Explore deeper"), "now row");
  // 6. First-screen budget: a check card clamps each row to one line; Show all expands, and it persists.
  ok(await page.locator(".ctx").evaluate((c) => c.classList.contains("clamp")), "check card: context clamped");
  const lineH = await page.locator(".ctx-limits .ctx-v").evaluate((v) => [v.clientHeight, parseFloat(getComputedStyle(v).lineHeight)]);
  ok(lineH[0] <= lineH[1] * 1.2, "a clamped row is one line: " + lineH);
  ok(await page.locator(".ctx-more").isVisible() && (await text(".ctx-more")) === "Show all", "the long limits row offers Show all");
  await page.locator(".ctx-more").click();
  ok(!(await page.locator(".ctx").evaluate((c) => c.classList.contains("clamp"))) && (await text(".ctx-more")) === "Show less", "Show all expands the rows");
  await page.reload(); await open("q3");
  ok(!(await page.locator(".ctx").evaluate((c) => c.classList.contains("clamp"))), "the expanded context survives a reload");
  await page.locator(".ctx-more").click();
  ok(await page.locator(".ctx").evaluate((c) => c.classList.contains("clamp")), "Show less clamps it again");

  // 4. Already decided: computed from deps and their answers, ids link to the question; the agent's line follows.
  const dec = await text(".ctx-decided .ctx-v");
  ok(/^Q1 → A: Three columns \+ focus mode for wide figures and tables ever… · /.test(dec), "accept → the rec option and its short text, markdown dropped: " + dec);
  ok(dec.includes("Q2 → “Hybrid: one summary line in the card and a Path tab in the …”"), "a text answer, truncated: " + dec);
  ok(dec.includes("Q4 not decided yet") && dec.endsWith("— Three columns keep the card at its current width, so the budget matters."), "an open dep says so; context.decided follows: " + dec);
  ok(await count(".ctx-decided a[data-go]") === 3, "every dep id is a link");

  // 3. Grill context: folded, the open state persists across cards and reloads.
  ok(!(await isOpen(".gctx")) && (await text(".gctx summary")) === "Grill context · product, stack, limits", "grill context folded, names its parts");
  await page.locator(".gctx summary").click(); await settle();
  await open("q8");
  ok(await count(".gctx") === 1 && await isOpen(".gctx"), "every card carries it, open state shared");
  await page.reload(); await page.locator(".card h2").waitFor();
  ok(await isOpen(".gctx"), "open state survives a reload (local storage)");
  ok((await page.locator(".gctx .ctx-v code").first().textContent()) === "page.html", "grill context renders markdown");
  await page.locator(".gctx summary").click();
  ok(!(await isOpen(".gctx")), "closed again");

  // Old card: no computed lines, no args, its detail keeps the More fold; its refs show through the path summary.
  await open("q8");
  ok(await count(".ctx .ctx-rows") === 0 && await count(".ctx-decided") === 0 && await count(".oargs") === 0 && await count(".unk") === 0, "an old card has no context rows, decided line, args or unknowns");
  ok((await text(".pathsum")) === "1 source · open path →", "an old card with refs keeps its sources discoverable: a path summary: " + await text(".pathsum"));
  ok(await count(".card .terms") === 0, "no glossary term in its text: no Terms fold");
  ok(await count(".card > p.body") === 1 && await count("details.details") === 0 && (await text(".odetail summary")) === "More", "old card: body in place, no Details, the option keeps More");
  ok(await count(".card .sources") === 0 && await count(".card .srcfold") === 0, "old card: no Sources on the card either");

  // 1. pros / cons / price: first screen shows the first of each; the rest and detail under More arguments.
  await open("q3");
  const a = page.locator('.opt[data-opt="A"]');
  ok(JSON.stringify(await a.locator(".oargs:not(.more) .oa-l").allTextContents()) === '["For","Against","Price","Best if","Change later"]', "option A: For, Against, Price, Best if, Change later");
  ok((await a.locator(".oa-fit .oa-v").innerHTML()).includes("<strong>alone</strong>") && (await a.locator(".oa-undo .oa-v").textContent()).startsWith("Drop the block"), "Best if (fit, markdown) and Change later (undo)");
  const labelX = await page.locator(".card .oargs:not(.more) .oa-v").evaluateAll((vs) => vs.map((v) => Math.round(v.getBoundingClientRect().left)));
  ok(new Set(labelX).size === 1, "every option's values line up in one column: " + labelX);
  ok(await page.locator('.opt[data-opt="A"] .oa-undo .oa-l').evaluate((l) => l.getBoundingClientRect().right <= l.nextElementSibling.getBoundingClientRect().left), "Change later fits its label column");
  ok(await a.locator(".obreaks").count() === 0 && await count('.opt[data-opt="C"] .obreaks') === 1, "an option's breaks shows only without cons (A has cons, C has none)");
  ok((await a.locator(".oa-pro .oa-v").first().textContent()) === "You see why a generally good option does not fit here." && (await a.locator(".oa-price .oa-v").first().textContent()) === "+3 lines and ~100 tokens per card.", "the first pro and the price");
  ok(!(await isOpen('.opt[data-opt="A"] .omore')) && (await a.locator(".omore summary").textContent()) === "More arguments", "check: More arguments folded");
  ok(await a.locator(".omore .oa-pro li").count() === 1 && (await a.locator(".omore .odetail-b").textContent()).includes("A longer note"), "More arguments: the remaining pros and the detail");
  ok(await count('.opt[data-opt="C"] .oargs') === 0 && await count('.opt[data-opt="C"] .omore') === 0, "an option without the fields shows neither");
  await a.locator(".omore summary").click(); await settle();
  ok(await count('.card .opt.staged') === 0, "opening More arguments never stages the option");
  // 9. Chips in pros (inside More arguments), context, unknowns open the snippet popover.
  for (const [sel, label] of [['.opt[data-opt="A"] .omore .ref-chip', "src/page.ts:30"], [".ctx-now .ref-chip", "src/page.ts:12-14"], [".unk .ref-chip", "src/page.ts:40"]]) {
    await page.locator(sel).first().click(); await pop.locator("table").waitFor();
    ok((await pop.locator(".rp-path").textContent()) === label && await pop.locator("tr.hl").count() >= 1, `chip in ${sel} opens ${label}`);
    await page.keyboard.press("Escape");
  }
  ok(await count('.card .opt.staged') === 0, "a chip click inside an option does not stage it");
  await page.reload(); await open("q3");
  ok(await isOpen('.opt[data-opt="A"] .omore'), "an opened More arguments survives a reload");
  await page.locator('.opt[data-opt="A"] .omore summary').click();

  // 5. Unknowns: text, how, the user-only mark instead of Check (Check itself: path.e2e.mjs).
  ok(await count(".unk li") === 2 && (await text(".unk-h")) === "Unknowns and how to find out", "unknowns block");
  ok((await text('.unk li[data-unk="0"] .unk-how')).startsWith("How to find out: Open this card") && await count('.unk li[data-unk="0"] .unk-you') === 0, "item 0: how, no user-only mark");
  ok((await text('.unk li[data-unk="1"] .unk-you')) === "Only you can check this" && await count('.unk li[data-unk="1"] .u-check') === 0 && await count('.unk li[data-unk="0"] .u-check') === 1, "item 1: only you can check, no Check button; item 0 has one");

  // 8. Path summary: sources (refs + chips, one per file/URL), options, unknowns; open path → the Path tab.
  ok((await text(".pathsum")) === "2 sources · open path →", "path summary counts only what the Path tab adds: " + await text(".pathsum"));
  await page.locator("#map-toggle").click(); await page.locator("#map svg").waitFor();
  await page.evaluate(() => openPath("q3"));
  await until(async () => (await text("aside .tab.on")) === "Path to decision", "openPath shows the Path tab");
  ok((await text("aside .head .sub")).startsWith("Q3"), "openPath switches the aside to the question's Path tab");
  await page.locator('aside .tab[data-tab="talk"]').click();
  await page.locator('.item[data-q="q4"]').click();
  await open("q3");
  await page.locator(".pathsum a").click();
  ok((await text("aside .tab.on")) === "Path to decision", "the open path link works");
  await page.locator('aside .tab[data-tab="talk"]').click();

  // Matrix carries a Price column; Breaks first falls back to the first con.
  await page.locator('[data-ov="matrix"]').click();
  ok((await page.locator("table.matrix th").allTextContents()).slice(-2).join("|") === "Breaks first|Price", "matrix: Breaks first and Price columns");
  const brk = (k) => page.locator(`table.matrix tr[data-opt="${k}"] td.br`).first().textContent();
  ok((await brk("A")) === "A long limits row pushes the options below the fold." && (await brk("B")) === "Five options × three lines is half a screen." && (await brk("C")) === "The limit hides in paragraph three.", "matrix Breaks first: breaks, else the first con");
  await page.locator('[data-ov="list"]').click();

  // 14. Density by level.
  ok(!(await isOpen("details.details")), "check: Details folded");
  for (const id of ["q5", "q7"]) {
    await open(id);
    ok(await isOpen("details.details") && await isOpen('.opt[data-opt="A"] .omore') && !(await page.locator(".ctx").evaluate((c) => c.classList.contains("clamp"))), `${id} (careful / blocker): Details, More arguments and context open`);
  }
  // An explicit close on a default-open fold persists.
  await page.locator("details.details > summary").click();
  await until(() => page.evaluate(() => local.folds.q7 === false), "close stored");
  await page.reload(); await open("q7");
  ok(!(await isOpen("details.details")) && await isOpen('.opt[data-opt="A"] .omore'), "the reader's close of a default-open Details persists over the density default");
  await page.locator("details.details > summary").click();
  await open("q6");
  ok(await page.locator(".ctx").evaluate((c) => c.classList.contains("clamp") && c.classList.contains("one")), "skim: context on one line");
  ok(await page.locator(".ctx .ctx-rows").evaluate((r) => r.getBoundingClientRect().height < 26), "skim: the context block is one line tall");
  ok(await page.locator('.opt[data-opt="A"] .oargs:not(.more) .oa-pro .oa-v').evaluate((v) => getComputedStyle(v).whiteSpace === "nowrap" && v.getBoundingClientRect().height < 24), "skim: one-line pros");
  ok(await count('.opt[data-opt="A"] .oargs:not(.more) .oa-price') === 0 && await count('.opt[data-opt="A"] .omore .oa-price') === 1, "skim: the price waits under More arguments");
  ok(JSON.stringify(await page.locator('.opt[data-opt="A"] .oargs:not(.more) .oa-l').allTextContents()) === '["For","Against","Best if"]' && await count('.opt[data-opt="A"] .omore .oa-undo') === 1, "skim: For, Against, Best if; Change later under More arguments");
  ok(await count(".card > .unk") === 0 && await count("details.details .unk") === 1 && !(await isOpen("details.details")), "skim: unknowns wait in the folded Details");

  // Terms match whole words, case-insensitive, in any script: "токен" yes, "карт" (inside "карточку") no;
  // an English plural counts ("pack files").
  await open("q9");
  ok((await text(".card .terms summary")) === "Terms · токен, pack file", "Cyrillic whole-word match, English plural: " + await text(".card .terms summary"));

  // Screenshots: a rich card, light and dark, per density; a tall viewport so the card is whole.
  await page.setViewportSize({ width: 1440, height: 2600 });
  for (const [id, name] of [["q3", "check"], ["q5", "careful"], ["q6", "skim"]]) {
    await open(id);
    for (const t of ["light", "dark"]) {
      await theme(t);
      await page.evaluate(() => { const m = document.querySelector("main"); m.scrollTop = 0; });
      await page.locator(".card").screenshot({ path: join(shots, `card-${name}-${t}.png`) });
    }
  }
  await theme("light");

  ok(errors.length === 0, "no page errors: " + errors.join("; "));
  const violations = await csp();
  ok(violations.length === 0, "no CSP violations: " + violations.join("; "));
  console.log(`card e2e: ${passed} checks passed; screenshots in ${shots}`);
} finally {
  await browser.close();
  child.kill();
}
