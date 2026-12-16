import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateFigure, renderFigure, LIGHT_PALETTE, THEME_PALETTE } from "../figure.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(here, "fixtures", "figures");
const load = (name) => JSON.parse(fs.readFileSync(path.join(fixtures, name), "utf8"));
const flow = () => load("flow-support-chat.json");
const compare = () => load("compare-queue.json");
const sequence = () => load("sequence-send.json");

// Tiny XML well-formedness check: balanced tags, quoted attributes, known entities, no stray "<" or "&".
function assertWellFormed(xml) {
  const stack = [];
  let i = 0;
  const text = (s) => {
    for (const m of s.matchAll(/&([^;\s]*);?/g)) {
      assert.ok(/^&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);$/.test(m[0]), `bad entity ${m[0]}`);
    }
  };
  while (i < xml.length) {
    const lt = xml.indexOf("<", i);
    if (lt === -1) { text(xml.slice(i)); break; }
    text(xml.slice(i, lt));
    const gt = xml.indexOf(">", lt);
    assert.ok(gt !== -1, "unterminated tag");
    const tag = xml.slice(lt + 1, gt);
    assert.ok(!tag.includes("<"), `"<" inside tag: ${tag}`);
    if (tag.startsWith("/")) {
      assert.equal(stack.pop(), tag.slice(1), `mismatched </${tag.slice(1)}>`);
    } else {
      const m = tag.match(/^([a-zA-Z][\w:-]*)((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)$/);
      assert.ok(m, `malformed tag <${tag}>`);
      for (const a of m[2].matchAll(/="([^"]*)"/g)) text(a[1]);
      if (!m[3]) stack.push(m[1]);
    }
    i = gt + 1;
  }
  assert.deepEqual(stack, [], "unclosed tags");
}

const node = (id, extra = {}) => ({ id, label: id.toUpperCase(), ...extra });
const mkFlow = (nodes, edges) => ({ type: "figure", kind: "flow", caption: "c", nodes, edges });

test("fixtures validate", () => {
  for (const f of [flow(), compare(), sequence()]) assert.equal(validateFigure(f), null);
});

test("file kind: regex enforced, renders nothing", () => {
  assert.equal(validateFigure({ type: "figure", file: "figures/q3.svg", caption: "x" }), null);
  assert.equal(validateFigure({ kind: "file", file: "figures/a-b-9.svg" }), null);
  for (const bad of ["figures/Q3.svg", "figures/../x.svg", "q3.svg", "figures/q3.png", "figures/a/b.svg", "figures/q_3.svg"]) {
    assert.match(validateFigure({ type: "figure", file: bad }), /file: must match/, bad);
  }
  assert.match(validateFigure({ kind: "file" }), /missing "file"/);
  assert.match(validateFigure({ file: "figures/a.svg", nodes: [] }), /unknown field "nodes"/);
  assert.equal(renderFigure({ type: "figure", file: "figures/q3.svg" }), "");
});

test("rejects bad top level", () => {
  assert.match(validateFigure(null), /must be an object/);
  assert.match(validateFigure([]), /must be an object/);
  assert.match(validateFigure({ type: "chart", kind: "flow" }), /type: must be "figure"/);
  assert.match(validateFigure({ kind: "pie" }), /kind: must be one of flow\|compare\|sequence\|file/);
  assert.match(validateFigure({}), /kind/);
  assert.match(validateFigure({ ...flow(), extra: 1 }), /unknown field "extra"/);
  assert.match(validateFigure({ ...flow(), caption: "x".repeat(201) }), /caption: longer than 200/);
  assert.match(validateFigure({ ...flow(), caption: 5 }), /caption: must be a non-empty string/);
});

