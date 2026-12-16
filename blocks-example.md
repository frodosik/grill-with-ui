# Worked example: one full question

A complete `careful` blocker card that passes `patch`, for copying shapes from. Rules live in
[`blocks.md`](blocks.md); this file only shows them applied. `test/blocks.e2e.mjs` renders the
JSON below, so keep it valid.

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
      "detail": "Keeps the current flow.\n\n- **For:** no change to the answer path; zero extra handoffs.\n- **Against:** the first unsure answer still reaches the visitor [[src/answer/route.ts:42-60]]; a disclaimer does not make an invented rule non-binding." },
    { "k": "B", "text": "Gate before generating: weak evidence → say so and hand off",
      "ratings": { "ux": "good", "correct": "good", "risk": "good", "cost": "mixed" },
      "breaks": "A threshold set too high hands off answerable questions and floods the inbox.",
      "detail": "Retrieval scores decide before the model writes. The model is also told it may say *I don't know*.\n\n- **For:** an uncovered question never produces generated text, which is what the landing page promises.\n- **Against:** more chats reach the tenant's inbox; the threshold needs tuning against real logs." },
    { "k": "C", "text": "Weak evidence → quote the closest passages only, no generated text",
      "ratings": { "ux": "mixed", "correct": "good", "risk": "mixed", "cost": "good" },
      "breaks": "Visitors get raw passages that answer a neighbouring question and leave without a handoff." } ],
  "rec": { "option": "B",
    "why": "B is the only option where an uncovered question never produces generated text, which is what the product promises. Its weakest axis is cost: more conversations reach a person, and the threshold needs tuning against real logs. C is cheaper but leaves the visitor stranded; A keeps the liability." },
  "blocks": [
    { "type": "callout", "tone": "info", "title": "Context", "fold": false,
      "text": "Today the bot always answers and counts an answer as unsure only after sending it; handoff comes after three unsure answers in a row. It affects every visitor and the tenant who is bound by what the bot says.\n\nAlready decided: Q1 → A (one shared index, tenant-filtered), so retrieval scores are comparable across tenants and one gate can serve all of them." },
    { "type": "callout", "tone": "warn", "title": "Unknowns",
      "text": "- How often a top chunk falls below a candidate threshold: unknown; measure from the answer logs.\n- Inbox capacity per tenant: unknown; ask the tenant or check the dashboard's handoff counts." },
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

Why it is shaped this way: the card is self-contained (`blocks.md` § 1): the Context callout
(with the already-decided line) comes first, each option's `detail` carries concrete For and
Against, and the Unknowns callout names each gap with its check step. The risk callout and the
figure show unfolded under the rec; patterns, scenario and metric sit under Details for the
user who doubts the rec.
