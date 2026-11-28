/**
 * Smoke test: speaks real MCP over stdio to server.ts, the way VoiceOS does.
 *
 *   bun verify.ts          # against a built-in mock backend (no ffmpeg, no video needed)
 *   bun verify.ts --live   # against the real backend at CUT_API_URL (needs a loaded clip)
 *
 * Checks: manifest validity, tools/list == manifest tools (+ hook tools),
 * every preview fixture returns a valid glance card, the transcript hook
 * handles "Cut." and ignores unrelated speech, turnComplete is accepted, and
 * the export reminder is triggered and its button handler answers.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { z } from "zod";
import { cardErrors } from "./lib/glance.ts";
import { validateManifest } from "./validate.ts";

const live = process.argv.includes("--live");
const manifest = JSON.parse(readFileSync(new URL("./voiceos.integration.json", import.meta.url), "utf8"));
const preview = JSON.parse(readFileSync(new URL("./voiceos.integration.preview.json", import.meta.url), "utf8"));

let failures = 0;
const ok = (msg: string) => console.log(`  ✓ ${msg}`);
const fail = (msg: string) => {
  failures++;
  console.log(`  ✗ ${msg}`);
};

// ------------------------------------------------------------------ mock backend
const exportDir = join(tmpdir(), `cut-verify-${process.pid}`, "exports");
mkdirSync(exportDir, { recursive: true });
const exportPath = join(exportDir, "tiktok-test.mp4");
writeFileSync(exportPath, "not really a video");

function mockCard(tool: string): any[] {
  const count: number = preview.tools[tool]?.expectedGlanceBlocks ?? 1;
  const types = ["header", "keyValue", "stats"].slice(0, Math.max(1, Math.min(3, count)));
  return types.map((t) => {
    if (t === "header") return { type: "header", title: "Cut!", icon: "bolt", trailing: tool.replace(/_/g, " ") };
    if (t === "keyValue") return { type: "keyValue", pairs: [["At", "0:12.4"], ["Snapped to", "gap"]] };
    if (t === "stats") return { type: "stats", items: [{ label: "Length", value: "1:52.0→0:38.4" }, { label: "Edits", value: "7" }] };
    return { type: t };
  });
}

let mock: ReturnType<typeof Bun.serve> | null = null;
let apiUrl = process.env.CUT_API_URL || "http://localhost:8000";
const calls: string[] = [];
if (!live) {
  mock = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const body: any = await req.json().catch(() => ({}));
      if (url.pathname === "/api/style/observe") return Response.json({ ok: true, habits: [] });
      const m = url.pathname.match(/^\/api\/cmd\/(\w+)$/);
      if (!m) return Response.json({ ok: false, error: "not found" }, { status: 404 });
      calls.push(`${m[1]}:${body.source ?? "tool"}`);
      const result: Record<string, unknown> =
        m[1] === "export"
          ? { path: exportPath, name: "tiktok-test.mp4", label: "TikTok", bytes: 1_200_000 }
          : { tool: m[1], args: body.args };
      return Response.json({ ok: true, result, card: mockCard(m[1]), message: `${m[1]} done` });
    },
  });
  apiUrl = `http://localhost:${mock.port}`;
}

// ------------------------------------------------------------------ run
console.log(`Cut! verify (${live ? `live backend ${apiUrl}` : "mock backend"})`);

const manifestErrors = validateManifest(manifest);
manifestErrors.length ? manifestErrors.forEach((e) => fail(`manifest: ${e}`)) : ok("manifest is valid");

const transport = new StdioClientTransport({
  // Spawn the running Bun binary directly: on Windows a bare "bun" resolves to a cmd.exe shim.
  command: process.execPath,
  args: ["server.ts"],
  cwd: fileURLToPath(new URL(".", import.meta.url)),
  env: { ...(process.env as Record<string, string>), CUT_API_URL: apiUrl, CUT_DRY_RUN_OPEN: "1" },
  stderr: "pipe",
});
const client = new Client({ name: "verify", version: "1.0.0" }, { capabilities: {} });

const reminders: any[] = [];
client.setRequestHandler(
  z.object({ method: z.literal("voiceos/reminders/trigger"), params: z.any() }) as any,
  async (req: any) => {
    reminders.push(req.params);
    return { notificationId: `n-${reminders.length}` };
  },
);

await client.connect(transport);

const listed = (await client.listTools()).tools;
const liveTools = listed.filter((t) => !t.name.startsWith("voiceos_hook_")).map((t) => t.name).sort();
const declared = manifest.tools.map((t: any) => t.name).sort();
JSON.stringify(liveTools) === JSON.stringify(declared)
  ? ok(`tools/list matches the manifest (${declared.length} tools)`)
  : fail(`tools/list ${liveTools} != manifest ${declared}`);
for (const h of ["voiceos_hook_transcript", "voiceos_hook_turn_complete"]) {
  listed.some((t) => t.name === h) ? ok(`hook tool ${h} registered`) : fail(`missing hook tool ${h}`);
}

const order = live
  ? ["status", "cut_here", "zoom_here", "caption_here", "edit_caption", "nudge_last", "mark_here", "undo", "redo",
    "set_caption_style", "reframe", "status"]
  : Object.keys(preview.tools);
for (const tool of order) {
  const fx = preview.tools[tool];
  const res: any = await client.callTool({ name: tool, arguments: fx.args });
  const raw = res.content?.[0]?.text ?? "";
  if (res.isError) {
    live ? ok(`${tool}: error surfaced as text → "${raw}"`) : fail(`${tool}: ${raw}`);
    continue;
  }
  let payload: any;
  try {
    payload = JSON.parse(raw);
  } catch {
    fail(`${tool}: result is not JSON`);
    continue;
  }
  const blocks = payload._voiceos_glance?.blocks;
  const errs = cardErrors(blocks);
  errs.length ? fail(`${tool}: card ${errs.join("; ")}`) : ok(`${tool}: card [${blocks.map((b: any) => b.type).join(", ")}]`);
  if (Object.keys(payload).filter((k) => k !== "_voiceos_glance").length === 0) fail(`${tool}: no data for the model`);
}

// Hooks
const hook = async (name: string, payload: unknown) => {
  const res: any = await client.callTool({ name, arguments: { payload_json: JSON.stringify(payload) } });
  return JSON.parse(res.content[0].text);
};
const cut = await hook("voiceos_hook_transcript", {
  hookApiVersion: 1, event: "transcript", transcript: "Cut.", source: "voice", audioDurationMs: 640,
  frontmostApp: { bundleId: "com.google.Chrome", name: "Google Chrome" },
});
cut.decision === "handled" ? ok(`transcript hook handled "Cut." → ${cut.responseText}`) : fail(`transcript hook: ${JSON.stringify(cut)}`);
if (!live) {
  calls.includes("cut_here:hook") ? ok("hook path called the backend directly") : fail("hook path did not call the backend");
}
const winCut = await hook("voiceos_hook_transcript", {
  hookApiVersion: 1, event: "transcript", transcript: "Cut.", source: "voice", audioDurationMs: 640,
  frontmostApp: { name: "brave" }, // how Windows names a browser
});
winCut.decision === "handled" ? ok("transcript hook handles a Windows browser (brave)") : fail(`Windows hook: ${JSON.stringify(winCut)}`);
const inEditor = await hook("voiceos_hook_transcript", {
  hookApiVersion: 1, event: "transcript", transcript: "Undo", source: "voice", audioDurationMs: 500,
  frontmostApp: { name: "Code.exe" },
});
!inEditor.decision ? ok("transcript hook leaves other apps alone") : fail(`hook hijacked a non-browser: ${JSON.stringify(inEditor)}`);
const other = await hook("voiceos_hook_transcript", {
  hookApiVersion: 1, event: "transcript", transcript: "What's the weather in Toronto?", source: "voice",
});
!other.decision ? ok("transcript hook ignores non-editing speech") : fail(`hook hijacked: ${JSON.stringify(other)}`);
const done = await hook("voiceos_hook_turn_complete", {
  hookApiVersion: 1, event: "turnComplete", transcript: "remove the dead air", responseText: "Done",
  tools: [{ tool: "remove_fillers", status: "done" }],
});
JSON.stringify(done) === "{}" ? ok("turnComplete hook accepted") : fail(`turnComplete: ${JSON.stringify(done)}`);

if (!live) {
  reminders.length === 1 && reminders[0].actions?.length === 2
    ? ok(`export triggered a reminder: "${reminders[0].message}"`)
    : fail(`expected one export reminder, got ${JSON.stringify(reminders)}`);
  const ack: any = await client.request(
    { method: "voiceos/reminders/action" as any, params: { notificationId: "n-1", actionId: "reveal_export", data: reminders[0]?.data } } as any,
    z.object({ ok: z.literal(true) }) as any,
  );
  ack?.ok ? ok("reminder button handler answered { ok: true }") : fail("reminder button handler failed");
}

await client.close();
mock?.stop(true);
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