test("flow: node rules", () => {
  assert.match(validateFigure(mkFlow([])), /nodes: needs 1–16/);
  assert.match(validateFigure(mkFlow(Array.from({ length: 17 }, (_, i) => node(`n${i}`, { row: i % 8, col: Math.floor(i / 8) })))), /nodes: needs 1–16 items, got 17/);
  assert.match(validateFigure(mkFlow([{ id: "a" }])), /nodes\[0\]: missing "label"/);
  assert.match(validateFigure(mkFlow([node("a", { label: "" })])), /nodes\[0\]\.label: must be a non-empty string/);
  assert.match(validateFigure(mkFlow([node("a", { label: "x".repeat(61) })])), /label: longer than 60/);
  assert.equal(validateFigure(mkFlow([node("a", { label: "x".repeat(60), note: "y".repeat(120) })])), null);
  assert.match(validateFigure(mkFlow([node("a", { note: "y".repeat(121) })])), /note: longer than 120/);
  assert.match(validateFigure(mkFlow([node("a", { tone: "red" })])), /tone: must be one of default\|accent\|ok\|warn\|risk\|muted/);
  for (const tone of ["default", "accent", "ok", "warn", "risk", "muted"]) assert.equal(validateFigure(mkFlow([node("a", { tone })])), null);
  assert.match(validateFigure(mkFlow([node("a", { col: -1 })])), /col: must be an integer/);
  assert.match(validateFigure(mkFlow([node("a", { row: 1.5 })])), /row: must be an integer/);
  assert.match(validateFigure(mkFlow([node("a", { colour: 1 })])), /unknown field "colour"/);
  assert.match(validateFigure(mkFlow([node("a"), node("a", { col: 1 })])), /duplicate id "a"/);
  assert.match(validateFigure(mkFlow([{ id: "a b", label: "x" }])), /id: must match/);
});

test("flow: grid cells are unique, row defaults to order in column", () => {
  assert.match(validateFigure(mkFlow([node("a", { col: 1, row: 0 }), node("b", { col: 1, row: 0 })])), /"a" and "b" share col 1 row 0/);
  assert.equal(validateFigure(mkFlow([node("a"), node("b"), node("c", { col: 1 })])), null);
  assert.match(validateFigure(mkFlow([node("a", { row: 1 }), node("b")])), /share col 0 row 1/);
});

test("flow: edge rules", () => {
  const ns = [node("a"), node("b", { col: 1 })];
  assert.equal(validateFigure(mkFlow(ns, [{ from: "a", to: "b", label: "go", style: "dashed" }])), null);
  assert.match(validateFigure(mkFlow(ns, [{ from: "a", to: "zz" }])), /edges\[0\]\.to: unknown node id "zz"/);
  assert.match(validateFigure(mkFlow(ns, [{ from: "q", to: "a" }])), /edges\[0\]\.from: unknown node id "q"/);
  assert.match(validateFigure(mkFlow(ns, [{ from: "a" }])), /missing "to"/);
  assert.match(validateFigure(mkFlow(ns, [{ from: "a", to: "a" }])), /to itself/);
  assert.match(validateFigure(mkFlow(ns, [{ from: "a", to: "b", style: "dotted" }])), /style: must be one of solid\|dashed/);
  assert.match(validateFigure(mkFlow(ns, [{ from: "a", to: "b", label: "x".repeat(61) }])), /label: longer than 60/);
  assert.match(validateFigure(mkFlow(ns, Array.from({ length: 25 }, () => ({ from: "a", to: "b" })))), /edges: needs 0–24 items, got 25/);
  assert.match(validateFigure(mkFlow(ns, {})), /edges: must be an array/);
});

