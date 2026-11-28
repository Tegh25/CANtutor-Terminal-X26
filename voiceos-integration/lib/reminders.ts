/**
 * VoiceOS reminders with buttons, over the raw wire protocol (the
 * @voiceos/integration-sdk helpers aren't on the public npm registry):
 *   server -> host  request  `voiceos/reminders/trigger`  -> { notificationId }
 *   host -> server  request  `voiceos/reminders/action`   { notificationId, actionId, data? } -> { ok: true }
 * Requires the `notify` permission. Handlers are registered on every startup
 * because the notification outlives the process; state lives in `data`.
 */

import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { z } from "zod";

export interface ReminderAction {
  id: string;
  label: string;
}

export interface ReminderOptions {
  message: string;
  speak?: boolean;
  actions?: ReminderAction[];
  data?: Record<string, unknown>;
}

type Handler = (input: { notificationId: string; actionId: string; data?: Record<string, unknown> }) => Promise<void>;

const ActionRequest = z.object({
  method: z.literal("voiceos/reminders/action"),
  params: z.object({
    notificationId: z.string().min(1),
    actionId: z.string().min(1).max(64),
    data: z.record(z.string(), z.unknown()).optional(),
  }),
});

const TriggerResult = z.object({ notificationId: z.string() }).passthrough();

export function defineReminderActions(server: Server, handlers: Record<string, Handler>): void {
  const done = new Map<string, Promise<void>>();
  server.setRequestHandler(ActionRequest as any, async (request: any) => {
    const { notificationId, actionId, data } = request.params;
    const handler = handlers[actionId];
    if (!handler) throw new Error(`Unknown reminder action '${actionId}'.`);
    const key = `${notificationId}:${actionId}`;
    if (!done.has(key)) {
      if (done.size > 10_000) done.clear();
      done.set(key, handler({ notificationId, actionId, data }));
    }
    await done.get(key);
    return { ok: true };
  });
}

export async function triggerReminder(server: Server, opts: ReminderOptions): Promise<string | null> {
  const message = opts.message.trim().slice(0, 2000);
  if (!message) throw new Error("Reminder message is empty.");
  const params: Record<string, unknown> = { message, speak: opts.speak ?? true };
  if (opts.actions?.length) {
    params.actions = opts.actions.slice(0, 3).map((a) => ({ id: a.id, label: a.label.slice(0, 32) }));
  }
  if (opts.data) params.data = opts.data;
  try {
    const res = await (server as any).request({ method: "voiceos/reminders/trigger", params }, TriggerResult, {
      timeout: 10_000,
    });
    return res?.notificationId ?? null;
  } catch (err) {
    // A host without reminder support must not break the export itself.
    console.error("[cut] reminder not delivered:", err instanceof Error ? err.message : err);
    return null;
  }
}
