/** @returns {void} */
(() => {
  const toggle = document.getElementById("find-toggle");
  const panel = document.getElementById("paper-find");
  const input = panel.querySelector("input");
  const count = panel.querySelector("output");
  const [prev, next, close] = panel.querySelectorAll("button");
  const book = JSON.parse(
    document.getElementById("reading-config")?.textContent || "null",
  );
  const here = book?.chapter || "main";
  const article = document.getElementById("paper-text");
  const key = "peerpedia:find:" + book?.submission;
  /** @type {{node:Text,start:number}[]} */
  const nodes = [];
  /** @type {Map<string,number>} */
  const counts = new Map();
  /** @type {number[]} */
  let offsets = [];
  let total = 0,
    active = -1,
    start = 0,
    length = 0,
    timer = 0;
  /** @type {Record<string,string>} */
  let chapters;
  let loading,
    partial = false,
    jumped = false;

  // Keep offsets in the original text nodes. Never rewrite a citation or formula.
  /** @param {Node} root @returns {string} */
  function textOf(root) {
    let text = "",
      block;
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const el = node.parentElement;
      if (
        !el ||
        el.closest(
          "button,script,style,svg,[hidden],.katex-mathml,.bm-heading-link,.reader-authors,.chapter-heading,.chapter-footer,.license-notice",
        )
      )
        continue;
      const parent = el.closest("p,h1,h2,h3,h4,h5,h6,li,td,th,pre,div");
      if (block !== parent) text += "\n";
      block = parent;
      if (root === article) nodes.push({ node, start: text.length });
      text += node.data.replace(/\s/g, " ");
    }
    return text;
  }

  /** @returns {Promise<Record<string,string>>} */
  async function indexPaper() {
    const local = textOf(article);
    if (!book) return { [here]: local };
    // Hand off plain text once on a chapter jump. Storage can be disabled.
    try {
      const text = sessionStorage.getItem(key);
      sessionStorage.removeItem(key);
      if (text) return { ...JSON.parse(text), [here]: local };
    } catch {}
    const text = Object.create(null);
    text[here] = local;
    try {
      const response = await fetch(book.chapters[here] + "&find=1");
      if (!response.ok) throw new Error();
      const pages = await response.json();
      const template = document.createElement("template");
      for (const [id, [title, html]] of Object.entries(pages)) {
        // This fragment stays inert and never enters the document.
        template.innerHTML = html;
        text[id] = title + "\n" + textOf(template.content);
      }
    } catch {
      partial = true;
    }
    return text;
  }

  /** @param {number} pos @returns {{node:Text,start:number}} */
  function at(pos) {
    let left = 0,
      right = nodes.length;
    while (left + 1 < right) {
      const mid = (left + right) >> 1;
      if (nodes[mid].start <= pos) left = mid;
      else right = mid;
    }
    return nodes[left];
  }
  /** @param {number} pos @returns {Range} */
  function range(pos) {
    const first = at(pos),
      last = at(pos + length - 1);
    const hit = new Range();
    hit.setStart(first.node, pos - first.start);
    hit.setEnd(last.node, pos + length - last.start);
    return hit;
  }

  /** @param {number} target @returns {void} */
  function jump(target) {
    if (!jumped) document.dispatchEvent(new Event("reader-jump"));
    jumped = true;
    active = (target + total) % total;
    let index = active;
    for (const [id, size] of counts) {
      if (index < size) {
        if (id === here) break;
        const fragment = new URLSearchParams({
          find: input.value,
          hit: String(index),
        });
        try {
          if (!partial) sessionStorage.setItem(key, JSON.stringify(chapters));
        } catch {}
        location.assign(book.chapters[id] + "#" + fragment);
        return;
      }
      index -= size;
    }
    const hit = range(offsets[index]);
    if (CSS.highlights) CSS.highlights.set("find-active", new Highlight(hit));
    else {
      getSelection().removeAllRanges();
      getSelection().addRange(hit);
    }
    let el = hit.startContainer.parentElement;
    while ((el = el.closest("details"))) {
      el.open = true;
      el = el.parentElement;
    }
    const height = window.visualViewport?.height || innerHeight;
    const center = (height + panel.parentElement.offsetHeight) / 2;
    window.scrollBy(0, hit.getBoundingClientRect().top - center);
    count.textContent = active + 1 + " / " + total + (partial ? " here" : "");
  }

  /** @returns {void} */
  function clear() {
    clearTimeout(timer);
    CSS.highlights?.delete("find-hit");
    CSS.highlights?.delete("find-active");
    if (!CSS.highlights && active >= 0) getSelection().removeAllRanges();
    count.textContent = "";
    prev.disabled = next.disabled = true;
    active = -1;
    total = 0;
  }

  /** @param {number} direction @returns {void} */
  function step(direction) {
    const first = direction > 0 ? start : start - 1;
    if (total) jump(active < 0 ? first : active + direction);
  }

  /** @param {number} [index] @param {number} [direction] @returns {Promise<void>} */
  async function search(index = 0, direction = 0) {
    clear();
    const query = input.value.trim();
    if (!query) return;
    count.textContent = "Searching…";
    chapters = await (loading ??= indexPaper());
    if (panel.hidden || input.value.trim() !== query) return;
    const literal = new RegExp(
      query.replace(/[.*+?^{}()|[\]\\$]/g, "\\$&"),
      "giu",
    );
    length = query.length;
    offsets = [];
    total = 0;
    for (const id of book?.chapter_order ?? [here]) {
      const before = total;
      if (id === here) start = total;
      for (const match of (chapters[id] || "").matchAll(literal)) {
        if (id === here) offsets.push(match.index);
        total++;
      }
      counts.set(id, total - before);
    }
    prev.disabled = next.disabled = !total;
    if (!total) count.textContent = partial ? "None here" : "No matches";
    else if (!offsets.length) {
      count.textContent = total === 1 ? "1 match" : total + " matches";
      if (direction) step(direction);
    } else {
      if (CSS.highlights)
        CSS.highlights.set(
          "find-hit",
          new Highlight(...offsets.slice(0, 250).map(range)),
        );
      jump(start + (offsets[index] === undefined ? 0 : index));
    }
  }

  /** @param {boolean} open @returns {void} */
  function show(open) {
    panel.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    if (open) {
      for (const menu of document.querySelectorAll(".reader-tools details"))
        menu.open = false;
      input.focus({ preventScroll: true });
      input.select();
    } else {
      clear();
      input.value = "";
      jumped = false;
      toggle.focus({ preventScroll: true });
    }
  }
  /** @param {KeyboardEvent} event @returns {void} */
  function keys(event) {
    if (
      event.isComposing ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      document.querySelector("dialog[open]")
    )
      return;
    if (
      event.key === "/" &&
      !event.target.matches("input,textarea,[contenteditable]")
    ) {
      event.preventDefault();
      show(true);
    } else if (!panel.hidden && event.key === "Escape") {
      event.preventDefault();
      show(false);
    } else if (event.target === input && event.key === "Enter") {
      event.preventDefault();
      const direction = event.shiftKey ? -1 : 1;
      if (total) step(direction);
      else void search(0, direction);
    }
  }
  toggle.hidden = false;
  toggle.onclick = /** @returns {void} */ () => show(panel.hidden);
  next.onclick = /** @returns {void} */ () => step(1);
  prev.onclick = /** @returns {void} */ () => step(-1);
  close.onclick = /** @returns {void} */ () => show(false);
  input.oninput = /** @returns {void} */ () => {
    clear();
    timer = setTimeout(search, 100);
  };
  document.addEventListener("keydown", keys);
  document.getElementById("reading-return").addEventListener(
    "click",
    /** @returns {void} */ () => {
      if (!panel.hidden) show(false);
    },
  );
  if (location.hash.startsWith("#find=")) {
    const params = new URLSearchParams(location.hash.slice(1));
    history.replaceState(
      history.state,
      "",
      location.pathname + location.search,
    );
    jumped = true;
    show(true);
    input.value = params.get("find").slice(0, 160);
    void search(Number(params.get("hit")));
  }
})();
