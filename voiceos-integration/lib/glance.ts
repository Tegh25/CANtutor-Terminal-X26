/**
 * VoiceOS glance cards: the wire format is `{ _voiceos_glance: { blocks } }`
 * spread into the tool's JSON result (VoiceOS strips it before the model
 * reads the result). The renderer silently drops off-schema blocks, so we
 * validate here and in verify.ts instead of finding out on stage.
 */

export type Block = Record<string, unknown> & { type: string };

export const GLYPHS = new Set(
  ("calendar clock timer bed car mail message music sun moon cloud rain star folder file globe pin phone " +
    "person heart bolt check x mic note list battery chart dollar home wifi coffee plane sparkle").split(" "),
);
const CHARTS = new Set(["bars", "line", "splitBar"]);
const TONES = new Set(["good", "bad", "neutral"]);

const str = (v: unknown, min: number, max: number) =>
  typeof v === "string" && v.trim().length >= min && v.trim().length <= max;

export function blockErrors(b: Block, path = "block"): string[] {
  const e: string[] = [];
  const need = (ok: boolean, msg: string) => {
    if (!ok) e.push(`${path} (${b.type}): ${msg}`);
  };
  const tone = (v: unknown) => v === undefined || TONES.has(v as string);
  const icon = (v: unknown) => v === undefined || GLYPHS.has(v as string);
  switch (b.type) {
    case "header":
      need(str(b.title, 1, 60), "title must be 1-60 chars");
      need(b.trailing === undefined || str(b.trailing, 1, 40), "trailing must be 1-40 chars");
      need(icon(b.icon), `icon '${b.icon}' is not in the glyph allowlist`);
      break;
    case "stats": {
      const items = b.items as any[];
      need(Array.isArray(items) && items.length >= 1 && items.length <= 3, "items must have 1-3 entries");
      for (const it of items ?? []) {
        need(str(it.label, 1, 48), "item label must be 1-48 chars");
        need(str(it.value, 1, 20), `item value '${it.value}' must be 1-20 chars`);
        need(it.delta === undefined || str(it.delta, 1, 12), "delta must be 1-12 chars");
        need(tone(it.tone), "bad tone");
      }
      break;
    }
    case "keyValue": {
      const pairs = b.pairs as any[];
      need(Array.isArray(pairs) && pairs.length >= 1 && pairs.length <= 5, "pairs must have 1-5 tuples");
      for (const p of pairs ?? []) {
        need(Array.isArray(p) && p.length === 2 && str(p[0], 1, 32) && str(p[1], 1, 64),
          `pair ${JSON.stringify(p)} must be [label 1-32, value 1-64]`);
      }
      break;
    }
    case "progress":
      need(typeof b.value === "number" && b.value >= 0, "value must be >= 0");
      need(tone(b.tone) && icon(b.icon), "bad tone or icon");
      break;
    case "list": {
      const rows = b.rows as any[];
      need(Array.isArray(rows) && rows.length >= 1 && rows.length <= 6, "rows must have 1-6 entries");
      for (const r of rows ?? []) need(str(r.title, 1, 60), "row title must be 1-60 chars");
      break;
    }
    case "bars":
      need(Array.isArray(b.labels) && (b.labels as any[]).length >= 2 && (b.labels as any[]).length <= 7, "2-7 labels");
      need(Array.isArray(b.values) && (b.values as any[]).length === (b.labels as any[])?.length, "values match labels");
      break;
    case "line":
      need(Array.isArray(b.points) && (b.points as any[]).length >= 2, "2+ points");
      break;
    case "splitBar":
      need(Array.isArray(b.segments) && (b.segments as any[]).length >= 2 && (b.segments as any[]).length <= 4, "2-4 segments");
      break;
    case "badges":
      need(Array.isArray(b.items) && (b.items as any[]).length >= 1 && (b.items as any[]).length <= 3, "1-3 items");
      break;
    case "countdown":
      need((b.until !== undefined) !== (b.seconds !== undefined), "exactly one of until/seconds");
      break;
    case "widget":
      need(str(b.html, 1, 300_000), "html must be 1-300000 chars");
      need(b.height === undefined || (typeof b.height === "number" && b.height >= 60 && b.height <= 420), "height 60-420");
      break;
    case "clock":
    case "divider":
    case "row":
      break;
    default:
      e.push(`${path}: unknown block type '${b.type}'`);
  }
  return e;
}

export function cardErrors(blocks: Block[]): string[] {
  if (!Array.isArray(blocks) || blocks.length < 1 || blocks.length > 3) return ["card must have 1-3 blocks"];
  const errs = blocks.flatMap((b, i) => blockErrors(b, `blocks[${i}]`));
  if (blocks.filter((b) => CHARTS.has(b.type)).length > 1) errs.push("at most one chart per card");
  return errs;
}

/** Keep only valid blocks (the renderer would drop the rest anyway); never return an empty card. */
export function sanitizeCard(blocks: Block[], fallbackTitle: string): Block[] {
  const ok = (blocks ?? []).filter((b) => blockErrors(b).length === 0).slice(0, 3);
  return ok.length ? ok : [{ type: "header", title: "Cut!", icon: "bolt", trailing: fallbackTitle.slice(0, 40) }];
}

export function glanceResult(blocks: Block[]) {
  if (blocks.length === 0 || blocks.length > 3) throw new Error("glanceResult: pass 1-3 blocks");
  return { _voiceos_glance: { blocks } };
}
