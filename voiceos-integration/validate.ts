/**
 * Manifest validator implementing the rules in the VoiceOS manifest reference
 * (docs.voiceos.com/integrations/reference/manifest). Use the official CLI when
 * you have it: `bunx @voiceos/integration-sdk validate voiceos.integration.json`.
 *
 *   bun validate.ts [voiceos.integration.json]
 */

import { readFileSync } from "node:fs";

export function validateManifest(m: any): string[] {
  const errors: string[] = [];
  const err = (path: string, msg: string) => errors.push(`${path}: ${msg}`);
  const isStr = (v: unknown) => typeof v === "string" && v.trim().length > 0;

  if (m.schemaVersion !== 1) err("schemaVersion", "must be the literal 1");
  if (!/^[a-z0-9]+(\.[a-z0-9-]+)+$/.test(m.id ?? "")) err("id", "must be reverse-DNS, e.g. com.you.app");
  if (!/^\d+\.\d+\.\d+$/.test(m.version ?? "")) err("version", "must be semver major.minor.patch");
  if (!isStr(m.name)) err("name", "required");
  if (!isStr(m.summary) || m.summary.length > 140 || /\n/.test(m.summary)) err("summary", "1-140 chars, one line");
  if (!isStr(m.publisher?.id) || !isStr(m.publisher?.name)) err("publisher", "id and name are required");
  if ("verified" in (m.publisher ?? {})) err("publisher.verified", "is set by VoiceOS, never by the author");

  const rt = m.runtime ?? {};
  if (rt.kind === "local-mcp") {
    if (!isStr(rt.command)) err("runtime.command", "required for local-mcp");
  } else if (rt.kind === "remote-mcp") {
    if (!isStr(rt.url)) err("runtime.url", "required for remote-mcp");
  } else err("runtime.kind", "must be local-mcp or remote-mcp (hosted is reserved)");

  const perms: any[] = m.permissions ?? [];
  const kinds = new Set(perms.map((p) => p.kind));
  for (const [i, p] of perms.entries()) {
    if (!["network", "background", "notify", "store", "webhook", "transcript"].includes(p.kind)) {
      err(`permissions[${i}]`, `unknown kind '${p.kind}'`);
    }
    if (p.kind === "network" && (!Array.isArray(p.domains) || !p.domains.length)) {
      err(`permissions[${i}].domains`, "list the domains you call");
    }
    if (p.kind === "transcript" && !["agent", "dictation", "all"].includes(p.scope)) {
      err(`permissions[${i}].scope`, "must be agent, dictation or all");
    }
  }

  const hooks = m.hooks ?? {};
  const hookNames = Object.keys(hooks);
  for (const h of hookNames) {
    if (!["transcript", "dictation", "preToolUse", "postToolUse", "turnComplete"].includes(h)) {
      err(`hooks.${h}`, "unknown hook event");
    }
  }
  if (hookNames.length) {
    const scope = perms.find((p) => p.kind === "transcript")?.scope;
    if (!scope) err("hooks", "any hook requires the transcript permission");
    const agentHooks = hookNames.filter((h) => h !== "dictation");
    if (agentHooks.length && !["agent", "all"].includes(scope)) err("hooks", "agent hooks need transcript scope agent or all");
    if (hooks.dictation && !["dictation", "all"].includes(scope)) err("hooks.dictation", "needs transcript scope dictation or all");
    if (hooks.dictation && !(hooks.dictation.apps ?? []).length) err("hooks.dictation.apps", "dictation hooks must name their apps");
  }

  const prefNames = new Set<string>();
  for (const [i, p] of (m.preferences ?? []).entries()) {
    if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(p.name ?? "")) err(`preferences[${i}].name`, "invalid env-var name");
    if (!isStr(p.title)) err(`preferences[${i}].title`, "required");
    if (!["text", "password", "boolean", "select", "number"].includes(p.type)) err(`preferences[${i}].type`, "invalid");
    if (p.type === "select" && !(p.options ?? []).length) err(`preferences[${i}].options`, "select needs options");
    prefNames.add(p.name);
  }
  for (const f of m.auth?.fields ?? []) if (prefNames.has(f.key)) err(`auth.fields.${f.key}`, "clashes with a preference name");

  const vocab = m.asr?.vocabulary ?? [];
  if (vocab.length > 50) err("asr.vocabulary", "at most 50 terms");
  for (const t of vocab) if (!isStr(t) || t.length > 80 || t.includes(",")) err("asr.vocabulary", `bad term '${t}'`);

  const tools: any[] = m.tools ?? [];
  if (!tools.length) err("tools", "at least one tool");
  const byName = new Map<string, any>();
  for (const [i, t] of tools.entries()) {
    const p = `tools[${i}]`;
    if (!/^[a-z][a-z0-9_]*$/.test(t.name ?? "")) err(`${p}.name`, "snake_case starting with a letter");
    if (t.name?.startsWith("voiceos_hook_")) err(`${p}.name`, "voiceos_hook_ is reserved");
    if (byName.has(t.name)) err(`${p}.name`, "duplicate");
    byName.set(t.name, t);
    if (!isStr(t.description)) err(`${p}.description`, "required (it is the routing rule)");
    if (t.inputSchema?.type !== "object") err(`${p}.inputSchema`, "must be a JSON Schema object");
    if (t.execution?.mode === "background" && !kinds.has("background")) {
      err(`${p}.execution`, "background mode requires the background permission");
    }
    if (t.disabledReason !== undefined && (!isStr(t.disabledReason) || t.disabledReason.length > 200)) {
      err(`${p}.disabledReason`, "1-200 chars");
    }
    if (t.confirmation) errors.push(...validateView(t.confirmation, t.inputSchema ?? {}, `${p}.confirmation`));
  }

  const intents: any[] = m.intents ?? [];
  if (intents.length > 30) err("intents", "at most 30");
  const intentNames = new Set<string>();
  for (const [i, it] of intents.entries()) {
    const p = `intents[${i}]`;
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(it.name ?? "")) err(`${p}.name`, "invalid");
    if (intentNames.has(it.name)) err(`${p}.name`, "duplicate");
    intentNames.add(it.name);
    const tool = byName.get(it.tool);
    if (!tool) {
      err(`${p}.tool`, `'${it.tool}' is not a declared tool`);
      continue;
    }
    if (tool.execution?.mode === "background") err(`${p}.tool`, "background tools are excluded from fast intents");
    if (!isStr(it.description) || it.description.length > 1000) err(`${p}.description`, "1-1000 chars");
    const props = tool.inputSchema?.properties ?? {};
    const slots = it.slots ?? {};
    const fixed = it.fixedArgs ?? {};
    for (const k of [...Object.keys(slots), ...Object.keys(fixed)]) {
      if (!(k in props)) err(`${p}`, `slot/fixed arg '${k}' is not a property of ${it.tool}`);
    }
    for (const req of tool.inputSchema?.required ?? []) {
      if (!(req in fixed) && !slots[req]?.required) err(`${p}`, `required input '${req}' must be fixed or a required slot`);
    }
    const utter = it.utterances ?? {};
    if (!Object.keys(utter).length) err(`${p}.utterances`, "required");
    for (const [lang, list] of Object.entries<any>(utter)) {
      if (!Array.isArray(list) || !list.length || list.length > 20) err(`${p}.utterances.${lang}`, "1-20 examples");
      for (const u of list ?? []) {
        for (const [slot, def] of Object.entries<any>(slots)) {
          if (def.required && !(slot in fixed) && !u.includes(`{${slot}}`)) {
            err(`${p}.utterances.${lang}`, `'${u}' is missing {${slot}}`);
          }
        }
      }
    }
    if (!Object.keys(it.response ?? {}).length) err(`${p}.response`, "required");
  }
  return errors;
}

