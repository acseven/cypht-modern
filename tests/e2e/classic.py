"""LAB ONLY: Cypht's own pages with the modern stylesheet, light and dark: it loads, the way back exists, no light panels in dark mode, text contrast passes.
Dark, 1440x900: message dragged onto the folder tree (drop target, drag label, dragged row) and the selected 'All' item read at >= 4.5:1;
the message Tags menu breaks no word and its unchecked boxes have a visible edge (dark and light); sidebar rows share one padding,
inset and right edge, counts end at that edge (dark and light); every visible sidebar row computes flex-direction row; the dragged row keeps a normal row's cell padding.
Dark: a control's border reads at >= 3:1. Dark: the message body is light; with "light background" off it is not."""
import asyncio, json, os, sys
from playwright.async_api import async_playwright
B = "http://127.0.0.1:8080/"
PAGES = ["notfound", "settings", "servers", "contacts", "compose", "folders", "profiles", "history", "save", "change_password", "message_list&list_path=combined_inbox",
        "search&search_terms=report&search_fld=TEXT&search_since=-1%20year", "sieve_filters"]
CONTRAST_JS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "classic_contrast.js")
TAGS = ["Contabilidade", "Encomendas", "Orçamentos de obra"]   # placeholder tag names, long enough to break in a narrow menu

async def login(b, scheme, user="labuser", scale=1):
    pg = await (await b.new_context(viewport={"width": 1440, "height": 900}, color_scheme=scheme, bypass_csp=True, device_scale_factor=scale)).new_page()
    await pg.goto(B); await pg.fill("#username", user); await pg.fill("#password", "labpass")
    await pg.click("input[type=submit], button[type=submit]"); await pg.wait_for_load_state("networkidle")
    return pg

# Light panels in dark mode. The one exception: the message body, and only while "light background" (arg `on`) is set.
PANELS = """(on) => { const lum = (c) => { const v = c.match(/\\d+(\\.\\d+)?/g); if (!v) return null; const [r,g,b,a] = v.map(Number); if (a === 0) return null; return (0.2126*r+0.7152*g+0.0722*b)/255; };
    return matchMedia("(prefers-color-scheme: light)").matches ? [] : [...document.querySelectorAll('.content_cell *')].filter(el => !(on && el.closest('.msg_text_inner'))).filter(el => { const L = lum(getComputedStyle(el).backgroundColor); return L !== null && L > 0.8 && el.offsetWidth > 60 && el.offsetHeight > 20; }).map(el => el.className).slice(0, 5); }"""
BODY_BG = "() => getComputedStyle(document.querySelector('.msg_text_inner')).backgroundColor"

async def dark_checks(pg, axe):
    """Border and message background, asserted here so that the printed result keeps its keys."""
    await pg.goto(B + "?page=change_password"); await pg.wait_for_load_state("networkidle"); await pg.add_script_tag(path=CONTRAST_JS)
    edge = await pg.evaluate("() => contrast.edge(document.querySelector('.content_cell input[type=password]'))")
    assert edge >= 3, ("control border in dark", edge)
    await pg.goto(B + "?page=message_list&list_path=combined_inbox"); await pg.wait_for_load_state("networkidle")
    msg = B + await pg.evaluate("() => document.querySelector('a[href*=\"page=message&\"]').getAttribute('href')")
    for on in (True, False):
        await pg.evaluate("(on) => localStorage.setItem('modern.prefs', JSON.stringify({ lightMail: on }))", on)
        await pg.goto(msg); await pg.wait_for_load_state("networkidle"); await pg.wait_for_selector(".msg_text_inner", timeout=10000); await pg.wait_for_timeout(500)
        bg, panels = await pg.evaluate(BODY_BG), await pg.evaluate(PANELS, on)
        assert (bg == "rgb(255, 255, 255)") is on and panels == [], ("message body in dark", on, bg, panels)
        await pg.add_script_tag(content=axe)
        cc = await pg.evaluate("""async () => (await axe.run(document.querySelector('.msg_text_inner'), { runOnly: { type: 'rule', values: ['color-contrast'] } })).violations.flatMap(v => v.nodes.map(n => n.target.join(' ')))""")
        assert cc == [], ("message contrast in dark", on, cc)
    await pg.evaluate("() => localStorage.removeItem('modern.prefs')")

async def shot(pg, shots, name, clip=None):
    if shots: await pg.screenshot(path=os.path.join(shots, name + ".jpg"), type="jpeg", quality=82, clip=clip)

