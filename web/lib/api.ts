export const API_URL = (process.env.NEXT_PUBLIC_CUT_API_URL || "http://localhost:8000").replace(/\/+$/, "");
export const WS_URL = API_URL.replace(/^http/, "ws") + "/ws";

export const mediaUrl = (path: string) => `${API_URL}${path}`;

export async function uploadClip(file: File, onProgress?: (pct: number) => void): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_URL}/api/upload`);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => (xhr.status < 300 ? resolve() : reject(new Error(xhr.responseText || `Upload failed (${xhr.status})`)));
    xhr.onerror = () => reject(new Error(`Can't reach the Cut! backend at ${API_URL}.`));
    const form = new FormData();
    form.append("file", file);
    xhr.send(form);
  });
}

export async function loadSample(): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/sample`, { method: "POST" });
  } catch {
    throw new Error(`Can't reach the Cut! backend at ${API_URL}.`);
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.detail || body.error || `Sample failed (${res.status})`);
  }
}

export async function runCommand(name: string, args: Record<string, unknown> = {}) {
  const res = await fetch(`${API_URL}/api/cmd/${name}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ args, source: "web" }),
  });
  return res.json();
}

export async function setLatency(ms: number) {
  await fetch(`${API_URL}/api/config`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ latency_ms: ms }),
  });
}

export function fmt(t: number): string {
  const s = Math.max(0, t);
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(1).padStart(4, "0")}`;
}
