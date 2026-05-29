// src/agents/pricing-agent.ts
//
// The Pricing Agent.
// Responsibilities:
//   1. Call the three Signal API tools (market price, demand, weather)
//   2. Handle failures gracefully — degrade, never crash
//   3. Pass gathered data to the LLM for reasoning
//   4. Return a PROPOSAL; never commit without human approval
//   5. Log the full agent run for audit (inputs → tool calls → output)

import { db } from '../db/client';
import { llm } from '../llm/stub';
import { getMarketPrice } from '../tools/market-price';
import { getDemandSignals } from '../tools/demand-signals';
import { getWeather } from '../tools/weather';
import { DemandSignal, MarketData, WeatherData } from '../llm/types';
import { ToolResponse } from '../tools/types';

export interface PricingInput {
  ventureId: string;
  commodity: string;
  location: string;
  quantity: number;
  quantityUnit: string;
}

export interface PricingProposal {
  approvalId: string;
  recommendedLow: number;
  recommendedHigh: number;
  currency: string;
  reasoning: string;
  confidenceNote?: string;
  dataQuality: 'good' | 'partial' | 'poor';
}

const FALLBACK_MARKET_DATA: MarketData = {
  low: 0, median: 0, high: 0,
  trend7d: 'unknown', confidence: 0,
  currency: 'GHS', unit: 'unit',
  asOf: new Date().toISOString().split('T')[0],
};

export async function runPricingAgent(input: PricingInput): Promise<PricingProposal> {
  const start = Date.now();
  const toolCallLog: object[] = [];

  // ── Step 1: Gather market intelligence (all calls run in parallel) ──────
  const [marketResult, demandResult, weatherResult] = await Promise.all([
    getMarketPrice(input.commodity, input.location),
    getDemandSignals(input.commodity, input.location),
    getWeather(input.location),
  ]);

  toolCallLog.push(
    { tool: 'get_market_price', result: marketResult },
    { tool: 'get_demand_signals', result: demandResult },
    { tool: 'get_weather', result: weatherResult },
  );

  // ── Step 2: Assess data quality ────────────────────────────────────────
  const hasMarket = marketResult.ok;
  const hasDemand = demandResult.ok;
  const hasWeather = weatherResult.ok;
  const dataQuality: PricingProposal['dataQuality'] =
    hasMarket && hasDemand && hasWeather ? 'good'
    : hasMarket ? 'partial'
    : 'poor';

  // ── Step 3: Resolve usable data with safe fallbacks ────────────────────
  const marketData: MarketData = hasMarket
    ? (marketResult as ToolResponse<MarketData> & { ok: true }).data
    : FALLBACK_MARKET_DATA;

  const demandSignals: DemandSignal[] = hasDemand
    ? (demandResult as ToolResponse<DemandSignal[]> & { ok: true }).data
    : [];

  const weather: WeatherData = hasWeather
    ? (weatherResult as ToolResponse<WeatherData> & { ok: true }).data
    : { next_3d: 'unknown', risk: 'unknown' };

  // ── Step 4: LLM reasons over gathered data ─────────────────────────────
  const llmResult = await llm.generatePriceReason({
    commodity: input.commodity,
    location: input.location,
    quantity: input.quantity,
    quantityUnit: input.quantityUnit,
    marketData,
    demandSignals,
    weather,
  });

  // ── Step 5: Handle poor data quality ──────────────────────────────────
  const finalReasoning =
    dataQuality === 'poor'
      ? `I could not retrieve reliable market data for ${input.commodity} in ${input.location}. ` +
        `Please check with local traders or try again later before setting a price.`
      : llmResult.reasoning;

  const finalLow = dataQuality === 'poor' ? 0 : llmResult.recommendedLow;
  const finalHigh = dataQuality === 'poor' ? 0 : llmResult.recommendedHigh;

  // ── Step 6: Persist approval record (status = pending) ─────────────────
  const approvalPayload = {
    recommendedLow: finalLow,
    recommendedHigh: finalHigh,
    currency: marketData.currency,
    reasoning: finalReasoning,
    confidenceNote: llmResult.confidenceNote,
    dataQuality,
    marketSnapshot: hasMarket ? marketData : null,
    demandSnapshot: demandSignals,
    weatherSnapshot: weather,
  };

  const approval = await db.createApproval({
    venture_id: input.ventureId,
    type: 'price_proposal',
    payload: JSON.stringify(approvalPayload),
  });

  // ── Step 7: Log agent run for audit trail ─────────────────────────────
  await db.createAgentRun({
    venture_id: input.ventureId,
    inputs: JSON.stringify(input),
    tool_calls: JSON.stringify(toolCallLog),
    output: JSON.stringify(approvalPayload),
    duration_ms: Date.now() - start,
  });

  return {
    approvalId: approval.id,
    recommendedLow: finalLow,
    recommendedHigh: finalHigh,
    currency: marketData.currency,
    reasoning: finalReasoning,
    confidenceNote: llmResult.confidenceNote,
    dataQuality,
  };
}
