// Tests for server.mjs: session creation, serve (page/state/send), wait, url, sessions, pending, patch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { chmodSync, closeSync, linkSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { connect, createServer } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const SERVER = join(here, "..", "server.mjs");
const home = mkdtempSync(join(tmpdir(), "grill-home-"));
const env = { ...process.env, GRILL_HOME: home };
const tmp = (p) => mkdtempSync(join(tmpdir(), p));
const run = (args, opts = {}) => execFileSync(process.execPath, [SERVER, ...args], { encoding: "utf8", env, ...opts }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = (url, body) => fetch(url + "send", { method: "POST", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });

function lineReader(stream) {
  const lines = []; const waiters = []; let buf = "";
  stream.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { lines.push(buf.slice(0, i)); buf = buf.slice(i + 1); waiters.splice(0).forEach((w) => w()); } });
  const nth = (n) => new Promise((res) => { const check = () => (lines.length >= n ? res(lines[n - 1]) : waiters.push(check)); check(); });
  return { lines, nth };
}
async function startServe(session, extra = []) {
  const child = spawn(process.execPath, [SERVER, "serve", "--session", session, ...extra], { env, stdio: ["ignore", "pipe", "inherit"] });
  const out = lineReader(child.stdout);
  const ready = JSON.parse(await out.nth(1));
  const stop = () => new Promise((res) => { if (child.exitCode !== null) return res(); child.on("exit", res); child.kill(); });
  return { child, ready, out, stop };
}
const newSession = (cwd, topic = "Fonts") => JSON.parse(run(["new", "--topic", topic], { cwd }));

test("new: outside git the key comes from the cwd; state.json skeleton is written", () => {
  const cwd = tmp("grill-nogit-");
  const out = newSession(cwd);
  const real = realpathSync(cwd);
  assert.equal(out.project, real);
  assert.equal(out.key, real.replace(/^\//, "").replace(/\//g, "-"));
  assert.ok(out.session.startsWith(join(home, "sessions", out.key) + "/"), out.session);
  const state = JSON.parse(readFileSync(join(out.session, "state.json"), "utf8"));
  assert.equal(state.topic, "Fonts");
  assert.deepEqual(state.questions, []);
  assert.equal(state.agent.status, "working");
  assert.match(state.created, /^\d{4}-\d{2}-\d{2}T/);
});

test("new: a git repo and one of its worktrees share one key; two sessions never collide", () => {
  const repo = tmp("grill-repo-");
  const git = (args, cwd) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd, stdio: "pipe" });
  git(["init", "-q", "-b", "main"], repo);
  git(["commit", "-q", "--allow-empty", "-m", "init"], repo);
  const wt = join(tmp("grill-wt-"), "wt");
  git(["worktree", "add", "-q", wt, "-b", "side"], repo);
  const a = newSession(repo), b = newSession(wt), c = newSession(repo);
  assert.equal(a.key, b.key);
  assert.equal(a.project, realpathSync(repo));
  assert.equal(b.project, realpathSync(repo));
  assert.notEqual(a.session, c.session);
});

test("serve: ready line + server.json, page, state, send appends the same line it prints, bad bodies are 400, seq survives restart", async (t) => {
  const { session } = newSession(tmp("grill-s-"));
  const s = await startServe(session); t.after(s.stop);
  assert.equal(s.ready.type, "ready");
  assert.match(s.ready.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  assert.equal(s.ready.session, session);
  assert.equal(JSON.parse(readFileSync(join(session, "server.json"), "utf8")).url, s.ready.url);

  const html = await (await fetch(s.ready.url)).text();
  assert.match(html, /<textarea/);
  const state = await (await fetch(s.ready.url + "state")).json();
  assert.equal(state.topic, "Fonts");

  const actions = [{ q: "q1", type: "answer", kind: "text", text: "B, bundle them" }];
  const r1 = await post(s.ready.url, { actions });
  assert.equal(r1.status, 200);
  assert.deepEqual(await r1.json(), { ok: true, seq: 1 });
  const ev = JSON.parse(await s.out.nth(2));
  assert.equal(ev.type, "send"); assert.equal(ev.seq, 1); assert.equal(ev.session, session);
  assert.deepEqual(ev.actions, actions);
  assert.match(ev.at, /^\d{4}-\d{2}-\d{2}T/);
  const fileLines = readFileSync(join(session, "events.jsonl"), "utf8").trim().split("\n");
  assert.equal(fileLines.length, 1);
  assert.equal(fileLines[0], s.out.lines[1]);

  assert.equal((await post(s.ready.url, "nope")).status, 400);
  assert.equal((await post(s.ready.url, { actions: [] })).status, 400);
  assert.equal((await post(s.ready.url, { actions: "x" })).status, 400);
  await sleep(100);
  assert.equal(s.out.lines.length, 2, "bad bodies print nothing");
  assert.equal(readFileSync(join(session, "events.jsonl"), "utf8").trim().split("\n").length, 1);

  await s.stop();
  const s2 = await startServe(session); t.after(s2.stop);
  const r2 = await post(s2.ready.url, { actions: [{ q: "q1", type: "thread", text: "why not C?" }] });
  assert.deepEqual(await r2.json(), { ok: true, seq: 2 });
  assert.equal(JSON.parse(await s2.out.nth(2)).seq, 2);
});

test("serve: /send rejects a mismatched Origin, allows same-origin and no-Origin requests", async (t) => {
  const { session } = newSession(tmp("grill-o-"));
  const s = await startServe(session); t.after(s.stop);
  const actions = [{ q: "q1", type: "defer" }];
  const withOrigin = (origin, contentType = "application/json") =>
    fetch(s.ready.url + "send", { method: "POST", headers: { "content-type": contentType, origin }, body: JSON.stringify({ actions }) });

  assert.equal((await post(s.ready.url, { actions })).status, 200, "no Origin header (curl, wait mode, tests) is allowed");
  assert.equal((await withOrigin(s.ready.url.slice(0, -1))).status, 200, "the page's own origin is allowed");
  const port = Number(new URL(s.ready.url).port);
  assert.equal((await withOrigin(`http://localhost:${port}`)).status, 200, "the same server opened as localhost is allowed");
  assert.equal((await withOrigin(`http://localhost:${port + 1}`)).status, 403, "localhost on another port is still rejected");
  assert.equal((await withOrigin("https://evil.example", "text/plain")).status, 403, "a foreign origin is rejected even as a no-preflight content-type");
  assert.equal((await withOrigin("null")).status, 403, "the sandboxed visual iframe's opaque origin is rejected too");

  assert.equal(readFileSync(join(session, "events.jsonl"), "utf8").trim().split("\n").length, 3, "only the three accepted sends landed");
});

test("theme: POST /theme persists globally, is injected into every grill's page, and is origin-guarded", async (t) => {
  const a = await startServe(newSession(tmp("grill-t1-")).session); t.after(a.stop);
  const b = await startServe(newSession(tmp("grill-t2-")).session); t.after(b.stop);
  assert.notEqual(new URL(a.ready.url).port, new URL(b.ready.url).port, "two grills on two ports");

  const themeOf = async (url) => (await (await fetch(url)).text()).match(/<html[^>]*data-theme="([^"]+)"/)[1];
  assert.equal(await themeOf(a.ready.url), "system", "defaults to system");
  const setTheme = (url, theme, origin) =>
    fetch(url + "theme", { method: "POST", headers: { "content-type": "application/json", ...(origin ? { origin } : {}) }, body: JSON.stringify({ theme }) });

  assert.equal((await setTheme(a.ready.url, "dark")).status, 200);
  assert.equal(await themeOf(a.ready.url), "dark", "the grill that set it sees it");
  assert.equal(await themeOf(b.ready.url), "dark", "a grill on another port sees it too, no localStorage");

  assert.equal((await setTheme(a.ready.url, "chartreuse")).status, 400, "an unknown theme is rejected");
  assert.equal((await setTheme(a.ready.url, "light", "https://evil.example")).status, 403, "a foreign origin is rejected");
  assert.equal(await themeOf(b.ready.url), "dark", "rejected writes changed nothing");
});

test("wait: blocks for a seq newer than --after (default: current last), prints it, exits 0; exit 3 on timeout", async (t) => {
  const { session } = newSession(tmp("grill-w-"));
  const s = await startServe(session); t.after(s.stop);
  await post(s.ready.url, { actions: [{ q: "q1", type: "defer" }] });
  await s.out.nth(2);

  const w = spawn(process.execPath, [SERVER, "wait", "--session", session, "--after", "1", "--timeout", "5"], { env, stdio: ["ignore", "pipe", "inherit"] });
  const wo = lineReader(w.stdout);
  await sleep(400);
  assert.equal(wo.lines.length, 0, "nothing printed before a new send");
  await post(s.ready.url, { actions: [{ q: "q1", type: "answer", kind: "option", option: "A" }] });
  const code = await new Promise((res) => w.on("exit", res));
  assert.equal(code, 0);
  assert.equal(wo.lines.length, 1);
  assert.equal(JSON.parse(wo.lines[0]).seq, 2);

  // The default --after latches the last seq on disk as the process starts, so a send that
  // lands while node is still booting counts as already-seen and this wait blocks on it.
  // Sleeping before the post bets on cold-start time and loses that bet on a loaded machine.
  // Post until the wait answers instead, and assert on what it printed rather than on how
  // many tries it took.
  const w2 = spawn(process.execPath, [SERVER, "wait", "--session", session, "--timeout", "20"], { env, stdio: ["ignore", "pipe", "inherit"] });
  const wo2 = lineReader(w2.stdout);
  const exited2 = new Promise((res) => w2.on("exit", res));
  for (let i = 0; i < 80 && !wo2.lines.length; i++) {
    await post(s.ready.url, { actions: [{ q: "q1", type: "reopen" }] });
    await sleep(250);
  }
  assert.equal(await exited2, 0);
  const seen2 = JSON.parse(wo2.lines[0]);
  assert.ok(seen2.seq > 2, `default --after skips everything already on disk (printed seq ${seen2.seq})`);
  assert.equal(seen2.actions[0].type, "reopen", "and prints a send that arrived after it started");

  const w3 = spawn(process.execPath, [SERVER, "wait", "--session", session, "--timeout", "0.5"], { env, stdio: ["ignore", "pipe", "inherit"] });
  const wo3 = lineReader(w3.stdout);
  assert.equal(await new Promise((res) => w3.on("exit", res)), 3);
  assert.equal(wo3.lines.length, 0);
});

test("serve: /visual serves the session's visual.html (no-store), 404 JSON when absent", async (t) => {
  const { session } = newSession(tmp("grill-v-"));
  const s = await startServe(session); t.after(s.stop);
  const miss = await fetch(s.ready.url + "visual");
  assert.equal(miss.status, 404);
  assert.deepEqual(await miss.json(), { error: "no visual" });
  const html = "<!doctype html><title>v</title><h1>Prototype</h1>";
  writeFileSync(join(session, "visual.html"), html);
  const hit = await fetch(s.ready.url + "visual?v=1");
  assert.equal(hit.status, 200);
  assert.match(hit.headers.get("content-type"), /^text\/html/);
  assert.equal(hit.headers.get("cache-control"), "no-store");
  assert.equal(await hit.text(), html);
});

