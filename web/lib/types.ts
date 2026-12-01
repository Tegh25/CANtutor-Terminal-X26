export interface Word {
  text: string;
  start: number;
  end: number;
}

export interface Sentence {
  index: number;
  i0: number;
  i1: number;
  start: number;
  end: number;
  text: string;
}

export interface Piece {
  index: number;
  src_start: number;
  src_end: number;
  rate: number;
  zoom: number;
  out_start: number;
  out_end: number;
  clip: number;
}

export interface CaptionEvent {
  id: string;
  kind: "auto" | "manual";
  word?: number;
  out_start: number;
  out_end: number;
  parts: { text: string; hl: boolean }[];
  color: string;
  highlight: string;
  size: number;
  preset: string;
}

export interface Plan {
  pieces: Piece[];
  out_duration: number;
  removed: [number, number][];
  splits: number[];
  aspect: string;
  captions: CaptionEvent[];
}

export interface Edit {
  id: string;
  type: "split" | "cut" | "zoom" | "slowmo" | "caption" | "move";
  [key: string]: unknown;
}

export interface EditList {
  source: string;
  duration: number;
  aspect: string;
  captionStyle: { preset: string; color: string; highlight: string; auto: boolean; punchlines: number[] };
  edits: Edit[];
  markers: { id: string; at: number; label: string }[];
}

export interface ExportFile {
  name: string;
  url: string;
  bytes: number;
  /** ffprobe's check of the finished file. */
  verified?: { duration: number; width: number; height: number; video: string; audio: string | null };
}

export interface ProjectInfo {
  id: string;
  filename: string;
  status: "uploaded" | "probing" | "processing" | "ready" | "error";
  error: string | null;
  duration: number;
  width: number;
  height: number;
  has_audio: boolean;
  media_url: string;
  proxy_ready: boolean;
}

/** A slow step as the backend measures it. done is null when it can't be measured. */
export interface Progress {
  stage: "transcribe" | "export";
  label: string;
  /** 0..0.99: never 1 until the step has finished and checked its own output. */
  done: number | null;
  elapsed: number;
  /** Seconds left, estimated from the rate so far; null until there's enough to go on. */
  eta: number | null;
  cancellable: boolean;
}

export interface CutState {
  type: "state";
  project: ProjectInfo | null;
  transcript?: { status: string; provider: string | null; error?: string | null; stage?: string | null; took?: number | null };
  words?: Word[];
  sentences?: Sentence[];
  silences?: [number, number][];
  editlist?: EditList | null;
  plan?: Plan | null;
  can_undo?: boolean;
  can_redo?: boolean;
  exports?: ExportFile[];
  styles: string[];
  /** What voice is pointing at; "this" resolves to it. */
  focus?: HoverTarget;
  /** Every saved state of the edit; labels[0] is the original. */
  history?: { labels: string[]; pointer: number } | null;
  progress?: Progress | null;
  config: {
    latency_ms: number;
    transcribers: string[];
    speech: { engine: string; model: string; installed: boolean; ready: boolean; download_mb: number | null };
    /** Phrasings covered by the parser's tests. */
    examples: string[];
  };
}

export type StepState = "pending" | "running" | "done" | "skipped" | "failed";

/** A request in plain words, as the backend actually runs it. */
export interface Job {
  id: string;
  heard: string;
  state: "queued" | "running" | "done" | "failed";
  took?: number;
  video?: string | null;
  steps: { label: string; state: StepState; message: string; took: number | null }[];
}

export interface CutEvent {
  type: "event";
  message: string;
  kind: string;
  ok: boolean;
  at: number;
  source?: string;
  seek?: number;
  seek_out?: number;
  export?: { url: string; name: string; label: string };
  /** Numbered videos to pick from, after "show my videos". */
  library?: LibraryItem[];
  /** A different video was just loaded. */
  opened?: boolean;
  control?: { action: "play" | "pause" | "restart" | "back" | "forward"; seconds: number };
  /** Measured seconds the command took on this computer. */
  took?: number;
  /** The words this came from (typed, mic or VoiceOS). */
  heard?: string;
  job?: Job;
  /** Post text from write_post (already on the clipboard). */
  post?: string;
  exports?: { url: string; name: string; label: string }[];
}

export interface LibraryItem {
  number: number;
  name: string;
  where: string;
  size_mb: number;
  modified: string;
}

export type HoverTarget =
  | { kind: "word"; index: number }
  | { kind: "sentence"; index: number }
  | { kind: "caption"; id: string }
  | { kind: "clip"; index: number }
  | null;
