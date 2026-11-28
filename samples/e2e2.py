import asyncio, json, time, httpx, websockets
B = "http://localhost:8000"
c = httpx.Client(timeout=180)

def cmd(name, args=None, src="tool"):
    r = c.post(f"{B}/api/cmd/{name}", json={"args": args or {}, "source": src})
    j = r.json()
    print(f"[{r.status_code}] {name} {args or ''}: {j.get('message') or j.get('error')}")
    return j

def state():
    return c.get(B + "/api/state").json()["project"]

async def main():
    r = c.post(B + "/api/import", json={"path": r"C:\Users\teghv\Documents\Cool-Stuff\Projects\CANtutor-Terminal-X26\samples\demo.mp4"})
    print("import", r.status_code)
    for _ in range(90):
        await asyncio.sleep(2)
        p = state()
        if p and p["status"] in ("ready", "error") and p.get("transcript_status", "x") != "pending":
            if p["status"] == "error" or p.get("words") is not None: break
    p = state()
    print("keys", sorted(p.keys()))
    words = p.get("transcript") or p.get("words") or []
    print("status", p["status"], "n_words", len(words))
    print(" ".join(w["text"] for w in words)[:300])

    async with websockets.connect("ws://localhost:8000/ws") as ws:
        await ws.recv()
        async def at(t, playing=True):
            await ws.send(json.dumps({"type": "playhead", "src": t, "out": t, "playing": playing}))
            await asyncio.sleep(0.2)
        # hover over nothing; playhead mid-clip
        await at(6.0)
        cmd("cut_here")
        await at(3.0); cmd("zoom_here")
        await at(9.0); cmd("slowmo_here")
        await at(4.0); cmd("caption_here", {"text": "bro what"})
        await at(7.0); cmd("mark_here")
        cmd("nudge_last", {"direction": "earlier"})
        cmd("undo"); cmd("redo")
        cmd("remove_fillers")
        cmd("find", {"query": "the price"})   # semantic -> Backboard LLM (one small call)
        cmd("set_caption_style", {"style": "tiktok"})
        cmd("save_style", {"name": "test"})
        cmd("status")
        j = cmd("export", {"platform": "tiktok"})
        print("export result:", json.dumps(j.get("result"))[:300])
    print("final duration/edits:", state().get("duration"))

asyncio.run(main())
