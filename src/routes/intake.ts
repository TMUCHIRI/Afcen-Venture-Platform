// src/routes/intake.ts
// POST /message — conversational intake, venture creation, pricing agent

import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { db } from '../db/client';
import { llm } from '../llm/stub';
import { runPricingAgent } from '../agents/pricing-agent';
import { emit } from '../telemetry/emitter';

export const intakeRouter = Router();

const MessageSchema = z.object({
  builderId: z.string().min(1, 'builderId is required'),
  builderName: z.string().optional(),
  message: z.string().min(1, 'message is required'),
});

intakeRouter.post('/message', async (req: Request, res: Response): Promise<void> => {
  const parsed = MessageSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.flatten() }); return; }
  const { builderId, builderName, message } = parsed.data;

  // Upsert builder (tenant boundary)
  await db.upsertBuilder(builderId, builderName ?? 'Unknown Builder');

  // Classify intent
  const intent = await llm.classifyIntent(message);

  // Handle vague messages — ask one clarifying question
  if (intent.needsClarification) {
    res.json({ status: 'clarification_needed', question: intent.clarificationQuestion, partialIntent: intent });
    return;
  }

  // This slice handles sell_produce; other intents handled by future agents
  if (intent.intent !== 'sell_produce') {
    res.json({
      status: 'unsupported_intent',
      message: `Intent '${intent.intent}' is not yet handled. Describe something you want to sell.`,
      detectedIntent: intent,
    });
    return;
  }

  // Create and persist the Venture
  const venture = await db.createVenture({
    builder_id: builderId,
    commodity: intent.commodity!,
    location: intent.location!,
    quantity: intent.quantity ?? 0,
    quantity_unit: intent.quantityUnit ?? 'unit',
    status: 'pending_approval',
    currency: 'GHS',
  });

  // Telemetry — no PII
  await emit({
    type: 'venture_created',
    commodity: venture.commodity,
    region: venture.location,
    quantity: venture.quantity,
    quantityUnit: venture.quantity_unit,
    ventureArchetype: 'sell_produce',
  });

  // Run pricing agent — returns a PROPOSAL, not a committed action
  const proposal = await runPricingAgent({
    ventureId: venture.id,
    commodity: venture.commodity,
    location: venture.location,
    quantity: venture.quantity,
    quantityUnit: venture.quantity_unit,
  });

  res.status(201).json({
    status: 'pending_approval',
    venture: {
      id: venture.id,
      commodity: venture.commodity,
      location: venture.location,
      quantity: venture.quantity,
      quantityUnit: venture.quantity_unit,
      status: venture.status,
      createdAt: venture.created_at,
    },
    priceProposal: {
      approvalId: proposal.approvalId,
      recommendedLow: proposal.recommendedLow,
      recommendedHigh: proposal.recommendedHigh,
      currency: proposal.currency,
      reasoning: proposal.reasoning,
      confidenceNote: proposal.confidenceNote,
      dataQuality: proposal.dataQuality,
    },
    nextStep: `POST /approvals/${proposal.approvalId}/approve  (or /reject)`,
  });
});

intakeRouter.get('/ventures', async (req: Request, res: Response): Promise<void> => {
  const { builderId } = req.query as Record<string, string>;
  if (!builderId) { res.status(400).json({ error: 'builderId is required' }); return; }
  const ventures = await db.listVentures(builderId);
  res.json({ ventures });
});

intakeRouter.get('/ventures/:id', async (req: Request, res: Response): Promise<void> => {
  const venture = await db.getVentureWithApprovals(req.params.id);
  if (!venture) { res.status(404).json({ error: 'venture not found' }); return; }
  res.json({ venture });
});
