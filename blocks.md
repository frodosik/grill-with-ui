# Blocks: composing a question

Read this before writing round 1, and again when unsure of a field, block or limit. It is the
card vocabulary and the rules that order it; if a limit here ever differs from
`validateState` in `server.mjs`, the code wins. [`blocks-example.md`](blocks-example.md) is a
full, validated question to copy from; [`schema.md`](schema.md) lists every state field.

**Language.** JSON keys and enums stay English. Every user-visible string is written in the
**conversation language**, the language the user writes to you in.

## 1. Self-contained card (top priority)

**What the user sees on screen is all they know about the product.** Every question lets them
decide from the card alone, never from memory, vibes, or guesses, and without wading through
text: the page shows a **first-screen budget** (per option: `pros[0]`, `cons[0]`, `price`, `fit`, `undo`;
context in ≤ 3 lines) and folds the rest under **More arguments**. Write for that screen.
A patch **replaces** `context` (grill-wide and question) and `unknowns` whole, as it does
`options`: resend every part you keep. `pros`, `cons`, `unknowns` need ≥ 1 item when given
and every string is non-empty; drop a field with `null`, never `[]` or `""`.

| Field | Holds | Rule |
|---|---|---|
| top-level `context` `{ product, stack, limits }` | what the product is, its stack, standing constraints | **Once**, in the round 1 patch (each ≤ 600). The page shows it collapsed on every card; a question never repeats it |
| question `context` `{ now, limits, affects, decided }` | what this question adds: how it works today, constraints specific to it, who or what it touches | each part optional, inline ≤ 240 |
| `context.decided` | one line on how the answered `deps` constrain this question | the page prints "Already decided: Q1 → A" from `deps` (on cards with a `tldr` or any card field above); do not restate the answer, say the consequence ("one shared index, so scores are comparable") |
| option `pros` / `cons` | concrete arguments, ≤ 6 each, ≤ 240 chars, **strongest first** | `cons[0]` = what breaks first with this option; do not also write it as the option's `breaks` |
| option `price` | what you give up by choosing it (money, time, flexibility, risk), one line ≤ 200 | an answer to "what do I pay", not "cons in general"; never restates a con |
| option `fit` | "Best if": the situation in which this option wins, against the user's facts, ≤ 200 | not a pro in other words |
| option `undo` | "Change later": what reversing costs (a flag, a migration, a rewrite), ≤ 200 | |
| question `terms` `[{ term, means }]` | plain-language meaning of each acronym, library or codename the card uses, 1–8 | `term` ≤ 40, `means` ≤ 200; the page folds them under the tldr. Define only what a newcomer would not know |
| question `unknowns` `[{ text, how?, userOnly? }]` | gaps you could not close, ≤ 8 | `how` = a concrete check step; `userOnly: true` when only the user can check (production data, customer opinion). The page puts a **Check** button on the rest (§ 12) |
| question `rejected` `[{ text, why }]` | options dropped before they became cards, ≤ 6 | 1–6 items, `text` and `why` non-empty, ≤ 240 each, no other keys; `null` removes. Shown in the Path tab under Rejected early |

**Omit what you have nothing real for.** Any `context` part, `price`, `unknowns`, `rejected`
may be absent; never fill one to fill it.

**Strongest first.** The page cannot tell which argument is strongest, so you order: the first
`pro` is the best reason to pick the option, the first `con` the one that bites first. A
decisive objection at position 3 means the user decides without it.

**Concrete and about this product.** Name the thing that gets better or worse, with a chip
`[[path:line]]` inside the argument it supports:
- Bad: "More flexible", "scales better", "adds complexity".
- Good pro: "An uncovered question never produces generated text, which is what the landing
  page promises."
- Good con: "Threshold set too high hands off answerable questions: every extra handoff lands in
  the tenant's inbox [[src/handoff/queue.ts:12]]."
- Good price: "One more tuning loop on real logs before launch."

