# One fact, one place — and a card a newcomer can decide from

Problem (seen in real sessions, e.g. the AetherVCS grill of 2026-12-17): the page rendered the same
state fields twice. The Path to decision tab re-rendered `context`, every option's `pros` / `cons` /
`price`, `rec.why`, the devil's advocate result, `unknowns` and the grill context, all of which the
card (or the Discussion tab) already shows, word for word. The agent also wrote overlapping fields
(an option's `breaks` restating its first con, `price` restating a con, `tldr` restating `rec.why`).

## Principle

Every fact is rendered once. Each surface answers its own question:

| Surface | Answers | Holds |
|---|---|---|
| Card | What should I pick, and why, in my situation? | tldr, terms, context, breaks, options (for / against / price / best if / change later), rec.why, latest What changed, unknowns with Check, blocks |
| Discussion tab | What did we talk about? | thread, devil's advocate result |
| Path to decision tab | How did we get here, and where does it lead? | full recommendation history, rejected early, leads to (later questions that build on this one), sources |

A person who just joined (no memory of earlier rounds, no jargon) must be able to make a sound
decision from the card alone. The Path tab is for depth and audit, never required.

## Schema additions (all optional)

- No question-level `terms`: the grill already has one glossary, top-level `terms`
  `[{ "term", "def", "avoid"? }]` (the header's Terms panel). The card's Terms fold is computed from
  it (see Page behaviour), so a definition is written once for the whole grill.
- Option `fit`: ≤200 chars. "Best if …": the situation in which this option is the right pick,
  phrased against the user's facts (team size, deadline, existing stack). Rendered as **Best if**.
- Option `undo`: ≤200 chars. What it costs to change your mind later (reversibility: a config flag,
  a migration, a rewrite). Rendered as **Change later**.

`fit` and `undo` are inline markdown fields (chips allowed) and count for `/ref`.

## Field roles (what the agent writes, so fields do not overlap)

| Field | Says | Must not |
|---|---|---|
| `tldr` | The decision and the recommended pick, one sentence. | Argue; that is `rec.why`. |
| `context.now` | The problem as it stands, in plain words. | Assume the reader saw earlier rounds. |
| `context.limits` | The user's hard requirements for this decision. | List preferences that do not exclude anything. |
| `context.affects` | Who or what the decision touches. | |
| `breaks` (question) | What goes wrong first if this decision is made wrong, as a scene. | Restate one option's con. |
| `option.text` | What the option is, plain. | Sell it. |
| `pros` / `cons` | Distinct consequences, strongest first. | Repeat `price`, `fit` or `undo`. |
| `price` | What you give up by picking it (effort, money, lock-in). | Restate a con. |
| `fit` | When this option wins. | Repeat a pro. |
| `undo` | Cost of reversing later. | |
| `option.breaks` | Only for an option without `pros` / `cons` (older cards, the matrix). With cons, write the failure as the first con. | |
| `rec.why` | Why this pick for this user: which limits decide it, why the runner-up loses. | Repeat the pros already on the card. |
| top-level `terms` | Jargon a newcomer would not know (one glossary for the grill; each card shows the entries it uses). | Define plain words. |

Newcomer rule: every card field reads on its own. No unexplained acronyms (put them in `terms`), no
"point 2 of the Gemini doc" without saying what point 2 is.

## Page behaviour

Card:
- Terms render right under the tldr as a fold: summary `Terms · a, b, c`, body a definition list
  (term, then its `def` as inline markdown). Folded by default. The entries are computed: the
  glossary entries whose `term` occurs in this card's own text (title, tldr, context.*, breaks,
  options[].text / pros / cons / price / fit / undo, rec.why, unknowns[].text), case-insensitive, on
  whole words (an English plural -s / -es counts; Unicode-aware, so Cyrillic works), markdown and
  chips stripped. No fold when none
  match.
- Option first screen: For, Against, Price, **Best if** (`fit`), **Change later** (`undo`).
  Skim density keeps For, Against and Best if; Price and Change later go under More arguments.
- An option's `breaks` shows in the list view only when the option has no cons. The matrix's
  Breaks first column shows `breaks`, else the option's first con.
- What changed on the card: the latest change only. The History fold moves to the Path tab.
- The path summary line counts what the Path tab adds: sources, rejected early, recommendation
  changes, later questions that build on this one. No line when all four are zero.

Path to decision tab, in this order, each section only when it has data:
1. **How the recommendation changed**: every recHistory step, newest first (from → to · because · time).
2. **Rejected early**: `rejected` with why.
3. **Leads to**: questions whose `deps` include this one, each a link with its status (decided →
   pick / not decided yet / deferred).
4. **Sources**: refs and chips, as before.
When none has data: one line saying the card holds everything for this question.

Removed from the Path tab: context, grill context, options with arguments, why the recommendation
won, devil's advocate, unknowns.

Server: `patch` accepts and validates the new fields (strict keys stay strict). It also prints
non-fatal `warnings` for exact duplicates inside one question (after trimming, collapsing spaces and
lower-casing): an option's `breaks`, `price`, `fit` or `undo` equal to one of its pros or cons; a
`tldr` equal to `rec.why`; the question `breaks` equal to an option's con or `breaks`. Warnings never
reject a patch.
