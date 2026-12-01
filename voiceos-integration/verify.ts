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
const jobs = new Map<string, any>();
if (!live) {
  mock = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const body: any = await req.json().catch(() => ({}));
      if (url.pathname === "/api/style/observe") return Response.json({ ok: true, habits: [] });
      if (url.pathname === "/api/context") return Response.json({ context: "The Cut! video editor has “demo.mp4” open." });
      if (url.pathname === "/api/say") {
        const text = String(body.text ?? "");
        const understood = /clean (it |this )?up|remove the pauses|captions/i.test(text) && !/music/i.test(text);
        const exports = /export/i.test(text);
        const plan = ["Open latest recording", "Remove pauses and filler words", "Add captions", ...(exports ? ["Export"] : [])];
        if (body.dry_run) return Response.json({ ok: understood, plan: understood ? plan : [], compound: true });
        calls.push(`say:${body.source ?? "tool"}`);
        if (!understood) return Response.json({ ok: false, error: "I didn't understand “add music”." }, { status: 400 });
        const id = `job-${jobs.size + 1}`;
        const file = { path: exportPath, name: "original-test.mp4", label: "Original", bytes: 900_000 };
        const steps = plan.map((label) => ({ label, state: "done", message: label }));
        jobs.set(id, {
          ok: true,
          job: { id, state: "done", video: "demo raw.mp4", took: 8.5, summary: "Done in 8.5s", steps },
          outcome: { ok: true, message: "Done in 8.5s", result: { steps: plan, ...(exports ? { exports: [{ name: file.name }], ...file } : {}) } },
        });
        if (body.wait === false) return Response.json({ ok: true, started: true, job_id: id, plan, compound: true });
        return Response.json({ ok: true, heard: text, message: "Done in 8.5s", took: 8.5, job: { steps }, ...jobs.get(id).outcome });
      }
      const j = url.pathname.match(/^\/api\/jobs\/([\w-]+)$/);
      if (j) return jobs.has(j[1]) ? Response.json(jobs.get(j[1])) : Response.json({ detail: "No such job." }, { status: 404 });
      const m = url.pathname.match(/^\/api\/cmd\/(\w+)$/);
      if (!m) return Response.json({ ok: false, error: "not found" }, { status: 404 });
      calls.push(`${m[1]}:${body.source ?? "tool"}`);
      const file = { path: exportPath, name: "tiktok-test.mp4", label: "TikTok", bytes: 1_200_000 };
      const result: Record<string, unknown> =
        m[1] === "export" || m[1] === "make_short"
          ? { ...file, exports: [file] }
          : m[1] === "write_post"
            ? { post: "Why is it free? #fyp", copy: "Why is it free? #fyp" }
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
const goTo = await hook("voiceos_hook_transcript", {
  hookApiVersion: 1, event: "transcript", transcript: "Go to 30 seconds.", source: "voice", audioDurationMs: 900,
  frontmostApp: { name: "msedge" },
});
goTo.decision === "handled" ? ok("\"Go to 30 seconds\" is handled instantly as an absolute seek") : fail(`seek hook: ${JSON.stringify(goTo)}`);
if (!live) {
  calls.includes("seek:hook") ? ok("seek went straight to the backend") : fail("seek did not reach the backend");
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
!other.decision && !other.additionalContext
  ? ok("transcript hook ignores non-editing speech")
  : fail(`hook hijacked: ${JSON.stringify(other)}`);
if (!live) {
  const ask = await hook("voiceos_hook_transcript", {
    hookApiVersion: 1, event: "transcript", transcript: "Turn this video into a TikTok", source: "voice",
    frontmostApp: { name: "Slack" },
  });
  !ask.decision && String(ask.additionalContext ?? "").includes("Cut!")
    ? ok("video requests get a one-line note about the open edit")
    : fail(`no agent context: ${JSON.stringify(ask)}`);
}
const whole = await hook("voiceos_hook_transcript", {
  hookApiVersion: 1, event: "transcript", source: "voice", frontmostApp: { name: "Slack" },
  transcript: "Clean up my latest recording, remove the pauses and filler words, add captions and export it.",
});
whole.decision === "handled" && String(whole.responseText).startsWith("On it")
  ? ok(`a whole edit is started instantly from any app → "${whole.responseText}"`)
  : fail(`whole-edit hook: ${JSON.stringify(whole)}`);
const demo = await hook("voiceos_hook_transcript", {
  hookApiVersion: 1, event: "transcript", source: "voice", frontmostApp: { name: "chrome.exe", title: "Wordle" },
  transcript: "Open Cut, import my latest video from Downloads, remove pauses and filler words, smooth the cuts and add yellow captions.",
});
demo.decision === "handled" && String(demo.responseText).startsWith("On it")
  ? ok(`the demo request (edit only, no export) is started from another app → "${demo.responseText}"`)
  : fail(`demo hook: ${JSON.stringify(demo)}`);
const unclear = await hook("voiceos_hook_transcript", {
  hookApiVersion: 1, event: "transcript", source: "voice", frontmostApp: { name: "Slack" },
  transcript: "Clean up my latest recording and add music",
});
unclear.decision !== "handled" ? ok("a request Cut! doesn't fully understand goes to the agent instead") : fail(`claimed: ${JSON.stringify(unclear)}`);
await new Promise((r) => setTimeout(r, 1_500)); // the whole edits finish in the background
if (!live) {
  calls.includes("say:hook") ? ok("the whole edit ran through the backend's parser") : fail("whole edit never reached /api/say");
}

const done = await hook("voiceos_hook_turn_complete", {
  hookApiVersion: 1, event: "turnComplete", transcript: "remove the dead air", responseText: "Done",
  tools: [{ tool: "remove_fillers", status: "done" }],
});
JSON.stringify(done) === "{}" ? ok("turnComplete hook accepted") : fail(`turnComplete: ${JSON.stringify(done)}`);

if (!live) {
  const ready = reminders.filter((r) => r.actions?.length === 2);
  const finished = reminders.filter((r) => /^Cut! finished editing demo raw\.mp4 in 9 seconds\. Press play in Cut! to watch it\.$/.test(r.message));
  ready.length === 4
    ? ok(`export, make_short, direct and the instant whole edit each sent a ready reminder: "${ready[0].message}"`)
    : fail(`expected four ready reminders, got ${JSON.stringify(reminders)}`);
  finished.length === 1 && reminders.length === 5
    ? ok(`an edit-only job says when it's really finished: "${finished[0].message}"`)
    : fail(`expected one "finished editing" reminder for the edit-only job, got ${JSON.stringify(reminders)}`);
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