// A raw request: fetch cannot set Host (it is a forbidden header), which is exactly what a
// DNS-rebinding page controls, so these go through node:http.
function raw(url, { method = "GET", path = "/", host, headers = {}, body } = {}) {
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    const req = request({ hostname: u.hostname, port: u.port, method, path, setHost: host === undefined, headers: { ...(host === undefined ? {} : { host }), ...headers } }, (res) => {
      let b = ""; res.setEncoding("utf8"); res.on("data", (c) => { b += c; }); res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: b }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

test("serve: every route answers only requests addressed to this server's own loopback name (DNS rebinding)", async (t) => {
  const { session } = newSession(tmp("grill-h-"));
  writeFileSync(join(session, "visual.html"), "<!doctype html><p>private plan</p>");
  const s = await startServe(session); t.after(s.stop);
  const port = Number(new URL(s.ready.url).port);
  const themeNow = async () => (await raw(s.ready.url, { host: `127.0.0.1:${port}` })).body.match(/data-theme="([^"]+)"/)[1];
  const themeBefore = await themeNow();
  const send = JSON.stringify({ actions: [{ q: "q1", type: "defer" }] });
  const routes = [
    { method: "GET", path: "/" }, { method: "GET", path: "/state" }, { method: "GET", path: "/events" },
    { method: "GET", path: "/visual?v=1" }, { method: "GET", path: "/nope" },
    { method: "POST", path: "/send", body: send, headers: { "content-type": "application/json" } },
    { method: "POST", path: "/theme", body: JSON.stringify({ theme: themeBefore === "light" ? "dark" : "light" }), headers: { "content-type": "application/json" } },
  ];
  for (const host of [`attacker.example:${port}`, "attacker.example", `127.0.0.1:${port + 1}`, `localhost:${port + 1}`, `127.0.0.1.attacker.example:${port}`, "127.0.0.1", ""]) {
    for (const r of routes) {
      const res = await raw(s.ready.url, { ...r, host });
      assert.equal(res.status, 403, `${r.method} ${r.path} with Host ${JSON.stringify(host)} must be refused`);
      assert.deepEqual(JSON.parse(res.body), { error: "unrecognized Host header" });
      assert.doesNotMatch(res.body, /private plan|Fonts/);
    }
  }
  assert.equal(readFileSync(join(session, "events.jsonl"), "utf8"), "", "no refused send landed");
  assert.equal(s.out.lines.length, 1, "and none printed");
  assert.equal(await themeNow(), themeBefore, "a refused /theme changed nothing");

  for (const host of [`127.0.0.1:${port}`, `localhost:${port}`, `LOCALHOST:${port}`, `[::1]:${port}`]) {
    assert.equal((await raw(s.ready.url, { path: "/state", host })).status, 200, `Host ${host} is this server`);
  }
  assert.equal((await raw(s.ready.url, { method: "POST", path: "/send", host: `localhost:${port}`, body: send, headers: { "content-type": "application/json" } })).status, 200);

  // HTTP/1.0 lets a client leave Host out entirely; that is refused too.
  const noHost = await new Promise((resolve, reject) => {
    const sock = connect(port, "127.0.0.1", () => sock.end("GET /state HTTP/1.0\r\n\r\n"));
    let b = ""; sock.setEncoding("utf8"); sock.on("data", (c) => { b += c; }); sock.on("end", () => resolve(b)); sock.on("error", reject);
  });
  assert.match(noHost, /^HTTP\/1\.[01] 403 /, "a request with no Host header is refused");
});

test("serve: /visual carries a sandbox CSP so it never runs with the grill's origin, even opened directly", async (t) => {
  const { session } = newSession(tmp("grill-csp-"));
  writeFileSync(join(session, "visual.html"), "<!doctype html><p>v</p>");
  const s = await startServe(session); t.after(s.stop);
  const hit = await fetch(s.ready.url + "visual?v=1");
  assert.equal(hit.status, 200);
  assert.equal(hit.headers.get("content-security-policy"), "sandbox allow-scripts; frame-ancestors 'self'");
  const page = await fetch(s.ready.url);
  assert.doesNotMatch(page.headers.get("content-security-policy"), /sandbox/, "the page itself is not sandboxed");
});

test("serve: a request body over 1 MB is refused with 413 and nothing lands; a large real send still works", async (t) => {
  const { session } = newSession(tmp("grill-big-"));
  const s = await startServe(session); t.after(s.stop);
  const big = JSON.stringify({ actions: [{ q: "q1", type: "thread", text: "x".repeat(1024 * 1024) }] });

  const declared = await raw(s.ready.url, { method: "POST", path: "/send", body: big, headers: { "content-type": "application/json", "content-length": Buffer.byteLength(big) } });
  assert.equal(declared.status, 413, "an oversize Content-Length is refused before the body is read");
  assert.deepEqual(JSON.parse(declared.body), { error: "request body too large (limit 1 MB)" });

  // Chunked: no Content-Length, so the cap has to hold while the body streams in.
  const chunked = await new Promise((resolve, reject) => {
    const u = new URL(s.ready.url);
    const req = request({ hostname: u.hostname, port: u.port, method: "POST", path: "/send", headers: { "content-type": "application/json", "transfer-encoding": "chunked" } }, (res) => {
      let b = ""; res.setEncoding("utf8"); res.on("data", (c) => { b += c; }); res.on("end", () => resolve({ status: res.statusCode, body: b }));
    });
    req.on("error", () => {}); // the server may close the socket while the rest is still being written
    req.on("close", () => setTimeout(() => reject(new Error("no response to a chunked oversize body")), 2000).unref());
    const chunk = "x".repeat(64 * 1024);
    let sent = 0;
    const pump = () => { while (sent < 4 * 1024 * 1024) { sent += chunk.length; if (!req.write(chunk)) return req.once("drain", pump); } req.end(); };
    req.write('{"actions":[{"q":"q1","type":"thread","text":"'); pump();
  });
  assert.equal(chunked.status, 413, "a streamed body is cut off at the cap");

  const themeBig = await raw(s.ready.url, { method: "POST", path: "/theme", body: JSON.stringify({ theme: "dark", pad: "x".repeat(1024 * 1024) }), headers: { "content-type": "application/json" } });
  assert.equal(themeBig.status, 413, "/theme has the same cap");

  assert.equal(readFileSync(join(session, "events.jsonl"), "utf8"), "", "no oversize send landed");
  // Each text is capped at 8000 chars, so a large send is many long messages.
  const long = Array.from({ length: 40 }, (_, i) => ({ q: "q1", type: "thread", text: String(i).padEnd(8000, "é") }));
  const ok = await post(s.ready.url, { actions: long });
  assert.equal(ok.status, 200, "40 long (16 KB) multibyte thread messages are well under the cap");
  await s.out.nth(2);
  const landed = JSON.parse(readFileSync(join(session, "events.jsonl"), "utf8"));
  assert.deepEqual(landed.actions.map((a) => a.text), long.map((a) => a.text), "multibyte text split across chunks survives intact");
});

test("serve: /send caps each action's text and hint at 8000 chars with a one-line 400; nothing lands", async (t) => {
  const { session } = newSession(tmp("grill-cap-"));
  const s = await startServe(session); t.after(s.stop);
  for (const [i, a] of [[0, { q: "q1", type: "thread", text: "x".repeat(8001) }], [1, { q: "q1", type: "check", item: 0, text: "u", hint: "h".repeat(8001) }]]) {
    const r = await post(s.ready.url, { actions: i ? [{ q: "q1", type: "defer" }, a] : [a] });
    assert.equal(r.status, 400);
    const k = i ? "hint" : "text";
    assert.deepEqual(await r.json(), { error: `actions[${i}].${k} is 8001 chars; at most 8000` });
  }
  assert.equal(readFileSync(join(session, "events.jsonl"), "utf8"), "", "no over-long send landed");
  const ok = await post(s.ready.url, { actions: [{ q: "q1", type: "answer", kind: "text", text: "y".repeat(8000) }, { q: "q1", type: "check", item: 0, text: "u", hint: "z".repeat(8000) }] });
  assert.equal(ok.status, 200, "exactly 8000 chars is allowed");
});

test("url: prints the running server's url; fails fast when there is none", async (t) => {
  const { session } = newSession(tmp("grill-u-"));
  assert.throws(() => run(["url", "--session", session, "--timeout", "0.3"]));
  const s = await startServe(session); t.after(s.stop);
  assert.equal(run(["url", "--session", session]), s.ready.url);
});

// ---- serve --detach: the server daemonises itself, on every OS ----
// spawnSync waits for every pipe it handed out to close, not just for the parent to exit, so a
// detached server that kept the caller's stdout open would hang it: the wait-mode deadlock of
// issue #33. The timeout turns that hang into a failure instead of a stuck test run.
const detach = (session, extra = []) =>
  spawnSync(process.execPath, [SERVER, "serve", "--session", session, "--detach", ...extra], { env, encoding: "utf8", timeout: 15000 });
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const killPid = async (pid) => {
  if (!pid || !pidAlive(pid)) return;
  try { process.kill(pid); } catch { return; }
  for (let i = 0; i < 100 && pidAlive(pid); i++) await sleep(50);
};
// Kills whatever server.json names at the end of the test, so a failed assertion never leaves
// a detached server running.
const killSessionServer = (session) => async () => {
  try { await killPid(JSON.parse(readFileSync(join(session, "server.json"), "utf8")).pid); } catch { /* none started */ }
};

test("serve --detach: starts a background server, prints its ready line and exits 0 without holding the caller's pipes", async (t) => {
  const { session } = newSession(tmp("grill-d-"));
  t.after(killSessionServer(session));
  const r = detach(session);
  assert.equal(r.error, undefined, `serve --detach must return (spawnSync error: ${r.error && r.error.code})`);
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split("\n");
  assert.equal(lines.length, 1, "one JSON line");
  const ready = JSON.parse(lines[0]);
  assert.equal(ready.type, "ready");
  assert.match(ready.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  assert.equal(ready.session, session);
  assert.equal(ready.log, join(session, "serve.log"));
  assert.ok(Number.isInteger(ready.pid) && ready.pid !== r.pid, "the server is a separate process");
  assert.ok(pidAlive(ready.pid), "and it outlives the command that started it");
  assert.equal(JSON.parse(readFileSync(join(session, "server.json"), "utf8")).pid, ready.pid);
  assert.equal(run(["url", "--session", session]), ready.url);
  assert.equal((await fetch(ready.url + "state")).status, 200);

  const sent = await (await post(ready.url, { actions: [{ q: "q1", type: "defer" }] })).json();
  assert.deepEqual(sent, { ok: true, seq: 1 });
  await sleep(100);
  assert.match(readFileSync(join(session, "serve.log"), "utf8"), /"type":"send","seq":1/, "the server's output goes to serve.log");

  const again = detach(session);
  assert.equal(again.status, 0, again.stderr);
  const second = JSON.parse(again.stdout.trim());
  assert.deepEqual(second, { ...ready, already: true }, "a second --detach reports the running server instead of starting another");
  assert.equal(JSON.parse(readFileSync(join(session, "server.json"), "utf8")).pid, ready.pid);

  await killPid(ready.pid);
  const third = detach(session);
  assert.equal(third.status, 0, third.stderr);
  const restarted = JSON.parse(third.stdout.trim());
  assert.equal(restarted.url, ready.url, "a restart reuses the last port, so an open tab resumes");
  assert.notEqual(restarted.pid, ready.pid);
  assert.equal(restarted.already, undefined);
});

test("serve --detach: a server that cannot start exits non-zero with one line naming serve.log, and leaves nothing running", async (t) => {
  const { session } = newSession(tmp("grill-df-"));
  t.after(killSessionServer(session));
  const blocker = createServer(); await new Promise((r) => blocker.listen(0, "127.0.0.1", r)); t.after(() => blocker.close());
  const r = detach(session, ["--port", String(blocker.address().port)]);
  assert.equal(r.error, undefined);
  assert.notEqual(r.status, 0);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /^grill: [^\n]*serve\.log[^\n]*\n$/, r.stderr);
  assert.match(readFileSync(join(session, "serve.log"), "utf8"), /EADDRINUSE/);
});

test("serve --detach --open-command: the detached server opens the page once, after it listens; a reused server opens nothing", async (t) => {
  if (process.platform === "win32") { t.skip("shebang probes do not execute on Windows"); return; }
  const dir = tmp("grill-do-");
  const seen = join(dir, "opened.txt");
  const probe = join(dir, "probe.mjs");
  writeFileSync(probe, `#!/usr/bin/env node\nimport { appendFileSync } from "node:fs";\nappendFileSync(${JSON.stringify(seen)}, process.argv[2] + "\\n");\n`);
  chmodSync(probe, 0o755);
  const { session } = newSession(dir);
  t.after(killSessionServer(session));
  const r = detach(session, ["--open-command", probe]);
  assert.equal(r.status, 0, r.stderr);
  const ready = JSON.parse(r.stdout.trim());
  const opened = () => { try { return readFileSync(seen, "utf8").trim().split("\n"); } catch { return []; } };
  for (let i = 0; i < 40 && !opened().length; i++) await sleep(100);
  assert.equal(JSON.parse(detach(session, ["--open-command", probe]).stdout.trim()).already, true);
  await sleep(500);
  assert.deepEqual(opened(), [ready.url], "opened exactly once, with the live URL");
  assert.match(readFileSync(join(session, "serve.log"), "utf8"), /grill: opened /, "the opener's note goes to serve.log, not the caller");
});

test("serve --detach composes with --lan and --host: the ready line carries the LAN URL, and a running server is found again", async (t) => {
  const ip = Object.values(networkInterfaces()).flat().find((a) => a && a.family === "IPv4" && !a.internal);
  if (!ip) { t.skip("no LAN IPv4 interface on this machine"); return; }
  const { session } = newSession(tmp("grill-dl-"));
  t.after(killSessionServer(session));
  const r = detach(session, ["--lan"]);
  assert.equal(r.status, 0, r.stderr);
  const ready = JSON.parse(r.stdout.trim());
  t.after(() => killPid(ready.pid));
  assert.match(ready.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  assert.match(ready.lanUrl || "", /^http:\/\/[\d.]+:\d+\/\?t=[0-9a-f]{32}$/, "the detached ready line carries the LAN URL");
  assert.equal(ready.lanUrl, JSON.parse(readFileSync(join(session, "server.json"), "utf8")).lanUrl);
  const lan = new URL(ready.lanUrl);
  assert.equal((await fetch(`${lan.origin}/state${lan.search}`)).status, 200, "the LAN URL is served");
  assert.equal((await fetch(`${lan.origin}/listener`)).status, 403, "LAN /listener without the token is refused");
  assert.deepEqual(JSON.parse(detach(session, ["--lan"]).stdout.trim()), { ...ready, already: true });
  await killPid(ready.pid);

  // --host ADDR: the printed URL is the tokenized LAN address, and the liveness check must keep the token.
  const { session: s2 } = newSession(tmp("grill-dh-"));
  t.after(killSessionServer(s2));
  const h = detach(s2, ["--host", ip.address]);
  assert.equal(h.status, 0, h.stderr);
  const hr = JSON.parse(h.stdout.trim());
  t.after(() => killPid(hr.pid)); // a second server, if one was wrongly started, is the one server.json names
  assert.match(hr.url, new RegExp(`^http://${ip.address.replace(/\./g, "\\.")}:\\d+/\\?t=[0-9a-f]{32}$`));
  const again = JSON.parse(detach(s2, ["--host", ip.address]).stdout.trim());
  assert.deepEqual(again, { ...hr, already: true }, "a second --detach finds the running --host server instead of starting another");
});

// ---- listener: can the page tell whether an agent is listening? ----
const listener = async (url) => (await fetch(url + "listener")).json();
const ago = (ms) => new Date(Date.now() - ms);
// A fresh `new` or patch counts as a sign of life; push state.json's mtime into the past so
// only the listener under test speaks.
const quiet = (session) => utimesSync(join(session, "state.json"), ago(10 * 60_000), ago(10 * 60_000));

test("listener: a serve nobody reads is not a listener; a running wait is; its heartbeat goes stale; a patch counts", async (t) => {
  const { session } = newSession(tmp("grill-l-"));
  t.after(killSessionServer(session));
  quiet(session);
  const ready = JSON.parse(detach(session).stdout.trim());
  let l = await listener(ready.url);
  assert.equal(l.listening, false, "a detached server's output goes to a file: nobody is listening");
  assert.equal(l.session, session);

  const w = spawn(process.execPath, [SERVER, "wait", "--session", session, "--timeout", "20"], { env, stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => { if (w.exitCode === null) w.kill(); });
  for (let i = 0; i < 60 && !(l = await listener(ready.url)).listening; i++) await sleep(100);
  assert.equal(l.listening, true, "a running wait marks the session as listened to");
  assert.equal(l.via, "wait");
  assert.ok(Date.now() - Date.parse(l.at) < 5000, l.at);
  await new Promise((res) => { w.on("exit", res); w.kill(); });

  // The heartbeat outlives the wait for a short grace (the loop re-runs wait), then goes stale.
  writeFileSync(join(session, "listener.json"), JSON.stringify({ via: "wait", pid: w.pid, at: ago(5 * 60_000).toISOString() }));
  l = await listener(ready.url);
  assert.equal(l.listening, false, "a heartbeat minutes old is not a listener");
  assert.equal(l.via, "wait", "the last sign is still reported");

  run(["patch", "--session", session], { input: JSON.stringify({ agent: { status: "waiting" } }) });
  l = await listener(ready.url);
  assert.equal(l.listening, true, "the agent just patched state.json: it is active");
  assert.equal(l.via, "patch");
});

test("listener: a serve whose output is piped to a reader (a Monitor) is itself the listener", async (t) => {
  const { session } = newSession(tmp("grill-lm-"));
  quiet(session);
  const s = await startServe(session); t.after(s.stop);
  const l = await listener(s.ready.url);
  assert.equal(l.listening, true);
  assert.equal(l.via, "serve");
});

test("serve: reuses the last port from server.json, falls back to ephemeral when it is taken; --port wins", async (t) => {
  const { session } = newSession(tmp("grill-p-"));
  const s1 = await startServe(session); t.after(s1.stop);
  const port = Number(new URL(s1.ready.url).port);
  assert.equal(JSON.parse(readFileSync(join(session, "server.json"), "utf8")).port, port);
  await s1.stop();
  const s2 = await startServe(session); t.after(s2.stop);
  assert.equal(s2.ready.url, s1.ready.url, "same port after restart");
  await s2.stop();
  const blocker = createServer(); await new Promise((r) => blocker.listen(port, "127.0.0.1", r)); t.after(() => blocker.close());
  const s3 = await startServe(session); t.after(s3.stop);
  assert.notEqual(new URL(s3.ready.url).port, String(port), "falls back when the port is taken");
  assert.equal((await fetch(s3.ready.url + "state")).status, 200);
  await s3.stop(); await new Promise((r) => blocker.close(r));
  const s4 = await startServe(session, ["--port", "0"]); t.after(s4.stop);
  assert.notEqual(new URL(s4.ready.url).port, String(port), "explicit --port 0 skips reuse");
});

test("sessions: lists this project's sessions newest first, unfinished by default, --all includes finished", async () => {
  const cwd = tmp("grill-ls-");
  const a = newSession(cwd, "First topic");
  await sleep(20);
  const b = newSession(cwd, "Second topic");
  await sleep(20);
  const c = newSession(cwd, "Finished topic");
  const stateOf = (dir) => JSON.parse(readFileSync(join(dir, "state.json"), "utf8"));
  const write = (dir, st) => writeFileSync(join(dir, "state.json"), JSON.stringify(st));
  const sb = stateOf(b.session);
  sb.agent = { status: "waiting", since: "x", handled: 2 };
  sb.questions = [
    { id: "q1", round: 1, status: "answered" }, { id: "q2", round: 1, status: "open" },
    { id: "q3", round: 2, status: "deferred" }, { id: "q4", round: 2, status: "reopened" },
  ];
  write(b.session, sb);
  writeFileSync(join(b.session, "events.jsonl"), '{"seq":1}\n{"seq":2}\n{"seq":3}\n');
  const sc = stateOf(c.session); sc.finished = { doc: "docs/x.md", at: "y" }; write(c.session, sc);

  const lines = run(["sessions"], { cwd }).split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => l.session), [b.session, a.session]);
  assert.deepEqual(lines[0], { session: b.session, id: b.id, topic: "Second topic", intent: "", doc: "", created: sb.created, finished: null, open: 2, answered: 1, handled: 2, lastSeq: 3 });
  assert.deepEqual(lines[1], { session: a.session, id: a.id, topic: "First topic", intent: "", doc: "", created: stateOf(a.session).created, finished: null, open: 0, answered: 0, handled: 0, lastSeq: 0 });
  const all = run(["sessions", "--all"], { cwd }).split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(all.map((l) => l.session), [c.session, b.session, a.session]);
  assert.deepEqual(all[0].finished, { doc: "docs/x.md", at: "y" });
  assert.equal(run(["sessions"], { cwd: tmp("grill-empty-") }), "");
});

test("new --intent is stored and listed; patch replaces it whole; non-string intent is rejected", () => {
  const cwd = tmp("grill-intent-");
  const out = JSON.parse(run(["new", "--topic", "Auth", "--intent", "Decide how sessions remember a user across tabs", "--doc", "docs/auth-design.md"], { cwd }));
  assert.equal(out.intent, "Decide how sessions remember a user across tabs");
  const st = JSON.parse(readFileSync(join(out.session, "state.json"), "utf8"));
  assert.equal(st.intent, "Decide how sessions remember a user across tabs");
  const lines = run(["sessions"], { cwd }).split("\n").map((l) => JSON.parse(l));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].intent, "Decide how sessions remember a user across tabs");
  assert.equal(lines[0].doc, "docs/auth-design.md");

  const session = seeded({ questions: [qn("q1", 1)] });
  applied(session, { intent: "A clearer why for this grill" });
  assert.equal(stateOf(session).intent, "A clearer why for this grill");
  applied(session, { intent: null });
  assert.ok(!("intent" in stateOf(session)));
  rejected(session, { intent: 12 }, /intent/);
});

test("pending: prints the events past agent.handled, nothing when caught up", async (t) => {
  const { session } = newSession(tmp("grill-pd-"));
  const s = await startServe(session); t.after(s.stop);
  for (const k of ["A", "B", "C"]) await post(s.ready.url, { actions: [{ q: "q1", type: "answer", kind: "option", option: k }] });
  await s.out.nth(4);
  const st = JSON.parse(readFileSync(join(session, "state.json"), "utf8"));
  st.agent.handled = 1; writeFileSync(join(session, "state.json"), JSON.stringify(st));
  const out = run(["pending", "--session", session]).split("\n");
  assert.equal(out.length, 2);
  assert.deepEqual(out.map((l) => JSON.parse(l).seq), [2, 3]);
  assert.equal(out[0], s.out.lines[2], "prints the exact stored lines");
  st.agent.handled = 3; writeFileSync(join(session, "state.json"), JSON.stringify(st));
  assert.equal(run(["pending", "--session", session]), "");
  delete st.agent.handled; writeFileSync(join(session, "state.json"), JSON.stringify(st));
  assert.equal(run(["pending", "--session", session]).split("\n").length, 3, "no handled means everything is pending");
});

