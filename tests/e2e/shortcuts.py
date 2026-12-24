"""LAB ONLY: Settings > Keyboard shortcuts and Highlights in Chrome. Rebind Archive and use the new key; a rule makes its row bold;
conflict message; axe WCAG AA clean (light/dark, desktop/phone)."""
import asyncio, json
from playwright.async_api import async_playwright
BASE = "http://127.0.0.1:8080/"
AXE = open("client/node_modules/axe-core/axe.min.js").read()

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
                problems = []
                pg.on("console", lambda m: problems.append(m.text) if m.type in ("error", "warning") else None)
                pg.on("pageerror", lambda e: problems.append(str(e)))
                await pg.goto(BASE); await pg.fill("#username", "labuser"); await pg.fill("#password", "labpass")
                await pg.click("input[type=submit], button[type=submit]"); await pg.wait_for_load_state("networkidle")
                await pg.goto(BASE + "?page=modern#settings/shortcuts")
                await pg.get_by_role("list", name="Keyboard shortcuts").wait_for()
                if tag == "desktop" and scheme == "light":
                    # conflict, then Esc
                    await pg.locator("[data-kbd=reply]").click()
                    await pg.keyboard.press("e")
                    assert "Already used by Archive. Press another key or Esc." in await pg.get_by_role("alert").inner_text()
                    await pg.keyboard.press("Escape")
                    assert await pg.get_by_role("alert").count() == 0 and await pg.locator("#set-h").count() == 1
                    # rebind Archive
                    await pg.locator("[data-kbd=archive]").click()
                    await pg.keyboard.press("q")
                    reset = pg.get_by_role("button", name="Reset Archive to e")
                    await reset.wait_for()
                    await pg.reload(); await pg.get_by_role("list", name="Keyboard shortcuts").wait_for()
                    await pg.get_by_role("button", name="Reset Archive to e").wait_for()          # survives a reload
                    # highlight rule
                    await pg.goto(BASE + "?page=modern#settings/highlights"); await pg.get_by_role("list", name="Highlight rules").wait_for()
                    await pg.get_by_label("Contains").fill("cloud hosting")
                    await pg.get_by_role("button", name="Add rule").click()
                    await pg.get_by_text("From contains cloud hosting → bold").wait_for()
                    out["e2e-rule"] = []
                    await pg.goto(BASE + "?page=modern"); await pg.wait_for_selector("[role=option]")
                    assert await pg.locator(".row.hl-bold", has_text="Cloud Hosting").count() >= 1, "bold row"
                    out["e2e-bold"] = []
                    # old key does nothing, new key archives
                    row = pg.locator("[role=option]", has_text="Cloud Hosting")
                    await row.first.click()
                    await pg.keyboard.press("e")
                    await pg.wait_for_timeout(600)
                    assert await pg.locator(".toast", has_text="Archived").count() == 0, "old key must be free"
                    await pg.keyboard.press("q")
                    await pg.locator(".toast", has_text="Archived").wait_for(timeout=8000)
                    await pg.keyboard.press("Control+z")
                    await pg.wait_for_selector("[role=option]:has-text('Cloud Hosting')", timeout=8000)
                    out["e2e-archived"] = []
                out[f"{tag}-{scheme}-shortcuts"] = await audit(pg)
                await pg.goto(BASE + "?page=modern#settings/highlights")
                await pg.get_by_role("list", name="Highlight rules").wait_for()
                out[f"{tag}-{scheme}-highlights"] = await audit(pg)
                if tag == "desktop" and scheme == "light":
                    await pg.get_by_role("button", name="Delete rule: From contains cloud hosting → bold").click()
                    await pg.get_by_text("No rules yet.").wait_for()
                    await pg.goto(BASE + "?page=modern#settings/shortcuts")
                    await pg.get_by_role("button", name="Reset Archive to e").click()
                    await pg.locator("[data-kbd=archive]").filter(has_text="e").wait_for()
                if problems: out[f"{tag}-{scheme}-console"] = problems
                await ctx.close()
        await b.close()
    print(json.dumps(out, indent=1))
asyncio.run(main())