test("compare: panel rules", () => {
  const panel = (option) => ({ option, title: `Option ${option}`, nodes: [node("a")] });
  const mk = (panels) => ({ type: "figure", kind: "compare", panels });
  assert.equal(validateFigure(mk([panel("A"), panel("B")])), null);
  assert.match(validateFigure(mk([panel("A")])), /panels: needs 2–4 items, got 1/);
  assert.match(validateFigure(mk(["A", "B", "C", "D", "E"].map(panel))), /got 5/);
  assert.match(validateFigure(mk([panel("A"), { option: "B", nodes: [node("a")] }])), /panels\[1\]: missing "title"/);
  assert.match(validateFigure(mk([panel("A"), { ...panel("B"), edges: [{ from: "a", to: "x" }] }])), /panels\[1\]\.edges\[0\]\.to: unknown node id "x"/);
  assert.match(validateFigure(mk([panel("A"), { ...panel("B"), nodes: [node("a"), node("a", { col: 1 })] }])), /panels\[1\]\.nodes\[1\]\.id: duplicate/);
  assert.match(validateFigure(mk([panel("ABCD"), panel("B")])), /option: longer than 3/);
});

test("sequence: actor and step rules", () => {
  const actors = [{ id: "u", label: "User" }, { id: "s", label: "Server" }];
  const mk = (a, steps) => ({ type: "figure", kind: "sequence", actors: a, steps });
  assert.equal(validateFigure(mk(actors, [{ from: "u", to: "s", label: "hi" }, { from: "s", to: "s", label: "self", note: "n" }])), null);
  assert.match(validateFigure(mk(actors.slice(0, 1), [{ from: "u", to: "u", label: "x" }])), /actors: needs 2–8/);
  assert.match(validateFigure(mk(Array.from({ length: 9 }, (_, i) => ({ id: `a${i}`, label: "A" })), [])), /actors: needs 2–8 items, got 9/);
  assert.match(validateFigure(mk([actors[0], actors[0]], [{ from: "u", to: "u", label: "x" }])), /duplicate id "u"/);
  assert.match(validateFigure(mk(actors, [])), /steps: needs 1–30/);
  assert.match(validateFigure(mk(actors, Array.from({ length: 31 }, () => ({ from: "u", to: "s", label: "x" })))), /got 31/);
  assert.match(validateFigure(mk(actors, [{ from: "u", to: "x", label: "x" }])), /steps\[0\]\.to: unknown actor id "x"/);
  assert.match(validateFigure(mk(actors, [{ from: "u", to: "s" }])), /missing "label"/);
  assert.match(validateFigure(mk(actors, [{ from: "u", to: "s", label: "x", style: "bold" }])), /style/);
  assert.match(validateFigure(mk(actors, [{ from: "u", to: "s", label: "x", note: "n".repeat(121) }])), /note: longer than 120/);
});

test("renderFigure throws the validation message on bad specs", () => {
  assert.throws(() => renderFigure(mkFlow([node("a")], [{ from: "a", to: "b" }])), /unknown node id "b"/);
});

