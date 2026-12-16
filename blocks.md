# Blocks: composing a round

Read this before you write a round's questions. It is the vocabulary of a question card
(fields, content blocks, figures, refs) with copy-paste examples, and the rules that order it.
The schema comes from `docs/rich-grill-design.md` and the limits here match `patch`'s
validator (`validateState` in `server.mjs`, which wins if they ever differ); this file is how to
use them well. Every field here is optional for the validator; the rules below say when to give it.

**Language.** The JSON keys and enums stay English. Every user-visible string (`title`,
`tldr`, `breaks`, option `text`, block text, captions, labels, notes) is written in the
**conversation language**, the language the user writes to you in.

## 1. The card: inverted pyramid

The page lays a card out top-down by importance, and you write it the same way:

1. `impact` pill + `breaks` line: what is at stake.
2. `title` + `tldr`: the question and its **conclusion** in one sentence.
3. `options` with rating chips (and option `breaks`).
4. `rec.why`, then `rec.changed` when the rec moved.
5. Unfolded blocks: risk/warn callouts and figures by default, or any block with `"fold": false`.
6. **Details** fold (closed): `body` and every other block, including `"fold": true` ones.

The fold exists only when the card has a `tldr`. Without one, `body` shows under the title and
every block shows in order, `fold` ignored: another reason every non-trivial card gets a `tldr`.

The **inverted-pyramid** rule: the user who reads only lines 1–2 knows what you recommend and
what it costs; the user who reads to step 4 can decide; everything after is evidence they open
when they doubt you. So:

- `tldr` = the conclusion (or the crux when it is a close call), never the background.
- The first block = the single most decision-relevant fact. Order the rest by how much each
  would change the user's mind; drop the ones that would not.
- Background, history and mechanics go in `body` or folded blocks.

Bad tldr (background, no conclusion):
> "Retrieval can return chunks with low similarity scores, which raises the question of what the bot should do then."

Good tldr (conclusion + its price):
> "Below a grounding threshold the bot should hand off instead of answering; it costs ~1 extra handoff in N, it removes invented policies."

Bad first block: a table of every vector database. Good first block: a risk callout with the
one failure the user must weigh ("an invented refund rule is binding on the tenant").

## 2. Impact and breaks: criticality first

`impact` is what a **wrong pick costs the system**; `level` stays what the question deserves
of the **user's attention** (stakes × closeness). A `blocker` that is a clear call is
`impact: "blocker"`, `level: "check"`. The page sorts a round by impact, then level.

| impact | wrong pick means | typical |
|---|---|---|
| `blocker` | cannot ship, or irreversible harm: data leak across tenants, legal liability, data loss, security hole | isolation, grounding, auth, injection |
| `high` | a core promise or the unit economics fail; fixing later is a migration | cost per conversation, ingestion model, eval gate |
| `medium` | a visible degradation, fixable in a sprint | latency budget, retry policy, UI flow |
| `low` | cosmetic or trivially reversible | naming, copy, defaults |

**`breaks`** answers "what fails first, and how, if this is decided wrong". Write it as a
concrete failure: who notices, what they see, and when. One sentence, no hedging.

- Bad: "Could cause security issues." / "May impact performance."
- Good: "Tenant A's visitor asks about pricing and gets a cited answer from tenant B's PDF."
- Good: "At 4 000 conversations a month the model bill passes the $79 plan price."

Option `breaks` is the same, for one option: the first thing that fails if the user picks it.
Give it on every option of a `blocker`/`high` question; on lower ones when an option has a
non-obvious failure.

**Ordering a round.** Of the frontier questions (prerequisites settled), ask the ones with
the highest impact first: up to three when independent. Before writing a round, list the open
decisions and ask "which of these, decided wrong, breaks first and worst?". A `low` question
waits while any `blocker`/`high` is askable. Never inflate impact to move a question up: the
user learns to ignore the pill.

## 3. Content blocks

Every block is `{ "type": "…", "fold"?: boolean, … }` with only the fields shown for its type:
`patch` rejects an unknown type or field (a typo fails loudly). Limits: ≤ 12 per question, ≤ 4
per agent thread message (only agent messages carry blocks and refs). Text fields are block
markdown (section 6) unless noted, ≤ 4 000 chars; titles, captions and step titles ≤ 200;
lists and steps 1–20 items. A good card carries 2–5 blocks; each must change the decision or
the user's confidence in it.

