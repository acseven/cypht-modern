"""LAB ONLY: compose in real Chrome: write with formatting, attach a file, send (after the undo window), reply."""
import asyncio, glob, json, sys, os, email, time
from email import policy
from playwright.async_api import async_playwright
BASE = "http://127.0.0.1:8080/"
OUT = sys.argv[1] if len(sys.argv) > 1 else "/tmp/shots"

def new_mail(before):
    for _ in range(80):
        n = sorted(set(glob.glob("/tmp/lab-smtp/*.eml")) - before)
        if n: return email.message_from_binary_file(open(n[0], "rb"), policy=policy.default)
        time.sleep(0.1)

async def main():
    r = {}
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = await (await b.new_context(viewport={"width": 1440, "height": 900})).new_page()
        errs = []
        pg.on("console", lambda m: errs.append(m.text) if m.type in ("error", "warning") else None)
        pg.on("pageerror", lambda e: errs.append(str(e)))
        await pg.goto(BASE); await pg.fill("#username", "labuser"); await pg.fill("#password", "labpass")
        await pg.click("input[type=submit], button[type=submit]"); await pg.wait_for_load_state("networkidle")
        await pg.goto(BASE + "?page=modern"); await pg.wait_for_selector("[role=option]")
        await pg.keyboard.press("c")
        dlg = pg.get_by_role("dialog", name="New message")
        await dlg.wait_for()
        await dlg.get_by_label("To").fill("Emma Wilson <emma@personal.lab.test>,")
        await dlg.get_by_label("Subject").fill("E2E compose test")
        ed = dlg.get_by_role("textbox", name="Message")
        await ed.click(); await pg.keyboard.type("Hello ")
        await pg.keyboard.press("Control+b"); await pg.keyboard.type("bold"); await pg.keyboard.press("Control+b")
        await pg.keyboard.type(" and normal.")
        tmp = f"/tmp/e2e-attachment-{time.time_ns()}.txt"; open(tmp, "w").write("attachment content")
        await dlg.locator("input[type=file]").set_input_files(tmp)
        await dlg.get_by_text(os.path.basename(tmp)).wait_for()
        await pg.screenshot(path=f"{OUT}/m3-compose.png")
        before = set(glob.glob("/tmp/lab-smtp/*.eml"))
        await pg.keyboard.press("Control+Enter")
        await pg.locator(".toast", has_text="Sending").wait_for()
        await pg.locator(".toast", has_text="Sent.").wait_for(timeout=15000)
        m = new_mail(before)
        r["to"] = m["To"]; r["subject"] = m["Subject"]
        r["html_has_strong"] = "<strong>bold</strong>" in m.get_body(("html",)).get_content()
        r["attachment"] = [a.get_filename() for a in m.iter_attachments()] == [os.path.basename(tmp)]
        # reply to a message
        await pg.locator("[role=option]", has_text="Dinner on Saturday?").click()
        await pg.keyboard.press("r")
        rd = pg.get_by_role("dialog", name="Reply")
        await rd.wait_for()
        r["reply_subject"] = await rd.get_by_label("Subject").input_value()
        r["reply_from"] = await rd.get_by_label("From").evaluate("s => s.options[s.selectedIndex].text")
        await pg.screenshot(path=f"{OUT}/m3-reply.png")
        before = set(glob.glob("/tmp/lab-smtp/*.eml"))
        await rd.get_by_role("button", name="Send", exact=True).click()
        await pg.locator(".toast", has_text="Sent.").wait_for(timeout=15000)
        m = new_mail(before)
        r["reply_to"] = m["To"]; r["in_reply_to"] = bool(m["In-Reply-To"])
        r["errors"] = errs
        await b.close()
    print(json.dumps(r))
asyncio.run(main())