async def checks(pg, scheme, shots=None):
    """Checks on one signed-in page; `shots` (a folder) also saves screenshots."""
    r = {}
    await pg.goto(B + "?page=message_list&list_path=email"); await pg.wait_for_load_state("networkidle"); await pg.wait_for_timeout(1500)
    await pg.wait_for_selector(".folder_list .src_name", timeout=20000)   # the folder list loads late on a cold cache
    if not await pg.locator(".email_folders.show").count():
        await pg.click(".folder_list .src_name:has-text('Email')"); await pg.wait_for_timeout(500)
    await pg.add_script_tag(path=CONTRAST_JS)
    if scheme == "dark":
        r["f2_all"] = await pg.evaluate("() => contrast.text(document.querySelector('.folder_list li.menu_email.selected_menu'))")
        await shot(pg, shots, f"f2-all-{scheme}", {"x": 0, "y": 440, "width": 330, "height": 260})
    await pg.locator(".email_folders a.imap_folder_link").first.click()       # an account's folders: nested rows, and the drop targets
    await pg.wait_for_selector(".email_folders .inner_list > li", timeout=10000); await pg.wait_for_timeout(500)
    # Cypht wires the folder drop targets only for the tree it has when the page loads: reload with the account open, as a returning user has it.
    await pg.reload(); await pg.wait_for_load_state("networkidle"); await pg.wait_for_timeout(1500); await pg.add_script_tag(path=CONTRAST_JS)
    # Every sidebar row has the same padding, inset and right edge, and its count sits at that edge.
    r["f2_rows"] = await pg.evaluate("() => contrast.rows()")
    # Cypht's site.css turns folder rows that have children column-wise; every visible sidebar row must stay a row.
    r["f2_flex"] = await pg.evaluate("""() => { const d = [...document.querySelectorAll('.folder_list .folders li')].filter((el) => el.offsetParent !== null).map((el) => getComputedStyle(el).flexDirection);
        return d.length && d.every((x) => x === 'row') ? true : d; }""")
    await shot(pg, shots, f"f2-sidebar-{scheme}", {"x": 0, "y": 0, "width": 330, "height": 900})
    # Every message row's content ends as far from its right edge as it starts from its left, and a status mark sits
    # just before the date on its line. One row gets Cypht's own "Answered" mark in the page, so the list always has one, whatever the lab mail holds.
    r["f3_insets"] = await pg.evaluate("""() => { const t = [...document.querySelectorAll('.message_table_body tr.email td.icon')].find((c) => !c.innerHTML);
        t.title = 'Answered'; t.innerHTML = '<i class="bi bi-check-circle-fill"></i>';
        const rows = [...document.querySelectorAll('.message_table_body tr.email')];
        const out = { insets: rows.map(contrast.insets), marks: rows.map(contrast.mark).filter(Boolean) };
        t.title = ''; t.innerHTML = ''; return out; }""")
    await shot(pg, shots, f"list-rows-{scheme}", {"x": 330, "y": 60, "width": 1110, "height": 520})
    if scheme == "dark":
        row, target = pg.locator(".message_table_body tr.email td.subject").first, pg.locator(".email_folders .inner_list > li").first
        rb, tb = await row.bounding_box(), await target.bounding_box()
        await pg.mouse.move(rb["x"] + 40, rb["y"] + rb["height"] / 2); await pg.mouse.down()
        await pg.mouse.move(rb["x"] + 60, rb["y"] + rb["height"] / 2 + 10, steps=5)
        await pg.mouse.move(tb["x"] + 40, tb["y"] + tb["height"] / 2, steps=15); await pg.wait_for_timeout(300)
        # Cypht's dragover listener marks the folder with .bg-secondary-subtle, but it is wired by a MutationObserver that can fire before the
        # tree loads (it does in headless Chrome): set the same class. The drag label is drawn once into the drag image, then hidden: show it
        # beside the pointer to measure (and picture) it.
        await pg.evaluate("() => document.querySelector('.email_folders .inner_list > li').classList.add('bg-secondary-subtle')"); await pg.wait_for_timeout(600)   # Cypht fades it in
        r["f1"] = await pg.evaluate("""([x, y]) => { const t = document.querySelector('.email_folders .inner_list > li.bg-secondary-subtle');
            const d = document.createElement('div'); d.className = 'dragged_element'; d.textContent = 'Move 1 conversation';
            Object.assign(d.style, { position: 'absolute', left: (x + 14) + 'px', top: (y + 14) + 'px', zIndex: 2000 }); d.id = 'drag-label'; document.body.appendChild(d);
            return { target: contrast.text(t), label: contrast.text(d) }; }""", [tb["x"] + 40, tb["y"] + tb["height"] / 2])
        await shot(pg, shots, f"f1-drag-{scheme}")
        await pg.evaluate("() => { document.getElementById('drag-label').remove(); document.querySelector('.bg-secondary-subtle').classList.remove('bg-secondary-subtle'); }")
        # Release over another message row, with Cypht's move request blocked: the drag must not move mail.
        await pg.route("**/*", lambda route: route.abort() if "ajax_imap_move_copy_action" in (route.request.post_data or "") else route.continue_())
        other = await pg.locator(".message_table_body tr.email td.subject").nth(2).bounding_box()
        await pg.mouse.move(other["x"] + 40, other["y"] + other["height"] / 2, steps=10); await pg.mouse.up(); await pg.wait_for_timeout(500)
        # F3: Sortable's ghost class on the dragged row; headless Chrome keeps :hover on the held row, real Chrome does not, so measure it unhovered.
        await pg.mouse.move(900, 880)
        await pg.unroute("**/*")
        await pg.evaluate("() => document.querySelector('.message_table_body tr.email').classList.add('table-secondary')"); await pg.wait_for_timeout(600)
        r["f3_row"] = await pg.evaluate("() => contrast.text(document.querySelector('.message_table_body tr.table-secondary'))")
        # The dragged row keeps a normal row's cell padding.
        r["f3_cells"] = await pg.evaluate("() => { const [g, n] = document.querySelectorAll('.message_table_body tr.email'); return contrast.cells(g) === contrast.cells(n) ? true : [contrast.cells(g), contrast.cells(n)]; }")
        await shot(pg, shots, f"f3-row-{scheme}", {"x": 330, "y": 60, "width": 1110, "height": 260})
        await pg.evaluate("() => document.querySelector('.message_table_body tr.table-secondary').classList.remove('table-secondary')")
    await pg.goto(B + "?page=message_list&list_path=combined_inbox"); await pg.wait_for_load_state("networkidle"); await pg.wait_for_timeout(1500)
    if await pg.evaluate("() => typeof Hm_Ajax !== 'undefined'"):
        for t in TAGS:   # session only: Cypht keeps them until sign out
            await pg.evaluate("""(t) => new Promise((ok) => Hm_Ajax.request([{name: 'hm_ajax_hook', value: 'ajax_process_tag_update'}, {name: 'tag_name', value: t},
                {name: 'tag_color', value: ''}, {name: 'parent_tag', value: ''}, {name: 'tag_id', value: ''}], ok, [], true, undefined, ok))""", t)
    msg = await pg.evaluate("() => document.querySelector('a[href*=\"page=message&\"]').getAttribute('href')")
    await pg.goto(B + msg); await pg.wait_for_load_state("networkidle"); await pg.wait_for_selector("#dropdownMenuTag", timeout=10000)
    await pg.click("#dropdownMenuTag"); await pg.wait_for_selector("[aria-labelledby=dropdownMenuTag].show"); await pg.wait_for_timeout(300)
    await pg.add_script_tag(path=CONTRAST_JS)
    r["f4"] = await pg.evaluate("""() => { const m = document.querySelector('[aria-labelledby=dropdownMenuTag]'), box = m.querySelector('input.label-checkbox:not(:checked)');
        return { items: m.querySelectorAll('li').length, broken: contrast.broken(m), fits: m.scrollWidth <= m.clientWidth, edge: contrast.edge(box) }; }""")
    mb = await pg.locator("[aria-labelledby=dropdownMenuTag]").bounding_box()
    await shot(pg, shots, f"f4-tags-{scheme}", {"x": max(mb["x"] - 120, 0), "y": max(mb["y"] - 60, 0), "width": min(mb["width"] + 240, 1440), "height": mb["height"] + 100})
    return r

