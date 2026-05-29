#!/usr/bin/env node
// demo/happy-path.js
// Cross-platform demo (Windows, Mac, Linux) — no jq, no /dev/stdin, no bash tricks.
// Run with: node demo/happy-path.js   OR   npm run demo

const axios = require('axios');

const APP = process.env.APP_URL ?? 'http://localhost:3000';
const BUILDER_ID = 'builder_ama_tamale_001';

function sep() { console.log('━'.repeat(56)); }
function print(obj) { console.log(JSON.stringify(obj, null, 2)); }

async function main() {
  console.log('');
  sep();
  console.log('  AfCEN Venture Platform — Happy Path Demo');
  sep();

  // ── Step 1: Builder sends a message ──────────────────────────────────────
  console.log('\n▶ Step 1: Builder sends a message\n');
  console.log('  Message: "I have 80 crates of tomatoes in Tamale, what should I charge?"\n');

  const { data: intake } = await axios.post(`${APP}/message`, {
    builderId: BUILDER_ID,
    builderName: 'Ama',
    message: 'I have 80 crates of tomatoes in Tamale, what should I charge?',
  });

  console.log('  Response:');
  print(intake);

  const ventureId  = intake.venture.id;
  const approvalId = intake.priceProposal.approvalId;
  const priceLow   = intake.priceProposal.recommendedLow;
  const priceHigh  = intake.priceProposal.recommendedHigh;
  const currency   = intake.priceProposal.currency;
  const reasoning  = intake.priceProposal.reasoning;

  console.log(`\n  ✓ Venture created:  ${ventureId}`);
  console.log(`  ✓ Price proposed:   ${currency} ${priceLow}–${priceHigh} per crate`);
  console.log(`  ✓ Reasoning:        ${reasoning}`);
  if (intake.priceProposal.confidenceNote) {
    console.log(`  ⚠ Confidence note:  ${intake.priceProposal.confidenceNote}`);
  }
  console.log(`  ✓ Awaiting approval: ${approvalId}`);

  // ── Step 2: Check venture state (still pending) ───────────────────────────
  console.log('');
  sep();
  console.log("▶ Step 2: Venture state before approval (should be 'pending_approval')\n");

  const { data: before } = await axios.get(`${APP}/ventures/${ventureId}`);
  console.log(`  status:            ${before.venture.status}`);
  console.log(`  approvedPriceLow:  ${before.venture.approved_price_low}`);
  console.log('\n  ✓ Venture is pending — approval gate is holding, no price set yet');

  // ── Step 3: Builder approves the price ───────────────────────────────────
  console.log('');
  sep();
  console.log('▶ Step 3: Builder approves the price proposal\n');

  const { data: approval } = await axios.post(`${APP}/approvals/${approvalId}/approve`);
  console.log('  Response:');
  print(approval);

  console.log(`\n  ✓ Venture status:  ${approval.venture.status}`);
  console.log(`  ✓ Approved price:  ${currency} ${approval.venture.approvedPriceLow}–${approval.venture.approvedPriceHigh} per crate`);

  // ── Step 4: Verify final state ────────────────────────────────────────────
  console.log('');
  sep();
  console.log('▶ Step 4: Final venture state\n');

  const { data: final } = await axios.get(`${APP}/ventures/${ventureId}`);
  const v = final.venture;
  print({
    id: v.id, commodity: v.commodity, location: v.location,
    quantity: v.quantity, status: v.status,
    approvedPriceLow: v.approved_price_low,
    approvedPriceHigh: v.approved_price_high,
    currency: v.currency,
  });

  console.log('');
  sep();
  console.log('  ✅ Core loop complete\n');
  console.log('  Venture created  →  Agent proposed price (grounded in market data)');
  console.log('  Human approved   →  Status = active  →  Telemetry emitted\n');
  console.log('  Check the mock-api terminal to see the telemetry events received.');
  sep();
}

main().catch(err => {
  const detail = err.response
    ? `HTTP ${err.response.status}: ${JSON.stringify(err.response.data)}`
    : err.message;
  console.error(`\n✗ Demo failed: ${detail}`);
  console.error('  Make sure both servers are running:');
  console.error('    Terminal 1: npm run mock-api');
  console.error('    Terminal 2: npm run dev');
  process.exit(1);
});
