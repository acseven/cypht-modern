"""LAB ONLY: axe-core WCAG 2.1 AA audit of the main screens (light and dark, desktop and phone)."""
import asyncio, json, os, sys
from playwright.async_api import async_playwright
BASE = "http://127.0.0.1:8080/"
AXE = open("client/node_modules/axe-core/axe.min.js").read()
CONTRAST_JS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "classic_contrast.js")
# The lowest-contrast thing to check is a quiet button's border (>= 3:1 in dark). the open message's surface, per the setting.
EDGE = "() => contrast.edge(document.querySelector('.reader .toolbar .tb:not(.back):not(.primary):not([aria-pressed=true])'))"

async def audit(pg, name, out):
    await pg.add_script_tag(content=AXE)   # the test context bypasses CSP only to inject axe
    res = await pg.evaluate("""async () => { const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
        return r.violations.map(v => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 3).map(n => n.target.join(' ') + ' :: ' + (n.failureSummary || '').split('\\n')[1]) })) }""")
    out[name] = res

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
                await pg.goto(BASE + "?page=modern"); await pg.wait_for_selector("[role=option]"); await pg.wait_for_timeout(800)
                await audit(pg, f"{tag}-{scheme}-main", out)
                if tag == "desktop":
                    if scheme == "dark":
                        await pg.add_script_tag(path=CONTRAST_JS)
                        assert await pg.evaluate(EDGE) >= 3, "control border in dark"
                        # axe does not measure placeholders: they must use the muted text colour, which passes on every surface.
                        assert await pg.evaluate("() => { const i = document.querySelector('input[placeholder=\"Search mail\"]'), t = document.createElement('i'); t.style.color = 'var(--mute)'; document.body.append(t); const ok = getComputedStyle(i, '::placeholder').color === getComputedStyle(t).color; t.remove(); return ok; }"), "placeholder in dark"
                        await pg.wait_for_selector(".reader .text.paper, .reader .mailcard:not(.invert)")
                    await pg.click(".profile-btn"); await audit(pg, f"{tag}-{scheme}-profile-menu", out); await pg.keyboard.press("Escape")
                    await pg.keyboard.press("c"); await pg.get_by_role("dialog", name="New message").wait_for(); await audit(pg, f"{tag}-{scheme}-composer", out)
                    await pg.keyboard.press("Escape")
                    await pg.keyboard.press("Control+k"); await audit(pg, f"{tag}-{scheme}-palette", out); await pg.keyboard.press("Escape")
                else:
                    await pg.locator("[role=option]").first.click(); await pg.wait_for_timeout(600); await audit(pg, f"{tag}-{scheme}-reader", out)
                await ctx.close()
        # One short dark check with "light background" off. Asserted here: the printed result keeps its twelve screens.
        ctx = await b.new_context(viewport={"width": 1440, "height": 900}, color_scheme="dark", bypass_csp=True)
        await ctx.add_init_script("""localStorage.setItem('modern.prefs', JSON.stringify({ lightMail: false }))""")
        pg = await ctx.new_page()
        await pg.goto(BASE); await pg.fill("#username", "labuser"); await pg.fill("#password", "labpass")
        await pg.click("input[type=submit], button[type=submit]"); await pg.wait_for_load_state("networkidle")
        await pg.goto(BASE + "?page=modern"); await pg.wait_for_selector("[role=option]")
        await pg.wait_for_selector(".reader .text:not(.paper), .reader .mailcard.invert"); await pg.wait_for_timeout(800)
        off = {}; await audit(pg, "off", off)
        assert off["off"] == [], off
        await ctx.close()
        await b.close()
    print(json.dumps(out, indent=1, ensure_ascii=False))
asyncio.run(main())
