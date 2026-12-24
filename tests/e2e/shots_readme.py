"""LAB ONLY: README screenshots of the demo user (demo / labpass): mail in light and dark, phone list, Accounts settings."""
import asyncio, json, os, subprocess, sys
from playwright.async_api import async_playwright

BASE = "http://127.0.0.1:8080/"
OUT = sys.argv[1]
SEED = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "lab", "demo_seed.py")

async def signed_in(b, w, h, scheme="light", scale=1):
    ctx = await b.new_context(viewport={"width": w, "height": h}, device_scale_factor=scale, color_scheme=scheme)
    pg = await ctx.new_page()
    errs = []
    pg.on("console", lambda m: errs.append(m.text) if m.type in ("error", "warning") else None)
    pg.on("pageerror", lambda e: errs.append(str(e)))
    await pg.goto(BASE)
    await pg.fill("#username", "demo"); await pg.fill("#password", "labpass")
    await pg.click("input[type=submit], button[type=submit]")
    await pg.wait_for_load_state("networkidle")
    await pg.goto(BASE + "?page=modern")
    await pg.wait_for_selector("[role=option]", timeout=15000)
    return pg, errs

async def shot(pg, name):
    await pg.wait_for_load_state("networkidle"); await pg.wait_for_timeout(500)
    await pg.screenshot(path=f"{OUT}/{name}.png")

async def main():
    errs = []
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        for scheme in ("light", "dark"):
            subprocess.run([sys.executable, SEED], check=True, capture_output=True)  # same unread state in both shots
            pg, e = await signed_in(b, 1440, 900, scheme)
            await pg.click("[aria-label='Mailboxes'] >> text=All inboxes")
            await pg.click("text=Revised proposal for the spring project")
            await shot(pg, f"mail-{scheme}")
            errs += e
        pg, e = await signed_in(b, 390, 844, scale=2); errs += e
        await shot(pg, "phone")
        pg, e = await signed_in(b, 1440, 900)
        await pg.click(".profile-btn"); await pg.click("[aria-label='Profile and settings'] >> text=All settings")
        await pg.click("text=Accounts and servers")
        await pg.click("ul[aria-label=Accounts] [role=option]:has-text('Personal')")
        await shot(pg, "settings-accounts")
        errs += e
        await b.close()
    print(json.dumps({"errors": errs}, indent=1))

asyncio.run(main())
