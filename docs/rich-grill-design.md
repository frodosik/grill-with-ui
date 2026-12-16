# Rich grill: design contract

This file is the contract every change in the `feat/rich-grill` work follows. It fixes the
state schema additions, the page behaviour, and the agent rules, so independent pieces fit.
Read it fully before touching code. Keep the project's constraints: **one Node script, one
HTML page, small helper modules, zero dependencies, no build step**, everything works offline,
both themes (light/dark via CSS variables and `light-dark()`), and every new field is
**optional**, so an old `state.json` renders exactly as before.

## Goal (user's words, condensed)

The user must *see and feel* each idea, its advantages and disadvantages, so they can make
good decisions and cut nonsense fast. Concretely:

1. Information is ordered **top-down by importance**: conclusion first, critical facts next,
   non-critical detail at the bottom (folded).
2. Decisions are taken **most critical first**: "what breaks first" if this is decided wrong.
3. The agent has many good "puzzle pieces" (content blocks, figures, refs) that are cheap for
   it to emit and render consistently.
4. The agent **researches** good patterns, prior art and known pitfalls before asking, and
   shows them with sources.
5. A **decision map** shows how decisions depend on each other; a **Decided** panel shows a
   live summary; each recommendation change shows **what changed and why**.

## Order of importance on a question card (top → bottom)

1. Crumb, importance pill, **impact** pill (new) and the `breaks` line (new).
2. Title + **tldr** (new, one sentence, the conclusion).
3. Options (with rating chips) — or the **matrix** view of the same (toggle).
4. Recommendation `why`, then **what changed** (from `recHistory`) when the rec changed.
5. `blocks` the agent marks `"fold": false` (default for callout tones `risk`/`warn` and for
   `figure`), in the order given.
6. `body` (now block markdown) and every other block, under a **Details** fold that starts
   closed when the card has a `tldr`, open otherwise (old sessions unchanged).
7. Staged line, answer controls, links.

The thread panel keeps its order; agent messages may carry `blocks` and `refs` too.

## Schema additions (all optional)

### Question

```jsonc
{
  "tldr": "One sentence: the conclusion or the crux.",
  "impact": "blocker|high|medium|low",      // what a wrong pick costs the system
  "breaks": "What fails first, and how, if this is decided wrong.",
  "blocks": [ /* content blocks, see below */ ],
  "refs":   [ /* references, see below */ ],
  "recHistory": [ /* server-maintained, see below */ ],
  "options": [{ "k": "A", "text": "short", "ratings": {…},
                "detail": "block markdown, shown folded under the option",
                "breaks": "what fails first with this option" }]
}
```

`rec` gains an optional `changed` string: *why* the recommendation changed. Validation: when a
patch changes the recommended key(s) (or `rec.text`) of a question that already had a `rec`,
`rec.changed` is **required** (non-blank). The server then appends the previous rec to
`recHistory` as `{ option|options|text, why, at, replacedBecause: <new rec.changed> }`, newest
last, capped at 10. The agent never writes `recHistory` itself (patch rejects it). A rec patch
that keeps the same key(s) and only rewrites `why` does not create history.

**Sorting** (page): within a round, questions sort by impact rank (blocker 0, high 1, medium 2,
low 3, missing = medium) first, then by the existing level rank, then natural id. A round with
no impact and no levels keeps its order (old sessions unchanged). Default open-question
selection follows that order. The nav item shows a small impact marker for blocker/high.

### Content blocks (`blocks`, on a question and on an agent thread message)

Every block is `{ "type": "...", "fold"?: boolean, ... }`. Text fields are **block markdown**
(see Formatting) unless stated. Limits: ≤ 12 blocks per question, ≤ 4 per thread message.