export function validateView(view: any, inputSchema: any, path: string): string[] {
  const errors: string[] = [];
  if (view?.schemaVersion !== 1 || !view.root) return [`${path}: needs { schemaVersion: 1, root }`];
  const props = inputSchema?.properties ?? {};
  let confirms = 0;
  let cancels = 0;
  let widgets = 0;
  let buttons = 0;
  const walk = (b: any, p: string) => {
    if (!b || typeof b !== "object") return;
    if (b.type === "canvas") errors.push(`${p}: canvas is reserved in schemaVersion 1`);
    if (b.type === "widget") widgets++;
    if (b.type === "button" || b.type === "actions") buttons++;
    if (b.role === "custom") errors.push(`${p}: role custom is reserved`);
    if (b.role === "confirm") confirms++;
    if (b.role === "cancel") cancels++;
    if (b.type === "select" && !(b.options ?? []).length) errors.push(`${p}: select needs options`);
    for (const v of Object.values(b)) {
      if (typeof v === "string") {
        for (const m of v.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)) {
          const root = m[1].split(".")[0];
          if (!(root in props)) errors.push(`${p}: binding {{${m[1]}}} is not an inputSchema property`);
        }
      }
    }
    for (const [k, v] of Object.entries(b)) {
      if (Array.isArray(v)) v.forEach((c, i) => walk(c, `${p}.${k}[${i}]`));
      else if (v && typeof v === "object") walk(v, `${p}.${k}`);
    }
  };
  walk(view.root, `${path}.root`);
  if (widgets > 1) errors.push(`${path}: at most one widget`);
  if (widgets && buttons) errors.push(`${path}: a widget view may not also contain buttons/actions`);
  if (!widgets && (confirms !== 1 || cancels !== 1)) errors.push(`${path}: exactly one confirm and one cancel`);
  return errors;
}

if (import.meta.main) {
  const file = process.argv[2] ?? "voiceos.integration.json";
  const errors = validateManifest(JSON.parse(readFileSync(file, "utf8")));
  if (errors.length) {
    console.error(`✗ ${file}\n` + errors.map((e) => `  - ${e}`).join("\n"));
    process.exit(1);
  }
  console.log(`✓ ${file} is valid`);
}
