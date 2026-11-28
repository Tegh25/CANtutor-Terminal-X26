/**
 * Cut! — VoiceOS integration server (standard MCP over stdio).
 *
 * The manifest is the single source of truth for tools: tools/list serves
 * each tool's name, description and JSON Schema straight from
 * voiceos.integration.json, and every call is forwarded to the Cut! backend
 * (POST /api/cmd/<tool>), which owns the edit list. The exception is `studio`,
 * which starts that backend and the editor (lib/studio.ts). Results carry data for
 * the model plus a glance card for the notch.
 *
 * Also registered:
 *  - voiceos_hook_transcript:   instant "right here" commands (agent never runs)
 *  - voiceos_hook_turn_complete: style learning receipts
 *  - voiceos/reminders/action:  buttons on the "export ready" reminder
 */

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, extname, resolve } from "node:path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { API_URL, BackendError, postQuietly, runCommand } from "./lib/backend.ts";
import { isBrowserInFront, parseFastCommand } from "./lib/fastpath.ts";
import { type Block, glanceResult, sanitizeCard } from "./lib/glance.ts";
import { defineReminderActions, triggerReminder } from "./lib/reminders.ts";
import { findEditor, health, openStudio, stopStudio, studioPage, WEB_URL } from "./lib/studio.ts";

interface ManifestTool {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  execution?: { mode?: "sync" | "background" };
}

const manifest = JSON.parse(readFileSync(new URL("./voiceos.integration.json", import.meta.url), "utf8"));
const TOOLS: ManifestTool[] = manifest.tools;
const TOOL_NAMES = new Set(TOOLS.map((t) => t.name));

const FAST_HOOK = !["false", "0", "off"].includes(String(process.env.CUT_FAST_HOOK ?? "true").toLowerCase());
const HOOK_OVERHEAD_MS = Number(process.env.CUT_HOOK_OVERHEAD_MS ?? 350) || 350;
const HOOK_BUDGET_MS = 420; // VoiceOS gives transcript hooks 500 ms, shared across integrations.
const DRY_RUN_OPEN = process.env.CUT_DRY_RUN_OPEN === "1";

const HOOK_TOOLS = [
  {
    name: "voiceos_hook_transcript",
    description: "VoiceOS hook: recognise short video-editing commands before the agent runs.",
    inputSchema: { type: "object", properties: { payload_json: { type: "string" } }, required: ["payload_json"] },
  },
  {
    name: "voiceos_hook_turn_complete",
    description: "VoiceOS hook: record finished turns for style learning.",
    inputSchema: { type: "object", properties: { payload_json: { type: "string" } }, required: ["payload_json"] },
  },
];

const text = (payload: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(payload) }] });
const toolError = (message: string) => ({ content: [{ type: "text" as const, text: message }], isError: true });

const server = new Server({ name: "cut", version: manifest.version }, { capabilities: { tools: {} } });

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    ...TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema })),
    ...HOOK_TOOLS,
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name } = request.params;
  const args = (request.params.arguments ?? {}) as Record<string, unknown>;
  if (name === "voiceos_hook_transcript") return text(await transcriptHook(args.payload_json));
  if (name === "voiceos_hook_turn_complete") return text(turnCompleteHook(args.payload_json));
  if (!TOOL_NAMES.has(name)) return toolError(`Unknown tool '${name}'.`);
  return callTool(name, args);
});

/** How long each backend command may take; sync tools should stay well under 30 s. */
const TIMEOUTS: Record<string, number> = {
  export: 15 * 60_000,
  open_url: 15 * 60_000,
  autopilot: 28_000,
  open_video: 25_000,
  list_videos: 20_000,
};
// Tools that begin a session: if nothing is running yet, start it rather than fail.
const STARTS_SESSION = new Set(["list_videos", "open_video", "open_url"]);

async function runStartingIfNeeded(name: string, args: Record<string, unknown>) {
  const opts = { timeoutMs: TIMEOUTS[name] ?? 8_000 };
  try {
    return await runCommand(name, args, opts);
  } catch (err) {
    if (DRY_RUN_OPEN || !STARTS_SESSION.has(name) || !(err instanceof BackendError) || !err.unreachable) throw err;
    await openStudio();
    return runCommand(name, args, opts);
  }
}

/** Bring the studio to the front of the browser if no tab is connected to the backend. */
async function showEditor(origin?: string) {
  if (DRY_RUN_OPEN || process.env.CUT_OPEN_BROWSER === "0" || (await health())?.editor_connected) return;
  const editor = origin ?? (await findEditor()) ?? (await openStudio()).editor;
  const [cmd, args] = openCommand(studioPage(editor), false);
  spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: true }).unref();
}

async function studio(action: unknown) {
  const card = (title: string, ...pairs: Array<[string, string]>) =>
    glanceResult(sanitizeCard([
      { type: "header", title: "Cut!", icon: "bolt", trailing: title },
      { type: "keyValue", pairs: pairs.map(([k, v]) => [k, v.slice(0, 64)]) },
    ], title));

  if (action === "stop") {
    const stopped = DRY_RUN_OPEN ? [] : await stopStudio();
    const message = stopped.length ? `Stopped the ${stopped.join(" and ")}.` : "There was nothing I had started.";
    return text({ stopped, message, ...card("Stopped", ["Stopped", stopped.join(", ") || "nothing"]) });
  }
  if (action === "status") {
    const [backend, editor] = DRY_RUN_OPEN ? [null, null] : await Promise.all([health(), findEditor()]);
    const page = editor && studioPage(editor);
    const result = { backend: !!backend, editor: page, editor_connected: !!backend?.editor_connected };
    return text({
      ...result,
      message: backend && editor ? "Cut! is running." : "Cut! isn't fully running. Say “open Cut”.",
      ...card("Status", ["Backend", backend ? "running" : "off"], ["Editor", page ?? "off"]),
    });
  }
  const opened = DRY_RUN_OPEN ? { editor: WEB_URL, started: [] as string[] } : await openStudio();
  await showEditor(opened.editor);
  const message = opened.started.length ? `Started the ${opened.started.join(" and ")}.` : "Cut! is open.";
  return text({
    editor: studioPage(opened.editor),
    started: opened.started,
    message,
    next: "Call list_videos or open_video to load footage.",
    ...card("Open", ["Editor", studioPage(opened.editor)], ["Next", "“Show my videos”"]),
  });
}