// ---- patch: the agent's only way to write state.json ----
const T0 = "2026-09-01T10:00:00.000Z";
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const stateOf = (session) => JSON.parse(readFileSync(join(session, "state.json"), "utf8"));
const rawState = (session) => readFileSync(join(session, "state.json"), "utf8");
const leftovers = (session) => readdirSync(session).filter((f) => !["state.json", "events.jsonl", "server.json"].includes(f));
const qn = (id, round, extra = {}) => ({
  id, round, deps: [], title: `Title ${id}`, body: `Body ${id}`,
  options: [{ k: "A", text: "Alpha" }, { k: "B", text: "Beta" }], rec: { option: "A", why: "Alpha is simpler." },
  status: "open", durable: false, updated: false, thread: [], ...extra,
});
function seeded(fields = {}) {
  const { session } = newSession(tmp("grill-pt-"), "Patch topic");
  const st = { ...stateOf(session), agent: { status: "waiting", since: T0, handled: 0 }, ...fields };
  writeFileSync(join(session, "state.json"), JSON.stringify(st, null, 2));
  return session;
}
function patch(session, body, extra = []) {
  const input = body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body);
  const r = spawnSync(process.execPath, [SERVER, "patch", "--session", session, ...extra], { env, input, encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
function applied(session, body, extra) {
  const r = patch(session, body, extra);
  assert.equal(r.code, 0, `patch failed: ${r.err}`);
  assert.equal(r.err, "");
  return r;
}
// A time the server stamped: ISO, and taken while the patch between t1 and t2 ran.
function stampedBetween(at, t1, t2, what) {
  assert.match(String(at), ISO, `${what} is an ISO time`);
  const t = Date.parse(at);
  assert.ok(t >= t1 - 1000 && t <= t2 + 1000, `${what} (${at}) was stamped by this patch`);
}
function rejected(session, body, pattern, extra) {
  const before = rawState(session);
  const r = patch(session, body, extra);
  assert.notEqual(r.code, 0, `expected a rejection for ${typeof body === "string" ? body : JSON.stringify(body)}`);
  assert.equal(r.out, "", "nothing on stdout when rejected");
  assert.match(r.err, /^grill: [^\n]+\n$/, "exactly one line on stderr");
  if (pattern) assert.match(r.err, pattern);
  assert.equal(rawState(session), before, "state.json untouched");
  assert.deepEqual(leftovers(session), [], "no temp file left behind");
  return r;
}

test("patch: agent and visual merge one level; other top-level keys are replaced whole; stdout is one short line", () => {
  const session = seeded({
    note: "old note", doc: "docs/a-design.md",
    agent: { status: "working", since: T0, handled: 3 },
    questions: [qn("q1", 1), qn("q2", 1, { status: "answered", answer: { kind: "accept" } })],
    visual: { kind: "prototype", version: 2, at: T0, note: "v2: first", stale: true, drawing: { since: T0, seq: 3 }, thread: [{ who: "user", text: "bigger", at: T0 }] },
  });
  const r = applied(session, {
    agent: { handled: 4 },
    visual: { stale: false, note: "v3: bigger", drawing: { since: "2026-09-01T11:00:00.000Z", seq: 4 } },
    note: "new note", doc: "docs/b-design.md", finished: { doc: "docs/b-design.md", visual: "docs/b-visual.html", at: T0 },
  });
  const st = stateOf(session);
  assert.deepEqual(st.agent, { status: "working", since: T0, handled: 4 });
  assert.deepEqual(st.visual, { kind: "prototype", version: 2, at: T0, note: "v3: bigger", stale: false, drawing: { since: "2026-09-01T11:00:00.000Z", seq: 4 }, thread: [{ who: "user", text: "bigger", at: T0 }] });
  assert.equal(st.note, "new note");
  assert.equal(st.doc, "docs/b-design.md");
  assert.equal(st.topic, "Patch topic", "untouched keys stay");
  assert.equal(st.questions.length, 2);

  assert.match(r.out, /^[^\n]+\n$/, "exactly one line on stdout");
  assert.ok(r.out.length < 120, `short: ${r.out}`);
  assert.deepEqual(JSON.parse(r.out), { ok: true, questions: 2, open: 1, handled: 4, bytes: statSync(join(session, "state.json")).size });
  for (const leak of ["Patch topic", "Title q1", "bigger", "new note"]) assert.ok(!r.out.includes(leak), `stdout never echoes the state (${leak})`);
  assert.deepEqual(leftovers(session), [], "no temp file left behind");

  applied(session, { finished: { doc: "docs/c-design.md", at: T0 } });
  assert.deepEqual(stateOf(session).finished, { doc: "docs/c-design.md", at: T0 }, "finished is replaced whole, not merged");
});

test("patch: questions merge one level by id; each given field replaces that field whole", () => {
  const explore = { at: T0, rows: [{ option: "A", pros: ["p"], cons: ["c"] }] };
  const session = seeded({
    questions: [
      qn("q1", 1, { updated: true, explore, thread: [{ who: "user", text: "hm", at: T0 }, { who: "agent", text: "ok", at: T0 }] }),
      qn("q2", 1),
    ],
  });
  const before = stateOf(session);
  applied(session, { questions: [{ id: "q1", status: "answered", answer: { kind: "option", option: "B" }, rec: { option: "B", changed: "The user picked B." }, updated: false, options: [{ k: "A", text: "Alpha" }, { k: "B", text: "Beta" }, { k: "C", text: "Gamma" }] }] });
  const st = stateOf(session);
  assert.deepEqual(st.questions.map((q) => q.id), ["q1", "q2"], "order kept, nothing appended");
  const q1 = st.questions[0];
  assert.deepEqual(q1.rec, { option: "B", changed: "The user picked B." }, "rec replaced whole, not deep-merged");
  assert.deepEqual(q1.answer, { kind: "option", option: "B" });
  assert.equal(q1.status, "answered");
  assert.equal(q1.updated, false);
  assert.equal(q1.options.length, 3);
  assert.equal(q1.title, "Title q1");
  assert.equal(q1.body, "Body q1");
  assert.deepEqual(q1.explore, explore);
  assert.deepEqual(q1.thread, before.questions[0].thread, "thread untouched when the patch has none");
  assert.deepEqual(st.questions[1], before.questions[1], "other questions untouched");
});

test("patch: a new id with a title is appended with defaults; an unknown id without a title is rejected, state untouched", () => {
  const session = seeded({ questions: [qn("q1", 1)] });
  applied(session, { questions: [
    { id: "q2", round: 2, deps: ["q1"], title: "Second", body: "B2", options: [{ k: "A", text: "Yes" }], rec: { option: "A", why: "w" }, durable: true },
    { id: "q3", round: 2, title: "Free text", body: "B3", rec: { text: "Something", why: "w" } },
  ] });
  const st = stateOf(session);
  assert.deepEqual(st.questions.map((q) => q.id), ["q1", "q2", "q3"]);
  assert.deepEqual(st.questions[1], { id: "q2", round: 2, deps: ["q1"], title: "Second", body: "B2", options: [{ k: "A", text: "Yes" }], rec: { option: "A", why: "w" }, durable: true, status: "open", thread: [], updated: false });
  assert.deepEqual(st.questions[2], { id: "q3", round: 2, title: "Free text", body: "B3", rec: { text: "Something", why: "w" }, status: "open", deps: [], options: [], thread: [], durable: false, updated: false });

  rejected(session, { agent: { handled: 1 }, questions: [{ id: "Q1", status: "answered", answer: { kind: "accept" } }] }, /Q1/);
  rejected(session, { questions: [{ id: "q9", round: 3, title: "No rec" }] }, /q9.*rec/);
  rejected(session, { questions: [{ id: "q9", title: "No round", rec: { option: "A" } }] }, /q9.*round/);
  rejected(session, { questions: [{ status: "open" }] }, /id/);
});

test("patch: thread and visual.queued append; appended messages without at get the current time", () => {
  const m = (who, text, at = T0) => ({ who, text, at });
  const session = seeded({
    questions: [qn("q1", 1, { thread: [m("user", "first")] })],
    visual: { kind: "diagram", version: 1, at: T0, thread: [m("agent", "v1 drawn")], drawing: { since: T0, seq: 1 }, queued: ["feedback: bigger"] },
  });
  const t1 = Date.now();
  applied(session, {
    questions: [{ id: "q1", thread: [m("user", "why?", "2026-09-01T10:05:00.000Z"), { who: "agent", text: "because" }] },
      { id: "q2", round: 2, title: "New", rec: { text: "t", why: "w" }, thread: [{ who: "agent", text: "context" }] }],
    visual: { thread: [{ who: "user", text: "smaller" }], queued: ["feedback: smaller"] },
  });
  const t2 = Date.now();
  const st = stateOf(session);
  const within = (at) => { assert.match(at, ISO); const t = Date.parse(at); assert.ok(t >= t1 - 1000 && t <= t2 + 1000, at); };
  const th = st.questions[0].thread;
  assert.deepEqual(th.slice(0, 2), [m("user", "first"), m("user", "why?", "2026-09-01T10:05:00.000Z")], "existing kept, given at kept");
  assert.equal(th.length, 3);
  assert.equal(th[2].text, "because"); within(th[2].at);
  within(st.questions[1].thread[0].at);
  assert.deepEqual(st.visual.thread[0], m("agent", "v1 drawn"));
  assert.equal(st.visual.thread[1].text, "smaller"); within(st.visual.thread[1].at);
  assert.deepEqual(st.visual.queued, ["feedback: bigger", "feedback: smaller"]);
  assert.deepEqual(st.visual.drawing, { since: T0, seq: 1 }, "the rest of visual is kept");
  rejected(session, { questions: [{ id: "q1", thread: { who: "user", text: "not a list" } }] }, /thread/);
  rejected(session, { visual: { queued: "not a list" } }, /queued/);
});

test("patch: the server stamps the times the agent leaves out; an explicit time in the patch always wins", () => {
  const rows = [{ option: "A", pros: ["p"], cons: ["c"] }];
  const session = seeded({
    agent: { status: "working", since: T0, handled: 2 },
    questions: [qn("q1", 1), qn("q2", 1)],
    visual: { kind: "prototype", version: 1, at: T0, note: "v1", stale: false, thread: [], drawing: { since: T0, seq: 2 } },
  });

  // Left out: agent.since (status given), explore.at (known and new question), a bumped
  // visual's at, the next draw's drawing.since, finished.at.
  let t1 = Date.now();
  applied(session, {
    agent: { status: "waiting", handled: 3 },
    questions: [
      { id: "q1", explore: { rows } },
      { id: "q3", round: 2, title: "New", rec: { text: "t", why: "w" }, explore: { rows } },
    ],
    visual: { version: 2, note: "v2: bigger", drawing: { seq: 3 } },
    finished: { doc: "docs/x-design.md" },
  });
  let t2 = Date.now();
  let st = stateOf(session);
  stampedBetween(st.agent.since, t1, t2, "agent.since");
  assert.equal(st.agent.status, "waiting");
  assert.equal(st.agent.handled, 3);
  stampedBetween(st.questions[0].explore.at, t1, t2, "q1.explore.at");
  assert.deepEqual(st.questions[0].explore.rows, rows);
  stampedBetween(st.questions[2].explore.at, t1, t2, "q3.explore.at (new question)");
  stampedBetween(st.visual.at, t1, t2, "visual.at on a version bump");
  assert.equal(st.visual.version, 2);
  stampedBetween(st.visual.drawing.since, t1, t2, "visual.drawing.since");
  assert.equal(st.visual.drawing.seq, 3);
  stampedBetween(st.finished.at, t1, t2, "finished.at");
  assert.equal(st.finished.doc, "docs/x-design.md");

  // Given: every explicit time is kept as written.
  const at = (m) => `2026-09-01T12:0${m}:00.000Z`;
  applied(session, {
    agent: { status: "working", since: at(1) },
    questions: [{ id: "q2", explore: { at: at(2), rows } }],
    visual: { version: 3, at: at(3), drawing: { since: at(4), seq: 4 } },
    finished: { doc: "docs/x-design.md", visual: "docs/x-visual.html", at: at(5) },
  });
  st = stateOf(session);
  assert.equal(st.agent.since, at(1));
  assert.equal(st.questions[1].explore.at, at(2));
  assert.equal(st.visual.at, at(3));
  assert.equal(st.visual.drawing.since, at(4));
  assert.equal(st.finished.at, at(5));

  // Not asked for: no status, an unchanged version, no drawing, no explore → nothing restamped.
  const before = stateOf(session);
  applied(session, { agent: { handled: 5 }, visual: { version: 3, stale: true }, questions: [{ id: "q2", status: "deferred" }] });
  st = stateOf(session);
  assert.equal(st.agent.since, before.agent.since, "agent.since kept when the patch gives no status");
  assert.equal(st.visual.at, before.visual.at, "visual.at kept when the version does not change");
  assert.deepEqual(st.visual.drawing, before.visual.drawing, "drawing untouched");
  assert.deepEqual(st.questions[1].explore, before.questions[1].explore, "explore untouched");
  assert.deepEqual(st.finished, before.finished, "finished untouched");

  // finished is still replaced whole: re-given without at, it is stamped anew.
  t1 = Date.now();
  applied(session, { finished: { doc: "docs/x-design.md", visual: "docs/x-visual.html" } });
  t2 = Date.now();
  stampedBetween(stateOf(session).finished.at, t1, t2, "finished.at when finished is re-given");
});

test("patch: null deletes a key at any level", () => {
  const session = seeded({
    note: "every branch settled",
    questions: [qn("q1", 1, { status: "answered", answer: { kind: "accept" } }), qn("q2", 1)],
    visual: { kind: "prototype", version: 3, at: T0, note: "v3", stale: false, drawing: { since: T0, seq: 5 }, queued: ["a"], thread: [] },
  });
  applied(session, { note: null, questions: [{ id: "q1", status: "reopened", answer: null }], visual: { drawing: null, queued: null } });
  let st = stateOf(session);
  assert.ok(!("note" in st));
  assert.ok(!("answer" in st.questions[0]));
  assert.equal(st.questions[0].status, "reopened");
  assert.deepEqual(st.visual, { kind: "prototype", version: 3, at: T0, note: "v3", stale: false, thread: [] });
  applied(session, { visual: null, note: "The draw failed; click Visualize to try again." });
  st = stateOf(session);
  assert.ok(!("visual" in st));
  assert.equal(st.note, "The draw failed; click Visualize to try again.");
});

test("patch: terms are keyed by term; a known term is replaced whole, a new one appended", () => {
  const session = seeded({ terms: [{ term: "round", def: "One turn of questions.", avoid: ["batch"] }, { term: "send", def: "One press.", avoid: [] }] });
  applied(session, { terms: [{ term: "round", def: "The frontier of one turn." }, { term: "frontier", def: "Askable now.", avoid: ["queue"] }] });
  assert.deepEqual(stateOf(session).terms, [
    { term: "round", def: "The frontier of one turn." },
    { term: "send", def: "One press.", avoid: [] },
    { term: "frontier", def: "Askable now.", avoid: ["queue"] },
  ]);
  rejected(session, { terms: [{ def: "no term" }] }, /term/);
});

test("patch: invalid JSON, a failed validation, a bad shape, or a missing state.json exits non-zero with one stderr line and leaves state.json untouched", () => {
  const session = seeded({ questions: [qn("q1", 1)] });
  rejected(session, "{ nope", /JSON/);
  rejected(session, "", /empty/);
  rejected(session, "[1,2]", /object/);
  rejected(session, '"just a string"', /object/);
  rejected(session, { agent: { status: "sleeping" } }, /agent\.status/);
  rejected(session, { agent: { handled: -1 } }, /agent\.handled/);
  rejected(session, { agent: "waiting" }, /agent/);
  rejected(session, { questions: null }, /questions/);
  rejected(session, { questions: { id: "q1" } }, /questions/);
  rejected(session, { questions: [{ id: "q1", status: "done" }] }, /q1.*status/);
  rejected(session, { questions: [{ id: "q1", answer: { kind: "maybe" } }] }, /q1.*answer/);
  rejected(session, { questions: [{ id: "q1", thread: [{ who: "bot", text: "hi" }] }] }, /q1.*thread/);
  rejected(session, { visual: { kind: "painting" } }, /visual\.kind/);
  rejected(session, { visual: { stale: true } }, /visual needs kind and version/);
  rejected(session, { terms: "round" }, /terms/);
  rejected(session, '{"questions":null,"__proto__":{"questions":[]}}', /__proto__.*the patch/);
  rejected(session, '{"agent":{"status":null,"__proto__":{"status":"waiting"}}}', /__proto__.*agent/);
  rejected(session, '{"questions":[{"id":"q1","status":null,"__proto__":{"status":"open"}}]}', /__proto__.*q1/);
  rejected(session, '{"questions":[{"id":"q9","round":2,"title":"t","rec":{"why":"w"},"__proto__":{"status":"answered"}}]}', /__proto__.*q9/);

  const empty = tmp("grill-nostate-");
  const r = patch(empty, { note: "x" });
  assert.notEqual(r.code, 0);
  assert.match(r.err, /^grill: [^\n]*state\.json[^\n]*\n$/);
  assert.deepEqual(readdirSync(empty), [], "nothing created");
});

test("patch: an error the merge never expected keeps the contract — one grill: line, exit 2, state.json untouched", () => {
  const session = seeded({ questions: [qn("q1", 1)] });
  // Deep nesting overflows the stack in the recursive clean, which is a RangeError, not a
  // PatchError (3000 levels is already enough here; 20000 is far past it and still runs in ms).
  const deep = `{"extra":${"[".repeat(20000)}${"]".repeat(20000)}}`;
  const r = rejected(session, deep, /could not apply the patch \(state\.json unchanged\)/);
  assert.equal(r.code, 2, "the same exit code as every other rejection");
});

test("patch: every field the page renders must have the shape the render reads, or the patch is rejected", () => {
  const session = seeded({
    terms: [{ term: "round", def: "One turn of questions.", avoid: ["batch"] }],
    questions: [qn("q1", 1, { explore: { at: T0, rows: [{ option: "A", pros: ["p"], cons: ["c"] }] } })],
    visual: { kind: "prototype", version: 1, at: T0, note: "v1", stale: false, thread: [] },
  });
  // The page renders each term as esc(t.def) and t.avoid.map(esc): a string avoid has a
  // length but no map, and freezes the page.
  rejected(session, { terms: [{ term: "round", def: "d", avoid: "batch" }] }, /round.*avoid/);
  rejected(session, { terms: [{ term: "round", def: "d", avoid: [["batch"]] }] }, /round.*avoid/);
  rejected(session, { terms: [{ term: "round", def: ["d"] }] }, /round.*def/);
  // Each explore row is read as r.option, r.pros, r.cons: a null row throws.
  const ex = (rows, at) => ({ questions: [{ id: "q1", explore: { ...(at === undefined ? {} : { at }), rows } }] });
  rejected(session, ex([null]), /q1\.explore\.rows\[0\]/);
  rejected(session, ex(["A"]), /q1\.explore\.rows\[0\]/);
  rejected(session, ex([{ option: "A", pros: "fast", cons: ["c"] }]), /q1\.explore\.rows\[0\]\.pros/);
  rejected(session, ex([{ option: "A", pros: ["p"], cons: [{ text: "c" }] }]), /q1\.explore\.rows\[0\]\.cons/);
  rejected(session, ex([{ option: 1, pros: ["p"], cons: ["c"] }]), /q1\.explore\.rows\[0\]\.option/);
  rejected(session, ex([], 12), /q1\.explore\.at/);
  // Text the page puts on screen goes through String(): an object whose own toString is not a
  // function throws there ("Cannot convert object to primitive value"), so rendered text must be text.
  const boom = { toString: "x" };
  rejected(session, { questions: [{ id: "q1", options: [{ k: "A", text: boom }] }] }, /q1\.options/);
  rejected(session, { questions: [{ id: "q1", rec: { option: "A", why: boom } }] }, /q1\.rec\.why/);
  rejected(session, { questions: [{ id: "q1", rec: { option: ["A"], why: "w" } }] }, /q1\.rec\.option/);
  rejected(session, { questions: [{ id: "q1", rec: { text: 5, why: "w" } }] }, /q1\.rec\.text/);
  rejected(session, { questions: [{ id: "q1", status: "answered", answer: { kind: "option", option: 2 } }] }, /q1\.answer\.option/);
  rejected(session, { questions: [{ id: "q1", status: "answered", answer: { kind: "text", text: boom } }] }, /q1\.answer\.text/);
  // A multi question's sets are mapped as lists of letters: a string set or a non-string letter throws.
  rejected(session, { questions: [{ id: "q1", multi: "yes" }] }, /q1\.multi/);
  rejected(session, { questions: [{ id: "q1", rec: { options: "A", why: "w" } }] }, /q1\.rec\.options/);
  rejected(session, { questions: [{ id: "q1", status: "answered", answer: { kind: "option", options: ["A", 2] } }] }, /q1\.answer\.options/);
  rejected(session, { visual: { note: boom } }, /visual\.note/);
  rejected(session, { visual: { version: 2, at: 5 } }, /visual\.at/);
  rejected(session, { visual: { drawing: { since: boom, seq: 2 } } }, /visual\.drawing/);
  rejected(session, { finished: { doc: boom } }, /finished\.doc/);
  rejected(session, { finished: { doc: "docs/x.md", visual: 1 } }, /finished\.visual/);
  rejected(session, { finished: { doc: "docs/x.md", at: boom } }, /finished\.at/);

  // Every shape SKILL.md documents still goes through, including the optional parts left out.
  applied(session, {
    terms: [{ term: "round", def: "d", avoid: [] }, { term: "send", def: "One press." }],
    questions: [
      { id: "q1", status: "answered", answer: { kind: "text", text: "Neither, a third way" }, rec: { text: "t", why: "w", changed: "The user wrote a third way." },
        explore: { rows: [{ option: "A", pros: ["p"], cons: [] }, { option: "B", pros: [], cons: ["c"] }] } },
      { id: "q2", round: 2, title: "No options", body: "b", rec: { why: "only a why" } },
      { id: "q3", round: 2, title: "Multi", body: "b", multi: true, options: [{ k: "A", text: "a" }, { k: "B", text: "b" }],
        rec: { options: ["A", "B"], why: "w" }, status: "answered", answer: { kind: "accept", options: ["A", "B"] } },
    ],
    visual: { version: 2, note: "v2: bigger", drawing: { seq: 3 } },
    finished: { doc: "docs/x-design.md", visual: "docs/x-visual.html" },
  });
});

// ---- importance levels and option ratings (docs/importance-and-ratings-design.md) ----
const rated = (ux, correct, risk, cost) => ({ ux, correct, risk, cost });
const ratedOpts = () => [
  { k: "A", text: "Alpha", ratings: rated("good", "good", "mixed", "good") },
  { k: "B", text: "Beta", ratings: rated("mixed", "poor", "good", "na") },
];

test("patch: old sessions without axes, levels or ratings pass untouched; new questions get no level by default", () => {
  const session = seeded({ questions: [qn("q1", 1, { durable: true })] });
  assert.ok(!("axes" in stateOf(session)), "new writes no axes: absent means the default four");
  applied(session, { note: "still fine", questions: [{ id: "q2", round: 2, title: "Plain", rec: { option: "A", why: "w" }, options: [{ k: "A", text: "a" }] }] });
  const st = stateOf(session);
  assert.ok(!("axes" in st));
  for (const q of st.questions) {
    for (const k of ["level", "levelReason"]) assert.ok(!(k in q), `${q.id} gets no ${k} by default`);
    for (const o of q.options) assert.ok(!("ratings" in o), `${q.id}.${o.k} gets no ratings by default`);
  }
  assert.equal(st.questions[0].durable, true, "durable stays in state");
});

test("patch: a question's level and levelReason, and each option's ratings on the default axes", () => {
  const session = seeded({ questions: [qn("q1", 1)] });
  applied(session, { questions: [
    { id: "q1", level: "careful", levelReason: "high stakes, close call", options: ratedOpts() },
    { id: "q2", round: 1, title: "Skim one", rec: { option: "A", why: "w" }, level: "skim", levelReason: "low stakes",
      options: [{ k: "A", text: "a", ratings: { ux: "good" } }, { k: "B", text: "b", ratings: {} }] },
    { id: "q3", round: 1, title: "Check one", rec: { option: "A", why: "w" }, level: "check", levelReason: "high stakes, clear answer", options: [{ k: "A", text: "a" }] },
    { id: "q4", round: 1, title: "Taste", rec: { option: "B", why: "calmer" }, level: "yours", levelReason: "taste; no axis separates the options",
      options: [{ k: "A", text: "Not synced" }, { k: "B", text: "Local only" }] },
  ] });
  const st = stateOf(session);
  assert.equal(st.questions[0].level, "careful");
  assert.equal(st.questions[0].levelReason, "high stakes, close call");
  assert.deepEqual(st.questions[0].options[1].ratings, rated("mixed", "poor", "good", "na"));
  assert.deepEqual(st.questions[1].options[0].ratings, { ux: "good" }, "an axis left out is allowed (no chip)");
  assert.deepEqual(st.questions.map((q) => q.level), ["careful", "skim", "check", "yours"]);

  rejected(session, { questions: [{ id: "q1", level: "urgent" }] }, /q1\.level must be one of skim\|check\|careful\|yours/);
  rejected(session, { questions: [{ id: "q1", level: "Careful" }] }, /q1\.level/);
  rejected(session, { questions: [{ id: "q1", levelReason: 5 }] }, /q1\.levelReason must be a string/);
  // a level needs its reason line
  rejected(session, { questions: [{ id: "q1", levelReason: null }] }, /q1\.levelReason/);
  rejected(session, { questions: [{ id: "q1", levelReason: "  " }] }, /q1\.levelReason/);
  const bad = (ratings) => ({ questions: [{ id: "q1", options: [{ k: "A", text: "Alpha", ratings }] }] });
  rejected(session, bad({ speed: "good" }), /q1\.options\[0\]\.ratings.*speed.*not an axis.*ux, correct, risk, cost/);
  rejected(session, bad({ ux: "great" }), /q1\.options\[0\]\.ratings\.ux must be one of good\|mixed\|poor\|na/);
  rejected(session, bad(["good"]), /q1\.options\[0\]\.ratings must be an object/);
  rejected(session, bad("good"), /q1\.options\[0\]\.ratings must be an object/);
  // A Your-call question carries no ratings: the axes do not separate its options.
  rejected(session, { questions: [{ id: "q4", options: [{ k: "A", text: "Not synced", ratings: { ux: "good" } }, { k: "B", text: "Local only" }] }] },
    /q4 is a Your-call question.*ratings/);
  // moving a rated question to yours means dropping its ratings in the same patch
  rejected(session, { questions: [{ id: "q1", level: "yours" }] }, /q1 is a Your-call question.*ratings/);
  applied(session, { questions: [{ id: "q1", level: "yours", levelReason: "taste", options: [{ k: "A", text: "Alpha" }, { k: "B", text: "Beta" }] }] });
  assert.equal(stateOf(session).questions[0].level, "yours");
});

test("patch: axes replace the default set; ratings must use the grill's axis keys", () => {
  const session = seeded({ questions: [qn("q1", 1, { level: "check", levelReason: "high stakes, clear answer", options: ratedOpts() })] });
  // Swapping the axes under existing ratings fails: those ratings name axes that would no longer exist.
  rejected(session, { axes: [{ key: "reach", name: "Reach" }, { key: "spend", name: "Spend" }] }, /q1\.options\[0\]\.ratings.*ux.*not an axis.*reach, spend/);

  const fresh = seeded({ questions: [] });
  applied(fresh, { axes: [{ key: "reach", name: "Reach" }, { key: "spend", name: "Ad spend" }], questions: [
    { id: "q1", round: 1, title: "Channel", rec: { option: "A", why: "w" }, level: "careful", levelReason: "high stakes, close call",
      options: [{ k: "A", text: "Email", ratings: { reach: "mixed", spend: "good" } }, { k: "B", text: "Ads", ratings: { reach: "good", spend: "poor" } }] },
  ] });
  assert.deepEqual(stateOf(fresh).axes, [{ key: "reach", name: "Reach" }, { key: "spend", name: "Ad spend" }]);
  rejected(fresh, { questions: [{ id: "q1", options: [{ k: "A", text: "Email", ratings: { ux: "good" } }] }] }, /ux.*not an axis.*reach, spend/);

  rejected(fresh, { axes: [] }, /axes must be a non-empty array/);
  rejected(fresh, { axes: "ux" }, /axes must be a non-empty array/);
  rejected(fresh, { axes: [{ key: "reach" }, { key: "spend", name: "Spend" }] }, /axes\[0\].*key.*name/);
  rejected(fresh, { axes: [{ key: "", name: "Blank" }] }, /axes\[0\]/);
  rejected(fresh, { axes: [{ key: "reach", name: "Reach" }, { key: "reach", name: "Reach again" }] }, /axis key reach appears twice/);
  applied(fresh, { axes: null, questions: [{ id: "q1", options: [{ k: "A", text: "Email" }, { k: "B", text: "Ads" }] }] });
  assert.ok(!("axes" in stateOf(fresh)), "axes: null goes back to the default four");
});

test("patch: axes keep their names, keys and order while ratings remain", () => {
  const defaults = [{ key: "ux", name: "User experience" }, { key: "correct", name: "Technical correctness" }, { key: "risk", name: "Risk" }, { key: "cost", name: "Cost" }];
  const session = seeded({ questions: [qn("q1", 1, { options: ratedOpts() })] });
  const stable = /axes cannot change while ratings remain/;
  rejected(session, { axes: defaults.map((a) => ({ ...a, name: `New ${a.name}` })) }, stable);
  rejected(session, { axes: [...defaults, { key: "reach", name: "Reach" }] }, stable);
  rejected(session, { axes: defaults.toReversed() }, stable);
  applied(session, { axes: defaults.map(({ key, name }) => ({ name, key })) });
  applied(session, { axes: null });
  assert.ok(!("axes" in stateOf(session)));

  const axes = [{ key: "ux", name: "Ease of use" }, { key: "reach", name: "Reach" }];
  const custom = seeded({ questions: [] });
  applied(custom, { axes, questions: [qn("q1", 1, { options: [{ k: "A", text: "Alpha", ratings: { ux: "good" } }] })] });
  rejected(custom, { axes: axes.map((a) => ({ ...a, name: `New ${a.name}` })) }, stable);
  rejected(custom, { axes: [...axes, { key: "cost", name: "Cost" }] }, stable);
  rejected(custom, { axes: axes.slice(0, 1) }, stable);
  rejected(custom, { axes: null }, stable);
  rejected(custom, { axes: defaults, questions: [{ id: "q1", options: ratedOpts() }] }, stable);
  applied(custom, { axes: axes.map(({ key, name }) => ({ name, key })) });
  applied(custom, { axes: null, questions: [{ id: "q1", options: [{ k: "A", text: "Alpha" }] }] });
  assert.ok(!("axes" in stateOf(custom)));
});

test("patch: a stdin that cannot be read exits non-zero with one stderr line and leaves state.json untouched", () => {
  const session = seeded({ questions: [qn("q1", 1)] });
  const before = rawState(session);
  // A directory as stdin: not a TTY, and reading it fails with EISDIR on every platform we run on.
  const fd = openSync(tmp("grill-stdin-dir-"), "r");
  let r;
  try { r = spawnSync(process.execPath, [SERVER, "patch", "--session", session], { env, stdio: [fd, "pipe", "pipe"], encoding: "utf8" }); } finally { closeSync(fd); }
  assert.notEqual(r.status, 0);
  assert.equal(r.stdout, "", "nothing on stdout");
  assert.match(r.stderr, /^grill: [^\n]*stdin[^\n]*\n$/, `exactly one grill: line on stderr, got: ${r.stderr}`);
  assert.equal(rawState(session), before, "state.json untouched");
  assert.deepEqual(leftovers(session), [], "no temp file left behind");
});

test("patch: a patch that reaches stdin after the server has started reading is still applied", async () => {
  const session = seeded({ questions: [qn("q1", 1)] });
  const child = spawn(process.execPath, [SERVER, "patch", "--session", session], { env, stdio: ["pipe", "pipe", "pipe"] });
  let out = "", err = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (err += d));
  const exited = new Promise((res) => child.on("exit", res));
  // Late enough that the server is already blocked reading an empty stdin, as with a slow writer on a pipe.
  await sleep(500);
  child.stdin.end(JSON.stringify({ agent: { handled: 4 } }));
  assert.equal(await exited, 0, `patch failed: ${err}`);
  assert.equal(err, "");
  assert.equal(JSON.parse(out).handled, 4);
  assert.equal(stateOf(session).agent.handled, 4);
});

test("patch: --file reads the patch from a file instead of stdin", () => {
  const session = seeded({ questions: [qn("q1", 1)] });
  const file = join(tmp("grill-pf-"), "patch.json");
  writeFileSync(file, JSON.stringify({ agent: { handled: 7 }, questions: [{ id: "q1", status: "deferred" }] }));
  const r = applied(session, undefined, ["--file", file]);
  assert.equal(JSON.parse(r.out).handled, 7);
  assert.equal(stateOf(session).questions[0].status, "deferred");
  rejected(session, undefined, /no-such/, ["--file", join(tmp("grill-pf-"), "no-such.json")]);
});

test("patch round trip: new → patch round 1 → serve → POST /send → patch the handling → GET /state reflects it", async (t) => {
  const { session } = newSession(tmp("grill-rt-"), "Round trip");
  // The patches below are the SKILL.md shapes, with no times in them: the server stamps them.
  const r1 = applied(session, {
    agent: { status: "waiting" },
    terms: [{ term: "send", def: "One press of Send to Agent.", avoid: ["submit"] }],
    questions: [
      { id: "q1", round: 1, title: "Storage", body: "Where state lives.", options: [{ k: "A", text: "Files" }, { k: "B", text: "SQLite" }], rec: { option: "A", why: "No dependency." } },
      { id: "q2", round: 1, title: "Transport", body: "How the page talks.", options: [{ k: "A", text: "Polling" }, { k: "B", text: "SSE" }], rec: { option: "A", why: "Simplest." } },
    ],
  });
  assert.deepEqual(JSON.parse(r1.out), { ok: true, questions: 2, open: 2, handled: 0, bytes: statSync(join(session, "state.json")).size });

  const s = await startServe(session); t.after(s.stop);
  let st = await (await fetch(s.ready.url + "state")).json();
  assert.deepEqual(st.questions.map((q) => [q.id, q.status]), [["q1", "open"], ["q2", "open"]]);
  assert.equal(st.agent.status, "waiting");

  const actions = [{ q: "q1", type: "answer", kind: "accept" }, { q: "q2", type: "thread", text: "Why not SSE?" }];
  assert.deepEqual(await (await post(s.ready.url, { actions })).json(), { ok: true, seq: 1 });
  const ev = JSON.parse(await s.out.nth(2));

  applied(session, { agent: { status: "working" } });
  const working = (await (await fetch(s.ready.url + "state")).json()).agent;
  assert.equal(working.status, "working");
  assert.match(working.since, ISO);
  assert.ok(Date.parse(working.since) >= Date.parse(ev.at), `agent.since (${working.since}) stamped when work began, after the send (${ev.at})`);

  const r2 = applied(session, {
    agent: { status: "waiting", handled: ev.seq },
    questions: [
      { id: "q1", status: "answered", answer: { kind: "accept" } },
      { id: "q2", thread: [{ who: "user", text: "Why not SSE?", at: ev.at }, { who: "agent", text: "Polling survives a server restart with no reconnect logic." }] },
      { id: "q3", round: 2, deps: ["q1"], title: "File layout", body: "With files settled in Q1.", options: [{ k: "A", text: "One folder" }], rec: { option: "A", why: "Easy to find." } },
    ],
  });
  assert.deepEqual(JSON.parse(r2.out), { ok: true, questions: 3, open: 2, handled: 1, bytes: statSync(join(session, "state.json")).size });

  st = await (await fetch(s.ready.url + "state")).json();
  assert.deepEqual(st.agent.handled, 1);
  assert.equal(st.agent.status, "waiting");
  assert.ok(Date.parse(st.agent.since) >= Date.parse(working.since), "agent.since restamped when waiting began");
  assert.deepEqual(st.questions.map((q) => [q.id, q.status, q.round]), [["q1", "answered", 1], ["q2", "open", 1], ["q3", "open", 2]]);
  assert.deepEqual(st.questions[0].answer, { kind: "accept" });
  assert.deepEqual(st.questions[1].thread.map((m) => m.who), ["user", "agent"]);
  assert.match(st.questions[1].thread[1].at, ISO);
  assert.equal(st.terms[0].term, "send");
  assert.equal(run(["pending", "--session", session]), "", "nothing left to replay");
});

test("cli: an unknown subcommand prints usage and exits 2, including inherited names like toString", () => {
  for (const name of ["bogus", "toString", "__proto__", "constructor"]) {
    const r = spawnSync(process.execPath, [SERVER, name], { encoding: "utf8", env });
    assert.equal(r.status, 2, `${name} must exit 2`);
    assert.equal(r.stdout, "", `${name} must print nothing on stdout`);
    assert.match(r.stderr, /^grill: usage: server\.mjs [^\n]+\n$/, `${name} must print one usage line`);
  }
});

test("serve: loopback by default — no lanUrl in ready or server.json, url prints one line", async (t) => {
  const { session } = newSession(tmp("grill-loop-"));
  const s = await startServe(session); t.after(s.stop);
  assert.ok(!("lanUrl" in s.ready), "no LAN URL promised when listening on loopback only");
  const info = JSON.parse(readFileSync(join(session, "server.json"), "utf8"));
  assert.ok(!("lanUrl" in info));
  assert.equal(info.host, "127.0.0.1");
  assert.equal(run(["url", "--session", session]), s.ready.url);
});

test("serve --lan: ready and server.json carry a tokenized LAN URL; the LAN origin is accepted", async (t) => {
  const all = Object.values(networkInterfaces()).flat().filter((a) => a && a.family === "IPv4" && !a.internal).map((a) => a.address);
  if (!all.length) { t.skip("no LAN IPv4 interface on this machine"); return; }
  const rfc1918 = (ip) => ip.startsWith("10.") || ip.startsWith("192.168.") || (() => { const m = ip.match(/^172\.(\d+)\./); return !!m && Number(m[1]) >= 16 && Number(m[1]) <= 31; })();
  const expected = all.find(rfc1918) || all[0]; // RFC 1918 first, so a Tailscale 100.x never wins over Wi-Fi
  const { session } = newSession(tmp("grill-lan-"));
  const s = await startServe(session, ["--lan"]); t.after(s.stop);
  assert.match(s.ready.url, /^http:\/\/127\.0\.0\.1:\d+\/$/, "the primary URL stays localhost");
  assert.match(s.ready.lanUrl, new RegExp(`^http://${expected.replace(/\./g, "\\.")}:\\d+/\\?t=[0-9a-f]{32}$`), "the LAN URL carries a 128-bit token and prefers RFC 1918");
  const info = JSON.parse(readFileSync(join(session, "server.json"), "utf8"));
  assert.equal(info.lanUrl, s.ready.lanUrl);
  assert.equal(info.host, "0.0.0.0");

  const token = new URL(s.ready.lanUrl).searchParams.get("t");
  const lanBase = s.ready.lanUrl.replace(/\/\?t=.*$/, "/");
  const lan = (p, tok = token) => lanBase + p + (tok ? `?t=${tok}` : "");
  const lanOrigin = new URL(s.ready.lanUrl).origin;

  assert.equal((await fetch(s.ready.url + "state")).status, 200, "localhost still serves without a token");
  assert.equal((await fetch(lan("state"))).status, 200, "the LAN URL serves with the token");
  assert.equal((await fetch(lanBase + "state")).status, 403, "the LAN address without a token is rejected");
  assert.equal((await fetch(lan("state", "wrong"))).status, 403, "a wrong token is rejected");
  const actions = [{ q: "q1", type: "defer" }];
  const sendAs = (url, origin) => fetch(url, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ actions }) });
  assert.equal((await sendAs(lan("send"), lanOrigin)).status, 200, "the LAN origin is accepted with the token");
  assert.equal((await sendAs(lanBase + "send", lanOrigin)).status, 403, "a tokenless LAN send is rejected, curl included");
  // The token is the authentication in LAN mode, so a valid one skips the Origin allowlist: the
  // page opened as http://<name>.local:<port>/?t=… must be able to send. Token-less requests keep it.
  const port = new URL(s.ready.url).port;
  const dotLocal = `http://my-mac.local:${port}`;
  assert.equal((await sendAs(lan("send"), dotLocal)).status, 200, "a .local origin with the token is accepted");
  assert.equal((await sendAs(`${s.ready.url}send?t=${token}`, dotLocal)).status, 200, "a valid token skips the allowlist on loopback too");
  assert.equal((await sendAs(`${s.ready.url}send?t=wrong`, dotLocal)).status, 403, "a wrong token does not skip the allowlist");
  assert.equal((await sendAs(lan("send"), "null")).status, 403, "the sandboxed visual iframe has the token in its src, so an opaque origin stays rejected");
  assert.equal((await sendAs(s.ready.url + "send", dotLocal)).status, 403, "a token-less request keeps the Origin allowlist");
  assert.equal((await sendAs(s.ready.url + "send", "https://evil.example")).status, 403, "a foreign origin is still rejected on loopback");
  const themeAs = (url, origin) => fetch(url, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ theme: "system" }) });
  assert.equal((await themeAs(lan("theme"), dotLocal)).status, 200, "the theme toggle works from a .local origin with the token");
  assert.equal((await themeAs(lan("theme"), "null")).status, 403, "and rejects the iframe's opaque origin");
  assert.equal((await themeAs(lanBase + "theme", lanOrigin)).status, 403, "a tokenless LAN theme write is rejected");
  assert.equal((await fetch(lanBase)).status, 403, "the LAN page without a token is rejected");
  assert.equal((await fetch(lan("", token))).status, 200, "the LAN page serves with the token");
  assert.equal((await fetch(lanBase + "events")).status, 403, "LAN /events without a token is rejected");
  assert.equal((await fetch(lan("events"))).status, 200, "LAN /events serves with the token");
  assert.equal((await fetch(lanBase + "visual")).status, 403, "LAN /visual without a token is rejected");
  assert.equal((await fetch(lan("visual"))).status, 404, "LAN /visual with the token passes the gate (404, no visual yet)");
  await s.out.nth(4); // ready + the three accepted sends

  assert.deepEqual(run(["url", "--session", session, "--all"]).split("\n"), [s.ready.url, s.ready.lanUrl], "url --all prints both");
  assert.equal(run(["url", "--session", session]), s.ready.url, "plain url still prints one line");
});

