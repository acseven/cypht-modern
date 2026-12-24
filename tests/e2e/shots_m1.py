"""LAB ONLY: screenshots of the M1 shell at desktop, tablet and phone sizes, both views and themes."""
import asyncio, json, sys
from playwright.async_api import async_playwright

BASE = "http://127.0.0.1:8080/"
OUT = sys.argv[1] if len(sys.argv) > 1 else "/tmp/shots"

async def signed_in(b, w, h, scheme="light"):
    ctx = await b.new_context(viewport={"width": w, "height": h}, color_scheme=scheme)
    pg = await ctx.new_page()
    errs = []
    pg.on("console", lambda m: errs.append(m.text) if m.type in ("error", "warning") else None)
    pg.on("pageerror", lambda e: errs.append(str(e)))
    await pg.goto(BASE)
    await pg.fill("#username", "labuser"); await pg.fill("#password", "labpass")
    await pg.click("input[type=submit], button[type=submit]")
    await pg.wait_for_load_state("networkidle")
    await pg.goto(BASE + "?page=modern")
    await pg.wait_for_selector("[role=option]", timeout=15000)
    await pg.wait_for_timeout(500)
    return pg, errs

async def main():
    report = {}
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg, errs = await signed_in(b, 1440, 900)
        await pg.click("button[aria-label='Show folders of Work']")
        await pg.click("text=City Power"); await pg.wait_for_timeout(700)
        await pg.screenshot(path=f"{OUT}/desktop.png")
        await pg.click(".profile-btn"); await pg.wait_for_timeout(200)
        await pg.screenshot(path=f"{OUT}/desktop-menu.png")
        await pg.click("text=Compact"); await pg.click("text=Dark"); await pg.keyboard.press("Escape")
        await pg.wait_for_timeout(300)
        await pg.screenshot(path=f"{OUT}/desktop-compact-dark.png")
        await pg.keyboard.press("j"); await pg.keyboard.press("j"); await pg.keyboard.press("?")
        await pg.wait_for_timeout(200)
        await pg.screenshot(path=f"{OUT}/desktop-help.png")
        report["desktop_errors"] = errs
        tab, errs2 = await signed_in(b, 1024, 768)
        await tab.click(".menu-btn"); await tab.wait_for_timeout(300)
        await tab.screenshot(path=f"{OUT}/tablet-drawer.png")
        phone, errs3 = await signed_in(b, 390, 844, "dark")
        await phone.screenshot(path=f"{OUT}/phone-list.png")
        await phone.locator("[role=option]").nth(1).click(); await phone.wait_for_timeout(700)
        await phone.screenshot(path=f"{OUT}/phone-reader.png")
        report["phone_reader_visible"] = await phone.locator(".reader").is_visible()
        report["phone_list_hidden"] = not await phone.locator(".list").is_visible()
        await phone.click("button[aria-label='Back to messages']"); await phone.wait_for_timeout(200)
        report["phone_back_to_list"] = await phone.locator(".list").is_visible()
        report["errors"] = errs + errs2 + errs3
        await b.close()
    print(json.dumps(report, indent=1))

asyncio.run(main())
