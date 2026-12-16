# Packs

A **pack** is a domain reference: which axes to use, what usually breaks first, where to
research, and question templates. Field and block rules live in [`../blocks.md`](../blocks.md).

| Pack | Topics |
|---|---|
| [`software-product`](software-product.md) | SaaS and AI product engineering: architecture, tenancy, RAG, security, cost, evals, privacy. Used for ansura.app. |
| [`business`](business.md) | Pricing, go-to-market, positioning, operations, hiring, unit economics. |

## Picking a pack at Start

1. Match the topic and intent: engineering a product → `software-product`; money, customers,
   market, people → `business`. A billing *feature* is engineering; a pricing *decision* is
   business. No clear match → no pack.
2. Read the chosen pack before writing round 1: its axes (the `business` pack replaces the
   defaults in the round 1 patch), its checklist to pick and order the first frontier, its
   sources for research.
3. Record it in the round 1 patch: `"pack": "software-product"` (file name without `.md`). On
   Resume, reread the pack named in `pack` before the next round.
4. One pack per grill. A later question from the other domain: read the other pack for that
   question only; keep the grill's `pack` and axes.