| type | fields | purpose |
|---|---|---|
| `callout` | `tone`: info\|tip\|insight\|warn\|risk, `title?`, `text` | one key point, coloured by tone |
| `list` | `style`: bullet\|numbered\|check, `items`: [text] (check items: `{text, done}`) | enumerations |
| `table` | `columns`: [text], `rows`: [[text]], `caption?`, `highlight?`: column index | comparisons with own columns |
| `code` | `lang?`, `text` (raw, never markdown), `caption?` | code, config, payloads |
| `quote` | `text`, `source?`, `href?` (http/https) | a cited statement |
| `beforeAfter` | `before`: {title?, text}, `after`: {title?, text} | feel the change |
| `metric` | `items`: [{label, value, hint?, tone?: good\|mixed\|poor\|neutral}] | numbers, estimates |
| `steps` | `items`: [{title, text?}] | a flow in words |
| `scenario` | `title?`, `text`, `outcome?`, `tone?` (good\|poor\|neutral) | "imagine user X does Y" |
| `patterns` | `items`: [{name, text, verdict: use\|consider\|avoid, href?}] | researched prior art & anti-patterns |
| `figure` | see Figures | diagrams |

Unknown block types are rejected by `patch` with a one-line error naming the allowed types.
The page renders an unknown type (from a newer agent) as nothing rather than breaking.

### Figures (`{ "type": "figure", ... }`)

Rendered by the shared pure module `figure.mjs` (`renderFigure(spec, { palette }) → SVG string`),
inlined into `page.html` exactly like `markdown.mjs`/`md()` with a parity test. Colours come
from CSS variables when inlined in the page; the export path uses fixed light colours.

```jsonc
{ "type": "figure", "kind": "flow", "caption": "…",
  "nodes": [{ "id": "ui", "label": "Widget", "col": 0, "row": 0, "tone": "accent", "note": "optional small text" }],
  "edges": [{ "from": "ui", "to": "api", "label": "POST /ask", "style": "solid|dashed" }] }

{ "type": "figure", "kind": "compare", "caption": "…",
  "panels": [{ "option": "A", "title": "…", "nodes": […], "edges": […] }, …] }   // 2–4 panels side by side

{ "type": "figure", "kind": "sequence", "caption": "…",
  "actors": [{ "id": "u", "label": "User" }, …],
  "steps": [{ "from": "u", "to": "api", "label": "ask", "style": "solid|dashed", "note": "optional" }] }

{ "type": "figure", "file": "figures/q3.svg", "caption": "…" }   // fallback for anything else
```

Tones: default, accent, ok, warn, risk, muted. `col`/`row` are small integers (grid layout;
`row` defaults to the order within the column). Limits: ≤ 16 nodes and ≤ 24 edges per
flow/panel, ≤ 4 panels, ≤ 8 actors, ≤ 30 steps; labels ≤ 60 chars, notes ≤ 120. Validation
checks ids unique, edges/steps reference existing ids. The SVG fallback `file` must match
`^figures/[a-z0-9-]+\.svg$`, exist in the session folder, ≤ 200 KB; the server serves it at
`/figure?f=<name>` with `Content-Type: image/svg+xml`, `Content-Security-Policy:
default-src 'none'; style-src 'unsafe-inline'`, `X-Content-Type-Options: nosniff`, and the
page shows it only through `<img>` (no scripts run). The token gate applies as for `/visual`.

A new send action `{ "q": "q3", "type": "figure" }` (button **Diagram** next to Explore
deeper, immediate like Explore) asks the agent to add a figure block to that question.

`node server.mjs figure --session S --q q3 [--index N] --out path.svg` writes a figure block
as a standalone light-theme SVG (used by Finish to embed figures in the doc).

### References (`refs`, on a question and on an agent thread message)

```jsonc
{ "kind": "code", "path": "src/queue.ts", "line": 42, "end": 60, "note": "why it matters" }
{ "kind": "web",  "href": "https://…", "title": "…", "note": "…" }
```

