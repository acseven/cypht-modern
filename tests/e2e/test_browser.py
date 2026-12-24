"""Real-browser check of the client in the lab: renders, no console/CSP errors, mail HTML styled in its sandbox."""
import asyncio, os, socket, pytest

pytest.importorskip("playwright")
CHROME = "/usr/bin/google-chrome"

def _up():
    try:
        socket.create_connection(("127.0.0.1", 8080), timeout=1).close(); return os.path.exists(CHROME)
    except OSError:
        return False

pytestmark = pytest.mark.skipif(not _up(), reason="lab or Chrome not available")

async def _run():
    from playwright.async_api import async_playwright
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME, args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width": 1440, "height": 900})
        problems = []
        pg.on("console", lambda m: problems.append(m.text) if m.type in ("error", "warning") else None)
        pg.on("pageerror", lambda e: problems.append(str(e)))
        await pg.goto("http://127.0.0.1:8080/")
        await pg.fill("#username", "labuser"); await pg.fill("#password", "labpass")
        await pg.click("input[type=submit], button[type=submit]")
        await pg.wait_for_load_state("networkidle")
        await pg.goto("http://127.0.0.1:8080/?page=modern")
        await pg.wait_for_selector("[role=option]", timeout=15000)
        rows = int(await pg.locator("[role=option]").first.get_attribute("aria-setsize"))
        # scroll the list to the end: older pages load
        for _ in range(6):
            await pg.locator(".rows").evaluate("e => e.scrollTo(0, e.scrollHeight)")
            await pg.wait_for_timeout(500)
        rows_after = int(await pg.locator("[role=option]").first.get_attribute("aria-setsize"))
        await pg.locator(".rows").evaluate("e => e.scrollTo(0, 0)")
        await pg.click("text=City Power")
        frame = pg.frame_locator("iframe.mailframe")
        await frame.locator("b").first.wait_for(timeout=10000)
        margin = await frame.locator("body").evaluate("e => getComputedStyle(e).margin")
        sandbox = await pg.locator("iframe.mailframe").get_attribute("sandbox")
        height = await pg.locator("iframe.mailframe").evaluate("e => e.getBoundingClientRect().height")
        # unread message: still unread right after opening, read after the delay
        emma = pg.locator("[role=option]", has_text="Emma Wilson")
        await emma.click()
        await pg.wait_for_timeout(500)
        early = await emma.get_attribute("class")
        await pg.wait_for_timeout(2500)
        late = await emma.get_attribute("class")
        await b.close()
        return rows, rows_after, margin, sandbox, height, early, late, problems

def test_client_renders_cleanly():
    rows, rows_after, margin, sandbox, height, early, late, problems = asyncio.run(_run())
    assert rows == 49, "first page: 50 messages, one 2-message conversation"
    assert rows_after == 71, "every older message loads (72 messages, one 2-message conversation)"
    assert "allow-scripts" not in sandbox
    assert margin == "0px", "frame stylesheet applied (CSP allows inline style, not script)"
    assert 60 < height < 400, f"frame sized to its short content, got {height}"
    assert "unread" in early and "unread" not in late, "marked read only after the delay"
    assert problems == []


def test_layouts_phone_tablet_desktop(tmp_path):
    """Desktop menu and themes, tablet drawer, phone list/reader/back, with no console errors."""
    import json, subprocess, sys
    out = subprocess.run([sys.executable, str(__import__("pathlib").Path(__file__).with_name("shots_m1.py")), str(tmp_path)],
                         capture_output=True, text=True, timeout=180)
    assert out.returncode == 0, out.stderr[-2000:]
    r = json.loads(out.stdout[out.stdout.index("{"):])
    assert r["phone_reader_visible"] and r["phone_list_hidden"] and r["phone_back_to_list"]
    assert r["errors"] == []


def test_list_with_ten_thousand_messages_stays_smooth():
    """10,000 synthetic messages: keyboard and scrolling stay near one frame (60 fps), few rows in the DOM."""
    import json, subprocess, sys, pathlib
    out = subprocess.run([sys.executable, str(pathlib.Path(__file__).with_name("perf_list.py"))], capture_output=True, text=True, timeout=300)
    assert out.returncode == 0, out.stderr[-2000:]
    r = json.loads(out.stdout.strip().splitlines()[-1])
    assert r["rows"] == 10000
    assert r["domRows"] < 80
    assert r["msPerKey"] < 16.7 and r["msPerScroll"] < 16.7, r   # one frame at 60 per second


