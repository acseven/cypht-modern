"""LAB ONLY: copy a folder tree to another account from the folder menu, then check both accounts over IMAP."""
import asyncio, imaplib, json, sys
sys.path.insert(0, "tests/integration")
from playwright.async_api import async_playwright
from test_move import append, find
BASE = "http://127.0.0.1:8080/"

def imap(u):
    m = imaplib.IMAP4("127.0.0.1", 143); m.login(u, "labpass"); return m

def setup():
    m = imap("work@lab.test")
    for f in ('"TC root"', '"TC root/Sub"'): m.create(f); m.subscribe(f)
    m.logout()
    append("work@lab.test", "TC root", "Tree copy A"); append("work@lab.test", "TC root/Sub", "Tree copy B"); append("work@lab.test", "TC root/Sub", "Tree copy C")

def cleanup():
    for u in ("work@lab.test", "studio@lab.test"):
        m = imap(u)
        for f in ('"TC root/Sub"', '"TC root"'): m.delete(f)
        m.logout()

async def main():
    out = {}
    setup()
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
            pg = await b.new_page(viewport={"width": 1440, "height": 900})
            await pg.goto(BASE); await pg.fill("#username", "labuser"); await pg.fill("#password", "labpass")
            await pg.click("input[type=submit], button[type=submit]"); await pg.wait_for_load_state("networkidle")
            await pg.goto(BASE + "?page=modern"); await pg.wait_for_selector("[role=option]")
            await pg.get_by_role("button", name="Show folders of Work").click()
            await pg.locator(".nav-item.child", has_text="TC root").first.click(button="right")
            await pg.get_by_role("menuitem", name="Copy to another account…").click()
            await pg.get_by_role("dialog", name='Copy "TC root" and its folders to').get_by_role("button", name="Studio").click()
            await pg.locator(".toast", has_text="Copied 2 folders and 3 messages to Studio.").wait_for(timeout=20000)
            await b.close()
        out["dest_a"] = len(find("studio@lab.test", "TC root", "Tree copy A"))
        out["dest_bc"] = len(find("studio@lab.test", "TC root/Sub", "Tree copy"))
        out["src_kept"] = len(find("work@lab.test", "TC root/Sub", "Tree copy"))
    finally:
        cleanup()
    print(json.dumps(out))
asyncio.run(main())
