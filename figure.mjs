// Figure renderer for grill-with-ui (docs/rich-grill-design.md, "Figures").
// Pure, zero dependencies, no imports: page.html inlines this file between
// markers, so internal names carry a fig prefix to avoid clashing with page code.
// validateFigure(spec) -> null | one-line error. renderFigure(spec, {palette}) -> <svg> string.

const FIG_TONES = ["default", "accent", "ok", "warn", "risk", "muted"];
const FIG_STYLES = ["solid", "dashed"];
const FIG_ID = /^[A-Za-z0-9_-]{1,32}$/;
const FIG_FILE = /^figures\/[a-z0-9-]+\.svg$/;
const FIG_LIMITS = { nodes: 16, edges: 24, panels: 4, actors: 8, steps: 30, label: 60, note: 120, caption: 200, grid: 12 };

// Default palette: page CSS variables, with the light values as fallbacks.
const figVar = (name, hex) => `var(--${name}, ${hex})`;
export const LIGHT_PALETTE = {
  bg: "#ffffff", ground: "#f7f4ee", ink: "#1f1c18", ink2: "#625b51", ink3: "#9a9285", rule: "#e6e0d4",
  onFill: "#ffffff", accent: "#9a3a26", accentSoft: "#fbefeb", ok: "#3d6b4a", okSoft: "#e3eee5",
  warn: "#b8791f", warnSoft: "#f8ecd2", risk: "#9a3a26", riskSoft: "#fbefeb",
  font: `-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif`,
  refs: false, // node refs (clickable code links) live only on the page; an exported SVG drops them
};
const FIG_VARS = { bg: "panel", ground: "bg", ink: "ink", ink2: "ink-2", ink3: "ink-3", rule: "rule", onFill: "on-fill",
  accent: "accent", accentSoft: "accent-soft", ok: "ok", okSoft: "ok-soft", warn: "stage", warnSoft: "stage-soft",
  risk: "careful", riskSoft: "careful-soft" };
export const THEME_PALETTE = { ...Object.fromEntries(Object.entries(LIGHT_PALETTE)
  .map(([k, v]) => [k, FIG_VARS[k] ? figVar(FIG_VARS[k], v) : v])), refs: true };

