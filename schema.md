# state.json and send lines

Reference for every field. You write `state.json` only through `patch` (merge rules:
[`SKILL.md`](SKILL.md#patching-statejson)); block and ref fields: [`blocks.md`](blocks.md).

## state.json

```jsonc
{
  "topic": "…", "intent": "why this grill exists, 1-2 sentences", "doc": "docs/x-design.md", "created": "ISO",
  "project": "/abs/path",                                      // set by `new`, immutable
  "pack": "software-product",                                  // optional; packs/ file name without .md
  "agent": { "status": "waiting|working", "since": "ISO", "handled": 3 },
  "note": "optional short sentence shown above the question list",
  "context": { "product": "…", "stack": "…", "limits": "…" },  // optional, each ≤ 600, non-empty; written once in round 1, replaced whole by a patch; shown as a folded "Grill context" on every card
  "finished": { "doc": "docs/x-design.md", "visual": "docs/x-visual.html", "at": "ISO" },  // only after Finish
  "visual": {                                                   // only after a draw request
    "kind": "prototype|diagram", "version": 3, "at": "ISO",
    "note": "v3: discussion panel moved to the right per Q3",
    "stale": false,                                            // true: decisions changed what it shows; no redraw
    "drawing": { "since": "ISO", "seq": 12 },                  // while a draw runs; version 0 before the first lands
    "queued": ["feedback: make the sidebar collapsible"],      // requests that arrived during a draw
    "thread": [{ "who": "user|agent", "text": "…", "at": "ISO" }]
  },
  "terms": [{ "term": "…", "def": "…", "avoid": ["…"] }],
  "axes": [{ "key": "ux", "name": "User experience" }, …],     // optional; absent = ux, correct, risk, cost
  "questions": [{
    "id": "q7", "round": 4, "deps": ["q2"], "title": "…", "body": "…",
    "tldr": "…", "impact": "blocker|high|medium|low", "breaks": "…",  // tldr ≤ 200 chars, breaks ≤ 240
    "level": "skim|check|careful|yours", "levelReason": "high stakes, close call",
    "context": { "now": "…", "limits": "…", "affects": "…", "decided": "…" },  // each optional, inline ≤ 240; replaced whole by a patch, not merged
    "options": [{ "k": "A", "text": "…", "ratings": { "ux": "good|mixed|poor|na", … },
                  "breaks": "…", "detail": "…",                 // option breaks ≤ 240, detail ≤ 2000; breaks only for an option without pros/cons (with cons, the failure is cons[0])
                  "pros": ["…"], "cons": ["…"],                 // inline, strongest first, 1–6 items, ≤ 240 chars, non-empty; allowed on `yours`
                  "price": "…",                                 // inline ≤ 200, non-empty: what choosing it gives up; allowed on `yours`
                  "fit": "…",                                   // inline ≤ 200: "Best if", when this option wins
                  "undo": "…" }],                               // inline ≤ 200: "Change later", cost of reversing
    "terms": [{ "term": "…", "means": "…" }],                   // 1–8; term ≤ 40, means ≤ 200 inline: jargon the card uses; replaced whole. Not the grill-wide glossary `terms` above (that one has `def`)
    "unknowns": [{ "text": "…", "how": "…", "userOnly": false }],   // 1–8; how = concrete check step; userOnly: only the user can check; replaced whole
    "rejected": [{ "text": "…", "why": "…" }],                  // ≤ 6; options dropped before they became cards (Path tab; items non-empty ≤ 240, no other keys; `null` removes)
    "multi": false,
    "rec": { "option": "A", "why": "…", "changed": "…" },       // or { "text", "why" }; multi: { "options": ["A","C"], "why" }; changed ≤ 300
    "recHistory": [{ "option": "B", "why": "…", "at": "ISO", "replacedBecause": "…" }],  // server-kept, ≤ 10
    "blocks": [{ "type": "…", "fold": false, … }],             // ≤ 12
    "refs": [{ "kind": "code", "path": "src/x.ts", "line": 42, "end": 60, "note": "…" },
             { "kind": "web", "href": "https://…", "title": "…", "note": "…" }],  // ≤ 12
    "status": "open|answered|deferred|reopened", "durable": false, "updated": false,
    "answer": { "kind": "accept|option|text", "option": "A", "text": "…" },  // multi: { "kind": "accept|option", "options": ["A","C"] }
    "explore": { "at": "ISO", "against": "…", "scenario": "…", "holds": true },  // devil's advocate: block markdown ≤ 1200 each; holds boolean. Legacy { rows: [{ option, pros, cons }] } still accepted
    "thread": [{ "who": "user|agent", "text": "…", "at": "ISO", "blocks": […], "refs": […] }]  // agent messages only: blocks ≤ 4, refs ≤ 6
  }]
}
```

Patch-only keys on a question: `blocksAppend`, `refsAppend` (SKILL.md).

A question, an option and a rec carry only the keys above; any other key rejects the patch (the
error lists the allowed keys; a key already in state.json is dropped with `null`). A legacy
`explore` with `rows` may carry other keys: they are ignored, never rejected.

## Validator notes

- `axes`, `level`, `levelReason`, and `ratings` are optional in stored state (`new` writes
  none). Supplied `axes`: a non-empty array, non-blank string keys and names, unique keys;
  `axes: null` removes an explicit set. Changing axis keys, names, or order is rejected while
  non-empty ratings exist both before and after the patch, even if the ratings are rewritten.
- Every supplied `level` needs a non-blank `levelReason` string.
- `ratings` use only the grill's axis keys and the values above. A `yours` question has none:
  when changing a rated question to `yours`, replace its `options` without ratings in the same
  patch.
- `context` (both levels), `unknowns` and each option's `pros`/`cons`: a patch replaces them
  whole; an empty object, empty list or blank string is rejected (use `null` to drop).
- Inline limits (`context` parts, `pros`, `cons`, `price`, `fit`, `undo`, `terms.means`, `unknowns`, `rejected`) apply to
  plain inline text: no block markdown. Figure nodes take an optional `ref`
  (`"path:line"` or `"path:a-b"`) that opens a code snippet (the page only; export drops it).
- Blocks and refs are checked field by field: an unknown block type or field, a table row whose
  cell count differs from its columns, or a `file` figure whose SVG is not yet in
  `<session>/figures/` rejects the patch.
- A moved rec without `rec.changed`, a patch naming `recHistory`, or `blocks` together with
  `blocksAppend` rejects the patch.

- Field roles (which field says what, so none repeats another): [`blocks.md` § 1](blocks.md#field-roles).
  `patch` does not reject overlaps; it prints non-fatal `warnings` (see SKILL.md).

## Send lines

`events.jsonl`, also printed by `serve` and `wait`. Each action's `text` and `hint` is at most
8000 chars: `/send` refuses a longer one with a one-line 400 and nothing lands (the page's boxes
stop there; the Direction box at 2000).

```jsonc
{ "type": "send", "seq": 12, "at": "ISO", "session": "/abs/session/folder", "actions": [
  { "q": "q15", "type": "answer", "kind": "accept|option|text", "option": "A", "text": "…" },
  { "q": "q16", "type": "answer", "kind": "accept|option", "options": ["A", "C"] },  // a multi question
  { "q": "q8",  "type": "thread", "text": "…" },
  { "q": "q17", "type": "defer" }, { "q": "q3", "type": "reopen" },
  { "q": "q9", "type": "explore" },                                // Devil's advocate
  { "q": "q7", "type": "check", "item": 0, "text": "…the unknown's text…", "hint": "…optional user direction…" },  // Check: find the unknown by text, item (index) as fallback
  { "q": "q9", "type": "figure" },
  { "type": "visualize", "subagent": true }, { "type": "visual-feedback", "text": "…", "subagent": true },
  { "type": "finish", "subagent": true } ] }   // subagent: the Use subagent checkbox; absent means true
```
