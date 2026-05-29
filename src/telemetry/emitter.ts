// src/telemetry/emitter.ts
// Telemetry rules (§6.3):
//   ✓ Emit on meaningful events: venture_created, price_approved, etc.
//   ✗ NEVER include: name, phone, email, precise identity
//
// Design:
//   - PII fields are stripped FIRST, before any write
//   - Local DB persist and Signal API forward are separated so a
//     network failure doesn't lose the local record
//   - Telemetry failures are always non-fatal (logged, never thrown)

import axios, { AxiosError } from 'axios';
import { db } from '../db/client';

const SIGNAL_API = process.env.SIGNAL_API_URL ?? 'http://localhost:3001';

const PII_FIELDS = new Set([
  'name', 'phone', 'email', 'builderId', 'builder_id',
  'ventureId', 'venture_id', 'approvalId', 'approval_id',
  'address', 'id',
]);

export type TelemetryEventType =
  | 'venture_created' | 'price_proposed'
  | 'price_approved'  | 'price_rejected'
  | 'order_created';

export interface TelemetryPayload {
  type: TelemetryEventType;
  commodity?: string;
  region?: string;
  band?: [number, number];
  quantityUnit?: string;
  quantity?: number;
  dataQuality?: string;
  ventureArchetype?: string;
  [key: string]: unknown;
}

/** Extract a meaningful message from any thrown value, including Axios errors */
function extractErrorMessage(err: unknown): string {
  if (err instanceof AxiosError) {
    // Connection refused / timeout / DNS failure
    if (err.code) return `${err.code} — ${err.message || 'no detail'} (url: ${err.config?.url ?? '?'})`;
    // Server returned a non-2xx status
    if (err.response) return `HTTP ${err.response.status} from ${err.config?.url ?? '?'}`;
    return err.message || 'unknown axios error';
  }
  if (err instanceof Error) return err.message || err.constructor.name;
  return String(err);
}

export async function emit(payload: TelemetryPayload): Promise<void> {
  // ── 1. Strip PII — always runs first, before any I/O ────────────────────
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (!PII_FIELDS.has(key)) clean[key] = value;
  }

  // ── 2. Persist locally — separate try so API failure doesn't lose this ──
  try {
    await db.createTelemetryEvent(payload.type, JSON.stringify(clean));
  } catch (err) {
    // Local DB failure is still non-fatal but worth a louder warning
    console.error(`[Telemetry] Local persist failed: ${extractErrorMessage(err)}`);
    return; // No point forwarding if we couldn't even save locally
  }

  // ── 3. Forward to Signal API — best-effort, failure is non-fatal ─────────
  try {
    await axios.post(`${SIGNAL_API}/v1/ingest`, clean, { timeout: 3000 });
    console.log(`[Telemetry] ✓ Emitted ${payload.type}:`, clean);
  } catch (err) {
    const detail = extractErrorMessage(err);
    // Distinguish "Signal API not running" from other failures
    const hint = detail.includes('ECONNREFUSED')
      ? ' (is the mock Signal API running? → npm run mock-api)'
      : '';
    console.warn(`[Telemetry] Signal API forward failed (non-fatal — event saved locally): ${detail}${hint}`);
  }
}