def test_readable_at_200_percent_zoom_and_large_text(tmp_path):
    import json, subprocess, sys, pathlib
    out = subprocess.run([sys.executable, str(pathlib.Path(__file__).with_name("zoom.py")), str(tmp_path)], capture_output=True, text=True, timeout=180)
    assert out.returncode == 0, out.stderr[-2000:]
    r = json.loads(out.stdout.strip().splitlines()[-1])
    for case in r.values():
        assert case["clipped"] == [] and case["page_scrolls_sideways"] is False, r


def test_m2_menu_drag_undo_keyboard(tmp_path):
    """Right-click menu, drag to a folder, Ctrl+Z undo, e to archive and undo, in real Chrome against the lab."""
    import json, subprocess, sys, pathlib
    out = subprocess.run([sys.executable, str(pathlib.Path(__file__).with_name("m2.py")), str(tmp_path)], capture_output=True, text=True, timeout=180)
    assert out.returncode == 0, out.stderr[-2000:]
    r = json.loads(out.stdout.strip().splitlines()[-1])
    assert r["menu"] and r["gone_from_list"] and r["back_after_undo"] and r["archive_undo"], r
    assert r["toast"].startswith("Moved 1 message to Invoices (Work).")
    assert r["errors"] == []


def test_m3_compose_send_reply(tmp_path):
    """Write with formatting, attach, send after the undo window, reply from the receiving account, in real Chrome."""
    import json, subprocess, sys, pathlib
    out = subprocess.run([sys.executable, str(pathlib.Path(__file__).with_name("m3.py")), str(tmp_path)], capture_output=True, text=True, timeout=240)
    assert out.returncode == 0, out.stderr[-2000:]
    r = json.loads(out.stdout.strip().splitlines()[-1])
    assert r["to"] == "Emma Wilson <emma@personal.lab.test>" and r["subject"] == "E2E compose test"
    assert r["html_has_strong"] and r["attachment"] is True
    assert r["reply_subject"] == "Re: Dinner on Saturday?" and r["reply_from"].startswith("Personal")
    assert r["reply_to"] == "Emma Wilson <emma@personal.lab.test>" and r["in_reply_to"]
    assert r["errors"] == []


def test_axe_wcag21_aa_clean():
    """axe-core WCAG 2.1 A/AA on main, profile menu, composer, palette (desktop) and list, reader (phone), light and dark."""
    import json, subprocess, sys, pathlib
    root = pathlib.Path(__file__).parents[2]
    out = subprocess.run([sys.executable, str(pathlib.Path(__file__).with_name("a11y.py"))], capture_output=True, text=True, timeout=300, cwd=root)
    assert out.returncode == 0, out.stderr[-2000:]
    r = json.loads(out.stdout)
    assert len(r) == 12
    assert {k: v for k, v in r.items() if v} == {}


def test_classic_pages_share_the_look():
    """Ten Cypht pages: modern stylesheet and font load, the link to the new interface is there, no light panels in dark mode.
    drag target, drag label, "All" and dragged row readable in dark; Tags menu names unbroken, checkbox edges visible;
    sidebar rows share one padding and right edge with counts at it; the dragged row keeps a normal row's padding."""
    import json, subprocess, sys, pathlib
    out = subprocess.run([sys.executable, str(pathlib.Path(__file__).with_name("classic.py"))], capture_output=True, text=True, timeout=180, cwd=pathlib.Path(__file__).parents[2])
    assert out.returncode == 0, out.stderr[-2000:]
    r = json.loads(out.stdout.strip().splitlines()[-1])
    dark, light = r.pop("checks@dark"), r.pop("checks@light")
    assert len(r) == 26
    for page, v in r.items():
        assert v == {"css": True, "back": True, "font": True, "js": True, "light": [], "wide": False, "contrast": []}, (page, v)
    # Dark: drop target, drag label, "All" and the dragged row are readable (null = element not found: fail).
    for name, c in {"f2_all": dark["f2_all"], "f1.target": dark["f1"]["target"], "f1.label": dark["f1"]["label"], "f3_row": dark["f3_row"]}.items():
        assert c is not None and c >= 4.5, (name, c, dark)
    assert dark["f3_cells"] is True, ("dragged row padding differs from a normal row", dark["f3_cells"])
    # Both themes: Tags menu fits its names, breaks none mid-word, unchecked boxes show an edge.
    for scheme, v in (("dark", dark), ("light", light)):
        f4 = v["f4"]
        assert f4["items"] >= 1 and f4["broken"] == [] and f4["fits"] and f4["edge"] is not None and f4["edge"] >= 3, (scheme, f4)
        # Both themes: every sidebar row has one padding, one inset, one right edge, and each count ends at that edge.
        rows = v["f2_rows"]
        assert rows["rows"] >= 5 and rows["counts"] and len(rows["pads"]) == len(rows["insets"]) == len(rows["rights"]) == 1 and all(abs(c) <= 1 for c in rows["counts"]) \
            and rows["search"] is not None and rows["search"] <= 12, (scheme, rows)   # search: the field fills its row (Cypht's own padding)
        # Both themes: no status column, so each message row's right inset equals its left inset, marks or not;
        # each mark sits just left of its date, on the date's line.
        ins, marks = v["f3_insets"]["insets"], v["f3_insets"]["marks"]
        assert len(ins) >= 5 and all(abs(a - b) <= 1 for a, b in ins), (scheme, ins)
        assert marks and all(0 <= gap <= 16 and dy <= 4 for gap, dy in marks), (scheme, marks)


