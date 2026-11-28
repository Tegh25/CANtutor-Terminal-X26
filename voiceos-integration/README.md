# Cut! — VoiceOS integration

Install: VoiceOS → Settings → Agent Mode → Integrations → **Install from folder** → this folder. Needs [Bun](https://bun.sh) and the Cut! backend running (`scripts/dev.sh` from the repo root).

```bash
bun install
bun validate.ts       # manifest rules
bun test              # fast-path parser
bun verify.ts         # MCP smoke test (mock backend)
bun verify.ts --live  # against the running backend
```

| Piece | File |
|---|---|
| Manifest: 21 tools, 18 fast intents, hooks, permissions, setup fields | `voiceos.integration.json` |
| MCP server (stdio) | `server.ts` |
| Glance card helpers + validator | `lib/glance.ts` |
| Backend client | `lib/backend.ts` |
| Transcript-hook fast path (“cut”, “zoom here”, “undo”…) | `lib/fastpath.ts` |
| Reminders wire protocol (export done → Show in Finder / Play it) | `lib/reminders.ts` |

Setup fields (injected as env vars): `CUT_API_URL` (default `http://localhost:8000`), `CUT_FAST_HOOK` (instant commands on/off), `CUT_HOOK_OVERHEAD_MS` (timing offset).
