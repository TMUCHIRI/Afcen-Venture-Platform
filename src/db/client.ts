// src/db/client.ts
//
// Thin database abstraction using sql.js (pure-JS SQLite — no native bindings).
// Persists to a file on disk so state survives restarts.
// Swap for Prisma/postgres in production by implementing the same interface.
//
// Why sql.js for the assessment: zero native compilation, works anywhere
// Node runs, and the persistence pattern is identical to SQLite.

import initSqlJs, { Database } from 'sql.js';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';

const DB_PATH = process.env.DATABASE_PATH ?? path.join(process.cwd(), 'dev.db');

// ─── Types ────────────────────────────────────────────────────────────────────

export interface Builder {
  id: string;
  name: string;
  created_at: string;
}

export interface Venture {
  id: string;
  builder_id: string;
  commodity: string;
  location: string;
  quantity: number;
  quantity_unit: string;
  status: string;
  approved_price_low: number | null;
  approved_price_high: number | null;
  currency: string;
  created_at: string;
  updated_at: string;
}

export interface Approval {
  id: string;
  venture_id: string;
  type: string;
  payload: string;
  status: string;
  created_at: string;
  resolved_at: string | null;
}

export interface AgentRun {
  id: string;
  venture_id: string;
  inputs: string;
  tool_calls: string;
  output: string;
  duration_ms: number;
  created_at: string;
}

export interface TelemetryEvent {
  id: string;
  type: string;
  payload: string;
  emitted_at: string;
}

// ─── DB singleton ─────────────────────────────────────────────────────────────

let _db: Database | null = null;

async function getDb(): Promise<Database> {
  if (_db) return _db;

  const SQL = await initSqlJs();

  // Load from disk if file exists, otherwise start fresh
  if (fs.existsSync(DB_PATH)) {
    const fileBuffer = fs.readFileSync(DB_PATH);
    _db = new SQL.Database(fileBuffer);
  } else {
    _db = new SQL.Database();
  }

  migrate(_db);
  return _db;
}

/** Flush the in-memory database to disk */
function persist(db: Database): void {
  const data = db.export();
  fs.writeFileSync(DB_PATH, Buffer.from(data));
}

// ─── Migrations ───────────────────────────────────────────────────────────────

