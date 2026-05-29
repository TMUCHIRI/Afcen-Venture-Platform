#!/usr/bin/env bash
# demo/happy-path.sh — uses Node.js for JSON parsing (no jq required)

set -euo pipefail

APP="http://localhost:3000"
BUILDER_ID="builder_ama_tamale_001"

# Helper: parse a JSON field using Node.js
json() { node -e "process.stdout.write(String(JSON.parse(require('fs').readFileSync('/dev/stdin','utf8'))$1))"; }

echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "  AfCEN Venture Platform — Happy Path Demo"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo ""

# ── Step 1: Builder sends a message ──────────────────────────────────────────
echo "▶ Step 1: Builder sends a message"
echo ""
echo "  Message: \"I have 80 crates of tomatoes in Tamale, what should I charge?\""
echo ""

INTAKE_RESPONSE=$(curl -s -X POST "$APP/message" \
  -H "Content-Type: application/json" \
  -d "{
    \"builderId\": \"$BUILDER_ID\",
    \"builderName\": \"Ama\",
    \"message\": \"I have 80 crates of tomatoes in Tamale, what should I charge?\"
  }")

echo "  Response:"
echo "$INTAKE_RESPONSE" | node -e "
const d = JSON.parse(require('fs').readFileSync('/dev/stdin','utf8'));
console.log(JSON.stringify(d, null, 2));
"

VENTURE_ID=$(echo "$INTAKE_RESPONSE"   | json '.venture.id')
APPROVAL_ID=$(echo "$INTAKE_RESPONSE"  | json '.priceProposal.approvalId')
PRICE_LOW=$(echo "$INTAKE_RESPONSE"    | json '.priceProposal.recommendedLow')
PRICE_HIGH=$(echo "$INTAKE_RESPONSE"   | json '.priceProposal.recommendedHigh')
CURRENCY=$(echo "$INTAKE_RESPONSE"     | json '.priceProposal.currency')
REASONING=$(echo "$INTAKE_RESPONSE"    | json '.priceProposal.reasoning')

echo ""
echo "  ✓ Venture created: $VENTURE_ID"
echo "  ✓ Price proposed:  $CURRENCY $PRICE_LOW–$PRICE_HIGH per crate"
echo "  ✓ Reasoning:       $REASONING"
echo "  ✓ Awaiting human approval for: $APPROVAL_ID"

# ── Step 2: Check venture state (still pending) ───────────────────────────────
echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "▶ Step 2: Venture state before approval (should be 'pending_approval')"
echo ""

VENTURE_STATE=$(curl -s "$APP/ventures/$VENTURE_ID")
STATUS_BEFORE=$(echo "$VENTURE_STATE"    | json '.venture.status')
PRICE_BEFORE=$(echo "$VENTURE_STATE"     | json '.venture.approvedPriceLow')
echo "  status:            $STATUS_BEFORE"
echo "  approvedPriceLow:  $PRICE_BEFORE"
echo ""
echo "  ✓ Venture is pending — approval gate is holding, no price set yet"

# ── Step 3: Builder approves the price ───────────────────────────────────────
echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "▶ Step 3: Builder approves the price proposal"
echo ""

APPROVAL_RESPONSE=$(curl -s -X POST "$APP/approvals/$APPROVAL_ID/approve")
echo "  Response:"
echo "$APPROVAL_RESPONSE" | node -e "
const d = JSON.parse(require('fs').readFileSync('/dev/stdin','utf8'));
console.log(JSON.stringify(d, null, 2));
"

FINAL_STATUS=$(echo "$APPROVAL_RESPONSE"  | json '.venture.status')
FINAL_LOW=$(echo "$APPROVAL_RESPONSE"     | json '.venture.approvedPriceLow')
FINAL_HIGH=$(echo "$APPROVAL_RESPONSE"    | json '.venture.approvedPriceHigh')

echo ""
echo "  ✓ Venture status:  $FINAL_STATUS"
echo "  ✓ Approved price:  $CURRENCY $FINAL_LOW–$FINAL_HIGH per crate"

# ── Step 4: Verify final state ────────────────────────────────────────────────
echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "▶ Step 4: Final venture state"
echo ""

FINAL_VENTURE=$(curl -s "$APP/ventures/$VENTURE_ID")
echo "$FINAL_VENTURE" | node -e "
const d = JSON.parse(require('fs').readFileSync('/dev/stdin','utf8')).venture;
const fields = { id: d.id, commodity: d.commodity, location: d.location,
  quantity: d.quantity, status: d.status,
  approvedPriceLow: d.approved_price_low, approvedPriceHigh: d.approved_price_high,
  currency: d.currency };
console.log(JSON.stringify(fields, null, 2));
"

echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "  ✅ Core loop complete"
echo ""
echo "  Venture created  →  Agent proposed price (grounded in market data)"
echo "  Human approved   →  Status = active  →  Telemetry emitted"
echo ""
echo "  Check the mock-api terminal to see the telemetry events received."
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
