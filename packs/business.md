# Pack: business

For grills about pricing, go-to-market, positioning, operations and hiring. Read it at Start
when the topic matches, and again when a round touches an area below. Block and field rules
live in [`../blocks.md`](../blocks.md). Facts about the business (revenue, churn, runway,
customers, contracts) are never guessed: take them from the project's docs, the user's
numbers, or ask in the card, and mark estimates as estimates.

## Axes

Business options are not judged on UX and technical correctness, so replace the default four
in the round 1 patch:

```json
"axes": [
  { "key": "value", "name": "Customer value" },
  { "key": "revenue", "name": "Revenue impact" },
  { "key": "risk", "name": "Risk / reversibility" },
  { "key": "cost", "name": "Recurring cost" } ]
```

- `value`: how much the target customer gains or would pay; includes reach (how many of them).
- `revenue`: effect on revenue and margin over the next 12 months (price, conversion, churn,
  expansion).
- `risk`: what can go wrong and how hard it is to undo (a public price cut, a contract, a
  hire, a brand promise). Say in `why` whether poor means "could fail" or "hard to undo".
- `cost`: the recurring burn the option adds (people, tools, ad spend, support load), never
  one-off effort, same rule as the default axis.

Keep the defaults instead when the business question is really a product build (a billing
feature): then use [`software-product.md`](software-product.md).

## What usually breaks first (by severity)

The first item a decision touches sets its `impact`: 1–3 usually `blocker`, 4–7 `high`.

1. **Cash runway.** Months of cash at current burn; a decision that shortens it below the
   next milestone (or the next raise) breaks the company. "Default alive or default dead?"
2. **Unit economics.** Contribution margin per customer and per unit of usage (for a
   usage-priced product: price per unit vs variable cost per unit), CAC payback, LTV/CAC.
   Breaks: growth increases losses.
3. **Legal and compliance.** Contracts, consumer law, data protection (GDPR as controller
   or processor), tax (EU VAT one-stop-shop for digital services), claims in marketing that
   the product cannot back. Breaks: fines, unenforceable terms, refunds.
4. **Channel dependency.** One acquisition channel, marketplace, partner or platform supplies
   most customers; a rule change or price change cuts the pipeline.
5. **Customer concentration and churn.** A few customers carry revenue; churn erases growth.
6. **Pricing and packaging.** Wrong value metric (what you charge per) or tiers that make
   customers downgrade, or a free tier that absorbs the paying segment. Hard to undo once
   public: grandfathering, angry customers.
7. **Positioning.** Unclear who it is for and what it replaces; sales cycles stretch, the
   wrong segment signs up and churns.
8. **Operations and capacity.** Support load, onboarding effort, or a manual step that does
   not scale with the plan you sell.
9. **Hiring and key-person risk.** A hire too early burns runway; one person holding a
   critical skill or relationship.
10. **Measurement.** No agreed metric per decision, so nobody can tell later whether it worked.

## Frameworks: when each earns its place

