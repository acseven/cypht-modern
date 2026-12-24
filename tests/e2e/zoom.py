"""LAB ONLY: 200% browser zoom (1440x900 window = 720x450 CSS px) and a large default text size (24px)."""
import asyncio, json, sys
from playwright.async_api import async_playwright
BASE = "http://127.0.0.1:8080/"
OUT = sys.argv[1] if len(sys.argv) > 1 else "/tmp/shots"

async def run(b, w, h, font=None, name=""):
    ctx = await b.new_context(viewport={"width": w, "height": h})
    pg = await ctx.new_page()
    await pg.goto(BASE); await pg.fill("#username", "labuser"); await pg.fill("#password", "labpass")
    await pg.click("input[type=submit], button[type=submit]"); await pg.wait_for_load_state("networkidle")
    await pg.goto(BASE + "?page=modern"); await pg.wait_for_selector("[role=option]")
    if font: await pg.add_style_tag(content=f"html{{font-size:{font}}}")
    await pg.wait_for_timeout(600)
    # Any text cut off horizontally inside controls that should never truncate?
    clipped = await pg.evaluate("""() => [...document.querySelectorAll('.tb, .nav-h, .list-h h1, .seg label, .version span')]
        .filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent.trim())""")
    hscroll = await pg.evaluate("document.documentElement.scrollWidth > innerWidth + 1")
    await pg.screenshot(path=f"{OUT}/{name}.png")
    return {"clipped": clipped, "page_scrolls_sideways": hscroll}

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        r = {"zoom200": await run(b, 720, 450, name="zoom200"), "largetext": await run(b, 1440, 900, "24px", "largetext")}
        await b.close()
    print(json.dumps(r))
asyncio.run(main())
