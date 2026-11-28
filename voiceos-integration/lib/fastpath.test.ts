import { describe, expect, test } from "bun:test";
import { isBrowserInFront, parseFastCommand } from "./fastpath.ts";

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