Inline form inside any block-markdown text: `[[src/queue.ts:42]]` or `[[src/queue.ts:42-60]]`
renders as a code-ref chip. Clicking a code chip opens a popover with the snippet fetched from
`GET /ref?path=…&line=…&end=…` (token-gated). Server rules: path is relative to the session's
`project` root; resolve with `realpath` and reject anything outside the root (symlink escapes
included); reject `.git/`, `node_modules/`, `.env*`, `*.pem`, `*.key`, `id_rsa*`, and files
> 1 MB or binary (NUL byte in the first 8 KB); return JSON `{ path, start, end, lines: [...],
total }` with up to 80 lines (default context: 6 lines around `line` when `end` is absent).
Web refs render as links (http/https only, `target=_blank rel=noopener noreferrer`).

## Formatting (block markdown)

`markdown.mjs` grows from inline-only to block markdown, page `md()` stays its exact inline
copy (parity test). Escape first, then add tags; never allow raw HTML. Supported: paragraphs
(blank line), `-`/`*` bullets, `1.` numbered, `- [ ]`/`- [x]` checklists, one level of nesting
by two-space indent, fenced code ```` ```lang ```` (content escaped, no inline formatting),
`> ` quotes, GitHub alerts `> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]`
rendered as callouts, pipe tables with a header separator row, `###`/`####` headings (rendered
as small bold headings, never page-level), `---` rule, plus the existing inline set (bold,
italic, `code`, http(s) links) and the new `[[path:line]]` ref chips. Plain single-line text
must render exactly as before (no wrapping `<p>` for a single paragraph) so old sessions and
tests are unchanged. Explore pros/cons and option `text` stay inline-only.

## Page views and panels

- **Map** (header button `Map`, toggles like Visual ⇄ Questions): an SVG decision map built by
  the page from `questions` alone (no agent cost). Columns = rounds, nodes = questions (id,
  short title, status colour, impact border weight, level marker), edges = `deps`. Selecting a
  node highlights its ancestors and descendants, shows a side card (tldr, answer or rec,
  breaks), and a button to open it. Layout is deterministic (no physics).
- **Decided** (header button `Decided · N`, a drawer): every answered question in dependency
  order: id, title, the chosen option's text (or text answer), tldr, durable marker; then
  deferred ones; then open count. Click navigates. Updates live with the poll.
- **Matrix** toggle on a card with rated options: a table options × axes with the same chips,
  the recommended row marked, plus a `breaks` column when options carry `breaks`. The
  preference (list/matrix) persists in local storage.

## Resolved details (normative)

- `tldr` and `breaks` (question and option) are **inline** markdown (no blocks); `tldr` ≤ 200
  chars, `breaks` ≤ 240. `option.detail` is block markdown ≤ 2000 chars.
- **impact vs level**: `impact` is what a wrong pick costs the *system* (what breaks, how
  badly); `level` is how much of the *user's attention* the question needs (stakes ×
  closeness). They usually agree (blocker/high ⇒ check or careful), but a blocker with an
  obvious answer is `check`, never `careful`. Sorting uses impact first, level second.
- Tone sets per block: `callout` info|tip|insight|warn|risk; `metric` and `scenario`
  good|mixed|poor|neutral; `figure` nodes default|accent|ok|warn|risk|muted.
- `fold`: `true` always folds (even risk callouts), `false` always shows in the top section,
  absent = default (risk/warn callouts and figures shown, everything else folded under
  Details when the card has a `tldr`).
- `table.highlight` is a 0-based column index. `list` `check` items may be plain strings
  (= not done) or `{text, done}`.
- Code refs require `line` ≥ 1; `end` ≥ `line`, `end − line` ≤ 200.
- A `compare` figure on a question: each panel's `option`, when given, must be one of the
  question's option letters.
- `figure.mjs` validates the figure spec only: the server removes `type` and `fold` before
  calling `validateFigure`. Render API is `renderFigure(spec, { palette })` with
  `THEME_PALETTE` (CSS vars, default) and `LIGHT_PALETTE` (hex, for export).

## Agent rules (SKILL.md and the reference file `blocks.md`)

- SKILL.md stays the procedure; the full block/figure/ref vocabulary with copy-paste examples
  lives in `blocks.md` (read when composing a round), so SKILL.md does not bloat.
