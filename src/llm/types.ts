// src/llm/types.ts
//
// This interface is the boundary between our business logic and the LLM.
// The stub implements it deterministically. A real provider (Anthropic, OpenAI)
// would implement the same interface — swap without touching anything else.

export interface LLMClient {
  /**
   * Given a free-text builder message, classify intent and extract a
   * structured profile. If the message is too vague, signal that one
   * clarifying question should be asked.
   */
  classifyIntent(message: string): Promise<IntentResult>;

  /**
   * Given market data and venture context, produce a price recommendation
   * with plain-English reasoning the builder can understand.
   */
  generatePriceReason(input: PriceReasonInput): Promise<PriceReasonResult>;
}

// ─── Intent classification ────────────────────────────────────────────────────

export type VentureIntent =
  | 'sell_produce'      // Farmer/producer wants to sell something
  | 'aggregate_supply'  // Aggregator buying from many smallholders
  | 'offer_service'     // Service business (repair, delivery, etc.)
  | 'get_advice'        // Just asking a question, no venture yet
  | 'unknown';          // Cannot determine — ask a clarifying question

export interface IntentResult {
  intent: VentureIntent;
  commodity?: string;
  location?: string;
  quantity?: number;
  quantityUnit?: string;
  /** True when the message is too vague to create a venture confidently */
  needsClarification: boolean;
  clarificationQuestion?: string;
}

// ─── Price reasoning ─────────────────────────────────────────────────────────

export interface MarketData {
  low: number;
  median: number;
  high: number;
  trend7d: string;
  confidence: number;   // 0–1; agent must flag when this is low
  currency: string;
  unit: string;
  asOf: string;
}

export interface DemandSignal {
  buyer_type: string;
  qty_crates: number;
  region: string;
}

export interface WeatherData {
  next_3d: string;
  risk: string;
}

export interface PriceReasonInput {
  commodity: string;
  location: string;
  quantity: number;
  quantityUnit: string;
  marketData: MarketData;
  demandSignals: DemandSignal[];
  weather: WeatherData;
}

export interface PriceReasonResult {
  recommendedLow: number;
  recommendedHigh: number;
  /** One sentence a builder would understand — why this price, not financial jargon */
  reasoning: string;
  /**
   * If data confidence is below threshold, include a note so the builder
   * knows the recommendation carries uncertainty. Trust by design.
   */
  confidenceNote?: string;
}