**The card decides, the path audits.** The card holds everything needed to decide: a person
who just joined, with no memory of earlier rounds, must be able to choose from it alone. The
**Path to decision** tab shows only what the card does not: the full recommendation history
(`recHistory`), `rejected`, the later questions that build on this one, and sources (`refs` and
chips). It never repeats context, options, `rec.why`, the devil's advocate or unknowns, so write
no separate log. The path summary line counts those four; the Discussion tab holds the thread
and the devil's advocate result.

### Field roles

Each fact goes in one field. Write the card so no two fields say the same thing.

| Field | Says | Must not |
|---|---|---|
| `tldr` | The decision and the recommended pick, one sentence | Argue; that is `rec.why` |
| `context.now` | The problem as it stands, in plain words | Assume the reader saw earlier rounds |
| `context.limits` | Hard requirements for this decision | List preferences that exclude nothing |
| `context.affects` | Who or what the decision touches | |
| `breaks` (question) | What goes wrong first if decided wrong, as a scene | Restate one option's con |
| `option.text` | What the option is, plain | Sell it |
| `pros` / `cons` | Distinct consequences, strongest first | Repeat `price`, `fit` or `undo` |
| `price` | What you give up by picking it | Restate a con |
| `fit` | When this option wins | Repeat a pro |
| `undo` | Cost of reversing later | |
| `option.breaks` | Only for an option without `pros` / `cons` (older cards, the matrix). With cons, write the failure as `cons[0]` | Sit next to cons |
| `rec.why` | Why this pick for this user: which limits decide it, why the runner-up loses | Repeat the pros already shown |
| `terms` | Jargon a newcomer would not know | Define plain words |

Newcomer rule: every card field reads on its own. No unexplained acronyms (put them in
`terms`), no "point 2 of the Gemini doc" without saying what point 2 is.

**Depth follows level.** `careful`, or a `blocker` with no `check`/`skim` level, starts expanded
(Details and More arguments open); `check` shows the first screen; `skim` shows one-line
pros/cons and `fit`, moves `price` and `undo` under More arguments and `unknowns` into Details. Readers' fold
choices persist per session. You still write complete data; on `skim` keep one `pro` and one
`con` per option. A `yours` question may carry `pros`/`cons`/`price` too; use them only when
they help the user's taste call, otherwise context only.

## 2. The card: inverted pyramid

The page lays a card out top-down by importance; write it the same way:

1. `impact` pill + `breaks` line: what is at stake.
2. `title` + `tldr`: the question and its **conclusion** in one sentence.
   `terms` fold right under the tldr.
3. `options` with rating chips, For, Against, Price, **Best if** (`fit`), **Change later** (`undo`).
4. `rec.why`, then `rec.changed` when the rec moved (the latest change only; older ones are in the Path tab).
5. Unfolded blocks: risk/warn callouts and figures by default, or any block with `"fold": false`.
6. **Details** fold (closed): `body` and every other block, including `"fold": true` ones.

The fold exists only when the card has a `tldr`; without one, `body` and every block show in
order and `fold` is ignored. **Every question has a `tldr`, except `yours` questions.**

The reader of lines 1–2 knows what you recommend and what it costs; the reader of step 4 can
decide; the rest is evidence opened by a doubter. So:

- `tldr` = the conclusion (or the crux of a close call), never background.
  Bad: "Retrieval can return low-similarity chunks, which raises the question of what to do."
  Good: "Below a grounding threshold the bot hands off instead of answering; it costs ~1 extra
  handoff in N and removes invented policies."
- After the context, the next block (if any) = the single most decision-relevant fact (a risk callout
  with the one failure to weigh, not a table of every vector database). Order the rest by how much each
  would change the user's mind; drop the ones that would not.
- Background, history and mechanics go in `body` or folded blocks.

## 3. Impact and breaks: criticality first

`impact` is what a **wrong pick costs the system**; `level` is what the question deserves of
the **user's attention** (SKILL.md). A clear-call blocker is `impact: "blocker"`,
`level: "check"`. The page sorts a round by impact, then level.

