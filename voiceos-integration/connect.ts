/**
 * Check that everything VoiceOS needs is in place, then print how to connect.
 *
 *   bun connect.ts            check and print the steps
 *   bun connect.ts --reveal   also show this folder in Finder, ready to pick
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { findEditor, health, projectDir, studioPage } from "./lib/studio.ts";
import { validateManifest } from "./validate.ts";

const here = fileURLToPath(new URL(".", import.meta.url));
const root = projectDir();
const win = process.platform === "win32";
let missing = 0;

function check(ok: boolean, label: string, fix: string) {
  console.log(ok ? `  ✓ ${label}` : `  ✗ ${label}  →  ${fix}`);
  if (!ok) missing++;
}

console.log("Cut! × VoiceOS\n");
const manifest = JSON.parse(readFileSync(join(here, "voiceos.integration.json"), "utf8"));
check(validateManifest(manifest).length === 0, `manifest valid (${manifest.tools.length} tools)`, "bun validate.ts");
check(existsSync(join(here, "node_modules", "@modelcontextprotocol")), "integration packages", "bun install");
check(existsSync(join(root, "backend", ".venv", win ? "Scripts/python.exe" : "bin/python")), "backend installed",
  "run scripts/dev.sh once");
check(existsSync(join(root, "web", "node_modules", "next")), "web app installed", "npm install in web/");
const ffmpeg = ["ffmpeg", "/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"].some(
  (cmd) => spawnSync(cmd, ["-version"], { stdio: "ignore" }).status === 0);
check(ffmpeg, "ffmpeg", "brew install ffmpeg");

const [backend, editor] = await Promise.all([health(), findEditor()]);
console.log(`\n  backend: ${backend ? "running" : "off"}   editor: ${editor ? studioPage(editor) : "off"}   (say “open Cut” to start them)`);

console.log(`
Connect to VoiceOS
  If your VoiceOS has Apps → Custom → Install from folder: pick ${here}
  If it doesn't (VoiceOS 0.1.43 on Windows):
    1. Apps → Custom → Build anything → Create: "one tool named ping that replies pong" → Save & close
    2. bun install-voiceos.ts        (turns that app into Cut!, keeps VoiceOS's id and launcher)
    3. In My Apps: switch it off and on, open it, click "Try again"
  Then say "Turn my latest recording into a TikTok".

`);
console.log(`Any other MCP client (stdio) can use the same server:
${JSON.stringify({ mcpServers: { cut: { command: process.execPath, args: [join(here, "server.ts")] } } }, null, 2)}
`);

if (process.argv.includes("--reveal") && process.platform === "darwin") spawnSync("open", ["-R", join(here, "voiceos.integration.json")]);
process.exit(missing ? 1 : 0);