// ---- validation ----
function figCheckObj(o, path, allowed, required) {
  if (!o || typeof o !== "object" || Array.isArray(o)) return `${path}: must be an object`;
  for (const k of Object.keys(o)) if (!allowed.includes(k)) return `${path}: unknown field "${k}" (allowed: ${allowed.join(", ")})`;
  for (const k of required) if (o[k] === undefined) return `${path}: missing "${k}"`;
  return null;
}
function figCheckText(v, path, max, required) {
  if (v === undefined && !required) return null;
  if (typeof v !== "string" || !v.trim()) return `${path}: must be a non-empty string`;
  if (v.length > max) return `${path}: longer than ${max} chars`;
  return null;
}
function figCheckEnum(v, path, list) {
  return v === undefined || list.includes(v) ? null : `${path}: must be one of ${list.join("|")}`;
}
function figCheckList(v, path, min, max) {
  if (!Array.isArray(v)) return `${path}: must be an array`;
  if (v.length < min || v.length > max) return `${path}: needs ${min}–${max} items, got ${v.length}`;
  return null;
}
function figCheckInt(v, path) {
  return v === undefined || (Number.isInteger(v) && v >= 0 && v < FIG_LIMITS.grid) ? null : `${path}: must be an integer 0–${FIG_LIMITS.grid - 1}`;
}
// A node ref is "path:line" or "path:a-b", the same path rules as a [[path:line]] chip.
const FIG_REF = /^([A-Za-z0-9_@+.-]+(?:\/[A-Za-z0-9_@+.-]+)*):(\d{1,7})(?:-(\d{1,7}))?$/;
function figCheckRef(v, path) {
  if (v === undefined) return null;
  const m = typeof v === "string" ? FIG_REF.exec(v) : null;
  const a = m ? Number(m[2]) : 0, b = m && m[3] !== undefined ? Number(m[3]) : a;
  if (!m || m[1].length > 240 || m[1].split("/").some((s) => s === "." || s === "..") || a < 1 || b < a || b - a > 200) {
    return `${path}: must be "path:line" or "path:a-b" (a file path relative to the project root, a range of at most 200 lines)`;
  }
  return null;
}
function figCheckIds(items, path) {
  const seen = new Set();
  for (const [i, it] of items.entries()) {
    if (typeof it.id !== "string" || !FIG_ID.test(it.id)) return `${path}[${i}].id: must match ${FIG_ID}`;
    if (seen.has(it.id)) return `${path}[${i}].id: duplicate id "${it.id}"`;
    seen.add(it.id);
  }
  return null;
}
function figCheckFlow(f, path) {
  let e = figCheckList(f.nodes, `${path}nodes`, 1, FIG_LIMITS.nodes);
  if (e) return e;
  for (const [i, n] of f.nodes.entries()) {
    const p = `${path}nodes[${i}]`;
    e = figCheckObj(n, p, ["id", "label", "col", "row", "tone", "note", "ref"], ["id", "label"])
      || figCheckText(n.label, `${p}.label`, FIG_LIMITS.label, true) || figCheckText(n.note, `${p}.note`, FIG_LIMITS.note) || figCheckRef(n.ref, `${p}.ref`)
      || figCheckInt(n.col, `${p}.col`) || figCheckInt(n.row, `${p}.row`) || figCheckEnum(n.tone, `${p}.tone`, FIG_TONES);
    if (e) return e;
  }
  if ((e = figCheckIds(f.nodes, `${path}nodes`))) return e;
  const cells = new Map();
  for (const n of figPlace(f.nodes)) {
    const key = `${n.col},${n.row}`;
    if (cells.has(key)) return `${path}nodes: "${cells.get(key)}" and "${n.id}" share col ${n.col} row ${n.row}`;
    cells.set(key, n.id);
  }
  if (f.edges === undefined) return null;
  if ((e = figCheckList(f.edges, `${path}edges`, 0, FIG_LIMITS.edges))) return e;
  const ids = new Set(f.nodes.map((n) => n.id));
  for (const [i, ed] of f.edges.entries()) {
    const p = `${path}edges[${i}]`;
    e = figCheckObj(ed, p, ["from", "to", "label", "style"], ["from", "to"])
      || figCheckText(ed.label, `${p}.label`, FIG_LIMITS.label) || figCheckEnum(ed.style, `${p}.style`, FIG_STYLES);
    if (e) return e;
    for (const end of ["from", "to"]) if (!ids.has(ed[end])) return `${p}.${end}: unknown node id "${ed[end]}"`;
    if (ed.from === ed.to) return `${p}: an edge cannot connect "${ed.from}" to itself`;
  }
  return null;
}

export function validateFigure(spec) {
  const top = ["type", "kind", "caption"];
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) return "figure: must be an object";
  if (spec.type !== undefined && spec.type !== "figure") return `figure.type: must be "figure"`;
  const kind = spec.kind ?? (spec.file !== undefined ? "file" : undefined);
  let e = figCheckText(spec.caption, "caption", FIG_LIMITS.caption);
  if (e) return e;
  if (kind === "file") {
    if ((e = figCheckObj(spec, "figure", [...top, "file"], ["file"]))) return e;
    return typeof spec.file === "string" && FIG_FILE.test(spec.file) ? null : `file: must match ${FIG_FILE}`;
  }
  if (kind === "flow") return figCheckObj(spec, "figure", [...top, "nodes", "edges"], ["nodes"]) || figCheckFlow(spec, "");
  if (kind === "compare") {
    if ((e = figCheckObj(spec, "figure", [...top, "panels"], ["panels"]) || figCheckList(spec.panels, "panels", 2, FIG_LIMITS.panels))) return e;
    for (const [i, p] of spec.panels.entries()) {
      const path = `panels[${i}]`;
      e = figCheckObj(p, path, ["option", "title", "nodes", "edges"], ["option", "title", "nodes"])
        || figCheckText(p.option, `${path}.option`, 3, true) || figCheckText(p.title, `${path}.title`, FIG_LIMITS.label, true)
        || figCheckFlow(p, `${path}.`);
      if (e) return e;
    }
    return null;
  }
  if (kind === "sequence") {
    if ((e = figCheckObj(spec, "figure", [...top, "actors", "steps"], ["actors", "steps"]) || figCheckList(spec.actors, "actors", 2, FIG_LIMITS.actors))) return e;
    for (const [i, a] of spec.actors.entries()) {
      e = figCheckObj(a, `actors[${i}]`, ["id", "label"], ["id", "label"]) || figCheckText(a.label, `actors[${i}].label`, FIG_LIMITS.label, true);
      if (e) return e;
    }
    if ((e = figCheckIds(spec.actors, "actors") || figCheckList(spec.steps, "steps", 1, FIG_LIMITS.steps))) return e;
    const ids = new Set(spec.actors.map((a) => a.id));
    for (const [i, s] of spec.steps.entries()) {
      const p = `steps[${i}]`;
      e = figCheckObj(s, p, ["from", "to", "label", "style", "note"], ["from", "to", "label"])
        || figCheckText(s.label, `${p}.label`, FIG_LIMITS.label, true) || figCheckText(s.note, `${p}.note`, FIG_LIMITS.note)
        || figCheckEnum(s.style, `${p}.style`, FIG_STYLES);
      if (e) return e;
      for (const end of ["from", "to"]) if (!ids.has(s[end])) return `${p}.${end}: unknown actor id "${s[end]}"`;
    }
    return null;
  }
  return `figure.kind: must be one of flow|compare|sequence|file`;
}