| impact | wrong pick means | typical |
|---|---|---|
| `blocker` | cannot ship, or irreversible harm: cross-tenant leak, legal liability, data loss, security hole | isolation, grounding, auth, injection |
| `high` | a core promise or the unit economics fail; fixing later is a migration | cost per conversation, ingestion model, eval gate |
| `medium` | visible degradation, fixable in a sprint | latency budget, retry policy, UI flow |
| `low` | cosmetic or trivially reversible | naming, copy, defaults |

`breaks` = what fails first if decided wrong: who notices, what they see, when. One sentence,
no hedging. Bad: "Could cause security issues." Good: "Tenant A's visitor gets a cited answer
from tenant B's PDF." Option `breaks` is only for an option without `pros`/`cons`; otherwise the failure is that
option's `cons[0]`, written once.

**Ordering a round.** Before writing it, list the open decisions whose prerequisites are
settled and ask "which, decided wrong, breaks first and worst?". Ask those first, up to three
when independent. A `low` question waits while any `blocker`/`high` is askable. Never inflate
impact to move a question up: the user learns to ignore the pill.

## 4. Formatting

- **Block markdown:** `body`, `rec.why`, option `detail` (≤ 2 000 chars, folded under
  **More**), thread message `text`, table cells, block text fields, `explore.against` and
  `explore.scenario` (≤ 1 200).
- **Inline only** (bold, italic, `code`, links, chips): `tldr`, `breaks`, option `text` and
  `breaks`, `rec.text`, `rec.changed`, term `def`, question term `means`, block titles, captions, labels, hints,
  table headers, `pros`, `cons`, `price`, `fit`, `undo`, every `context` part (top-level and question),
  `unknowns` `text`/`how`, `rejected` `text`/`why`.
- **Plain text:** `title`, metric `value`, figure labels. Raw HTML never renders.

| Write | Renders as |
|---|---|
| blank line | new paragraph |
| `- item` / `* item`, `1. item` | bullet / numbered list (one nesting level: two-space indent) |
| `- [ ] todo` / `- [x] done` | checklist |
| ```` ```ts ```` … ```` ``` ```` | code block (escaped, no inline formatting) |
| `> text` | quote |
| `> [!NOTE]` `[!TIP]` `[!IMPORTANT]` `[!WARNING]` `[!CAUTION]` | callout |
| pipe table with `\|---\|` separator row | table |
| `### Heading`, `#### Heading` | small bold heading |
| `---` | rule |
| `**b**`, `*i*`, `` `code` ``, `https://…` | inline formatting |
| `[[path:line]]`, `[[path:a-b]]` | code-ref chip (section 7) |

Prefer a typed block over its markdown twin for the card's key point: a `callout` block can
be unfolded and ordered; a `> [!WARNING]` in `body` sits in the fold.

## 5. Content blocks

Every block is `{ "type": …, "fold"?: boolean, … }` with only its own fields (an unknown
type or field fails the patch). Limits: ≤ 12 per question, ≤ 4 per agent thread message (only agent
messages carry blocks and refs); text ≤ 4 000 chars, titles/captions ≤ 200; lists and steps
1–20 items. A good card carries 2–5 blocks; each must change the decision or the user's
confidence in it. To add blocks to an existing question use `blocksAppend` (SKILL.md).

