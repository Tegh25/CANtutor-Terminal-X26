/**
 * Dev-only: turn a typed phrase into a command, so the editor can be tested
 * without VoiceOS (open the editor with ?dev=1). In production the phrase
 * goes through VoiceOS: the transcript hook / fast intents / the agent.
 */
export function phraseToCommand(input: string): { name: string; args: Record<string, unknown> } | null {
  const t = input.toLowerCase().replace(/[.!?]/g, "").trim();
  const rules: Array<[RegExp, (m: RegExpMatchArray) => { name: string; args: Record<string, unknown> }]> = [
    [/^(play|action|roll it)$/, () => ({ name: "playback", args: { action: "play" } })],
    [/^(pause|stop)$/, () => ({ name: "playback", args: { action: "pause" } })],
    [/^(from the top|restart)$/, () => ({ name: "playback", args: { action: "restart" } })],
    [/^(cut|cut here|split)$/, () => ({ name: "cut_here", args: {} })],
    [/^(zoom|zoom here|zoom in)$/, () => ({ name: "zoom_here", args: {} })],
    [/^slow[- ]?mo( this)?$/, () => ({ name: "slowmo_here", args: {} })],
    [/^speed (this|it) up$/, () => ({ name: "speed_clip", args: { rate: 1.5 } })],
    [/^mark( this)?$/, () => ({ name: "mark_here", args: {} })],
    [/^delete( this)?( part)?$/, () => ({ name: "delete_here", args: {} })],
    [/^caption (.+) here$/, (m) => ({ name: "caption_here", args: { text: m[1] } })],
    [/^(bigger|smaller)$/, (m) => ({ name: "edit_caption", args: { size: m[1] } })],
    [/^make (this|it) (red|yellow|white|green|blue|pink|purple|orange|black|cyan)$/, (m) => ({ name: "edit_caption", args: { color: m[2] } })],
    [/^(earlier|later)$/, (m) => ({ name: "nudge_last", args: { direction: m[1] } })],
    [/^undo$/, () => ({ name: "undo", args: {} })],
    [/^redo$/, () => ({ name: "redo", args: {} })],
    [/remove .*(dead air|filler|um)/, () => ({ name: "remove_fillers", args: { include_silence: true } })],
    [/^find (where i talk about |where i mention )?(.+)$/, (m) => ({ name: "find", args: { query: m[2] } })],
    [/^make (this|that) the hook$/, () => ({ name: "make_hook", args: {} })],
    [/captions?.*punchline/, () => ({ name: "set_caption_style", args: { preset: "tiktok", highlight: "yellow", punchlines: true } })],
    [/captions/, () => ({ name: "set_caption_style", args: { preset: "tiktok" } })],
    [/vertical/, () => ({ name: "reframe", args: { aspect: "9:16" } })],
    [/square/, () => ({ name: "reframe", args: { aspect: "1:1" } })],
    [/landscape/, () => ({ name: "reframe", args: { aspect: "16:9" } })],
    [/save (my )?style/, () => ({ name: "save_style", args: { name: "usual" } })],
    [/do my usual/, () => ({ name: "apply_style", args: { name: "usual" } })],
    [/^export( for)? (tiktok|reels|shorts|youtube)$/, (m) => ({ name: "export", args: { platform: m[2] } })],
    [/^(status|how long is it( now)?)$/, () => ({ name: "status", args: {} })],
  ];
  for (const [re, build] of rules) {
    const m = t.match(re);
    if (m) return build(m);
  }
  return null;
}
