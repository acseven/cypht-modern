// LAB ONLY helpers for classic.py: WCAG contrast of an element's text against the colour actually painted behind it.
(() => {
  const rgba = (c) => {
    const v = (c.match(/[\d.]+/g) || []).map(Number);
    if (c.startsWith("color(")) { const [r, g, b, a = 1] = v; return [r * 255, g * 255, b * 255, a]; }
    const [r, g, b, a = 1] = v; return [r, g, b, a];
  };
  // Composite translucent backgrounds over their ancestors' (hover tints are color-mix with transparent).
  const bg = (el) => {
    if (!el) return [255, 255, 255];
    const [r, g, b, a] = rgba(getComputedStyle(el).backgroundColor);
    if (a >= 1) return [r, g, b];
    const [pr, pg, pb] = bg(el.parentElement);
    return [r * a + pr * (1 - a), g * a + pg * (1 - a), b * a + pb * (1 - a)];
  };
  const lum = ([r, g, b]) => { const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const ratio = (x, y) => { const a = lum(x), b = lum(y); return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100; };
  window.contrast = {
    // lowest text contrast among el and its visible descendants that hold text
    text: (el) => {
      if (!el) return 0;
      const all = [el, ...el.querySelectorAll("*")].filter((e) => e.offsetWidth && [...e.childNodes].some((n) => (n.nodeType === 3 && n.textContent.trim()) || e.matches(".bi")));
      return Math.min(...all.map((e) => ratio(rgba(getComputedStyle(e).color), bg(e))));
    },
    // border colour of el against the background behind it
    edge: (el) => (el ? ratio(rgba(getComputedStyle(el).borderTopColor), bg(el.parentElement)) : 0),
    // words in el broken across two lines
    broken: (el) => {
      const out = [];
      for (const t of [...el.querySelectorAll("*")].flatMap((e) => [...e.childNodes]).filter((n) => n.nodeType === 3)) {
        for (const m of t.textContent.matchAll(/\S+/g)) {
          const r = document.createRange(); r.setStart(t, m.index); r.setEnd(t, m.index + m[0].length);
          const tops = new Set([...r.getClientRects()].map((q) => Math.round(q.top)));
          if (tops.size > 1) out.push(m[0]);
        }
      }
      return out;
    },
    // sidebar rows: one padding, one inset to the first icon or link, one right edge, every count flush with it
    rows: () => {
      const px = (v) => Math.round(parseFloat(v));
      const rows = [...document.querySelectorAll(".folder_list .folders li")].filter((li) => li.offsetWidth && !li.matches(".menu_search") && li.querySelector(":scope > a, :scope > div > a"));
      const pads = new Set(), insets = new Set(), rights = new Set(), counts = [];
      for (const li of rows) {
        const s = getComputedStyle(li), box = li.getBoundingClientRect();
        pads.add(["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"].map((k) => px(s[k])).join(" "));
        const first = [...li.children].find((e) => e.offsetWidth && !e.matches("ul"));
        insets.add(Math.round(first.getBoundingClientRect().left - box.left));
        rights.add(Math.round(box.right));
        const n = li.querySelector(":scope > [class*='count']");
        if (n && n.textContent.trim()) counts.push(Math.round(box.right - px(s.paddingRight) - n.getBoundingClientRect().right));
      }
      // the search field fills its row, as Cypht draws it
      const q = document.querySelector(".folder_list .menu_search"), f = q && q.querySelector(":scope > form");
      const search = f ? Math.round(q.getBoundingClientRect().width - f.getBoundingClientRect().width) : null;
      return { rows: rows.length, pads: [...pads], insets: [...insets], rights: [...rights], counts, search };
    },
    // [left, right] inset of a row's visible content (text and empty boxes such as icons and the checkbox) to the row's edges
    insets: (tr) => {
      const box = tr.getBoundingClientRect(); let l = Infinity, r = -Infinity;
      const w = document.createTreeWalker(tr, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        let rects;
        if (n.nodeType === 3) { if (!n.textContent.trim()) continue; const g = document.createRange(); g.selectNodeContents(n); rects = [...g.getClientRects()]; }
        else if (!n.childNodes.length && !n.matches("td, input[type=hidden]")) rects = [n.getBoundingClientRect()];   // an empty box: an icon, the checkbox label
        else continue;
        const td = (n.nodeType === 3 ? n.parentElement : n).closest("td"); if (!td) continue;
        const c = td.getBoundingClientRect();   // text cut off by its cell counts only to the cell's edge
        for (const q of rects) if (q.width >= 1 && q.height >= 1) { l = Math.min(l, Math.max(q.left, c.left)); r = Math.max(r, Math.min(q.right, c.right)); }
      }
      return [Math.round(l - box.left), Math.round(box.right - r)];
    },
    // a marked row: [gap from its last visible mark to the date text, difference of their vertical centres]; null when no mark shows
    mark: (tr) => {
      const icon = [...tr.querySelectorAll("td.icon > *")].filter((e) => e.offsetWidth).pop(), d = tr.querySelector("td.msg_date");
      if (!icon || !d) return null;
      const g = document.createRange(); g.selectNodeContents(d); const t = [...g.getClientRects()].filter((q) => q.width >= 1)[0], i = icon.getBoundingClientRect();
      return [Math.round(t.left - i.right), Math.round(Math.abs((t.top + t.bottom) / 2 - (i.top + i.bottom) / 2))];
    },
    // computed padding of each cell in a message row
    cells: (tr) => [...tr.children].map((td) => getComputedStyle(td).padding).join(" | "),
  };
})();