test("serve --lan: the Host check admits the LAN host, and any Host with a valid token on a LAN socket; loopback keeps its allowlist", async (t) => {
  const lanIps = Object.values(networkInterfaces()).flat().filter((a) => a && a.family === "IPv4" && !a.internal);
  if (!lanIps.length) { t.skip("no LAN IPv4 interface on this machine"); return; }
  const { session } = newSession(tmp("grill-lan-host-"));
  const s = await startServe(session, ["--lan"]); t.after(s.stop);
  const lan = new URL(s.ready.lanUrl);
  const token = lan.searchParams.get("t");
  const port = lan.port;
  const lanBase = `http://${lan.host}/`;
  const dotLocal = `my-mac.local:${port}`;
  const send = JSON.stringify({ actions: [{ q: "q1", type: "defer" }] });

  assert.equal((await raw(lanBase, { path: `/state?t=${token}` })).status, 200, "the printed LAN host passes the Host check");
  for (const p of ["/", "/state", "/events"]) {
    assert.equal((await raw(lanBase, { path: `${p}?t=${token}`, host: dotLocal })).status, 200, `LAN ${p} under a .local Host with the token is served`);
  }
  assert.equal((await raw(lanBase, { method: "POST", path: `/send?t=${token}`, host: dotLocal, body: send, headers: { "content-type": "application/json", origin: `http://${dotLocal}` } })).status, 200, "a .local Send with the token lands");
  for (const [path, host] of [["/state", dotLocal], ["/state?t=wrong", dotLocal], ["/state", lan.host], ["/state", `attacker.example:${port}`]]) {
    assert.equal((await raw(lanBase, { path, host })).status, 403, `LAN ${path} with Host ${host} and no valid token is refused`);
  }
  for (const host of [dotLocal, `attacker.example:${port}`, lan.host.replace(/:\d+$/, `:${Number(port) + 1}`)]) {
    const res = await raw(s.ready.url, { path: `/state?t=${token}`, host });
    assert.equal(res.status, 403, `loopback with Host ${host} is refused even with the token`);
    assert.deepEqual(JSON.parse(res.body), { error: "unrecognized Host header" });
  }
  assert.equal((await raw(s.ready.url, { path: "/state", host: lan.host })).status, 200, "the LAN host is this server, on loopback too");
  await s.out.nth(2);
});

test("serve --host ADDR: the address it prints is an accepted Host", async (t) => {
  const ip = Object.values(networkInterfaces()).flat().find((a) => a && a.family === "IPv4" && !a.internal);
  if (!ip) { t.skip("no LAN IPv4 interface on this machine"); return; }
  const { session } = newSession(tmp("grill-host-addr-"));
  const s = await startServe(session, ["--host", ip.address]); t.after(s.stop);
  const u = new URL(s.ready.url);
  assert.equal(u.hostname, ip.address);
  assert.equal((await raw(s.ready.url, { path: `/state${u.search}` })).status, 200, "the printed URL is served");
  assert.equal((await raw(s.ready.url, { path: "/state" })).status, 403, "and still needs its token");
});

test("serve: --lan with --host, and --open with --open-command, are rejected with one stderr line", () => {
  const { session } = newSession(tmp("grill-flag-"));
  for (const extra of [["--lan", "--host", "127.0.0.1"], ["--lan", "--host"], ["--host"], ["--open", "--open-command", "true"]]) {
    const r = spawnSync(process.execPath, [SERVER, "serve", "--session", session, ...extra], { encoding: "utf8", env });
    assert.notEqual(r.status, 0);
    assert.equal(r.stdout, "", "nothing on stdout when the flags conflict");
    assert.match(r.stderr, /^grill: [^\n]+\n$/, "exactly one grill: line on stderr");
  }
});

