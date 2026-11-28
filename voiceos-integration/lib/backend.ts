/** HTTP client for the Cut! backend. Config arrives as env vars from VoiceOS setup fields. */

import type { Block } from "./glance.ts";

export const API_URL = (process.env.CUT_API_URL || "http://localhost:8000").replace(/\/+$/, "");

export interface CommandResponse {
  ok: boolean;
  result?: Record<string, unknown>;
  card?: Block[];
  message?: string;
  error?: string;
}

export class BackendError extends Error {
  constructor(message: string, readonly actionable: boolean, readonly unreachable = false) {
    super(message);
  }
}

export async function runCommand(
  name: string,
  args: Record<string, unknown>,
  opts: { timeoutMs?: number; latencyMs?: number; source?: "tool" | "hook" } = {},
): Promise<CommandResponse> {
  const body: Record<string, unknown> = { args, source: opts.source ?? "tool" };
  if (opts.latencyMs !== undefined) body.latency_ms = Math.round(opts.latencyMs);
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/cmd/${encodeURIComponent(name)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 8_000),
    });
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    throw new BackendError(
      timedOut
        ? `The Cut! backend at ${API_URL} took too long to answer.`
        : `Can't reach the Cut! backend at ${API_URL}. Say “open Cut”, or fix the backend URL in Configure.`,
      false,
      !timedOut,
    );
  }
  let data: CommandResponse;
  try {
    data = (await res.json()) as CommandResponse;
  } catch {
    throw new BackendError(`The Cut! backend returned an unreadable response (${res.status}).`, false);
  }
  if (!res.ok || !data.ok) {
    // 4xx carries a sentence written for the user ("Open the Cut! editor and press play first.").
    throw new BackendError(data.error || `Cut! backend error ${res.status}.`, res.status < 500);
  }
  return data;
}

export function postQuietly(path: string, body: unknown, timeoutMs = 2_000): void {
  fetch(`${API_URL}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  }).catch(() => {});
}
