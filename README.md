# AfCEN Venture Platform — Assessment Slice

A working backend slice of an agentic venture operating platform for African builders.

**CORE items completed:** Conversational intake · Venture persistence · Governed pricing agent · Human-in-the-loop approval · Anonymised telemetry

**STRETCH items completed:** Clean tool abstraction layer with per-tool validation · Safety/confidence handling (low-confidence data surfaced to builder, weather risk degrades price band) · Observability via AgentRun audit log

---

## Quick start (two terminals)

**Prerequisites:** Node.js 18+, npm

```bash
git clone <repo-url>
cd afcen-venture-platform
npm install
cp .env.example .env     # or the .env file is already included
```

**Terminal 1 — Mock Signal API** (fake AfCEN market data server):
```bash
npm run mock-api
# Listening on port 3001
```

**Terminal 2 — Venture Platform**:
```bash
npm run dev
# Listening on port 3000
```

**Terminal 3 — Run the demo**:
```bash
npm run demo
```

---

## Demo flow (manual curl)

### Step 1 — Builder sends a message
```bash
curl -s -X POST http://localhost:3000/message \
  -H "Content-Type: application/json" \
  -d '{
    "builderId": "builder_ama_001",
    "builderName": "Ama",
    "message": "I have 80 crates of tomatoes in Tamale, what should I charge?"
  }' | jq .
```

**What happens:**
- LLM stub classifies intent → `sell_produce`, commodity=`tomato`, location=`tamale`, qty=80
- Venture is created in SQLite, status=`pending_approval`
- Pricing agent calls mock Signal API (market prices, demand signals, weather)
- LLM reasons over data → proposes GHS 45–52/crate with plain-English explanation
- Telemetry event `venture_created` emitted (no PII)
- Returns: venture ID + **pending** price proposal + approval ID

### Step 2 — Check venture state (approval gate holding)
```bash
curl -s http://localhost:3000/ventures/<venture-id> | jq '.venture | {status, approvedPriceLow, approvedPriceHigh}'
# status: "pending_approval", approvedPriceLow: null
```

### Step 3 — Builder approves
```bash
curl -s -X POST http://localhost:3000/approvals/<approval-id>/approve | jq .
```

**What happens:**
- Approval status → `approved`
- Venture status → `active`, price fields populated
- Telemetry event `price_approved` emitted with anonymised band `[45, 52]`

### Step 4 — Verify state changed
```bash
curl -s http://localhost:3000/ventures/<venture-id> | jq '.venture | {status, approvedPriceLow, approvedPriceHigh}'
# status: "active", approvedPriceLow: 45, approvedPriceHigh: 52
```

### Reject instead of approve
```bash
curl -s -X POST http://localhost:3000/approvals/<approval-id>/reject | jq .
# Venture stays in pricing_rejected — no price is ever set
```

---

## Run tests

```bash
npm test
# 17 tests: LLM stub (happy path + edge cases), E2E core loop, PII guard
```

---

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | Main app port |
| `SIGNAL_API_PORT` | `3001` | Mock Signal API port |
| `SIGNAL_API_URL` | `http://localhost:3001` | Where the main app finds the Signal API |
| `DATABASE_PATH` | `./dev.db` | SQLite file path |
| `NODE_ENV` | `development` | Environment |

No external API keys are required. The LLM is a deterministic stub.

---

## Project structure

```
src/
  llm/
    types.ts          — LLMClient interface (swap stub for real provider here)
    stub.ts           — Deterministic stub: pattern-matching + arithmetic over real data
  db/
    client.ts         — sql.js SQLite abstraction (survives restarts, zero setup)
  tools/
    types.ts          — ToolResult/ToolError types + runTool wrapper
    market-price.ts   — get_market_price tool (validates input, handles 404)
    demand-signals.ts — get_demand_signals tool
    weather.ts        — get_weather tool
  agents/
    pricing-agent.ts  — Orchestrates tools → LLM → approval record
  telemetry/
    emitter.ts        — PII stripping + local persist + Signal API forward
  routes/
    intake.ts         — POST /message, GET /ventures
    approvals.ts      — POST /approvals/:id/approve|reject
  mock-signal-api/
    server.ts         — Fake AfCEN Signal API on port 3001
  __tests__/
    llm-stub.test.ts  — 16 unit tests (happy path + tricky inputs)
    e2e.test.ts       — Full CORE loop integration test
demo/
  happy-path.sh       — Scripted demo of the canonical scenario
```

---

## Replacing the LLM stub

The stub implements the `LLMClient` interface in `src/llm/types.ts`. To switch to a real provider:

```typescript
// src/llm/anthropic.ts
import Anthropic from '@anthropic-ai/sdk';
import { LLMClient, IntentResult, PriceReasonInput, PriceReasonResult } from './types';

export class AnthropicClient implements LLMClient {
  async classifyIntent(message: string): Promise<IntentResult> { /* ... */ }
  async generatePriceReason(input: PriceReasonInput): Promise<PriceReasonResult> { /* ... */ }
}
```

Then in `src/llm/stub.ts`, change the export:
```typescript
export const llm: LLMClient = new AnthropicClient();
```

No other files change. The interface is the boundary.
