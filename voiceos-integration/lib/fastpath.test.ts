import { describe, expect, test } from "bun:test";
import { isBrowserInFront, isWholeEditRequest, parseFastCommand } from "./fastpath.ts";

describe("browser in front (works on macOS and Windows)", () => {
  test.each([
    [{ bundleId: "com.google.Chrome", name: "Google Chrome" }],
    [{ bundleId: "com.brave.Browser" }],
    [{ bundleId: "company.thebrowser.Browser", name: "Arc" }],
    [{ name: "brave" }],
    [{ name: "chrome.exe" }],
    [{ name: "msedge.exe" }],
    [{ name: "Microsoft Edge" }],
    [{ name: "firefox" }],
    [undefined],
    [{}],
  ])("%j → yes", (app) => expect(isBrowserInFront(app)).toBe(true));

  test.each([
    [{ bundleId: "com.microsoft.VSCode", name: "Visual Studio Code" }],
    [{ name: "Cursor" }],
    [{ name: "WINWORD.EXE" }],
    [{ name: "explorer.exe" }],
  ])("%j → no", (app) => expect(isBrowserInFront(app)).toBe(false));
});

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
    ["Next sentence.", "focus", { move: "next" }],
    ["Select this", "focus", { move: "here" }],
    ["Select sentence three", "focus", { number: 3 }],
    ["Focus on sentence 12", "focus", { number: 12 }],
    ["Clear focus", "focus", { move: "clear" }],
    ["Select all the files", null],
    ["Open Cut", null], // starting the studio can outlast the hook budget
  ];
  for (const [input, tool, args] of cases) {
    test(input, () => {
      const got = parseFastCommand(input);
      expect(got?.tool ?? null).toBe(tool);
      if (args) expect(got?.args).toMatchObject(args);
    });
  }
});

import { openCommand } from "../server.ts";

describe("export open commands", () => {
  test("macOS reveals in Finder", () => expect(openCommand("/x/exports/a.mp4", true, "darwin")).toEqual(["open", ["-R", "/x/exports/a.mp4"]]));
  test("Windows selects in Explorer", () =>
    expect(openCommand("C:\\x\\exports\\a.mp4", true, "win32")).toEqual(["explorer.exe", ["/select,C:\\x\\exports\\a.mp4"]]));
  test("Windows plays with the default app", () =>
    expect(openCommand("C:\\x\\exports\\a.mp4", false, "win32")[0]).toBe("cmd.exe"));
});

describe("exact times are absolute", () => {
  const cases: Array<[string, string, Record<string, unknown>]> = [
    ["Go to 30 seconds.", "seek", { time: "30 seconds" }],
    ["Jump to 1:15.", "seek", { time: "1:15" }],
    ["Go to the start.", "seek", { time: "0" }],
    ["Go to twenty two seconds.", "seek", { time: "22 seconds" }],
    ["Take me to the 45 second mark.", "seek", { time: "45 second" }],
    ["Cut at 22 seconds.", "cut_here", { at: "22 seconds" }],
    ["Add a cut at 20 seconds.", "cut_here", { at: "20 seconds" }],
    ["Cut at 1 minute 5.", "cut_here", { at: "1 minute 5" }],
    ["Cut at 22.5 seconds in the original.", "cut_here", { at: "22.5 seconds", timeline: "original" }],
    ["Zoom in at 12 seconds.", "zoom_here", { at: "12 seconds" }],
    ["Slow-mo at 40 seconds.", "slowmo_here", { at: "40 seconds" }],
    ["Mark at a minute.", "mark_here", { at: "1 minute" }],
  ];
  for (const [said, tool, args] of cases) {
    test(said, () => {
      expect(parseFastCommand(said)).toEqual({ tool, args });
    });
  }
  test("plain commands still work", () => {
    expect(parseFastCommand("Cut.")?.tool).toBe("cut_here");
    expect(parseFastCommand("Focus the next one")?.tool).toBe("focus");
    expect(parseFastCommand("Select sentence three")?.args).toEqual({ target: "sentence", number: 3 });
  });
});

describe("whole-edit requests (handled from any app)", () => {
  test("the demo sentence counts", () => {
    expect(isWholeEditRequest("Clean up my latest recording, remove the pauses and filler words, add captions and export it.")).toBe(true);
    expect(isWholeEditRequest("Remove the long pauses in my video")).toBe(true);
    expect(isWholeEditRequest("add captions to the clip and export it")).toBe(true);
  });
  test("the final demo request and its variations count", () => {
    for (const said of [
      "Open Cut, import my latest video from Downloads, remove pauses and filler words, smooth the cuts and add yellow captions.",
      "Open Cut. Import my latest video from Downloads. Remove pauses and filler words. Smooth the cuts, and add yellow captions.",
      "Launch Cut, grab the most recent video from my downloads, cut out the pauses and ums, smooth the jump cuts and give it yellow captions.",
      "Open Cut, import my latest downloaded video, get rid of the silences and filler words, make the cuts smoother and add yellow highlighted captions.",
      "Smooth the cuts in my latest video",
    ]) {
      expect(isWholeEditRequest(said)).toBe(true);
    }
  });
  test("ordinary speech in other apps doesn't", () => {
    expect(isWholeEditRequest("Clean up my inbox")).toBe(false);
    expect(isWholeEditRequest("Export the spreadsheet as PDF")).toBe(false);
    expect(isWholeEditRequest("What's the weather?")).toBe(false);
  });
});
