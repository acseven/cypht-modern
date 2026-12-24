"""LAB ONLY: Settings > Folders in Chrome. Subscribe, create, role by keyboard menu (Shift+F10), delete with confirm; axe WCAG AA clean (light/dark, desktop/phone)."""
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
                await pg.goto(BASE); await pg.fill("#username", "labuser"); await pg.fill("#password", "labpass")
                await pg.click("input[type=submit], button[type=submit]"); await pg.wait_for_load_state("networkidle")
                await pg.goto(BASE + "?page=modern#settings/folders")
                tree = pg.get_by_role("list", name="Folders"); await tree.wait_for()
                out[f"{tag}-{scheme}-list"] = await audit(pg)
                if tag == "desktop" and scheme == "light":
                    await pg.get_by_role("combobox", name="Account").select_option(label="Work")
                    box = pg.get_by_role("checkbox", name="Subscribe to Phase 3")
                    await box.wait_for()
                    was = await box.is_checked()
                    await box.click()
                    await pg.wait_for_function("w => document.querySelector('[aria-label=\"Subscribe to Phase 3\"]').checked !== w", arg=was)
                    await pg.reload(); await tree.wait_for()
                    await pg.get_by_role("combobox", name="Account").select_option(label="Work")
                    assert await pg.get_by_role("checkbox", name="Subscribe to Phase 3").is_checked() != was, "subscription survives a reload"
                    await pg.get_by_role("checkbox", name="Subscribe to Phase 3").click()   # put it back
                    await pg.wait_for_function("w => document.querySelector('[aria-label=\"Subscribe to Phase 3\"]').checked === w", arg=was)
                    # new subfolder through the keyboard menu, then delete it
                    row = tree.get_by_role("listitem", name="Projects")
                    await row.focus(); await pg.keyboard.press("Shift+F10")
                    await pg.get_by_role("menuitem", name="New subfolder…").click()
                    await pg.get_by_label("Folder name").fill("E2E Sub"); await pg.keyboard.press("Enter")
                    await tree.get_by_role("listitem", name="E2E Sub").wait_for()
                    out["e2e-created"] = []
                    sub = tree.get_by_role("listitem", name="E2E Sub")
                    await sub.focus(); await pg.keyboard.press("Shift+F10")
                    await pg.get_by_role("menuitem", name="Use as").click()
                    await pg.get_by_role("menuitem", name="Junk").click()
                    await tree.get_by_role("listitem", name="E2E Sub, Junk").wait_for()
                    out["e2e-role"] = []
                    await sub.focus(); await pg.keyboard.press("Shift+F10")
                    await pg.get_by_role("menuitem", name="Delete…").click()
                    assert "and its subfolders" in await pg.get_by_role("alertdialog").inner_text()
                    r = await pg.evaluate("() => { const b = document.querySelector('.modal-scrim').getBoundingClientRect(); return [b.x, b.y, b.width, b.height, innerWidth, innerHeight]; }")
                    assert r == [0, 0, r[4], r[5], r[4], r[5]], f"the scrim must cover the whole viewport, got {r}"   # an ancestor's max-width once cut it to 760px
                    await pg.get_by_role("button", name="Delete folder").click()
                    await pg.wait_for_function("() => !document.querySelector('[data-folder]') || ![...document.querySelectorAll('[data-folder]')].some(e => /^E2E Sub/.test(e.getAttribute('aria-label')))")
                    await pg.get_by_role("button", name="Detect special folders").click()   # leave the roles as the server flags them
                    out["e2e-deleted"] = []
                if problems: out[f"{tag}-{scheme}-console"] = problems
                await ctx.close()
        await b.close()
    print(json.dumps(out, indent=1))
asyncio.run(main())
