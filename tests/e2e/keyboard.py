"""LAB ONLY: keyboard reach. Tab through the mail screen and Settings; every stop must show a focus ring,
and the main controls must be reachable without a mouse."""
import asyncio, json
from playwright.async_api import async_playwright
BASE = "http://127.0.0.1:8080/"
PROBE = """() => { const e = document.activeElement; if (!e || e === document.body) return null;
  const s = getComputedStyle(e); const ring = (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 1) || (s.boxShadow && s.boxShadow !== 'none');
  const r = e.getBoundingClientRect();
  return { name: (e.getAttribute('aria-label') || e.textContent || e.getAttribute('placeholder') || e.tagName).trim().slice(0, 40), ring, visible: r.width > 0 && r.height > 0 }; }"""

async def walk(pg, n):
    seen = []
    for _ in range(n):
        await pg.keyboard.press("Tab")
        s = await pg.evaluate(PROBE)
        if s: seen.append(s)
    return seen

async def main():
    out = {}
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width": 1440, "height": 900})
        await pg.goto(BASE); await pg.fill("#username", "labuser"); await pg.fill("#password", "labpass")
        await pg.click("input[type=submit], button[type=submit]"); await pg.wait_for_load_state("networkidle")
        for screen, url, n in (("mail", "?page=modern", 60), ("settings", "?page=modern#settings/accounts", 40)):
            await pg.goto(BASE + url); await pg.wait_for_timeout(1500)
            await pg.evaluate("() => document.activeElement && document.activeElement.blur()")
            seen = await walk(pg, n)
            out[screen] = {"names": [s["name"] for s in seen], "no_ring": [s["name"] for s in seen if not s["ring"]], "hidden": [s["name"] for s in seen if not s["visible"]]}
        await b.close()
    print(json.dumps(out))
asyncio.run(main())