**callout**: one key point, coloured by tone (`info|tip|insight|warn|risk`). `risk`/`warn`
show unfolded. Use for the one fact that must not be missed. Not for paragraphs of prose.
```json
{ "type": "callout", "tone": "risk", "title": "Binding answers", "text": "A support bot's answer counts as the company's statement." }
```

**list**: enumerations (`style`: `bullet|numbered|check`, default bullet; items are strings,
and only check items may be `{text, done}`). Use for
3–7 parallel items. Not for an argument (that is prose) or a comparison (that is a table).
```json
{ "type": "list", "style": "check", "items": [{ "text": "Tenant filter applied in the query", "done": true }, { "text": "Filter covered by a test", "done": false }] }
```

**table**: comparison with its own columns (≤ 8 columns, ≤ 40 rows, every row exactly one cell
per column; cells are block markdown, headers inline); `highlight` marks one column (0-based index).
Use when rows × columns carry data the option ratings cannot. Not to restate the ratings
(the Matrix toggle already does).
```json
{ "type": "table", "columns": ["Store", "Tenant filter", "Hybrid search"], "rows": [["pgvector", "SQL WHERE + RLS", "with tsvector"], ["Hosted vector DB", "namespace per tenant", "built in"]], "caption": "What each store gives for free", "highlight": 1 }
```

**code**: code, config, payloads; `text` is raw, never markdown. Use for the exact shape under
discussion (≤ 20 lines). Not for whole files: link a code ref instead.
```json
{ "type": "code", "lang": "sql", "text": "SELECT id FROM chunks WHERE tenant_id = $1 ORDER BY embedding <=> $2 LIMIT 8;", "caption": "Filter inside the query, not after it" }
```

**quote**: a cited statement (`href` http/https). Use for an authoritative line that settles
a point. Not for paraphrase: then it is your claim, write it as text with a ref.
```json
{ "type": "quote", "text": "Explicitly give Claude permission to admit uncertainty.", "source": "Anthropic docs: Reduce hallucinations", "href": "https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/reduce-hallucinations" }
```

**beforeAfter**: feel the change. Use when the user must see what an end user sees today vs
after. Not for abstract trade-offs.
```json
{ "type": "beforeAfter", "before": { "title": "Today", "text": "Bot: *Refunds are possible within 60 days.* (no source)" }, "after": { "title": "With the gate", "text": "Bot: *I could not find this in our docs. I've passed you to a person.*" } }
```

**metric**: numbers and estimates (≤ 8 items; `value` a number or a plain string ≤ 40 chars,
`label` ≤ 80, `hint` ≤ 300; `tone`: `good|mixed|poor|neutral`). Use for the 1–4 numbers
the decision turns on, with how you got them in `hint`. Not for invented precision: say "≈"
and the assumption.
```json
{ "type": "metric", "items": [{ "label": "Model cost / conversation", "value": "≈ $0.01", "hint": "assumed 6 turns × 3k tokens; check real token logs", "tone": "neutral" }, { "label": "Plan revenue / conversation", "value": "$0.029", "hint": "Starter: $29 / 1 000", "tone": "good" }] }
```

**steps**: a flow in words. Use for a procedure or pipeline when order matters and a figure
would be overkill. Not when options differ structurally (use a figure).
```json
{ "type": "steps", "items": [{ "title": "Retrieve", "text": "top 8 chunks, tenant-filtered" }, { "title": "Gate", "text": "below threshold → handoff" }, { "title": "Answer", "text": "with citations" }] }
```

**scenario**: "imagine user X does Y" (`tone`: `good|mixed|poor|neutral`). Use to make a failure or
benefit felt through one concrete person. Not as decoration on a skim question.
```json
{ "type": "scenario", "title": "A visitor asks an uncovered question", "text": "Asks about a discount that is not in the KB.", "outcome": "Option A: the bot invents one. Option B: handoff with transcript.", "tone": "poor" }
```

**patterns**: researched prior art and anti-patterns (≤ 10 items; `verdict`: `use|consider|avoid`, `href`
to the source). Use after research (section 8) found something that bears on the options. Not
for generic best practice the user already knows.
```json
{ "type": "patterns", "items": [{ "name": "Hybrid search + rerank", "text": "BM25 + embeddings, reranked: retrieval failures −49 %, −67 % with rerank (Anthropic's benchmark).", "verdict": "use", "href": "https://www.anthropic.com/research/contextual-retrieval" }] }
```

