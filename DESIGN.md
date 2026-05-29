# DESIGN.md — AfCEN Assessment Slice

## The slice I chose and why

I built the **intake → venture → governed pricing agent → human approval → telemetry** path for a produce-seller venture (the tomato scenario). This is the smallest complete loop that demonstrates every design principle the platform needs: tenant-scoped persistence, an agent that reasons over real data rather than guessing, a hard approval gate that cannot be bypassed, and anonymised telemetry with no PII.

I did not build a polished UI, real WhatsApp integration, or the full domain model — the brief is explicit that a small, well-reasoned slice beats a large unfinished one.

---

## Data model

Four tables, each with a clear job:

| Table | Responsibility |
|---|---|
| `builders` | Tenant root. Every other object carries `builder_id`. A builder can never see another builder's data. |
| `ventures` | The central domain object. One business. Price fields start null and are only populated on explicit human approval. |
| `approvals` | A held action waiting for a human decision. Type-extensible (`price_proposal`, `listing_publish`, etc.). Status transitions: `pending → approved | rejected`. |
| `agent_runs` | Full audit log of every agent action: inputs, tool calls, outputs, duration. Required for trust and debugging. |
| `telemetry_events` | Anonymised signals only. PII fields are stripped before any event is written. |

The `Venture.status` field drives the lifecycle: `pending_approval → active | pricing_rejected`. The price is never committed to the venture row until the corresponding approval is resolved.

---

## Agent design: tools, prompts, guardrails, approval

**Tool layer (`src/tools/`)**
Each tool is a typed function that validates its inputs with Zod before making any network call, returns a `ToolResult<T> | ToolError` (never throws), and has an independent timeout. The agent calls all three tools in parallel with `Promise.all` — the Signal API latency does not compound.

**Deterministic LLM stub (`src/llm/stub.ts`)**
The stub implements the `LLMClient` interface without any external API calls. For intent classification it uses keyword pattern matching. For price reasoning it uses arithmetic over the actual market data passed to it — so it responds sensibly to different commodities and conditions, not just the tomato fixture. The interface is the only boundary: swapping in Anthropic/OpenAI means implementing `classifyIntent` and `generatePriceReason` in a new file and changing one export.

**Guardrails in the agent (`src/agents/pricing-agent.ts`)**

1. *Data quality assessment* — the agent classifies `good | partial | poor` based on which tool calls succeeded. If market data is missing entirely, the proposal says so explicitly rather than guessing.
2. *Low-confidence surfacing* — if `marketData.confidence < 0.70`, a `confidenceNote` is appended to the proposal. The builder sees "confidence is 62% — treat this as a guide." This is trust by design.
3. *Weather risk* — if the weather tool returns a non-none risk, the agent prices conservatively (low–median band rather than median–high).
4. *The approval gate cannot be bypassed* — the agent creates an `Approval` with `status: 'pending'` and returns the proposal. The venture price fields remain null until `POST /approvals/:id/approve` is called. Rejected approvals change nothing.

**Telemetry PII guard (`src/telemetry/emitter.ts`)**
A fixed set of field names (`name`, `phone`, `builderId`, `id`, etc.) is stripped from every payload before it is written locally or forwarded to the Signal API. The guard runs unconditionally — there is no way to call `emit()` and have PII reach the sink.

---

## Top 3 tradeoffs

**1. sql.js over Prisma**
I used `sql.js` (a pure-JS SQLite port) rather than Prisma because Prisma requires downloading a native query engine binary at setup time — which breaks on air-gapped machines and certain CI environments. The tradeoff is a less ergonomic query API and no type-safe migrations. In production I would use Prisma or Drizzle with Postgres and proper migrations.

**2. Deterministic stub over a real LLM**
The stub is fully deterministic, which makes tests fast and reliable without any API spend. The tradeoff is that the stub's reasoning is simpler than a real language model's. The clean `LLMClient` interface means this is a one-file swap when a real key is available. The brief explicitly notes this is a positive signal when done cleanly.

**3. Two servers (app + Signal API) over a monolith**
Running the mock Signal API as a separate Express server means the main app calls it over HTTP exactly as it would call the real AfCEN API — the integration point is realistic, not faked. The tradeoff is that the demo requires two processes. I mitigated this with the `npm run demo` script that orchestrates both.

---

## What I would build next (with another week)

1. **Real LLM integration** — implement `AnthropicClient` behind the `LLMClient` interface, add system prompts for intent extraction (structured output with JSON mode), and add a claim-checking step that compares the LLM's price recommendation against the market data before it reaches the approval.

2. **Second venture archetype** — the aggregator flow: demand request → supplier submissions → supply cluster → pickup task with amount owed. The `Approval` table and agent framework are already generic enough to handle this without schema changes.

3. **Multi-step agent orchestration** — a planner agent that decomposes "help me sell my tomatoes" into: price → listing → outreach, with guardrails between steps (e.g. outreach cannot be drafted until pricing is approved).

4. **Real persistence** — Prisma + Postgres with proper migrations, connection pooling, and soft-delete so nothing is ever hard-deleted.

5. **Evals** — a small test set of tricky inputs (injection attempts via builder text, deliberately low-confidence market data, commodity not in the fixture, location not recognised) with assertions on the correct agent behaviour.

---

## Security and governance considerations

- **No secrets in the repo.** The `.env` file contains only localhost defaults. API keys would go in `.env` (gitignored) and be referenced as environment variables.
- **Tenant isolation.** Every database query that returns venture or approval data is scoped by `builder_id`. A builder cannot read another builder's ventures by guessing an ID.
- **Injection resistance.** Builder text is passed to the LLM stub as a plain string and pattern-matched — it does not construct SQL or system prompts directly. With a real LLM, builder text would be in the `user` role only, never in the `system` prompt.
- **Approval gate is structural, not advisory.** The price fields on a venture are only written in the approve handler. There is no code path that writes them otherwise.
- **Telemetry is strip-first.** PII stripping runs before the event is persisted locally, not just before forwarding. Even a Signal API outage does not cause PII to linger in the local DB.