// ---- text ----
const figEsc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const figN = (v) => String(Math.round(v * 10) / 10);
function figMeasure(text, size, bold) {
  let w = 0;
  for (const ch of text) {
    if (" ilI.,:;|!'()[]{}/\\".includes(ch) || ch === "f" || ch === "j" || ch === "t" || ch === "r") w += 0.32;
    else if ("mwMW@%".includes(ch)) w += 0.86;
    else if (/[A-Z0-9#&]/.test(ch)) w += 0.66;
    else w += 0.55;
  }
  return w * size * (bold ? 1.07 : 1);
}
function figFit(word, max, size, bold) {
  let s = word;
  while (s.length > 1 && figMeasure(s + "…", size, bold) > max) s = s.slice(0, -1);
  return s + "…";
}
// Greedy word wrap into at most `lines` lines; the last line ends in "…" if text is left over.
function figWrap(text, max, size, bold, lines = 2) {
  const words = String(text).trim().split(/\s+/);
  const out = [];
  let cur = "";
  while (words.length) {
    const w = words[0];
    const next = cur ? `${cur} ${w}` : w;
    if (figMeasure(next, size, bold) <= max) { cur = next; words.shift(); continue; }
    if (!cur) { cur = figMeasure(w, size, bold) <= max ? w : figFit(w, max, size, bold); words.shift(); }
    out.push(cur); cur = "";
    if (out.length === lines) break;
  }
  if (cur) out.push(cur);
  if (words.length && out.length) {
    const last = out[out.length - 1].replace(/…$/, "");
    out[out.length - 1] = figMeasure(last + "…", size, bold) <= max ? last + "…" : figFit(last, max, size, bold);
  }
  return out.slice(0, lines);
}
function figText(lines, x, y, lh, size, fill, extra = "") {
  const spans = lines.map((l, i) => `<tspan x="${figN(x)}" y="${figN(y + i * lh)}">${figEsc(l)}</tspan>`).join("");
  return `<text font-size="${size}" fill="${figEsc(fill)}" text-anchor="middle" dominant-baseline="central"${extra}>${spans}</text>`;
}

// ---- shapes ----
function figTone(P, tone) {
  switch (tone) {
    case "accent": return { fill: P.accentSoft, stroke: P.accent, ink: P.ink };
    case "ok": return { fill: P.okSoft, stroke: P.ok, ink: P.ink };
    case "warn": return { fill: P.warnSoft, stroke: P.warn, ink: P.ink };
    case "risk": return { fill: P.riskSoft, stroke: P.risk, ink: P.ink };
    case "muted": return { fill: P.ground, stroke: P.ink3, ink: P.ink2, dash: true };
    default: return { fill: P.bg, stroke: P.ink3, ink: P.ink };
  }
}
function figArrowHead(x, y, dx, dy, fill) {
  const len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len, L = 8, W = 4.2;
  const pts = [[x, y], [x - ux * L - uy * W, y - uy * L + ux * W], [x - ux * L + uy * W, y - uy * L - ux * W]];
  return `<path d="M${pts.map((p) => `${figN(p[0])} ${figN(p[1])}`).join("L")}Z" fill="${figEsc(fill)}"/>`;
}
// Orthogonal polyline with rounded corners, shortened at the end to leave room for the arrowhead.
function figPolyline(pts, P, dashed) {
  const [ex, ey] = pts[pts.length - 1], [px, py] = pts[pts.length - 2];
  const len = Math.hypot(ex - px, ey - py) || 1;
  const pts2 = pts.slice(0, -1).concat([[ex - ((ex - px) / len) * 6, ey - ((ey - py) / len) * 6]]);
  let d = `M${figN(pts2[0][0])} ${figN(pts2[0][1])}`;
  for (let i = 1; i < pts2.length; i++) {
    const [x, y] = pts2[i];
    if (i < pts2.length - 1) {
      const [ax, ay] = pts2[i - 1], [bx, by] = pts2[i + 1];
      const r = Math.min(8, Math.hypot(x - ax, y - ay) / 2, Math.hypot(bx - x, by - y) / 2);
      const s1 = Math.hypot(x - ax, y - ay) || 1, s2 = Math.hypot(bx - x, by - y) || 1;
      d += `L${figN(x - ((x - ax) / s1) * r)} ${figN(y - ((y - ay) / s1) * r)}Q${figN(x)} ${figN(y)} ${figN(x + ((bx - x) / s2) * r)} ${figN(y + ((by - y) / s2) * r)}`;
    } else d += `L${figN(x)} ${figN(y)}`;
  }
  return `<path d="${d}" fill="none" stroke="${figEsc(P.ink2)}" stroke-width="1.4"${dashed ? ` stroke-dasharray="5 4"` : ""}/>`
    + figArrowHead(ex, ey, ex - px, ey - py, P.ink2);
}
function figPill(lines, x, y, P) {
  const w = Math.max(...lines.map((l) => figMeasure(l, 11))) + 14, h = lines.length * 13 + 6;
  return `<rect x="${figN(x - w / 2)}" y="${figN(y - h / 2)}" width="${figN(w)}" height="${figN(h)}" rx="${figN(Math.min(h / 2, 9))}" fill="${figEsc(P.bg)}" stroke="${figEsc(P.rule)}"/>`
    + figText(lines, x, y - (lines.length - 1) * 6.5, 13, 11, P.ink2);
}

// ---- flow layout ----
function figPlace(nodes) {
  const perCol = new Map();
  return nodes.map((n) => {
    const col = n.col ?? 0, k = perCol.get(col) ?? 0;
    perCol.set(col, k + 1);
    return { ...n, col, row: n.row ?? k };
  });
}
function figFlow(f, P, maxBox = 210) {
  // Copies: layout fields (lines, x, y) must never land on the caller's spec, or a second render fails validation.
  const nodes = figPlace(f.nodes), edges = (f.edges ?? []).map((e) => ({ ...e }));
  const natural = Math.max(...nodes.map((n) => Math.max(figMeasure(n.label, 13, true), n.note ? figMeasure(n.note, 11) * 0.6 : 0)));
  const W = Math.round(Math.min(maxBox, Math.max(124, natural + 28)));
  for (const n of nodes) {
    n.lines = figWrap(n.label, W - 24, 13, true);
    n.noteLines = n.note ? figWrap(n.note, W - 20, 11, false) : [];
    n.h = Math.max(44, 22 + n.lines.length * 17 + (n.noteLines.length ? 4 + n.noteLines.length * 14 : 0));
  }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const e of edges) e.lines = e.label ? figWrap(e.label, 140, 11, false) : [];
  const pillW = (e) => (e.lines.length ? Math.max(...e.lines.map((l) => figMeasure(l, 11))) + 14 : 0);
  const across = edges.filter((e) => byId.get(e.from).col !== byId.get(e.to).col);
  const down = edges.filter((e) => byId.get(e.from).col === byId.get(e.to).col);
  // A bent edge (another column and another row) turns in a vertical channel of the column gap next
  // to its target. Every bent edge gets its own channel, so two edges never share a segment and a
  // fan-out reads as separate arrows. gap g lies between column g and g + 1.
  const bent = across.filter((e) => byId.get(e.from).row !== byId.get(e.to).row);
  const gapOf = (e) => { const a = byId.get(e.from), b = byId.get(e.to); return b.col > a.col ? b.col - 1 : b.col; };
  const gaps = new Map();
  for (const e of bent) { const g = gapOf(e); if (!gaps.has(g)) gaps.set(g, []); gaps.get(g).push(e); }
  const CH = 16; // px between neighbouring channels
  // Room for a bent edge's label on its source-side run, before the channels.
  const room = (list, right) => Math.max(0, ...list.filter((e) => e.lines.length && (byId.get(e.to).col > byId.get(e.from).col) === right).map((e) => pillW(e) + 16));
  const gapNeed = Math.max(0, ...[...gaps.values()].map((l) => room(l, true) + room(l, false) + (l.length - 1) * CH + 40));
  const gapX = Math.min(Math.max(190, gapNeed), Math.max(64, gapNeed, ...across.map((e) => pillW(e) + 34)));
  const gapY = Math.max(38, ...down.map((e) => (e.lines.length ? e.lines.length * 13 + 30 : 0)));
  const cols = Math.max(...nodes.map((n) => n.col)) + 1, rows = Math.max(...nodes.map((n) => n.row)) + 1;
  const rowH = Array.from({ length: rows }, (_, r) => Math.max(44, ...nodes.filter((n) => n.row === r).map((n) => n.h)));
  const rowY = rowH.reduce((acc, h, i) => (acc.push(i ? acc[i - 1] + rowH[i - 1] + gapY : 0), acc), []);
  for (const n of nodes) {
    n.x = n.col * (W + gapX); n.y = rowY[n.row] + (rowH[n.row] - n.h) / 2;
    n.cx = n.x + W / 2; n.cy = n.y + n.h / 2;
  }
  // Ports: edges sharing a node side are spread along it, ordered by the far end, so lines never stack.
  const ends = edges.map((e) => {
    const a = byId.get(e.from), b = byId.get(e.to);
    if (a.col === b.col) return b.row > a.row ? ["b", "t"] : ["t", "b"];
    return b.col > a.col ? ["r", "l"] : ["l", "r"];
  });
  const sides = new Map();
  edges.forEach((e, i) => [[e.from, e.to, 0], [e.to, e.from, 1]].forEach(([id, other, k]) => {
    const key = `${id}:${ends[i][k]}`, o = byId.get(other);
    if (!sides.has(key)) sides.set(key, []);
    sides.get(key).push({ i, k, sort: "lr".includes(ends[i][k]) ? o.cy : o.cx });
  }));
  const port = new Map();
  for (const [key, list] of sides) {
    list.sort((p, q) => p.sort - q.sort || p.i - q.i);
    const node = byId.get(key.split(":")[0]), len = "lr".includes(key.slice(-1)) ? node.h : W;
    const step = list.length > 1 ? Math.min(22, (len * 0.7) / (list.length - 1)) : 0;
    list.forEach((p, j) => port.set(`${p.i}:${p.k}`, (j - (list.length - 1) / 2) * step));
  }
  // A straight (same row or column) edge stays straight: its less crowded end moves to the crowded
  // end's port (the crowded side keeps its ports apart). If that spot is taken on the other side
  // too, the edge keeps both ports and bends.
  edges.forEach((e, i) => {
    const a = byId.get(e.from), b = byId.get(e.to);
    if (a.col !== b.col && a.row !== b.row) return;
    const sa = sides.get(`${e.from}:${ends[i][0]}`), sb = sides.get(`${e.to}:${ends[i][1]}`);
    if (sa.length === sb.length) return;
    const [from, to, list] = sa.length > sb.length ? [0, 1, sb] : [1, 0, sa];
    const want = port.get(`${i}:${from}`);
    if (list.some((q) => q.i !== i && Math.abs(port.get(`${q.i}:${q.k}`) - want) < 8)) return;
    port.set(`${i}:${to}`, want);
  });
  const at = (n, side, off) => side === "r" ? [n.x + W, n.cy + off] : side === "l" ? [n.x, n.cy + off]
    : side === "t" ? [n.cx + off, n.y] : [n.cx + off, n.y + n.h];
  const endsOf = (i) => { const e = edges[i]; return [at(byId.get(e.from), ends[i][0], port.get(`${i}:0`)), at(byId.get(e.to), ends[i][1], port.get(`${i}:1`))]; };
  // Channels: within a gap, the edge whose far end is farthest from where it leaves turns closest to
  // its source, so nested fans do not cross: [ordered from the source side].
  const channel = new Map();
  for (const [g, list] of gaps) {
    const x0 = g * (W + gapX) + W, rR = room(list, true), rL = room(list, false);
    const center = x0 + rR + (gapX - rR - rL) / 2;
    const meta = list.map((e) => { const i = edges.indexOf(e), [[sx, sy], [ex, ey]] = endsOf(i); return { i, right: ex > sx, downward: ey > sy, sy, ey }; });
    // Order left to right across the gap: rightward edges first (they turn near their source on the
    // left), farthest target first; leftward edges mirror it.
    const key = (m) => (m.right ? 0 : 1);
    const reach = (m) => (m.downward ? -m.ey : m.ey) * (m.right ? 1 : -1);
    meta.sort((p, q) => key(p) - key(q) || reach(p) - reach(q) || p.sy - q.sy || p.i - q.i);
    meta.forEach((m, j) => channel.set(m.i, center + (j - (meta.length - 1) / 2) * CH));
  }
  let out = "";
  const routes = [];
  edges.forEach((e, i) => {
    const a = byId.get(e.from), b = byId.get(e.to);
    const oa = port.get(`${i}:0`);
    const [[sx, sy], [ex, ey]] = endsOf(i);
    let pts, lx, ly;
    if (a.col === b.col) {
      const mid = (sy + ey) / 2;
      pts = sx === ex ? [[sx, sy], [ex, ey]] : [[sx, sy], [sx, mid], [ex, mid], [ex, ey]];
      lx = (sx + ex) / 2 + Math.sign(oa) * (pillW(e) / 2 + 4); ly = mid;
    } else if (a.row === b.row) {
      const mx = (sx + ex) / 2;
      pts = sy === ey ? [[sx, sy], [ex, ey]] : [[sx, sy], [mx, sy], [mx, ey], [ex, ey]];
      const ph = e.lines.length * 13 + 6;
      lx = mx; ly = (sy + ey) / 2 + (oa ? Math.sign(oa) * (ph / 2 - 2) : 0);
    } else {
      const mx = channel.get(i);
      pts = [[sx, sy], [mx, sy], [mx, ey], [ex, ey]];
      lx = null; ly = null;
    }
    out += figPolyline(pts, P, e.style === "dashed");
    routes.push({ e, i, pts, lx, ly });
  });
  // Labels sit on their own edge: the first spot, along the edge's segments, whose pill touches no
  // node, no other edge and no other label (else the spot that touches the fewest).
  const segs = routes.flatMap((r) => r.pts.slice(1).map((q, k) => ({ i: r.i, a: r.pts[k], b: q })));
  const hits = (x1, y1, x2, y2, s) => {
    const minX = Math.min(s.a[0], s.b[0]), maxX = Math.max(s.a[0], s.b[0]), minY = Math.min(s.a[1], s.b[1]), maxY = Math.max(s.a[1], s.b[1]);
    return maxX >= x1 && minX <= x2 && maxY >= y1 && minY <= y2;
  };
  const placed = [], labels = [];
  for (const r of routes) {
    const e = r.e;
    if (!e.lines.length) continue;
    const pw = pillW(e), ph = e.lines.length * 13 + 6;
    const cands = [];
    if (r.lx !== null) cands.push([r.lx, r.ly]);
    // Along each segment: horizontal runs first (a label reads best there), longest first.
    const own = r.pts.slice(1).map((q, k) => [r.pts[k], q]).map(([p0, p1], k, all) => ({ p0, p1, k, last: k === all.length - 1, horiz: p0[1] === p1[1], len: Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) }))
      .sort((p, q) => (q.horiz - p.horiz) || q.len - p.len || p.k - q.k);
    for (const sg of own) {
      const along = sg.horiz ? pw : ph, lo = 6, hi = sg.last ? 16 : 6;
      for (const t of [0.5, 0.35, 0.65, 0.2, 0.8, 0.05, 0.95]) {
        const span = sg.len - along - lo - hi;
        const d = span > 0 ? lo + along / 2 + span * t : sg.len / 2;
        const ux = (sg.p1[0] - sg.p0[0]) / (sg.len || 1), uy = (sg.p1[1] - sg.p0[1]) / (sg.len || 1);
        cands.push([sg.p0[0] + ux * d, sg.p0[1] + uy * d, span > 0 ? 0 : 1]);
      }
    }
    let best = null;
    cands.forEach(([x, y, short = 0], k) => {
      const x1 = x - pw / 2 - 2, x2 = x + pw / 2 + 2, y1 = y - ph / 2 - 2, y2 = y + ph / 2 + 2;
      let cost = short * 3 + k * 0.001;
      for (const n of nodes) if (n.x < x2 && n.x + W > x1 && n.y < y2 && n.y + n.h > y1) cost += 10;
      for (const sg of segs) if (sg.i !== r.i && hits(x1, y1, x2, y2, sg)) cost += 10;
      for (const q of placed) if (q[0] < x2 && q[2] > x1 && q[1] < y2 && q[3] > y1) cost += 10;
      if (!best || cost < best.cost) best = { cost, x, y, box: [x1, y1, x2, y2] };
    });
    placed.push(best.box);
    labels.push(figPill(e.lines, best.x, best.y, P));
  }
  for (const n of nodes) {
    const t = figTone(P, n.tone);
    // A node with a ref opens the code snippet on the page: a focusable group with a small </> mark
    // in the top-right corner. The light (export) palette has refs off and draws the plain node.
    const ref = P.refs === true && n.ref ? n.ref : null;
    if (ref) out += `<g class="fig-ref" data-ref="${figEsc(ref)}" tabindex="0" role="button" cursor="pointer"><title>${figEsc(`Show ${ref}`)}</title>`;
    out += `<rect x="${figN(n.x)}" y="${figN(n.y)}" width="${W}" height="${figN(n.h)}" rx="8" fill="${figEsc(t.fill)}" stroke="${figEsc(t.stroke)}" stroke-width="1.3"${t.dash ? ` stroke-dasharray="4 3"` : ""}/>`;
    const textH = n.lines.length * 17 + (n.noteLines.length ? 4 + n.noteLines.length * 14 : 0);
    const top = n.cy - textH / 2;
    out += figText(n.lines, n.cx, top + 8.5, 17, 13, t.ink, ` font-weight="600"`);
    if (n.noteLines.length) out += figText(n.noteLines, n.cx, top + n.lines.length * 17 + 4 + 7, 14, 11, P.ink2);
    if (ref) {
      const gx = n.x + W - 15, gy = n.y + 8;
      out += `<path class="fig-ref-mark" d="M${figN(gx + 3)} ${figN(gy)}L${figN(gx)} ${figN(gy + 3)}L${figN(gx + 3)} ${figN(gy + 6)}M${figN(gx + 7)} ${figN(gy)}L${figN(gx + 10)} ${figN(gy + 3)}L${figN(gx + 7)} ${figN(gy + 6)}" fill="none" stroke="${figEsc(P.ink3)}" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></g>`;
    }
  }
  return { w: cols * W + (cols - 1) * gapX, h: rowY[rows - 1] + rowH[rows - 1], body: out + labels.join("") };
}

