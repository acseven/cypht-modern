"""LAB ONLY: list performance in real Chrome with 10,000 synthetic messages.
The list endpoint is answered by the test (page.route) so only the client is measured."""
import asyncio, base64, json, sys
from playwright.async_api import async_playwright

BASE = "http://127.0.0.1:8080/"
TOTAL, PAGE = 10_000, 500

def page(offset):
    msgs = []
    for i in range(offset, min(TOTAL, offset + PAGE)):
        msgs.append({"id": f"pe:494e424f58:{i}", "account": "personal", "folder": "494e424f58", "uid": str(i),
            "from": {"name": f"Sender {i}", "email": f"r{i}@lab.test"}, "to": [], "subject": f"Message number {i}",
            "date": f"2026-{12 - (i // 900) % 12:02d}-{(i % 28) + 1:02d}T10:{i % 60:02d}:00Z", "preview": "Message preview text",
            "size": 1000, "unread": i % 3 == 0, "flagged": i % 17 == 0, "answered": False, "draft": False,
            "has_attachment": False, "important": False, "message_id": "", "in_reply_to": ""})
    nxt = offset + PAGE
    cur = base64.urlsafe_b64encode(json.dumps({"v": 1, "o": {"x": nxt}}).encode()).decode().rstrip("=") if nxt < TOTAL else None
    body = {"v": 1, "messages": msgs, "next_cursor": cur, "total": TOTAL, "unavailable": [], "count": len(msgs)}
    return json.dumps({"modern": json.dumps(body)})

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        ctx = await b.new_context(viewport={"width": 1440, "height": 900})
        pg = await ctx.new_page()
        await pg.goto(BASE)
        await pg.fill("#username", "labuser"); await pg.fill("#password", "labpass")
        await pg.click("input[type=submit], button[type=submit]"); await pg.wait_for_load_state("networkidle")

        async def handle(route):
            post = route.request.post_data or ""
            from urllib.parse import parse_qs
            q = parse_qs(post)
            off = 0
            if "modern_cursor" in q:
                c = q["modern_cursor"][0]; c += "=" * (-len(c) % 4)
                off = json.loads(base64.urlsafe_b64decode(c))["o"]["x"]
            await route.fulfill(status=200, content_type="application/json", body=page(off))
        await pg.route("**/?page=ajax_modern_list*", handle)
        await pg.goto(BASE + "?page=modern")
        await pg.wait_for_selector("[role=option]")
        # Load everything by scrolling the list to the bottom repeatedly.
        for _ in range(60):
            n = int(await pg.locator("[role=option]").first.get_attribute("aria-setsize"))
            if n >= TOTAL: break
            await pg.evaluate("document.querySelector('.rows').scrollTop = 1e9")
            await pg.wait_for_timeout(150)
        n = int(await pg.locator("[role=option]").first.get_attribute("aria-setsize"))
        await pg.evaluate("document.querySelector('.rows').scrollTop = 0")
        # Main-thread work per step (script, style, layout), not frame times: the lab draws in software,
        # so its frames are slow even with nothing moving. Best of two passes, so warm-up does not count.
        cdp = await ctx.new_cdp_session(pg)
        await cdp.send("Performance.enable")

        async def work_ms(steps, js):
            async def busy():
                return next(m["value"] for m in (await cdp.send("Performance.getMetrics"))["metrics"] if m["name"] == "TaskDuration")
            best = None
            for _ in range(2):
                t0 = await busy()
                await pg.evaluate("async (n) => { for (let i = 0; i < n; i++) { " + js + "; await new Promise(r => requestAnimationFrame(r)); } }", steps)
                ms = (await busy() - t0) * 1000 / steps
                best = ms if best is None else min(best, ms)
            return round(best, 1)

        t = {"msPerKey": await work_ms(50, "window.dispatchEvent(new KeyboardEvent('keydown', {key: 'j'}))"),
             "msPerScroll": await work_ms(40, "document.querySelector('.rows').scrollTop += 2000"),
             "domRows": await pg.locator(".vlist [role=option]").count()}
        await b.close()
    print(json.dumps({"rows": n, **t}))

asyncio.run(main())
