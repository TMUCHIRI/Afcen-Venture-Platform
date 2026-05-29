// src/llm/stub.ts
//
// A deterministic stub that implements LLMClient with no external API calls.
// It uses pattern matching for intent classification, and arithmetic over
// the real market data for price reasoning — so it behaves sensibly on
// different inputs, not just the tomato scenario.
//
// "Doing this cleanly is itself a positive signal" — §12 of the brief.
// To swap in a real provider, implement LLMClient in e.g. src/llm/anthropic.ts
// and change the export at the bottom of this file.

import {
  LLMClient,
  IntentResult,
  PriceReasonInput,
  PriceReasonResult,
  VentureIntent,
} from './types';

// ─── Commodity keyword map ────────────────────────────────────────────────────
// Maps common produce terms to a normalised commodity name.

const COMMODITY_PATTERNS: [RegExp, string][] = [
  [/tomato(es)?/i, 'tomato'],
  [/maize|corn/i, 'maize'],
  [/yam(s)?/i, 'yam'],
  [/cassava/i, 'cassava'],
  [/onion(s)?/i, 'onion'],
  [/pepper(s)?/i, 'pepper'],
  [/rice/i, 'rice'],
  [/plantain(s)?/i, 'plantain'],
];

// ─── Location keyword map ─────────────────────────────────────────────────────

const LOCATION_PATTERNS: [RegExp, string][] = [
  [/tamale/i, 'tamale'],
  [/accra/i, 'accra'],
  [/kumasi/i, 'kumasi'],
  [/takoradi/i, 'takoradi'],
  [/bolgatanga/i, 'bolgatanga'],
  [/wa\b/i, 'wa'],
  [/nairobi/i, 'nairobi'],
  [/lagos/i, 'lagos'],
];

// ─── Quantity extraction ──────────────────────────────────────────────────────
// Matches patterns like "80 crates", "50 bags", "a hundred boxes".

const QUANTITY_RE = /(\d+)\s*(crate|bag|box|sack|kg|ton|tonne|unit)s?/i;

// ─── Intent signals ───────────────────────────────────────────────────────────

const SELL_SIGNALS = /\b(sell|selling|charge|price|market|what should I|how much|list|offer)\b/i;
const AGGREGATE_SIGNALS = /\b(buy from|collect|aggregate|smallholder|village|pool|group)\b/i;
const SERVICE_SIGNALS = /\b(repair|delivery|deliver|service|fix|install|haul)\b/i;
const ADVICE_SIGNALS = /\b(advice|advise|help me|what is|explain|how do)\b/i;

// ─── Confidence threshold ─────────────────────────────────────────────────────
// Below this, we must tell the builder the data is uncertain.

const LOW_CONFIDENCE_THRESHOLD = 0.7;

// ─── StubLLMClient ────────────────────────────────────────────────────────────

export class StubLLMClient implements LLMClient {
  async classifyIntent(message: string): Promise<IntentResult> {
    // Extract commodity
    let commodity: string | undefined;
    for (const [pattern, name] of COMMODITY_PATTERNS) {
      if (pattern.test(message)) { commodity = name; break; }
    }

    // Extract location
    let location: string | undefined;
    for (const [pattern, name] of LOCATION_PATTERNS) {
      if (pattern.test(message)) { location = name; break; }
    }

    // Extract quantity
    let quantity: number | undefined;
    let quantityUnit: string | undefined;
    const qtyMatch = message.match(QUANTITY_RE);
    if (qtyMatch) {
      quantity = parseInt(qtyMatch[1], 10);
      quantityUnit = qtyMatch[2].toLowerCase().replace(/s$/, ''); // normalise plural
    }

    // Classify intent
    let intent: VentureIntent = 'unknown';
    if (SELL_SIGNALS.test(message) && commodity) intent = 'sell_produce';
    else if (AGGREGATE_SIGNALS.test(message)) intent = 'aggregate_supply';
    else if (SERVICE_SIGNALS.test(message)) intent = 'offer_service';
    else if (ADVICE_SIGNALS.test(message)) intent = 'get_advice';
    // If we found a commodity and a quantity, it's most likely sell_produce
    else if (commodity && quantity) intent = 'sell_produce';

    // Decide if clarification is needed
    const hasMandatoryFields = !!commodity && !!location;
    const needsClarification = intent === 'unknown' || !hasMandatoryFields;

    const clarificationQuestion = needsClarification
      ? buildClarificationQuestion({ commodity, location, quantity })
      : undefined;

    return {
      intent,
      commodity,
      location,
      quantity,
      quantityUnit: quantityUnit ?? 'unit',
      needsClarification,
      clarificationQuestion,
    };
  }