function migrate(db: Database): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS builders (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ventures (
      id TEXT PRIMARY KEY,
      builder_id TEXT NOT NULL REFERENCES builders(id),
      commodity TEXT NOT NULL,
      location TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      quantity_unit TEXT NOT NULL DEFAULT 'crate',
      status TEXT NOT NULL DEFAULT 'pending_approval',
      approved_price_low REAL,
      approved_price_high REAL,
      currency TEXT NOT NULL DEFAULT 'GHS',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS approvals (
      id TEXT PRIMARY KEY,
      venture_id TEXT NOT NULL REFERENCES ventures(id),
      type TEXT NOT NULL,
      payload TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      resolved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS agent_runs (
      id TEXT PRIMARY KEY,
      venture_id TEXT NOT NULL REFERENCES ventures(id),
      inputs TEXT NOT NULL,
      tool_calls TEXT NOT NULL,
      output TEXT NOT NULL,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS telemetry_events (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      payload TEXT NOT NULL,
      emitted_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  persist(db);
}

function cuid(): string {
  return 'c' + crypto.randomBytes(10).toString('hex');
}

function now(): string {
  return new Date().toISOString();
}

// ─── Data access helpers ──────────────────────────────────────────────────────

export const db = {
  async upsertBuilder(id: string, name: string): Promise<Builder> {
    const db = await getDb();
    const existing = db.exec(`SELECT * FROM builders WHERE id = '${id}'`);
    if (existing.length && existing[0].values.length) {
      return rowToObj<Builder>(existing[0]);
    }
    db.run(`INSERT INTO builders (id, name, created_at) VALUES (?, ?, ?)`,
      [id, name, now()]);
    persist(db);
    return { id, name, created_at: now() };
  },

  async createVenture(v: Omit<Venture, 'id' | 'created_at' | 'updated_at' | 'approved_price_low' | 'approved_price_high'>): Promise<Venture> {
    const db = await getDb();
    const id = cuid();
    const ts = now();
    db.run(`INSERT INTO ventures
      (id, builder_id, commodity, location, quantity, quantity_unit, status, currency, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, v.builder_id, v.commodity, v.location, v.quantity, v.quantity_unit, v.status, v.currency, ts, ts]);
    persist(db);
    return { id, approved_price_low: null, approved_price_high: null, created_at: ts, updated_at: ts, ...v };
  },

  async getVenture(id: string): Promise<Venture | null> {
    const db = await getDb();
    const res = db.exec(`SELECT * FROM ventures WHERE id = '${id}'`);
    if (!res.length || !res[0].values.length) return null;
    return rowToObj<Venture>(res[0]);
  },

  async listVentures(builderId: string): Promise<Venture[]> {
    const db = await getDb();
    const res = db.exec(`SELECT * FROM ventures WHERE builder_id = '${builderId}' ORDER BY created_at DESC`);
    if (!res.length) return [];
    return res[0].values.map((_, i) => rowToObjAt<Venture>(res[0], i));
  },

  async updateVentureStatus(id: string, status: string, priceLow?: number, priceHigh?: number, currency?: string): Promise<Venture | null> {
    const db = await getDb();
    db.run(`UPDATE ventures SET status = ?, approved_price_low = ?, approved_price_high = ?, currency = COALESCE(?, currency), updated_at = ? WHERE id = ?`,
      [status, priceLow ?? null, priceHigh ?? null, currency ?? null, now(), id]);
    persist(db);
    return this.getVenture(id);
  },

  async createApproval(a: Pick<Approval, 'venture_id' | 'type' | 'payload'>): Promise<Approval> {
    const db = await getDb();
    const id = cuid();
    const ts = now();
    db.run(`INSERT INTO approvals (id, venture_id, type, payload, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)`,
      [id, a.venture_id, a.type, a.payload, ts]);
    persist(db);
    return { id, status: 'pending', resolved_at: null, created_at: ts, ...a };
  },

  async getApproval(id: string): Promise<Approval | null> {
    const db = await getDb();
    const res = db.exec(`SELECT * FROM approvals WHERE id = '${id}'`);
    if (!res.length || !res[0].values.length) return null;
    return rowToObj<Approval>(res[0]);
  },

  async resolveApproval(id: string, status: 'approved' | 'rejected'): Promise<Approval | null> {
    const db = await getDb();
    const ts = now();
    db.run(`UPDATE approvals SET status = ?, resolved_at = ? WHERE id = ?`, [status, ts, id]);
    persist(db);
    return this.getApproval(id);
  },

  async createAgentRun(r: Pick<AgentRun, 'venture_id' | 'inputs' | 'tool_calls' | 'output' | 'duration_ms'>): Promise<void> {
    const db = await getDb();
    db.run(`INSERT INTO agent_runs (id, venture_id, inputs, tool_calls, output, duration_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [cuid(), r.venture_id, r.inputs, r.tool_calls, r.output, r.duration_ms, now()]);
    persist(db);
  },

  async createTelemetryEvent(type: string, payload: string): Promise<void> {
    const db = await getDb();
    db.run(`INSERT INTO telemetry_events (id, type, payload, emitted_at) VALUES (?, ?, ?, ?)`,
      [cuid(), type, payload, now()]);
    persist(db);
  },

  async listApprovals(filter: { status?: string; venture_id?: string } = {}): Promise<Approval[]> {
    const db = await getDb();
    const conditions: string[] = [];
    if (filter.status)     conditions.push(`status = '${filter.status}'`);
    if (filter.venture_id) conditions.push(`venture_id = '${filter.venture_id}'`);
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const res = db.exec(`SELECT * FROM approvals ${where} ORDER BY created_at DESC`);
    if (!res.length || !res[0].values.length) return [];
    return res[0].values.map((_v, i) => rowToObjAt<Approval>(res[0], i));
  },

  async getVentureWithApprovals(id: string): Promise<(Venture & { approvals: Approval[] }) | null> {
    const venture = await this.getVenture(id);
    if (!venture) return null;
    const db = await getDb();
    const res = db.exec(`SELECT * FROM approvals WHERE venture_id = '${id}' ORDER BY created_at DESC`);
    const approvals = res.length ? res[0].values.map((_v, i) => rowToObjAt<Approval>(res[0], i)) : [];
    return { ...venture, approvals };
  },
};

// ─── sql.js row utilities ─────────────────────────────────────────────────────

function rowToObj<T>(result: { columns: string[]; values: SqlValue[][] }, rowIndex = 0): T {
  return rowToObjAt(result, rowIndex);
}

type SqlValue = string | number | null | Uint8Array;

function rowToObjAt<T>(result: { columns: string[]; values: SqlValue[][] }, rowIndex: number): T {
  const obj: Record<string, SqlValue> = {};
  result.columns.forEach((col, i) => { obj[col] = result.values[rowIndex][i]; });
  return obj as unknown as T;
}
