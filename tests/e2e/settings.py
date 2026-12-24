"""LAB ONLY: settings screen in Chrome: sections render, axe WCAG AA clean, connection test works, screenshots."""
import asyncio, json, sys
from playwright.async_api import async_playwright
BASE = "http://127.0.0.1:8080/"
AXE = open("client/node_modules/axe-core/axe.min.js").read()
SHOTS = sys.argv[1] if len(sys.argv) > 1 else None

async def audit(pg):
    await pg.add_script_tag(content=AXE)
    return await pg.evaluate("""async () => (await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } }))
        .violations.map(v => v.id + ': ' + v.nodes.slice(0, 2).map(n => n.target.join(' ')).join(', '))""")

async def main():
    out = {}
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        for scheme in ("light", "dark"):
            for (w, h, tag) in ((1440, 900, "desktop"), (390, 844, "phone")):
                ctx = await b.new_context(viewport={"width": w, "height": h}, color_scheme=scheme, bypass_csp=True)
                pg = await ctx.new_page()
                await pg.goto(BASE); await pg.fill("#username", "labuser"); await pg.fill("#password", "labpass")
                await pg.click("input[type=submit], button[type=submit]"); await pg.wait_for_load_state("networkidle")
                for sec in ("appearance", "reading", "accounts", "identities", "backup", "shortcuts", "about"):
                    await pg.goto(BASE + f"?page=modern#settings/{sec}")
                    await pg.locator("#set-h").wait_for()
                    if sec == "accounts":
                        await pg.get_by_role("button", name="Test connection").click()
                        await pg.get_by_text("IMAP: Signed in").wait_for(timeout=10000)
                    await pg.wait_for_timeout(300)
                    out[f"{tag}-{scheme}-{sec}"] = await audit(pg)
                    if SHOTS and sec in ("appearance", "accounts"):
                        await pg.screenshot(path=f"{SHOTS}/settings-{sec}-{tag}-{scheme}.png", full_page=False)
                if tag == "phone":
                    await pg.goto(BASE + "?page=modern#settings")
                    await pg.get_by_role("navigation", name="Settings").wait_for()
                    out[f"{tag}-{scheme}-nav"] = await audit(pg)
                    if SHOTS: await pg.screenshot(path=f"{SHOTS}/settings-nav-{tag}-{scheme}.png")
                await ctx.close()
        await b.close()
    print(json.dumps(out, indent=1))
asyncio.run(main())