**figure**: a diagram; see section 4.

Tones differ by block: callout has five (`info|tip|insight|warn|risk`, `tone` required),
metric and scenario four (`good|mixed|poor|neutral`); use only the listed values.

## 4. Figures

A figure earns its place when the options differ **structurally**: which components exist,
where data flows, the call order, the states. Then the user sees the difference in a second
instead of reconstructing it from prose. Skip it when options differ only in a parameter
(a threshold, a price), and never on `skim` or `yours` questions. At most one or two per
question. Prefer `compare` when the question is "A or B"; `flow` to show the one
recommended design; `sequence` when the decision is about who calls whom, and when.

Limits: ≤ 16 nodes and ≤ 24 edges per flow/panel, 2–4 panels, 2–8 actors, ≤ 30 steps;
labels ≤ 60 chars, notes ≤ 120, caption ≤ 200. Ids match `[A-Za-z0-9_-]{1,32}`, unique;
`col`/`row` are integers 0–11 and no two nodes share a cell; edges reference existing ids and
never loop to themselves. Node `tone`: `default|accent|ok|warn|risk|muted`; edge/step
`style`: `solid|dashed`. Edge `label` is optional; sequence step `label` is required.

Flow (one design, left to right by `col`):
```json
{ "type": "figure", "kind": "flow", "caption": "Answer path with a grounding gate",
  "nodes": [
    { "id": "w", "label": "Widget", "col": 0 },
    { "id": "api", "label": "Answer API", "col": 1, "tone": "accent" },
    { "id": "kb", "label": "KB index (tenant-filtered)", "col": 2, "row": 0 },
    { "id": "llm", "label": "Model", "col": 2, "row": 1 },
    { "id": "inbox", "label": "Agent inbox", "col": 3, "tone": "warn", "note": "handoff with transcript" } ],
  "edges": [
    { "from": "w", "to": "api", "label": "question" },
    { "from": "api", "to": "kb", "label": "search" },
    { "from": "api", "to": "llm", "label": "grounded prompt" },
    { "from": "api", "to": "inbox", "label": "below threshold", "style": "dashed" } ] }
```

Compare (one panel per option; `option` must be one of the question's option letters, and
`title` is required). The page stacks the panels in the card under option headers and marks
the recommended one; the exported SVG puts them side by side:
```json
{ "type": "figure", "kind": "compare", "caption": "Where the tenant filter lives",
  "panels": [
    { "option": "A", "title": "Filter after search",
      "nodes": [{ "id": "q", "label": "Query", "col": 0 }, { "id": "all", "label": "All tenants' chunks", "col": 1, "tone": "risk" }, { "id": "f", "label": "App filter", "col": 2 }],
      "edges": [{ "from": "q", "to": "all" }, { "from": "all", "to": "f", "label": "top 8, then drop" }] },
    { "option": "B", "title": "Filter inside the query",
      "nodes": [{ "id": "q", "label": "Query + tenant_id", "col": 0 }, { "id": "t", "label": "Tenant's chunks only", "col": 1, "tone": "ok" }],
      "edges": [{ "from": "q", "to": "t", "label": "WHERE tenant_id" }] } ] }
```

Sequence (actors left to right, steps top to bottom):
```json
{ "type": "figure", "kind": "sequence", "caption": "Handoff after unsure answers",
  "actors": [{ "id": "v", "label": "Visitor" }, { "id": "bot", "label": "Bot" }, { "id": "ag", "label": "Human agent" }],
  "steps": [
    { "from": "v", "to": "bot", "label": "question" },
    { "from": "bot", "to": "v", "label": "unsure answer", "note": "counter +1" },
    { "from": "bot", "to": "ag", "label": "transcript", "style": "dashed", "note": "after the 3rd unsure answer" },
    { "from": "ag", "to": "v", "label": "reply" } ] }
```

Fallback for anything else (a state chart, a hand-drawn layout): write an SVG to
`<session>/figures/<name>.svg` (lower-case, digits, hyphens; ≤ 200 KB; it is shown through
`<img>`, so no scripts or external assets) **before** the patch that references it (`patch`
checks the file exists), then add
`{ "type": "figure", "file": "figures/q3-states.svg", "caption": "…" }`.

A **Diagram** click sends `{ "q": "q3", "type": "figure" }`: add one figure block to that
question (in the send's one patch; `blocks` is replaced whole, so give the existing blocks
too) of the kind that best shows how its options differ.

