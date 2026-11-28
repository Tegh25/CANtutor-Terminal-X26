import { describe, expect, test } from "bun:test";
import { parseFastCommand } from "./fastpath.ts";

describe("transcript fast path", () => {
  const cases: Array<[string, string | null, Record<string, unknown>?]> = [
    ["Cut.", "cut_here"],
    ["cut here", "cut_here"],
    ["Okay, cut!", "cut_here"],
    ["Zoom here.", "zoom_here"],
    ["Slow-mo this", "slowmo_here"],
    ["slow mo", "slowmo_here"],
    ["Mark this.", "mark_here"],
    ["Bad take", "mark_here", { label: "bad take" }],
    ["Delete this part", "delete_here"],
    ["Undo that.", "undo"],
    ["Action!", "playback", { action: "play" }],
    ["From the top.", "playback", { action: "restart" }],
    ["A bit earlier", "nudge_last", { direction: "earlier" }],
    ["Too early", "nudge_last", { direction: "later" }],
    ["Caption bro what here", "caption_here", { text: "bro what" }],
    ["Cut the cheese and send it to Sam", null],
    ["What's the weather?", null],
    ["Remove the dead air", null], // bulk edits go through the agent (confirmation card)
  ];
  for (const [input, tool, args] of cases) {
    test(input, () => {
      const got = parseFastCommand(input);
      expect(got?.tool ?? null).toBe(tool);
      if (args) expect(got?.args).toMatchObject(args);
    });
  }
});
