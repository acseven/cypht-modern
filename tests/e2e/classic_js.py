"""LAB ONLY: classic.js on Cypht's own pages, dark desktop: readable message date, system-flag Tags row hidden,
'From' label, sidebar search cleared outside the search page, filters empty state, and no console errors."""
import asyncio, json, sys
from playwright.async_api import async_playwright
B = "http://127.0.0.1:8080/"

async def main():
    r = {}
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = await (await b.new_context(viewport={"width": 1440, "height": 900}, color_scheme="dark")).new_page()
        errs = []
        pg.on("console", lambda m: errs.append(m.text[:200]) if m.type == "error" else None)
        pg.on("pageerror", lambda e: errs.append(str(e)[:200]))
        await pg.goto(B); await pg.fill("#username", "labuser"); await pg.fill("#password", "labpass")
        await pg.click("input[type=submit], button[type=submit]"); await pg.wait_for_load_state("networkidle")
        await pg.goto(B + "?page=message_list&list_path=combined_inbox"); await pg.wait_for_load_state("networkidle"); await pg.wait_for_timeout(1500)
        msg = await pg.evaluate("() => { const a = document.querySelector('a[href*=\"page=message&\"]'); return a && a.getAttribute('href'); }")
        await pg.goto(B + msg); await pg.wait_for_load_state("networkidle"); await pg.wait_for_timeout(1000)   # headers arrive by AJAX, classic.js follows 100 ms later
        r["date"] = await pg.evaluate("""() => { const d = document.querySelector('small.js-header_date'), iso = /^\\d{4}-\\d{2}-\\d{2}T/; return !!d && !iso.test(d.textContent) && iso.test(d.title); }""")
        r["tags"] = await pg.evaluate("""() => { const t = document.querySelector('.js-header_tags'); if (!t) return false;
            const sys = ['seen', 'answered', 'recent', 'flagged', 'deleted', 'draft'], only = t.textContent.split(/[\\s,]+/).filter(Boolean).every(w => sys.includes(w.toLowerCase()));
            return (getComputedStyle(t.closest('.small_header')).display === 'none') === only; }""")   # hidden iff system flags only
        await pg.goto(B + "?page=compose"); await pg.wait_for_load_state("networkidle")
        r["from"] = await pg.evaluate("() => { const l = document.querySelector('label[for=compose_smtp_id]'); return !!l && l.textContent === 'From' && document.getElementById('compose_smtp_id').getAttribute('aria-label') === 'From'; }")
        await pg.goto(B + "?page=search&search_terms=report&search_fld=TEXT&search_since=-1%20year"); await pg.wait_for_load_state("networkidle")
        r["search_keeps_term"] = await pg.evaluate("() => (document.querySelector('.folder_list input.search_terms') || {}).value === 'report'")
        await pg.goto(B + "?page=settings"); await pg.wait_for_load_state("networkidle")
        r["sidebar_cleared"] = await pg.evaluate("() => (document.querySelector('.folder_list input.search_terms') || {}).value === ''")
        await pg.goto(B + "?page=sieve_filters"); await pg.wait_for_load_state("networkidle"); await pg.wait_for_timeout(2500)   # accounts arrive by AJAX
        r["sieve_empty_state"] = await pg.evaluate("""() => { const box = document.querySelector('#sieve_accounts'); if (!box) return false;
            const listed = box.querySelector('.sievefilters_accounts_item'), empty = box.querySelector('.empty_list'); return listed ? !empty : !!empty; }""")
        await b.close()
    r["no_console_errors"] = errs == []
    if errs: print(json.dumps(errs[:5]), file=sys.stderr)
    print(json.dumps(r))
asyncio.run(main())
