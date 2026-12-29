"""Browser check (R55): a reply Cypht cannot read reloads the page once, shows a message, and stops."""
import asyncio, collections, os, socket, pytest

pytest.importorskip("playwright")
CHROME = "/usr/bin/google-chrome"
BASE = "http://127.0.0.1:8080/"
NOTICE = "could not be read"

def _up():
    try:
        socket.create_connection(("127.0.0.1", 8080), timeout=1).close(); return os.path.exists(CHROME)
    except OSError:
        return False

pytestmark = pytest.mark.skipif(not _up(), reason="lab or Chrome not available")

# (faked reply, expected page loads, notice visible, message text visible); None fakes nothing, the real reply comes through
CASES = [
    pytest.param(None, 1, False, True, id="control"),
    pytest.param((502, "Bad Gateway"), 2, True, False, id="502-plain-text"),
    pytest.param((200, "\n<br />\n<b>Fatal error</b>: x"), 2, True, False, id="php-fatal-error"),
    pytest.param((200, '{"error":"x"}'), 2, True, False, id="json-without-login-state"),
    pytest.param((200, '{"status":"not callable"}'), 2, True, False, id="not-callable"),
]

async def _open_first_message(fake, hold=False, slow=None):
    """Sign in, open the first combined-inbox message in classic, fake only its content reply.
    Returns (page loads after 6 s, notice visible, message text visible); with hold, 11 s more pass first.
    slow names a script that arrives 500 ms late."""
    from playwright.async_api import async_playwright
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME, args=["--no-sandbox"])
        pg = await b.new_page()
        loads = collections.Counter()
        await pg.goto(BASE)
        await pg.fill("#username", "labuser"); await pg.fill("#password", "labpass")
        await pg.click("input[type=submit], button[type=submit]")
        await pg.wait_for_load_state("load")
        await pg.goto(BASE + "?page=message_list&list_path=combined_inbox")
        sel = '.message_table_body a[href*="page=message&"]'
        await pg.wait_for_selector(sel, timeout=40000)
        href = await pg.locator(sel).first.get_attribute("href")

        async def reply(route):
            if "ajax_imap_message_content" in (route.request.post_data or ""):
                await route.fulfill(status=fake[0], body=fake[1], content_type="text/plain")
            else:
                if slow and f"/{slow}?" in route.request.url: await asyncio.sleep(0.5)
                await route.continue_()
        if fake:
            await pg.route("**/*", reply)

        pg.on("request", lambda r: loads.update(["doc"]) if r.resource_type == "document" else None)
        await pg.goto(BASE + href)
        await pg.wait_for_timeout(6000)
        notice = NOTICE in await pg.evaluate("document.body.innerText")
        if hold:
            # the notice must not close by itself, and the page must not reload again
            await pg.wait_for_timeout(11000)
            notice = notice and NOTICE in await pg.evaluate("document.body.innerText")
        text = bool(await pg.locator(".msg_text_inner").count())
        await b.close()
        return loads["doc"], notice, text

@pytest.mark.parametrize("fake,page_loads,notice,text", CASES)
def test_reply_reloads_once_then_stops(fake, page_loads, notice, text):
    loads, seen, msg_text = asyncio.run(_open_first_message(fake))
    assert loads == page_loads, f"{loads} page loads"
    assert seen == notice, "notice visible" if notice else "no notice"
    assert msg_text == text, "message text visible" if text else "no message text"

def test_notice_does_not_close_by_itself():
    loads, seen, _ = asyncio.run(_open_first_message((502, "Bad Gateway"), hold=True))
    assert loads == 2, f"{loads} page loads"
    assert seen, "notice still visible 17 s after the first load"

@pytest.mark.parametrize("slow", ["site.js", "classic.js"])
def test_works_in_either_script_order(slow):
    """Cypht loads site.js with async: it can run before or after classic.js."""
    loads, seen, _ = asyncio.run(_open_first_message((502, "Bad Gateway"), slow=slow))
    assert loads == 2, f"{loads} page loads"
    assert seen, "notice visible"
