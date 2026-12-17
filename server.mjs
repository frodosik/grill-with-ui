#!/usr/bin/env node
// grill-with-ui server. Plain Node, no dependencies, no build step.
//
//   new      --topic T [--intent I] [--doc P]         create a session folder under GRILL_HOME, print {session,key,project,id,doc,intent}
//   serve    --session DIR [--port N] [--host ADDR | --lan] [--open | --open-command P] [--detach]
//                                                   serve the page; append each Send to events.jsonl AND print the same
//                                                   line to stdout (this process is the agent's Monitor command).
//                                                   Without --port it retries the port it used last time, then falls
//                                                   back to an ephemeral one, so an open tab survives a restart.
//                                                   Loopback is the default: --lan listens on all interfaces and
//                                                   prints a LAN URL next to the localhost one; --host ADDR is the
//                                                   escape hatch. --open attempts to open the live page in a browser
//                                                   (best effort, never fails setup); --open-command P runs P with
//                                                   the URL as its argument instead of the OS opener.
//                                                   For --detach startup and reuse, see SKILL.md (Wait mode).
//   sessions [--all]                                list this project's sessions (newest first; --all adds finished ones)
//   pending  --session DIR                          print every Send past agent.handled (replay on resume)
//   wait     --session DIR [--after N] [--timeout S] block until a Send newer than seq N lands, print it, exit 0
//                                                   (exit 3 on timeout) — for agents without a Monitor tool
//   url      --session DIR [--timeout S] [--all]    print the running server's url (from server.json);
//                                                   --all also prints the LAN URL when the server exposes one
//   patch    --session DIR [--file P]               apply a JSON patch (stdin, or the file P) to state.json: merge,
//                                                   validate, write atomically, print one short summary line
//                                                   (with "warnings" when a touched question says one thing twice)
//   figure   --session DIR --q ID [--index N] --out P.svg
//                                                   write the question's Nth figure block (1-based, default the
//                                                   first) to P.svg as a standalone light-theme SVG; a file
//                                                   figure (figures/<name>.svg) is copied as is
//   summary  --session DIR                          print a header line (topic, pack, handled, visual, counts) and
//                                                   one compact line per question; never the full state
//
// Patches may also give, on a question, "blocksAppend": [...] and "refsAppend": [...] to append to its
// blocks / refs (same validation and limits; not combinable with blocks / refs in one patch).
// Session and global file inventory: README.md (Files).
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import tty from "node:tty";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { validateFigure, renderFigure, LIGHT_PALETTE } from "./figure.mjs";

const SELF = fileURLToPath(import.meta.url);
const HERE = path.dirname(SELF);
const HOME = process.env.GRILL_HOME || path.join(os.homedir(), ".grill-with-ui");
// ui.json is global, not per session: the theme must survive a new grill on a new port.
const THEMES = ["system", "light", "dark"];
const uiFile = path.join(HOME, "ui.json");
const readTheme = () => {
  try { const t = JSON.parse(fs.readFileSync(uiFile, "utf8")).theme; return THEMES.includes(t) ? t : "system"; } catch { return "system"; }
};

