// src/app.ts
//
// Main application. Two concerns:
//   - The API server (port 3000) — the venture platform
//   - A startup check to confirm the Signal API is reachable
//
// The Signal API (mock, port 3001) is a separate process — start it first
// with `npm run mock-api`, then `npm run dev`.

import express from 'express';
import { intakeRouter } from './routes/intake';
import { approvalsRouter } from './routes/approvals';

const app = express();
app.use(express.json());

// ─── Routes ───────────────────────────────────────────────────────────────────

app.use('/', intakeRouter);
app.use('/approvals', approvalsRouter);

// Health check — confirms the service is up
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'afcen-venture-platform', ts: new Date().toISOString() });
});

// ─── Start ────────────────────────────────────────────────────────────────────

const PORT = process.env.PORT ?? 3000;

app.listen(PORT, () => {
  console.log(`[App] AfCEN Venture Platform listening on port ${PORT}`);
  console.log(`[App] Signal API expected at ${process.env.SIGNAL_API_URL ?? 'http://localhost:3001'}`);
  console.log(`[App] POST /message to begin`);
});

export default app;