| type | use for (not for) | minimal example |
|---|---|---|
| `callout` | the one fact that must not be missed; `tone` required: info, tip, insight, warn, risk (risk/warn unfold). Not prose. | `{ "type": "callout", "tone": "risk", "title": "Binding answers", "text": "A support bot's answer counts as the company's statement." }` |
| `list` | 3–7 parallel items; `style` bullet (default), numbered, check (only check items may be `{text, done}`). Not an argument or a comparison. | `{ "type": "list", "style": "check", "items": [{ "text": "Tenant filter in the query", "done": true }, "Filter covered by a test"] }` |
| `table` | rows × columns the ratings cannot carry; ≤ 8 columns, ≤ 40 rows, every row one cell per column; `highlight` = 0-based column. Not restating ratings (Matrix does). | `{ "type": "table", "columns": ["Store", "Tenant filter"], "rows": [["pgvector", "SQL WHERE + RLS"], ["Hosted vector DB", "namespace per tenant"]], "highlight": 1 }` |
| `code` | the exact shape under discussion, ≤ 20 lines; `text` raw. Not whole files (cite a ref). | `{ "type": "code", "lang": "sql", "text": "SELECT id FROM chunks WHERE tenant_id = $1 LIMIT 8;", "caption": "Filter inside the query" }` |
| `quote` | an authoritative line that settles a point (`href` http/https). Not paraphrase. | `{ "type": "quote", "text": "Explicitly give Claude permission to admit uncertainty.", "source": "Anthropic docs", "href": "https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/reduce-hallucinations" }` |
| `beforeAfter` | what an end user sees today vs after. Not abstract trade-offs. | `{ "type": "beforeAfter", "before": { "title": "Today", "text": "Bot invents a rule." }, "after": { "title": "With the gate", "text": "Bot hands off." } }` |
| `metric` | the 1–4 numbers the decision turns on (≤ 8 items; `value` number or string ≤ 40, `label` ≤ 80, `hint` ≤ 300 = source and assumption; `tone` good, mixed, poor, neutral). Say "≈"; no invented precision. | `{ "type": "metric", "items": [{ "label": "Model cost / conversation", "value": "≈ $0.01", "hint": "6 turns × 3k tokens, assumed", "tone": "neutral" }] }` |
| `steps` | a procedure where order matters and a figure is overkill. Not structural option differences. | `{ "type": "steps", "items": [{ "title": "Retrieve", "text": "top 8, tenant-filtered" }, { "title": "Gate", "text": "weak → handoff" }] }` |
| `scenario` | one concrete person feeling a failure or benefit (`tone` as metric). Not decoration. | `{ "type": "scenario", "title": "Uncovered question", "text": "Asks about a discount not in the KB.", "outcome": "A: invents one. B: hands off.", "tone": "poor" }` |
| `patterns` | researched prior art (≤ 10 items; `verdict` use, consider, avoid; `href`). Not generic best practice. | `{ "type": "patterns", "items": [{ "name": "Hybrid search + rerank", "text": "−67 % failed retrievals on Anthropic's benchmark.", "verdict": "use", "href": "https://www.anthropic.com/research/contextual-retrieval" }] }` |
| `figure` | structural differences; section 6. | |

## 6. Figures

A figure earns its place when the options differ **structurally** (components, data flow,
call order, states). Skip it when they differ only in a parameter. **Never on `skim` or
`yours` questions**; at most one or two per question. `compare` for "A or B", `flow` for the
one recommended design, `sequence` for who calls whom and when.

Limits: ≤ 16 nodes and ≤ 24 edges per flow/panel, 2–4 panels, 2–8 actors, ≤ 30 steps; labels
≤ 60, notes ≤ 120, caption ≤ 200. Ids match `[A-Za-z0-9_-]{1,32}`, unique; `col`/`row` are
integers 0–11, no two nodes in one cell; edges reference existing ids, no self-loops. Node
`tone`: default, accent, ok, warn, risk, muted; edge/step `style`: solid, dashed. Edge `label`
optional; sequence step `label` required. A node may carry `ref`: `"path:line"` or
`"path:a-b"`, which makes it clickable (or Enter) to a snippet popover and draws a small ‹› corner mark; set it
on nodes that are concrete code (a function, a file), not on abstract boxes. The exported SVG
(light palette) drops refs; `/ref` serves node refs like chips.

```json
{ "type": "figure", "kind": "flow", "caption": "Answer path with a grounding gate",
  "nodes": [ { "id": "api", "label": "Answer API", "col": 0, "tone": "accent" },
    { "id": "llm", "label": "Model", "col": 1, "row": 0 },
    { "id": "inbox", "label": "Agent inbox", "col": 1, "row": 1, "tone": "warn", "note": "with transcript" } ],
  "edges": [ { "from": "api", "to": "llm", "label": "grounded prompt" },
    { "from": "api", "to": "inbox", "label": "below threshold", "style": "dashed" } ] }
```

