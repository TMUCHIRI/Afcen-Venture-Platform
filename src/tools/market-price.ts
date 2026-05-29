// src/tools/market-price.ts
//
// Tool: get_market_price
// Fetches the current price band for a commodity in a given market.
// Handles API errors gracefully — a missing price doesn't crash the agent.

import axios from 'axios';
import { z } from 'zod';
import { runTool, ToolResponse } from './types';
import { MarketData } from '../llm/types';

const SIGNAL_API = process.env.SIGNAL_API_URL ?? 'http://localhost:3001';

// Input schema — validated before the HTTP call is made
const InputSchema = z.object({
  commodity: z.string().min(1, 'commodity is required'),
  market: z.string().min(1, 'market is required'),
});

// Response schema — what we expect back from the Signal API
const ResponseSchema = z.object({
  commodity: z.string(),
  market: z.string(),
  unit: z.string(),
  currency: z.string(),
  low: z.number(),
  median: z.number(),
  high: z.number(),
  trend_7d: z.string(),
  confidence: z.number(),
  as_of: z.string(),
});

export async function getMarketPrice(
  commodity: string,
  market: string
): Promise<ToolResponse<MarketData>> {
  // Validate inputs before calling the API
  const parsed = InputSchema.safeParse({ commodity, market });
  if (!parsed.success) {
    return {
      ok: false,
      error: `Invalid inputs: ${parsed.error.message}`,
      toolName: 'get_market_price',
      durationMs: 0,
    };
  }

  return runTool<MarketData>('get_market_price', async () => {
    const { data } = await axios.get(`${SIGNAL_API}/v1/market-prices`, {
      params: { commodity, market },
      timeout: 5000,
    });

    // Validate the API response shape
    const validated = ResponseSchema.parse(data);
    return {
      low: validated.low,
      median: validated.median,
      high: validated.high,
      trend7d: validated.trend_7d,
      confidence: validated.confidence,
      currency: validated.currency,
      unit: validated.unit,
      asOf: validated.as_of,
    };
  });
}
