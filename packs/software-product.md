# Pack: software-product

For grills about building a SaaS or AI product: architecture, data, security, cost, quality.
Primary use: **ansura.app**. Read it at Start when the topic matches, and again when a round
touches an area below. Block and field rules live in [`../blocks.md`](../blocks.md).

## What is public about ansura.app

From https://ansura.app (public site, Dec 2026 — re-check before citing): "AI support chat that answers from your knowledge
base". The tenant uploads PDFs, web pages and FAQs; one `<script>` tag embeds the widget; the
bot answers with source citations (RAG) and hands off to a human agent's inbox with the full
transcript after "three unsure answers in a row" or when the visitor asks for a human. The
dashboard reports deflection rate, CSAT and hours saved. Plans are priced per conversation
(Starter $29 / 1 000, Growth $79 / 4 000 with 3 client sub-tenants, Agency $199 / 11 000 with
10); a conversation is one chat session, a new one after 24 h of inactivity; the cap is soft
(extra conversations cost one credit each) and auto top-up buys credit packs. 14-day trial
with no card. The landing ships in EN, PL and UA.

Everything else (stack, model provider, vector store, how "unsure" is computed, tenancy
model, data region, traffic, costs) is **unknown here**: find it in the codebase and project
docs, or ask in the card. Never state it as fact.

## Axes

Keep the default four: `ux`, `correct`, `risk`, `cost`. They map onto what decides a support
bot: `ux` is the visitor's and the operator's experience (answer quality as felt, handoff,
setup effort for the tenant); `correct` is grounded, cited, maintainable behaviour; `risk`
covers leaks, injection, liability and lock-in; `cost` is the recurring bill per conversation
(model tokens, embeddings, storage, latency), which matters doubly because revenue is also
per conversation. Replace them only for a grill that is not engineering (pricing → use
[`business.md`](business.md)).

## What usually breaks first (by severity)

Walk this list at Start and when choosing each round's frontier: the first item a decision
touches sets its `impact`. Items 1–4 are usually `blocker`, 5–9 `high`, the rest `medium`
unless the codebase says otherwise.

1. **Tenant data isolation.** One tenant's chunks, transcripts or settings reach another
   (shared index without a filter, a filter applied after top-k, cache keys without the
   tenant, agency sub-tenants seeing siblings). Breaks: a visitor gets a cited answer from
   another company's PDF. Check: where the tenant id enters every query, cache and log.