function parseArgs(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) { o._.push(a); continue; }
    const k = a.slice(2), v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) o[k] = true; else { o[k] = v; i++; }
  }
  return o;
}
const print = (obj) => process.stdout.write(JSON.stringify(obj) + "\n");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const die = (msg, code = 2) => { process.stderr.write(`grill: ${msg}\n`); process.exit(code); };
// Atomic: a temp file in the same folder, then rename, so a reader never sees half a file.
function writeJson(file, obj) {
  const text = JSON.stringify(obj, null, 2) + "\n";
  const tmp = `${file}.${process.pid}.tmp`;
  try { fs.writeFileSync(tmp, text); fs.renameSync(tmp, file); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
  return Buffer.byteLength(text);
}
function mustSession(o) {
  if (!o.session || o.session === true) die("--session <dir> is required");
  const dir = path.resolve(o.session);
  if (!fs.existsSync(dir)) die(`no such session folder: ${dir}`);
  return dir;
}

// ---- session key: git common root (all worktrees share it), cwd outside git ----
function projectRoot(cwd) {
  try {
    const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"],
      { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return fs.realpathSync(path.dirname(common));
  } catch { return fs.realpathSync(cwd); }
}
const keyOf = (root) => root.replace(/^[\\/]+/, "").replace(/[\\/:]+/g, "-");
function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function cmdNew(o) {
  const project = projectRoot(process.cwd());
  const key = keyOf(project);
  const dir = path.join(HOME, "sessions", key);
  fs.mkdirSync(dir, { recursive: true });
  const id = stamp();
  let session = path.join(dir, id);
  for (let n = 2; fs.existsSync(session); n++) session = path.join(dir, `${id}-${n}`);
  fs.mkdirSync(session);
  const now = new Date().toISOString();
  writeJson(path.join(session, "state.json"), {
    topic: typeof o.topic === "string" ? o.topic : "",
    intent: typeof o.intent === "string" ? o.intent : "",
    doc: typeof o.doc === "string" ? o.doc : "",
    project, created: now, agent: { status: "working", since: now }, terms: [], questions: [],
  });
  fs.writeFileSync(path.join(session, "events.jsonl"), "");
  print({ session, key, project, id: path.basename(session), doc: typeof o.doc === "string" ? o.doc : "", intent: typeof o.intent === "string" ? o.intent : "" });
}

// ---- events.jsonl helpers ----
function readEvents(file) {
  if (!fs.existsSync(file)) return [];
  const out = [];
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try { out.push({ line, ev: JSON.parse(line) }); } catch { /* partial or corrupt line: skip */ }
  }
  return out;
}
const lastSeq = (file) => readEvents(file).reduce((m, { ev }) => Math.max(m, Number(ev.seq) || 0), 0);
function readState(session) {
  try { return JSON.parse(fs.readFileSync(path.join(session, "state.json"), "utf8")); } catch { return null; }
}
const isOpen = (q) => q.status === "open" || q.status === "reopened";

// ---- sessions (for resume) ----
function cmdSessions(o) {
  const dir = path.join(HOME, "sessions", keyOf(projectRoot(process.cwd())));
  if (!fs.existsSync(dir)) return;
  const rows = [];
  for (const id of fs.readdirSync(dir)) {
    const session = path.join(dir, id);
    const st = readState(session);
    if (!st) continue;
    const qs = Array.isArray(st.questions) ? st.questions : [];
    rows.push({
      session, id, topic: st.topic || "", intent: st.intent || "", doc: st.doc || "", created: st.created || "", finished: st.finished || null,
      open: qs.filter(isOpen).length, answered: qs.filter((q) => q.status === "answered").length,
      handled: Number(st.agent && st.agent.handled) || 0, lastSeq: lastSeq(path.join(session, "events.jsonl")),
    });
  }
  rows.sort((a, b) => (b.created < a.created ? -1 : b.created > a.created ? 1 : b.id.localeCompare(a.id)));
  for (const r of rows) if (o.all || !r.finished) print(r);
}

// ---- pending (replay on resume) ----
function cmdPending(o) {
  const session = mustSession(o);
  const st = readState(session);
  const handled = Number(st && st.agent && st.agent.handled) || 0;
  for (const { line, ev } of readEvents(path.join(session, "events.jsonl"))) {
    if ((Number(ev.seq) || 0) > handled) process.stdout.write(line + "\n");
  }
}

// ---- listener: is an agent listening for sends? ----
// The page warns when no agent is listening, because sends then only queue. A sign of life is a
// heartbeat from a running `wait` (listener.json) or a patch (state.json's mtime: only the agent
// writes it). It counts for LISTENER_FRESH_MS: the wait loop re-runs `wait` every few seconds, so
// this spans the gap between one wait and the next, yet a listener that is gone shows within
// half a minute. A `serve` whose output a Monitor reads is itself the listener (see stdoutIsRead).
const LISTENER_FRESH_MS = 30_000;
// POST /send: the free-text fields of an action (a typed answer, a discussion message, visual
// feedback, a Check direction) are at most SEND_TEXT_MAX chars each. The page's boxes stop there too.
const SEND_TEXT_FIELDS = ["text", "hint"];
const SEND_TEXT_MAX = 8000;
const HEARTBEAT_MS = 2000;
// Does anything read what this process prints? Under a Monitor stdout is a pipe the harness
// reads. Detached (stdout is serve.log), sent to /dev/null or NUL, or left on a terminal, nobody
// is. If stdout cannot be inspected, assume a pipe: a false "nobody listening" is the worse error.
function stdoutIsRead() {
  if (tty.isatty(1)) return false;
  try { const s = fs.fstatSync(1); return !(s.isFile() || s.isCharacterDevice()); } catch { return true; }
}
function listenerOf(session, selfListening) {
  if (selfListening) return { listening: true, via: "serve", at: new Date().toISOString(), session };
  const signs = [];
  try { const t = Date.parse(JSON.parse(fs.readFileSync(path.join(session, "listener.json"), "utf8")).at); if (Number.isFinite(t)) signs.push({ via: "wait", t }); } catch { /* no wait has run */ }
  try { signs.push({ via: "patch", t: fs.statSync(path.join(session, "state.json")).mtimeMs }); } catch { /* no state */ }
  const last = signs.sort((a, b) => b.t - a.t)[0];
  if (!last) return { listening: false, via: null, at: null, session };
  return { listening: Date.now() - last.t <= LISTENER_FRESH_MS, via: last.via, at: new Date(last.t).toISOString(), session };
}

// ---- serve ----
// A printed URL is a promise the server keeps: the LAN URL is printed only
// when the server actually listens beyond loopback (--lan or an --host that
// binds all interfaces). The default stays loopback-only.
function lanIPv4All() {
  const out = [];
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a && a.family === "IPv4" && !a.internal) out.push(a.address);
    }
  }
  return out;
}
// Prefer the Wi-Fi-style private ranges over VPN/carrier addresses: on a machine
// with Tailscale the first non-internal IPv4 can be 100.x, not the LAN one.
function isRFC1918(ip) {
  if (ip.startsWith("10.")) return true;
  if (ip.startsWith("192.168.")) return true;
  const m = ip.match(/^172\.(\d+)\./);
  if (m) { const n = Number(m[1]); return n >= 16 && n <= 31; }
  return false;
}
function lanIPv4() {
  const all = lanIPv4All();
  return all.find(isRFC1918) || all[0] || null;
}
// Loopback in the forms Node reports it: 127.0.0.1, ::1, and IPv4-mapped ::ffff:127.0.0.1.
function isLoopbackAddr(addr) {
  if (!addr) return true;
  if (addr === "::1") return true;
  const v4 = addr.startsWith("::ffff:") ? addr.slice(7) : addr;
  return v4 === "127.0.0.1";
}
function isLoopbackHost(h) {
  return h === "127.0.0.1" || h === "localhost" || h === "::1" || h === "::ffff:127.0.0.1";
}
function defaultOpener(url) {
  if (process.platform === "darwin") return ["open", url];
  if (process.platform === "win32") return ["cmd", "/c", "start", "", url];
  if (process.platform === "linux" || process.platform === "freebsd" || process.platform === "openbsd") return ["xdg-open", url];
  return null;
}
// Best effort by contract: diagnostics go to stderr, stdout keeps the
// ready-plus-sends protocol untouched, and a failed launch never fails setup.
// Exactly one stderr line, once the outcome is known: a missing opener (ENOENT)
// and one that exits non-zero (xdg-open on a headless box) both say "open it by
// hand" — the URL the agent prints is then the way in.
function openPage(url, command) {
  const argv = command ? [command, url] : defaultOpener(url);
  if (!argv) { process.stderr.write(`grill: no browser opener on this platform; open ${url} by hand\n`); return; }
  let reported = false;
  const report = (ok) => {
    if (reported) return;
    reported = true;
    process.stderr.write(ok ? `grill: opened ${url} in the browser\n` : `grill: could not open ${url} automatically; open it by hand\n`);
  };
  let child;
  try {
    child = spawn(argv[0], argv.slice(1), { detached: true, stdio: "ignore" });
  } catch {
    report(false);
    return;
  }
  child.on("error", () => report(false));
  child.on("exit", (code) => report(code === 0));
  child.unref();
}
function cmdServe(o) {
  const session = mustSession(o);
  const explicitHost = o.host !== undefined ? (o.host !== true ? String(o.host) : "") : null;
  if (o.lan && explicitHost !== null) die("use --lan or --host <addr>, not both");
  const openCommand = o["open-command"] !== undefined && o["open-command"] !== true ? String(o["open-command"]) : null;
  if (o["open-command"] === true) die("--open-command needs a program path");
  if (o.open && openCommand) die("use --open or --open-command <program>, not both");
  let host = "127.0.0.1";
  let needLanUrl = false;
  if (o.lan) {
    if (!lanIPv4()) die("--lan needs a LAN IPv4 interface and none was found");
    host = "0.0.0.0";
    needLanUrl = true;
  } else if (explicitHost !== null) {
    if (!explicitHost) die("--host needs an address");
    host = explicitHost;
  }
  // Flags are checked here, before detaching, so a bad combination fails in the foreground. The
  // detached child gets every other flag (--lan, --host, --open ...) and does the opening itself,
  // once it listens.
  if (o.detach) return serveDetached(session);
  const anyInterface = host === "0.0.0.0" || host === "::";
  // LAN exposure needs a per-serve secret: 128 bits minted fresh on every serve.
  // It travels in the printed LAN URL (?t=...) and is required on every request
  // whose socket is not loopback. Loopback keeps today's behavior untouched.
  const exposed = needLanUrl || anyInterface || !isLoopbackHost(host);
  const lanToken = exposed ? crypto.randomBytes(16).toString("hex") : null;
  const tokenOk = (got) => {
    if (!lanToken || typeof got !== "string" || !got) return false;
    const a = Buffer.from(got), b = Buffer.from(lanToken);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };
  const events = path.join(session, "events.jsonl");
  const stateFile = path.join(session, "state.json");
  const serverFile = path.join(session, "server.json");
  const selfListening = stdoutIsRead();
  const page = path.join(HERE, "page.html");
  let seq = lastSeq(events);
  let lastGoodState = null, stateTag = null, stateSeen = null;
  const stateStamp = () => { try { const s = fs.statSync(stateFile); return `${s.mtimeMs}:${s.size}:${s.ino}`; } catch { return null; } };
  // The allowlist GET /ref checks, rebuilt only when state.json changes.
  let refCache = { stamp: undefined, state: null, referenced: new Set() };
  const refState = () => {
    const cur = stateStamp();
    if (cur === null || cur !== refCache.stamp) { const st = readState(session); refCache = { stamp: st ? cur : undefined, state: st, referenced: referencedPaths(st) }; }
    return refCache;
  };
  // The page's CSP allows its one inline script by hash, computed at startup (and again if
  // page.html changes under a running server, as in development).
  let cspCache = { stamp: null, csp: "" };
  const pageCsp = () => {
    let stamp = null; try { const s = fs.statSync(page); stamp = `${s.mtimeMs}:${s.size}`; } catch { /* read below fails loudly */ }
    if (stamp === null || stamp !== cspCache.stamp) cspCache = { stamp, csp: cspFor(fs.readFileSync(page, "utf8")) };
    return cspCache.csp;
  };
  pageCsp();
  let selfHosts = [];
  let selfOrigins = [];

  const send = (res, code, body, type, headers = {}) => { res.writeHead(code, { "content-type": type, "cache-control": "no-store", ...headers }); res.end(body); };
  const json = (res, code, obj, headers) => send(res, code, JSON.stringify(obj), "application/json", headers);
  // A Send is a few KB even with long thread messages; 1 MB is generous and keeps a runaway
  // or hostile client from growing this process without bound. Rejects with TOO_LARGE.
  const MAX_BODY = 1024 * 1024;
  const TOO_LARGE = Symbol("too large");
  const readBody = (req) => new Promise((resolve, reject) => {
    if (Number(req.headers["content-length"]) > MAX_BODY) return reject(TOO_LARGE);
    const chunks = []; let n = 0;
    req.on("data", (c) => {
      n += c.length;
      if (n > MAX_BODY) { req.removeAllListeners("data"); reject(TOO_LARGE); return; }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
  // Closing the socket while the client is still writing makes the kernel reset the connection
  // and the client never sees the 413. So the rest is read and dropped (never kept), and a
  // client still sending 2 s later is cut off.
  const tooLarge = (req, res) => {
    req.resume();
    setTimeout(() => { if (!req.complete) req.socket.destroy(); }, 2000).unref();
    json(res, 413, { error: "request body too large (limit 1 MB)" });
  };
  // DNS rebinding: a web page whose hostname the attacker re-points at 127.0.0.1 becomes
  // "same-origin" with this server in the browser's eyes and could read /state, /events and
  // /visual. Its requests still carry the attacker's hostname in Host, so answer only requests
  // addressed to this server's own loopback names. A mode that listens beyond loopback adds
  // its own host:port to selfHosts (and so to selfOrigins). In LAN mode a non-loopback socket
  // that presents a valid token may use any Host (the page opened as http://<name>.local:<port>/?t=…):
  // the token is the authentication there, and a rebinding page cannot know it. A loopback
  // socket gets no such pass: a foreign Host on loopback is refused whatever the query says.
  const hostAllowed = (req, u) => selfHosts.includes(String(req.headers.host || "").toLowerCase())
    || (!!lanToken && !isLoopbackAddr(req.socket.remoteAddress) && tokenOk(u.searchParams.get("t")));
  // Browsers set Origin on every POST, same-origin or not; reject a mismatch so another tab (or
  // the sandboxed visual iframe, whose Origin is "null") can't forge a request. No Origin at all —
  // curl, wait mode, this project's own tests — is still allowed. http://localhost:<port> is this
  // same server, so that spelling passes too. In LAN mode a valid token is the authentication, so
  // it skips the allowlist (the page may be opened as http://<name>.local:<port>/?t=…), except for
  // the opaque "null" origin: the visual iframe's src carries the token too.
  const originOk = (req, u) => {
    const o = req.headers.origin;
    if (o === undefined || selfOrigins.includes(o)) return true;
    return o !== "null" && tokenOk(u.searchParams.get("t"));
  };

  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url, "http://x");
    const { pathname } = u;
    if (!hostAllowed(req, u)) return json(res, 403, { error: "unrecognized Host header" });
    // Without the token a LAN neighbor could curl a send into the agent's
    // monitor (no-Origin requests are allowed on loopback, where only local
    // processes can reach the port). Gate every non-loopback socket, all paths.
    if (lanToken && !isLoopbackAddr(req.socket.remoteAddress)) {
      if (!tokenOk(u.searchParams.get("t"))) return json(res, 403, { error: "missing or invalid LAN token" });
    }
    if (req.method === "GET" && pathname === "/") {
      const html = fs.readFileSync(page, "utf8").replace("__GRILL_THEME__", readTheme());
      return send(res, 200, html, "text/html; charset=utf-8", { "content-security-policy": pageCsp(), "x-frame-options": "DENY" });
    }
    if (req.method === "GET" && pathname === "/state") {
      // `patch` swaps state.json in atomically, but a hand-written file can be caught mid-write:
      // then serve the last parse that worked. The page polls every second, so an unchanged file
      // (same mtime and size) is neither re-read nor re-sent: its ETag answers If-None-Match with 304.
      const cur = stateStamp();
      if (cur === null || cur !== stateSeen) {
        try { const raw = fs.readFileSync(stateFile, "utf8"); JSON.parse(raw); if (raw !== lastGoodState) { lastGoodState = raw; stateTag = `"${crypto.createHash("sha1").update(raw).digest("base64url")}"`; } stateSeen = cur; } catch { /* keep lastGoodState */ }
      }
      if (lastGoodState === null) return json(res, 404, { error: "no state" });
      if (req.headers["if-none-match"] === stateTag) { res.writeHead(304, { etag: stateTag, "cache-control": "no-store" }); return res.end(); }
      return send(res, 200, lastGoodState, "application/json", { etag: stateTag });
    }
    if (req.method === "GET" && pathname === "/listener") return json(res, 200, listenerOf(session, selfListening));
    if (req.method === "GET" && pathname === "/events") return send(res, 200, fs.existsSync(events) ? fs.readFileSync(events) : "", "application/x-ndjson");
    if (req.method === "GET" && pathname === "/visual") {
      const visual = path.join(session, "visual.html"); // written only by the agent; shown by the page in a sandboxed iframe
      if (!fs.existsSync(visual)) return json(res, 404, { error: "no visual" });
      // The iframe's sandbox attribute only applies inside the page; this header sandboxes the
      // visual wherever it is opened (a new tab, a bookmark), so its scripts never get this
      // server's origin and with it /state, /events or a same-origin /send. frame-ancestors lets
      // the page (which forbids framing of itself) still frame it.
      return send(res, 200, fs.readFileSync(visual), "text/html; charset=utf-8", { "content-security-policy": "sandbox allow-scripts; frame-ancestors 'self'" });
    }
    if (req.method === "GET" && pathname === "/figure") {
      // An agent-written SVG, shown by the page only through <img>; the CSP keeps any script in it
      // from running if the file is opened directly.
      const r = figureFile(session, u.searchParams.get("f"));
      if (r.status !== 200) return json(res, r.status, { error: r.error });
      return send(res, 200, fs.readFileSync(r.file), "image/svg+xml", { "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'", "x-content-type-options": "nosniff" });
    }
    if (req.method === "GET" && pathname === "/ref") {
      // No token on loopback, like every other path: any local process could ask. That is
      // acceptable because /ref serves only paths the current state cites (referencedPaths), under
      // a project root that `patch` cannot change, past the deny rules, and never a hard link.
      const { state: st, referenced } = refState();
      const r = refSnippet(st && typeof st.project === "string" ? st.project : "", u.searchParams, referenced);
      return json(res, r.status, r.body);
    }
    if (req.method === "POST" && pathname === "/send") {
      if (!originOk(req, u)) return json(res, 403, { error: "cross-origin request rejected" });
      let parsed;
      try { parsed = JSON.parse(await readBody(req)); } catch (e) { return e === TOO_LARGE ? tooLarge(req, res) : json(res, 400, { error: "body must be JSON" }); }
      if (!parsed || !Array.isArray(parsed.actions) || parsed.actions.length === 0) return json(res, 400, { error: "actions must be a non-empty array" });
      // Each free-text field the user typed is capped, so one paste cannot flood the agent's context.
      for (const [i, a] of parsed.actions.entries()) {
        for (const k of SEND_TEXT_FIELDS) {
          if (isObj(a) && typeof a[k] === "string" && a[k].length > SEND_TEXT_MAX) return json(res, 400, { error: `actions[${i}].${k} is ${a[k].length} chars; at most ${SEND_TEXT_MAX}` });
        }
      }
      const line = JSON.stringify({ type: "send", seq: ++seq, at: new Date().toISOString(), session, actions: parsed.actions });
      fs.appendFileSync(events, line + "\n");
      process.stdout.write(line + "\n"); // this is what wakes the agent
      return json(res, 200, { ok: true, seq });
    }
    if (req.method === "POST" && pathname === "/theme") {
      if (!originOk(req, u)) return json(res, 403, { error: "cross-origin request rejected" });
      let t;
      try { t = JSON.parse(await readBody(req)).theme; } catch (e) { if (e === TOO_LARGE) return tooLarge(req, res); }
      if (!THEMES.includes(t)) return json(res, 400, { error: "theme must be system, light or dark" });
      writeJson(uiFile, { theme: t });
      return json(res, 200, { ok: true });
    }
    json(res, 404, { error: "not found" });
  });
  // Port choice: an explicit --port wins; otherwise retry last time's port (so an open tab
  // just resumes polling after a restart) and fall back to ephemeral if it is taken.
  const explicit = o.port !== undefined && o.port !== true;
  let attempt = explicit ? Number(o.port) : rememberedPort(serverFile);
  srv.on("error", (e) => {
    if (!srv.listening && !explicit && attempt !== 0 && e.code === "EADDRINUSE") { attempt = 0; srv.listen(0, host); return; }
    die(`server error: ${e.message}`, 1);
  });
  srv.on("listening", () => {
    const { port } = srv.address();
    const display = anyInterface ? "127.0.0.1" : host;
    let url = `http://${display}:${port}/`;
    let lanUrl = null;
    if (lanToken && (needLanUrl || anyInterface)) {
      const lan = lanIPv4();
      if (lan) lanUrl = `http://${lan}:${port}/?t=${lanToken}`;
    } else if (lanToken) {
      // Explicit --host with a non-loopback address: the primary URL is the LAN URL.
      url = `http://${display}:${port}/?t=${lanToken}`;
    }
    // Every URL printed above names a host this server answers to.
    selfHosts = ["127.0.0.1", "localhost", "[::1]"].map((h) => `${h}:${port}`);
    if (lanUrl) selfHosts.push(new URL(lanUrl).host);
    if (!anyInterface && display !== "127.0.0.1" && display !== "localhost") {
      const h = display.toLowerCase();
      selfHosts.push(`${h.includes(":") && !h.startsWith("[") ? `[${h}]` : h}:${port}`);
    }
    selfOrigins = selfHosts.map((h) => `http://${h}`);
    writeJson(serverFile, { url, port, pid: process.pid, started: new Date().toISOString(), host, ...(lanUrl ? { lanUrl } : {}) });
    print({ type: "ready", url, session, ...(lanUrl ? { lanUrl } : {}) });
    if (o.open || openCommand) openPage(url, openCommand);
  });
  srv.listen(attempt, host);
  // server.json stays on exit on purpose: it remembers the port for the next serve, and
  // `url` checks the pid before trusting it.
  const bye = () => process.exit(0);
  process.on("SIGINT", bye); process.on("SIGTERM", bye); process.on("SIGHUP", bye);
}

// ---- GET /: the page's Content-Security-Policy ----
// page.html carries exactly one inline <script>; only that script (by its sha256) may run. No
// inline handlers, no eval, no other origin: agent-written markdown that slipped past the escaper
// still could not run code. Styles stay inline; images are this server's /figure or data: URLs;
// the only frame is /visual (which sends its own sandbox CSP).
function cspFor(html) {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  if (scripts.length !== 1) throw new Error(`page.html must carry exactly one inline <script> (found ${scripts.length})`);
  const hash = crypto.createHash("sha256").update(scripts[0][1], "utf8").digest("base64");
  return `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
}

// ---- GET /figure and GET /ref: files the page shows, each behind its own containment rules ----
const FIG_FILE = /^figures\/[a-z0-9-]+\.svg$/;
// A figure file is a regular file directly in the session's figures/ folder (realpath, so a
// symlink out of it is refused), at most 200 KB. Returns { status, file } or { status, error }.
function figureFile(session, f) {
  if (typeof f !== "string" || !FIG_FILE.test(f)) return { status: 400, error: "f must be figures/<name>.svg (lowercase letters, digits, dashes)" };
  let dir, real;
  try { dir = fs.realpathSync(path.join(session, "figures")); real = fs.realpathSync(path.join(session, f)); } catch { return { status: 404, error: `no figure ${f} in the session folder` }; }
  const stat = fs.statSync(real);
  if (path.dirname(real) !== dir || !stat.isFile()) return { status: 403, error: `${f} is not a regular file inside the session's figures/ folder` };
  if (stat.size > FIGURE_FILE_MAX) return { status: 413, error: `${f} is ${Math.ceil(stat.size / 1024)} KB; at most 200 KB` };
  return { status: 200, file: real };
}
// A code ref's snippet. The path is relative to the session's project root and resolved with
// realpath, so neither ".." nor a symlink reaches outside it; secrets, .git and node_modules are
// refused by name both as asked and as resolved (a symlink named notes.txt pointing at .env).
// Names compare case-insensitively (macOS and Windows file systems ignore case) and each segment
// loses its trailing dots and spaces first (Windows drops them: ".env." opens ".env"). Every
// segment is checked, so a folder named secrets/ or .ssh/ hides everything under it.
const REF_DENY_DIRS = new Set([".git", "node_modules", ".ssh", ".aws", ".gnupg"]);
const REF_DENY_NAMES = new Set([".npmrc", ".netrc", ".git-credentials", ".pypirc"]);
const REF_DENY_EXT = /\.(pem|key|p12|pfx|jks|keystore|env)$/;
const REF_DENY_PREFIX = /^(\.env|id_|credentials|secrets)/;
const refDenied = (p) => p.split("/").some((raw) => {
  const s = raw.toLowerCase().replace(/[. ]+$/, "");
  return REF_DENY_DIRS.has(s) || REF_DENY_NAMES.has(s) || REF_DENY_EXT.test(s) || REF_DENY_PREFIX.test(s) || s.includes(".tfstate");
});
const REF_MAX_BYTES = 1024 * 1024;
const REF_MAX_LINES = 80;
const REF_CONTEXT = 6; // lines around `line` when the ref has no end
// The paths the state cites, and only where the page renders them: code refs in `refs` on a
// question or an agent thread message; figure node refs ("ref": "path:line" on a flow figure's
// nodes or a compare figure's panel nodes) in the blocks of a question or an agent message; and
// [[path:line]] chips in the text fields the page renders (see chipTexts). GET /ref serves only
// these, so a stale or tampered project root, or a ref the page never shows (an unrendered
// question key, say), still exposes nothing the agent did not show.
const CHIP = /\[\[([^\[\]\s:]+):(\d{1,7})(?:-(\d{1,7}))?\]\]/g;
const NODE_REF = /^([^\s:]+):\d{1,7}(?:-\d{1,7})?$/;
const asList = (v) => (Array.isArray(v) ? v : []);
// Block fields that never render as markdown (so never as a chip): enums, links, a code block's
// text and a metric's value. A figure block's only text the page renders as markdown is its caption.
const BLOCK_PLAIN = new Set(["type", "fold", "tone", "style", "lang", "href", "verdict", "value", "highlight", "done"]);
function chipTexts(q) {
  const out = [];
  const add = (v) => { if (typeof v === "string") out.push(v); };
  const deep = (v, depth = 0) => {
    if (depth > 6) return;
    if (typeof v === "string") return out.push(v);
    if (Array.isArray(v)) return v.forEach((x) => deep(x, depth + 1));
    if (isObj(v)) for (const [k, x] of Object.entries(v)) if (!BLOCK_PLAIN.has(k)) deep(x, depth + 1);
  };
  const blocks = (list) => asList(list).filter(isObj).forEach((b) => {
    if (b.type === "figure") return add(b.caption);
    if (b.type === "code") return add(b.caption);
    deep(b);
  });
  for (const k of ["body", "tldr", "breaks"]) add(q[k]);
  if (isObj(q.rec)) { add(q.rec.why); add(q.rec.text); }
  asList(q.recHistory).filter(isObj).forEach((h) => add(h.replacedBecause));
  if (isObj(q.context)) Object.values(q.context).forEach(add);
  asList(q.options).filter(isObj).forEach((o) => {
    for (const k of ["text", "price", "fit", "undo", "breaks", "detail"]) add(o[k]);
    asList(o.pros).forEach(add); asList(o.cons).forEach(add);
  });
  asList(q.unknowns).filter(isObj).forEach((u) => { add(u.text); add(u.how); });
  asList(q.rejected).filter(isObj).forEach((r) => { add(r.text); add(r.why); });
  if (isObj(q.answer)) add(q.answer.text);
  if (isObj(q.explore)) {
    add(q.explore.against); add(q.explore.scenario);
    asList(q.explore.rows).filter(isObj).forEach((r) => { asList(r.pros).forEach(add); asList(r.cons).forEach(add); });
  }
  blocks(q.blocks);
  asList(q.thread).filter(isObj).forEach((m) => { add(m.text); if (m.who === "agent") blocks(m.blocks); });
  return out;
}
function figureNodeRefs(list) {
  const out = [];
  for (const b of asList(list)) {
    if (!isObj(b) || b.type !== "figure") continue;
    const nodes = b.kind === "flow" ? asList(b.nodes) : b.kind === "compare" ? asList(b.panels).flatMap((p) => (isObj(p) ? asList(p.nodes) : [])) : [];
    for (const n of nodes) if (isObj(n) && typeof n.ref === "string") out.push(n.ref);
  }
  return out;
}
function referencedPaths(state) {
  const out = new Set();
  const chips = (s) => { if (typeof s === "string" && s.includes("[[")) for (const m of s.matchAll(CHIP)) if (refPathOk(m[1])) out.add(m[1]); };
  const codeRefs = (list) => { for (const r of asList(list)) if (isObj(r) && r.kind === "code" && refPathOk(r.path)) out.add(r.path); };
  const nodeRefs = (list) => { for (const ref of figureNodeRefs(list)) { const m = NODE_REF.exec(ref); if (m && refPathOk(m[1])) out.add(m[1]); } };
  if (!isObj(state)) return out;
  for (const q of asList(state.questions)) {
    if (!isObj(q)) continue;
    codeRefs(q.refs); nodeRefs(q.blocks);
    for (const m of asList(q.thread)) if (isObj(m) && m.who === "agent") { codeRefs(m.refs); nodeRefs(m.blocks); }
    chipTexts(q).forEach(chips);
  }
  if (isObj(state.context)) Object.values(state.context).forEach(chips); // the grill-wide context shows on every card
  return out;
}
function refSnippet(project, q, referenced) {
  const fail = (status, error) => ({ status, body: { error } });
  const rel = q.get("path") || "", line = Number(q.get("line")), endArg = q.get("end");
  if (!refPathOk(rel)) return fail(400, "path must be a file path relative to the project root");
  if (!Number.isInteger(line) || line < 1) return fail(400, "line must be a whole number ≥ 1");
  const end = endArg === null || endArg === "" ? null : Number(endArg);
  if (end !== null && !(Number.isInteger(end) && end >= line && end - line <= REF_LIMITS.span)) return fail(400, `end must be a whole number from line to line + ${REF_LIMITS.span}`);
  if (!referenced.has(rel)) return fail(403, "not referenced");
  const denied = refDenied;
  const DENIED = "denied: secrets, .git and node_modules are never shown";
  if (denied(rel)) return fail(403, DENIED);
  if (!project) return fail(404, "not found: state.json names no project root");
  let root, real;
  try { root = fs.realpathSync(project); } catch { return fail(404, "not found: the project root is gone"); }
  try { real = fs.realpathSync(path.join(root, rel)); } catch { return fail(404, "not found"); }
  const inside = path.relative(root, real);
  if (!inside || inside === ".." || inside.startsWith(".." + path.sep) || path.isAbsolute(inside)) return fail(403, "outside the project");
  if (denied(inside.split(path.sep).join("/"))) return fail(403, DENIED);
  const stat = fs.statSync(real);
  if (!stat.isFile()) return fail(404, "not found: not a file");
  // A hard link has no realpath of its own to check: the same bytes may be a secret elsewhere.
  if (stat.nlink > 1) return fail(403, "denied: a hard-linked file is never shown");
  if (stat.size > REF_MAX_BYTES) return fail(413, "file too large (over 1 MB)");
  const buf = fs.readFileSync(real);
  if (buf.subarray(0, 8192).includes(0)) return fail(415, "binary file");
  const all = buf.toString("utf8").split(/\r?\n/);
  if (all.length > 1 && all[all.length - 1] === "") all.pop();
  const total = all.length;
  if (line > total) return fail(416, `line ${line} is past the end of the file (${total} lines)`);
  const last = Math.min(end ?? line, total);
  // A single line gets REF_CONTEXT lines on each side; a range gets a little context too, and a
  // range longer than REF_MAX_LINES is cut to its first REF_MAX_LINES lines.
  const pad = end === null ? REF_CONTEXT : 3;
  let start = Math.max(1, line - pad), stop = Math.min(total, last + pad);
  if (stop - start + 1 > REF_MAX_LINES) { start = line; stop = Math.min(total, line + REF_MAX_LINES - 1); }
  return { status: 200, body: { path: rel, start, end: stop, line, last: Math.min(last, stop), total, lines: all.slice(start - 1, stop) } };
}

// ---- serve --detach (wait mode, every OS) ----
// A server started as a harness background task, or with a shell `&` that keeps the harness's
// pipes open, can hold the agent's turn so `wait` never runs (issue #33). Instead this process
// starts the same server as a detached child with its output in serve.log and no inherited pipes,
// waits until it is listening, prints its ready line, and exits.
async function runningServer(session) {
  let info;
  try { info = JSON.parse(fs.readFileSync(path.join(session, "server.json"), "utf8")); } catch { return null; }
  if (!info || !info.url || !info.pid || !alive(info.pid)) return null;
  try { // the pid may have been reused: trust it only if the server at that url answers for this session
    const probe = new URL(info.url); probe.pathname = "/listener"; // keeps a --host URL's ?t= token
    const r = await fetch(probe, { signal: AbortSignal.timeout(2000) });
    return r.ok && (await r.json()).session === session ? info : null;
  } catch { return null; }
}
async function serveDetached(session) {
  const serverFile = path.join(session, "server.json");
  const log = path.join(session, "serve.log");
  const running = await runningServer(session);
  if (running) return print({ type: "ready", url: running.url, session, ...(running.lanUrl ? { lanUrl: running.lanUrl } : {}), pid: running.pid, log, already: true });
  const out = fs.openSync(log, "w");
  // windowsHide: no console window on Windows. detached: its own process group (POSIX: a new
  // session, so a closing terminal's SIGHUP does not reach it).
  const child = spawn(process.execPath, [SELF, ...process.argv.slice(2).filter((a) => a !== "--detach")],
    { detached: true, stdio: ["ignore", out, out], windowsHide: true });
  fs.closeSync(out);
  let exited = null;
  child.on("exit", (code, signal) => { exited = signal || `exit ${code}`; });
  child.on("error", (e) => { exited = e.message; });
  const lastLogLine = () => {
    try { return (fs.readFileSync(log, "utf8").trim().split("\n").pop() || "").replace(/^grill: /, ""); } catch { return ""; }
  };
  const fail = (why) => { const last = oneLine(lastLogLine()); die(`serve --detach: ${why}${last ? `: ${last}` : ""}; see ${log}`, 1); };
  const deadline = Date.now() + 10_000;
  for (;;) {
    let info = null;
    try { info = JSON.parse(fs.readFileSync(serverFile, "utf8")); } catch { /* not written yet */ }
    if (info && info.pid === child.pid && info.url) {
      child.unref();
      return print({ type: "ready", url: info.url, session, ...(info.lanUrl ? { lanUrl: info.lanUrl } : {}), pid: child.pid, log });
    }
    if (exited) return fail(`the server stopped before it was ready (${exited})`);
    if (Date.now() > deadline) { try { process.kill(child.pid); } catch { /* already gone */ } return fail("the server did not start within 10s"); }
    await sleep(50);
  }
}

// ---- wait (blocking, for agents without a Monitor tool) ----
function cmdWait(o) {
  const session = mustSession(o);
  const events = path.join(session, "events.jsonl");
  // No --after: everything already on disk counts as seen, snapshotted here at startup. A send
  // that lands while this process is still booting is therefore waited past rather than
  // returned, which is why wait mode passes --after <agent.handled> explicitly.
  const after = o.after !== undefined && o.after !== true ? Number(o.after) : lastSeq(events);
  const deadline = Date.now() + Number(o.timeout !== undefined && o.timeout !== true ? o.timeout : 480) * 1000;
  // The heartbeat tells the page an agent is listening (see listenerOf). A failed write only
  // costs one beat, so it never stops the wait.
  const listenerFile = path.join(session, "listener.json");
  let beat = 0;
  const tick = () => {
    if (Date.now() - beat >= HEARTBEAT_MS) {
      beat = Date.now();
      try { writeJson(listenerFile, { via: "wait", pid: process.pid, at: new Date().toISOString() }); } catch { /* next beat */ }
    }
    for (const { line, ev } of readEvents(events)) {
      if ((Number(ev.seq) || 0) > after) { process.stdout.write(line + "\n"); process.exit(0); }
    }
    if (Date.now() >= deadline) process.exit(3);
    setTimeout(tick, 250);
  };
  tick();
}

function rememberedPort(serverFile) {
  try { const p = Number(JSON.parse(fs.readFileSync(serverFile, "utf8")).port); return Number.isInteger(p) && p > 0 ? p : 0; } catch { return 0; }
}

// ---- url ----
function alive(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }
function cmdUrl(o) {
  const session = mustSession(o);
  const serverFile = path.join(session, "server.json");
  const deadline = Date.now() + Number(o.timeout !== undefined && o.timeout !== true ? o.timeout : 5) * 1000;
  const tick = () => {
    try {
      const info = JSON.parse(fs.readFileSync(serverFile, "utf8"));
      if (info.url && (!info.pid || alive(info.pid))) {
        process.stdout.write(info.url + "\n");
        if (o.all && info.lanUrl) process.stdout.write(info.lanUrl + "\n");
        process.exit(0);
      }
    } catch { /* not there yet */ }
    if (Date.now() >= deadline) die(`no running server for ${session}`, 1);
    setTimeout(tick, 100);
  };
  tick();
}

// ---- patch (the agent's only way to write state.json) ----
// The agent sends only what changed, so the whole state never passes through its context.
//   null deletes a key, at any level
//   agent, visual: merge one level (visual.thread and visual.queued append)
//   questions: keyed by id. A known id merges one level (its thread appends). An unknown id
//     with a title is a new question, appended with defaults; without a title it is an error.
//   terms: keyed by term; a known term is replaced whole, a new one appended
//   any other key: replaced whole
// Before the merge, the server stamps the times the agent leaves out (see stampTimes).
class PatchError extends Error {}
const bad = (msg) => { throw new PatchError(msg); };
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const oneLine = (s) => String(s).replace(/\s+/g, " ").trim();
const fieldsOf = (p, where) => {
  if (Object.hasOwn(p, "__proto__")) bad(`"__proto__" in ${where} is not a state.json field`);
  return Object.entries(p);
};
// A value written whole carries no null-valued keys: null means "delete" everywhere.
const clean = (v) => (Array.isArray(v) ? v.map(clean)
  : isObj(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null).map(([k, x]) => [k, clean(x)])) : v);
