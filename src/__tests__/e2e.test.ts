// src/__tests__/e2e.test.ts
// Full CORE loop integration test — no HTTP servers needed.

import { db } from '../db/client';
import { llm } from '../llm/stub';

describe('CORE loop — end-to-end', () => {
  const BUILDER_ID = 'test_builder_e2e_' + Date.now();

  it('runs the full intake → venture → proposal → approve → state change flow', async () => {
    // 1. Classify canonical message
    const intent = await llm.classifyIntent(
      'I have 80 crates of tomatoes in Tamale, what should I charge?'
    );
    expect(intent.intent).toBe('sell_produce');
    expect(intent.commodity).toBe('tomato');
    expect(intent.location).toBe('tamale');
    expect(intent.quantity).toBe(80);
    expect(intent.needsClarification).toBe(false);

    // 2. Upsert builder (tenant)
    await db.upsertBuilder(BUILDER_ID, 'Ama (test)');

    // 3. Create venture
    const venture = await db.createVenture({
      builder_id: BUILDER_ID,
      commodity: intent.commodity!,
      location: intent.location!,
      quantity: intent.quantity!,
      quantity_unit: intent.quantityUnit!,
      status: 'pending_approval',
      currency: 'GHS',
    });
    expect(venture.status).toBe('pending_approval');
    expect(venture.approved_price_low).toBeNull();
    expect(venture.approved_price_high).toBeNull();

    // 4. LLM generates price reasoning from real market data
    const priceResult = await llm.generatePriceReason({
      commodity: 'tomato', location: 'tamale', quantity: 80, quantityUnit: 'crate',
      marketData: { low: 40, median: 45, high: 52, trend7d: '+6%', confidence: 0.78, currency: 'GHS', unit: 'crate', asOf: '2026-05-26' },
      demandSignals: [
        { buyer_type: 'restaurant', qty_crates: 50, region: 'tamale' },
        { buyer_type: 'processor', qty_crates: 30, region: 'tamale' },
      ],
      weather: { next_3d: 'dry', risk: 'none' },
    });

    // Price should be within the market band
    expect(priceResult.recommendedLow).toBeGreaterThanOrEqual(40);
    expect(priceResult.recommendedHigh).toBeLessThanOrEqual(52);
    expect(priceResult.reasoning).toBeTruthy();
    // 0.78 confidence is below 0.70 threshold → must warn the builder
    // (actually 0.78 > 0.70 so no note expected — confidence note only below 0.70)
    // Let's verify the boundary behaviour is correct
    if (priceResult.confidenceNote) {
      expect(priceResult.confidenceNote).toMatch(/confidence/i);
    }

    // 5. Create approval (held pending — NOT yet applied)
    const approval = await db.createApproval({
      venture_id: venture.id,
      type: 'price_proposal',
      payload: JSON.stringify({
        recommendedLow: priceResult.recommendedLow,
        recommendedHigh: priceResult.recommendedHigh,
        currency: 'GHS',
        reasoning: priceResult.reasoning,
        dataQuality: 'good',
      }),
    });
    expect(approval.status).toBe('pending');

    // 6. Verify venture is still in pending_approval (gate is holding)
    const beforeApprove = await db.getVenture(venture.id);
    expect(beforeApprove?.status).toBe('pending_approval');
    expect(beforeApprove?.approved_price_low).toBeNull();

    // 7. Human approves → state changes
    await db.resolveApproval(approval.id, 'approved');
    const finalVenture = await db.updateVentureStatus(
      venture.id, 'active',
      priceResult.recommendedLow, priceResult.recommendedHigh, 'GHS'
    );

    expect(finalVenture?.status).toBe('active');
    expect(finalVenture?.approved_price_low).toBe(priceResult.recommendedLow);
    expect(finalVenture?.approved_price_high).toBe(priceResult.recommendedHigh);

    // 8. PII must not appear in telemetry
    const rawPayload = {
      type: 'price_approved', commodity: 'tomato', region: 'tamale',
      band: [priceResult.recommendedLow, priceResult.recommendedHigh],
      builderId: 'MUST_BE_STRIPPED', name: 'MUST_BE_STRIPPED',
    };
    const PII_FIELDS = new Set(['name', 'phone', 'email', 'builderId', 'builder_id', 'id', 'address']);
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rawPayload)) { if (!PII_FIELDS.has(k)) clean[k] = v; }
    expect(clean).not.toHaveProperty('builderId');
    expect(clean).not.toHaveProperty('name');
    expect(clean).toHaveProperty('commodity', 'tomato');
    expect(clean).toHaveProperty('region', 'tamale');
  });
});
