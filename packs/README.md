# Packs

A **pack** is a domain reference the interviewer reads on demand: which axes to use, what
usually breaks first in that domain, where to research, and question templates. It makes the
first rounds criticality-first and evidence-backed without re-deriving the domain each grill.
Field and block rules live in [`../blocks.md`](../blocks.md); a pack never restates them.

| Pack | Topics |
|---|---|
| [`software-product`](software-product.md) | SaaS and AI product engineering: architecture, tenancy, RAG, security, cost, evals, privacy. Used for ansura.app. |
| [`business`](business.md) | Pricing, go-to-market, positioning, operations, hiring, unit economics. |

## Picking a pack at Start

1. Match the topic and intent against the table. Engineering a product → `software-product`;
   money, customers, market, people → `business`. A billing *feature* is engineering; a
   pricing *decision* is business.
2. No clear match → no pack; the grill runs as before.
3. Read the chosen pack before writing round 1. Use its axes (the `business` pack replaces
   the defaults in the round 1 patch), its checklist to pick and order the first frontier,
   and its sources for research.
4. Record it in the round 1 patch: `"pack": "software-product"` (the file name without
   `.md`). On Resume, read `pack` from `state.json` and reload that file when a round needs it.
5. One pack per grill. When a later question belongs to the other domain, read the other
   pack for that question only; keep the grill's `pack` and axes unchanged.

## Adding a pack

Create `packs/<name>.md` (lower-case, hyphens), add a row to the table above, and follow this
outline. Keep it under ~200 lines: it is read during a live interview.

```markdown
# Pack: <name>

For grills about <topics>. Read it at Start when the topic matches. Block and field rules
live in [`../blocks.md`](../blocks.md). <How facts of this domain are sourced; what is never guessed.>

## Axes
<Keep the default four, or the replacement `axes` JSON, with one line per axis saying what
good/poor means here and why the defaults do not fit.>

## What usually breaks first (by severity)
<Numbered, most severe first. Each item: name, the concrete failure ("Breaks: …"), what to
check. Say which ranks are usually blocker/high.>

## Research sources
<Table area → links. Only URLs you opened; prefer standards, official docs, primary data.>

## Good patterns and anti-patterns
<Bullets with a verdict (use/consider/avoid) and a source, ready to become `patterns` items.>

## Question templates
<One line per area: the question, and typical options when they are stable.>
```