`compare`: one panel per option; `option` is one of the question's letters, `title` required.
The card stacks panels under option headers and marks the recommended one; the SVG export
puts them side by side.

```json
{ "type": "figure", "kind": "compare", "caption": "Where the tenant filter lives",
  "panels": [
    { "option": "A", "title": "Filter after search",
      "nodes": [{ "id": "q", "label": "Query", "col": 0 }, { "id": "all", "label": "All tenants' chunks", "col": 1, "tone": "risk" }],
      "edges": [{ "from": "q", "to": "all", "label": "top 8, then drop" }] },
    { "option": "B", "title": "Filter inside the query",
      "nodes": [{ "id": "q", "label": "Query + tenant_id", "col": 0 }, { "id": "t", "label": "Tenant's chunks only", "col": 1, "tone": "ok" }],
      "edges": [{ "from": "q", "to": "t", "label": "WHERE tenant_id" }] } ] }
```

`sequence`: actors left to right, steps top to bottom.

```json
{ "type": "figure", "kind": "sequence", "caption": "Handoff after unsure answers",
  "actors": [{ "id": "v", "label": "Visitor" }, { "id": "bot", "label": "Bot" }, { "id": "ag", "label": "Human agent" }],
  "steps": [ { "from": "v", "to": "bot", "label": "question" },
    { "from": "bot", "to": "ag", "label": "transcript", "style": "dashed", "note": "after the 3rd unsure answer" } ] }
```

Anything else (a state chart, a custom layout): write an SVG to `<session>/figures/<name>.svg`
(lower-case, digits, hyphens; ≤ 200 KB; shown through `<img>`, so no scripts or external
assets) **before** the patch referencing it (`patch` checks it exists), then use
`{ "type": "figure", "file": "figures/q3-states.svg", "caption": "…" }`.

## 7. Refs: cite what you found

Every claim the user might doubt carries its source. On a question (≤ 12) or an agent thread
message (≤ 6); only these fields; `note` (what the source proves) ≤ 300, `title` ≤ 200:

```json
"refs": [
  { "kind": "code", "path": "src/answer/route.ts", "line": 42, "end": 60, "note": "where the context is assembled" },
  { "kind": "web", "href": "https://genai.owasp.org/llmrisk/llm01-prompt-injection/", "title": "OWASP LLM01", "note": "indirect injection via retrieved documents" } ]
```

- **Code refs:** `path` relative to the session's `project` (no `.`/`..` segments); `line` ≥ 1
  required; `end` ≥ `line`, ≤ `line` + 200. Cite only lines you read this session; never cite
  secrets, `.env*`, keys, `.git/`, `node_modules/` or binaries.
- **Inline chips:** `[[src/kb/search.ts:88]]` or `[[path:42-60]]` go INSIDE the argument they
  support: `pros`, `cons`, `price`, `context` parts, `unknowns`, block text. Question `refs`
  is the general list, shown in the Path tab under Sources (refs first, then each distinct inline chip; code spans do not count). The snippet popover (`/ref`) serves
  only paths referenced in state, as a ref or a chip: **reference every snippet the user
  should be able to open.**
- **Web refs:** http/https only; primary sources (standards, official docs, the original
  benchmark or ruling) over blog summaries.
- A web number or pattern goes in a `patterns` item (`href`) or a `metric` `hint`, plus a web
  ref. Someone else's benchmark is evidence, not a fact about this codebase: say so.
- To add sources to an existing question use `refsAppend` (SKILL.md).

## 8. `rec.changed`

Whenever a patch changes the recommended key(s) (`rec.option`, `rec.options`) or `rec.text` of
a question that already had a `rec` (whatever moved it: an answer, an explore, a thread point,
a visual-feedback reopen), give `rec.changed`: one sentence (≤ 300) naming **what** moved it and
**what it changed** in the trade-off, so the user sees why. **Write new text each time the
rec moves**; never reuse an earlier `changed`.

```json
{ "id": "q4", "updated": true, "rec": { "option": "B", "why": "…", "changed": "Q2 settled one shared index, so filtering after search reads other tenants' chunks; B filters inside the query." } }
```

