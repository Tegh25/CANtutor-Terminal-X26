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
  path: string;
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

export interface CutState {
  type: "state";
  project: ProjectInfo | null;
  transcript?: { status: string; provider: string | null; error?: string | null };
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
  config: { latency_ms: number; transcribers: string[] };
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