// ---- compare ----
function figCompare(spec, P) {
  const flows = spec.panels.map((p) => figFlow(p, P, 180));
  const pad = 18, gap = 16;
  const heads = spec.panels.map((p, i) => figWrap(p.title, Math.max(flows[i].w, 150) - 34, 14, true));
  const headH = Math.max(...heads.map((h) => h.length)) * 18 + 40;
  const panelH = headH + Math.max(...flows.map((f) => f.h)) + pad;
  let x = 0, out = "";
  spec.panels.forEach((p, i) => {
    const f = flows[i], pw = Math.max(f.w, 150) + pad * 2;
    out += `<g transform="translate(${figN(x)} 0)">`
      + `<rect x="0.5" y="0.5" width="${figN(pw - 1)}" height="${figN(panelH - 1)}" rx="10" fill="none" stroke="${figEsc(P.rule)}" stroke-width="1"/>`
      + `<circle cx="${pad + 11}" cy="${pad + 9}" r="11" fill="${figEsc(P.accent)}"/>`
      + figText([String(p.option).slice(0, 3)], pad + 11, pad + 9, 0, 12, P.onFill, ` font-weight="700"`)
      + heads[i].map((l, j) => `<text x="${pad + 30}" y="${figN(pad + 9 + j * 18)}" font-size="14" font-weight="600" fill="${figEsc(P.ink)}" dominant-baseline="central">${figEsc(l)}</text>`).join("")
      + `<g transform="translate(${figN((pw - f.w) / 2)} ${figN(headH)})">${f.body}</g></g>`;
    x += pw + gap;
  });
  return { w: x - gap, h: panelH, body: out };
}

