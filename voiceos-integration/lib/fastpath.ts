/**
 * The "right here" fast path. The VoiceOS `transcript` hook sees the final
 * Agent Mode transcript before the agent runs; short directing commands are
 * recognised here and sent straight to the backend so the agent never runs,
 * which removes the routing latency that would make every cut land late.
 */

export interface FastCommand {
  tool: string;
  args: Record<string, unknown>;
}

const RULES: Array<[RegExp, (m: RegExpMatchArray) => FastCommand]> = [
  [/^(play|play it|roll it|action|resume)$/, () => ({ tool: "playback", args: { action: "play" } })],
  [/^(pause|stop|hold on|hold it)$/, () => ({ tool: "playback", args: { action: "pause" } })],
  [/^(from the top|restart|play from the (start|top|beginning))$/, () => ({ tool: "playback", args: { action: "restart" } })],
  [/^(cut|cut here|cut it|cut it here|cut there|split|split this|split here)$/, () => ({ tool: "cut_here", args: {} })],
  [/^(zoom|zoom here|zoom in|zoom in here|punch in|punch in here)$/, () => ({ tool: "zoom_here", args: {} })],
  [/^(slow ?mo|slow ?mo this|slow ?mo here|slow motion|slow motion here|slow this down|slow it down)$/,
    () => ({ tool: "slowmo_here", args: {} })],
  [/^(mark|mark this|mark here|mark it|bad take|keep that|keep this)$/, (m) => ({
    tool: "mark_here",
    args: { label: m[1] === "bad take" ? "bad take" : m[1].startsWith("keep") ? "keep" : "marker" },
  })],
  [/^(delete this|delete this part|delete that|cut this out|cut that out|remove this)$/,
    () => ({ tool: "delete_here", args: {} })],
  [/^(undo|undo that|go back)$/, () => ({ tool: "undo", args: {} })],
  [/^(redo|redo that|put it back)$/, () => ({ tool: "redo", args: {} })],
  [/^(earlier|a bit earlier|a little earlier|too late)$/, () => ({ tool: "nudge_last", args: { direction: "earlier" } })],
  [/^(later|a bit later|a little later|too early)$/, () => ({ tool: "nudge_last", args: { direction: "later" } })],
  [/^caption (.{1,80}?) (here|now)$/, (m) => ({ tool: "caption_here", args: { text: m[1] } })],
];

export function normalize(transcript: string): string {
  return transcript
    .toLowerCase()
    .replace(/[“”"'.,!?;:]/g, "")
    .replace(/-/g, " ")
    .replace(/^(okay|ok|and|now|alright|right|please)\s+/, "")
    .replace(/\s+(please|now)$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseFastCommand(transcript: string): FastCommand | null {
  const text = normalize(transcript);
  if (!text || text.split(" ").length > 14) return null;
  for (const [re, build] of RULES) {
    const m = text.match(re);
    if (m) return build(m);
  }
  return null;
}
