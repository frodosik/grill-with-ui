# Visualize

Read on a `visualize` or `visual-feedback` action, a draw's completion notice, or Finish while
`visual` exists. Patch rules and the ONE-patch-per-send rule are in [`../SKILL.md`](../SKILL.md).

## What the visual is

The header's **Visualize** asks for one artifact for the whole grill: a **prototype** when the
topic is a user interface (a page, a panel, a flow clicked through), a **diagram** otherwise
(architecture, data flow, sequence, state). Decide from the topic and questions; record it in
`visual.kind`; switch when feedback asks. Questions are the source of truth; the visual is
derived from them. For a change to an existing app, the prototype is drawn **in that app's
context**: the real page it lands on, with its own chrome and styling.

Draw only for the first Visualize click, Regenerate, explicit visual feedback, or the Finish
reconcile. A draw brings the visual up to date with **all** current questions, including
changes since its last version. Answers and question threads only mark it stale (SKILL.md
Handling a send step 5).

**By default a subagent draws `visual.html`; you do not.** The file runs to hundreds of lines
and is redrawn many times; drawing it here fills this context with markup. You pick the kind,
write the brief, and record the result with `patch`. The file's rules live in
`$SKILL/visual-brief.md`, which the drawer reads.

## Subagent or inline

Every draw request carries the page's **Use subagent** checkbox as `subagent` (`visualize`,
`visual-feedback`, and `finish` when a visual exists); missing means `true`.

- `subagent: true` → background subagent draw (next section). It needs a top-level session (a
  subagent's background tasks die with its turn): if you are a subagent or have no subagent
  tool, draw inline.
- `subagent: false` → draw **inline, in this turn**: read `$SKILL/visual-brief.md` and write
  `<session>/visual.html` yourself from the kind, context, and change list you would have
  briefed. First patch the first draw's `visual` (kind, `"version": 0`, `"thread": []`,
  `"stale": false`) or, on a redraw, `"stale": false`, plus `"drawing": { "seq": <seq> }`, while
  `agent.status` stays `working`. When written, the send's one patch carries
  `"version": <version + 1>`, `note`, `"drawing": null`, and the usual `handled` + `waiting`.
  Send stays disabled meanwhile; that is the trade the user chose.
- A subagent draw in flight always wins: never two draws at once. Queue the request in
  `visual.queued`; when the in-flight draw lands, draw the queued bullets the way the newest
  queued request asked (inline when its `subagent` was `false`; recover the flag from that
  request in `events.jsonl`, since `queued` holds only text). For queued inline work set
  `agent.status: "working"` and clear `queued` when marking `drawing`, publish the version,
  return to `waiting`, and leave `handled` unchanged (those sends were already acknowledged).

## Background subagent draw

The draw runs in the background and the interview goes on: the requesting send is handled as
soon as the brief is out.

1. Stat `<session>/visual.html` (never read it) and note its modification time (a first draw
   has none). Launch ONE general-purpose subagent with the Agent tool, in the background, from
   this template (absolute `$SKILL`):

   > Draw the visual for a grill-with-ui design interview. Read `$SKILL/visual-brief.md`
   > first and follow it exactly. Session folder: `<session>`. Project root: `<project>`.
   > Kind: **prototype** | **diagram**.
   > Context: **change to an existing app**, landing in `<route, page, or component>`; match
   > that page's real look and surroundings. | **New UI**, nothing to match. | **Diagram of
   > existing code** in `<modules>`. | **Diagram of a new system**.
   > **First cut** from the questions in `state.json`.
   > — or —
   > **Redraw** of the existing `visual.html`. Change only what follows; keep everything else stable:
   > - Q3 answered B: the discussion panel moves to the right third
   > - feedback: "make the sidebar collapsible"
   > Write `<session>/visual.html` and reply with ONE line saying what the visual now shows
   > (or what changed).

   Several triggers in one send (feedback plus answers that change the visual) are one draw
   with all of them listed.
2. Put the draw into the send's one patch. First draw:
   `"visual": { "kind": …, "version": 0, "thread": [], "stale": false, "drawing": { "seq": <seq> } }`.
   Redraw: `"visual": { "stale": false, "drawing": { "seq": <seq> } }` (the merge keeps
   `version`, `at`, `note`, `thread`; the file stays). The same patch finishes the send
   (`handled`, `waiting`); the terminal line says "visual drawing"; return to listening. The
   page shows Visualizing… (first draw) or regenerating… (redraw) and keeps Send enabled.
3. **While a draw is in flight**, handle sends normally; a change affecting the visual sets
   `"stale": true` (the draw did not see it). A new draw request (Visualize, Regenerate,
   feedback) starts no second subagent: reply in the thread now and append one bullet,
   `"visual": { "queued": ["feedback: …"] }`.
4. **When it lands** (its completion notice): stat `visual.html` again and confirm a
   modification time later than at launch. Patch
   `"visual": { "version": <version + 1>, "note": "v3: discussion panel moved right per Q3", "drawing": null }`
   (0 → 1 on a first draw; `note` from the subagent's reply; leave `stale` out). If `queued`
   is non-empty, its bullets are the next draw's change list, mode per Subagent or inline; for
   a background draw repeat step 1 and in the same patch give
   `"drawing": { "seq": <last handled seq> }` instead of `null`, plus `"queued": null`. Print one
   line ("grill: visual v3 landed", or "… landed; drawing v4 from 2 queued notes") and return to
   listening. Never bump without a new file, never land a file without a bump: the page reloads
   the iframe only on a bump.
5. **If it failed or the file did not change:** first draw → patch `"visual": null` and a `note`
   saying the draw failed and Visualize can be clicked again; redraw → patch
   `"visual": { "drawing": null, "thread": [{ "who": "agent", "text": "…" }] }` saying so. No
   bump either way. Return to listening.

## Visual feedback

`visual-feedback` → append `{who:"user", text, at}` (the send's `at`) to `visual.thread`, reply
there `{who:"agent", text}`, and request a redraw with the change (queued while a draw is in
flight). If the note contradicts an **answered** question, keep its answer: set that question's
`status: "reopened"`, append the quoted note to its `thread`, set the `rec` the note implies
(with `rec.changed` when the pick moves), and `updated: true`. The answer changes only when the
user answers the reopened question; the visual follows the note either way.

## Finish reconcile

At Finish (`finish.md` step 3), the visual must agree with every answered question before
export. If no draw is in flight, it is not stale, and nothing disagrees, copy
`<session>/visual.html` to `docs/<slug>-visual.html` (next to the doc, same slug) and add
`"visual": <that path>` to `finished` (replaced whole: give `doc` again, or fold it into the
finish patch). Otherwise request one reconciling draw with the `finish` action's `subagent`
(inline with no draw in flight → draw before the finish patch and export in it), or let the
in-flight draw land first, queuing further reconciliation as above; return to listening, and
when it lands copy the file and patch `finished.visual`.
