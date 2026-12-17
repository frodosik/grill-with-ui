# Finish

On a `finish` action (after the send's other actions), or when the user says finish in the
terminal. For what a page Finish includes, see [README: Use](../README.md#use).

1. Write the design doc to `doc` (relative to the project root). It is exhaustive and
   self-contained: a reader with no access to the session must be able to build from it. Do
   not compress. Order:
   - a one-paragraph **summary** (linking `docs/<slug>-visual.html` when there is a visual);
   - **Terms**, each with its Avoid list;
   - **Why**: the problem in the user's words;
   - **Locked decisions**: every `durable` question: the decision; a ratings table, options as
     rows and axes as columns, the decision in bold, every rating as a word (good / mixed /
     poor, a dash for `na` or unrated; never invent ratings); the rejected options and why each
     lost, honest per SKILL.md Interview method (weakest axis);
   - **Routine choices**: every other answered question, one bullet each;
   - **Verified facts** you established by exploring rather than asking, if any;
   - **Risks**; **Deferred** (with what would reopen each); **Open threads** (discussions that
     ended without a decision);
   - **Sources**: researched patterns with their verdicts, every web ref with what it proves,
     code refs as `path:line`, including inline `[[path:line]]` chips in
     arguments and figure-node `ref`s.

   Each decision opens with its `tldr` and gives `impact` and `breaks` where they inform, plus
   `context`, the options' `pros`/`cons`/`price`/`fit`/`undo`, `terms`, and open `unknowns` where they inform; the
   `rejected` entries' `why` says why each lost. Importance levels stay out of the doc. Export
   each figure block of an answered question next to the doc and link it in that decision:
   `node $SKILL/server.mjs figure --session <session> --q <id> --index <n> --out docs/<slug>-<id>-<n>.svg`
   (light theme; `--index` counts that question's figure blocks from 1; thread figures are not
   exported).
2. Patch `"finished": { "doc": … }` and `"agent": { "status": "waiting" }` (after a page Finish
   this is the send's one patch, with `handled`). The page shows the finished banner and locks
   staging.
3. If `visual` exists, reconcile and export it per `visualize.md` § Finish reconcile.
4. Once no draw is in flight and the exports are complete, stop the persistent Monitor with
   TaskStop, or stop the server as `wait-mode.md` says.
5. Print one line with the doc path (and the visual's). End.
