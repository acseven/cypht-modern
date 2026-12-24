"""LAB ONLY: M2 in real Chrome: right-click menu, drag a message onto a folder, undo, archive with the keyboard."""
import asyncio, json, sys
from playwright.async_api import async_playwright
BASE = "http://127.0.0.1:8080/"
OUT = sys.argv[1] if len(sys.argv) > 1 else "/tmp/shots"

async def main():
    r = {}
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = await (await b.new_context(viewport={"width": 1440, "height": 900})).new_page()
        errs = []
        pg.on("console", lambda m: errs.append(m.text) if m.type in ("error", "warning") else None)
        pg.on("pageerror", lambda e: errs.append(str(e)))
        await pg.goto(BASE); await pg.fill("#username", "labuser"); await pg.fill("#password", "labpass")
        await pg.click("input[type=submit], button[type=submit]"); await pg.wait_for_load_state("networkidle")
        await pg.goto(BASE + "?page=modern"); await pg.wait_for_selector("[role=option]")
        hosting = pg.locator("[role=option]", has_text="Cloud Hosting")
        await hosting.click(button="right")
        r["menu"] = await pg.locator("[role=menu]").is_visible()
        await pg.screenshot(path=f"{OUT}/m2-menu.png")
        await pg.keyboard.press("Escape")
        await pg.click("button[aria-label='Show folders of Work']")
        await hosting.drag_to(pg.locator(".nav-item.child", has_text="Invoices"))
        await pg.wait_for_selector(".toast", timeout=8000)
        r["toast"] = await pg.locator(".toast").inner_text()
        r["gone_from_list"] = await pg.locator("[role=option]", has_text="Cloud Hosting").count() == 0
        await pg.screenshot(path=f"{OUT}/m2-moved.png")
        await pg.keyboard.press("Control+z")
        await pg.locator(".toast", has_text="Undone").wait_for(timeout=8000)
        await pg.wait_for_selector("[role=option]:has-text('Cloud Hosting')", timeout=8000)
        r["back_after_undo"] = True
        await pg.locator("[role=option]", has_text="Cloud Hosting").click()
        await pg.keyboard.press("e")
        await pg.locator(".toast", has_text="Archived").wait_for(timeout=8000)
        await pg.keyboard.press("Control+z")
        await pg.wait_for_selector("[role=option]:has-text('Cloud Hosting')", timeout=8000)
        r["archive_undo"] = True
        r["errors"] = errs
        await b.close()
    print(json.dumps(r))
asyncio.run(main())