- The server files the old rec in `recHistory` (≤ 10); a patch never names `recHistory`. The
  card shows the latest move as **What changed**, older ones under History.
- Rewording only `why` with the same key(s) needs no `changed` and makes no history.
- On an open question pair it with `updated: true`.
- Bad: "Updated after discussion." Good: names the cause and the new weakest axis.

## 9. Research before asking

Before writing a round, spend a **bounded** effort on what is already known about each
decision, so options and ratings rest on evidence. Budget: ~3–6 lookups per question, ~10
minutes of tool time per round; none for `skim` and `yours` questions. Stop when the next lookup
would not change an option, a rating, or the rec.

**Order.** 1. **Codebase**: the current implementation, its tests, config, explaining
comments. A question the codebase answers is not asked: state the finding in the next
question's body with a code ref. 2. **Project docs**: design docs, ADRs, READMEs, the pack,
earlier grill docs. 3. **Web**: the pack's sources first, then search; prefer standards bodies,
official docs, original papers and benchmarks, rulings, engineers writing about systems they ran.

**Look for** established patterns (and their conditions), prior art that made this exact
choice and what happened, known failure modes (incidents, CVE classes, OWASP entries,
post-mortems), and numbers (benchmarks, prices, latency, limits) to rate `cost` and `risk`.

**Present** a `patterns` block (2–5 items, `use` → `consider` → `avoid`, each one line with
its condition and `href`), numbers in a `metric` block, sources in `refs`, and say in `rec.why`
when research moved the rec.

**Anti-padding.** Every item touches one of the options. No source you did not open, no URL you
did not verify, no number without its origin. When research found nothing useful, show nothing.
One strong source beats five weak ones. Unknown internal facts (traffic, thresholds, which
model runs) are stated as unknown with where to check, never guessed.

## 10. Checklist before you patch a round

- Round 1 only: top-level `context` written once.
- Each option has `pros`/`cons` strongest first, a `price`, and where it helps a `fit` and
  `undo`; no field repeats another (Field roles); arguments are concrete to this product,
  chips inside them, no generic words. Jargon is in `terms`.
- Question `context` holds only what is specific and real (parts omitted otherwise);
  `decided` states a consequence, not the answer; each `unknown` has a `how` or `userOnly`.
- Frontier sorted by impact; every question has `impact`, `breaks`, and a conclusion `tldr`
  (except `yours`).
- Ratings agree with `rec.why`; `tldr` does not restate `rec.why`.
- ≤ 12 blocks, each would change a mind; figures only for structural differences, never on
  `skim`/`yours`; concrete-code figure nodes carry `ref` (`"path:line"` / `"path:a-b"`).
- Every number, pattern and claim has a source; every snippet to open is referenced.
- A moved rec has a new `rec.changed`; user-visible text is in the conversation language.

## 11. Devil's advocate (`explore`)

Attack your own rec, do not defend it. `against` = the strongest argument against it;
`scenario` = a concrete failure (who does what, what breaks), not "there are risks"; `holds` =
whether the rec survives. `against` and `scenario` are block markdown ≤ 1 200 chars each; `holds` is a
boolean (legacy `rows` still validates). The page shows "Strongest case against", "How it fails" and
a verdict: *Recommendation holds* / *changed* / *did not hold*. `holds: false` with the rec not yet
moved reads "did not hold": in the same patch change `rec` with a new `rec.changed` and set `updated: true`.

## 12. Check (`check`)

The user pressed **Check** on an unknown, maybe with a `hint` (where to dig). The action carries
the unknown's `text` and its index `item`: find the unknown by `text` first (the list may have
been reordered or edited since the page sent it), by `item` only when no unknown has that text;
if neither matches, say so in the thread. Investigate
(codebase → docs → web, following the hint), reply in the thread with what you found, refs
included, then update the question in the same patch: remove or rewrite that unknown, adjust
`pros`/`cons`/`context`, and change the rec with `rec.changed` if the finding moves it.
