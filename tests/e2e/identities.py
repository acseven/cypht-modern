"""LAB ONLY: Identities in Chrome. Add, edit on blur, set default, delete; axe WCAG AA clean (light/dark, desktop/phone) with the detail pane open."""
import asyncio, json
from playwright.async_api import async_playwright
BASE = "http://127.0.0.1:8080/"
AXE = open("client/node_modules/axe-core/axe.min.js").read()
NEWNAME = "E2E Person"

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
                await pg.goto(BASE + "?page=modern#settings/identities")
                lb = pg.get_by_role("listbox", name="Identities"); await lb.wait_for()
                first = lb.get_by_role("option").first
                await first.click()
                out[f"{tag}-{scheme}-list"] = await audit(pg)
                if tag == "desktop" and scheme == "light":
                    n = await lb.get_by_role("option").count()
                    await pg.get_by_role("button", name="Add identity").click()
                    # quick add, or the inline address form when the account user is not an e-mail address
                    ask = pg.get_by_label("E-mail address")
                    try:
                        await ask.wait_for(timeout=3000)
                        await ask.fill("e2e@example.test"); await pg.keyboard.press("Enter")
                    except Exception:
                        pass
                    await pg.wait_for_function("n => document.querySelectorAll('[aria-label=Identities] [role=option]').length > n", arg=n)
                    name = pg.get_by_role("textbox", name="Name")
                    await name.fill(NEWNAME); await name.blur()
                    await lb.get_by_role("option", name=NEWNAME).wait_for()
                    await pg.get_by_role("button", name="Use as default").click()
                    await pg.wait_for_function("() => /Default/.test(document.querySelector('[aria-label=Identities] [aria-selected=true]').textContent)")
                    out["e2e-default-set"] = []
                    await pg.reload(); await lb.wait_for()   # survives a reload (stored in the session)
                    await lb.get_by_role("option", name=NEWNAME).click()
                    # put the original default back, then delete the new one
                    await lb.get_by_role("option").first.click()
                    await pg.get_by_role("button", name="Use as default").click()
                    await lb.get_by_role("option", name=NEWNAME).click()
                    await pg.get_by_role("button", name="Delete identity").click()
                    await pg.get_by_role("button", name="Delete", exact=True).click()
                    await pg.wait_for_function("n => document.querySelectorAll('[aria-label=Identities] [role=option]').length === n", arg=n)
                if problems: out[f"{tag}-{scheme}-console"] = problems
                await ctx.close()
        await b.close()
    print(json.dumps(out, indent=1))
asyncio.run(main())