const newQuestionDefaults = () => ({ status: "open", deps: [], options: [], thread: [], durable: false, updated: false });
const THREAD = ["thread"];
const VISUAL_APPENDS = ["thread", "queued"];

// Agents do not reliably know the current time, so the server stamps every time the patch
// leaves out (or gives as null); an explicit time in the patch always wins:
//   agent.since          when the patch gives agent.status
//   <q>.explore.at       when the patch gives a question's explore
//   visual.at            when the patch changes visual.version
//   visual.drawing.since when the patch gives visual.drawing
//   finished.at          when the patch gives finished
//   at on each appended message in a question's thread or visual.thread
// Returns a stamped copy of the patch; shapes it does not recognise are left for the merge
// and validation to reject.
function stampTimes(p, state, now) {
  const fill = (o, k) => (isObj(o) && o[k] == null ? { ...o, [k]: now } : o);
  const messages = (list) => (Array.isArray(list) ? list.map((m) => fill(m, "at")) : list);
  const out = { ...p };
  if (isObj(out.agent) && out.agent.status != null) out.agent = fill(out.agent, "since");
  if (isObj(out.finished)) out.finished = fill(out.finished, "at");
  if (Array.isArray(out.questions)) {
    out.questions = out.questions.map((q) => {
      if (!isObj(q)) return q;
      const s = { ...q };
      if (isObj(s.explore)) s.explore = fill(s.explore, "at");
      if ("thread" in s) s.thread = messages(s.thread);
      return s;
    });
  }
  if (isObj(out.visual)) {
    let v = { ...out.visual };
    const current = isObj(state) && isObj(state.visual) ? state.visual.version : undefined;
    if (v.version != null && v.version !== current) v = fill(v, "at");
    if (isObj(v.drawing)) v.drawing = fill(v.drawing, "since");
    if ("thread" in v) v.thread = messages(v.thread);
    out.visual = v;
  }
  return out;
}

