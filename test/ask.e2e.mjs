// Add to discussion sends at once: a discussion message is its own event, not staged for the
// next Send, so the agent can reply in the thread without waiting for the rest of the round.
// While the agent is busy the message queues in the browser and goes out by itself when it is free.
// PLAYWRIGHT_PKG=/path/to/@playwright/test/index.mjs node test/ask.e2e.mjs
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { watchCsp } from "./csp-watch.mjs";

const { chromium } = await import(process.env.PLAYWRIGHT_PKG || "@playwright/test");
const server = join(dirname(fileURLToPath(import.meta.url)), "..", "server.mjs");
const scratch = mkdtempSync(join(tmpdir(), "grill-ask-"));
const env = { ...process.env, GRILL_HOME: join(scratch, "home") };
const cli = (args, input) => execFileSync(process.execPath, [server, ...args], { env, cwd: scratch, encoding: "utf8", input });
const { session } = JSON.parse(cli(["new", "--topic", "Ask at once"]));
const patch = (value) => cli(["patch", "--session", session], JSON.stringify(value));
// A line the server is still appending is skipped, not parsed half-written.
const sends = () => (existsSync(join(session, "events.jsonl")) ? readFileSync(join(session, "events.jsonl"), "utf8").split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }) : []);
const opt = (k, text) => ({ k, text });
patch({ agent: { status: "waiting", handled: 0 }, questions: [
  { id: "q1", round: 1, title: "First", body: "One.", options: [opt("A", "Alpha"), opt("B", "Beta")], rec: { option: "A", why: "Simple." } },
  { id: "q2", round: 1, title: "Second", body: "Two.", options: [opt("A", "Gamma"), opt("B", "Delta")], rec: { option: "B", why: "Safe." } },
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
// The page polls /state once a second and tries to flush queued asks after each poll. Waiting for
// n polls that start after this call is the deterministic "the page had its chances" (no sleeps).
let polls = 0, notModified = 0; page.on("response", (r) => { if (new URL(r.url()).pathname === "/state") { polls++; if (r.status() === 304) notModified++; } });
const pollsPass = async (n = 2) => { const from = polls; await until(() => polls >= from + n, `${n} polls`, 10000); };
const until = async (fn, what, ms = 5000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error("timed out: " + what); await new Promise((r) => setTimeout(r, 100)); } };
let passed = 0; const ok = (cond, name) => { assert.ok(cond, name); passed++; };

try {
  await page.goto(ready.url);
  await page.locator('.item[data-q="q1"]').click();
  // Stage an answer first: asking must not take it along.
  await page.locator('.opt[data-opt="B"]').click();
  await page.locator("#thread-in").fill("Why Alpha?");
  await page.locator("#stage-thread").click();
  const first = await until(() => sends()[0], "first ask");
  ok(JSON.stringify(first.actions) === JSON.stringify([{ q: "q1", type: "thread", text: "Why Alpha?" }]), "click sends the message at once, alone");
  ok((await page.locator("#thread-in").inputValue()) === "", "the box clears");
  await page.locator("aside .msg.pending").waitFor();
  ok((await page.locator("#send").textContent()) === "Send 1 to Agent", "the staged answer stays staged");

  // Busy (send #1 not yet handled): the next messages queue in the browser.
  await page.locator("#thread-in").fill("And what about cost?");
  await page.locator("#thread-in").press("Meta+Enter");
  await page.locator('.item[data-q="q2"]').click();
  await page.locator("#thread-in").fill("Is Delta reversible?");
  await page.locator("#stage-thread").click();
  ok(await page.locator("aside .msg.queued").count() === 1, "a busy ask shows as queued in its thread");
  ok((await page.locator("#staged-list").textContent()).includes("2 discussion messages queued"), "footer counts the queued messages");
  await pollsPass(2);
  ok(sends().length === 1, "nothing more goes out while the agent has not handled #1");
  await page.reload(); await page.locator(".item").first().waitFor();
  ok((await page.locator("#staged-list").textContent()).includes("2 discussion messages queued"), "queued messages survive a reload");

  // The agent replies to #1 (a quick reply: thread + handled, no new round): the queue flushes as one send.
  patch({ agent: { status: "waiting", handled: 1 }, questions: [{ id: "q1", thread: [{ who: "user", text: "Why Alpha?", at: first.at }, { who: "agent", text: "Alpha is simpler." }] }] });
  const second = await until(() => sends()[1], "queued asks flush");
  ok(JSON.stringify(second.actions) === JSON.stringify([{ q: "q1", type: "thread", text: "And what about cost?" }, { q: "q2", type: "thread", text: "Is Delta reversible?" }]), "queued asks go out together, in order, once the agent is free");
  await until(async () => (await page.locator("aside .msg.queued").count()) === 0 && (await page.locator("aside .msg.pending").count()) === 1, "queued turns into sending");
  ok(!(await page.locator("#staged-list").textContent()).includes("queued"), "footer drops the queued note");

  // A Send while messages are queued takes them along instead of leaving them behind.
  patch({ agent: { status: "waiting", handled: 2 } });
  await until(async () => !(await page.locator("#staged-list").textContent()).includes("Sent #2"), "send #2 handled");
  patch({ agent: { status: "working" } });
  // Only once the page knows the agent is working does the message really queue (else it goes out at once).
  await until(async () => (await page.locator("#agent-status").textContent()).includes("Agent working"), "the page sees the agent working");
  await page.locator("#thread-in").fill("One more while you work");
  await page.locator("#stage-thread").click();
  ok(await page.locator("aside .msg.queued").count() === 1 && sends().length === 2, "the message queues while the agent works");
  patch({ agent: { status: "waiting", handled: 2 } });
  // Race the flush with a manual Send; whichever wins, the message goes out exactly once. Send is
  // enabled only until the flush (or the Send) is in flight, so the click may find it disabled.
  await page.locator('.item[data-q="q1"]').click();
  await page.locator("#send").click({ timeout: 3000 }).catch(() => {});
  const mine = () => sends().slice(2).flatMap((e) => e.actions.filter((a) => a.type === "thread").map((a) => a.text)).filter((t) => t === "One more while you work");
  await until(() => mine().length >= 1, "the queued message goes out");
  await until(async () => (await page.locator("aside .msg.queued").count()) === 0 && !(await page.locator("#staged-list").textContent()).includes("queued"), "the page's queue is empty");
  await pollsPass(2); // a duplicate flush would have happened by now
  ok(mine().length === 1, "a queued message is sent exactly once");

  // An unchanged state costs a 304: the page sends If-None-Match with the last ETag.
  const nm = notModified; await pollsPass(2);
  ok(notModified >= nm + 2, "unchanged polls are answered 304");

  // A queued message whose question disappears is reported in the footer, not dropped silently.
  patch({ agent: { status: "working" } });
  await until(async () => (await page.locator("#agent-status").textContent()).includes("Agent working"), "the page sees the agent working");
  await page.locator('.item[data-q="q2"]').click();
  await page.locator("#thread-in").fill("Lost message");
  await page.locator("#stage-thread").click();
  ok(await page.locator("aside .msg.queued").count() === 1, "queued on q2");
  const st = JSON.parse(readFileSync(join(session, "state.json"), "utf8"));
  st.questions = st.questions.filter((q) => q.id !== "q2");
  writeFileSync(join(session, "state.json"), JSON.stringify(st));
  await page.locator("#lost-asks").waitFor();
  ok(/^1 queued discussion message was not sent: Q2 is gone\./.test(await page.locator("#lost-asks").textContent()), "footer: " + await page.locator("#lost-asks").textContent());
  ok(!(await page.locator("#staged-list").textContent()).includes("queued ·"), "it no longer counts as queued");
  await page.locator("#lost-asks-ok").click();
  ok(await page.locator("#lost-asks").count() === 0, "the notice can be dismissed");

  // Queued when the grill finishes: shown as not sent, without a spinner.
  await page.locator('.item[data-q="q1"]').click();
  await page.locator("#thread-in").fill("Too late");
  await page.locator("#stage-thread").click();
  await page.locator("aside .msg.queued").waitFor();
  patch({ finished: { doc: "docs/x.md" } });
  await page.locator("aside .msg.unsent").waitFor();
  ok((await page.locator("aside .msg.unsent .who").textContent()) === "you · not sent — the grill is finished", "a queued message on a finished grill reads not sent");
  ok(await page.locator("aside .msg.unsent .spin").count() === 0 && await page.locator('.item[data-q="q1"] .mark.pending').count() === 0, "no spinner, in the thread or the nav");
  ok((await page.locator("#staged-list").textContent()).includes("1 discussion message was not sent"), "the footer says so too");
  ok(sends().every((e) => e.actions.every((a) => a.text !== "Too late" && a.text !== "Lost message")), "neither message ever went out");
  ok(errors.length === 0, "no page errors: " + errors.join("; "));
  const violations = await csp();
  ok(violations.length === 0, "no CSP violations: " + violations.join("; "));
  console.log(`ask e2e: ${passed} checks passed`);
} finally {
  await browser.close();
  child.kill();
}