Finish exports a question's figure blocks with
`node server.mjs figure --session S --q q3 --index 2 --out docs/<slug>-q3-2.svg` (light
theme). `--index` counts only that question's figure blocks, from 1 (default 1); figures on
thread messages are not exported.

## 5. Refs: cite what you found

Every claim the user might doubt carries its source. Two kinds, on a question or an agent
thread message:

```json
"refs": [
  { "kind": "code", "path": "src/answer/route.ts", "line": 42, "end": 60, "note": "where the context is assembled" },
  { "kind": "web", "href": "https://genai.owasp.org/llmrisk/llm01-prompt-injection/", "title": "OWASP LLM01: Prompt Injection", "note": "indirect injection via retrieved documents" } ]
```

Limits: ≤ 12 refs per question, ≤ 6 per agent thread message; `note` ≤ 300, `title` ≤ 200;
only the fields shown are accepted. The card shows them as a **Sources** row; a code chip
opens a snippet popover.

- **Code refs**: `path` is relative to the session's `project` root (no `.` or `..`
  segments); `line` ≥ 1 is required, `end` (for a range) is ≥ `line` and at most `line` + 200.
  Cite only lines you actually read in this session. Secrets, `.env*`, keys,
  `.git/`, `node_modules/` and binaries are refused by the server; do not cite them.
- **Inline chips**: inside any block-markdown text write `[[src/answer/route.ts:42]]` or
  `[[src/answer/route.ts:42-60]]`; the user clicks it and sees the snippet. Use a chip at the
  point of the claim ("the filter runs after the search [[src/kb/search.ts:88]]"); use `refs`
  for the sources of the whole card.
- **Web refs**: http/https only. Prefer primary sources (standards, official docs, the
  original benchmark or ruling) over blog summaries. `note` says what the source proves.
- **Citing research**: a number or a pattern from the web goes in a `patterns` item (with
  `href`) or a `metric` `hint`, plus a web ref. Mark estimates and benchmarks as such:
  someone else's benchmark is evidence, not a fact about this codebase.

## 6. Block markdown cheat sheet

`body`, `rec.why`, option `detail`, thread message `text`, table cells, and text fields of
blocks render as block markdown. `tldr`, `breaks`, option `text` and `breaks`, `rec.text`,
`rec.changed`, term `def`, block titles, captions, labels and hints, and explore pros/cons stay
**inline only** (bold, italic, `code`, links, chips). `title`, metric `value` and figure labels
are plain text. Raw HTML never renders. Plain single-line text renders exactly as before.

| Write | Renders as |
|---|---|
| blank line | new paragraph |
| `- item` / `* item`, `1. item` | bullet / numbered list (one nesting level: two-space indent) |
| `- [ ] todo` / `- [x] done` | checklist |
| ```` ```ts ```` … ```` ``` ```` | code block (content escaped, no inline formatting) |
| `> text` | quote |
| `> [!NOTE]` `[!TIP]` `[!IMPORTANT]` `[!WARNING]` `[!CAUTION]` | callout |
| pipe table with `|---|` separator row | table |
| `### Heading`, `#### Heading` | small bold heading (never page-level) |
| `---` | rule |
| `**b**`, `*i*`, `` `code` ``, `https://…` links | inline formatting |
| `[[path:line]]`, `[[path:a-b]]` | code-ref chip |

Prefer a typed block over its markdown twin when it is the card's key point (a `callout`
block can be unfolded and ordered; a `> [!WARNING]` inside `body` sits in the fold).

## 7. `rec.changed`

When a patch changes the recommended key(s) (`rec.option`, `rec.options`) or `rec.text` of a
question that already had a `rec`, give `rec.changed`: one sentence naming **what** moved the
rec (an answer, a finding, a thread point) and **what it changed** in the trade-off.

```json
{ "id": "q4", "updated": true, "rec": { "option": "B", "why": "…", "changed": "Q2 settled one shared index for all tenants, so a filter after search would read other tenants' chunks; B filters inside the query." } }
```

- The server moves the old rec to `recHistory` (≤ 10, newest last); a patch naming
  `recHistory` is rejected. The card shows the latest change as **What changed** under the
  why and folds older ones under History. `changed` ≤ 300 chars.
- Rewording only `why` with the same key(s) needs no `changed` and makes no history.
- Pair it with `updated: true` on an open question, as SKILL.md says.
- Bad: "Updated after discussion." Good: names the cause and the new weakest axis.