// ---- sequence ----
function figSequence(spec, P) {
  const actors = spec.actors, idx = new Map(actors.map((a, i) => [a.id, i]));
  const headW = Math.round(Math.min(170, Math.max(96, ...actors.map((a) => figMeasure(a.label, 13, true) + 26))));
  const heads = actors.map((a) => figWrap(a.label, headW - 18, 13, true));
  const headH = Math.max(...heads.map((h) => h.length)) * 17 + 18;
  let colGap = headW + 34;
  for (const s of spec.steps) {
    const span = Math.abs(idx.get(s.to) - idx.get(s.from));
    if (span) colGap = Math.max(colGap, Math.min(260, figMeasure(s.label, 12) + 40) / span);
  }
  colGap = Math.round(Math.min(260, colGap));
  const lx = (i) => headW / 2 + i * colGap;
  const selfLast = spec.steps.some((s) => s.from === s.to && idx.get(s.from) === actors.length - 1);
  let y = headH + 26, rows = "";
  for (const s of spec.steps) {
    const i = idx.get(s.from), j = idx.get(s.to), dashed = s.style === "dashed";
    const self = i === j, width = self ? colGap - 60 : Math.abs(j - i) * colGap - 28;
    const lines = figWrap(s.label, Math.max(80, self && i === actors.length - 1 ? 150 : width), 12, false);
    const notes = s.note ? figWrap(s.note, Math.max(110, self ? colGap - 60 : width), 11, false) : [];
    y += lines.length * 15;
    const dash = dashed ? ` stroke-dasharray="5 4"` : "";
    if (self) {
      const x = lx(i), w = 30, h = 20;
      rows += `<path d="M${figN(x)} ${figN(y)}H${figN(x + w)}V${figN(y + h)}H${figN(x + 7)}" fill="none" stroke="${figEsc(P.ink2)}" stroke-width="1.4"${dash}/>`
        + figArrowHead(x + 1, y + h, -1, 0, P.ink2);
      rows += lines.map((l, k) => `<text x="${figN(x + w + 8)}" y="${figN(y + 3 + k * 15 - (lines.length - 1) * 15)}" font-size="12" fill="${figEsc(P.ink)}" dominant-baseline="central">${figEsc(l)}</text>`).join("");
      rows += notes.map((l, k) => `<text x="${figN(x + w + 8)}" y="${figN(y + h + 2 + k * 14)}" font-size="11" font-style="italic" fill="${figEsc(P.ink2)}" dominant-baseline="central">${figEsc(l)}</text>`).join("");
      y += h + Math.max(0, notes.length * 14 - 8) + 18;
    } else {
      const x1 = lx(i), x2 = lx(j), dir = j > i ? 1 : -1;
      rows += figPolyline([[x1, y], [x2 - dir * 1, y]], P, dashed);
      rows += figText(lines, (x1 + x2) / 2, y - 9 - (lines.length - 1) * 15, 15, 12, P.ink);
      if (notes.length) rows += figText(notes, (x1 + x2) / 2, y + 13, 14, 11, P.ink2, ` font-style="italic"`);
      y += 22 + notes.length * 14;
    }
  }
  const h = y + 6;
  let out = actors.map((a, i) => `<line x1="${figN(lx(i))}" y1="${headH}" x2="${figN(lx(i))}" y2="${figN(h)}" stroke="${figEsc(P.ink3)}" stroke-width="1" stroke-dasharray="3 4"/>`).join("");
  out += actors.map((a, i) => `<rect x="${figN(lx(i) - headW / 2)}" y="0" width="${headW}" height="${headH}" rx="8" fill="${figEsc(P.accentSoft)}" stroke="${figEsc(P.accent)}" stroke-width="1.3"/>`
    + figText(heads[i], lx(i), headH / 2 - (heads[i].length - 1) * 8.5, 17, 13, P.ink, ` font-weight="600"`)).join("");
  return { w: lx(actors.length - 1) + headW / 2 + (selfLast ? 150 : 0), h, body: out + rows };
}

// ---- entry ----
export function renderFigure(spec, { palette } = {}) {
  const err = validateFigure(spec);
  if (err) throw new Error(err);
  const kind = spec.kind ?? "file";
  if (kind === "file") return "";
  const P = { ...THEME_PALETTE, ...(palette || {}) };
  const r = kind === "flow" ? figFlow(spec, P) : kind === "compare" ? figCompare(spec, P) : figSequence(spec, P);
  const m = 16, w = Math.ceil(r.w + m * 2), h = Math.ceil(r.h + m * 2);
  const title = spec.caption || `${kind} figure`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${figEsc(title)}" font-family="${figEsc(P.font)}">`
    + `<title>${figEsc(title)}</title><rect width="${w}" height="${h}" fill="${figEsc(P.bg)}"/>`
    + `<g transform="translate(${m} ${m})">${r.body}</g></svg>`;
}
