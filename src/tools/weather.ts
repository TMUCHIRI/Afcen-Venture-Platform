// src/tools/weather.ts
//
// Tool: get_weather
// Returns a short forecast and risk flag for a location.
// If location is unknown, the Signal API returns risk: 'unknown' —
// the agent treats this conservatively (assumes some risk).

import axios from 'axios';
import { z } from 'zod';
import { runTool, ToolResponse } from './types';
import { WeatherData } from '../llm/types';

const SIGNAL_API = process.env.SIGNAL_API_URL ?? 'http://localhost:3001';

const InputSchema = z.object({ location: z.string().min(1) });

const ResponseSchema = z.object({
  location: z.string(),
  next_3d: z.string(),
  risk: z.string(),
});

export async function getWeather(location: string): Promise<ToolResponse<WeatherData>> {
  const parsed = InputSchema.safeParse({ location });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.message, toolName: 'get_weather', durationMs: 0 };
  }

  return runTool<WeatherData>('get_weather', async () => {
    const { data } = await axios.get(`${SIGNAL_API}/v1/weather`, {
      params: { location },
      timeout: 5000,
    });
    const validated = ResponseSchema.parse(data);
    return { next_3d: validated.next_3d, risk: validated.risk };
  });
}
