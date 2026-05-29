// src/mock-signal-api/server.ts
//
// Implements the four AfCEN Signal API endpoints defined in §9 of the brief.
// Runs on port 3001, separate from the main app (port 3000).
//
// In production these would be real AfCEN data services. Here they are
// hardcoded fixtures wrapped in a tiny Express server. The main app calls
// them over HTTP exactly as it would call the real API — the interface is
// identical.
//
// Deliberate flaw per §9: confidence is 0.78 (not 1.0) and data has a
// staleness date. Our agent is expected to surface this to the builder.

import express from 'express';

const app = express();
app.use(express.json());

const PORT = process.env.SIGNAL_API_PORT ?? 3001;

// ─── Fixtures ─────────────────────────────────────────────────────────────────

type MarketKey = string; // `${commodity}:${market}`
const MARKET_PRICES: Record<MarketKey, object> = {
  'tomato:tamale': {
    commodity: 'tomato',
    market: 'tamale',
    unit: 'crate',
    currency: 'GHS',
    low: 40,
    median: 45,
    high: 52,
    trend_7d: '+6%',
    confidence: 0.78,
    as_of: '2026-05-26',
  },
  'maize:tamale': {
    commodity: 'maize',
    market: 'tamale',
    unit: 'bag',
    currency: 'GHS',
    low: 120,
    median: 135,
    high: 150,
    trend_7d: '-2%',
    confidence: 0.85,
    as_of: '2026-05-26',
  },
  'yam:tamale': {
    commodity: 'yam',
    market: 'tamale',
    unit: 'tuber',
    currency: 'GHS',
    low: 8,
    median: 10,
    high: 13,
    trend_7d: '+1%',
    confidence: 0.72,
    as_of: '2026-05-25',
  },
};

type DemandKey = string; // `${commodity}:${region}`
const DEMAND_SIGNALS: Record<DemandKey, object[]> = {
  'tomato:tamale': [
    { buyer_type: 'restaurant', qty_crates: 50, region: 'tamale' },
    { buyer_type: 'processor',  qty_crates: 30, region: 'tamale' },
  ],
  'maize:tamale': [
    { buyer_type: 'flour_mill', qty_crates: 200, region: 'tamale' },
  ],
  'yam:tamale': [
    { buyer_type: 'retailer', qty_crates: 20, region: 'tamale' },
  ],
};

const WEATHER: Record<string, object> = {
  tamale: { location: 'tamale', next_3d: 'dry', risk: 'none' },
  accra:  { location: 'accra',  next_3d: 'partly cloudy', risk: 'none' },
  kumasi: { location: 'kumasi', next_3d: 'rain expected', risk: 'transport_delay' },
};

// ─── Routes ───────────────────────────────────────────────────────────────────

// GET /v1/market-prices?commodity=tomato&market=tamale
app.get('/v1/market-prices', (req, res) => {
  const { commodity, market } = req.query as Record<string, string>;
  if (!commodity || !market) {
    res.status(400).json({ error: 'commodity and market are required' });
    return;
  }
  const key: MarketKey = `${commodity.toLowerCase()}:${market.toLowerCase()}`;
  const data = MARKET_PRICES[key];
  if (!data) {
    // Return a sparse response — our agent must handle missing data
    res.status(404).json({ error: 'no price data for this commodity/market combination' });
    return;
  }
  res.json(data);
});

// GET /v1/demand-signals?commodity=tomato&region=tamale
app.get('/v1/demand-signals', (req, res) => {
  const { commodity, region } = req.query as Record<string, string>;
  if (!commodity || !region) {
    res.status(400).json({ error: 'commodity and region are required' });
    return;
  }
  const key: DemandKey = `${commodity.toLowerCase()}:${region.toLowerCase()}`;
  const data = DEMAND_SIGNALS[key] ?? [];
  res.json(data);
});

// GET /v1/weather?location=tamale
app.get('/v1/weather', (req, res) => {
  const { location } = req.query as Record<string, string>;
  if (!location) {
    res.status(400).json({ error: 'location is required' });
    return;
  }
  const data = WEATHER[location.toLowerCase()];
  if (!data) {
    // Graceful degradation — return a neutral forecast rather than crashing
    res.json({ location, next_3d: 'unknown', risk: 'unknown' });
    return;
  }
  res.json(data);
});

// POST /v1/ingest — telemetry sink
// Returns 202 Accepted. Logs the event to stdout for demo visibility.
app.post('/v1/ingest', (req, res) => {
  const event = req.body;
  console.log('[Signal API] Telemetry received:', JSON.stringify(event));
  res.status(202).json({ status: 'accepted' });
});

// ─── Start ────────────────────────────────────────────────────────────────────

app.listen(PORT, () => {
  console.log(`[Signal API] Mock AfCEN Signal API listening on port ${PORT}`);
});

export default app;
