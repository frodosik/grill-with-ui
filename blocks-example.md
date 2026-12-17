# Worked example: one full question

A complete `careful` blocker card that passes `patch`, for copying shapes from. Rules live in
[`blocks.md`](blocks.md); this file only shows them applied. `test/blocks.e2e.mjs` renders the
JSON below, so keep it valid.

Public facts used: ansura.app says the bot answers from the tenant's knowledge base "with
source citations" and hands off "three unsure answers in a row" to a human inbox; plans are
priced per conversation. Everything internal (paths, how "unsure" is computed, thresholds) is
**illustrative**: in a real round you would have read the code and cite real lines.

```json
{
  "id": "q3",
  "round": 2,
  "deps": [
    "q1"
  ],
  "title": "What does the bot do when the knowledge base does not cover the question?",
  "tldr": "Gate every answer on retrieval evidence and hand off below the threshold; it costs a few more handoffs and removes invented policies.",
  "impact": "blocker",
  "breaks": "A visitor asks about refunds, the KB is silent, the bot invents a 60-day rule, and the tenant is held to it.",
  "level": "careful",
  "levelReason": "high stakes, close call",
  "context": {
    "now": "The bot always answers; an answer counts as unsure only after it is sent [[src/answer/route.ts:42-60]], and handoff follows three unsure answers in a row.",
    "affects": "Every visitor, and the tenant, who is bound by what the bot says.",
    "decided": "One shared tenant-filtered index, so retrieval scores are comparable across tenants and one gate can serve all of them."
  },
  "unknowns": [
    {
      "text": "How often a top chunk falls below a candidate threshold.",
      "how": "Measure the share from the answer logs before tuning."
    },
    {
      "text": "Inbox capacity per tenant: can a tenant absorb the extra handoffs?",
      "how": "Ask a pilot tenant; the dashboard shows handoff counts only for the past.",
      "userOnly": true
    }
  ],
  "rejected": [
    {
      "text": "Let the tenant pick the behaviour per bot",
      "why": "Defers the liability question to every tenant; most would keep the default."
    }
  ],
  "options": [
    {
      "k": "A",
      "text": "Answer anyway, add a disclaimer, count it as unsure",
      "ratings": {
        "ux": "mixed",
        "correct": "poor",
        "risk": "poor",
        "cost": "good"
      },
      "pros": [
        "No change to the answer path and zero extra handoffs."
      ],
      "cons": [
        "The first unsure answer still reaches the visitor [[src/answer/route.ts:42-60]].",
        "A disclaimer does not make an invented rule non-binding."
      ],
      "price": "The company stays liable for whatever the bot invents.",
      "fit": "Wrong answers cost nothing, for example an internal demo bot.",
      "undo": "Cheap: removing the disclaimer is a copy change."
    },
    {
      "k": "B",
      "text": "Gate before generating: weak evidence → say so and hand off",
      "ratings": {
        "ux": "good",
        "correct": "good",
        "risk": "good",
        "cost": "mixed"
      },
      "pros": [
        "An uncovered question never produces generated text, which is what the landing page promises.",
        "The model is also told it may say *I don't know*, so a gated answer stays honest."
      ],
      "cons": [
        "A threshold set too high hands off answerable questions: every extra handoff lands in the tenant's inbox [[src/handoff/queue.ts:12]].",
        "The threshold needs tuning against real logs."
      ],
      "price": "One tuning loop on real logs before launch, and more chats reaching a person.",
      "fit": "A wrong answer is legally the tenant's, and a person is available to take handoffs.",
      "undo": "Moderate: the gate is one function, but tenants will have come to rely on it.",
      "detail": "Retrieval scores decide before the model writes; the gate sits between retrieval and generation."
    },
    {
      "k": "C",
      "text": "Weak evidence → quote the closest passages only, no generated text",
      "ratings": {
        "ux": "mixed",
        "correct": "good",
        "risk": "mixed",
        "cost": "good"
      },
      "pros": [
        "Never invents anything: only the tenant's own words are shown."
      ],
      "cons": [
        "Raw passages can answer a neighbouring question, and the visitor reads them and leaves."
      ],
      "price": "A visitor with an uncovered question is stranded instead of reaching a person.",
      "fit": "No one is available to staff a handoff inbox.",
      "undo": "Cheap: swap the passages for the gate's handoff message."
    }
  ],
  "rec": {
    "option": "B",
    "why": "B is the only option where an uncovered question never produces generated text, which is what the product promises. Its weakest axis is cost: more conversations reach a person, and the threshold needs tuning against real logs. C is cheaper but leaves the visitor stranded; A keeps the liability."
  },
  "blocks": [
    {
      "type": "callout",
      "tone": "risk",
      "title": "An answer is a commitment",
      "text": "In *Moffatt v Air Canada* (2024) the airline was held liable for a refund policy its chatbot invented."
    },
    {
      "type": "figure",
      "kind": "compare",
      "caption": "Where the decision to answer is made",
      "panels": [
        {
          "option": "A",
          "title": "After the answer",
          "nodes": [
            {
              "id": "r",
              "label": "Retrieve",
              "col": 0
            },
            {
              "id": "g",
              "label": "Generate",
              "col": 1
            },
            {
              "id": "v",
              "label": "Visitor",
              "col": 2,
              "tone": "risk"
            }
          ],
          "edges": [
            {
              "from": "r",
              "to": "g"
            },
            {
              "from": "g",
              "to": "v",
              "label": "always answers"
            }
          ]
        },
        {
          "option": "B",
          "title": "Before the answer",
          "nodes": [
            {
              "id": "r",
              "label": "Retrieve",
              "col": 0
            },
            {
              "id": "gate",
              "label": "Evidence gate",
              "col": 1,
              "tone": "accent",
              "ref": "src/answer/gate.ts:10-30"
            },
            {
              "id": "g",
              "label": "Generate + cite",
              "col": 2,
              "row": 0
            },
            {
              "id": "h",
              "label": "Handoff",
              "col": 2,
              "row": 1,
              "tone": "warn"
            }
          ],
          "edges": [
            {
              "from": "r",
              "to": "gate"
            },
            {
              "from": "gate",
              "to": "g",
              "label": "enough"
            },
            {
              "from": "gate",
              "to": "h",
              "label": "weak",
              "style": "dashed"
            }
          ]
        },
        {
          "option": "C",
          "title": "Quote instead",
          "nodes": [
            {
              "id": "r",
              "label": "Retrieve",
              "col": 0
            },
            {
              "id": "gate",
              "label": "Evidence gate",
              "col": 1
            },
            {
              "id": "q",
              "label": "Show passages",
              "col": 2,
              "tone": "muted"
            }
          ],
          "edges": [
            {
              "from": "r",
              "to": "gate"
            },
            {
              "from": "gate",
              "to": "q",
              "label": "weak"
            }
          ]
        }
      ]
    },
    {
      "type": "patterns",
      "items": [
        {
          "name": "Permission to say I don't know",
          "text": "Tell the model it may decline when the context does not answer; pair with citations it must quote.",
          "verdict": "use",
          "href": "https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/reduce-hallucinations"
        },
        {
          "name": "Hybrid search + rerank before gating",
          "text": "A gate is only as good as retrieval; hybrid + rerank cut failed retrievals by 67 % in Anthropic's benchmark.",
          "verdict": "consider",
          "href": "https://www.anthropic.com/research/contextual-retrieval"
        },
        {
          "name": "Disclaimer as the safety net",
          "text": "Misinformation risk is not removed by a warning label; the claim still reads as the company's.",
          "verdict": "avoid",
          "href": "https://genai.owasp.org/llmrisk/llm092025-misinformation/"
        }
      ]
    },
    {
      "type": "scenario",
      "title": "Same question, option B",
      "text": "A visitor asks whether a discount applies to annual plans; no KB page mentions it.",
      "outcome": "The bot says it cannot find this and passes the chat to a person with the transcript.",
      "tone": "good"
    }
  ],
  "refs": [
    {
      "kind": "code",
      "path": "src/answer/route.ts",
      "line": 42,
      "end": 60,
      "note": "illustrative: where unsure answers are counted"
    },
    {
      "kind": "web",
      "href": "https://en.wikipedia.org/wiki/Moffatt_v._Air_Canada",
      "title": "Moffatt v Air Canada",
      "note": "chatbot statement held binding on the company"
    },
    {
      "kind": "web",
      "href": "https://genai.owasp.org/llmrisk/llm092025-misinformation/",
      "title": "OWASP LLM09:2025 Misinformation",
      "note": "risk class and mitigations"
    }
  ]
}
```