| Framework | Use when | Shows up in the card as |
|---|---|---|
| **Jobs to be done** | positioning, segment, "what are we replacing" | `scenario` (the job, the struggling moment), `quote` from interviews |
| **Unit economics** | pricing, channels, any spend decision | `metric` (margin per unit, CAC payback) with assumptions in `hint` |
| **Value metric and tiers** | pricing structure, packaging | `table` (tier × limits), `beforeAfter` (a customer's bill before/after) |
| **RICE / ICE** | ranking many initiatives of similar kind | `table` with reach, impact, confidence, effort; never for one-off strategic bets |
| **Pre-mortem** | any `blocker`/`high` decision before it is locked | `list` "it failed a year later because…", feeding each option's `cons[0]` |
| **Four big risks** (value, usability, feasibility, viability) | deciding whether to build or sell something new | `patterns` / `list`, one line per risk |
| **The Mom Test** | the decision rests on what customers "said" | `callout` tip on how the evidence was gathered |

Do not run a framework for its own sake: use one only when its output changes an option, a
rating, or the rec.

## Research sources

Verified to exist; open the page before citing it.

| Area | Source |
|---|---|
| Runway, growth | [P. Graham: Default Alive or Default Dead?](https://paulgraham.com/aord.html), [P. Graham: Startup = Growth](https://www.paulgraham.com/growth.html), [P. Graham: Do Things that Don't Scale](https://www.paulgraham.com/ds.html) |
| Metrics, unit economics | [a16z: 16 Startup Metrics](https://a16z.com/16-startup-metrics/), [Contribution margin (Wikipedia)](https://en.wikipedia.org/wiki/Contribution_margin), [Stripe: SaaS business model](https://stripe.com/guides/atlas/business-of-saas), [Bessemer Atlas](https://www.bvp.com/atlas) |
| Pricing | [YC: Startup pricing 101](https://www.ycombinator.com/library/6h-how-to-price-your-product), [How to price your product (N. Ionita, Lenny's Newsletter)](https://www.lennysnewsletter.com/p/how-to-price-your-product), [Stripe: usage-based billing](https://docs.stripe.com/billing/subscriptions/usage-based) |
| Positioning, JTBD | [HBR: Know Your Customers' "Jobs to Be Done"](https://hbr.org/2016/09/know-your-customers-jobs-to-be-done), [Christensen Institute: JTBD](https://www.christenseninstitute.org/theory/jobs-to-be-done/), [The Mom Test](https://www.momtestbook.com/), [Sequoia: PMF framework](https://www.sequoiacap.com/article/pmf-framework/) |
| Prioritisation, risk | [Intercom: RICE](https://www.intercom.com/blog/rice-simple-prioritization-for-product-managers), [HBR: Performing a project premortem](https://hbr.org/2007/09/performing-a-project-premortem), [SVPG: The four big risks](https://www.svpg.com/four-big-risks/), [Shape Up (appetite, bets)](https://basecamp.com/shapeup) |
| Fundraising | [YC: A guide to seed fundraising](https://www.ycombinator.com/library/4A-a-guide-to-seed-fundraising), [P. Graham: How to Fund a Startup](https://www.paulgraham.com/startupfunding.html) |
| EU law, tax | [European Commission: data protection for business](https://commission.europa.eu/law/law-topic/data-protection/information-business-and-organisations_en), [GDPR Art. 28 (processors)](https://gdpr-info.eu/art-28-gdpr/), [EU VAT One Stop Shop](https://vat-one-stop-shop.ec.europa.eu/index_en), [EU AI Act Art. 50](https://artificialintelligenceact.eu/article/50/) |

## Good patterns and anti-patterns

- **Price on the value metric the customer already counts** (conversations, seats, resolved
  tickets), with a soft cap rather than a hard stop when the product's job is to always
  answer [use]. *Anti:* a metric the customer cannot predict or audit [avoid].
- **Test a price with new customers first**, grandfather existing ones [use]. *Anti:*
  repricing the base overnight [avoid].
- **Unit economics before scale**: know the variable cost per unit before buying growth
  [use]. *Anti:* paid acquisition while margin per unit is unknown [avoid].
- **One channel proven, then the next** [use]. *Anti:* five channels at once with no
  attribution [avoid].
- **Evidence from behaviour** (paid, used, churned) over stated intent [use]. *Anti:* "they
  said they would pay" [avoid]. Source: The Mom Test.
- **Pre-mortem on every locked bet** [use]. Source: HBR premortem.

## Question templates

- Pricing: "What do we charge per (value metric)?" "Where do the tier limits sit, and which
  customer hits each one first?" "What happens at the cap?"
- Packaging: "Which feature separates the tiers, and does the target segment need it?"
- Go-to-market: "Which single channel do we prove first, and what result in what time says
  it works?"
- Positioning: "Who is it for, what does it replace, and what is the one claim we can prove?"
- Unit economics: "At what volume does a customer become margin-positive, and what assumption
  is that most sensitive to?"
- Operations: "Which manual step breaks first at 10× customers?"
- Hiring: "Which role, now or after (milestone), and what does it cost in runway months?"
- Legal: "Which contract, data-protection or tax obligation does this option trigger?"