## 8. Research before asking

Before writing a round, spend a **bounded** effort finding what is already known about each
decision. The goal is that options and ratings rest on evidence, and the user sees the prior
art next to the choice.

**Budget.** Per question about 3–6 lookups; per round about 10 minutes of tool time. A `yours`
(taste) or `skim` question gets none. Stop when the next lookup would not change an option, a
rating, or the rec.

**Order.**
1. **Codebase**: what exists now (the current implementation, its tests, its config, the
   comments that explain why). Facts found here are cited as code refs and may remove the
   question entirely (SKILL.md: explore instead of asking).
2. **Project docs**: design docs, ADRs, READMEs, the pack's checklist (`packs/`), earlier
   grill docs. They tell you what was already decided and why.
3. **Web**: the pack's research sources first, then search. Prefer standards bodies, official
   provider docs, original papers and benchmarks, court rulings and regulators, and engineers
   writing about systems they ran.

**What to look for.**
- Established patterns: how mature systems solve this (and under what conditions).
- Prior art: a product or open-source project that made this exact choice, and what happened.
- Known failure modes: incidents, CVE classes, OWASP entries, rulings, post-mortems.
- Numbers: benchmarks, price lists, latency figures, limits, that let you rate `cost` and
  `risk` honestly instead of by feel.

**How to present.**
- A `patterns` block, ordered by verdict (`use` → `consider` → `avoid`), each item one line
  with the condition it holds under and an `href`. 2–5 items.
