// The aside's Path to decision tab (docs/one-fact-one-place.md: built by the page from the
// question's data, nothing the card or the Discussion tab shows: how the recommendation changed,
// rejected early, leads to, sources), openPath from the card's path summary (normal and focus mode),
// and the Check action on the card's unknowns (immediate send with an optional direction hint,
// pending until handled, one POST at a time).
// Real serve, state written through the patch CLI. Writes screenshots in both themes.
// PLAYWRIGHT_PKG=/path/to/@playwright/test/index.mjs node test/path.e2e.mjs [outdir]
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { watchCsp } from "./csp-watch.mjs";

const { chromium } = await import(process.env.PLAYWRIGHT_PKG || "@playwright/test");
const server = join(dirname(fileURLToPath(import.meta.url)), "..", "server.mjs");
const shots = process.argv[2] || "/tmp/grill-path";
mkdirSync(shots, { recursive: true });
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "grill-path-")));
mkdirSync(join(scratch, "src"));
for (const f of ["gate.ts", "route.ts", "queue.ts", "tenant.ts"]) writeFileSync(join(scratch, "src", f), Array.from({ length: 80 }, (_, i) => `// ${f} line ${i + 1}`).join("\n") + "\n");
const env = { ...process.env, GRILL_HOME: join(scratch, ".home") };
const cli = (args, input) => execFileSync(process.execPath, [server, ...args], { env, cwd: scratch, encoding: "utf8", input });
const { session } = JSON.parse(cli(["new", "--topic", "Path to decision"]));
const patch = (value) => cli(["patch", "--session", session], JSON.stringify(value));
const events = () => (existsSync(join(session, "events.jsonl")) ? readFileSync(join(session, "events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

const q2 = {
  id: "q2", round: 2, deps: ["q1"], title: "What does the bot do when the knowledge base has no good answer?",
  tldr: "Gate every answer on retrieval evidence and hand off below the threshold.",
  impact: "blocker", breaks: "The bot invents a refund rule and the tenant is held to it.", level: "careful", levelReason: "high stakes, close call",
  context: { now: "The bot always answers; unsure only after sending [[src/route.ts:42-60]].", limits: "No second model call per answer.", affects: "Every visitor and the tenant.",
    decided: "One shared index, so scores are comparable across tenants." },
  options: [
    { k: "A", text: "Answer anyway with a disclaimer", ratings: { ux: "mixed", correct: "poor", risk: "poor", cost: "good" },
      pros: ["No change to the answer path."], cons: ["The first unsure answer still reaches the visitor [[src/route.ts:42-60]].", "A disclaimer does not make an invented rule non-binding."], price: "The company stays liable." },
    { k: "B", text: "Gate before generating, hand off on weak evidence", ratings: { ux: "good", correct: "good", risk: "good", cost: "mixed" },
      pros: ["An uncovered question never produces generated text [[src/gate.ts:10-30]].", "The model may say *I don't know*."],
      cons: ["A threshold too high floods the inbox [[src/queue.ts:12]].", "Needs tuning against real logs."], price: "One tuning loop before launch." },
    { k: "C", text: "Quote the closest passages only", ratings: { ux: "mixed", correct: "good", risk: "mixed", cost: "good" },
      pros: ["Never invents anything."], cons: ["Visitors leave without a handoff."], price: "A visitor is stranded." },
  ],
  rejected: [{ text: "Let the tenant pick per bot", why: "Defers the liability to every tenant [[src/tenant.ts:5]]." }, { text: "A second model as a judge", why: "Doubles the cost of every answer." }],
  rec: { option: "A", why: "Cheapest." },
  unknowns: [{ text: "How often a top chunk falls below the threshold.", how: "Measure the share from the answer logs." },
    { text: "Can a tenant absorb the extra handoffs?", how: "Ask a pilot tenant.", userOnly: true },
    { text: "Does the gate add latency?", how: "Time it on staging [[src/gate.ts:10-30]]." }],
  refs: [{ kind: "code", path: "src/gate.ts", line: 10, end: 30, note: "the gate" }, { kind: "web", href: "https://example.com/moffatt", title: "Moffatt v Air Canada" }],
  explore: { against: "The **threshold** is a guess until tuned.", scenario: "Launch week: half the questions hand off.", holds: true },
  thread: [{ who: "user", text: "Why not C?" }, { who: "agent", text: "C strands the visitor." }],
};
patch({ agent: { status: "waiting", handled: 0 }, context: { product: "A support bot for tenants.", stack: "Node, one shared vector index." },
  questions: [
    { id: "q1", round: 1, title: "One index or one per tenant?", options: [{ k: "A", text: "One shared index" }, { k: "B", text: "Per tenant" }], rec: { option: "A", why: "w" }, status: "answered", answer: { kind: "accept" } },
    q2,
    { id: "q3", round: 2, title: "Old card without card fields", body: "Plain.", options: [{ k: "A", text: "x" }, { k: "B", text: "y" }], rec: { option: "A", why: "Simple." } },
    { id: "q4", round: 2, title: "Old card with refs", body: "Plain, but researched.", options: [{ k: "A", text: "x" }, { k: "B", text: "y" }], rec: { option: "A", why: "Simple." },
      refs: [{ kind: "code", path: "src/queue.ts", line: 3 }, { kind: "web", href: "https://example.com/old", title: "Old source" }] },
    // Later questions that build on q2: decided, deferred, open.
    { id: "q5", round: 3, deps: ["q2"], title: "Who gets the handoff?", options: [{ k: "A", text: "The tenant's inbox" }, { k: "B", text: "A shared support queue" }], rec: { option: "A", why: "w" },
      status: "answered", answer: { kind: "option", option: "B" } },
    { id: "q6", round: 3, deps: ["q2", "q1"], title: "Handoff SLA", options: [{ k: "A", text: "x" }], rec: { option: "A", why: "w" }, status: "deferred" },
    { id: "q7", round: 3, deps: ["q2"], title: "Threshold per tenant?", options: [{ k: "A", text: "x" }], rec: { option: "A", why: "w" } },
  ] });
// The rec moves from A to B: recHistory gets the replaced A and "What changed".
patch({ questions: [{ id: "q2", rec: { option: "B", why: "B is the only option where an uncovered question **never** produces generated text.", changed: "Measured: disclaimers do not limit liability." } }] });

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
const tabOn = async () => (await text("aside .tab.on")).replace(/\d+$/, "");
const theme = (t) => page.evaluate((x) => { document.documentElement.dataset.theme = x; }, t);
const settle = () => page.waitForTimeout(260);
const isSlide = () => page.evaluate(() => document.body.classList.contains("slide"));
const open = async (id) => { await page.locator(`.item[data-q="${id}"]`).click(); await until(async () => (await text(".crumb")).startsWith(id.toUpperCase()), "card " + id); };
const handled = (n) => patch({ agent: { status: "waiting", handled: n } });

try {
  await page.goto(ready.url);
  await page.locator(".card h2").waitFor();
  await open("q2");

  // Tabs: Discussion by default; Path to decision next to it.
  ok((await page.locator("aside .tab").allTextContents()).map((s) => s.replace(/\d+$/, "")).join("|") === "Discussion|Path to decision", "aside tabs: Discussion | Path to decision");
  ok((await tabOn()) === "Discussion" && (await text("aside .tab.on .n")) === "2" && await count("#thread-in") === 1, "Discussion is the default tab, with its count");
  ok(await count(".card .srcfold") === 0 && await count(".card .sources") === 0, "no sources on the card: they live in the Path tab");

  // The path summary counts only what the Path tab adds.
  ok((await text(".pathsum")) === "5 sources · 2 rejected early · 1 recommendation change · 3 questions build on this · open path →", "path summary: " + await text(".pathsum"));
  ok((await text(".card .rec-changed")).replace(/^What changed\s*/, "").startsWith("Was A → now B · because Measured") && await count(".card .rec-hist") === 0, "the card keeps the latest What changed, no History fold");
  ok(await count("aside .devil") === 1 && (await text("aside .devil .verdict")) === "Recommendation holds", "the devil's advocate result stays on the Discussion tab");

  await page.locator('aside .tab[data-tab="path"]').click();
  ok((await tabOn()) === "Path to decision" && (await page.locator('aside .tab[data-tab="path"]').getAttribute("aria-selected")) === "true" && await count("#thread-in") === 0, "Path tab shows; no compose box");
  // Order and completeness: four sections, nothing the card or the Discussion tab shows.
  const heads = (await page.locator("aside .path .ph").allTextContents()).map((s) => s.replace(/·.*$/, "").trim());
  ok(heads.join("|") === "How the recommendation changed|Rejected early|Leads to|Sources", "sections top-down: " + heads.join("|"));
  ok(await count("aside .path :is(.ps-ctx, .ps-opts, .ps-won, .ps-devil, .ps-unk, .po, .devil, .unk, .gctx, .why-b)") === 0, "no context, options, why, devil's advocate, unknowns or grill context in the Path tab");
  ok(!(await text("aside .path")).includes("No second model call") && !(await text("aside .path")).includes("One tuning loop"), "no card text repeated");
  const steps = await page.locator(".ps-hist li").allTextContents();
  ok(steps.length === 1 && /^Was A → now B · because Measured: disclaimers do not limit liability\. · \d{1,2}:\d\d/.test(steps[0].replace(/\s+/g, " ").trim()), "how the recommendation changed: from → to · because · time: " + steps[0]);
  ok((await page.locator(".ps-rej li").allTextContents()).length === 2 && (await text(".ps-rej li .rej-why")).startsWith("Defers the liability") && await count(".ps-rej .ref-chip") === 1, "rejected early, with why and its chip");
  const leads = (await page.locator(".ps-leads li").allTextContents()).map((t) => t.replace(/\s+/g, " ").trim());
  ok(JSON.stringify(leads) === JSON.stringify(["Q5 Who gets the handoff? → B: A shared support queue", "Q6 Handoff SLA deferred", "Q7 Threshold per tenant? not decided yet"]), "leads to: each later question with its status: " + JSON.stringify(leads));
  const srcLabels = await page.locator(".ps-src .src-chip").evaluateAll((els) => els.map((e) => e.classList.contains("web") ? "web" : e.textContent));
  ok(JSON.stringify(srcLabels) === JSON.stringify(["src/gate.ts:10-30", "web", "src/route.ts:42-60", "src/queue.ts:12", "src/tenant.ts:5"]), "sources: refs, then each distinct inline chip once: " + JSON.stringify(srcLabels));
  await page.locator('.ps-src .src-chip[data-path="src/queue.ts"]').click();
  await until(() => page.evaluate(() => !!document.querySelector("#ref-pop tr.hl")), "snippet");
  ok((await text("#ref-pop .rp-path")) === "src/queue.ts:12", "a source chip opens the snippet popover");
  await page.keyboard.press("Escape");
  await page.mouse.move(0, 0); await page.locator(".card h2").click();
  await page.locator("aside .msgs").evaluate((e) => { e.scrollTop = 0; });
  for (const t of ["light", "dark"]) { await theme(t); await page.screenshot({ path: join(shots, `path-${t}.png`) }); }
  await page.locator("aside .msgs").evaluate((e) => { e.scrollTop = e.scrollHeight; });
  for (const t of ["light", "dark"]) { await theme(t); await page.screenshot({ path: join(shots, `path-end-${t}.png`) }); }
  await theme("light");

  // Persistence: the tab survives a reload and follows across questions.
  await page.reload(); await page.locator(".card h2").waitFor();
  ok((await tabOn()) === "Path to decision", "the tab persists after a reload");
  await open("q3");
  ok((await tabOn()) === "Path to decision" && await count("aside .path .ps") === 0 && (await text("aside .path .p-empty")).startsWith("The card holds everything for this question"), "nothing to add: one line saying the card holds everything");
  ok(await count(".card .pathsum") === 0, "and no path summary on the card");
  // An old card with refs: its sources stay discoverable through the path summary.
  await page.locator('aside .tab[data-tab="talk"]').click();
  await open("q4");
  ok((await text(".card .pathsum")) === "2 sources · open path →", "old card with refs: a path summary: " + await text(".card .pathsum"));
  await page.locator(".card .pathsum a").click();
  ok((await tabOn()) === "Path to decision" && (await page.locator(".ps-src .src-chip").evaluateAll((els) => els.map((e) => e.classList.contains("web") ? "web" : e.textContent))).join("|") === "src/queue.ts:3|web", "and open path shows its sources");
  await page.locator('.ps-src .src-chip[data-path="src/queue.ts"]').click();
  await until(() => page.evaluate(() => !!document.querySelector("#ref-pop tr.hl")), "old card snippet");
  await page.keyboard.press("Escape");
  await open("q3");
  await page.locator('aside .tab[data-tab="talk"]').click();
  ok((await tabOn()) === "Discussion" && await count("#thread-in") === 1, "back to Discussion");
  await page.reload(); await page.locator(".card h2").waitFor();
  ok((await tabOn()) === "Discussion", "Discussion persists too");

  // openPath from the summary line, normal mode.
  await open("q2");
  await page.locator(".pathsum a").click();
  ok((await tabOn()) === "Path to decision" && (await text("aside .head .sub")).startsWith("Q2"), "open path → switches the aside to the Path tab");
  await page.locator('.ps-leads a[data-go="q5"]').click();
  await until(async () => (await text(".crumb")).startsWith("Q5"), "lead link");
  ok((await tabOn()) === "Path to decision" && (await text("aside .head .sub")).startsWith("Q5"), "a Leads to link opens that question");
  ok(await count(".card .pathsum") === 0 && (await text("aside .path .p-empty")).startsWith("The card holds everything"), "Q5 adds nothing beyond its card: no summary, the one-line Path tab");
  await open("q2");

  // Focus mode: open path opens the slide-over on the Path tab.
  await page.locator('aside .tab[data-tab="talk"]').click();
  await page.keyboard.press("f");
  ok(await page.evaluate(() => document.body.classList.contains("focus")) && !(await isSlide()), "focus on, no slide-over");
  ok((await page.locator("#qstrip .qs-right button").allTextContents()).join("|") === "Discussion · 2|Path to decision", "the strip offers both tabs");
  await page.locator(".pathsum a").click(); await settle();
  ok(await isSlide() && (await tabOn()) === "Path to decision" && (await page.locator("#slide-path").getAttribute("class")).includes("on"), "focus: open path → slide-over on the Path tab");
  for (const t of ["light", "dark"]) { await theme(t); await page.screenshot({ path: join(shots, `focus-path-${t}.png`) }); }
  await theme("light");
  await page.locator('aside .tab[data-tab="talk"]').click(); await settle();
  ok(await isSlide() && (await tabOn()) === "Discussion" && await count("#thread-in") === 1, "the tabs work inside the slide-over: Discussion");
  await page.locator('aside .tab[data-tab="path"]').click(); await settle();
  ok(await isSlide() && (await tabOn()) === "Path to decision", "and back to the Path tab");
  await page.keyboard.press("Escape"); await settle();
  ok(!(await isSlide()), "Esc closes it");
  await page.locator("#slide-open").click(); await settle();
  ok(await isSlide() && (await tabOn()) === "Discussion" && (await page.locator("#slide-open").getAttribute("class")).includes("on"), "the strip's Discussion opens the slide-over on the discussion");
  await page.keyboard.press("Escape"); await settle();
  await page.locator("#slide-path").click(); await settle();
  ok(await isSlide() && (await tabOn()) === "Path to decision", "the strip's Path to decision opens it on the Path tab");
  await page.locator("aside .slide-x").click(); await settle();
  ok(!(await isSlide()), "× closes it");
  // A view switch closes the slide-over: back from the Map, focus mode is there but not the slide.
  await page.locator("#slide-path").click(); await settle();
  ok(await isSlide(), "slide-over open before the view switch");
  await page.locator("#map-toggle").click(); await settle();
  ok(!(await page.evaluate(() => document.body.classList.contains("focus"))) && !(await isSlide()), "Map: no focus layout, no slide-over");
  await page.locator("#map-toggle").click(); await settle();
  ok(await page.evaluate(() => document.body.classList.contains("focus")) && !(await isSlide()), "back from the Map: focus mode, the slide-over closed");
  await page.keyboard.press("f");

  // Check without a hint, from the card.
  ok(await count('.card .unk li[data-unk="0"] .u-check') === 1 && await count('.card .unk li[data-unk="1"] .u-check') === 0 && (await text('.card .unk li[data-unk="1"] .unk-you')) === "Only you can check this", "card: Check on agent-checkable unknowns, the label on the user-only one");
  await page.locator('.card .unk li[data-unk="0"] .u-check').click();
  await until(() => events().length === 1, "check event");
  ok(JSON.stringify(events()[0].actions) === JSON.stringify([{ q: "q2", type: "check", item: 0, text: q2.unknowns[0].text }]), "Check sends at once: { q, type: check, item, text } and no hint: " + JSON.stringify(events()[0].actions));
  ok((await text('.card .unk li[data-unk="0"] .u-sent')).startsWith("Checking…"), "pending: Checking… on the card");
  ok(await page.locator('.card .unk li[data-unk="2"] .u-check').isDisabled() && await page.locator("#explore").isDisabled(), "while it waits, the other immediate actions are gated");
  ok(await count('.item[data-q="q2"] .mark.pending') === 0, "a check does not mark the question as sent in the list");

  // The agent reorders the unknowns while the check is pending: the spinner follows the text.
  const [u0, u1, u2] = q2.unknowns;
  patch({ questions: [{ id: "q2", unknowns: [u2, u1, u0] }] });
  await until(async () => (await text('.card .unk li[data-unk="0"] .unk-t')).startsWith("Does the gate"), "reordered unknowns");
  ok(await count('.card .unk li[data-unk="2"] .u-sent') === 1 && await count('.card .unk li[data-unk="0"] .u-sent') === 0 && await count('.card .unk li[data-unk="0"] .u-check') === 1, "reordered while pending: Checking… stays on the checked unknown (now item 2), item 0 has its Check");
  // Its text gone (rewritten): the pending check shows on nothing.
  patch({ questions: [{ id: "q2", unknowns: [u2, u1, { ...u0, text: "Rewritten: share of low-score chunks." }] }] });
  await until(async () => (await text('.card .unk li[data-unk="2"] .unk-t')).startsWith("Rewritten"), "rewritten unknown");
  ok(await count(".card .u-sent") === 0, "the checked unknown's text no longer exists: no Checking… anywhere");
  patch({ questions: [{ id: "q2", unknowns: q2.unknowns }] });
  await until(async () => (await count('.card .unk li[data-unk="0"] .u-sent')) === 1, "restored unknowns");

  // Handled: the controls come back.
  handled(1);
  await until(async () => (await count('.card .unk li[data-unk="0"] .u-check')) === 1, "handled clears the pending check");
  ok(await page.locator('.card .unk li[data-unk="0"] .u-check').isEnabled() && await count(".u-sent") === 0, "after handled: Check is back");

  // Check with a direction; the draft persists across a reload.
  const hintBox = '.card .unk li[data-unk="2"] details.u-hint';
  await page.locator(`${hintBox} summary`).click();
  ok((await text(`${hintBox} summary`)) === "Direction" && await page.locator(`${hintBox} textarea`).isVisible(), "the Direction toggle expands the hint box");
  await page.locator(`${hintBox} textarea`).fill("  look at the p95 in the staging traces  ");
  await page.waitForTimeout(150);
  await page.reload(); await page.locator(".card h2").waitFor(); await open("q2");
  ok((await page.locator(`${hintBox} textarea`).inputValue()) === "  look at the p95 in the staging traces  " && await page.locator(`${hintBox}`).evaluate((d) => d.open), "a hint draft persists (in local.drafts) and its box opens");
  ok(!(await page.locator("#send").isEnabled()) && (await text("#staged-list")).startsWith("Nothing staged"), "a hint is not a staged item");
  ok((await text("#unsent-hints")) === "Typed direction on Q2 is not sent; press Check.", "but the footer warns it is not sent: " + await text("#unsent-hints"));
  ok(await page.locator(`${hintBox} textarea`).getAttribute("maxlength") === "2000" && await page.locator("#free").getAttribute("maxlength") === "8000", "the hint box stops at 2000 chars, the answer box at 8000");
  await page.locator(hintBox).scrollIntoViewIfNeeded();
  for (const t of ["light", "dark"]) { await theme(t); await page.screenshot({ path: join(shots, `hint-${t}.png`) }); }
  await theme("light");
  // Double click: one POST only (the flushing guard), then pending blocks another.
  await page.locator('.card .unk li[data-unk="2"] .u-check').evaluate((b) => { b.click(); b.click(); });
  await until(() => events().length === 2, "check with hint");
  await page.waitForTimeout(600);
  ok(events().length === 2, "a double click sends one event");
  ok(JSON.stringify(events()[1].actions) === JSON.stringify([{ q: "q2", type: "check", item: 2, text: q2.unknowns[2].text, hint: "look at the p95 in the staging traces" }]), "Check with a trimmed hint: " + JSON.stringify(events()[1].actions));
  ok(await page.evaluate(() => { const v = JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith("grill:")))); return !(v.drafts.q2 && v.drafts.q2.hints && v.drafts.q2.hints[2]); }), "the sent hint draft is cleared");
  await page.mouse.move(0, 0);
  for (const t of ["light", "dark"]) { await theme(t); await page.screenshot({ path: join(shots, `checking-${t}.png`) }); }
  await theme("light");
  handled(2);
  await until(async () => (await count('.card .unk li[data-unk="2"] .u-check')) === 1, "handled 2");
  ok(!(await page.locator(hintBox).evaluate((d) => d.open)) && (await page.locator(`${hintBox} textarea`).inputValue()) === "", "after handled: an empty, closed direction box");
  ok(await count("#unsent-hints") === 0, "a sent direction leaves no footer warning");

  // ⌘/Ctrl+Enter in a hint box checks.
  await page.locator('.card .unk li[data-unk="0"] details.u-hint summary').click();
  await page.locator('.card .unk li[data-unk="0"] textarea').fill("only tenant A");
  await page.locator('.card .unk li[data-unk="0"] textarea').press("Control+Enter");
  await until(() => events().length === 3, "ctrl-enter check");
  ok(JSON.stringify(events()[2].actions) === JSON.stringify([{ q: "q2", type: "check", item: 0, text: q2.unknowns[0].text, hint: "only tenant A" }]), "Ctrl+Enter in a hint box sends that check");
  handled(3);
  await until(async () => (await count('.card .unk li[data-unk="0"] .u-check')) === 1, "handled 3");
  await page.mouse.move(0, 0);
  for (const t of ["light", "dark"]) { await theme(t); await page.locator(".card .unk").scrollIntoViewIfNeeded(); await page.screenshot({ path: join(shots, `card-unknowns-${t}.png`) }); }

  ok(errors.length === 0, "no page errors: " + errors.join("; "));
  const violations = await csp();
  ok(violations.length === 0, "no CSP violations: " + violations.join("; "));
  console.log(`path e2e: ${passed} checks passed; screenshots in ${shots}`);
} finally {
  await browser.close();
  child.kill();
}