function appendTo(current, added, where) {
  if (!Array.isArray(added)) bad(`${where} in a patch must be an array of the new entries to append`);
  if (current !== undefined && !Array.isArray(current)) bad(`${where} in state.json is not an array`);
  return [...(current || []), ...added.map(clean)];
}
// One level: each key given replaces that key (null deletes it); keys in `appends` append.
function mergeOne(current, p, where, appends = []) {
  if (!isObj(p)) bad(`${where} in a patch must be an object`);
  const out = isObj(current) ? { ...current } : {};
  for (const [k, v] of fieldsOf(p, where)) {
    if (v === null) delete out[k];
    else if (appends.includes(k)) out[k] = appendTo(out[k], v, `${where}.${k}`);
    else out[k] = clean(v);
  }
  return out;
}
// A recommendation's identity: its option key(s) as a set, and its text. A change of identity on a
// question that already had a rec needs rec.changed (why it changed); the server then keeps the
// replaced rec in recHistory (newest last, at most REC_HISTORY_MAX). A rewrite of only the why is
// not a change. The agent never writes recHistory itself.
const REC_HISTORY_MAX = 10;
const recSig = (r) => JSON.stringify([(Array.isArray(r.options) ? r.options.map(String) : typeof r.option === "string" && r.option ? [r.option] : []).sort(),
  typeof r.text === "string" ? r.text.trim() : ""]);
const recLabel = (r) => (Array.isArray(r.options) && r.options.length ? r.options.join(" + ") : typeof r.option === "string" && r.option ? r.option
  : typeof r.text === "string" && r.text.trim() ? JSON.stringify(oneLine(r.text).slice(0, 40)) : "none");
// A rec of the wrong shape is left to validateState, so its error names the field.
const recShapeOk = (r) => isObj(r) && ["option", "text"].every((k) => r[k] === undefined || typeof r[k] === "string")
  && (r.options === undefined || (Array.isArray(r.options) && r.options.every((x) => typeof x === "string")));