def test_classic_js():
    """classic.js on Cypht's own pages: readable message date, system-flag Tags row hidden, 'From' label, sidebar search cleared
    outside the search page, filters empty state right in both cases, and no console errors."""
    import json, subprocess, sys, pathlib
    out = subprocess.run([sys.executable, str(pathlib.Path(__file__).with_name("classic_js.py"))], capture_output=True, text=True, timeout=180, cwd=pathlib.Path(__file__).parents[2])
    assert out.returncode == 0, out.stderr[-2000:]
    r = json.loads(out.stdout.strip().splitlines()[-1])
    assert r and all(v is True for v in r.values()), r

def test_list_defaults():
    """Classic list defaults from the lab .env: a labuser re-created after the list-default lines sees 6 weeks and 50 per account
    on the Settings page. Passes only on a lab that applied lab/SETUP.md's list-default lines and re-created its users."""
    import json, subprocess, sys, pathlib
    out = subprocess.run([sys.executable, str(pathlib.Path(__file__).with_name("list_defaults.py"))], capture_output=True, text=True, timeout=180, cwd=pathlib.Path(__file__).parents[2])
    assert out.returncode == 0, out.stderr[-2000:]
    r = json.loads(out.stdout.strip().splitlines()[-1])
    assert r and all(v == "50" for k, v in r.items() if k.endswith("_per_source")), r
    since = [v for k, v in r.items() if k.endswith("_since")]
    assert any(v is not None for v in since) and all(v == "-6 weeks" for v in since if v is not None), r


def test_settings_screen():
    """Settings: 7 sections × light/dark × desktop/phone, plus the phone section list. Axe WCAG AA clean; the connection test signs in."""
    import json, subprocess, sys, pathlib
    out = subprocess.run([sys.executable, str(pathlib.Path(__file__).with_name("settings.py"))], capture_output=True, text=True, timeout=300, cwd=pathlib.Path(__file__).parents[2])
    assert out.returncode == 0, out.stderr[-2000:]
    r = json.loads(out.stdout[out.stdout.index("{"):])
    assert len(r) == 30
    assert {k: v for k, v in r.items() if v} == {}


def test_identities_add_edit_default_delete_and_axe():
    """Identities: add, rename on blur, set default, reload, delete; axe WCAG AA clean in light/dark on desktop and phone."""
    import json, subprocess, sys, pathlib
    out = subprocess.run([sys.executable, str(pathlib.Path(__file__).with_name("identities.py"))], capture_output=True, text=True, timeout=300, cwd=pathlib.Path(__file__).parents[2])
    assert out.returncode == 0, out.stderr[-2000:]
    r = json.loads(out.stdout[out.stdout.index("{"):])
    assert {"desktop-light-list", "desktop-dark-list", "phone-light-list", "phone-dark-list", "e2e-default-set"} <= set(r)
    assert {k: v for k, v in r.items() if v} == {}


def test_folders_subscribe_create_role_delete_and_axe():
    """Settings > Folders: subscribe (survives reload), new subfolder, role from the Shift+F10 menu, delete with confirm; axe WCAG AA clean in light/dark on desktop and phone."""
    import json, subprocess, sys, pathlib
    out = subprocess.run([sys.executable, str(pathlib.Path(__file__).with_name("folders.py"))], capture_output=True, text=True, timeout=300, cwd=pathlib.Path(__file__).parents[2])
    assert out.returncode == 0, out.stderr[-2000:]
    r = json.loads(out.stdout[out.stdout.index("{"):])
    assert {"desktop-light-list", "desktop-dark-list", "phone-light-list", "phone-dark-list", "e2e-created", "e2e-role", "e2e-deleted"} <= set(r)
    assert {k: v for k, v in r.items() if v} == {}