test("flow renders svg root, title, boxes, labels, arrows, dashed edges", () => {
  const svg = renderFigure(flow());
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 \d+ \d+"/);
  assert.match(svg, /role="img"/);
  assert.match(svg, /<title>AI support chat: the widget never talks to the model directly<\/title>/);
  for (const t of ["Chat widget", "Support API", "LLM provider", "POST /ask", "streamed answer", "vector search"]) assert.ok(svg.includes(t), t);
  assert.equal((svg.match(/<rect [^>]*rx="8"/g) || []).length, 6, "one box per node");
  assert.ok((svg.match(/Z" fill=/g) || []).length >= 6, "an arrowhead per edge");
  assert.match(svg, /stroke-dasharray="5 4"/);
  assert.ok(svg.endsWith("</svg>"));
  assertWellFormed(svg);
});

test("compare renders each panel header with option letter and title", () => {
  const svg = renderFigure(compare());
  for (const t of [">A<", ">B<", "Queue in the browser", "Queue on the server", "localStorage queue", "flush on reconnect"]) assert.ok(svg.includes(t), t);
  assert.equal((svg.match(/<circle /g) || []).length, 2);
  assertWellFormed(svg);
});

test("sequence renders actors, lifelines, messages, self loop and notes", () => {
  const spec = sequence();
  const svg = renderFigure(spec);
  for (const a of spec.actors) assert.ok(svg.includes(`>${a.label}<`), a.label);
  for (const s of spec.steps) assert.ok(svg.includes(s.label), s.label);
  assert.equal((svg.match(/<line [^>]*stroke-dasharray="3 4"/g) || []).length, spec.actors.length, "one lifeline per actor");
  assert.match(svg, /font-style="italic"[^>]*>(<tspan[^>]*>)?atomic rename/);
  assert.match(svg, /<path d="M[\d.]+ [\d.]+H[\d.]+V/, "self message loop");
  assertWellFormed(svg);
});

test("labels and notes are escaped; no input markup reaches the output", () => {
  const evil = `<script>alert("x")</script> & 'q'`;
  const spec = mkFlow(
    [node("a", { label: evil.slice(0, 60), note: `<img src=x onerror=alert(1)> "&"` }), node("b", { col: 1, label: "B&B" })],
    [{ from: "a", to: "b", label: `</text><foreignObject>` }]
  );
  spec.caption = `<b>cap</b> "&" 'x'`;
  const svg = renderFigure(spec);
  assert.ok(!svg.includes("<script"));
  assert.ok(!svg.includes("<img"));
  assert.ok(!svg.includes("<foreignObject"));
  assert.ok(!svg.includes("<b>"));
  assert.ok(svg.includes("&lt;script&gt;"));
  assert.ok(svg.includes("B&amp;B"));
  assert.ok(svg.includes("&quot;"));
  assert.ok(svg.includes("&#39;"));
  assertWellFormed(svg);
  const seq = renderFigure({ kind: "sequence", caption: "&", actors: [{ id: "a", label: "<A>" }, { id: "b", label: "B\"" }],
    steps: [{ from: "a", to: "b", label: "<x>&", note: "<n>" }, { from: "b", to: "b", label: "'self'", note: "<y>" }] });
  assert.ok(!/<(A|x|n|y)>/.test(seq));
  assertWellFormed(seq);
});

test("long text wraps to at most two lines and truncates with an ellipsis", () => {
  const long = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda";
  const svg = renderFigure(mkFlow([node("a", { label: long.slice(0, 60), note: (long + " " + long).slice(0, 120) })]));
  const texts = [...svg.matchAll(/<text [^>]*>(.*?)<\/text>/g)].map((m) => m[1]);
  for (const t of texts) assert.ok((t.match(/<tspan/g) || []).length <= 2, "≤ 2 lines");
  assert.ok(svg.includes("…"), "truncated");
  const word = renderFigure(mkFlow([node("a", { label: "x".repeat(60) })]));
  assert.ok(word.includes("…"), "single long word truncated");
});

test("output is deterministic", () => {
  for (const f of [flow, compare, sequence]) {
    assert.equal(renderFigure(f()), renderFigure(f()));
    assert.equal(renderFigure(f(), { palette: LIGHT_PALETTE }), renderFigure(f(), { palette: LIGHT_PALETTE }));
  }
});

test("default palette uses page CSS variables; LIGHT_PALETTE has no var()", () => {
  const svg = renderFigure(flow());
  for (const v of ["--panel", "--ink", "--ink-2", "--ink-3", "--rule", "--accent", "--accent-soft", "--stage", "--ok", "--bg"]) {
    assert.ok(svg.includes(`var(${v}, #`), v);
  }
  assert.ok(Object.values(THEME_PALETTE).some((v) => v.startsWith("var(")));
  for (const f of [flow, compare, sequence]) {
    const light = renderFigure(f(), { palette: LIGHT_PALETTE });
    assert.ok(!light.includes("var("), "no CSS variables in standalone export");
    assertWellFormed(light);
  }
});

test("every limit-sized spec still renders well-formed", () => {
  const nodes = Array.from({ length: 16 }, (_, i) => node(`n${i}`, { col: i % 4, row: Math.floor(i / 4), label: "L".repeat(60), note: "n ".repeat(60).trim() }));
  const edges = Array.from({ length: 24 }, (_, i) => ({ from: `n${i % 16}`, to: `n${(i + 1 + (i % 3)) % 16}`, label: "e ".repeat(30).trim(), style: i % 2 ? "dashed" : "solid" }));
  const big = mkFlow(nodes, edges);
  assert.equal(validateFigure(big), null);
  assertWellFormed(renderFigure(big));
  const actors = Array.from({ length: 8 }, (_, i) => ({ id: `a${i}`, label: "Actor ".repeat(10).trim() }));
  const steps = Array.from({ length: 30 }, (_, i) => ({ from: `a${i % 8}`, to: `a${(i * 3) % 8}`, label: "m".repeat(60), note: "x ".repeat(60).trim() }));
  assertWellFormed(renderFigure({ kind: "sequence", actors, steps }));
  const panels = ["A", "B", "C", "D"].map((o) => ({ option: o, title: "T".repeat(60), nodes: nodes.slice(0, 8), edges: [] }));
  assertWellFormed(renderFigure({ kind: "compare", panels }));
});

test("module has no imports and no nondeterministic APIs (it is inlined into page.html)", () => {
  const src = fs.readFileSync(path.join(here, "..", "figure.mjs"), "utf8");
  assert.ok(!/^\s*import\s/m.test(src));
  assert.ok(!/Math\.random|Date\b|require\(|process\./.test(src));
});

test("renderFigure leaves the spec untouched, so the same object renders twice", async () => {
  const { renderFigure } = await import("../figure.mjs");
  const spec = { kind: "flow", nodes: [{ id: "a", label: "A" }, { id: "b", label: "B", col: 1 }], edges: [{ from: "a", to: "b", label: "go" }] };
  const before = JSON.stringify(spec);
  const svg = renderFigure(spec);
  assert.equal(JSON.stringify(spec), before);
  assert.equal(renderFigure(spec), svg);
});

// Regression (user report): a node fanning out to several rows of the next column drew one shared
// vertical trunk, and an edge label sat on another edge's line. Every edge must have its own
// segments, and a label pill must touch no edge but its own.
test("flow: fan-out edges never share a segment and labels sit clear of other edges", () => {
  for (const name of ["flow-fanout.json", "flow-support-chat.json"]) {
    const svg = renderFigure(load(name), { palette: LIGHT_PALETTE });
    const edges = [...svg.matchAll(/<path d="(M[^"]+)" fill="none" stroke="[^"]+" stroke-width="1\.4"/g)].map((m) => {
      // Corner points: every M/L end and Q end point; control points (Q's first pair) are skipped.
      const pts = []; const re = /([MLQ])([-\d.]+) ([-\d.]+)(?: ([-\d.]+) ([-\d.]+))?/g; let t;
      while ((t = re.exec(m[1]))) pts.push(t[1] === "Q" ? [Number(t[4]), Number(t[5])] : [Number(t[2]), Number(t[3])]);
      return pts.slice(1).map((p, k) => [pts[k], p]);
    });
    assert.equal(edges.length, load(name).edges.length, `${name}: one path per edge`);
    const overlap = (a, b) => {
      const v = (s) => Math.abs(s[0][0] - s[1][0]) < 0.5, h = (s) => Math.abs(s[0][1] - s[1][1]) < 0.5;
      const span = (s, k) => [Math.min(s[0][k], s[1][k]), Math.max(s[0][k], s[1][k])];
      const inter = (p, q) => Math.min(p[1], q[1]) - Math.max(p[0], q[0]);
      if (v(a) && v(b) && Math.abs(a[0][0] - b[0][0]) < 3) return inter(span(a, 1), span(b, 1)) > 1;
      if (h(a) && h(b) && Math.abs(a[0][1] - b[0][1]) < 3) return inter(span(a, 0), span(b, 0)) > 1;
      return false;
    };
    for (let i = 0; i < edges.length; i++) for (let j = i + 1; j < edges.length; j++)
      for (const a of edges[i]) for (const b of edges[j]) assert.ok(!overlap(a, b), `${name}: edges ${i} and ${j} share a segment ${JSON.stringify([a, b])}`);
    // Label pills: <rect … rx … stroke=rule> drawn after the edges; each must touch only its own edge.
    const pills = [...svg.matchAll(/<rect x="([-\d.]+)" y="([-\d.]+)" width="([-\d.]+)" height="([-\d.]+)" rx="[\d.]+" fill="[^"]+" stroke="#e6e0d4"\/>/g)]
      .map((m) => [Number(m[1]), Number(m[2]), Number(m[1]) + Number(m[3]), Number(m[2]) + Number(m[4])]);
    const labelled = load(name).edges.map((e, i) => (e.label ? i : -1)).filter((i) => i >= 0);
    assert.equal(pills.length, labelled.length, `${name}: one pill per label`);
    pills.forEach(([x1, y1, x2, y2], k) => {
      edges.forEach((segs, i) => {
        if (i === labelled[k]) return;
        for (const [a, b] of segs) {
          const hit = Math.max(a[0], b[0]) >= x1 && Math.min(a[0], b[0]) <= x2 && Math.max(a[1], b[1]) >= y1 && Math.min(a[1], b[1]) <= y2;
          assert.ok(!hit, `${name}: the label of edge ${labelled[k]} lies on edge ${i}`);
        }
      });
    });
  }
});

test("flow node ref: path:line or path:a-b, the chip path rules", () => {
  for (const ref of ["src/queue.ts:42", "page.html:1785-1789", "a@b/c+d_e.f-g:1", "x:1-201"]) assert.equal(validateFigure(mkFlow([node("a", { ref })])), null, ref);
  for (const ref of ["src/queue.ts", "src/q.ts:0", "src/q.ts:5-4", "src/q.ts:1-202", "../x.ts:1", "a/./b:1", "/etc/passwd:1", "a b:1", "a:1:2", 42, ""]) {
    assert.match(validateFigure(mkFlow([node("a", { ref })])), /nodes\[0\]\.ref: must be "path:line" or "path:a-b"/, String(ref));
  }
  assert.match(validateFigure({ kind: "compare", panels: ["A", "B"].map((o) => ({ option: o, title: o, nodes: [node("n", { ref: "x" })] })) }), /panels\[0\]\.nodes\[0\]\.ref/);
});

test("flow node ref: the theme palette draws a focusable data-ref node with a corner mark; the light export ignores it", () => {
  const spec = mkFlow([node("a", { ref: "src/q.ts:3-4" }), node("b", { col: 1 })], [{ from: "a", to: "b" }]);
  const svg = renderFigure(spec);
  assertWellFormed(svg);
  assert.equal((svg.match(/data-ref=/g) || []).length, 1);
  assert.match(svg, /<g class="fig-ref" data-ref="src\/q\.ts:3-4" tabindex="0" role="button" cursor="pointer"><title>Show src\/q\.ts:3-4<\/title><rect /);
  assert.ok(svg.includes(`class="fig-ref-mark"`));
  const light = renderFigure(spec, { palette: LIGHT_PALETTE });
  assertWellFormed(light);
  for (const bit of ["data-ref", "fig-ref", "cursor", "tabindex", "src/q.ts"]) assert.ok(!light.includes(bit), bit);
  assert.equal(light, renderFigure(mkFlow([node("a"), node("b", { col: 1 })], [{ from: "a", to: "b" }]), { palette: LIGHT_PALETTE }), "export is the plain figure");
  assert.equal(THEME_PALETTE.refs, true); assert.equal(LIGHT_PALETTE.refs, false);
});