function trackRec(prev, q, p, now) {
  if (!("rec" in p) || !recShapeOk(prev.rec) || !recShapeOk(q.rec) || recSig(prev.rec) === recSig(q.rec)) return q;
  const why = q.rec.changed;
  if (typeof why !== "string" || !why.trim()) bad(`${q.id}.rec changes the recommendation (${recLabel(prev.rec)} → ${recLabel(q.rec)}), so it needs rec.changed: one line on why it changed`);
  // rec.changed stays on the rec, so a move that repeats it would explain this change with the last one's reason.
  if (typeof prev.rec.changed === "string" && prev.rec.changed.trim() === why.trim()) bad(`${q.id}.rec.changed repeats the reason of the previous change; say why the recommendation moves now (${recLabel(prev.rec)} → ${recLabel(q.rec)})`);
  const was = {};
  for (const k of ["option", "options", "text", "why"]) if (prev.rec[k] !== undefined) was[k] = prev.rec[k];
  was.at = now; was.replacedBecause = why.trim();
  if (prev.recHistory !== undefined && !Array.isArray(prev.recHistory)) bad(`${q.id}.recHistory in state.json is not an array`);
  return { ...q, recHistory: [...(prev.recHistory || []), was].slice(-REC_HISTORY_MAX) };
}
// blocksAppend / refsAppend: append to a question's blocks / refs instead of replacing them, so a
// figure added later does not mean resending every block. They are folded into blocks / refs here
// and never stored; giving both forms of one list in a patch is an error.
const APPEND_FORMS = [["blocksAppend", "blocks"], ["refsAppend", "refs"]];
function foldAppends(prev, p) {
  let out = p;
  for (const [ak, k] of APPEND_FORMS) {
    if (!Object.hasOwn(p, ak)) continue;
    if (Object.hasOwn(p, k)) bad(`${p.id}: give ${k} (replace) or ${ak} (append), not both`);
    if (!Array.isArray(p[ak])) bad(`${p.id}.${ak} must be an array of the new ${k} to append`);
    if (prev && prev[k] !== undefined && !Array.isArray(prev[k])) bad(`${p.id}.${k} in state.json is not an array`);
    const { [ak]: added, ...rest } = out;
    out = { ...rest, [k]: [...((prev && prev[k]) || []), ...added] };
  }
  return out;
}
// fresh (optional Map, filled here): per question id, which of its blocks and thread messages this
// patch gave — { blocks: first new block index (Infinity: none), thread: first new message index }.
// Checks that depend on things outside the block (figure files on disk, a thread figure's option
// letters) run only on those, so a later patch never fails on content it did not send.
function patchQuestions(current, list, now, fresh) {
  if (!Array.isArray(list)) bad("questions in a patch must be an array of entries, each with an id");
  if (!Array.isArray(current)) bad("questions in state.json is not an array");
  const qs = current.slice();
  for (const raw of list) {
    if (!isObj(raw) || typeof raw.id !== "string" || !raw.id) bad("every question entry in a patch needs a string id");
    if (Object.hasOwn(raw, "recHistory")) bad(`${raw.id}.recHistory is kept by the server; change rec (with rec.changed) and it records the old one`);
    const i = qs.findIndex((q) => isObj(q) && q.id === raw.id);
    const prev = i >= 0 ? qs[i] : null;
    const p = foldAppends(prev, raw);
    const len = (k) => (prev && Array.isArray(prev[k]) ? prev[k].length : 0);
    const mark = () => {
      if (!fresh) return;
      const was = fresh.get(p.id) || { blocks: Infinity, thread: Infinity };
      const blocks = !prev ? 0 : Object.hasOwn(raw, "blocks") ? 0 : Object.hasOwn(raw, "blocksAppend") ? len("blocks") : Infinity;
      const thread = !prev ? 0 : Object.hasOwn(raw, "thread") ? len("thread") : Infinity;
      fresh.set(p.id, { blocks: Math.min(was.blocks, blocks), thread: Math.min(was.thread, thread) });
    };
    if (prev) { qs[i] = trackRec(prev, mergeOne(prev, p, p.id, THREAD), p, now); mark(); continue; }
    if (p.title == null) {
      const ids = qs.map((q) => q && q.id).join(", ") || "none yet";
      bad(`no question ${JSON.stringify(p.id)} in state.json (ids: ${ids}); a new question needs round, title, and rec`);
    }
    const missing = ["round", "rec"].filter((k) => p[k] == null);
    if (missing.length) bad(`new question ${p.id} needs ${missing.join(" and ")}`);
    const q = mergeOne({}, p, p.id, THREAD);
    for (const [k, d] of Object.entries(newQuestionDefaults())) if (!(k in q)) q[k] = d;
    qs.push(q);
    mark();
  }
  return qs;
}
function patchTerms(current, list) {
  if (!Array.isArray(list)) bad("terms in a patch must be an array of entries, each with a term");
  if (current != null && !Array.isArray(current)) bad("terms in state.json is not an array");
  const ts = (current || []).slice();
  for (const t of list) {
    if (!isObj(t) || typeof t.term !== "string" || !t.term) bad("every term entry in a patch needs a string term");
    const i = ts.findIndex((x) => isObj(x) && x.term === t.term);
    if (i >= 0) ts[i] = clean(t); else ts.push(clean(t));
  }
  return ts;
}
// Set once by `new` and never by a patch: project is the root GET /ref reads files under, and
// created (with project) keys the page's local storage. key and id are refused too, should a
// state.json ever carry them.
const IMMUTABLE = ["project", "created", "key", "id"];
function applyPatch(state, p, now, fresh) {
  if (!isObj(p)) bad("the patch must be a JSON object shaped like state.json");
  for (const k of IMMUTABLE) {
    if (Object.hasOwn(p, k) && JSON.stringify(p[k]) !== JSON.stringify(state[k])) bad(`${k} is set by \`new\` and cannot be changed by a patch`);
  }
  const out = { ...state };
  for (const [k, v] of fieldsOf(stampTimes(p, state, now), "the patch")) {
    if (v === null) delete out[k];
    else if (k === "agent") out.agent = mergeOne(out.agent, v, "agent");
    else if (k === "visual") out.visual = mergeOne(out.visual, v, "visual", VISUAL_APPENDS);
    else if (k === "questions") out.questions = patchQuestions(out.questions, v, now, fresh);
    else if (k === "terms") out.terms = patchTerms(out.terms, v);
    else out[k] = clean(v);
  }
  return out;
}

// The shape the page and SKILL.md rely on (the schema at the end of SKILL.md). Every field the
// page reads is checked for the type the render uses it as: a list it maps is an array, and text
// it shows is a string. Text goes through String() on the page, which throws on an object whose
// own toString is not a function, so "any value" is not safe there. Optional fields stay optional.
const STATUSES = ["open", "answered", "deferred", "reopened"];
const ANSWER_KINDS = ["accept", "option", "text"];
// Importance levels and option ratings. A grill without `axes` uses these four; a question
// without `level` and an option without `ratings` render as before (no pill, no chips).
const LEVELS = ["skim", "check", "careful", "yours"];
const RATINGS = ["good", "mixed", "poor", "na"];
// What a wrong pick costs the system; the page sorts a round by it (missing ranks as medium).
const IMPACTS = ["blocker", "high", "medium", "low"];
const DEFAULT_AXES = [{ key: "ux", name: "User experience" }, { key: "correct", name: "Technical correctness" }, { key: "risk", name: "Risk" }, { key: "cost", name: "Cost" }];
// Content blocks (docs/rich-grill-design.md, "Content blocks"): on a question (≤ 12) and on an
// agent thread message (≤ 4). Every block is {type, fold?, …}; unknown fields are rejected so a
// typo fails loudly instead of rendering nothing. Text fields are block markdown on the page.
const EXPLORE_TEXT_MAX = 1200; // explore.against and explore.scenario (devil's advocate)
const BLOCK_LIMITS = { question: 12, message: 4, text: 4000, short: 200, items: 20, columns: 8, rows: 40, code: 8000, detail: 2000 };
const CALLOUT_TONES = ["info", "tip", "insight", "warn", "risk"];
const SCALE_TONES = ["good", "mixed", "poor", "neutral"];
const VERDICTS = ["use", "consider", "avoid"];
const LIST_STYLES = ["bullet", "numbered", "check"];
const BLOCK_FIELDS = {
  callout: ["tone", "title", "text"], list: ["style", "items"], table: ["columns", "rows", "caption", "highlight"],
  code: ["lang", "text", "caption"], quote: ["text", "source", "href"], beforeAfter: ["before", "after"],
  metric: ["items"], steps: ["items"], scenario: ["title", "text", "outcome", "tone"], patterns: ["items"], figure: null,
};
const BLOCK_TYPES = Object.keys(BLOCK_FIELDS);
// The self-contained card (docs/grill-3000-design.md, Q7–Q10): per option pros / cons (strongest
// first) and price; per question context { now, limits, affects, decided } and unknowns; the
// grill-wide context { product, stack, limits } at the top level. All optional; unknown keys are
// rejected so a typo fails loudly instead of rendering nothing.
const CARD_LIMITS = { args: 6, arg: 240, price: 200, fit: 200, undo: 200, ctx: 240, grillCtx: 600, unknowns: 8, unknown: 240, rejected: 6, rejectedText: 240 };
const QUESTION_CONTEXT_KEYS = ["now", "limits", "affects", "decided"];
const GRILL_CONTEXT_KEYS = ["product", "stack", "limits"];
const UNKNOWN_KEYS = ["text", "how", "userOnly"];
// Options dropped before they became cards: shown in the Path tab under Rejected early.
const REJECTED_KEYS = ["text", "why"];
// Every key a stored question, option and rec may carry (schema.md). A typo or a field the page does
// not render is rejected, so nothing hides in state.json unseen. blocksAppend / refsAppend are folded
// into blocks / refs before the state is stored, so they never reach this check.
const QUESTION_KEYS = ["id", "round", "deps", "title", "body", "tldr", "impact", "breaks", "level", "levelReason", "context", "options",
  "unknowns", "rejected", "multi", "rec", "recHistory", "blocks", "refs", "status", "durable", "updated", "answer", "explore", "thread"];
