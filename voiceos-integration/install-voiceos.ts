/**
 * Put this integration into VoiceOS when your VoiceOS build has no
 * "Install from folder" button (VoiceOS 0.1.43 on Windows).
 *
 * VoiceOS only runs integrations from folders it created itself. So:
 *   1. In VoiceOS: Apps → Custom → Build anything → Create, describe any tiny
 *      app (e.g. "one tool named ping that replies pong"), and Save it.
 *   2. bun install-voiceos.ts            finds that app's folder and turns it into Cut!
 *   3. In VoiceOS: Apps → Custom → My Apps, switch the app off and on, open it,
 *      and click "Try again". (0.1.43 has no Reload button; "Try again" is its
 *      reload-from-disk, shown after a failed start. The server exits once on
 *      purpose when the manifest changed, so the button appears.)
 *
 * Run it again after you change anything here. Never use the app's "Edit" or
 * "Auto-fix" in VoiceOS: they regenerate the folder.
 * It keeps what VoiceOS owns in that folder (the manifest `id`, the `runtime`
 * launcher and any files we don't ship), backs the original up once to
 * ~/.cut-studio/voiceos-backups, and records where this repo lives in
 * `.cut-project` so "Open Cut" can start the backend and editor from the copy.
 *
 *   bun install-voiceos.ts                   auto-detect the VoiceOS app folder
 *   bun install-voiceos.ts --into <folder>   use this folder
 *   bun install-voiceos.ts --list            show the app folders VoiceOS has
 *   bun install-voiceos.ts --dry-run         say what would change, change nothing
 *   bun install-voiceos.ts --repo <folder>   the repo path to record (default: this checkout)
 *   bun install-voiceos.ts --no-install      copy files only; skip bun install in the target
 */

import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const MANIFEST = "voiceos.integration.json";
const MARKER = ".cut-project";
const RELOAD_MARKER = ".cut-reload";

/** What we ship into the VoiceOS folder. Everything else there is left alone. */
const SHIP = [
  "server.ts",
  "lib",
  "package.json",
  "bun.lock",
  "tsconfig.json",
  "icon.svg",
  "voiceos.integration.preview.json",
  "verify.ts",
  "validate.ts",
  "AGENTS.md",
  "README.md",
];

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const option = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const dryRun = flag("--dry-run");
const REPO = option("--repo") ?? resolve(HERE, "..");

/** Where VoiceOS keeps the folders of apps it built or installed. */
export function voiceosRoots(): string[] {
  const appData = process.env.APPDATA || join(homedir(), "AppData", "Roaming");
  const roots = [
    process.env.VOICEOS_APPS_DIR,
    join(appData, "VoiceOS", "custom-mcps"),
    join(appData, "VoiceOS", "integrations"),
    join(homedir(), "Library", "Application Support", "VoiceOS", "custom-mcps"),
    join(homedir(), "Library", "Application Support", "VoiceOS", "integrations"),
  ];
  return [...new Set(roots.filter((r): r is string => !!r && existsSync(r)))];
}

interface AppFolder {
  dir: string;
  id: string;
  name: string;
  ours: boolean;
}

function readJson(path: string): any {
  return JSON.parse(readFileSync(path, "utf8"));
}

/** Every folder under the roots (up to two levels down) that holds a manifest. */
export function appFolders(roots = voiceosRoots()): AppFolder[] {
  const found: AppFolder[] = [];
  const visit = (dir: string, depth: number) => {
    const manifest = join(dir, MANIFEST);
    if (existsSync(manifest)) {
      try {
        const m = readJson(manifest);
        found.push({ dir, id: String(m.id ?? "?"), name: String(m.name ?? basename(dir)), ours: existsSync(join(dir, MARKER)) });
      } catch {
        // unreadable manifest: not a folder we can use
      }
      return;
    }
    if (depth === 0) return;
    for (const entry of readdirSync(dir)) {
      const child = join(dir, entry);
      if (entry !== "node_modules" && statSync(child).isDirectory()) visit(child, depth - 1);
    }
  };
  for (const root of roots) visit(root, 2);
  return found;
}