Jargon goes in the top-level glossary, in the same patch: `"terms": [{ "term": "Grounding
threshold", "def": "The minimum retrieval score a passage needs before the bot may answer from it." },
{ "term": "Handoff", "def": "The bot stops and passes the conversation to a person in the tenant's inbox." }]`.
The card shows the entries whose term appears in its text as a folded **Terms** line.

The top-level `context` is written once in the round 1 patch, not per question; for this
product it would be: `{ "product": "A support bot that answers visitors from each tenant's
knowledge base and hands off to a human inbox", "stack": "Node/TypeScript, one shared vector
index filtered by tenant", "limits": "Answers are legally the tenant's statements; plans are
priced per conversation" }`.

Why it is shaped this way (`blocks.md` § 1): the question `context` adds only what is specific
(`now`, `affects`) and `decided` states a consequence of Q1, not its answer. Every option has
its strongest `pro` and `con` first, a `price`, `fit` ("Best if") and `undo` ("Change later"), and
no `breaks` (the failure is `cons[0]`); no field repeats another (`blocks.md` Field roles). Chips sit
inside the arguments they support. `unknowns` carry check steps, one `userOnly`; `rejected`
records an option dropped before it became a card. The `ref` on the gate node opens its code.
Option C is a short skim-style entry: one `pro`, one `con`. The risk callout and the figure
show unfolded; patterns and scenario sit under Details.
