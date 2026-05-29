// src/routes/approvals.ts
// The human-in-the-loop gate.
// approve → commits price to venture, status → active, emits telemetry
// reject  → marks rejected, no state change to venture price

import { Router, Request, Response } from 'express';
import { db } from '../db/client';
import { emit } from '../telemetry/emitter';

export const approvalsRouter = Router();

approvalsRouter.post('/:id/approve', async (req: Request, res: Response): Promise<void> => {
  const approval = await db.getApproval(req.params.id);
  if (!approval) { res.status(404).json({ error: 'approval not found' }); return; }
  if (approval.status !== 'pending') {
    res.status(409).json({ error: `approval is already '${approval.status}'` }); return;
  }

  let payload: { recommendedLow: number; recommendedHigh: number; currency: string; reasoning: string; dataQuality: string };
  try { payload = JSON.parse(approval.payload); }
  catch { res.status(500).json({ error: 'approval payload is corrupt' }); return; }

  // Commit: both writes must succeed together
  await db.resolveApproval(approval.id, 'approved');
  const updatedVenture = await db.updateVentureStatus(
    approval.venture_id, 'active',
    payload.recommendedLow, payload.recommendedHigh, payload.currency
  );

  await emit({
    type: 'price_approved',
    commodity: updatedVenture!.commodity,
    region: updatedVenture!.location,
    band: [payload.recommendedLow, payload.recommendedHigh],
    dataQuality: payload.dataQuality,
  });

  res.json({
    status: 'approved',
    message: 'Price approved. Your venture is now active.',
    venture: {
      id: updatedVenture!.id,
      commodity: updatedVenture!.commodity,
      location: updatedVenture!.location,
      quantity: updatedVenture!.quantity,
      status: updatedVenture!.status,
      approvedPriceLow: updatedVenture!.approved_price_low,
      approvedPriceHigh: updatedVenture!.approved_price_high,
      currency: updatedVenture!.currency,
    },
  });
});

approvalsRouter.post('/:id/reject', async (req: Request, res: Response): Promise<void> => {
  const approval = await db.getApproval(req.params.id);
  if (!approval) { res.status(404).json({ error: 'approval not found' }); return; }
  if (approval.status !== 'pending') {
    res.status(409).json({ error: `approval is already '${approval.status}'` }); return;
  }

  await db.resolveApproval(approval.id, 'rejected');
  const updatedVenture = await db.updateVentureStatus(approval.venture_id, 'pricing_rejected');

  await emit({
    type: 'price_rejected',
    commodity: updatedVenture!.commodity,
    region: updatedVenture!.location,
  });

  res.json({
    status: 'rejected',
    message: 'Price proposal rejected. No changes were made.',
    venture: { id: updatedVenture!.id, status: updatedVenture!.status },
  });
});

approvalsRouter.get('/', async (_req: Request, res: Response): Promise<void> => {
  res.json({ message: 'Filter by ventureId: GET /approvals?ventureId=...' });
});

// GET /approvals?status=pending&ventureId=xxx
// Lists approvals — useful for finding an approvalId you've lost
approvalsRouter.get('/', async (req: Request, res: Response): Promise<void> => {
  const { status, ventureId } = req.query as Record<string, string>;
  const approvals = await db.listApprovals({
    status: status ?? 'pending',
    venture_id: ventureId,
  });
  res.json({
    count: approvals.length,
    approvals: approvals.map(a => ({
      id: a.id,
      ventureId: a.venture_id,
      type: a.type,
      status: a.status,
      createdAt: a.created_at,
      resolvedAt: a.resolved_at,
      // parse payload so the recommended prices are visible
      proposal: (() => { try { return JSON.parse(a.payload); } catch { return null; } })(),
    })),
  });
});

// GET /approvals/:id — inspect one approval by ID
approvalsRouter.get('/:id', async (req: Request, res: Response): Promise<void> => {
  const approval = await db.getApproval(req.params.id);
  if (!approval) { res.status(404).json({ error: 'approval not found' }); return; }
  res.json({
    approval: {
      ...approval,
      proposal: (() => { try { return JSON.parse(approval.payload); } catch { return null; } })(),
    },
  });
});