- **Research before asking**: before writing a round, spend a bounded effort (codebase first,
  then project docs, then the web) on established patterns, prior art and known failure modes
  for the decision; record what helps as a `patterns` block or `refs`, with sources. Never
  pad; skip when the question is taste.
- **Domain packs** in `packs/`: `software-product.md` (SaaS/AI product engineering, used for
  ansura.app — an AI support chat that answers from a customer's knowledge base), and
  `business.md` (pricing, go-to-market, positioning, operations). A pack gives: axes preset,
  a "what usually breaks first" checklist, research sources, and question templates. At Start
  the agent picks the pack matching the topic (or none) and records it as `pack` in state.
- **Inverted pyramid**: tldr = conclusion; first block = the most decision-relevant fact; folds
  for detail. **Criticality first**: each round asks the frontier questions with the highest
  impact first; every question gets `impact` and `breaks`.
- Use a figure when options differ **structurally** (components, data flow, call order, state);
  never for skim/yours questions; at most one or two per question.
- When changing a rec, always give `rec.changed`.

## Implementation notes

Where the code (`server.mjs`, `page.html`, `figure.mjs`) differs from or refines the text
above; the code is the source of truth, and `blocks.md` follows it.

- **Folds need a `tldr`.** Without one there is no Details fold at all: `body` shows under the
  title and every block shows in order, `fold` ignored (the text above says the fold starts open).
- **Compare figures** are stacked in the card (each panel drawn as its own flow under an
  option header, the recommended one marked); `renderFigure` and the exported SVG keep them
  side by side. Panels need `option` and `title`; on a question or its thread `option` must
  be one of the question's letters.
- **`/ref`** returns `{ path, start, end, line, last, total, lines }`: `line`/`last` are the
  cited range, `start`/`end` the shown window. A single line gets ±6 lines of context, a range
  ±3; a window over 80 lines is cut to the first 80 lines from `line`. A line past the end is 416.
- **`/figure`** takes the full relative path: `/figure?f=figures%2F<name>.svg`.
- **`figure` CLI**: `--index` is 1-based (default 1) and counts only the question's own figure
  blocks; figures on thread messages cannot be exported. A `file` figure is copied as is.
- **What changed** shows the latest `recHistory` entry under the why; the History fold lists
  only the older entries. `rec.changed` is ≤ 300 chars; it stays on the rec, so the next move
  needs a new one.
- **Refs** are, like blocks, accepted on agent thread messages only. Code refs are checked
  for shape only at patch time (`path` without `.`/`..` segments, ≤ 240 chars); existence and
  the deny rules are enforced when `/ref` serves them. Ref `note` ≤ 300, web `title` ≤ 200.
- **Strict blocks**: unknown fields on a block, item, ref or figure are rejected; table rows
  must have exactly one cell per column; metric `value` is a number or a string ≤ 40 chars;
  `scenario.tone` accepts `mixed` (the table above omits it). Limits not stated above: text
  ≤ 4000, titles/captions ≤ 200, list/steps ≤ 20 items, metric ≤ 8, patterns ≤ 10, table ≤ 8
  columns × 40 rows, code ≤ 8000 chars.
- **`file` figures** are checked on disk only for the blocks a patch gives (`blocks`,
  `blocksAppend`, an appended thread message), so the SVG must exist before that patch; a later
  patch never fails on a removed file. A thread figure's compare-panel letters are likewise
  checked only when its message is appended (the thread is append-only, so an old message never
  locks the options); a question's own blocks are always checked against its current letters.
- **Append forms**: on a question, `blocksAppend: [...]` / `refsAppend: [...]` append to `blocks` /
  `refs` (same validation and the same 12 limit); they are folded in and never stored, and
  giving `blocks` with `blocksAppend` (or `refs` with `refsAppend`) in one patch is an error.
- **Immutable keys**: `project` and `created` (and `key`, `id` if present) are set by `new`; a
  patch that changes them is rejected.
- **`/ref` allowlist**: only paths the current state cites are served: code refs anywhere in a
  question (question and agent-message `refs`) and `[[path:line]]` chips in any of its text;
  anything else is 403 `{error:"not referenced"}`. The deny rules match case-insensitively per
  path segment after trailing dots/spaces are stripped: `.git`, `node_modules`, `.ssh`, `.aws`,
  `.gnupg`, `.env*`, `*.env`, `*.pem|key|p12|pfx|jks|keystore`, `id_*`, `.npmrc`, `.netrc`,
  `.git-credentials`, `.pypirc`, `credentials*`, `*.tfstate*`, `secrets*`; a hard-linked file
  (link count > 1) is refused. Loopback `/ref` has no token, like every loopback path.
- **Headers**: `/` sends a CSP allowing only its one inline script by sha256 (`default-src
  'none'`, `connect-src`/`frame-src`/`img-src 'self'` (+ `data:`), `frame-ancestors 'none'`) and
  `X-Frame-Options: DENY`; `/visual` sends `sandbox allow-scripts; frame-ancestors 'self'`.
  `/state` sends an `ETag` and answers a matching `If-None-Match` with 304; the page uses it.
- **`summary` CLI**: `node server.mjs summary --session S` prints a header (topic, pack, handled,
  visual version/stale, counts) and one line per question: `id rN status impact level · title ·
  ans=… · rec=… · tldr=…` (120 chars).
- **`rec.changed`** must differ from the stored one when the recommendation moves.
- **Inline-only fields** also include `rec.text`, `rec.changed`, term `def`, block titles,
  captions, labels and hints; `title` and metric `value` are plain text. `rec.why`, thread
  message text and table cells are block markdown.
- **Self-contained card (I1)**: question `context` and the grill-wide `context` are replaced
  whole by a patch, not merged. `pros`/`cons`/`unknowns` need ≥ 1 item when given, every string
  non-empty; `price` and `pros`/`cons` are allowed on `yours` questions. Density follows level:
  `careful`, or a `blocker` without a `check`/`skim` level, starts with Details and More
  arguments open; `check` shows the first screen; `skim` shows one-line pros/cons, moves `price`
  under More arguments and `unknowns` into Details. The card has no sources list: sources live
  in the Path tab and as inline chips. "Already decided" and the path
  summary line appear only on cards with a `tldr` or any new field. Fold choices persist per
  session.
- **Path to decision, `rejected`, Check (I2b)**: `rejected` is 1–6 `{text, why}` (non-empty,
  ≤ 240, other keys rejected, `null` removes). The aside has Discussion | Path to decision tabs
  (choice per session; works in the focus slide-over, whose strip has a Path to decision
  button). Sections top-down: Context, Options considered (counts include `rejected`),
  Rejected early, Why the recommendation won, Devil's advocate (if `explore.against`),
  Unknowns with Check, Sources (`refs`, then each distinct inline chip; "No sources cited"
  when empty); empty sections are omitted except Sources. The summary line counts one source
  per file/URL, the tab lists each chip location. Check sends `{q, type:"check", item, hint?}`
  at once (hint trimmed, omitted when empty), one per unknown, "Checking…" until handled,
  sharing the one-POST guard with Devil's advocate; `userOnly` shows "Only you can check
  this"; none after Finish; it does not mark the question "sent".
- **Figure node refs and Devil's advocate (I2a)**: a node `ref` (`path:line` / `path:a-b`) is
  clickable (also Enter), opens the snippet popover and shows a ‹› corner mark; the light export
  palette drops it; `/ref` serves node refs. Explore is the **Devil's advocate** button (action
  type still `explore`): `explore { against, scenario, holds }`, texts ≤ 1200, legacy `rows`
  still accepted. The discussion shows "Strongest case against", "How it fails" and a verdict
  (holds / changed / did not hold; `holds: false` without a moved rec reads "did not hold", so
  the agent then changes `rec` with `rec.changed`). **Focus mode**: header button and the F key
  (ignored while typing or with modifiers), full-width card, question strip on top, discussion
  slide-over (×, Esc, click outside), persisted; hidden in Map/Visual and on screens ≤ 760px.
