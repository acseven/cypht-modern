/* Small fixes on Cypht's own pages that CSS cannot make. Each block is independent. */
(() => {
  const run = (f) => { try { f(); } catch (e) { /* a failed fix leaves Cypht's own markup */ } };
  const SYSTEM_FLAGS = new Set(["seen", "answered", "recent", "flagged", "deleted", "draft"]);
  const page = new URLSearchParams(location.search).get("page") || "";
  // Cypht fills the message, the sidebar and the filter list after the page has loaded: run a fix again when its container changes.
  const watch = (el, f) => { if (el) { let t; new MutationObserver(() => { clearTimeout(t); t = setTimeout(() => run(f), 100); }).observe(el, { childList: true, subtree: true }); } };
  const messageHeader = () => {
    // The raw ISO date reads as a date; the original text stays in the title
    for (const el of document.querySelectorAll("small.js-header_date")) {
      if (el.title) continue;
      const iso = el.textContent.trim().split(" ")[0];
      const d = new Date(iso);
      if (!isNaN(d)) {
        el.title = el.textContent;
        el.textContent = new Intl.DateTimeFormat(navigator.language, { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(d);
      }
    }
    // A Tags row that only repeats IMAP system flags carries no information
    for (const el of document.querySelectorAll(".js-header_tags")) {
      const tokens = el.textContent.split(/[\s,]+/).filter(Boolean).map((t) => t.toLowerCase());
      const row = el.closest(".small_header");
      if (row && tokens.every((t) => SYSTEM_FLAGS.has(t))) row.hidden = true;
    }
  };
  const composeFrom = () => {
    // The sender select is labelled by what it does, not by its internal name
    const label = document.querySelector('label[for="compose_smtp_id"]');
    if (label) label.textContent = "From";
    const select = document.getElementById("compose_smtp_id");
    if (select) select.setAttribute("aria-label", "From");
  };
  const emptyState = () => {
    // An empty filters page says why it is empty (accounts that appear later replace the line)
    const box = document.getElementById("sieve_accounts");
    if (!box) return;
    let p = box.querySelector("p.empty_list");
    if ([...box.children].some((c) => c !== p)) { if (p) p.remove(); return; }
    if (!p) {
      p = document.createElement("p");
      p.className = "empty_list";
      p.textContent = "No account has filters turned on. Filters need a Sieve server; add one in Servers.";
      box.appendChild(p);
    }
  };
  const sidebar = () => {
    // Collapsed, the sidebar shows icons only, so each link needs its own name
    for (const a of document.querySelectorAll(".folder_list li a")) {
      const label = a.querySelector(".nav-label");
      if (label && !a.title) { a.title = label.textContent.trim(); a.setAttribute("aria-label", a.title); }
    }
    // The sidebar search box does not keep the last term (the search page itself does); once per input, so typing survives unread-count refreshes
    if (page !== "search") for (const i of document.querySelectorAll(".folder_list input.search_terms")) if (!i.dataset.mCleared) { i.dataset.mCleared = "1"; i.value = ""; }
  };
  const unsavedBar = () => {
    // Cypht's small "unsaved" icon becomes the same bar as the new interface; Save settings opens Cypht's own save page
    const icon = document.querySelector("a.unsaved_icon");
    if (!icon || document.querySelector(".savebar")) return;
    const href = icon.getAttribute("href") || "?page=save";
    const bar = document.createElement("div");
    bar.className = "savebar"; bar.setAttribute("role", "status"); bar.setAttribute("aria-live", "polite");
    const text = document.createElement("span");
    text.textContent = "Your changes are not saved. They are lost when this session ends.";
    const btn = document.createElement("a");
    btn.className = "savebar-btn"; btn.href = href; btn.textContent = "Save settings";
    bar.append(text, btn);
    icon.replaceWith(bar);
  };
  // Remember the last page before ?page=save, for the return after a good save. Classic navigates with
  // pushState, so the address is read at each event, not once. The server validates the value.
  const remember = () => run(() => {
    if (location.search && !/[?&]page=(save|logout)(&|$)/.test(location.search)) sessionStorage.setItem("modern.return", location.search);
  });
  for (const type of ["click", "keydown"]) document.addEventListener(type, remember, true);
  addEventListener("pagehide", remember);
  addEventListener("popstate", remember);
  document.addEventListener("submit", (e) => run(() => {
    const form = e.target;
    const back = sessionStorage.getItem("modern.return");
    if (!back || !form.querySelector("input.save_settings_password")) return;
    const input = form.querySelector('input[name="modern_return"]') || form.appendChild(document.createElement("input"));
    input.type = "hidden"; input.name = "modern_return"; input.value = back;
  }), true);
  // The new interface's per-device "light background" setting (same origin storage); on unless stored false.
  run(() => { if (JSON.parse(localStorage.getItem("modern.prefs") || "{}").lightMail === false) document.documentElement.setAttribute("data-mail-dark", ""); });
  // Cypht calls logout() when it cannot read a reply; its own version only reloads, for ever if the reply stays bad.
  // Reload once; if the same address asks again within 30 seconds, stop and say so.
  const limitReload = () => { window.logout = () => {
    const url = location.href;
    let last = {};
    try { last = JSON.parse(sessionStorage.getItem("modern.reload")) || {}; } catch (e) { /* no usable record */ }
    if (last.url === url && Date.now() - last.at < 30000) {
      Hm_Notices.show("The server sent a reply that could not be read. Reload the page to try again.", "danger", true, 86400);
      return;
    }
    sessionStorage.setItem("modern.reload", JSON.stringify({ url, at: Date.now() }));
    location.href = url;
  }; };
  // Cypht loads site.js with async, so it runs before or after this script. Its own logout() would replace ours, so wait for it.
  if (typeof window.logout === "function") limitReload();
  else document.querySelector('script[src*="site.js"]')?.addEventListener("load", limitReload);
  document.addEventListener("DOMContentLoaded", () => {
    remember();
    run(unsavedBar); run(messageHeader); run(composeFrom); run(emptyState); run(sidebar);
    watch(document.querySelector(".folder_list"), sidebar);
    watch(document.querySelector(".msg_text"), messageHeader);
    watch(document.getElementById("sieve_accounts"), emptyState);
  });
})();