async function callTool(name: string, args: Record<string, unknown>) {
  try {
    if (name === "studio") return await studio(args.action);
    const res = await runStartingIfNeeded(name, args);
    const card = sanitizeCard(res.card ?? [], res.message || name);
    const result = res.result ?? {};
    let warning: string | undefined;
    try {
      if (name === "export") await announceExport(result);
      if (STARTS_SESSION.has(name)) await showEditor();
      if (name === "show_export" && result.path) openPath(result.path, result.action !== "play");
    } catch (err) {
      warning = err instanceof Error ? err.message : String(err); // the command itself succeeded
    }
    return text({ ...result, message: res.message, ...(warning ? { warning } : {}), ...glanceResult(card) });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return toolError(message);
  }
}

// --------------------------------------------------------------------------- hooks

function parsePayload(raw: unknown): Record<string, any> {
  if (typeof raw !== "string") return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

async function transcriptHook(raw: unknown) {
  if (!FAST_HOOK) return {};
  const input = parsePayload(raw);
  if (input.event && input.event !== "transcript") return {};
  if (!isBrowserInFront(input.frontmostApp)) return { reason: "cut fast path skipped: no browser in front" };
  const fast = parseFastCommand(String(input.transcript ?? ""));
  if (!fast) return {}; // not a directing command: let the agent handle it
  // The user meant the moment they *started* speaking: their audio length plus ASR/hook overhead.
  const spoken = typeof input.audioDurationMs === "number" ? input.audioDurationMs : 700;
  const latencyMs = input.source === "text" ? 0 : spoken + HOOK_OVERHEAD_MS;
  try {
    const res = await runCommand(fast.tool, fast.args, { timeoutMs: HOOK_BUDGET_MS, latencyMs, source: "hook" });
    return {
      decision: "handled",
      responseText: res.message || "Done.",
      view: { blocks: sanitizeCard(res.card ?? [], res.message || fast.tool) },
      reason: `cut fast path: ${fast.tool}`,
    };
  } catch (err) {
    if (err instanceof BackendError && err.actionable) {
      // e.g. "Open the Cut! editor and press play first." Answer now rather than run the agent.
      return { decision: "handled", responseText: err.message, reason: `cut fast path failed: ${fast.tool}` };
    }
    return { reason: `cut fast path skipped: ${err instanceof Error ? err.message : err}` }; // fail open
  }
}

function turnCompleteHook(raw: unknown) {
  const input = parsePayload(raw);
  postQuietly("/api/style/observe", { transcript: input.transcript ?? "", tools: input.tools ?? [] });
  return {};
}

// --------------------------------------------------------------------------- export reminder

async function announceExport(result: Record<string, unknown>) {
  const path = String(result.path ?? "");
  if (!path) return;
  const mb = typeof result.bytes === "number" ? `${(result.bytes / 1e6).toFixed(1)} MB` : "";
  await triggerReminder(server, {
    message: `Your ${result.label ?? "video"} cut is ready: ${result.name ?? "export"}${mb ? ` (${mb})` : ""}.`,
    speak: true,
    actions: [
      { id: "reveal_export", label: process.platform === "darwin" ? "Show in Finder" : "Show in folder" },
      { id: "play_export", label: "Play it" },
    ],
    data: { path },
  });
}

/** Reveal or play an export with the OS's own handler (macOS, Windows, Linux). */
export function openCommand(file: string, reveal: boolean, platform = process.platform): [string, string[]] {
  if (platform === "darwin") return ["open", reveal ? ["-R", file] : [file]];
  if (platform === "win32") return reveal ? ["explorer.exe", [`/select,${file}`]] : ["cmd.exe", ["/c", "start", "", file]];
  return ["xdg-open", [reveal ? dirname(file) : file]];
}

function openPath(path: unknown, reveal: boolean) {
  const p = resolve(String(path ?? ""));
  // Only ever open our own exports: <data>/<project>/exports/<name>.mp4 (any path separator).
  if (extname(p).toLowerCase() !== ".mp4" || basename(dirname(p)) !== "exports" || !existsSync(p)) {
    throw new Error("That export file is gone. Export again.");
  }
  if (DRY_RUN_OPEN) return;
  const [cmd, args] = openCommand(p, reveal);
  spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: true }).unref();
}

defineReminderActions(server, {
  reveal_export: async ({ data }) => openPath(data?.path, true),
  play_export: async ({ data }) => openPath(data?.path, false),
});

// --------------------------------------------------------------------------- go

if (import.meta.main) {
  await server.connect(new StdioServerTransport());
  console.error(`[cut] MCP server ready (${TOOLS.length} tools, backend ${API_URL}, fast hook ${FAST_HOOK ? "on" : "off"})`);
}

export type { Block };