async def main():
    r = {}
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        if len(sys.argv) > 1:   # screenshots: classic.py <folder> [user]
            for scheme in ("dark", "light"):
                print(scheme, json.dumps(await checks(await login(b, scheme, sys.argv[2] if len(sys.argv) > 2 else "demo", 2), scheme, sys.argv[1])))
            return await b.close()
        AXE = open("client/node_modules/axe-core/axe.min.js").read()
        for scheme in ("dark", "light"):
          pg = await login(b, scheme)
          for page in PAGES:
              resp = await pg.goto(B + "?page=" + page); await pg.wait_for_timeout(400)
              r[f"{page}@{scheme}"] = await pg.evaluate("""() => {
                const css = [...document.styleSheets].some(s => (s.href || '').includes('api_json/assets/classic.css'));
                const back = !!document.querySelector('a.modern-return[href="?page=modern"]');
                const font = getComputedStyle(document.body).fontFamily.includes('Source Sans 3');
                return { css, back, font, js: [...document.scripts].some(s => (s.src || '').includes('api_json/assets/classic.js')), wide: document.documentElement.scrollWidth > innerWidth }; }""")
              r[f"{page}@{scheme}"]["light"] = await pg.evaluate(PANELS, True)
              await pg.add_script_tag(content=AXE)
              cc = await pg.evaluate("""async () => (await axe.run(document.querySelector('.content_cell') || document, { runOnly: { type: 'rule', values: ['color-contrast'] } })).violations.flatMap(v => v.nodes.map(n => n.target.join(' '))).slice(0, 5)""")
              r[f"{page}@{scheme}"]["contrast"] = cc
          r[f"checks@{scheme}"] = await checks(pg, scheme)
          if scheme == "dark": await dark_checks(pg, AXE)
        await b.close()
    print(json.dumps(r))
asyncio.run(main())