test("serve --open-command: the program runs with the live URL and the stdout protocol is untouched", async (t) => {
  const dir = tmp("grill-open-");
  const seen = join(dir, "opened.txt");
  const probe = join(dir, "probe.mjs");
  writeFileSync(probe, `#!/usr/bin/env node\nimport { appendFileSync } from "node:fs";\nappendFileSync(${JSON.stringify(seen)}, process.argv[2] + "\\n");\n`);
  chmodSync(probe, 0o755);
  const { session } = newSession(dir);
  const s = await startServe(session, ["--open-command", probe]); t.after(s.stop);
  assert.match(s.ready.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);

  await post(s.ready.url, { actions: [{ q: "q1", type: "defer" }] });
  assert.equal(JSON.parse(await s.out.nth(2)).seq, 1, "stdout still carries ready then sends, nothing else");
  if (process.platform === "win32") return; // shebang probes do not execute there; the protocol asserts above are the portable part
  let got = "";
  for (let i = 0; i < 40 && !got; i++) {
    await sleep(250);
    try { got = readFileSync(seen, "utf8").trim(); } catch { /* probe has not run yet */ }
  }
  assert.equal(got, s.ready.url, "the program received the live URL as its argument");
});

// --open goes through the OS opener found on PATH (open / xdg-open), so these tests put a stub
// opener (or none) first on PATH: no real browser ever opens. The server itself is run by absolute
// path, so a PATH without node is fine.
async function serveWithOpen(session, path, extra = ["--open"]) {
  const child = spawn(process.execPath, [SERVER, "serve", "--session", session, ...extra], { env: { ...env, PATH: path }, stdio: ["ignore", "pipe", "pipe"] });
  const out = lineReader(child.stdout);
  let err = ""; child.stderr.on("data", (d) => { err += d; });
  const ready = JSON.parse(await out.nth(1));
  const stop = () => new Promise((res) => { if (child.exitCode !== null) return res(); child.on("exit", res); child.kill(); });
  return { child, ready, out, stop, stderr: () => err };
}
const waitFor = async (cond) => { for (let i = 0; i < 40 && !cond(); i++) await sleep(100); return cond(); };
const opener = process.platform === "darwin" ? "open" : "xdg-open";

test("serve --open: the OS opener receives the live URL; stdout keeps the ready-then-sends protocol", async (t) => {
  if (process.platform === "win32") { t.skip("the Windows opener is cmd /c start, not a PATH stub"); return; }
  const dir = tmp("grill-open-os-");
  const seen = join(dir, "opened.txt");
  writeFileSync(join(dir, opener), `#!/bin/sh\necho "$1" >> ${JSON.stringify(seen)}\n`);
  chmodSync(join(dir, opener), 0o755);
  const { session } = newSession(dir);
  const s = await serveWithOpen(session, dir); t.after(s.stop);
  assert.ok(await waitFor(() => { try { return readFileSync(seen, "utf8").trim() === s.ready.url; } catch { return false; } }), "the stub opener got the URL");
  await post(s.ready.url, { actions: [{ q: "q1", type: "defer" }] });
  assert.equal(JSON.parse(await s.out.nth(2)).seq, 1, "stdout still carries ready then sends, nothing else");
  assert.ok(await waitFor(() => s.stderr() !== ""), "the outcome is reported on stderr");
  assert.equal(s.stderr(), `grill: opened ${s.ready.url} in the browser\n`, "one line, once the opener succeeded");
});

test("serve --open: no opener (headless) or a failing one leaves one stderr note and the server running", async (t) => {
  if (process.platform === "win32") { t.skip("the Windows opener is cmd /c start, not a PATH stub"); return; }
  const empty = tmp("grill-open-none-");
  const failing = tmp("grill-open-fail-");
  writeFileSync(join(failing, opener), "#!/bin/sh\necho 'xdg-open: no method available for opening' >&2\nexit 3\n");
  chmodSync(join(failing, opener), 0o755);
  for (const [why, path] of [["no opener on PATH", empty], ["an opener that exits non-zero", failing]]) {
    const { session } = newSession(tmp("grill-open-h-"));
    const s = await serveWithOpen(session, path); t.after(s.stop);
    assert.ok(await waitFor(() => /could not open/.test(s.stderr())), `${why}: a note on stderr`);
    assert.match(s.stderr(), new RegExp(`^grill: could not open ${s.ready.url.replace(/[.?/]/g, "\\$&")} automatically; open it by hand\n$`), `${why}: exactly one grill: line, naming the URL`);
    assert.equal(s.child.exitCode, null, `${why}: the server keeps running`);
    assert.equal((await fetch(s.ready.url + "state")).status, 200, `${why}: and keeps serving`);
    await post(s.ready.url, { actions: [{ q: "q1", type: "defer" }] });
    assert.equal(JSON.parse(await s.out.nth(2)).seq, 1, `${why}: stdout untouched`);
  }
});

// ---- rich grill: tldr, impact, breaks, pack (docs/rich-grill-design.md) ----
test("patch: optional tldr, impact, breaks (question and option) and pack; old sessions get none of them", () => {
  const session = seeded({ questions: [qn("q1", 1)] });
  applied(session, { note: "plain" });
  const old = stateOf(session);
  for (const k of ["tldr", "impact", "breaks"]) assert.ok(!(k in old.questions[0]), `no ${k} by default`);
  assert.ok(!("pack" in old));
  applied(session, { pack: "software-product", questions: [
    { id: "q1", tldr: "Alpha wins.", impact: "blocker", breaks: "Queue overflows under load.",
      options: [{ k: "A", text: "Alpha", breaks: "Nothing obvious." }, { k: "B", text: "Beta" }] },
    { id: "q2", round: 1, title: "Low one", rec: { option: "A", why: "w" }, impact: "low", options: [{ k: "A", text: "a" }] },
  ] });
  const st = stateOf(session);
  assert.equal(st.pack, "software-product");
  assert.equal(st.questions[0].tldr, "Alpha wins.");
  assert.equal(st.questions[0].impact, "blocker");
  assert.equal(st.questions[0].breaks, "Queue overflows under load.");
  assert.equal(st.questions[0].options[0].breaks, "Nothing obvious.");
  for (const v of ["blocker", "high", "medium", "low"]) applied(session, { questions: [{ id: "q2", impact: v }] });

  rejected(session, { questions: [{ id: "q1", impact: "critical" }] }, /q1\.impact must be one of blocker\|high\|medium\|low/);
  rejected(session, { questions: [{ id: "q1", impact: "High" }] }, /q1\.impact/);
  rejected(session, { questions: [{ id: "q1", tldr: 3 }] }, /q1\.tldr must be a string/);
  rejected(session, { questions: [{ id: "q1", breaks: ["x"] }] }, /q1\.breaks must be a string/);
  rejected(session, { questions: [{ id: "q1", options: [{ k: "A", text: "Alpha", breaks: {} }] }] }, /q1\.options\[0\]\.breaks must be a string/);
  rejected(session, { pack: 7 }, /pack must be a string/);
  applied(session, { pack: null, questions: [{ id: "q1", impact: null, tldr: null, breaks: null }] });
  const cleared = stateOf(session);
  assert.ok(!("pack" in cleared) && !("impact" in cleared.questions[0]) && !("tldr" in cleared.questions[0]));
});

// ---- rich grill: content blocks, figures, option detail (docs/rich-grill-design.md) ----
const blocksGuide = readFileSync(join(here, "..", "blocks.md"), "utf8");
const blocksExample = readFileSync(join(here, "..", "blocks-example.md"), "utf8");
const parseOr = (t) => { try { return JSON.parse(t); } catch { return null; } };
// Every single-block example in blocks.md: ```json fences that are one block ({"type": …}), plus the
// backticked example in the last cell of each row of the block-types table (`| `name` | … | `{ "type": … }` |`).
const guideBlocks = () => [
  ...[...blocksGuide.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => parseOr(m[1])),
  ...[...blocksGuide.matchAll(/^\|\s*`\w+`\s*\|.*\|\s*`(\{\s*"type"[^`]*\})`\s*\|\s*$/gm)].map((m) => parseOr(m[1])),
].filter((b) => isObjT(b) && typeof b.type === "string");
const isObjT = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
// The worked example: the first ```json fence of blocks-example.md, one whole question.
const workedExample = () => { const m = blocksExample.match(/```json\n([\s\S]*?)```/); assert.ok(m, "blocks-example.md has a ```json fence"); return JSON.parse(m[1]); };
const withBlocks = (blocks, extra = {}) => ({ questions: [{ id: "q1", blocks, ...extra }] });
const threeOpts = [{ k: "A", text: "Alpha" }, { k: "B", text: "Beta" }, { k: "C", text: "Gamma" }];

test("patch: every block example in blocks.md and the worked example pass validation", () => {
  const examples = guideBlocks();
  assert.ok(examples.length >= 13, `found ${examples.length} block examples`);
  const session = seeded({ questions: [qn("q1", 1, { options: threeOpts })] });
  for (const b of examples.filter((x) => x.file === undefined)) applied(session, withBlocks([b]));
  const ex = workedExample();
  applied(session, { questions: [{ ...ex, round: 1 }] });
  const st = stateOf(session).questions.find((q) => q.id === ex.id);
  assert.ok(st.blocks.length >= 1, "the worked example carries blocks");
  assert.deepEqual(st.blocks, ex.blocks, "every block of the worked example is stored as given");
  // What the example teaches: the self-contained card fields, not a block count.
  assert.ok(isObjT(st.context) && Object.keys(st.context).length >= 1, "the example has a question context");
  assert.ok(st.options.length >= 2 && st.options.every((o) => Array.isArray(o.pros) && o.pros.length && Array.isArray(o.cons) && o.cons.length && typeof o.price === "string"), "every option has pros, cons and a price");
  assert.ok(Array.isArray(st.unknowns) && st.unknowns.length >= 1, "the example lists unknowns");
  const nodesOf = (b) => (b.kind === "compare" ? (b.panels || []).flatMap((p) => p.nodes || []) : b.nodes || []);
  assert.ok(st.blocks.some((b) => b.type === "figure" && nodesOf(b).some((n) => typeof n.ref === "string")), "a figure node carries a code ref");
});

