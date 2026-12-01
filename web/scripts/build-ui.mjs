// Build the static site the backend serves (web/out), with the API on the same address.
import { spawnSync } from "node:child_process";

const env = { ...process.env, CUT_STATIC_EXPORT: "1", NEXT_PUBLIC_CUT_API_URL: "" };
const res = spawnSync(process.platform === "win32" ? "npx.cmd" : "npx", ["next", "build"], { stdio: "inherit", env, shell: process.platform === "win32" });
process.exit(res.status ?? 1);
