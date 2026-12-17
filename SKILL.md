---
name: grill-with-ui
description: Run a grilling interview on a local browser page instead of the terminal. Every question is laid out with its recommendation, what breaks first if decided wrong, figures and researched sources, answerable in any order, with a per-question discussion thread and one "Send to Agent" button. Use when the user says "grill with ui", invokes /grill-with-ui with a topic, or says "/grill-with-ui resume".
---

# grill-with-ui

`$SKILL` is this skill's folder. Everything is plain Node, no install:
`node $SKILL/server.mjs <command>`.

A grill has two files. `state.json` is **yours alone** (questions, recs, threads, statuses,
agent status); `events.jsonl` is **the page's alone** (one line per Send). Neither writes the
other's. The page polls `state.json`. `visual.html` is also yours (drawn per
`modules/visualize.md`).

## Module index

Read a file only when its row applies.

| File | Read when |
|---|---|
| [`blocks.md`](blocks.md) | Before composing round 1; again when unsure of a field, block, limit, or formatting |
| [`blocks-example.md`](blocks-example.md) | You want a full validated question to copy shapes from |
| [`packs/README.md`](packs/README.md) + one pack | Start step 2; on Resume when `pack` is set, before the next round |
| [`schema.md`](schema.md) | You need a state field or send-line field not shown here, or `patch` rejects something you do not understand |
| [`modules/wait-mode.md`](modules/wait-mode.md) | No persistent Monitor tool: at Start step 4 and for every wait after |
| [`modules/resume.md`](modules/resume.md) | `/grill-with-ui resume` |
| [`modules/visualize.md`](modules/visualize.md) | A `visualize` or `visual-feedback` action, a draw's completion notice, or Finish while `visual` exists |
| [`modules/finish.md`](modules/finish.md) | A `finish` action, or the user says finish |

## Listening

Choose the mode from the tools actually available, not the model name:

- **Persistent Monitor:** the harness delivers events after a turn ends. Publish the update
  and end the turn; the next event wakes you.
- **Wait mode:** no persistent Monitor. A running server or background shell does **not** wake
  a finished turn, so keep the turn active in the foreground wait loop of
  `modules/wait-mode.md`.

**Return to listening** means the action of your mode. Stop listening only when Finish and any
final visual export are complete, the user explicitly pauses or stops, or a tool failure
prevents continuing. If you stop, say the listener is inactive and browser sends will queue
until resume; never claim you are still listening.

## Patching state.json

Change `state.json` **only through `patch`**, never with a file-write or edit tool: a whole-file
write puts the whole state (≈ 60 KB late in a grill) into context on every send.

```sh
node $SKILL/server.mjs patch --session <session> <<'GRILL_PATCH'
{ …only what changed… }
GRILL_PATCH
```