test("patch: blocks on a question: types, fields, enums, tones and limits", () => {
  const session = seeded({ questions: [qn("q1", 1)] });
  const ok = [
    { type: "callout", tone: "risk", title: "T", text: "x", fold: true },
    { type: "list", items: ["a", "b"] },
    { type: "list", style: "check", items: ["plain = not done", { text: "t", done: true }, { text: "u" }] },
    { type: "table", columns: ["a", "b"], rows: [["1", "2"]], caption: "c", highlight: 1 },
    { type: "code", lang: "ts", text: "const a = 1;", caption: "c" },
    { type: "quote", text: "q", source: "s", href: "https://example.com/x" },
    { type: "beforeAfter", before: { text: "b" }, after: { title: "After", text: "a" } },
    { type: "metric", items: [{ label: "l", value: "≈ $1", hint: "h", tone: "mixed" }, { label: "n", value: 42 }] },
    { type: "steps", items: [{ title: "one" }, { title: "two", text: "t" }] },
    { type: "scenario", text: "t", outcome: "o", tone: "mixed", title: "s" },
    { type: "patterns", items: [{ name: "n", text: "t", verdict: "avoid", href: "http://example.com" }] },
    { type: "figure", kind: "flow", fold: false, nodes: [{ id: "a", label: "A" }, { id: "b", label: "B", col: 1 }], edges: [{ from: "a", to: "b" }] },
  ];
  applied(session, withBlocks(ok));
  assert.equal(stateOf(session).questions[0].blocks.length, 12);
  applied(session, withBlocks(null));
  assert.ok(!("blocks" in stateOf(session).questions[0]), "null removes blocks");

  const cases = [
    [[...ok, ok[0]], /q1\.blocks has 13 blocks; at most 12/],
    [{ type: "callout" }, /q1\.blocks must be an array of blocks/],
    [[{ type: "chart", data: [] }], /q1\.blocks\[0\]\.type "chart" is not a block type \(allowed: callout, list, table, code, quote, beforeAfter, metric, steps, scenario, patterns, figure\)/],
    [[{ text: "no type" }], /q1\.blocks\[0\]\.type null is not a block type/],
    [["text"], /q1\.blocks\[0\] must be an object/],
    [[{ type: "callout", tone: "danger", text: "x" }], /q1\.blocks\[0\] \(callout\)\.tone must be one of info\|tip\|insight\|warn\|risk/],
    [[{ type: "callout", tone: "info" }], /\(callout\) needs "text"/],
    [[{ type: "callout", tone: "info", text: "   " }], /\(callout\)\.text must be a non-empty string/],
    [[{ type: "callout", tone: "info", text: "x", body: "y" }], /\(callout\): unknown field "body" \(allowed: type, fold, tone, title, text\)/],
    [[{ type: "callout", tone: "info", text: "x", fold: "yes" }], /\(callout\)\.fold must be true or false/],
    [[{ type: "list", style: "dots", items: ["a"] }], /\(list\)\.style must be one of bullet\|numbered\|check/],
    [[{ type: "list", items: [] }], /\(list\)\.items must be an array of 1–20 items/],
    [[{ type: "list", items: [{ text: "a", done: true }] }], /\(list\)\.items\[0\] must be a string \(only check items/],
    [[{ type: "list", style: "check", items: [{ text: "a", done: "no" }] }], /\(list\)\.items\[0\]\.done must be true or false/],
    [[{ type: "table", columns: ["a", "b"], rows: [["1"]] }], /\(table\)\.rows\[0\] must be an array of 2 cells/],
    [[{ type: "table", columns: ["a"], rows: [["1"]], highlight: 1 }], /\(table\)\.highlight must be a column index 0–0/],
    [[{ type: "table", columns: ["a"], rows: [[1]] }], /\(table\)\.rows\[0\]\[0\] must be a string/],
    [[{ type: "code", text: "x", lang: "ts\" onload=\"x" }], /\(code\)\.lang must be a short language name/],
    [[{ type: "quote", text: "q", href: "javascript:alert(1)" }], /\(quote\)\.href must be an http\(s\) URL/],
    [[{ type: "beforeAfter", before: { text: "b" } }], /\(beforeAfter\) needs "after"/],
    [[{ type: "beforeAfter", before: "b", after: { text: "a" } }], /\(beforeAfter\)\.before must be an object/],
    [[{ type: "metric", items: [{ label: "l", value: "v", tone: "great" }] }], /\(metric\)\.items\[0\]\.tone must be one of good\|mixed\|poor\|neutral/],
    [[{ type: "metric", items: [{ label: "l" }] }], /\(metric\)\.items\[0\] needs "value"/],
    [[{ type: "steps", items: [{ text: "no title" }] }], /\(steps\)\.items\[0\] needs "title"/],
    [[{ type: "scenario", text: "t", tone: "risk" }], /\(scenario\)\.tone must be one of good\|mixed\|poor\|neutral/],
    [[{ type: "patterns", items: [{ name: "n", text: "t", verdict: "maybe" }] }], /\(patterns\)\.items\[0\]\.verdict must be one of use\|consider\|avoid/],
    [[{ type: "patterns", items: [{ name: "n", text: "t", verdict: "use", href: "/local" }] }], /\(patterns\)\.items\[0\]\.href must be an http\(s\) URL/],
  ];
  for (const [blocks, re] of cases) rejected(session, withBlocks(blocks), re);
});

test("patch: figure blocks go through validateFigure without type/fold; compare panels name real options", () => {
  const session = seeded({ questions: [qn("q1", 1)] });
  const panel = (option) => ({ option, title: `Panel ${option}`, nodes: [{ id: "a", label: "A" }] });
  applied(session, withBlocks([{ type: "figure", kind: "compare", fold: true, panels: [panel("A"), panel("B")] }]));
  applied(session, withBlocks([{ type: "figure", kind: "sequence", actors: [{ id: "u", label: "U" }, { id: "s", label: "S" }], steps: [{ from: "u", to: "s", label: "go" }] }]));
  rejected(session, withBlocks([{ type: "figure", kind: "compare", panels: [panel("A"), panel("Z")] }]), /q1\.blocks\[0\] \(figure\)\.panels\[1\]\.option "Z" is not an option of this question \(options: A, B\)/);
  rejected(session, withBlocks([{ type: "figure", kind: "flow", nodes: [{ id: "a", label: "A" }], edges: [{ from: "a", to: "b" }] }]), /\(figure\): edges\[0\]\.to: unknown node id "b"/);
  rejected(session, withBlocks([{ type: "figure", kind: "pie" }]), /\(figure\): figure\.kind: must be one of flow\|compare\|sequence\|file/);
  rejected(session, withBlocks([{ type: "figure", kind: "flow", nodes: [{ id: "a", label: "A" }], extra: 1 }]), /\(figure\): figure: unknown field "extra"/);
});

test("patch: a file figure must match the name rule, exist in the session's figures/ folder and be ≤ 200 KB", () => {
  const session = seeded({ questions: [qn("q1", 1)] });
  const fig = (file) => withBlocks([{ type: "figure", file, caption: "c" }]);
  const refuse = (body, re) => { const r = patch(session, body); assert.notEqual(r.code, 0, JSON.stringify(body)); assert.match(r.err, re); };
  refuse(fig("figures/../state.json"), /file: must match/);
  refuse(fig("figures/Q3.svg"), /file: must match/);
  refuse(fig("figures/q3.svg"), /\(figure\)\.file figures\/q3\.svg does not exist in the session folder/);
  mkdirSync(join(session, "figures"));
  writeFileSync(join(session, "figures", "q3.svg"), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  applied(session, fig("figures/q3.svg"));
  writeFileSync(join(session, "figures", "big.svg"), "x".repeat(200 * 1024 + 1));
  refuse(fig("figures/big.svg"), /\(figure\)\.file figures\/big\.svg is 201 KB; at most 200 KB/);
  symlinkSync(join(session, "state.json"), join(session, "figures", "link.svg"));
  refuse(fig("figures/link.svg"), /must be a regular file inside the session's figures\/ folder/);
  // A later patch that does not touch q1 is not failed by a file removed in the meantime.
  // Nor is a patch that names q1 without giving blocks (finding 7): only the blocks a patch gives are checked.
  rmSync(join(session, "figures", "q3.svg"));
  applied(session, { note: "unrelated" });
  applied(session, { questions: [{ id: "q1", title: "touched" }] });
  applied(session, { questions: [{ id: "q1", blocksAppend: [{ type: "callout", tone: "tip", text: "more" }] }] });
  refuse({ questions: [{ id: "q1", blocksAppend: [{ type: "figure", file: "figures/q3.svg" }] }] }, /\.blocks\[2\] \(figure\)\.file figures\/q3\.svg does not exist/);
  refuse({ questions: [{ id: "q1", blocks: stateOf(session).questions[0].blocks }] }, /\.blocks\[0\] \(figure\)\.file figures\/q3\.svg does not exist/);
  // A file figure on a thread message is checked when the message is appended, never after.
  refuse({ questions: [{ id: "q1", thread: [{ who: "agent", text: "x", blocks: [{ type: "figure", file: "figures/q3.svg" }] }] }] }, /thread\[0\]\.blocks\[0\] \(figure\)\.file figures\/q3\.svg does not exist/);
});

test("patch: agent thread messages carry up to 4 blocks; user messages carry none", () => {
  const session = seeded({ questions: [qn("q1", 1)] });
  const callout = { type: "callout", tone: "tip", text: "t" };
  applied(session, { questions: [{ id: "q1", thread: [{ who: "agent", text: "see", blocks: [callout, { type: "code", text: "x" }] }] }] });
  assert.equal(stateOf(session).questions[0].thread[0].blocks.length, 2);
  rejected(session, { questions: [{ id: "q1", thread: [{ who: "agent", text: "x", blocks: [callout, callout, callout, callout, callout] }] }] }, /q1\.thread\[1\]\.blocks has 5 blocks; at most 4/);
  rejected(session, { questions: [{ id: "q1", thread: [{ who: "user", text: "x", blocks: [callout] }] }] }, /q1\.thread\[1\]\.blocks: only agent messages carry blocks/);
  rejected(session, { questions: [{ id: "q1", thread: [{ who: "agent", text: "x", blocks: [{ type: "video" }] }] }] }, /q1\.thread\[1\]\.blocks\[0\]\.type "video" is not a block type/);
});

test("patch: option detail is a string of at most 2000 chars; tldr ≤ 200 and breaks ≤ 240", () => {
  const session = seeded({ questions: [qn("q1", 1)] });
  applied(session, { questions: [{ id: "q1", options: [{ k: "A", text: "Alpha", detail: "- one\n- two" }, { k: "B", text: "Beta" }] }] });
  assert.equal(stateOf(session).questions[0].options[0].detail, "- one\n- two");
  rejected(session, { questions: [{ id: "q1", options: [{ k: "A", text: "Alpha", detail: "x".repeat(2001) }] }] }, /q1\.options\[0\]\.detail must be a string of at most 2000 chars/);
  rejected(session, { questions: [{ id: "q1", options: [{ k: "A", text: "Alpha", detail: ["x"] }] }] }, /q1\.options\[0\]\.detail/);
  rejected(session, { questions: [{ id: "q1", tldr: "x".repeat(201) }] }, /q1\.tldr is 201 chars; at most 200/);
  rejected(session, { questions: [{ id: "q1", breaks: "x".repeat(241) }] }, /q1\.breaks is 241 chars; at most 240/);
  rejected(session, { questions: [{ id: "q1", options: [{ k: "A", text: "Alpha", breaks: "x".repeat(241) }] }] }, /q1\.options\[0\]\.breaks must be a string of at most 240/);
});

// ---- rich grill: recHistory, refs, /ref, /figure, figure export (docs/rich-grill-design.md) ----
test("patch: changing the recommended key(s) or rec.text needs rec.changed; the server keeps the old rec in recHistory", () => {
  const session = seeded({ questions: [qn("q1", 1, { options: threeOpts }), qn("q2", 1, { multi: true, options: threeOpts, rec: { options: ["A", "B"], why: "both" } }), qn("q3", 1, { options: [], rec: { text: "Use UTC", why: "simple" } })] });
  // A same-key rewrite of the why creates no history and may omit changed; a given changed stays on rec.
  applied(session, { questions: [{ id: "q1", rec: { option: "A", why: "Alpha is simpler, still." } }] });
  applied(session, { questions: [{ id: "q1", rec: { option: "A", why: "Reworded.", changed: "Only the wording." } }] });
  let q1 = stateOf(session).questions[0];
  assert.ok(!("recHistory" in q1), "no history for a same-key rewrite");
  assert.equal(q1.rec.changed, "Only the wording.");
  // A key change without (or with a blank) changed is rejected with one line.
  rejected(session, { questions: [{ id: "q1", rec: { option: "B", why: "Beta." } }] }, /q1\.rec changes the recommendation \(A → B\), so it needs rec\.changed/);
  rejected(session, { questions: [{ id: "q1", rec: { option: "B", why: "Beta.", changed: "   " } }] }, /needs rec\.changed/);
  rejected(session, { questions: [{ id: "q1", rec: { option: "B", why: "Beta.", changed: 3 } }] }, /needs rec\.changed/);
  const t1 = Date.now();
  applied(session, { questions: [{ id: "q1", rec: { option: "B", why: "Beta scales.", changed: "Q2 picked Postgres." } }] });
  q1 = stateOf(session).questions[0];
  assert.deepEqual(q1.rec, { option: "B", why: "Beta scales.", changed: "Q2 picked Postgres." });
  assert.equal(q1.recHistory.length, 1);
  const [h] = q1.recHistory;
  assert.deepEqual({ ...h, at: "x" }, { option: "A", why: "Reworded.", at: "x", replacedBecause: "Q2 picked Postgres." });
  stampedBetween(h.at, t1, Date.now(), "recHistory[0].at");
  // A multi rec compares as a set; the text of a text rec is its key.
  applied(session, { questions: [{ id: "q2", rec: { options: ["B", "A"], why: "same set" } }] });
  assert.ok(!("recHistory" in stateOf(session).questions[1]));
  rejected(session, { questions: [{ id: "q2", rec: { options: ["A", "C"], why: "w" } }] }, /q2\.rec changes the recommendation \(B \+ A → A \+ C\)/);
  applied(session, { questions: [{ id: "q2", rec: { options: ["A", "C"], why: "w", changed: "C is cheaper." } }] });
  assert.deepEqual(stateOf(session).questions[1].recHistory.map((x) => x.options), [["B", "A"]], "the replaced rec as it was");
  rejected(session, { questions: [{ id: "q3", rec: { text: "Use local time", why: "w" } }] }, /q3\.rec changes the recommendation \("Use UTC" → "Use local time"\)/);
  applied(session, { questions: [{ id: "q3", rec: { text: "Use local time", why: "w", changed: "Users are all in one zone." } }] });
  assert.equal(stateOf(session).questions[2].recHistory[0].text, "Use UTC");
  // The agent never writes recHistory, not even to clear it, and not on a new question.
  rejected(session, { questions: [{ id: "q1", recHistory: [] }] }, /q1\.recHistory is kept by the server/);
  rejected(session, { questions: [{ id: "q1", recHistory: null }] }, /q1\.recHistory is kept by the server/);
  rejected(session, { questions: [{ id: "q9", round: 1, title: "New", rec: { option: "A", why: "w" }, recHistory: [] }] }, /q9\.recHistory is kept by the server/);
  rejected(session, { questions: [{ id: "q1", rec: { option: "B", why: "w", changed: "x".repeat(301) } }] }, /q1\.rec\.changed must be a string of at most 300 chars/);
  // Capped at 10, newest last.
  for (let i = 0; i < 12; i++) applied(session, { questions: [{ id: "q1", rec: { option: i % 2 ? "B" : "C", why: `w${i}`, changed: `c${i}` } }] });
  const hist = stateOf(session).questions[0].recHistory;
  assert.equal(hist.length, 10);
  assert.equal(hist[9].replacedBecause, "c11");
  assert.equal(hist[9].why, "w10");
  assert.equal(hist[0].replacedBecause, "c2");
});

test("patch: refs on a question (≤ 12) and on agent thread messages (≤ 6): code and web kinds", () => {
  const session = seeded({ questions: [qn("q1", 1)] });
  const code = { kind: "code", path: "src/queue.ts", line: 42, end: 60, note: "the retry loop" };
  const web = { kind: "web", href: "https://example.com/fair-queues", title: "Fair queues", note: "prior art" };
  applied(session, { questions: [{ id: "q1", refs: [code, web, { kind: "code", path: "README.md", line: 1 }, { kind: "web", href: "http://example.org" }] }] });
  assert.equal(stateOf(session).questions[0].refs.length, 4);
  applied(session, { questions: [{ id: "q1", thread: [{ who: "agent", text: "see", refs: [code, web] }] }] });
  const at = (refs) => ({ questions: [{ id: "q1", refs }] });
  const cases = [
    [at(Array(13).fill(code)), /q1\.refs has 13 refs; at most 12/],
    [at(code), /q1\.refs must be an array of refs/],
    [at([{ kind: "file", path: "a" }]), /q1\.refs\[0\]\.kind must be code\|web/],
    [at([{ ...code, lines: 3 }]), /q1\.refs\[0\] \(code\): unknown field "lines"/],
    [at([{ ...web, path: "x" }]), /q1\.refs\[0\] \(web\): unknown field "path"/],
    [at([{ kind: "code", path: "/etc/passwd", line: 1 }]), /q1\.refs\[0\]\.path must be a file path relative to the project root/],
    [at([{ kind: "code", path: "../up.txt", line: 1 }]), /\.path must be a file path relative/],
    [at([{ kind: "code", path: "a/./b", line: 1 }]), /\.path must be a file path relative/],
    [at([{ kind: "code", path: "src/a.ts", line: 0 }]), /q1\.refs\[0\]\.line must be a whole number ≥ 1/],
    [at([{ kind: "code", path: "src/a.ts", line: 1.5 }]), /\.line must be a whole number/],
    [at([{ kind: "code", path: "src/a.ts", line: 10, end: 9 }]), /q1\.refs\[0\]\.end must be a whole number from line \(10\) to line \+ 200/],
    [at([{ kind: "code", path: "src/a.ts", line: 10, end: 211 }]), /\.end must be a whole number from line/],
    [at([{ kind: "web", href: "javascript:alert(1)" }]), /q1\.refs\[0\]\.href must be an http\(s\) URL/],
    [at([{ kind: "web", href: "ftp://x.org/a" }]), /\.href must be an http\(s\) URL/],
    [at([{ ...web, title: "" }]), /q1\.refs\[0\]\.title must be a non-empty string/],
    [at([{ ...code, note: "x".repeat(301) }]), /\.note must be a non-empty string of at most 300/],
    [{ questions: [{ id: "q1", thread: [{ who: "agent", text: "x", refs: Array(7).fill(web) }] }] }, /q1\.thread\[1\]\.refs has 7 refs; at most 6/],
    [{ questions: [{ id: "q1", thread: [{ who: "user", text: "x", refs: [web] }] }] }, /q1\.thread\[1\]\.refs: only agent messages carry refs/],
  ];
  for (const [body, re] of cases) rejected(session, body, re);
});

// A project folder with every kind of file /ref must refuse, and a session whose project is it.
function refProject() {
  const project = realpathSync(tmp("grill-ref-proj-"));
  const outside = realpathSync(tmp("grill-ref-out-"));
  mkdirSync(join(project, "src"));
  writeFileSync(join(project, "src", "long.ts"), Array.from({ length: 300 }, (_, i) => `line ${i + 1}`).join("\n") + "\n");
  writeFileSync(join(project, "src", "crlf.txt"), "one\r\ntwo\r\nthree\r\n");
  writeFileSync(join(project, ".env"), "SECRET=1\n");
  writeFileSync(join(project, ".env.local"), "SECRET=2\n");
  writeFileSync(join(project, "server.pem"), "pem\n");
  writeFileSync(join(project, "tls.key"), "key\n");
  writeFileSync(join(project, "id_rsa"), "rsa\n");
  writeFileSync(join(project, "id_rsa.pub"), "rsa pub\n");
  mkdirSync(join(project, ".git")); writeFileSync(join(project, ".git", "config"), "[core]\n");
  mkdirSync(join(project, "node_modules", "x"), { recursive: true }); writeFileSync(join(project, "node_modules", "x", "index.js"), "x\n");
  writeFileSync(join(project, "logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1, 2, 3]));
  writeFileSync(join(project, "big.txt"), "a\n".repeat(600 * 1024));
  writeFileSync(join(outside, "secret.txt"), "outside\n");
  symlinkSync(join(outside, "secret.txt"), join(project, "src", "escape.txt"));
  symlinkSync(outside, join(project, "outdir"));
  symlinkSync(join(project, ".env"), join(project, "src", "notes.txt"));
  symlinkSync(join(project, "src", "long.ts"), join(project, "src", "alias.ts"));
  // Finding 2: case and trailing-dot variants, more secret names, a symlinked folder into .git, a hard link.
  for (const f of [".ENV", "Server.PEM", "prod.env", "a.p12", "b.pfx", "c.jks", "d.keystore", ".npmrc", ".netrc", ".git-credentials", ".pypirc",
    "credentials.json", "terraform.tfstate", "terraform.tfstate.backup", "secrets.yaml", "id_ed25519"]) writeFileSync(join(project, f), "s\n");
  mkdirSync(join(project, ".ssh")); writeFileSync(join(project, ".ssh", "config"), "s\n");
  mkdirSync(join(project, ".aws")); writeFileSync(join(project, ".aws", "config"), "s\n");
  mkdirSync(join(project, ".gnupg")); writeFileSync(join(project, ".gnupg", "pubring.kbx"), "s\n");
  mkdirSync(join(project, "Secrets")); writeFileSync(join(project, "Secrets", "db.txt"), "s\n");
  symlinkSync(join(project, ".git"), join(project, "src", "gitlink"));
  writeFileSync(join(outside, "hard-secret.txt"), "hard\n");
  linkSync(join(outside, "hard-secret.txt"), join(project, "src", "hard.txt"));
  writeFileSync(join(project, "src", "unlisted.ts"), "not cited\n");
  const { session } = newSession(project, "Refs");
  // /ref serves only paths the state cites (finding 1): cite every path the tests ask for, once as
  // a code ref and the rest as [[path:line]] chips in different text fields.
  const cited = REF_CASES.map(([qs]) => new URLSearchParams(qs).get("path")).filter((x) => x && !x.includes("..") && !x.startsWith("/") && x !== "src/unlisted.ts");
  const chips = (list) => list.map((x) => `[[${x}:1]]`).join(" ");
  const half = Math.ceil(cited.length / 2);
  applied(session, { questions: [{ id: "q1", round: 1, title: "Refs", body: chips(cited.slice(0, half)), rec: { option: "A", why: "w" },
    refs: [{ kind: "code", path: "src/long.ts", line: 1 }], options: [{ k: "A", text: "a", detail: chips(cited.slice(half, half + 5)) }],
    blocks: [{ type: "callout", tone: "info", text: chips(cited.slice(half + 5, half + 10)) }],
    thread: [{ who: "agent", text: chips(cited.slice(half + 10)), refs: [{ kind: "code", path: "src/crlf.txt", line: 1 }] }] }] });
  return { project, session };
}
// Every refusal GET /ref must make: query, status, error. A path is taken from the query itself.
const REF_CASES = [
  ["path=src/long.ts&line=1", 200, null], ["path=src/crlf.txt&line=1", 200, null], ["path=src/alias.ts&line=1", 200, null],
  ["path=src/missing.ts&line=1", 404, /^not found/],
  ["path=src&line=1", 404, /not a file/],
  ["path=src/long.ts&line=301", 416, /line 301 is past the end of the file \(300 lines\)/],
  ["path=src/long.ts", 400, /line must be/],
  ["path=src/long.ts&line=0", 400, /line must be/],
  ["path=src/long.ts&line=5&end=4", 400, /end must be/],
  ["path=src/long.ts&line=5&end=206", 400, /end must be/],
  ["path=../etc/passwd&line=1", 400, /path must be/],
  ["path=%2Fetc%2Fpasswd&line=1", 400, /path must be/],
  ["path=src/escape.txt&line=1", 403, /^outside the project$/],
  ["path=outdir/secret.txt&line=1", 403, /^outside the project$/],
  ["path=src/unlisted.ts&line=1", 403, /^not referenced$/],
  ["path=.env&line=1", 403, /^denied/],
  ["path=.env.local&line=1", 403, /^denied/],
  ["path=src/notes.txt&line=1", 403, /^denied/],
  ["path=server.pem&line=1", 403, /^denied/],
  ["path=tls.key&line=1", 403, /^denied/],
  ["path=id_rsa&line=1", 403, /^denied/],
  ["path=id_rsa.pub&line=1", 403, /^denied/],
  ["path=.git/config&line=1", 403, /^denied/],
  ["path=node_modules/x/index.js&line=1", 403, /^denied/],
  ...[".ENV", ".env.", "Server.PEM", "server.pem.", "prod.env", "a.p12", "b.pfx", "c.jks", "d.keystore", ".npmrc", ".netrc", ".git-credentials", ".pypirc",
    "credentials.json", "terraform.tfstate", "terraform.tfstate.backup", "secrets.yaml", "id_ed25519", ".ssh/config", ".aws/config", ".gnupg/pubring.kbx",
    "Secrets/db.txt", ".GIT/config", ".git./config", "NODE_MODULES/x/index.js", "src/gitlink/config"].map((f) => [`path=${f}&line=1`, 403, /^denied/]),
  ["path=src/hard.txt&line=1", 403, /^denied: a hard-linked file/],
  ["path=logo.png&line=1", 415, /^binary file$/],
  ["path=big.txt&line=1", 413, /too large \(over 1 MB\)/],
];

test("GET /ref: a snippet of a project file, with default context, ranges, the 80-line cap and every security rule", async (t) => {
  const { project, session } = refProject();
  assert.equal(stateOf(session).project, project);
  const s = await startServe(session); t.after(s.stop);
  const ref = async (qs) => { const r = await fetch(s.ready.url + "ref?" + qs); return { status: r.status, type: r.headers.get("content-type"), body: await r.json() }; };

  let r = await ref("path=src/long.ts&line=42");
  assert.equal(r.status, 200); assert.equal(r.type, "application/json");
  assert.deepEqual({ ...r.body, lines: r.body.lines.length }, { path: "src/long.ts", start: 36, end: 48, line: 42, last: 42, total: 300, lines: 13 }, "± 6 lines around line");
  assert.equal(r.body.lines[6], "line 42");
  r = await ref("path=src/long.ts&line=2");
  assert.equal(r.body.start, 1, "context clips at the top"); assert.equal(r.body.end, 8);
  r = await ref("path=src/long.ts&line=299");
  assert.equal(r.body.end, 300, "context clips at the bottom; the trailing newline is not a line");
  r = await ref("path=src/long.ts&line=40&end=52");
  assert.deepEqual([r.body.start, r.body.end, r.body.line, r.body.last], [37, 55, 40, 52], "a range keeps a little context");
  r = await ref("path=src/long.ts&line=10&end=200");
  assert.deepEqual([r.body.start, r.body.end, r.body.lines.length], [10, 89, 80], "at most 80 lines");
  r = await ref("path=src/crlf.txt&line=2");
  assert.deepEqual(r.body.lines, ["one", "two", "three"], "CRLF lines");
  r = await ref("path=src/alias.ts&line=3");
  assert.equal(r.status, 200, "a symlink that stays inside the project is fine");

  const refused = REF_CASES.filter(([, status]) => status !== 200);
  for (const [q] of REF_CASES.filter(([, status]) => status === 200)) assert.equal((await ref(q)).status, 200, q);
  const refusedOld = [
    ["path=src/missing.ts&line=1", 404, /^not found/],
    ["path=src&line=1", 404, /not a file/],
    ["path=src/long.ts&line=301", 416, /line 301 is past the end of the file \(300 lines\)/],
    ["path=src/long.ts", 400, /line must be/],
    ["path=src/long.ts&line=0", 400, /line must be/],
    ["path=src/long.ts&line=5&end=4", 400, /end must be/],
    ["path=src/long.ts&line=5&end=206", 400, /end must be/],
    ["path=../etc/passwd&line=1", 400, /path must be/],
    ["path=%2Fetc%2Fpasswd&line=1", 400, /path must be/],
    ["path=src/escape.txt&line=1", 403, /^outside the project$/],
    ["path=outdir/secret.txt&line=1", 403, /^outside the project$/],
    ["path=.env&line=1", 403, /^denied/],
    ["path=.env.local&line=1", 403, /^denied/],
    ["path=src/notes.txt&line=1", 403, /^denied/],
    ["path=server.pem&line=1", 403, /^denied/],
    ["path=tls.key&line=1", 403, /^denied/],
    ["path=id_rsa&line=1", 403, /^denied/],
    ["path=id_rsa.pub&line=1", 403, /^denied/],
    ["path=.git/config&line=1", 403, /^denied/],
    ["path=node_modules/x/index.js&line=1", 403, /^denied/],
    ["path=logo.png&line=1", 415, /^binary file$/],
    ["path=big.txt&line=1", 413, /too large \(over 1 MB\)/],
  ];
  assert.ok(refusedOld.every(([q]) => refused.some(([r]) => r === q)), "every earlier refusal is still in REF_CASES");
  for (const [q, status, re] of refused) {
    const x = await ref(q);
    assert.equal(x.status, status, `${q}: ${JSON.stringify(x.body)}`);
    assert.match(x.body.error, re, q);
    assert.ok(!("lines" in x.body), `${q}: no content`);
  }
  // The project root comes from state.json: a session without one serves nothing.
  const st = stateOf(session); delete st.project; writeFileSync(join(session, "state.json"), JSON.stringify(st));
  assert.equal((await ref("path=src/long.ts&line=1")).status, 404);
});

test("GET /figure: a session figures/<name>.svg as an image with a locked-down CSP; everything else refused", async (t) => {
  const { session } = newSession(tmp("grill-fig-"));
  mkdirSync(join(session, "figures"));
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>';
  writeFileSync(join(session, "figures", "q3-flow.svg"), svg);
  writeFileSync(join(session, "figures", "big.svg"), "x".repeat(200 * 1024 + 1));
  symlinkSync(join(session, "state.json"), join(session, "figures", "link.svg"));
  mkdirSync(join(session, "figures", "dir.svg"));
  const s = await startServe(session); t.after(s.stop);
  const get = (f) => fetch(s.ready.url + "figure?f=" + encodeURIComponent(f));
  const r = await get("figures/q3-flow.svg");
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "image/svg+xml");
  assert.equal(r.headers.get("content-security-policy"), "default-src 'none'; style-src 'unsafe-inline'");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.equal(await r.text(), svg);
  for (const [f, status] of [["figures/missing.svg", 404], ["figures/big.svg", 413], ["figures/link.svg", 403], ["figures/dir.svg", 403],
    ["figures/../state.json", 400], ["state.json", 400], ["figures/Q3.svg", 400], ["figures/a.svg.html", 400], ["figures/sub/a.svg", 400], ["q3-flow.svg", 400]]) {
    const x = await get(f);
    assert.equal(x.status, status, f);
    assert.equal(x.headers.get("content-type"), "application/json", f);
  }
  assert.equal((await fetch(s.ready.url + "figure")).status, 400, "no f");
});

test("serve --lan: /ref and /figure sit behind the LAN token like every other path", async (t) => {
  const lanIps = Object.values(networkInterfaces()).flat().filter((a) => a && a.family === "IPv4" && !a.internal);
  if (!lanIps.length) { t.skip("no LAN IPv4 interface on this machine"); return; }
  const { session } = refProject();
  mkdirSync(join(session, "figures")); writeFileSync(join(session, "figures", "a.svg"), "<svg/>");
  const s = await startServe(session, ["--lan"]); t.after(s.stop);
  const token = new URL(s.ready.lanUrl).searchParams.get("t");
  const lanBase = s.ready.lanUrl.replace(/\/\?t=.*$/, "/");
  for (const p of ["ref?path=src/long.ts&line=1", "figure?f=figures%2Fa.svg"]) {
    assert.equal((await fetch(lanBase + p)).status, 403, `${p} without the token`);
    assert.equal((await fetch(lanBase + p + "&t=wrong")).status, 403, `${p} with a wrong token`);
    assert.equal((await fetch(lanBase + p + "&t=" + token)).status, 200, `${p} with the token`);
  }
});

test("figure: exports a question's Nth figure block as a light-theme SVG, copies a file figure, and says what is missing", () => {
  const flow = { type: "figure", kind: "flow", caption: "Path", fold: false, nodes: [{ id: "a", label: "Upload" }, { id: "b", label: "Index", col: 1, tone: "accent" }], edges: [{ from: "a", to: "b" }] };
  const seq = { type: "figure", kind: "sequence", actors: [{ id: "u", label: "User" }, { id: "s", label: "Server" }], steps: [{ from: "u", to: "s", label: "ask" }] };
  const session = seeded({ questions: [qn("q1", 1, { blocks: [{ type: "callout", tone: "info", text: "x" }, flow, seq, { type: "figure", file: "figures/q1-states.svg" }] }), qn("q2", 1)] });
  mkdirSync(join(session, "figures")); writeFileSync(join(session, "figures", "q1-states.svg"), "<svg id='file'/>");
  const outDir = tmp("grill-fig-out-");
  const fig = (args) => spawnSync(process.execPath, [SERVER, "figure", "--session", session, ...args], { env, encoding: "utf8" });
  let r = fig(["--q", "q1", "--out", join(outDir, "nested", "first.svg")]);
  assert.equal(r.status, 0, r.stderr);
  const line = JSON.parse(r.stdout);
  assert.deepEqual({ ...line, bytes: 0 }, { ok: true, out: join(outDir, "nested", "first.svg"), q: "q1", index: 1, kind: "flow", bytes: 0 });
  const svg = readFileSync(join(outDir, "nested", "first.svg"), "utf8");
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.ok(!svg.includes("var(--"), "light palette: fixed colours, no CSS variables");
  assert.match(svg, /Upload/);
  r = fig(["--q", "q1", "--index", "2", "--out", join(outDir, "seq.svg")]);
  assert.equal(r.status, 0, r.stderr); assert.equal(JSON.parse(r.stdout).kind, "sequence");
  assert.match(readFileSync(join(outDir, "seq.svg"), "utf8"), /Server/);
  r = fig(["--q", "q1", "--index", "3", "--out", join(outDir, "file.svg")]);
  assert.equal(r.status, 0, r.stderr); assert.equal(readFileSync(join(outDir, "file.svg"), "utf8"), "<svg id='file'/>", "a file figure is copied");
  const refuse = (args, re) => { const x = fig(args); assert.equal(x.status, 2, args.join(" ")); assert.equal(x.stdout, ""); assert.match(x.stderr, re); };
  refuse(["--q", "q9", "--out", join(outDir, "x.svg")], /^grill: no question "q9" in state\.json \(ids: q1, q2\)\n$/);
  refuse(["--q", "q2", "--out", join(outDir, "x.svg")], /^grill: question q2 has no figure block\n$/);
  refuse(["--q", "q1", "--index", "4", "--out", join(outDir, "x.svg")], /--index must be 1–3: question q1 has 3 figure blocks/);
  refuse(["--q", "q1", "--index", "0", "--out", join(outDir, "x.svg")], /--index must be 1–3/);
  refuse(["--q", "q1"], /--out <path\.svg> is required/);
  refuse(["--out", join(outDir, "x.svg")], /--q <question id> is required/);
  rmSync(join(session, "figures", "q1-states.svg"));
  refuse(["--q", "q1", "--index", "3", "--out", join(outDir, "gone.svg")], /figure 3 of q1: no figure figures\/q1-states\.svg/);
  const usage = spawnSync(process.execPath, [SERVER, "nope"], { env, encoding: "utf8" }).stderr;
  assert.match(usage, /figure/, "the usage line names figure");
});

// ---- review fixes (security/correctness review of feat/rich-grill) ----
test("patch: project, created (and key, id) are set by new and never changed by a patch", () => {
  const session = seeded({ questions: [qn("q1", 1)] });
  const st = stateOf(session);
  for (const body of [{ project: "/" }, { project: null }, { project: 1 }, { created: "2020-01-01T00:00:00.000Z" }, { created: null }, { key: "x" }, { id: "y" }]) {
    const k = Object.keys(body)[0];
    rejected(session, body, new RegExp(`${k} is set by \`new\` and cannot be changed by a patch`));
  }
  applied(session, { project: st.project, created: st.created, note: "same values pass" });
  assert.equal(stateOf(session).project, st.project);
});

test("GET /ref: a tampered project root or an uncited path serves nothing", async (t) => {
  const { project, session } = refProject();
  const s = await startServe(session); t.after(s.stop);
  const ref = async (q) => { const r = await fetch(s.ready.url + "ref?" + q); return { status: r.status, body: await r.json() }; };
  // The attack from the review: point project at / and read /etc/passwd. patch refuses the first step.
  rejected(session, { project: "/" }, /project is set by `new`/);
  assert.deepEqual(await ref("path=etc/passwd&line=1"), { status: 403, body: { error: "not referenced" } });
  // Even citing it does not help: project still names the real root, where etc/passwd does not exist.
  applied(session, { questions: [{ id: "q1", refsAppend: [{ kind: "code", path: "etc/passwd", line: 1 }] }] });
  assert.equal((await ref("path=etc/passwd&line=1")).status, 404);
  // A path is allowed from the moment the state cites it, and no longer once it does not.
  assert.equal((await ref("path=src/unlisted.ts&line=1")).status, 403);
  applied(session, { questions: [{ id: "q1", thread: [{ who: "agent", text: "see [[src/unlisted.ts:1]]" }] }] });
  assert.equal((await ref("path=src/unlisted.ts&line=1")).status, 200);
  assert.equal(stateOf(session).project, project);
});

test("patch: a compare figure in an old thread message never locks the option letters; a new one must name them", () => {
  const panel = (option) => ({ option, title: `Panel ${option}`, nodes: [{ id: "a", label: "A" }] });
  const cmp = (a, b) => ({ type: "figure", kind: "compare", panels: [panel(a), panel(b)] });
  const session = seeded({ questions: [qn("q1", 1)] });
  applied(session, { questions: [{ id: "q1", thread: [{ who: "agent", text: "two shapes", blocks: [cmp("A", "B")] }] }] });
  // Renaming the options used to fail forever: the thread is append-only.
  applied(session, { questions: [{ id: "q1", options: [{ k: "C", text: "Gamma" }, { k: "D", text: "Delta" }], rec: { option: "C", why: "w", changed: "New framing." } }] });
  applied(session, { questions: [{ id: "q1", thread: [{ who: "user", text: "ok" }] }] });
  rejected(session, { questions: [{ id: "q1", thread: [{ who: "agent", text: "x", blocks: [cmp("A", "C")] }] }] }, /q1\.thread\[2\]\.blocks\[0\] \(figure\)\.panels\[0\]\.option "A" is not an option of this question \(options: C, D\)/);
  applied(session, { questions: [{ id: "q1", thread: [{ who: "agent", text: "x", blocks: [cmp("C", "D")] }] }] });
  // On the question itself blocks stay checked against the current letters.
  rejected(session, withBlocks([cmp("A", "B")]), /q1\.blocks\[0\] \(figure\)\.panels\[0\]\.option "A"/);
});

test("patch: blocksAppend and refsAppend append (validated, same limits), are never stored, and do not combine with blocks/refs", () => {
  const session = seeded({ questions: [qn("q1", 1)] });
  const c = (text) => ({ type: "callout", tone: "info", text });
  const code = (line) => ({ kind: "code", path: "src/a.ts", line });
  applied(session, { questions: [{ id: "q1", blocksAppend: [c("one")], refsAppend: [code(1)] }] });
  applied(session, { questions: [{ id: "q1", blocksAppend: [c("two"), c("three")], refsAppend: [code(2)] }] });
  let q = stateOf(session).questions[0];
  assert.deepEqual(q.blocks.map((b) => b.text), ["one", "two", "three"]);
  assert.deepEqual(q.refs.map((r) => r.line), [1, 2]);
  assert.ok(!("blocksAppend" in q) && !("refsAppend" in q), "the append keys are never stored");
  applied(session, { questions: [{ id: "q9", round: 1, title: "New", rec: { text: "t", why: "w" }, blocksAppend: [c("first")] }] });
  assert.deepEqual(stateOf(session).questions[1].blocks.map((b) => b.text), ["first"], "a new question starts from nothing");
  rejected(session, { questions: [{ id: "q1", blocks: [c("x")], blocksAppend: [c("y")] }] }, /q1: give blocks \(replace\) or blocksAppend \(append\), not both/);
  rejected(session, { questions: [{ id: "q1", refs: [code(1)], refsAppend: [code(2)] }] }, /q1: give refs \(replace\) or refsAppend \(append\), not both/);
  rejected(session, { questions: [{ id: "q1", blocksAppend: c("x") }] }, /q1\.blocksAppend must be an array/);
  rejected(session, { questions: [{ id: "q1", blocksAppend: Array(10).fill(c("x")) }] }, /q1\.blocks has 13 blocks; at most 12/);
  rejected(session, { questions: [{ id: "q1", refsAppend: Array(11).fill(code(3)) }] }, /q1\.refs has 13 refs; at most 12/);
  rejected(session, { questions: [{ id: "q1", blocksAppend: [{ type: "video" }] }] }, /q1\.blocks\[3\]\.type "video" is not a block type/);
  q = stateOf(session).questions[0];
  assert.equal(q.blocks.length, 3);
});

test("patch: a rec move must not reuse the previous rec.changed", () => {
  const session = seeded({ questions: [qn("q1", 1, { options: threeOpts })] });
  applied(session, { questions: [{ id: "q1", rec: { option: "B", why: "w", changed: "Q2 picked Postgres." } }] });
  rejected(session, { questions: [{ id: "q1", rec: { option: "C", why: "w", changed: " Q2 picked Postgres. " } }] }, /q1\.rec\.changed repeats the reason of the previous change; say why the recommendation moves now \(B → C\)/);
  applied(session, { questions: [{ id: "q1", rec: { option: "B", why: "reworded", changed: "Q2 picked Postgres." } }] });
  applied(session, { questions: [{ id: "q1", rec: { option: "C", why: "w", changed: "Cost matters more." } }] });
});

test("summary: one header line and one compact line per question, never the full state", () => {
  const long = "x".repeat(300);
  const session = seeded({ pack: "software-product", agent: { status: "waiting", since: T0, handled: 4 }, visual: { kind: "diagram", version: 3, stale: true },
    questions: [
      qn("q1", 1, { status: "answered", answer: { kind: "option", option: "B" }, impact: "high", level: "careful", levelReason: "r", tldr: long, body: "SECRET BODY" }),
      qn("q2", 1, { status: "answered", answer: { kind: "accept" } }),
      qn("q3", 2, { multi: true, rec: { options: ["A", "B"], why: "w" }, answer: { kind: "text", text: "Neither: use a queue\nand retry" }, status: "answered" }),
      qn("q4", 2, { options: [], rec: { text: "Use UTC everywhere", why: "w" } }),
      qn("q5", 2, { status: "deferred" }),
    ] });
  const out = run(["summary", "--session", session]).split("\n");
  assert.equal(out.length, 6);
  assert.equal(out[0], "topic: Patch topic · pack: software-product · handled: 4 · visual: v3 stale · 5 questions: 1 open, 3 answered, 1 deferred, 0 reopened");
  assert.equal(out[1], `q1 r1 answered high careful · Title q1 · ans=B · rec=A · tldr=${"x".repeat(119)}…`);
  assert.equal(out[2], "q2 r1 answered - - · Title q2 · ans=A · rec=A · tldr=-");
  assert.equal(out[3], 'q3 r2 answered - - · Title q3 · ans="Neither: use a queue and retry" · rec=A+B · tldr=-');
  assert.equal(out[4], 'q4 r2 open - - · Title q4 · ans=- · rec="Use UTC everywhere" · tldr=-');
  assert.equal(out[5], "q5 r2 deferred - - · Title q5 · ans=- · rec=A · tldr=-");
  assert.ok(!out.join("\n").includes("SECRET BODY") && !out.join("\n").includes("Alpha is simpler"), "no bodies, whys or options");
  const none = seeded({ questions: [] });
  assert.equal(run(["summary", "--session", none]), "topic: Patch topic · pack: - · handled: 0 · visual: - · 0 questions: 0 open, 0 answered, 0 deferred, 0 reopened");
  assert.match(spawnSync(process.execPath, [SERVER, "nope"], { env, encoding: "utf8" }).stderr, /summary/, "the usage line names summary");
  assert.match(readFileSync(SERVER, "utf8").split("import ")[0], /summary +--session DIR/, "the help header documents summary");
});

test("GET /: a CSP allowing only the page's one inline script by hash, and no framing; /visual may be framed by the page", async (t) => {
  const { session } = newSession(tmp("grill-csp-"));
  writeFileSync(join(session, "visual.html"), "<p>v</p>");
  const s = await startServe(session); t.after(s.stop);
  const r = await fetch(s.ready.url);
  const html = await r.text();
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  const { createHash } = await import("node:crypto");
  const hash = createHash("sha256").update(scripts[0][1], "utf8").digest("base64");
  assert.equal(r.headers.get("content-security-policy"),
    `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
  assert.equal(r.headers.get("x-frame-options"), "DENY");
  assert.doesNotMatch(html, /\son[a-z]+="/, "no inline event handlers (the CSP would block them)");
  const v = await fetch(s.ready.url + "visual");
  assert.equal(v.headers.get("content-security-policy"), "sandbox allow-scripts; frame-ancestors 'self'");
  assert.equal(v.headers.get("x-frame-options"), null);
});

test("GET /state: an ETag, If-None-Match answers 304 with no body until the state changes", async (t) => {
  const { session } = newSession(tmp("grill-etag-"));
  const s = await startServe(session); t.after(s.stop);
  const a = await fetch(s.ready.url + "state");
  const tag = a.headers.get("etag");
  assert.equal(a.status, 200); assert.match(tag, /^"[\w-]+"$/);
  const body = await a.text();
  const b = await fetch(s.ready.url + "state", { headers: { "if-none-match": tag } });
  assert.equal(b.status, 304); assert.equal(await b.text(), ""); assert.equal(b.headers.get("etag"), tag);
  assert.equal((await fetch(s.ready.url + "state", { headers: { "if-none-match": '"other"' } })).status, 200);
  applied(session, { note: "changed" });
  const c = await fetch(s.ready.url + "state", { headers: { "if-none-match": tag } });
  assert.equal(c.status, 200);
  assert.notEqual(c.headers.get("etag"), tag);
  assert.notEqual(await c.text(), body);
  // A file caught mid-write keeps the last good state and its tag.
  writeFileSync(join(session, "state.json"), "{ half");
  const d = await fetch(s.ready.url + "state", { headers: { "if-none-match": c.headers.get("etag") } });
  assert.equal(d.status, 304);
});

// ---- the self-contained card (docs/grill-3000-design.md, implementation brief items 1–5, 9) ----
test("patch: option pros / cons / price, question context and unknowns, grill-wide context; all optional, shape and limits checked", () => {
  const session = seeded({ questions: [qn("q1", 1), qn("q2", 1, { level: "yours", levelReason: "taste" })] });
  const opts = (extra) => [{ k: "A", text: "Alpha", ...extra }, { k: "B", text: "Beta" }];
  applied(session, {
    context: { product: "A grill page.", stack: "Node, **no deps** [[src/a.ts:1]].", limits: "No build step." },
    questions: [
      { id: "q1", options: opts({ pros: ["Strong [[src/a.ts:2]]", "Second"], cons: ["Breaks first"], price: "One more line." }),
        context: { now: "Today.", limits: "Tight.", affects: "Everyone.", decided: "Q0 fixes the width." },
        unknowns: [{ text: "Fits 1280?", how: "Screenshot it.", userOnly: false }, { text: "Enough for you?", userOnly: true }] },
      // Your call: no ratings, but for, against and price are fine.
      { id: "q2", options: opts({ pros: ["Pretty"], cons: ["Taste"], price: "None." }) },
    ] });
  const st = stateOf(session);
  assert.deepEqual(st.context, { product: "A grill page.", stack: "Node, **no deps** [[src/a.ts:1]].", limits: "No build step." });
  assert.deepEqual(st.questions[0].options[0].pros, ["Strong [[src/a.ts:2]]", "Second"]);
  assert.equal(st.questions[0].options[0].price, "One more line.");
  assert.equal(st.questions[0].context.decided, "Q0 fixes the width.");
  assert.equal(st.questions[0].unknowns[1].userOnly, true);
  applied(session, { questions: [{ id: "q1", context: { affects: "Only you." } }] });
  assert.deepEqual(stateOf(session).questions[0].context, { affects: "Only you." }, "context is replaced whole; every part optional");

  const long = (n) => "x".repeat(n);
  const o = (extra) => ({ questions: [{ id: "q1", options: opts(extra) }] });
  rejected(session, o({ pros: "one" }), /q1\.options\[0\]\.pros must be an array of 1–6 non-empty strings of at most 240 chars/);
  rejected(session, o({ cons: [] }), /q1\.options\[0\]\.cons must be an array of 1–6/);
  rejected(session, o({ pros: Array(7).fill("p") }), /pros must be an array of 1–6/);
  rejected(session, o({ cons: [long(241)] }), /cons must be an array/);
  rejected(session, o({ pros: [" "] }), /pros must be an array/);
  rejected(session, o({ pros: [3] }), /pros must be an array/);
  applied(session, o({ pros: Array(6).fill(long(240)), cons: [long(240)], price: long(200) }));
  rejected(session, o({ price: long(201) }), /q1\.options\[0\]\.price must be a non-empty string of at most 200 chars/);
  rejected(session, o({ price: "" }), /price must be a non-empty string/);
  rejected(session, o({ price: ["x"] }), /price must be a non-empty string/);

  const q = (extra) => ({ questions: [{ id: "q1", ...extra }] });
  rejected(session, q({ context: {} }), /q1\.context is empty; give at least one of now, limits, affects, decided/);
  rejected(session, q({ context: { now: "x", why: "y" } }), /q1\.context: unknown field "why" \(allowed: now, limits, affects, decided\)/);
  rejected(session, q({ context: { now: long(241) } }), /q1\.context\.now must be a non-empty string of at most 240 chars/);
  rejected(session, q({ context: { decided: "" } }), /q1\.context\.decided must be a non-empty string/);
  rejected(session, q({ context: "today" }), /q1\.context must be an object with any of now, limits, affects, decided/);
  rejected(session, q({ context: ["x"] }), /q1\.context must be an object/);
  applied(session, q({ context: { now: long(240), limits: long(240), affects: long(240), decided: long(240) } }));

  rejected(session, q({ unknowns: [] }), /q1\.unknowns must be an array of 1–8 items/);
  rejected(session, q({ unknowns: Array(9).fill({ text: "t" }) }), /q1\.unknowns must be an array of 1–8/);
  rejected(session, q({ unknowns: ["t"] }), /q1\.unknowns\[0\] must be an object/);
  rejected(session, q({ unknowns: [{ how: "h" }] }), /q1\.unknowns\[0\]\.text must be a non-empty string of at most 240 chars/);
  rejected(session, q({ unknowns: [{ text: long(241) }] }), /unknowns\[0\]\.text must be/);
  rejected(session, q({ unknowns: [{ text: "t", how: "" }] }), /q1\.unknowns\[0\]\.how must be a non-empty string/);
  rejected(session, q({ unknowns: [{ text: "t", userOnly: "yes" }] }), /q1\.unknowns\[0\]\.userOnly must be true or false/);
  rejected(session, q({ unknowns: [{ text: "t", check: true }] }), /q1\.unknowns\[0\]: unknown field "check" \(allowed: text, how, userOnly\)/);
  applied(session, q({ unknowns: Array(8).fill({ text: long(240), how: long(240) }) }));

  rejected(session, { context: {} }, /unchanged\): context is empty; give at least one of product, stack, limits/);
  rejected(session, { context: { product: "p", now: "n" } }, /context: unknown field "now" \(allowed: product, stack, limits\)/);
  rejected(session, { context: { stack: long(601) } }, /context\.stack must be a non-empty string of at most 600 chars/);
  rejected(session, { context: "p" }, /context must be an object with any of product, stack, limits/);
  applied(session, { context: { product: long(600) } });

  applied(session, { context: null, questions: [{ id: "q1", context: null, unknowns: null, options: opts({}) }] });
  const cleared = stateOf(session);
  assert.ok(!("context" in cleared) && !("context" in cleared.questions[0]) && !("unknowns" in cleared.questions[0]) && !("pros" in cleared.questions[0].options[0]));
});

test("patch: rejected [{ text, why }] on a question: ≤ 6, both non-empty inline ≤ 240, no other keys; null drops it", () => {
  const session = seeded({ questions: [qn("q1", 1)] });
  const q = (rejected) => ({ questions: [{ id: "q1", rejected }] });
  const long = (n) => "x".repeat(n);
  applied(session, q([{ text: "Per-tenant toggle [[src/a.ts:3]]", why: "Moves the liability to every tenant." }]));
  assert.deepEqual(stateOf(session).questions[0].rejected, [{ text: "Per-tenant toggle [[src/a.ts:3]]", why: "Moves the liability to every tenant." }]);
  applied(session, q(Array(6).fill({ text: long(240), why: long(240) })));
  rejected(session, q([]), /q1\.rejected must be an array of 1–6 items \{"text","why"\}/);
  rejected(session, q(Array(7).fill({ text: "t", why: "w" })), /q1\.rejected must be an array of 1–6/);
  rejected(session, q({ text: "t", why: "w" }), /q1\.rejected must be an array/);
  rejected(session, q(["t"]), /q1\.rejected\[0\] must be an object \{"text","why"\}/);
  rejected(session, q([{ text: "t" }]), /q1\.rejected\[0\]\.why must be a non-empty string of at most 240 chars: why it was dropped/);
  rejected(session, q([{ why: "w" }]), /q1\.rejected\[0\]\.text must be a non-empty string of at most 240 chars/);
  rejected(session, q([{ text: " ", why: "w" }]), /rejected\[0\]\.text must be a non-empty string/);
  rejected(session, q([{ text: "t", why: long(241) }]), /rejected\[0\]\.why must be a non-empty string of at most 240/);
  rejected(session, q([{ text: long(241), why: "w" }]), /rejected\[0\]\.text must be/);
  rejected(session, q([{ text: 3, why: "w" }]), /rejected\[0\]\.text must be/);
  rejected(session, q([{ text: "t", why: "w", k: "D" }]), /q1\.rejected\[0\]: unknown field "k" \(allowed: text, why\)/);
  applied(session, q(null));
  assert.ok(!("rejected" in stateOf(session).questions[0]), "null drops rejected");
});

test("GET /ref: chips in pros, cons, price, context, unknowns, rejected and the grill-wide context are referenced", async (t) => {
  const project = realpathSync(tmp("grill-cardref-"));
  mkdirSync(join(project, "src"));
  const files = ["pro", "con", "price", "ctx", "decided", "unk", "how", "grill", "rejt", "rejw"];
  for (const f of [...files, "uncited"]) writeFileSync(join(project, "src", `${f}.ts`), "one\ntwo\n");
  const { session } = newSession(project, "Card refs");
  const c = (f) => `see [[src/${f}.ts:1]]`;
  applied(session, { context: { stack: c("grill") }, questions: [{ id: "q1", round: 1, title: "T", rec: { option: "A", why: "w" },
    options: [{ k: "A", text: "a", pros: [c("pro")], cons: [c("con")], price: c("price") }],
    context: { now: c("ctx"), decided: c("decided") }, unknowns: [{ text: c("unk") }, { text: "t", how: c("how") }], rejected: [{ text: c("rejt"), why: c("rejw") }] }] });
  const s = await startServe(session); t.after(s.stop);
  for (const f of files) assert.equal((await fetch(s.ready.url + `ref?path=src/${f}.ts&line=1`)).status, 200, f);
  assert.equal((await fetch(s.ready.url + "ref?path=src/uncited.ts&line=1")).status, 403);
});

test("GET /ref: figure node refs (in question blocks and agent message blocks) are cited paths", async (t) => {
  const { project, session } = refProject();
  writeFileSync(join(project, "src", "node.ts"), "a\nb\nc\n");
  writeFileSync(join(project, "src", "msgnode.ts"), "x\ny\n");
  const s = await startServe(session); t.after(s.stop);
  const ref = async (q) => (await fetch(s.ready.url + "ref?" + q)).status;
  assert.equal(await ref("path=src/node.ts&line=1"), 403);
  assert.equal(await ref("path=src/msgnode.ts&line=1"), 403);
  const fig = (id, r) => ({ type: "figure", kind: "flow", nodes: [{ id, label: "N", ref: r }] });
  applied(session, { questions: [{ id: "q1", blocksAppend: [fig("n", "src/node.ts:2-3")],
    thread: [{ who: "agent", text: "drawn", blocks: [fig("m", "src/msgnode.ts:1")] }] }] });
  assert.equal(await ref("path=src/node.ts&line=2&end=3"), 200);
  assert.equal(await ref("path=src/msgnode.ts&line=1"), 200);
  rejected(session, { questions: [{ id: "q1", blocksAppend: [fig("z", "../etc/passwd:1")] }] }, /nodes\[0\]\.ref: must be "path:line"/);
});

test("patch: explore is a devil's advocate {against, scenario, holds}; legacy rows stay valid", () => {
  const session = seeded({ questions: [qn("q1", 1)] });
  const ex = (explore) => ({ questions: [{ id: "q1", explore }] });
  applied(session, ex({ against: "Five parts **multiply** tokens.", scenario: "A 20-question grill where Q14's limit is missed.", holds: true }));
  const e = stateOf(session).questions[0].explore;
  assert.equal(e.holds, true); assert.ok(typeof e.at === "string" && e.at, "server stamps explore.at");
  applied(session, ex({ at: T0, against: "a", scenario: "s", holds: false, rows: [{ option: "A", pros: ["p"], cons: ["c"] }] }));
  applied(session, ex({ at: T0, rows: [{ option: "A", pros: ["p"], cons: ["c"] }] }));
  rejected(session, ex({ against: "a", scenario: "s" }), /q1\.explore\.holds must be true or false/);
  rejected(session, ex({ against: "a", scenario: "s", holds: "yes" }), /q1\.explore\.holds/);
  rejected(session, ex({ scenario: "s", holds: true }), /q1\.explore\.against must be a non-empty string of at most 1200/);
  rejected(session, ex({ against: "a", scenario: " ", holds: true }), /q1\.explore\.scenario/);
  rejected(session, ex({ against: "a".repeat(1201), scenario: "s", holds: true }), /q1\.explore\.against .*1200/);
  rejected(session, ex({ against: "a", scenario: "s", holds: true, verdict: "x" }), /q1\.explore: unknown field "verdict"/);
  rejected(session, ex({ at: T0 }), /q1\.explore must be \{"at","against","scenario","holds"\}/);
  rejected(session, ex({ against: "a", scenario: "s", holds: true, rows: "x" }), /q1\.explore\.rows must be an array/);
});

test("GET /ref: a ref or kind+path the page never renders cites nothing (unrendered q.ref, option/rec/user-message refs, explore, terms)", async (t) => {
  const project = realpathSync(tmp("grill-unref-"));
  const files = ["qref", "qcode", "optref", "reccode", "userref", "usernode", "explore", "nodeless", "seq", "codeblock", "term", "levelreason", "title", "shown"];
  for (const f of files) writeFileSync(join(project, `${f}.txt`), "one\ntwo\n");
  const { session } = newSession(project, "Unrendered refs");
  // The PoC from the review: patch refuses the unrendered key outright …
  applied(session, { questions: [qn("q1", 1)] });
  rejected(session, { questions: [{ id: "q1", ref: "qref.txt:1" }] }, /q1: unknown field "ref" \(allowed: id, round, .*\)/);
  // … and a hand-written state.json that carries such refs still serves none of them.
  const st = stateOf(session);
  Object.assign(st.questions[0], {
    ref: "qref.txt:1", id: "q1", extra: { kind: "code", path: "qcode.txt", line: 1 }, levelReason: "[[levelreason.txt:1]]", title: "[[title.txt:1]]",
    rec: { option: "A", why: "w", src: { kind: "code", path: "reccode.txt", line: 1 } },
    options: [{ k: "A", text: "a", ref: "optref.txt:1", id: "x" }],
    explore: { at: T0, rows: [{ option: "A", pros: ["p"], cons: ["c"], src: { kind: "code", path: "explore.txt", line: 1 } }] },
    blocks: [{ type: "figure", kind: "sequence", actors: [{ id: "a", label: "A", ref: "seq.txt:1" }, { id: "b", label: "B" }], steps: [{ from: "a", to: "b", label: "x" }] },
      { type: "code", text: "see [[codeblock.txt:1]]" }, { type: "callout", tone: "info", text: "x", node: { id: "n", ref: "nodeless.txt:1" } }],
    thread: [{ who: "user", text: "hi", refs: [{ kind: "code", path: "userref.txt", line: 1 }], blocks: [{ type: "figure", kind: "flow", nodes: [{ id: "n", label: "N", ref: "usernode.txt:1" }] }] },
      { who: "agent", text: "see [[shown.txt:1]]" }],
  });
  st.terms = [{ term: "T", def: "[[term.txt:1]]", src: { kind: "code", path: "term.txt", line: 1 } }];
  writeFileSync(join(session, "state.json"), JSON.stringify(st));
  const s = await startServe(session); t.after(s.stop);
  for (const f of files) {
    const r = await fetch(s.ready.url + `ref?path=${f}.txt&line=1`);
    assert.equal(r.status, f === "shown" ? 200 : 403, f);
  }
});

test("patch: unknown keys on a question, an option or a rec are rejected, naming the allowed keys; an old state.json still validates", () => {
  // An old session: none of the card, path or block fields, and a legacy explore.
  const old = { ...qn("q1", 1), explore: { at: T0, rows: [{ option: "A", pros: ["p"], cons: ["c"] }] }, answer: { kind: "accept" }, status: "answered" };
  const session = seeded({ questions: [old, qn("q2", 1, { multi: true, rec: { options: ["A", "B"], why: "both" } })] });
  applied(session, { note: "still patchable" });
  rejected(session, { questions: [{ id: "q1", sources: [] }] }, /q1: unknown field "sources" \(allowed: id, round, deps, title, body, tldr, impact, breaks, level, levelReason, context, options, unknowns, rejected, multi, rec, recHistory, blocks, refs, status, durable, updated, answer, explore, thread\)/);
  rejected(session, { questions: [{ id: "q1", options: [{ k: "A", text: "a", pro: ["x"] }] }] }, /q1\.options\[0\]: unknown field "pro" \(allowed: k, text, ratings, breaks, detail, pros, cons, price, fit, undo\)/);
  rejected(session, { questions: [{ id: "q1", rec: { option: "A", why: "w", reason: "x" } }] }, /q1\.rec: unknown field "reason" \(allowed: option, options, text, why, changed\)/);
  rejected(session, { questions: [{ id: "q9", round: 1, title: "New", rec: { option: "A", why: "w" }, lede: "x" }] }, /q9: unknown field "lede"/);
  // Every documented field passes together.
  applied(session, { questions: [{ id: "q3", round: 2, deps: ["q1"], title: "T", body: "b", tldr: "t", impact: "high", breaks: "b", level: "check", levelReason: "r",
    context: { now: "n" }, options: [{ k: "A", text: "a", ratings: { ux: "good" }, breaks: "b", detail: "d", pros: ["p"], cons: ["c"], price: "pr", fit: "f", undo: "u" }, { k: "B", text: "b" }],
    unknowns: [{ text: "u", how: "h", userOnly: false }], rejected: [{ text: "r", why: "w" }], multi: false, rec: { option: "A", why: "w" },
    blocks: [{ type: "callout", tone: "info", text: "x" }], refs: [{ kind: "web", href: "https://example.com" }], status: "open", durable: true, updated: false,
    explore: { against: "a", scenario: "s", holds: true }, thread: [{ who: "agent", text: "x" }] }] });
  applied(session, { questions: [{ id: "q3", rec: { option: "B", why: "w2", changed: "because" } }] });
  assert.equal(stateOf(session).questions[2].recHistory.length, 1);
});

test("patch: a legacy explore (rows) with extra keys is accepted and never blocks later patches", () => {
  const session = seeded({ questions: [qn("q1", 1, { explore: { at: T0, rows: [{ option: "A", pros: ["p"], cons: ["c"] }], summary: "old page field", by: "agent" } })] });
  applied(session, { questions: [{ id: "q1", tldr: "a later patch on the same question" }] });
  applied(session, { questions: [qn("q2", 1)] });
  applied(session, { questions: [{ id: "q1", explore: { at: T0, rows: [{ option: "B", pros: [], cons: ["c"] }], verdict: "kept" } }] });
  assert.equal(stateOf(session).questions[0].explore.verdict, "kept");
  // Without rows, an explore is a devil's advocate and stays strict.
  rejected(session, { questions: [{ id: "q1", explore: { against: "a", scenario: "s", holds: true, verdict: "x" } }] }, /q1\.explore: unknown field "verdict"/);
});

// ---- one fact, one place (docs/one-fact-one-place.md): terms, fit, undo; duplicate warnings ----
test("patch: option fit and undo; optional, shape and limits checked; a question carries no terms (the glossary is top-level)", () => {
  const session = seeded({ questions: [qn("q1", 1)] });
  const long = (n) => "x".repeat(n);
  const opts = (extra) => [{ k: "A", text: "Alpha", ...extra }, { k: "B", text: "Beta" }];
  const q = (extra) => ({ questions: [{ id: "q1", ...extra }] });
  const o = (extra) => q({ options: opts(extra) });
  const r = applied(session, o({ pros: ["p"], cons: ["c"], fit: "Best when the team is **two** people [[src/a.ts:1]].", undo: "A config flag; minutes." }));
  assert.ok(!("warnings" in JSON.parse(r.out)), "a clean patch prints no warnings key");
  const st = stateOf(session).questions[0];
  assert.equal(st.options[0].fit, "Best when the team is **two** people [[src/a.ts:1]].");
  assert.equal(st.options[0].undo, "A config flag; minutes.");
  applied(session, o({ fit: long(200), undo: long(200) }));
  rejected(session, o({ fit: "" }), /q1\.options\[0\]\.fit must be a non-empty string of at most 200 chars/);
  rejected(session, o({ fit: long(201) }), /q1\.options\[0\]\.fit must be/);
  rejected(session, o({ fit: ["x"] }), /q1\.options\[0\]\.fit must be/);
  rejected(session, o({ undo: " " }), /q1\.options\[0\]\.undo must be a non-empty string of at most 200 chars/);
  rejected(session, o({ undo: long(201) }), /q1\.options\[0\]\.undo must be/);
  rejected(session, o({ undo: 1 }), /q1\.options\[0\]\.undo must be/);
  // The card's Terms fold is computed from the grill-wide glossary: no question-level terms.
  rejected(session, q({ terms: [{ term: "RAG", means: "m" }] }), /q1: unknown field "terms"/);
  applied(session, q({ options: opts({}) }));
  const cleared = stateOf(session).questions[0];
  assert.ok(!("fit" in cleared.options[0]) && !("undo" in cleared.options[0]), "an option given without fit / undo has none");
});

test("patch: exact duplicates inside one question print warnings on the output line and never reject", () => {
  const session = seeded({ questions: [qn("q1", 1), qn("q2", 1)] });
  const r = applied(session, { questions: [{ id: "q1", tldr: "Pick  A: it is simpler.", breaks: "A restart LOSES the jobs.",
    rec: { option: "A", why: " pick a: it is   SIMPLER. " },
    options: [
      { k: "A", text: "Alpha", pros: ["Fast to build."], cons: ["A restart loses the jobs."], breaks: "a restart loses  the jobs.", price: "Fast to build.", fit: "Fewer than ten tenants.", undo: "Fewer than ten tenants." },
      { k: "B", text: "Beta", pros: ["Durable."], cons: ["One more service."], fit: "durable.", undo: "A migration." },
    ] }] });
  const line = JSON.parse(r.out);
  assert.equal(line.ok, true);
  assert.equal(line.bytes, statSync(join(session, "state.json")).size, "the patch was written");
  assert.deepEqual(line.warnings, [
    "q1.options A: breaks repeats one of its cons; say it once",
    "q1.options A: price repeats one of its pros; say it once",
    "q1.options B: fit repeats one of its pros; say it once",
    "q1: tldr repeats rec.why; the tldr names the pick, rec.why argues it",
    "q1: breaks repeats option A's breaks; the question's breaks is the scene of a wrong decision",
  ]);
  assert.equal(stateOf(session).questions[0].options[0].price, "Fast to build.", "a warning never rejects");
  // fit equal to undo is not a duplicate the spec names (neither is a pro or con).
  assert.ok(!line.warnings.some((w) => w.includes("undo")));
  // A con match on the question's breaks names the con.
  const r2 = applied(session, { questions: [{ id: "q2", breaks: "Beta is slow.", options: [{ k: "A", text: "a" }, { k: "B", text: "b", cons: ["beta is SLOW."] }] }] });
  assert.deepEqual(JSON.parse(r2.out).warnings, ["q2: breaks repeats option B's con; the question's breaks is the scene of a wrong decision"]);
  // Only the questions a patch touches are checked: a later patch elsewhere is clean.
  const r3 = applied(session, { note: "elsewhere" });
  assert.ok(!("warnings" in JSON.parse(r3.out)));
  const r4 = applied(session, { questions: [{ id: "q2", breaks: "Something else breaks." }] });
  assert.ok(!("warnings" in JSON.parse(r4.out)), "fixed: no warning");
});

test("GET /ref: chips in an option's fit and undo are referenced", async (t) => {
  const project = realpathSync(tmp("grill-oneref-"));
  mkdirSync(join(project, "src"));
  for (const f of ["fit", "undo"]) writeFileSync(join(project, "src", `${f}.ts`), "one\ntwo\n");
  const { session } = newSession(project, "One fact refs");
  const c = (f) => `see [[src/${f}.ts:1]]`;
  applied(session, { questions: [{ id: "q1", round: 1, title: "T", rec: { option: "A", why: "w" }, options: [{ k: "A", text: "a", fit: c("fit"), undo: c("undo") }] }] });
  const s = await startServe(session); t.after(s.stop);
  for (const f of ["fit", "undo"]) assert.equal((await fetch(s.ready.url + `ref?path=src/${f}.ts&line=1`)).status, 200, f);
});