2. **Answer correctness and citations.** The bot answers beyond its KB, cites a source that
   does not support the claim, or answers from model memory. Breaks: an invented policy the
   tenant is held to ([Moffatt v Air Canada](https://en.wikipedia.org/wiki/Moffatt_v._Air_Canada)).
   Check: the "unsure" signal, the threshold, whether citations are verified.
3. **Prompt injection via KB content and visitor messages.** An uploaded page or a chat
   message carries instructions; the bot follows them (leaks the system prompt, other
   documents, or triggers handoff/email actions). Indirect injection through retrieved
   documents is OWASP LLM01. Check: what tools/actions the model can trigger, and whether
   private data + untrusted content + an outbound channel meet (the *lethal trifecta*).
4. **Sensitive data in transcripts and KB.** Visitors paste emails, order numbers, health
   data; tenants upload internal docs. Breaks: PII in logs, in prompts to a third-party model,
   kept forever. Check: what is logged, redaction, retention, the model provider's data terms.
5. **Cost per conversation and abuse.** A public widget is an open endpoint billed to the
   tenant: a bot or a long chat burns credits and model tokens (OWASP LLM10, unbounded
   consumption). Breaks: model cost per conversation passes plan revenue per conversation
   (≈ $0.018–0.029 from public pricing), or a tenant's auto top-up drains overnight. Check:
   tokens per turn, turns per conversation, rate limits, per-tenant spend caps, caching.
6. **Widget embedding and public API security.** The script tag exposes a tenant key; any
   site can embed it; CORS/origin checks, CSP `frame-ancestors`, XSS in rendered answers
   (markdown/links from KB). Breaks: another site uses a tenant's bot on their credits, or a
   KB link injects script into the host page.
7. **Auth and roles in the dashboard and inbox.** Seats per plan, agency owner vs client,
   who reads transcripts, who edits the KB. Breaks: a client sub-tenant reads the agency's
   other clients' inboxes.
8. **KB ingestion freshness and deletion.** Edited pages stay stale in the index; a deleted
   document is still cited; re-crawls duplicate chunks. Breaks: the bot cites last year's
   prices; an erasure request is not honoured in embeddings.
9. **Evals and regression gate.** No fixed question set with expected sources, so a prompt,
   model or chunking change silently lowers quality. Breaks: deflection drops after a model
   upgrade and nobody knows why.
10. **Latency.** Retrieval + rerank + generation before the first token. Breaks: visitors
    leave before the answer; the widget feels broken on mobile.
11. **Observability per answer.** Without a trace (retrieved chunk ids and scores, model,
    tokens, cost, gate decision, handoff reason) no bad answer can be explained or billed.
12. **Metering and billing correctness.** The 24 h session rule, soft cap and auto top-up
    must count exactly once; double-counting is a refund and a trust problem.
13. **GDPR, DPA and AI transparency.** Processor role (Art. 28 DPA with each tenant),
    erasure (Art. 17) reaching transcripts and embeddings, data region, sub-processors (the
    model provider); EU AI Act Art. 50 requires telling people they talk to an AI. Applies
    if the product serves the EU; check where tenants are.
14. **Multilingual retrieval.** EN/PL/UA visitors asking against KBs in another language;
    embeddings and BM25 behave differently per language. Breaks: Polish questions miss
    English docs and hand off needlessly.
15. **Vendor lock-in.** Model provider, embedding model (re-embedding everything to switch),
    vector store, hosting. Usually `medium`: rate it under `risk` as "hard to undo".

## Research sources

Verified to exist; open the page before citing it.

| Area | Source |
|---|---|
| LLM risks overview | [OWASP Top 10 for LLM Applications 2025](https://genai.owasp.org/llm-top-10/) |
| Prompt injection | [LLM01 Prompt Injection](https://genai.owasp.org/llmrisk/llm01-prompt-injection/), [OWASP Prompt Injection Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html), [The lethal trifecta (S. Willison)](https://simonwillison.net/2025/Jun/16/the-lethal-trifecta/), [Azure Prompt Shields](https://learn.microsoft.com/en-us/azure/ai-services/content-safety/concepts/jailbreak-detection) |
| Leaks, vectors, cost | [LLM02 Sensitive Information Disclosure](https://genai.owasp.org/llmrisk/llm022025-sensitive-information-disclosure/), [LLM07 System Prompt Leakage](https://genai.owasp.org/llmrisk/llm072025-system-prompt-leakage/), [LLM08 Vector and Embedding Weaknesses](https://genai.owasp.org/llmrisk/llm082025-vector-and-embedding-weaknesses/), [LLM09 Misinformation](https://genai.owasp.org/llmrisk/llm092025-misinformation/), [LLM10 Unbounded Consumption](https://genai.owasp.org/llmrisk/llm102025-unbounded-consumption/) |
| Multi-tenancy | [OWASP Multi Tenant Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html), [Azure: tenancy models](https://learn.microsoft.com/en-us/azure/architecture/guide/multitenant/considerations/tenancy-models), [Azure: multitenant AI/ML](https://learn.microsoft.com/en-us/azure/architecture/guide/multitenant/approaches/ai-ml), [PostgreSQL row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) |
| Retrieval | [Anthropic: Contextual Retrieval](https://www.anthropic.com/research/contextual-retrieval), [Azure: hybrid search](https://learn.microsoft.com/en-us/azure/search/hybrid-search-overview), [Azure: RAG design and evaluation guide](https://learn.microsoft.com/en-us/azure/architecture/ai-ml/guide/rag/rag-solution-design-and-evaluation-guide) |
| Grounding, citations | [Anthropic: Reduce hallucinations](https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/reduce-hallucinations), [Anthropic: Citations](https://platform.claude.com/docs/en/build-with-claude/citations) |
| Evals | [OpenAI: Evaluation best practices](https://platform.openai.com/docs/guides/evaluation-best-practices), [Ragas metrics](https://docs.ragas.io/en/stable/concepts/metrics/available_metrics/), [Your AI Product Needs Evals (H. Husain)](https://hamel.dev/blog/posts/evals/), [Task-specific LLM evals (E. Yan)](https://eugeneyan.com/writing/evals/), [Patterns for LLM systems (E. Yan)](https://eugeneyan.com/writing/llm-patterns/) |
| Cost, latency | [Anthropic prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching), [OpenAI prompt caching](https://platform.openai.com/docs/guides/prompt-caching), [Stripe usage-based billing](https://docs.stripe.com/billing/subscriptions/usage-based) |
| Observability | [OpenTelemetry GenAI semantic conventions](https://github.com/open-telemetry/semantic-conventions/tree/main/docs/gen-ai) |
| Embedding | [MDN CSP frame-ancestors](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/frame-ancestors) |
| Law | [GDPR Art. 17](https://gdpr-info.eu/art-17-gdpr/), [GDPR Art. 28](https://gdpr-info.eu/art-28-gdpr/), [EDPB Opinion 28/2024 on AI models](https://www.edpb.europa.eu/documents/opinion-of-the-board-art-64/opinion-282024-on-certain-data-protection-aspects-related-to_en), [EU AI Act Art. 50](https://artificialintelligenceact.eu/article/50/), [Moffatt v Air Canada](https://en.wikipedia.org/wiki/Moffatt_v._Air_Canada) |
| Agent design | [Anthropic: Building effective agents](https://www.anthropic.com/engineering/building-effective-agents) |

## Good patterns and anti-patterns

Use these as `patterns` items when they bear on the options (verdict in brackets).

- **Tenant id inside every query** (`WHERE tenant_id`, row-level security, or one
  namespace/index per tenant), plus a test that queries as tenant A and asserts zero B rows
  [use]. *Anti:* filter after top-k, or isolation "by prompt" ("only use tenant X's docs")
  [avoid]. Sources: OWASP Multi Tenant, LLM08, PostgreSQL RLS.
- **Gate on evidence before generating**, give the model explicit permission to say it does
  not know, require citations it quotes [use]. *Anti:* disclaimer instead of a gate; answers
  from model memory [avoid]. Sources: Anthropic reduce hallucinations, LLM09.
- **Hybrid search + reranking**, contextual chunk headers [consider; measure on own evals].
  Source: Anthropic Contextual Retrieval (−49 % failed retrievals, −67 % with rerank, on
  their benchmark).
- **Treat retrieved text and visitor input as data**: delimit it, strip/neutralise
  instructions, give the model no tool that combines private data with an outbound channel;
  handoff and email are server decisions, not model tool calls [use]. *Anti:* relying on a
  secret system prompt for security [avoid]. Sources: LLM01, LLM07, lethal trifecta.
- **Per-tenant rate limits and spend caps**, token caps per turn and per conversation,
  prompt caching for the stable prefix [use]. *Anti:* unbounded conversation length on a
  public widget [avoid]. Sources: LLM10, provider caching docs.
- **Evals from real transcripts**: a fixed set of questions with expected sources and
  "should hand off" cases, run on every prompt/model/chunking change; error analysis before
  metrics [use]. *Anti:* vibe checks; LLM-as-judge without human-labelled calibration
  [avoid]. Sources: Husain, Yan, OpenAI evals best practices, Ragas.
- **One trace per answer** with chunk ids, scores, gate decision, tokens and cost, tagged by
  tenant [use]. Source: OTel GenAI conventions.
- **Deletion propagates** from KB document to chunks, embeddings and caches, with a
  re-index job and a check [use]. Source: GDPR Art. 17.
- **Widget**: per-tenant allowed origins, publishable key with no write rights, answers
  rendered through an escaping markdown renderer, no raw HTML from KB [use].
- **Abstract the model call** behind one internal interface; store the embedding model
  version with every vector [consider]. *Anti:* provider SDK calls scattered across code.

## Question templates

Fill the brackets from the codebase; drop a template the code already answers.

- Isolation: "Where is the tenant filter enforced for [retrieval / transcripts / cache], and
  what proves it?" Options: in query / RLS / separate index per tenant.
- Grounding: "What does the bot do when evidence is weak?" (see the worked example in
  `blocks-example.md`). "How are citations produced and checked?" Options: model-written / provider
  citations API / post-hoc span match.
- Injection: "Which actions can the model trigger, and which are server decisions?"
  "How is KB content separated from instructions in the prompt?"
- Cost: "What caps one conversation's cost: turns, tokens, model tier, or caching?"
  "What happens at the soft cap for a tenant under attack?"
- Ingestion: "How does a changed or deleted page reach the index, and how fast?"
- Evals: "What must pass before a prompt/model change ships?" Options: none / golden set /
  golden set + sampled human review.
- Handoff: "What counts as unsure, and is the count per conversation or per visitor?"
- Observability: "What is recorded per answer, for how long, visible to whom?"
- Privacy: "What is retained, where, for how long; what goes to the model provider?"
- Lock-in: "What would switching the model or the vector store cost?"