function pickTarget(): string {
  const into = option("--into");
  if (into) {
    if (!existsSync(join(into, MANIFEST))) fail(`${into} has no ${MANIFEST}. Pick the folder VoiceOS made for your app.`);
    return resolve(into);
  }
  const apps = appFolders();
  const ours = apps.filter((a) => a.ours);
  if (ours.length === 1) return ours[0].dir;
  if (apps.length === 1) return apps[0].dir;
  if (!apps.length) {
    fail(
      "VoiceOS has no custom app folder yet.\n" +
        "  In VoiceOS: Apps → Custom → Build anything → Create, describe any tiny app\n" +
        '  (e.g. "one tool named ping that replies pong"), Save it, then run this again.\n' +
        `  Looked in: ${voiceosRoots().join(", ") || "(no VoiceOS app folders found)"}`,
    );
  }
  fail(`Several VoiceOS apps found; choose one with --into:\n${apps.map((a) => `  ${a.dir}  (${a.name}, ${a.id})`).join("\n")}`);
}

function fail(message: string): never {
  console.error(`✗ ${message}`);
  process.exit(1);
}

/** Our manifest, wearing the identity and launcher VoiceOS gave the folder. */
export function mergeManifest(ours: any, theirs: any): any {
  return { ...ours, id: theirs.id, runtime: theirs.runtime ?? ours.runtime };
}

function backup(target: string): string | null {
  if (existsSync(join(target, MARKER))) return null; // already Cut!; the first backup is the original app
  // Outside VoiceOS's folders, so VoiceOS never mistakes the copy for an app.
  const dest = join(homedir(), ".cut-studio", "voiceos-backups", `${basename(target)}-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  if (!dryRun) cpSync(target, dest, { recursive: true, filter: (src) => !src.includes("node_modules") });
  return dest;
}

function hasDeps(target: string): boolean {
  return ["@modelcontextprotocol/sdk", "zod"].every((p) => existsSync(join(target, "node_modules", ...p.split("/"), "package.json")));
}

function main() {
  if (flag("--list")) {
    const apps = appFolders();
    console.log(apps.length ? apps.map((a) => `${a.ours ? "★" : " "} ${a.dir}  (${a.name}, ${a.id})`).join("\n") : "No VoiceOS app folders found.");
    return;
  }
  const target = pickTarget();
  if (resolve(target) === resolve(HERE)) fail("That's this repo folder. Point --into at the folder VoiceOS made.");

  const theirs = readJson(join(target, MANIFEST));
  const ours = readJson(join(HERE, MANIFEST));
  const merged = mergeManifest(ours, theirs);
  console.log(`Cut! → ${target}`);
  console.log(`  keeps VoiceOS id      ${merged.id}`);
  console.log(`  keeps VoiceOS runtime ${JSON.stringify(merged.runtime)}`);

  const saved = backup(target);
  if (saved) console.log(`  backed up original   ${saved}`);
  for (const item of SHIP) {
    const src = join(HERE, item);
    if (!existsSync(src)) continue;
    if (!dryRun) cpSync(src, join(target, item), { recursive: true, force: true });
  }
  const manifestChanged = JSON.stringify(theirs) !== JSON.stringify(merged);
  if (!dryRun) {
    writeFileSync(join(target, MANIFEST), `${JSON.stringify(merged, null, 2)}\n`);
    writeFileSync(join(target, MARKER), `${REPO}\n`);
    if (manifestChanged) writeFileSync(join(target, RELOAD_MARKER), "exit once so VoiceOS offers Try again\n");
  }
  console.log(`  copied               ${SHIP.filter((i) => existsSync(join(HERE, i))).join(", ")}`);
  console.log(`  repo (for "Open Cut") ${REPO}`);

  // Install this repo's exact packages (bun.lock) natively in the target. VoiceOS's
  // launcher only installs when node_modules is missing, so it would keep stale ones.
  if (!dryRun && !flag("--no-install")) {
    console.log("  installing packages  bun install");
    const res = spawnSync(process.execPath, ["install", "--frozen-lockfile"], { cwd: target, stdio: "inherit" });
    if (res.status !== 0 || !hasDeps(target)) fail(`bun install failed in ${target}. Run it there yourself, then press Reload.`);
  }
  const app = theirs.name ?? "your app";
  console.log(`
${dryRun ? "Dry run: nothing changed." : "Done."} Now in VoiceOS: Apps → Custom → My Apps → "${app}":
  1. switch it off and on (restarts the server with the new code)
${manifestChanged ? `  2. open it and click "Try again" (loads the new manifest: ${ours.tools.length} tools, hooks, voice shortcuts)
` : "  (the manifest didn't change, so that's all)\n"}Then turn on Transcript access on its page for instant commands, and keep the studio tab
in front when you talk.`);
}

if (import.meta.main) main();