def test_rebind_archive_and_highlight_rules_and_axe():
    """Settings > Keyboard shortcuts and Highlights: rebind Archive, press the new key, the message archives; a rule makes its row bold; axe WCAG AA clean in light/dark on desktop and phone."""
    import json, subprocess, sys, pathlib
    out = subprocess.run([sys.executable, str(pathlib.Path(__file__).with_name("shortcuts.py"))], capture_output=True, text=True, timeout=300, cwd=pathlib.Path(__file__).parents[2])
    assert out.returncode == 0, out.stderr[-2000:]
    r = json.loads(out.stdout[out.stdout.index("{"):])
    assert {"desktop-light-shortcuts", "desktop-dark-highlights", "phone-light-shortcuts", "phone-dark-highlights", "e2e-archived", "e2e-bold"} <= set(r)
    assert {k: v for k, v in r.items() if v} == {}


def test_copy_folder_tree_to_another_account():
    import json, subprocess, sys, pathlib
    out = subprocess.run([sys.executable, str(pathlib.Path(__file__).with_name("treecopy.py"))], capture_output=True, text=True, timeout=180, cwd=pathlib.Path(__file__).parents[2])
    assert out.returncode == 0, out.stderr[-2000:]
    assert json.loads(out.stdout.strip().splitlines()[-1]) == {"dest_a": 1, "dest_bc": 2, "src_kept": 2}


def test_keyboard_reach():
    """Tab through mail and Settings: focus always visible, the list is one stop, main controls reachable."""
    import json, subprocess, sys, pathlib
    out = subprocess.run([sys.executable, str(pathlib.Path(__file__).with_name("keyboard.py"))], capture_output=True, text=True, timeout=180, cwd=pathlib.Path(__file__).parents[2])
    assert out.returncode == 0, out.stderr[-2000:]
    r = json.loads(out.stdout.strip().splitlines()[-1])
    mail, settings = r["mail"], r["settings"]
    assert [n for n in mail["no_ring"] if n != "Resize message list"] == [], mail["no_ring"]   # the splitter shows a coloured bar instead
    assert settings["no_ring"] == [] and mail["hidden"] == [] and settings["hidden"] == []
    names = mail["names"][:30]
    for want in ("New message", "Search mail", "Reply", "Forward", "Flag"):
        assert any(n.startswith(want) for n in names), (want, names)
    rows = [n for n in names if n.startswith(("WO", "ST", "PE")) and len(n) > 20]   # message rows (account buttons are short)
    assert len(rows) == 1, rows


async def _stick():
    from playwright.async_api import async_playwright
    base = "http://127.0.0.1:8080/"
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME, args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width": 1440, "height": 900})
        errors = []
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        r = {}
        await pg.goto(base)
        await pg.fill("#username", "labuser"); await pg.fill("#password", "labpass")
        await pg.click("input[type=submit], button[type=submit]"); await pg.wait_for_load_state("networkidle")
        r["signed_in"] = pg.url

        async def classic_navigation():
            await pg.goto(base + "?page=message_list&list_path=combined_inbox"); await pg.wait_for_load_state("networkidle")
            await pg.evaluate("() => window.sameDocument = true")
            await pg.locator('.folder_list a[href="?page=message_list&list_path=unread"]').first.click()
            await pg.wait_for_url("**list_path=unread*"); await pg.wait_for_load_state("networkidle")
            assert await pg.evaluate("() => window.sameDocument"), "this must be Cypht's own navigation, not a page load"

        await classic_navigation()
        await pg.click("a.modern-return")
        await pg.wait_for_selector("[role=option]", timeout=15000)
        r["link"] = pg.url

        await classic_navigation()
        was = pg.url
        await pg.click(".folder_list .src_name:has-text('Settings')")          # the sidebar section is closed
        await pg.locator('.folder_list a[href="?page=save"]').first.click()
        await pg.fill("input.save_settings_password", "labpass")
        await pg.click('input[name="save_settings_permanently"]')
        await pg.wait_for_load_state("networkidle")
        r["saved"] = (was, pg.url, await pg.get_by_text("Settings saved").count())

        await pg.goto(base + "?page=modern"); await pg.wait_for_selector("[role=option]", timeout=15000)
        await pg.goto(base + "?page=save")
        await pg.fill("input.save_settings_password", "labpass")
        await pg.click('input[name="save_settings_permanently"]')
        await pg.wait_for_selector("[role=option]", timeout=15000)
        r["from_new"] = pg.url
        await b.close()
        return r, errors

def test_the_new_interface_is_one_click_away_and_a_save_returns():
    """The click has to be real: Cypht's navigation takes over links and failed on ours."""
    r, errors = asyncio.run(_stick())
    base = "http://127.0.0.1:8080/"
    if 'REDIRECT_AFTER_LOGIN="?page=modern"' in open("/srv/lab/cypht/.env").read().splitlines():
        assert r["signed_in"] == base + "?page=modern"
    assert r["link"] == base + "?page=modern"
    was, now, messages = r["saved"]
    assert now == was and messages >= 1, r["saved"]
    assert r["from_new"] == base + "?page=modern"
    assert errors == []
