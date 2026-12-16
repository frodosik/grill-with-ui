// Rich grill, formatting phase (docs/rich-grill-design.md): block markdown, content blocks, figures,
// code-ref chips, option detail and blocks on agent thread messages. Loads the worked example from
// blocks-example.md plus a fixture with every block type and all three figure kinds, checks each renders,
// the fold rules, that XSS strings stay inert, and writes screenshots in both themes.
// PLAYWRIGHT_PKG=/path/to/@playwright/test/index.mjs node test/blocks.e2e.mjs [outdir]
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = await import(process.env.PLAYWRIGHT_PKG || "@playwright/test");
const here = dirname(fileURLToPath(import.meta.url));
const server = join(here, "..", "server.mjs");
const shots = process.argv[2] || "/tmp/grill-blocks";
mkdirSync(shots, { recursive: true });
const scratch = mkdtempSync(join(tmpdir(), "grill-blocks-"));
const env = { ...process.env, GRILL_HOME: join(scratch, "home") };
const cli = (args, input) => execFileSync(process.execPath, [server, ...args], { env, cwd: scratch, encoding: "utf8", input });
const { session } = JSON.parse(cli(["new", "--topic", "Blocks"]));
const patch = (value) => cli(["patch", "--session", session], JSON.stringify(value));
mkdirSync(join(session, "figures"));
writeFileSync(join(session, "figures", "q4-states.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60"><rect width="200" height="60" fill="#eee"/></svg>');

const guide = readFileSync(join(here, "..", "blocks-example.md"), "utf8");
const worked = JSON.parse(guide.match(/```json\n([\s\S]*?)```/)[1]);
const XSS = '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>';
const flow = { type: "figure", kind: "flow", caption: "Ingestion path", nodes: [{ id: "up", label: "Upload", col: 0 }, { id: "parse", label: "Parse + chunk", col: 1, tone: "accent" }, { id: "idx", label: "Tenant index", col: 2, tone: "ok", note: "tenant_id on every row" }],
  edges: [{ from: "up", to: "parse", label: "file" }, { from: "parse", to: "idx", label: "chunks" }] };
const sequence = { type: "figure", kind: "sequence", caption: "Retry on a failed parse", actors: [{ id: "w", label: "Worker" }, { id: "q", label: "Queue" }],
  steps: [{ from: "q", to: "w", label: "job" }, { from: "w", to: "q", label: "nack", style: "dashed", note: "after 3 tries: dead letter" }] };
const every = {
  id: "q4", round: 2, deps: ["q3"], title: "How is a tenant's knowledge base ingested?",
  tldr: "Ingest through one queue with a per-tenant index; it costs a worker, it keeps tenants apart.",
  impact: "high", breaks: "A 300-page PDF blocks every other tenant's upload for minutes.", level: "check", levelReason: "high stakes, clear answer",
  body: "Today uploads parse inline [[src/upload/route.ts:12-30]].\n\n### What we know\n\n- Parse time grows with pages\n  - roughly linear\n- [x] Tenant id on chunks\n- [ ] Retry policy\n\n> [!NOTE]\n> Numbers are from the staging logs.\n\n| Size | Parse |\n|---|--:|\n| 10 p | 2 s |\n| 300 p | 70 s |\n\n```ts\nawait queue.add(\"parse\", { tenantId, fileId });\n```\n\n---\n\n" + XSS + " [x](javascript:alert(1)) [[a\" onclick=\"alert(1):1]]",
  options: [
    { k: "A", text: "Parse inline in the **request**", ratings: { ux: "poor", correct: "mixed", risk: "poor", cost: "good" }, breaks: "Big files time out.", detail: "Keeps one moving part.\n\n- no queue\n- no worker" },
    { k: "B", text: "Queue + worker, index per tenant [[src/queue.ts:4]]", ratings: { ux: "good", correct: "good", risk: "good", cost: "mixed" }, detail: "A worker pulls jobs; the index is filtered by `tenant_id`." },
  ],
  rec: { option: "B", why: "B keeps uploads fast for everyone.\n\n- one worker is enough at today's volume\n- the queue gives retries for free" },
  blocks: [
    { type: "callout", tone: "warn", title: "Shared worker pool", text: "One slow tenant can starve the rest without per-tenant limits." },
    { type: "callout", tone: "insight", title: "Pinned up", text: "Shown at the top because fold is false.", fold: false },
    flow,
    { type: "callout", tone: "risk", title: "Folded on purpose", text: "fold: true folds even a risk callout.", fold: true },
    { type: "list", style: "check", items: ["Queue exists", { text: "Worker deployed", done: true }] },
    { type: "table", columns: ["Store", "Tenant filter", "Cost"], rows: [["pgvector", "SQL WHERE + RLS", "in the DB you run"], ["Hosted vector DB", "namespace per tenant", "$ per GB"]], caption: "What each store gives", highlight: 1 },
    { type: "code", lang: "sql", text: "SELECT id FROM chunks\nWHERE tenant_id = $1\nORDER BY embedding <=> $2 LIMIT 8; -- " + XSS, caption: "Filter inside the query" },
    { type: "quote", text: "Explicitly give Claude permission to admit uncertainty.", source: "Anthropic docs", href: "https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/reduce-hallucinations" },
    { type: "beforeAfter", before: { title: "Today", text: "Upload spins for 70 s, then *times out*." }, after: { text: "Upload returns at once; a badge shows **Indexing…**." } },
    { type: "metric", items: [{ label: "Parse p95", value: "70 s", hint: "300-page PDF, staging", tone: "poor" }, { label: "Worker cost", value: "≈ $15/mo", hint: "one small instance", tone: "mixed" }, { label: "Tenants affected", value: 0, tone: "good" }, { label: "Unknown", value: "?", hint: "measure queue depth" }] },
    { type: "steps", items: [{ title: "Upload", text: "store the file, enqueue" }, { title: "Parse", text: "chunk + embed" }, { title: "Index", text: "tenant-filtered rows" }] },
    { type: "patterns", items: [{ name: "Queue per tenant priority", text: "Fair scheduling so one tenant cannot starve the rest.", verdict: "use", href: "https://example.com/fair" }, { name: "Parse in the request", text: "Ties upload latency to file size.", verdict: "avoid" }] },
  ],
  thread: [
    { who: "user", text: "Show me the retry flow." },
    { who: "agent", text: "Here it is, with the state chart as a file.\n\n- retries: 3\n- then a dead letter [[src/queue.ts:40-52]]",
      blocks: [sequence, { type: "figure", file: "figures/q4-states.svg", caption: "Job states" }, { type: "scenario", title: "A corrupt PDF", text: "The parser throws on page 12.", outcome: "Three retries, then the upload shows **Failed** with the reason.", tone: "mixed" }, { type: "chart", data: [1, 2] }] },
  ],
};
const old = { id: "q5", round: 2, title: "Old-style card, no tldr", body: "Body first.", options: [{ k: "A", text: "x" }], rec: { option: "A", why: "w" },
  blocks: [{ type: "list", items: ["one", "two"] }, { type: "callout", tone: "risk", text: "Inline, in order." }] };

// The validator rejects an unknown type, so the newer-agent "chart" block is written to state.json directly.
patch({ agent: { status: "waiting", handled: 0 }, questions: [
  { id: "q1", round: 1, title: "Root", body: "r", options: [{ k: "A", text: "x" }], rec: { option: "A", why: "w" }, status: "answered", answer: { kind: "accept" } },
  { ...worked, round: 2, deps: ["q1"] }, { ...every, thread: every.thread.slice(0, 1) }, old] });
const stFile = join(session, "state.json");
const st = JSON.parse(readFileSync(stFile, "utf8"));
st.questions.find((q) => q.id === "q4").thread.push({ ...every.thread[1], at: new Date().toISOString() });
writeFileSync(stFile, JSON.stringify(st, null, 2));

const child = spawn(process.execPath, [server, "serve", "--session", session], { env, stdio: ["ignore", "pipe", "inherit"] });
const ready = await new Promise((resolve, reject) => {
  let out = ""; const t = setTimeout(() => reject(new Error("server did not become ready")), 5000);
  child.stdout.on("data", (c) => { out += c; const line = out.split("\n").find((s) => s.includes('"type":"ready"')); if (line) { clearTimeout(t); resolve(JSON.parse(line)); } });
});
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = []; page.on("pageerror", (e) => errors.push(e.message));
page.on("dialog", (d) => { errors.push("dialog: " + d.message()); d.dismiss(); });
let passed = 0; const ok = (cond, name) => { assert.ok(cond, name); passed++; };
const count = (sel) => page.locator(sel).count();
const text = (sel) => page.locator(sel).first().textContent();
const open = async (id) => { await page.locator(`.item[data-q="${id}"]`).click(); await page.locator(".card h2").waitFor(); };
const inTop = (sel) => page.evaluate((s) => [...document.querySelectorAll(".card > .blocks " + s)].length, sel);
const inFold = (sel) => page.evaluate((s) => [...document.querySelectorAll(".card details.details .blocks " + s)].length, sel);

try {
  await page.goto(ready.url);
  await page.locator(".item").first().waitFor();

  // The worked example from blocks-example.md: what matters is that it renders cleanly and its
  // folds follow the rules, not the exact blocks it happens to carry today.
  await open("q3");
  const isTop = (b) => b.fold === false || (b.fold !== true && (b.type === "figure" || (b.type === "callout" && (b.tone === "risk" || b.tone === "warn"))));
  const wantTop = worked.blocks.filter(isTop).length, wantFold = worked.blocks.length - wantTop;
  const topN = await page.evaluate(() => document.querySelector(".card > .blocks") ? document.querySelector(".card > .blocks").children.length : 0);
  const foldN = await page.evaluate(() => document.querySelector(".card details.details .blocks") ? document.querySelector(".card details.details .blocks").children.length : 0);
  ok(topN === wantTop && foldN === wantFold, `worked example: ${wantTop} top blocks (risk/warn callouts, figures, fold false) and ${wantFold} under Details (got ${topN} + ${foldN})`);
  const cmp = worked.blocks.find((b) => b.type === "figure" && b.kind === "compare");
  if (cmp) {
    ok(await inTop(".b-cmp .b-cmp-p svg") === cmp.panels.length, "compare figure: one drawn panel per option");
    ok((await page.locator(".b-cmp-p.rec .b-cmp-k").textContent()) === worked.rec.option && await count(".b-cmp-p.rec") === 1, "the recommended option's panel is marked");
  }
  ok(await count(".card .fig-ref[data-ref]") >= 1, "the example's figure node with a ref is clickable");
  const full = worked.level === "careful" || worked.impact === "blocker";
  ok((await page.locator("details.details").evaluate((d) => d.open)) === full, `Details ${full ? "starts open on a careful/blocker card" : "starts closed"}`);
  const order = await page.evaluate(() => { const c = document.querySelector(".card"); const i = (s) => [...c.querySelectorAll("*")].indexOf(c.querySelector(s)); return [i(".ctx"), i(".tldr"), i(".opts"), i(".why"), i(".card > .blocks"), i(".details")]; });
  ok(order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1])), "order: context, tldr, options, why, top blocks, Details " + order);
  ok(await count(".card .ctx .ref-chip") >= 1, "a [[path:a-b]] chip in the context renders as a chip");
  // Placement per the fold rules, by type: the risk callout and the compare figure on top; patterns,
  // scenario (and metric, should the example carry one) under Details, never on top.
  const has = (t) => worked.blocks.some((b) => b.type === t);
  ok(await inTop(".callout.c-risk") === worked.blocks.filter((b) => b.type === "callout" && b.tone === "risk" && b.fold !== true).length && await inFold(".callout.c-risk") === 0, "worked example: the risk callout is on top");
  ok(await inTop(".b-cmp") === (cmp ? 1 : 0) && await inFold(".b-fig") === 0, "worked example: the compare figure is on top, no figure under Details");
  for (const [t, sel] of [["patterns", ".b-pat"], ["scenario", ".b-scn"], ["metric", ".b-metric"]]) {
    const n = worked.blocks.filter((b) => b.type === t && b.fold !== false).length;
    ok(await inTop(sel) === worked.blocks.filter((b) => b.type === t && b.fold === false).length && await inFold(sel) === n, `worked example: ${t} ${n ? "under Details" : "absent"} (${n})`);
  }
  ok(has("patterns") && has("scenario"), "the worked example still carries patterns and scenario");
  const ctxChip = page.locator('.card .ctx .ref-chip[data-path="src/answer/route.ts"]');
  ok(await ctxChip.count() === 1 && (await ctxChip.getAttribute("data-line")) === "42" && (await ctxChip.getAttribute("data-end")) === "60", "the context's [[src/answer/route.ts:42-60]] chip carries data-line 42 and data-end 60");
  ok(await count(".b-cmp svg text") > 5 && (await page.locator(".b-cmp figcaption").first().textContent()) === cmp.caption, "compare figure drawn with its caption");
  ok(await count(".card .opt .oargs:not(.more) > .oa-pro") === worked.options.length && await count(".card .opt .oargs:not(.more) > .oa-con") === worked.options.length && await count(".card .opt .oargs:not(.more) > .oa-price") === worked.options.length, "every option shows for, against and price on the first screen");
  ok(await count(".card .unk li") === worked.unknowns.length, "the unknowns are listed");
  const withDetail = worked.options.filter((o) => o.detail).map((o) => o.k);
  ok(withDetail.length > 0 && (await page.locator('.opt .odetail-b').count()) === withDetail.length, "option detail rendered under the options that have one");
  await page.locator(`.opt[data-opt="${withDetail[0]}"] .odetail summary`).click();
  ok(await count(".opt.staged") === 0 && (await text("#send")) === "Send to Agent", "toggling More arguments does not stage the option");

  // Every block type.
  await open("q4");
  ok(await inTop(".callout.c-warn") === 1 && await inTop(".callout.c-insight") === 1 && await inTop(".b-fig svg") === 1, "top: warn callout, fold:false insight callout, flow figure");
  ok(await inTop(".callout.c-risk") === 0 && await inFold(".callout.c-risk") === 1, "fold: true folds a risk callout");
  ok(JSON.stringify(await page.locator(".card > .blocks > .block").evaluateAll((els) => els.map((e) => e.className))) === JSON.stringify(["block callout c-warn", "block callout c-insight", "block b-fig"]), "top blocks keep the given order");
  for (const [sel, what] of [[".b-list .md-task.done", "check list"], [".b-table th.hl", "table highlight"], [".b-code pre code", "code"], [".b-quote blockquote", "quote"], [".b-ba .b-ba-side.after", "before/after"], [".b-metric .b-tile.t-poor", "metric tones"], [".b-steps li", "steps"], [".b-pat .v-avoid .b-verdict", "patterns verdict"]]) ok(await inFold(sel) >= 1, `${what} renders under Details`);
  ok((await page.locator(".b-table th.hl").textContent()) === "Tenant filter" && await count(".b-table td.hl") === 2, "the highlighted column is index 1");
  ok((await page.locator(".b-code pre code").textContent()).includes("WHERE tenant_id = $1\nORDER BY") && (await text(".b-lang")) === "sql", "code keeps its lines and shows the language");
  ok((await page.locator(".b-quote a").getAttribute("href")).startsWith("https://platform.claude.com/") && (await page.locator(".b-quote a").getAttribute("rel")) === "noopener noreferrer", "quote source links out safely");
  ok((await page.locator(".b-metric .b-tile").allTextContents()).length === 4 && (await text(".b-metric .t-good .b-tile-v")) === "0", "metric tiles, a numeric value renders");
  ok((await page.locator(".b-steps .b-step-n").allTextContents()).join() === "1,2,3", "steps are numbered");
  ok((await page.locator(".b-pat .b-verdict").allTextContents()).join() === "Use,Avoid" && await count(".b-pat .b-src") === 1, "patterns: verdict badges, a source link when given");
  // Block markdown in the body (inside Details).
  const body = page.locator(".card .details .body");
  ok(await body.locator("h4.md-h").count() === 1 && await body.locator("ul li ul li").count() === 1 && await body.locator(".md-task.done").count() === 1, "body: heading, nested list, checklist");
  ok(await body.locator(".callout.c-info .callout-l").textContent() === "Note" && await body.locator(".md-table td.al-r").count() === 2 && await body.locator("pre.md-pre").count() === 1 && await body.locator("hr").count() === 1, "body: alert as callout, table, code fence, rule");
  ok((await body.textContent()).includes('<img src=x onerror="window.__xss=1">') && await body.locator("img, script").count() === 0, "body: raw HTML stays text");
  ok(await body.locator("a").count() === 0 && await body.locator(".ref-chip").count() === 1, "body: javascript: link and an injected chip stay plain text");
  ok((await page.locator(".card .why").evaluate((e) => e.tagName)) === "DIV" && await count(".card .why ul li") === 2 && (await text(".card .why p b")) === "Why B.", "rec.why: block markdown, the Why line leads the first paragraph");
  ok(await count('.opt[data-opt="B"] .ref-chip[data-path="src/queue.ts"][data-line="4"]') === 1 && await count('.opt[data-opt="A"] strong') === 1, "option text: inline markdown and chips");
  await page.locator('.opt[data-opt="B"] .ref-chip').click();
  ok(await count(".opt.staged") === 0, "clicking a chip in an option does not stage it");
  // Thread: an agent message carries blocks; the unknown type renders as nothing.
  const agentMsg = page.locator("aside .msg.agent");
  ok(await agentMsg.locator(".blocks .b-fig svg").count() === 1 && await agentMsg.locator('.b-fig img[src="/figure?f=figures%2Fq4-states.svg"]').count() === 1, "thread: sequence figure and a file figure through <img>");
  ok(await agentMsg.locator(".blocks .b-scn.t-mixed").count() === 1 && await agentMsg.locator(".blocks > .block").count() === 3, "thread: scenario; the unknown chart block renders nothing");
  ok(await agentMsg.locator(".text ul li").count() === 2 && await agentMsg.locator(".text .ref-chip").count() === 1, "thread text: block markdown and a chip");
  // Copy button.
  await page.locator("details.details summary").click();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
  await page.locator(".b-copy").click();
  ok(await page.waitForFunction(() => document.querySelector(".b-copy").textContent === "Copied", null, { timeout: 3000 }).then(() => true, () => false), "Copy confirms");
  ok(await page.evaluate(() => navigator.clipboard.readText()).then((t) => t.startsWith("SELECT id FROM chunks\nWHERE"), () => true), "the code went to the clipboard");
  const html = await page.content();
  ok(!/<img[^>]+onerror/i.test(html) && await page.evaluate(() => window.__xss) === undefined, "no XSS fired anywhere");

  // An old-style card (no tldr): body under the title, blocks after the why in order, no fold.
  await open("q5");
  ok(await count(".card > p.body") === 1 && await count("details.details") === 0, "no tldr: body in its old place, no Details fold");
  ok(JSON.stringify(await page.locator(".card > .blocks > .block").evaluateAll((els) => els.map((e) => e.className))) === JSON.stringify(["block b-list mdx", "block callout c-risk"]), "no tldr: every block inline, in the given order");

  // Screenshots: the full card (Details open) and the thread, both themes.
  await page.setViewportSize({ width: 1440, height: 3400 });
  for (const id of ["q3", "q4"]) {
    await open(id);
    if (!(await page.locator("details.details").evaluate((d) => d.open))) await page.locator("details.details summary").click();
    for (const theme of ["light", "dark"]) {
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await page.locator(".card").screenshot({ path: join(shots, `${id}-card-${theme}.png`) });
      await page.locator("aside").screenshot({ path: join(shots, `${id}-thread-${theme}.png`) });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  const cardBox = await page.locator(".card").boundingBox();
  ok(cardBox.width <= 681, "the card keeps its width with wide figures and tables: " + cardBox.width);

  // Render budget: 60 rich questions (the worked example, copied) render in under 100 ms.
  const many = Array.from({ length: 60 }, (_, i) => ({ ...worked, id: `p${i + 1}`, round: 3 + Math.floor(i / 10), deps: [] }));
  // Written directly: the state carries a hand-written "chart" block, so a patch would be refused.
  const st2 = JSON.parse(readFileSync(stFile, "utf8")); st2.questions.push(...many.map((q) => ({ status: "open", options: [], ...q }))); writeFileSync(stFile, JSON.stringify(st2));
  await page.waitForFunction(() => document.querySelectorAll(".item").length >= 64, null, { timeout: 8000 });
  await open("p30");
  const ms = await page.evaluate(() => { const runs = []; for (let i = 0; i < 5; i++) { const t = performance.now(); render(); runs.push(performance.now() - t); } return runs.sort((a, b) => a - b)[2]; });
  ok(ms < 100, `render() with 64 questions (60 rich) takes ${ms.toFixed(1)} ms (median of 5); budget 100 ms`);

  ok(errors.length === 0, "no page errors: " + errors.join("; "));
  console.log(`blocks e2e: ${passed} checks passed; screenshots in ${shots}`);
} finally {
  await browser.close();
  child.kill();
}