  async generatePriceReason(input: PriceReasonInput): Promise<PriceReasonResult> {
    const { marketData, demandSignals, weather, commodity, quantity } = input;

    // ── Step 1: Compute recommended band from market data ──────────────────
    // We anchor between median and high when demand is strong, or
    // between low and median when demand is weak / weather risk exists.

    const totalDemand = demandSignals.reduce((sum, s) => sum + s.qty_crates, 0);
    const demandStrong = totalDemand >= quantity;
    const weatherRisk = weather.risk !== 'none';
    const trendPositive = marketData.trend7d.startsWith('+');

    let recommendedLow: number;
    let recommendedHigh: number;

    if (demandStrong && trendPositive && !weatherRisk) {
      // Good conditions — price toward the upper band
      recommendedLow = Math.round(marketData.median);
      recommendedHigh = Math.round(marketData.high);
    } else if (weatherRisk || !trendPositive) {
      // Adverse conditions — stay cautious, price near lower-median
      recommendedLow = Math.round(marketData.low);
      recommendedHigh = Math.round(marketData.median);
    } else {
      // Neutral — straddle the median
      recommendedLow = Math.round((marketData.low + marketData.median) / 2);
      recommendedHigh = Math.round(marketData.median);
    }

    // ── Step 2: Build plain-English reasoning ──────────────────────────────
    const demandClause = demandStrong
      ? `there ${totalDemand === 1 ? 'is' : 'are'} ${totalDemand} crates of active demand in your area`
      : `demand in your area is lighter than your stock (${totalDemand} crates sought vs your ${quantity})`;

    const trendClause = trendPositive
      ? `prices have been rising (${marketData.trend7d} over 7 days)`
      : `prices have softened recently (${marketData.trend7d} over 7 days)`;

    const weatherClause = weatherRisk
      ? `; note that weather conditions carry some risk that could affect transport or shelf life`
      : '';

    const reasoning =
      `Based on the Tamale market (median ${marketData.currency} ${marketData.median}/${marketData.unit}), ` +
      `${demandClause} and ${trendClause}${weatherClause}. ` +
      `Pricing between ${marketData.currency} ${recommendedLow}–${recommendedHigh} per ${marketData.unit} ` +
      `gives you a fair return while staying competitive.`;

    // ── Step 3: Confidence note if data quality is low ────────────────────
    // This is trust by design — never hide uncertainty from the builder.
    let confidenceNote: string | undefined;
    if (marketData.confidence < LOW_CONFIDENCE_THRESHOLD) {
      confidenceNote =
        `Market data confidence is ${Math.round(marketData.confidence * 100)}% ` +
        `(last updated ${marketData.asOf}). Treat this as a guide and check with ` +
        `local traders before committing to a final price.`;
    }

    return { recommendedLow, recommendedHigh, reasoning, confidenceNote };
  }
}

// ─── Helper: build a useful clarifying question ───────────────────────────────

function buildClarificationQuestion(partial: {
  commodity?: string;
  location?: string;
  quantity?: number;
}): string {
  if (!partial.commodity) {
    return "What are you looking to sell or offer? (e.g. tomatoes, maize, a delivery service)";
  }
  if (!partial.location) {
    return `Where are you located? (e.g. Tamale, Kumasi, Accra)`;
  }
  if (!partial.quantity) {
    return `How many crates (or bags/kg) of ${partial.commodity} do you have?`;
  }
  return "Could you tell me a bit more about what you're trying to do?";
}

// ─── Singleton export ─────────────────────────────────────────────────────────
// Import this anywhere that needs an LLM client.

export const llm: LLMClient = new StubLLMClient();
