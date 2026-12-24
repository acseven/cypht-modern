"""LAB ONLY, and only on a lab that applied the list-default lines to its .env and re-created its users afterwards
(lab/SETUP.md step 2, docs/DEPLOY.md "List defaults"): a fresh labuser's Settings page shows Cypht's list defaults.
A missing field prints null. Prints one JSON line."""
import asyncio, json
from playwright.async_api import async_playwright
B = "http://127.0.0.1:8080/"
LISTS = ["all", "all_email", "unread", "flagged", "sent", "drafts", "junk", "trash", "tag", "snoozed"]

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = await (await b.new_context(viewport={"width": 1440, "height": 900})).new_page()
        await pg.goto(B); await pg.fill("#username", "labuser"); await pg.fill("#password", "labpass")
        await pg.click("input[type=submit], button[type=submit]"); await pg.wait_for_load_state("networkidle")
        await pg.goto(B + "?page=settings"); await pg.wait_for_load_state("networkidle")
        r = await pg.evaluate("""(lists) => { const r = {}; for (const l of lists) for (const k of ["per_source", "since"]) { const e = document.querySelector(`[name="${l}_${k}"]`); r[`${l}_${k}`] = e ? e.value : null; } return r; }""", LISTS)
        await b.close()
    print(json.dumps(r))
asyncio.run(main())
