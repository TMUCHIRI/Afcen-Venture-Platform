// src/tools/types.ts
//
// Every tool the agent can call implements this shape.
// Tools validate their own inputs (fail loudly on bad args, not silently).
// Tools return a typed result or a structured error — never throw blindly.

export interface ToolResult<T> {
  ok: true;
  data: T;
  toolName: string;
  durationMs: number;
}

export interface ToolError {
  ok: false;
  error: string;
  toolName: string;
  durationMs: number;
}

export type ToolResponse<T> = ToolResult<T> | ToolError;

// Utility: wrap any async tool call with timing and error capture
export async function runTool<T>(
  toolName: string,
  fn: () => Promise<T>
): Promise<ToolResponse<T>> {
  const start = Date.now();
  try {
    const data = await fn();
    return { ok: true, data, toolName, durationMs: Date.now() - start };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    return { ok: false, error, toolName, durationMs: Date.now() - start };
  }
}