- Numbers go in a `metric` block with the source and assumptions in `hint`.
- The source list goes in `refs` (`kind: "web"`, `note` = what it proves).
- Say in `rec.why` when research moved the rec ("the hybrid-search benchmark is why B rates
  good on correct").

**Anti-padding.**
- Every item must touch one of the options. "Use HTTPS" on a retrieval question is padding.
- No source you did not open. No URL you did not verify. No number without its origin.
- When research found nothing useful, show nothing; do not write "no prior art found".
- One strong source beats five weak ones. Summaries of summaries are dropped.
- Unknown internal facts (traffic, current thresholds, which model runs) are stated as
  unknown: "check `…` in the codebase" or ask in the card, never guessed.

## 9. Worked example (ansura.app)

Public facts used: ansura.app says the bot answers from the tenant's knowledge base "with
source citations" and hands off "three unsure answers in a row" to a human inbox; plans are
priced per conversation. Everything internal (paths, how "unsure" is computed, thresholds) is
**illustrative**: in a real round you would have read the code and cite real lines.

```json
{ "id": "q3", "round": 2, "deps": ["q1"],
  "title": "What does the bot do when the knowledge base does not cover the question?",
  "tldr": "Gate every answer on retrieval evidence and hand off below the threshold; it costs a few more handoffs and removes invented policies.",
  "impact": "blocker",
  "breaks": "A visitor asks about refunds, the KB is silent, the bot invents a 60-day rule, and the tenant is held to it.",
  "level": "careful", "levelReason": "high stakes, close call",
  "body": "Today an \"unsure\" answer is counted after it is sent [[src/answer/route.ts:42-60]], so the first unsure answer already reached the visitor. Threshold values and how often they trigger are unknown: check the answer logs before tuning.",
  "options": [
    { "k": "A", "text": "Answer anyway, add a disclaimer, count it as unsure",
      "ratings": { "ux": "mixed", "correct": "poor", "risk": "poor", "cost": "good" },
      "breaks": "The disclaimer does not stop the invented rule from being quoted back to the tenant.",
      "detail": "Keeps the current flow. Handoff still happens after three unsure answers." },
    { "k": "B", "text": "Gate before generating: weak evidence → say so and hand off",
      "ratings": { "ux": "good", "correct": "good", "risk": "good", "cost": "mixed" },
      "breaks": "A threshold set too high hands off answerable questions and floods the inbox.",
      "detail": "Retrieval scores decide before the model writes. The model is also told it may say *I don't know*." },
    { "k": "C", "text": "Weak evidence → quote the closest passages only, no generated text",
      "ratings": { "ux": "mixed", "correct": "good", "risk": "mixed", "cost": "good" },
      "breaks": "Visitors get raw passages that answer a neighbouring question and leave without a handoff." } ],
  "rec": { "option": "B",
    "why": "B is the only option where an uncovered question never produces generated text, which is what the product promises. Its weakest axis is cost: more conversations reach a person, and the threshold needs tuning against real logs. C is cheaper but leaves the visitor stranded; A keeps the liability." },
  "blocks": [
    { "type": "callout", "tone": "risk", "title": "An answer is a commitment",
      "text": "In *Moffatt v Air Canada* (2024) the airline was held liable for a refund policy its chatbot invented." },
    { "type": "figure", "kind": "compare", "caption": "Where the decision to answer is made",
      "panels": [
        { "option": "A", "title": "After the answer",
          "nodes": [{ "id": "r", "label": "Retrieve", "col": 0 }, { "id": "g", "label": "Generate", "col": 1 }, { "id": "v", "label": "Visitor", "col": 2, "tone": "risk" }],
          "edges": [{ "from": "r", "to": "g" }, { "from": "g", "to": "v", "label": "always answers" }] },
        { "option": "B", "title": "Before the answer",
          "nodes": [{ "id": "r", "label": "Retrieve", "col": 0 }, { "id": "gate", "label": "Evidence gate", "col": 1, "tone": "accent" }, { "id": "g", "label": "Generate + cite", "col": 2, "row": 0 }, { "id": "h", "label": "Handoff", "col": 2, "row": 1, "tone": "warn" }],
          "edges": [{ "from": "r", "to": "gate" }, { "from": "gate", "to": "g", "label": "enough" }, { "from": "gate", "to": "h", "label": "weak", "style": "dashed" }] },
        { "option": "C", "title": "Quote instead",
          "nodes": [{ "id": "r", "label": "Retrieve", "col": 0 }, { "id": "gate", "label": "Evidence gate", "col": 1 }, { "id": "q", "label": "Show passages", "col": 2, "tone": "muted" }],
          "edges": [{ "from": "r", "to": "gate" }, { "from": "gate", "to": "q", "label": "weak" }] } ] },
    { "type": "patterns", "items": [
      { "name": "Permission to say I don't know", "text": "Tell the model it may decline when the context does not answer; pair with citations it must quote.", "verdict": "use", "href": "https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/reduce-hallucinations" },
      { "name": "Hybrid search + rerank before gating", "text": "A gate is only as good as retrieval; hybrid + rerank cut failed retrievals by 67 % in Anthropic's benchmark.", "verdict": "consider", "href": "https://www.anthropic.com/research/contextual-retrieval" },
      { "name": "Disclaimer as the safety net", "text": "Misinformation risk is not removed by a warning label; the claim still reads as the company's.", "verdict": "avoid", "href": "https://genai.owasp.org/llmrisk/llm092025-misinformation/" } ] },
    { "type": "scenario", "title": "Same question, option B", "text": "A visitor asks whether a discount applies to annual plans; no KB page mentions it.", "outcome": "The bot says it cannot find this and passes the chat to a person with the transcript.", "tone": "good" },
    { "type": "metric", "fold": true, "items": [
      { "label": "Extra handoffs", "value": "unknown", "hint": "measure: share of answers whose top chunk is below the candidate threshold, from logs", "tone": "neutral" } ] } ],
  "refs": [
    { "kind": "code", "path": "src/answer/route.ts", "line": 42, "end": 60, "note": "illustrative: where unsure answers are counted" },
    { "kind": "web", "href": "https://en.wikipedia.org/wiki/Moffatt_v._Air_Canada", "title": "Moffatt v Air Canada", "note": "chatbot statement held binding on the company" },
    { "kind": "web", "href": "https://genai.owasp.org/llmrisk/llm092025-misinformation/", "title": "OWASP LLM09:2025 Misinformation", "note": "risk class and mitigations" } ] }
```

Why it is shaped this way: the risk callout and the figure show unfolded, right under the
rec; the patterns, scenario and metric sit under Details for the user who doubts the rec; the
unknown number is stated as unknown with how to measure it.

## 10. Checklist before you patch a round

- Frontier sorted by impact; every question has `impact`, `breaks`, `tldr` (skip `tldr` and
  blocks only on `skim`/`yours` questions where the title says it all).
- `tldr` states the conclusion; first block is the most decision-relevant fact.
- Every option of a `blocker`/`high` question has `breaks`; ratings agree with `rec.why`.
- Blocks ≤ 12, each one would change a mind; figures only for structural differences.
- Every number, pattern and claim has a source (code ref you read, or a verified URL).
- A changed rec has `rec.changed`. User-visible text in the conversation language.