const OPTION_KEYS = ["k", "text", "ratings", "breaks", "detail", "pros", "cons", "price", "fit", "undo"];
const REC_KEYS = ["option", "options", "text", "why", "changed"];
const knownKeys = (o, keys, where) => {
  for (const k of Object.keys(o)) if (!keys.includes(k)) bad(`${where}: unknown field "${k}" (allowed: ${keys.join(", ")}); drop it with null`);
};
function validateContext(c, where, keys, limit) {
  if (!isObj(c)) bad(`${where} must be an object with any of ${keys.join(", ")}`);
  const ks = Object.keys(c);
  if (!ks.length) bad(`${where} is empty; give at least one of ${keys.join(", ")}, or drop it (null)`);
  for (const k of ks) {
    if (!keys.includes(k)) bad(`${where}: unknown field "${k}" (allowed: ${keys.join(", ")})`);
    if (typeof c[k] !== "string" || !c[k].trim() || c[k].length > limit) bad(`${where}.${k} must be a non-empty string of at most ${limit} chars`);
  }
}
const HTTP_URL = /^https?:\/\/[^\s"'<>]+$/;
const FIGURE_FILE_MAX = 200 * 1024;
// ctx: { options: the question's option letters (null: skip the compare-panel letter check),
// session: the session folder, filesFrom: check figure files on disk for blocks from this index on }.
function validateBlocks(list, where, max, ctx) {
  const need = (ok, msg) => { if (!ok) bad(msg); };
  need(Array.isArray(list), `${where} must be an array of blocks`);
  need(list.length <= max, `${where} has ${list.length} blocks; at most ${max}`);
  const text = (v, at, limit = BLOCK_LIMITS.text) => need(typeof v === "string" && v.trim() !== "" && v.length <= limit, `${at} must be a non-empty string of at most ${limit} chars`);
  const opt = (o, k, at, limit = BLOCK_LIMITS.short) => { if (k in o) text(o[k], `${at}.${k}`, limit); };
  const oneOf = (v, at, enums) => need(enums.includes(v), `${at} must be one of ${enums.join("|")}`);
  const fields = (o, at, allowed, required = []) => {
    need(isObj(o), `${at} must be an object`);
    for (const k of Object.keys(o)) need(allowed.includes(k), `${at}: unknown field "${k}" (allowed: ${allowed.join(", ")})`);
    for (const k of required) need(o[k] !== undefined, `${at} needs "${k}"`);
  };
  const items = (v, at, limit = BLOCK_LIMITS.items) => need(Array.isArray(v) && v.length >= 1 && v.length <= limit, `${at} must be an array of 1–${limit} items`);
  list.forEach((b, i) => {
    const at = `${where}[${i}]`;
    need(isObj(b), `${at} must be an object {"type", …}`);
    need(typeof b.type === "string" && Object.hasOwn(BLOCK_FIELDS, b.type), `${at}.type ${JSON.stringify(b.type ?? null)} is not a block type (allowed: ${BLOCK_TYPES.join(", ")})`);
    const w = `${at} (${b.type})`;
    if ("fold" in b) need(typeof b.fold === "boolean", `${w}.fold must be true or false`);
    if (b.type === "figure") {
      const { type, fold, ...spec } = b;
      const e = validateFigure(spec);
      if (e) bad(`${w}: ${e}`);
      if (spec.kind === "compare" && ctx.options) for (const [j, p] of spec.panels.entries()) {
        need(ctx.options.includes(p.option), `${w}.panels[${j}].option ${JSON.stringify(p.option)} is not an option of this question (options: ${ctx.options.join(", ") || "none"})`);
      }
      if (spec.file !== undefined && ctx.session && i >= (ctx.filesFrom ?? Infinity)) {
        const root = path.join(ctx.session, "figures");
        let real = null, size = 0;
        try { real = fs.realpathSync(path.join(ctx.session, spec.file)); size = fs.statSync(real).size; } catch {}
        need(real !== null, `${w}.file ${spec.file} does not exist in the session folder (${ctx.session})`);
        let rootReal = root; try { rootReal = fs.realpathSync(root); } catch {}
        need(path.dirname(real) === rootReal && fs.statSync(real).isFile(), `${w}.file ${spec.file} must be a regular file inside the session's figures/ folder`);
        need(size <= FIGURE_FILE_MAX, `${w}.file ${spec.file} is ${Math.ceil(size / 1024)} KB; at most 200 KB`);
      }
      return;
    }
    const allowed = ["type", "fold", ...BLOCK_FIELDS[b.type]];
    switch (b.type) {
      case "callout":
        fields(b, w, allowed, ["tone", "text"]); oneOf(b.tone, `${w}.tone`, CALLOUT_TONES); opt(b, "title", w); text(b.text, `${w}.text`);
        break;
      case "list": {
        fields(b, w, allowed, ["items"]);
        if ("style" in b) oneOf(b.style, `${w}.style`, LIST_STYLES);
        items(b.items, `${w}.items`);
        b.items.forEach((it, j) => {
          const iw = `${w}.items[${j}]`;
          if (typeof it === "string") return text(it, iw);
          need(b.style === "check", `${iw} must be a string (only check items may be {"text","done"})`);
          fields(it, iw, ["text", "done"], ["text"]); text(it.text, `${iw}.text`);
          if ("done" in it) need(typeof it.done === "boolean", `${iw}.done must be true or false`);
        });
        break;
      }
      case "table":
        fields(b, w, allowed, ["columns", "rows"]);
        items(b.columns, `${w}.columns`, BLOCK_LIMITS.columns);
        b.columns.forEach((c, j) => text(c, `${w}.columns[${j}]`));
        need(Array.isArray(b.rows) && b.rows.length >= 1 && b.rows.length <= BLOCK_LIMITS.rows, `${w}.rows must be an array of 1–${BLOCK_LIMITS.rows} rows`);
        b.rows.forEach((r, j) => {
          need(Array.isArray(r) && r.length === b.columns.length, `${w}.rows[${j}] must be an array of ${b.columns.length} cells (one per column)`);
          r.forEach((c, k) => need(typeof c === "string" && c.length <= BLOCK_LIMITS.text, `${w}.rows[${j}][${k}] must be a string`));
        });
        opt(b, "caption", w);
        if ("highlight" in b) need(Number.isInteger(b.highlight) && b.highlight >= 0 && b.highlight < b.columns.length, `${w}.highlight must be a column index 0–${b.columns.length - 1}`);
        break;
      case "code":
        fields(b, w, allowed, ["text"]); text(b.text, `${w}.text`, BLOCK_LIMITS.code); opt(b, "caption", w);
        if ("lang" in b) need(typeof b.lang === "string" && /^[A-Za-z0-9_+#.-]{1,24}$/.test(b.lang), `${w}.lang must be a short language name like "ts" or "sql"`);
        break;
      case "quote":
        fields(b, w, allowed, ["text"]); text(b.text, `${w}.text`); opt(b, "source", w);
        if ("href" in b) need(typeof b.href === "string" && HTTP_URL.test(b.href), `${w}.href must be an http(s) URL`);
        break;
      case "beforeAfter":
        fields(b, w, allowed, ["before", "after"]);
        for (const k of ["before", "after"]) { fields(b[k], `${w}.${k}`, ["title", "text"], ["text"]); opt(b[k], "title", `${w}.${k}`); text(b[k].text, `${w}.${k}.text`); }
        break;
      case "metric":
        fields(b, w, allowed, ["items"]); items(b.items, `${w}.items`, 8);
        b.items.forEach((it, j) => {
          const iw = `${w}.items[${j}]`;
          fields(it, iw, ["label", "value", "hint", "tone"], ["label", "value"]); text(it.label, `${iw}.label`, 80);
          need((typeof it.value === "string" && it.value.trim() !== "" && it.value.length <= 40) || Number.isFinite(it.value), `${iw}.value must be a short string (≤ 40 chars) or a number`);
          opt(it, "hint", iw, 300); if ("tone" in it) oneOf(it.tone, `${iw}.tone`, SCALE_TONES);
        });
        break;
      case "steps":
        fields(b, w, allowed, ["items"]); items(b.items, `${w}.items`);
        b.items.forEach((it, j) => { const iw = `${w}.items[${j}]`; fields(it, iw, ["title", "text"], ["title"]); text(it.title, `${iw}.title`, BLOCK_LIMITS.short); opt(it, "text", iw, BLOCK_LIMITS.text); });
        break;
      case "scenario":
        fields(b, w, allowed, ["text"]); opt(b, "title", w); text(b.text, `${w}.text`); opt(b, "outcome", w, BLOCK_LIMITS.text);
        if ("tone" in b) oneOf(b.tone, `${w}.tone`, SCALE_TONES);
        break;
      case "patterns":
        fields(b, w, allowed, ["items"]); items(b.items, `${w}.items`, 10);
        b.items.forEach((it, j) => {
          const iw = `${w}.items[${j}]`;
          fields(it, iw, ["name", "text", "verdict", "href"], ["name", "text", "verdict"]);
          text(it.name, `${iw}.name`, BLOCK_LIMITS.short); text(it.text, `${iw}.text`); oneOf(it.verdict, `${iw}.verdict`, VERDICTS);
          if ("href" in it) need(typeof it.href === "string" && HTTP_URL.test(it.href), `${iw}.href must be an http(s) URL`);
        });
        break;
    }
  });
}
// References (docs/rich-grill-design.md, "References"): on a question (≤ 12) and on an agent thread
// message (≤ 6). A code ref names a file under the session's project root (the page fetches the
// snippet from GET /ref); a web ref is an http(s) link.
const REF_LIMITS = { question: 12, message: 6, span: 200, note: 300, title: 200 };
// Same rule as the page's [[path:line]] chips: relative, plain characters, no "." or ".." segment.
const REF_PATH = /^[A-Za-z0-9_@+.-]+(?:\/[A-Za-z0-9_@+.-]+)*$/;
const refPathOk = (p) => typeof p === "string" && p.length <= 240 && REF_PATH.test(p) && !p.split("/").some((x) => x === "." || x === "..");
function validateRefs(list, where, max) {
  const need = (ok, msg) => { if (!ok) bad(msg); };
  need(Array.isArray(list), `${where} must be an array of refs ({"kind":"code","path","line"} or {"kind":"web","href"})`);
  need(list.length <= max, `${where} has ${list.length} refs; at most ${max}`);
  list.forEach((r, i) => {
    const w = `${where}[${i}]`;
    need(isObj(r) && (r.kind === "code" || r.kind === "web"), `${w}.kind must be code|web`);
    const allowed = r.kind === "code" ? ["kind", "path", "line", "end", "note"] : ["kind", "href", "title", "note"];
    for (const k of Object.keys(r)) need(allowed.includes(k), `${w} (${r.kind}): unknown field "${k}" (allowed: ${allowed.join(", ")})`);
    const short = (k, limit) => { if (k in r) need(typeof r[k] === "string" && r[k].trim() !== "" && r[k].length <= limit, `${w}.${k} must be a non-empty string of at most ${limit} chars`); };
    short("note", REF_LIMITS.note);
    if (r.kind === "web") {
      need(typeof r.href === "string" && HTTP_URL.test(r.href), `${w}.href must be an http(s) URL`);
      short("title", REF_LIMITS.title);
      return;
    }
    need(refPathOk(r.path), `${w}.path must be a file path relative to the project root (plain characters, no "." or ".." segment), e.g. "src/queue.ts"`);
    need(Number.isInteger(r.line) && r.line >= 1, `${w}.line must be a whole number ≥ 1`);
    if ("end" in r) need(Number.isInteger(r.end) && r.end >= r.line && r.end - r.line <= REF_LIMITS.span, `${w}.end must be a whole number from line (${r.line}) to line + ${REF_LIMITS.span}`);
  });
}
// ctx.session and ctx.fresh (from applyPatch: per question, the blocks and thread messages this
// patch gave): figure files are checked on disk only for blocks the patch gives, and a thread
// figure's compare panels must name the question's letters only in a message appended now (a
// thread is append-only, so an old message must never lock the options). Without ctx.fresh every
// letter is checked and no file is.
function validateState(s, ctx = {}) {
  const need = (ok, msg) => { if (!ok) bad(msg); };
  const str = (v) => typeof v === "string";
  const strs = (v) => Array.isArray(v) && v.every(str);
  const bool = (v) => typeof v === "boolean";
  const count = (v) => Number.isInteger(v) && v >= 0;
  const check = (o, k, ok, msg) => { if (k in o) need(ok(o[k]), msg); };
  const texts = (o, keys, where) => { for (const k of keys) check(o, k, str, `${where}.${k} must be a string`); };
  const messages = (list, where) => {
    need(Array.isArray(list), `${where} must be an array`);
    list.forEach((m, i) => need(isObj(m) && (m.who === "user" || m.who === "agent") && str(m.text) && (m.at === undefined || str(m.at)),
      `${where}[${i}] must be {"who":"user"|"agent","text":"…","at":"ISO"}`));
  };
  for (const k of ["topic", "intent", "doc", "project", "created", "note", "pack"]) check(s, k, str, `${k} must be a string`);
  if ("context" in s) validateContext(s.context, "context", GRILL_CONTEXT_KEYS, CARD_LIMITS.grillCtx);
  if ("finished" in s) {
    need(isObj(s.finished), 'finished must be an object ({"doc","visual","at"})');
    texts(s.finished, ["doc", "visual", "at"], "finished");
  }
  if ("agent" in s) {
    need(isObj(s.agent), "agent must be an object");
    check(s.agent, "status", (v) => v === "waiting" || v === "working", 'agent.status must be "waiting" or "working"');
    check(s.agent, "since", str, "agent.since must be an ISO time string");
    check(s.agent, "handled", count, "agent.handled must be a whole number (the seq of the last handled send)");
  }
  if ("terms" in s) {
    need(Array.isArray(s.terms), "terms must be an array");
    s.terms.forEach((t, i) => {
      need(isObj(t) && str(t.term), `terms[${i}] needs a string term`);
      const w = `term ${JSON.stringify(t.term)}`;
      check(t, "def", str, `${w}: def must be a string`);
      check(t, "avoid", strs, `${w}: avoid must be an array of strings`);
    });
  }
  let axisKeys = DEFAULT_AXES.map((a) => a.key);
  if ("axes" in s) {
    need(Array.isArray(s.axes) && s.axes.length > 0, 'axes must be a non-empty array of {"key","name"}; leave it out (patch null) for the default four');
    const seen = new Set();
    s.axes.forEach((a, i) => {
      need(isObj(a) && str(a.key) && a.key.trim() !== "" && str(a.name) && a.name.trim() !== "", `axes[${i}] must be {"key","name"} with a non-empty string key and name`);
      need(!seen.has(a.key), `axis key ${a.key} appears twice in axes`); seen.add(a.key);
    });
    axisKeys = s.axes.map((a) => a.key);
  }
  need(Array.isArray(s.questions), "questions must be an array");
  const ids = new Set();
  s.questions.forEach((q, i) => {
    need(isObj(q) && str(q.id) && q.id !== "", `questions[${i}] needs a string id`);
    const w = q.id;
    need(!ids.has(w), `question id ${w} appears twice`); ids.add(w);
    need(Number.isFinite(q.round), `${w}.round must be a number`);
    need(str(q.title), `${w}.title must be a string`);
    need(STATUSES.includes(q.status), `${w}.status must be one of ${STATUSES.join("|")}`);
    knownKeys(q, QUESTION_KEYS, w);
    need(isObj(q.rec), `${w}.rec must be an object ({"option","why"}, {"options","why"} or {"text","why"})`);
    knownKeys(q.rec, REC_KEYS, `${w}.rec`);
    texts(q.rec, ["option", "text", "why"], `${w}.rec`);
    check(q.rec, "options", strs, `${w}.rec.options must be an array of option letters`);
    check(q.rec, "changed", (v) => str(v) && v.length <= 300, `${w}.rec.changed must be a string of at most 300 chars: one line on why the recommendation changed`);
    check(q, "recHistory", (v) => Array.isArray(v) && v.length <= REC_HISTORY_MAX && v.every((h) => isObj(h) && str(h.at)), `${w}.recHistory must be the server's list of replaced recs`);
    if ("refs" in q) validateRefs(q.refs, `${w}.refs`, REF_LIMITS.question);
    check(q, "multi", bool, `${w}.multi must be true or false`);
    check(q, "body", str, `${w}.body must be a string`);
    check(q, "deps", strs, `${w}.deps must be an array of question ids`);
    check(q, "options", (v) => Array.isArray(v) && v.every((x) => isObj(x) && str(x.k) && (!("text" in x) || str(x.text))),
      `${w}.options must be an array of {"k","text"} with string k and text`);
    check(q, "level", (v) => LEVELS.includes(v), `${w}.level must be one of ${LEVELS.join("|")}`);
    check(q, "levelReason", str, `${w}.levelReason must be a string`);
    if ("level" in q) need(str(q.levelReason) && q.levelReason.trim() !== "", `${w}.levelReason is required with a level: a short line saying what drove it ("high stakes, close call")`);
    texts(q, ["tldr", "breaks"], w);
    check(q, "tldr", (v) => v.length <= 200, `${w}.tldr is ${String(q.tldr).length} chars; at most 200 (one sentence)`);
    check(q, "breaks", (v) => v.length <= 240, `${w}.breaks is ${String(q.breaks).length} chars; at most 240 (one sentence)`);
    check(q, "impact", (v) => IMPACTS.includes(v), `${w}.impact must be one of ${IMPACTS.join("|")}`);
    if ("context" in q) validateContext(q.context, `${w}.context`, QUESTION_CONTEXT_KEYS, CARD_LIMITS.ctx);
    if ("unknowns" in q) {
      need(Array.isArray(q.unknowns) && q.unknowns.length >= 1 && q.unknowns.length <= CARD_LIMITS.unknowns, `${w}.unknowns must be an array of 1–${CARD_LIMITS.unknowns} items {"text","how","userOnly"}`);
      q.unknowns.forEach((u, j) => {
        const uw = `${w}.unknowns[${j}]`;
        need(isObj(u), `${uw} must be an object {"text","how","userOnly"}`);
        for (const k of Object.keys(u)) need(UNKNOWN_KEYS.includes(k), `${uw}: unknown field "${k}" (allowed: ${UNKNOWN_KEYS.join(", ")})`);
        need(str(u.text) && u.text.trim() !== "" && u.text.length <= CARD_LIMITS.unknown, `${uw}.text must be a non-empty string of at most ${CARD_LIMITS.unknown} chars`);
        check(u, "how", (v) => str(v) && v.trim() !== "" && v.length <= CARD_LIMITS.unknown, `${uw}.how must be a non-empty string of at most ${CARD_LIMITS.unknown} chars: the step that would find out`);
        check(u, "userOnly", bool, `${uw}.userOnly must be true or false`);
      });
    }
    if ("rejected" in q) {
      need(Array.isArray(q.rejected) && q.rejected.length >= 1 && q.rejected.length <= CARD_LIMITS.rejected, `${w}.rejected must be an array of 1–${CARD_LIMITS.rejected} items {"text","why"}: options dropped before they became cards`);
      q.rejected.forEach((r, j) => {
        const rw = `${w}.rejected[${j}]`;
        need(isObj(r), `${rw} must be an object {"text","why"}`);
        for (const k of Object.keys(r)) need(REJECTED_KEYS.includes(k), `${rw}: unknown field "${k}" (allowed: ${REJECTED_KEYS.join(", ")})`);
        for (const k of REJECTED_KEYS) need(str(r[k]) && r[k].trim() !== "" && r[k].length <= CARD_LIMITS.rejectedText, `${rw}.${k} must be a non-empty string of at most ${CARD_LIMITS.rejectedText} chars${k === "why" ? ": why it was dropped" : ""}`);
      });
    }
    const letters = (q.options || []).map((o) => o.k);
    const fresh = ctx.fresh ? ctx.fresh.get(q.id) || { blocks: Infinity, thread: Infinity } : null;
    if ("blocks" in q) validateBlocks(q.blocks, `${w}.blocks`, BLOCK_LIMITS.question, { options: letters, session: ctx.session, filesFrom: fresh ? fresh.blocks : Infinity });
    (q.options || []).forEach((o, i) => {
      knownKeys(o, OPTION_KEYS, `${w}.options[${i}]`);
      check(o, "breaks", (v) => str(v) && v.length <= 240, `${w}.options[${i}].breaks must be a string of at most 240 chars`);
      check(o, "detail", (v) => str(v) && v.length <= BLOCK_LIMITS.detail, `${w}.options[${i}].detail must be a string of at most ${BLOCK_LIMITS.detail} chars (block markdown)`);
      for (const k of ["pros", "cons"]) check(o, k, (v) => Array.isArray(v) && v.length >= 1 && v.length <= CARD_LIMITS.args && v.every((x) => str(x) && x.trim() !== "" && x.length <= CARD_LIMITS.arg),
        `${w}.options[${i}].${k} must be an array of 1–${CARD_LIMITS.args} non-empty strings of at most ${CARD_LIMITS.arg} chars each, strongest first`);
      check(o, "price", (v) => str(v) && v.trim() !== "" && v.length <= CARD_LIMITS.price, `${w}.options[${i}].price must be a non-empty string of at most ${CARD_LIMITS.price} chars: what you give up by picking it`);
      check(o, "fit", (v) => str(v) && v.trim() !== "" && v.length <= CARD_LIMITS.fit, `${w}.options[${i}].fit must be a non-empty string of at most ${CARD_LIMITS.fit} chars: the situation in which this option is the right pick (Best if …)`);
      check(o, "undo", (v) => str(v) && v.trim() !== "" && v.length <= CARD_LIMITS.undo, `${w}.options[${i}].undo must be a non-empty string of at most ${CARD_LIMITS.undo} chars: what it costs to change your mind later`);
      if (!("ratings" in o)) return;
      const where = `${w}.options[${i}].ratings`;
      // Your call means the axes do not separate the options, so ratings there would be noise.
      need(q.level !== "yours", `${w} is a Your-call question (level "yours"), so its options carry no ratings: drop ${where}`);
      need(isObj(o.ratings), `${where} must be an object from axis key to ${RATINGS.join("|")}`);
      for (const [k, v] of Object.entries(o.ratings)) {
        need(axisKeys.includes(k), `${where}: ${k} is not an axis of this grill (axes: ${axisKeys.join(", ")})`);
        need(RATINGS.includes(v), `${where}.${k} must be one of ${RATINGS.join("|")}`);
      }
    });
    if ("answer" in q) {
      need(isObj(q.answer) && ANSWER_KINDS.includes(q.answer.kind), `${w}.answer.kind must be one of ${ANSWER_KINDS.join("|")}`);
      texts(q.answer, ["option", "text"], `${w}.answer`);
      check(q.answer, "options", strs, `${w}.answer.options must be an array of option letters`);
    }
    if ("explore" in q) {
      const e = q.explore;
      // Devil's advocate: the strongest case against the rec, a concrete failure scenario, and
      // whether the rec held. Older sessions carry a pros and cons table (rows), still valid.
      const DEVIL = ["against", "scenario", "holds"];
      need(isObj(e), `${w}.explore must be {"at","against","scenario","holds"}`);
      // A legacy explore (rows) may carry keys from an older page: ignored, so it never blocks a patch.
      if (!("rows" in e)) for (const k of Object.keys(e)) need(["at", ...DEVIL].includes(k), `${w}.explore: unknown field "${k}" (allowed: at, against, scenario, holds, rows)`);
      const devil = DEVIL.some((k) => k in e);
      need(devil || Array.isArray(e.rows), `${w}.explore must be {"at","against","scenario","holds"} (devil's advocate: the strongest case against the recommendation, a concrete failure scenario, and whether the recommendation holds)`);
      check(e, "at", str, `${w}.explore.at must be an ISO time string`);
      if (devil) {
        for (const k of ["against", "scenario"]) need(typeof e[k] === "string" && e[k].trim() !== "" && e[k].length <= EXPLORE_TEXT_MAX, `${w}.explore.${k} must be a non-empty string of at most ${EXPLORE_TEXT_MAX} chars (block markdown)${k === "scenario" ? ": a concrete scenario where the recommendation fails, not \"there are risks\"" : ": the strongest argument against the recommendation"}`);
        need(typeof e.holds === "boolean", `${w}.explore.holds must be true or false: did the recommendation survive the attack (false: also change rec, with rec.changed)`);
      }
      if ("rows" in e) need(Array.isArray(e.rows), `${w}.explore.rows must be an array`);
      (e.rows || []).forEach((r, i) => {
        const where = `${w}.explore.rows[${i}]`;
        need(isObj(r), `${where} must be {"option","pros":[…],"cons":[…]}`);
        check(r, "option", str, `${where}.option must be a string`);
        for (const k of ["pros", "cons"]) check(r, k, strs, `${where}.${k} must be an array of strings`);
      });
    }
    for (const k of ["durable", "updated"]) check(q, k, bool, `${w}.${k} must be true or false`);
    if ("thread" in q) {
      messages(q.thread, `${w}.thread`);
      q.thread.forEach((m, i) => {
        if ("refs" in m) {
          need(m.who === "agent", `${w}.thread[${i}].refs: only agent messages carry refs`);
          validateRefs(m.refs, `${w}.thread[${i}].refs`, REF_LIMITS.message);
        }
        if (!("blocks" in m)) return;
        need(m.who === "agent", `${w}.thread[${i}].blocks: only agent messages carry blocks`);
        const isNew = !fresh || i >= fresh.thread;
        validateBlocks(m.blocks, `${w}.thread[${i}].blocks`, BLOCK_LIMITS.message, { options: isNew ? letters : null, session: ctx.session, filesFrom: fresh && isNew ? 0 : Infinity });
      });
    }
  });
  if ("visual" in s) {
    const v = s.visual;
    need(isObj(v), "visual must be an object");
    check(v, "kind", (x) => x === "prototype" || x === "diagram", 'visual.kind must be "prototype" or "diagram"');
    check(v, "version", count, "visual.version must be a whole number");
    need("kind" in v && "version" in v, "visual needs kind and version; the first Visualize draw creates it (version 0)");
    check(v, "stale", bool, "visual.stale must be true or false");
    texts(v, ["note", "at"], "visual");
    check(v, "drawing", (x) => isObj(x) && (!("since" in x) || str(x.since)), 'visual.drawing must be {"since":"ISO","seq":N}');
    check(v, "queued", strs, "visual.queued must be an array of strings");
    if ("thread" in v) messages(v.thread, "visual.thread");
  }
}

function validateAxesChange(previous, next) {
  const hasRatings = (s) => Array.isArray(s.questions) && s.questions.some((q) => Array.isArray(q?.options)
    && q.options.some((o) => isObj(o?.ratings) && Object.keys(o.ratings).length > 0));
  if (!hasRatings(previous) || !hasRatings(next)) return;
  const axes = (s) => JSON.stringify((s.axes ?? DEFAULT_AXES).map(({ key, name }) => [key, name]));
  if (axes(previous) !== axes(next)) bad("axes cannot change while ratings remain; choose axes before rating options");
}

// One fact, one place (docs/one-fact-one-place.md): exact duplicates inside one question (after
// trimming, collapsing spaces and lower-casing) render the same words twice on the card. Reported
// as warnings on the patch's output line; never a rejection. Only the questions the patch touched.
const sameText = (v) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").toLowerCase() : "");
function duplicateWarnings(state, ids) {
  const out = [];
  for (const q of asList(state && state.questions)) {
    if (!isObj(q) || !ids.has(q.id)) continue;
    const opts = asList(q.options).filter(isObj);
    opts.forEach((o) => {
      const args = [...asList(o.pros).map((x) => ["pros", sameText(x)]), ...asList(o.cons).map((x) => ["cons", sameText(x)])].filter(([, x]) => x);
      for (const k of ["breaks", "price", "fit", "undo"]) {
        const v = sameText(o[k]); if (!v) continue;
        const hit = args.find(([, x]) => x === v);
        if (hit) out.push(`${q.id}.options ${o.k}: ${k} repeats one of its ${hit[0]}; say it once`);
      }
    });
    if (sameText(q.tldr) && isObj(q.rec) && sameText(q.tldr) === sameText(q.rec.why)) out.push(`${q.id}: tldr repeats rec.why; the tldr names the pick, rec.why argues it`);
    const br = sameText(q.breaks);
    if (br) {
      const hit = opts.find((o) => sameText(o.breaks) === br || asList(o.cons).some((x) => sameText(x) === br));
      if (hit) out.push(`${q.id}: breaks repeats option ${hit.k}'s ${sameText(hit.breaks) === br ? "breaks" : "con"}; the question's breaks is the scene of a wrong decision`);
    }
  }
  return out;
}

function cmdPatch(o) {
  const session = mustSession(o);
  const file = path.join(session, "state.json");
  let text;
  if (o.file !== undefined) {
    if (o.file === true) die("--file needs a path");
    try { text = fs.readFileSync(path.resolve(o.file), "utf8"); } catch (e) { die(`cannot read the patch file ${o.file}: ${e.code || oneLine(e.message)}`); }
  } else {
    // tty.isatty, not process.stdin.isTTY: touching process.stdin creates a stream that makes fd 0
    // non-blocking, and the read below would then fail with EAGAIN if the patch has not arrived yet.
    if (tty.isatty(0)) die("no patch: pipe a JSON patch on stdin or pass --file <path>");
    try { text = fs.readFileSync(0, "utf8"); } catch (e) { die(`cannot read the patch from stdin: ${e.code || oneLine(e.message)}`); }
  }
  if (!text.trim()) die("empty patch: send a JSON object shaped like state.json");
  let p;
  try { p = JSON.parse(text); } catch (e) { die(`the patch is not valid JSON (state.json unchanged): ${oneLine(e.message)}`); }
  if (!fs.existsSync(file)) die(`no state.json in ${session}; \`new\` creates it`);
  let state;
  try { state = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { die(`state.json in ${session} is not valid JSON, so it was not patched: ${oneLine(e.message)}`); }
  let next;
  try { const fresh = new Map(); next = applyPatch(state, p, new Date().toISOString(), fresh); validateState(next, { session, fresh }); validateAxesChange(state, next); } catch (e) {
    // Every failure owes the caller one line, never a stack trace: an error the merge never
    // expected (a patch nested deep enough to overflow clean, say) reports the same way.
    die(e instanceof PatchError ? `patch rejected (state.json unchanged): ${oneLine(e.message)}`
      : `could not apply the patch (state.json unchanged): ${oneLine(e.message)}`);
  }
  let bytes;
  try { bytes = writeJson(file, next); } catch (e) { die(`could not write state.json: ${e.code || oneLine(e.message)}`, 1); }
  // One short line, never the state itself: keeping the state out of the agent's context is the point.
  const qs = next.questions;
  // warnings only when there are some, so the line stays as it was for a clean patch.
  const touched = new Set(asList(isObj(p) ? p.questions : null).filter(isObj).map((q) => q.id));
  const warnings = duplicateWarnings(next, touched);
  print({ ok: true, questions: qs.length, open: qs.filter(isOpen).length, handled: Number(next.agent && next.agent.handled) || 0, bytes, ...(warnings.length ? { warnings } : {}) });
}

// ---- figure (export one figure block, e.g. for the design doc at Finish) ----
function cmdFigure(o) {
  const session = mustSession(o);
  if (!o.q || o.q === true) die("--q <question id> is required");
  if (!o.out || o.out === true) die("--out <path.svg> is required");
  const st = readState(session);
  if (!st || !Array.isArray(st.questions)) die(`no readable state.json in ${session}`);
  const q = st.questions.find((x) => isObj(x) && x.id === o.q);
  if (!q) die(`no question ${JSON.stringify(o.q)} in state.json (ids: ${st.questions.map((x) => x && x.id).join(", ") || "none yet"})`);
  const figs = (Array.isArray(q.blocks) ? q.blocks : []).filter((b) => isObj(b) && b.type === "figure");
  if (!figs.length) die(`question ${o.q} has no figure block`);
  const n = o.index === undefined ? 1 : Number(o.index);
  if (!Number.isInteger(n) || n < 1 || n > figs.length) die(`--index must be 1–${figs.length}: question ${o.q} has ${figs.length} figure block${figs.length === 1 ? "" : "s"}`);
  const { type, fold, ...spec } = figs[n - 1];
  const out = path.resolve(String(o.out));
  let svg;
  if (spec.file !== undefined) {
    const r = figureFile(session, spec.file);
    if (r.status !== 200) die(`figure ${n} of ${o.q}: ${r.error}`);
    svg = fs.readFileSync(r.file);
  } else {
    const e = validateFigure(spec);
    if (e) die(`figure ${n} of ${o.q} is not a valid figure: ${e}`);
    svg = renderFigure(spec, { palette: LIGHT_PALETTE }) + "\n";
  }
  try { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, svg); } catch (e) { die(`could not write ${out}: ${e.code || oneLine(e.message)}`, 1); }
  print({ ok: true, out, q: o.q, index: n, kind: spec.kind ?? "file", bytes: Buffer.byteLength(svg) });
}

// ---- summary (a compact view of the state, for an agent resuming or checking its bearings) ----
// One header line, then one line per question; never the full state, so it stays cheap to read.
const clipText = (v, n) => { const s = oneLine(v ?? ""); return s.length > n ? s.slice(0, n - 1) + "…" : s; };
const keysText = (x) => (Array.isArray(x.options) && x.options.length ? x.options.join("+") : typeof x.option === "string" && x.option ? x.option : "");
function summaryLines(st) {
  const qs = Array.isArray(st.questions) ? st.questions.filter(isObj) : [];
  const count = (s) => qs.filter((q) => q.status === s).length;
  const v = isObj(st.visual) ? st.visual : null;
  const head = [`topic: ${clipText(st.topic, 80) || "-"}`, `pack: ${typeof st.pack === "string" && st.pack ? st.pack : "-"}`,
    `handled: ${Number(st.agent && st.agent.handled) || 0}`,
    `visual: ${v ? `v${Number(v.version) || 0}${v.stale ? " stale" : ""}${v.drawing ? " drawing" : ""}` : "-"}`,
    `${qs.length} question${qs.length === 1 ? "" : "s"}: ${STATUSES.map((s) => `${count(s)} ${s}`).join(", ")}`];
  if (isObj(st.finished)) head.push("finished");
  const lines = [head.join(" · ")];
  for (const q of qs) {
    const rec = isObj(q.rec) ? q.rec : {};
    const a = isObj(q.answer) ? q.answer : null;
    const recText = keysText(rec) || (typeof rec.text === "string" && rec.text.trim() ? `"${clipText(rec.text, 60)}"` : "-");
    const ans = !a ? "-" : a.kind === "text" ? `"${clipText(a.text, 60)}"` : keysText(a) || (a.kind === "accept" ? recText : "-");
    lines.push([`${q.id} r${q.round ?? "?"} ${q.status ?? "?"} ${IMPACTS.includes(q.impact) ? q.impact : "-"} ${LEVELS.includes(q.level) ? q.level : "-"}`,
      clipText(q.title, 80), `ans=${ans}`, `rec=${recText}`, `tldr=${typeof q.tldr === "string" && q.tldr.trim() ? clipText(q.tldr, 120) : "-"}`].join(" · "));
  }
  return lines;
}
function cmdSummary(o) {
  const session = mustSession(o);
  const st = readState(session);
  if (!isObj(st)) die(`no readable state.json in ${session}`);
  process.stdout.write(summaryLines(st).join("\n") + "\n");
}

const o = parseArgs(process.argv.slice(2));
const cmds = { new: cmdNew, serve: cmdServe, sessions: cmdSessions, pending: cmdPending, wait: cmdWait, url: cmdUrl, patch: cmdPatch, figure: cmdFigure, summary: cmdSummary };
// own keys only: `toString` and friends are inherited, not subcommands
// serve --detach is async; an unexpected failure still owes the caller one line, not a stack trace.
Promise.resolve((Object.hasOwn(cmds, o._[0] ?? "") ? cmds[o._[0]]
  : () => die("usage: server.mjs new|serve|sessions|pending|wait|url|patch|figure|summary [--session DIR] ... (figure: --session DIR --q ID [--index N] --out P.svg; summary: --session DIR)"))(o))
  .catch((e) => die(oneLine(e && e.message ? e.message : e), 1));
