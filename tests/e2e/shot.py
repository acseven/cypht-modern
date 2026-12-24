"""LAB ONLY: sign in, open the Modern client, collect CSP violations and console errors, screenshot."""
import asyncio, sys, json
from playwright.async_api import async_playwright

BASE = "http://127.0.0.1:8080/"
OUT = sys.argv[1] if len(sys.argv) > 1 else "/tmp/modern.png"

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width": 1440, "height": 900})
        errors = []
        pg.on("console", lambda m: errors.append(f"{m.type}: {m.text}") if m.type in ("error", "warning") else None)
        pg.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
        pg.on("response", lambda r: errors.append(f"HTTP {r.status} {r.url}") if r.status >= 400 else None)
        await pg.goto(BASE)
        await pg.fill("#username", "labuser"); await pg.fill("#password", "labpass")
        await pg.click("input[type=submit], button[type=submit]")
        await pg.wait_for_load_state("networkidle")
        await pg.goto(BASE + "?page=modern")
        await pg.wait_for_selector("[role=option]", timeout=15000)
        await pg.wait_for_timeout(800)
        await pg.screenshot(path=OUT)
        # open the HTML message
        await pg.click("text=City Power")
        await pg.wait_for_selector("iframe.mailframe", timeout=10000)
        await pg.wait_for_timeout(600)
        await pg.screenshot(path=OUT.replace(".png", "-html.png"))
        frame = pg.frame_locator("iframe.mailframe")
        bold = await frame.locator("b").first.evaluate("e => getComputedStyle(e).fontWeight")
        margin = await frame.locator("body").evaluate("e => getComputedStyle(e).margin")
        print(json.dumps({"rows": await pg.locator("[role=option]").count(), "frame_bold": bold, "frame_body_margin": margin, "errors": errors}, indent=1))
        await b.close()

asyncio.run(main())