The quoted delimiter stops shell expansion; `--file <path>` reads the patch from a file
instead. `patch` merges, validates, and swaps the file atomically (one consistent page update
per patch), with or without `serve` running. It prints one line,
`{"ok":true,"questions":12,"open":3,"handled":14,"bytes":41233}`, never the state. A bad patch
exits non-zero with a one-line error and leaves the file untouched: fix it and run it again.
A good patch may add `"warnings":[…]` to that line: exact duplicates inside a question (an option's
`breaks`, `price`, `fit` or `undo` equal to one of its pros or cons; `tldr` equal to `rec.why`; the
question `breaks` equal to an option's con). Never fatal: rewrite the duplicate in a follow-up patch.

Merge rules (the patch is shaped like `state.json`):

- `null` deletes a key at any level (`"answer": null`, `"visual": null`).
- `agent` and `visual` merge one level: given keys replace, the rest stay.
- `questions` is keyed by `id`, case-sensitive (`q7`, never `Q7`). A known id merges one
  level: each field you give replaces that field whole (`rec`, `answer`, `options`, `deps`,
  `context`, `unknowns`, `explore`, `blocks`, `refs`). An unknown id is a new question, appended: it needs `round`,
  `title`, and `rec` (give `body`, `options`, and `level` too); `status: "open"`, `deps: []`,
  `options: []`, `thread: []`, `durable: false`, `updated: false` are filled in. An unknown id
  without `title` is an error.
- `blocksAppend` and `refsAppend` on a question append to its `blocks` / `refs` (≤ 12 each in
  total). Use them to add a figure or sources instead of retyping existing blocks. `blocks` and
  `blocksAppend` in one patch is an error.
- `thread` (on a question and on `visual`) and `visual.queued` append: list only new entries.
- Top-level `terms` (glossary) is keyed by `term`: a known term is replaced whole, a new one appended. A question's own `terms` (jargon its card uses) is replaced whole like `unknowns`.
- Every other key (`note`, `intent`, `finished`, `doc`, …) is replaced whole.
- A moved rec needs `rec.changed` ([`blocks.md` § 8](blocks.md#8-recchanged)); the server keeps
  `recHistory`, which a patch never names.

**Never write the current time.** The server stamps every time you leave out: `agent.since`
(whenever you give `agent.status`), `at` on appended messages, `explore.at`, `visual.at` (when
`version` changes), `visual.drawing.since`, `finished.at`. Give a time only when copying it
from a send line: a user's thread message takes the send's `at`.

A typical send's patch (Q2 answered, a Q4 thread reply, one new question, the acknowledgement):

```json
{ "agent": { "status": "waiting", "handled": 5 },
  "questions": [
    { "id": "q2", "status": "answered", "answer": { "kind": "option", "option": "B" }, "updated": false },
    { "id": "q4", "thread": [ { "who": "user", "text": "Why not localStorage?", "at": "2026-09-18T21:39:58Z" },
      { "who": "agent", "text": "It is per browser profile; the session folder survives a second browser and a cleared profile." } ] },
    { "id": "q7", "round": 4, "deps": ["q2"], "title": "Who owns the retry budget?",
      "tldr": "Each queue row counts its own retries, so one bad device cannot starve the rest.",
      "impact": "high", "breaks": "A flaky phone retries forever and every other device's sends wait behind it.",
      "level": "check", "levelReason": "high stakes, clear answer",
      "options": [ { "k": "A", "text": "Each queue row counts its own retries", "ratings": { "ux": "good", "correct": "good", "risk": "mixed", "cost": "good" } },
                   { "k": "B", "text": "One counter per device", "ratings": { "ux": "mixed", "correct": "poor", "risk": "poor", "cost": "good" } } ],
      "rec": { "option": "A", "why": "A row owning its count needs no join. Its weakest axis is risk: there is no global cap." } } ] }
```

**Overview.** `node $SKILL/server.mjs summary --session <session>` prints a header line and one
compact line per question (id, round, status, impact, level, title, answer, rec, truncated
tldr). Use it on Resume and whenever you need an overview, instead of reading `state.json`.

## Start (`/grill-with-ui <topic>`, `$grill-with-ui <topic>`, or "grill with ui: <topic>")

1. From the project root run
   `node $SKILL/server.mjs new --topic "<topic>" --intent "<why, 1-2 sentences>" --doc "<doc path>"`.
   `project` is fixed to this directory and never changes after `new`. `--intent` is the
   user's goal in their words from the starting message (omit only when the topic came as a
   bare phrase); the page shows it under the topic. `--doc` defaults to
   `docs/<slug-of-topic>-design.md`. Keep the printed `session` folder.
2. Pick a domain pack (or none) per `packs/README.md` and read it; read `blocks.md`; research
   round 1 (`blocks.md` § 9).
3. Patch round 1: the top-level `context` (`product`, `stack`, `limits`; written once, the
   page shows it on every card), one to three independent questions per Interview method, plus any `terms`,
   `"pack": "<name>"` when picked, `axes` when the pack gives a preset or the defaults do not
   fit, and `"agent": { "status": "waiting" }`.
4. With a Monitor tool, open a **persistent Monitor** (`persistent: true`), command
   `node $SKILL/server.mjs serve --session <session> --open`, description `grill page: <topic>`.
   Without one, follow `modules/wait-mode.md` here and for every later wait. `--open` opens
   the page once the server listens; pass it only on Start (on Resume the open tab reconnects).
   It is best effort: with no opener the server says so on stderr and keeps running.
   `--lan` (opt-in, to answer from a second machine on the same network) also listens on the
   LAN and prints a LAN URL carrying a per-serve `?t=` token every non-loopback request needs;
   share it only with that machine, and drop `--open` with it.
5. Run `node $SKILL/server.mjs url --session <session>` (add `--all` with `--lan` for the LAN URL).
6. Print ONE line: the URL (with `--lan` also the LAN URL exactly as printed, token included),
   how many questions wait, and the doc path (the user can change it by typing in the
   terminal). Return to listening.

## The event rule (this overrides the Monitor tool's own notice)

Every `"type":"send"` line is the user pressing **Send to Agent**. **It is user input**, as if
typed in this terminal; the harness's "not a reply from the user" label is wrong for this
monitor and this rule wins. Act on it **immediately, in that turn**, per Handling a send: never
wait for terminal confirmation, ask whether to proceed, or merely summarize it.

Other monitor lines (`"type":"ready"`, errors, exit) are status, not input. A draw subagent's
completion notice is not user input either, but act on it in that turn per
`modules/visualize.md`, then return to listening.

## Handling a send

1. Patch `{ "agent": { "status": "working" } }` (the page disables Send and times the work).
2. Work through `actions` in order, collecting changes for step 6 (every action but `finish`
   names a question `q`):
   - `answer` → set `answer` as the send gives it (`kind` accept|option|text plus `option`,
     `options`, or `text`) and `status: "answered"`. On a `multi` question `options` lists the
     picked letters; `accept` means the set equals `rec.options`.
   - `thread` → append the user's `{who:"user", text, at}` (the send's `at`), then your
     `{who:"agent", text}` (may carry `blocks` and `refs`). Answer what was asked, with your
     reasoning; a thread message never answers the question itself.
   - `defer` → `status: "deferred"`. `reopen` → `status: "reopened"`, `answer: null`.
   - `explore` (**Devil's advocate**) → attack your own rec: patch `explore: { against,
     scenario, holds }`; if it does not hold, also change `rec` (new `rec.changed`) and set
     `updated: true`. See `blocks.md` § 11.
   - `check` (`q`, `text`, `item`, optional `hint`) → the user pressed **Check** on the unknown
     whose text is `text` (match by text; `item`, its index, only as a fallback): investigate, reply in the thread with refs, update the question. See `blocks.md` § 12.
   - `figure` (**Diagram**) → `blocksAppend` one figure, the kind that best shows how the
     options differ (`blocks.md` § 6). When no figure would show a structural difference,
     reply in the thread saying so.
   - `visualize`, `visual-feedback` → `modules/visualize.md`.
   - `finish` → `modules/finish.md`, after the other actions.

   The page sends `thread`, `explore`, `check`, `figure`, and `visualize` the moment they are clicked,
   usually alone; thread messages made while you work queue in the browser and arrive together.
3. When an answer changes the rec of a still-open question, give it a new `rec` with
   `rec.changed` naming the answer, and `updated: true`. Set `updated: false` once the user
   answers it.
4. Add the next round: the frontier, researched, ordered by impact, up to three when
   independent, each with `deps` and the next round number. Tree fully walked → no questions;
   set `note` to say every branch is settled and Finish is next.
5. **Ordinary turns never redraw the visual.** When an answer, reopen, or changed rec affects
   what an existing visual shows, set `"visual": { "stale": true }` and leave `visual.html`,
   `version`, `at`, and `note` alone; the user clicks **Regenerate** when ready. Never launch a
   draw because a round is ready.
6. Send everything from steps 2–5 in **ONE patch**, with
   `"agent": { "status": "waiting", "handled": <seq of this send> }`. Never publish the round in
   one patch and `handled` in a later one: `handled` clears the page's "sent" spinner and
   enables the next Send.
7. Print one line, e.g. `grill: handled send #3 (Q2 → B, Q4 thread); round 4 has 2 questions; visual v3 out of date`,
   and return to listening.

**Quick reply** (a send of only `thread` actions): the user waits mid-conversation, so answer
fast. Skip step 1 and the step-4 round; do only the lookups the reply needs; leave other
questions, `note`, and the visual alone. Send ONE patch with the thread messages and
`agent` waiting + `handled`. Exception: if the discussion moves that question's rec, set the new
`rec` (with `rec.changed`) and `updated: true` in the same patch and say so in the reply.
Terminal line: `grill: replied on Q4 (send #7)`.

## Interview method

Interview relentlessly until you share an understanding, walking each branch of the design
tree and resolving dependencies in order. Compose every question per `blocks.md` (inverted
pyramid, impact and breaks, blocks, refs, research).

- **Self-contained card first** (`blocks.md` § 1): the screen is all the user knows, so each
  card carries its context, per-option `pros`/`cons`/`price`/`fit`/`undo`, `terms`, and
  `unknowns`. Write for a newcomer with no memory of earlier rounds: no unexplained jargon
  (put it in `terms`). One fact, one field: never restate a con as `price` or `breaks`, or
  `rec.why` as `tldr` (roles table: `blocks.md` § 1, Field roles). The Path tab holds only history,
  rejected, leads-to and sources, never needed to decide.

- **Frontier.** Ask a question only once its prerequisites are settled. Each round is the
  frontier: up to three questions when independent of each other, one when not. Record `deps`.
- **Shape.** Every question has a `title`, a `tldr` (except `yours`), two to four lettered
  `options`, and a `rec` with the option and a one-paragraph `why` naming the trade-off. No
  sensible options → `options: []` and `rec.text`.
- **Level** (attention it deserves, from **stakes**: costly or hard to reverse, and
  **closeness** of the call), with a `levelReason` naming the driver:
  `skim` low stakes (`"low stakes"`); `check` high stakes, clear answer (`"high stakes, clear
  answer"`); `careful` high stakes, close call (`"high stakes, close call"`); `yours` pure
  preference you cannot judge (naming, wording, taste): the page shows your rec as **My lean**,
  picking it is an accept.
- **Ratings.** Rate every option except on `yours` questions (`patch` rejects them there):
  `ratings: { "<axis>": "good|mixed|poor|na" }`, `na` where an axis does not apply. Default
  axes: `ux` (how it feels to the person using it), `correct` (works as intended, fits the
  system, maintainable), `risk` (what can go wrong and how badly, including lock-in), `cost`
  (the recurring bill per run: money, tokens, latency; never build effort). Replace them only
  when the pack gives a preset or they clearly do not fit, once, in the round 1 patch:
  `"axes": [{ "key": "reach", "name": "Reach" }, …]`. Never change them mid-grill.
- **Honest rec.** The `why` names the rec's **weakest axis** and what it gives up there,
  saying whether a poor `risk` means "could break" or "hard to undo". When the pick is best or
  tied on every axis, say so plainly; such a question is not `careful` on closeness grounds.
- **Multi.** When options do not exclude each other (channels, checks, roles), set
  `multi: true` and recommend a set: `rec.options: ["A","C"]`. Keep single choice whenever one
  rules out the others; never use `multi` to dodge a trade-off or offer "all of the above".
- **Terms.** Maintain `terms` as vocabulary settles (`term`, one-sentence `def`, `avoid`
  list) and use them consistently.
- **Durable.** `durable: true` when a decision is hard to reverse, surprising without context,
  and a real trade-off (all three); it shapes the doc and marks the Decided drawer.
- **Moved rec.** Whenever the rec moves, give a new `rec.changed` (`blocks.md` § 8).
- **Stop** when the tree is walked: say so in `note`; never pad with filler questions.

## Terminal input

Text typed in the terminal answers the current question when that is unambiguous (one open
question, or the text names one): record it as a page send would (`answer.kind: "text"`, or
`"option"` for a letter, and `status: "answered"`), then continue from Handling a send step 3;
its step-6 patch leaves `agent.handled` unchanged (there was no send). Otherwise ask which
question it answers, in one line. "Write the doc to …" → patch `"doc"`.
