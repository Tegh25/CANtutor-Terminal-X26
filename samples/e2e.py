import httpx, time, json, sys
B = "http://localhost:8000"
c = httpx.Client(timeout=120)
def show(label, r):
    try: j = r.json()
    except Exception: j = r.text
    print(f"[{r.status_code}] {label}: {json.dumps(j)[:300]}")
    return j

r = c.post(B + "/api/import", json={"path": r"C:\Users\teghv\Documents\Cool-Stuff\Projects\CANtutor-Terminal-X26\samples\demo.mp4"})
show("import", r)
for _ in range(40):
    time.sleep(2)
    p = c.get(B + "/api/state").json().get("project")
    if p and p.get("status") in ("ready", "error"):
        break
p = c.get(B + "/api/state").json()["project"]
print("status", p.get("status"), "duration", p.get("duration"), "transcriber", p.get("transcriber"), "words", len(p.get("words", [])), "error", p.get("error"))
print("keys", list(p.keys()))
print("words:", " ".join(w.get("text", w.get("word", "?")) for w in p.get("words", []))[:400])

def cmd(name, args=None, **kw):
    body = {"args": args or {}, "source": "web", **kw}
    return show(name, c.post(f"{B}/api/cmd/{name}", json=body))

cmd("status")
cmd("cut_now") if False else None
cmd("cut_here", {"at": 5.0}) 
cmd("zoom_here", {"at": 3.0})
cmd("slowmo_here", {"at": 8.0})
cmd("caption_here", {"text": "bro what", "at": 4.0})
cmd("mark_here", {"at": 6.0})
cmd("undo")
cmd("redo")
cmd("reframe", {"aspect": "9:16"})
cmd("remove_fillers")
cmd("find", {"query": "the price"})
cmd("status")
cmd("export", {"platform": "tiktok"})
