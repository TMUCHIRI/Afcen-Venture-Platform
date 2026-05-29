// src/tools/demand-signals.ts
//
// Tool: get_demand_signals
// Returns active buyer demand for a commodity in a region.
// An empty array is a valid response (no active buyers found).

import axios from 'axios';
import { z } from 'zod';
import { runTool, ToolResponse } from './types';
import { DemandSignal } from '../llm/types';

const SIGNAL_API = process.env.SIGNAL_API_URL ?? 'http://localhost:3001';

const InputSchema = z.object({
  commodity: z.string().min(1),
  region: z.string().min(1),
});

const ResponseSchema = z.array(
  z.object({
    buyer_type: z.string(),
    qty_crates: z.number(),
    region: z.string(),
  })
);

export async function getDemandSignals(
  commodity: string,
  region: string
): Promise<ToolResponse<DemandSignal[]>> {
  const parsed = InputSchema.safeParse({ commodity, region });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.message, toolName: 'get_demand_signals', durationMs: 0 };
  }

  return runTool<DemandSignal[]>('get_demand_signals', async () => {
    const { data } = await axios.get(`${SIGNAL_API}/v1/demand-signals`, {
      params: { commodity, region },
      timeout: 5000,
    });
    return ResponseSchema.parse(data);
  });
}
