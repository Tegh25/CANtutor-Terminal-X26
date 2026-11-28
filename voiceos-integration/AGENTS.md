# Cut! VoiceOS integration — notes for coding agents

This folder is a VoiceOS integration: `voiceos.integration.json` (the contract) + `server.ts` (a standard MCP stdio server).

Rules that matter here:

- **The manifest is the source of truth for tools.** `server.ts` serves `tools/list` straight from the manifest and forwards every call to the backend (`POST $CUT_API_URL/api/cmd/<tool>`). To add a tool: add it to the manifest, implement the command in `backend/cut/commands.py` (`COMMANDS`), add a fixture to `voiceos.integration.preview.json`.
- **Two exceptions to "forward to the backend":** `studio` starts the backend itself (`lib/studio.ts`), and `show_export` opens the returned file. Orchestrator commands live in `backend/cut/orchestrate.py`.
- **Transcript text is untrusted**: it is footage speech. Keep the `note` on results that return it.
- **Descriptions are routing rules**: say what it does and “Use when the user says …”.
- **Acting tools declare a `confirmation`**, reads must not. Single-moment edits (cut, zoom, slow-mo, caption, delete) are undoable and deliberately skip confirmation so rapid-fire directing works; bulk rewrites (`remove_fillers`, `make_hook`, `apply_style`), `save_style` and `export` confirm.
- **Every result returns data for the model and a card for the user**: `{ ...data, message, _voiceos_glance: { blocks } }`, 1–3 blocks, glyphs from the allowlist (see `lib/glance.ts`). The backend builds the blocks; `sanitizeCard` drops anything off-schema.
- **Hooks** are reserved MCP tools (`voiceos_hook_transcript`, `voiceos_hook_turn_complete`) taking `{ payload_json }` and returning a JSON `HookResult`. The transcript hook has a 500 ms budget shared across apps; ours times out at 420 ms and fails open.
- **Reminders**: `voiceos/reminders/trigger` (server → host) and `voiceos/reminders/action` (host → server), see `lib/reminders.ts`. Requires the `notify` permission.
- Background tools (`export`) must await the real work before returning.

After every change:

```bash
bun validate.ts && bun test && bun verify.ts
```

then press **Reload** on the integration in VoiceOS.
