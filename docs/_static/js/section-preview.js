(() => {
  "use strict";

  const chapters = new Map();
  const headings = "h2, h3, h4, h5, h6";
  let current = null;
  let pending, dismissal, frame;

  async function chapter(url) {
    if (chapters.has(url.pathname)) return chapters.get(url.pathname);
    const response = await fetch(url.pathname, { mode: "same-origin" });
    if (!response.ok) throw new Error("Cannot load chapter: " + url.pathname);
    const template = document.createElement("template");
    template.innerHTML = await response.text();
    const body = template.content.querySelector(".system-design");
    const title = template.content.querySelector(".md-content__inner > h1").textContent.trim();
    body.querySelectorAll(".headerlink, button, script, style, template").forEach(node => node.remove());
    for (const link of body.querySelectorAll("a[href]")) {
      link.href = new URL(link.getAttribute("href"), url).href;
    }
    for (const image of body.querySelectorAll("img[src]")) {
      image.loading = "lazy";
      image.src = new URL(image.getAttribute("src"), url).href;
    }
    body.remove();
    if (chapters.size >= 8) chapters.delete(chapters.keys().next().value);
    const result = { title, body };
    chapters.set(url.pathname, result);
    return result;
  }

  function fill(panel, url, { title, body }) {
    const content = panel.querySelector(".section-preview-content");
    let start = body.firstElementChild;
    let level = 1;
    if (url.hash) {
      const heading = body.querySelector("#" + CSS.escape(decodeURIComponent(url.hash.slice(1))));
      if (!heading?.matches(headings)) throw new Error("Missing section: " + url.href);
      title = heading.textContent.trim();
      level = Number(heading.tagName[1]);
      start = heading.nextElementSibling;
    }
    for (let node = start; node; node = node.nextElementSibling) {
      if (node.matches(headings) && Number(node.tagName[1]) <= level) break;
      content.append(node.cloneNode(true));
    }
    content.querySelectorAll("[id]").forEach(node => node.removeAttribute("id"));
    panel.querySelector("h2").textContent = title;
    panel.querySelector("footer a").href = url.href;
  }

  function close(restoreFocus = false) {
    clearTimeout(pending);
    clearTimeout(dismissal);
    cancelAnimationFrame(frame);
    if (!current) return;
    const { trigger, panel } = current;
    if (restoreFocus && trigger.isConnected) trigger.focus({ preventScroll: true });
    trigger.setAttribute("aria-expanded", "false");
    trigger.removeAttribute("aria-controls");
    panel.remove();
    current = null;
  }

  function position() {
    if (!current) return;
    const { trigger, panel } = current;
    if (!trigger.isConnected) return close();
    if (trigger.matches("button")) return;
    const margin = 12;
    const gap = 7;
    const anchor = trigger.getBoundingClientRect();
    const ceiling = document.querySelector(".md-header").getBoundingClientRect().bottom + margin;
    if (anchor.bottom < ceiling || anchor.top > innerHeight - margin) return close();
    const above = anchor.top - ceiling - gap;
    const below = innerHeight - margin - anchor.bottom - gap;
    const content = panel.querySelector(".section-preview-content");
    const fullHeight = panel.offsetHeight + content.scrollHeight - content.clientHeight;
    const width = panel.offsetWidth;
    const rightRoom = innerWidth - margin - anchor.right - gap;
    const leftRoom = anchor.left - gap - margin;
    if (fullHeight > Math.max(above, below) && Math.max(rightRoom, leftRoom) >= width) {
      const limit = Math.min(innerHeight - ceiling - margin, 800);
      const top = (anchor.top + anchor.bottom - Math.min(limit, fullHeight)) / 2;
      panel.style.left = (rightRoom >= width ? anchor.right + gap : anchor.left - gap - width) + "px";
      panel.style.maxHeight = limit + "px";
      panel.style.bottom = "auto";
      panel.style.top = Math.max(ceiling, Math.min(top, innerHeight - margin - limit)) + "px";
      return;
    }
    const left = Math.min(anchor.left, innerWidth - width - margin);
    const down = below >= above || below >= fullHeight;
    panel.style.left = Math.max(margin, left) + "px";
    panel.style.maxHeight = Math.min(innerHeight * .75, down ? below : above) + "px";
    panel.style.top = down ? anchor.bottom + gap + "px" : "auto";
    panel.style.bottom = down ? "auto" : innerHeight - anchor.top + gap + "px";
  }

  function reposition() {
    if (!current) return;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(position);
  }

  function leave() {
    clearTimeout(pending);
    clearTimeout(dismissal);
    if (current && !current.panel.contains(document.activeElement)) {
      dismissal = setTimeout(close, 180);
    }
  }

  async function open(link, trigger, moveFocus = false) {
    clearTimeout(pending);
    clearTimeout(dismissal);
    if (current?.trigger === trigger) {
      if (moveFocus) {
        current.moveFocus = true;
        if (current.panel.isConnected) current.panel.querySelector(".section-preview-content").focus({ preventScroll: true });
      }
      return;
    }
    close();
    const url = new URL(link.href);
    const panel = document.getElementById("section-preview-dialog").content.firstElementChild.cloneNode(true);
    if (trigger === link) panel.dataset.placement = "anchor";
    current = { trigger, panel, moveFocus };
    const source = await chapter(url);
    if (current?.panel !== panel || !trigger.isConnected) return;
    fill(panel, url, source);
    panel.querySelector("button").addEventListener("click", () => close(true));
    panel.addEventListener("pointerenter", () => clearTimeout(dismissal));
    panel.addEventListener("pointerleave", event => {
      if (event.pointerType !== "touch") leave();
    });
    trigger.setAttribute("aria-controls", panel.id);
    trigger.setAttribute("aria-expanded", "true");
    document.body.append(panel);
    position();
    if (current?.moveFocus) panel.querySelector(".section-preview-content").focus({ preventScroll: true });
  }

  function schedule(link) {
    clearTimeout(pending);
    clearTimeout(dismissal);
    if (current?.trigger === link) return;
    pending = setTimeout(() => open(link, link), 300);
  }

  function setup() {
    close();
    const article = document.querySelector(".system-design");
    if (!article || article.querySelector(".section-preview-trigger")) return;
    const button = document.getElementById("section-preview-trigger").content.firstElementChild;
    for (const link of article.querySelectorAll("a[href]:not(.headerlink)")) {
      if (link.origin !== location.origin || !link.pathname.startsWith("/system-design/") ||
          !link.pathname.endsWith("/")) continue;
      link.setAttribute("aria-haspopup", "dialog");
      link.setAttribute("aria-expanded", "false");
      link.addEventListener("pointerenter", event => {
        if (event.pointerType !== "touch") schedule(link);
      });
      link.addEventListener("pointerleave", event => {
        if (event.pointerType !== "touch") leave();
      });
      link.addEventListener("focus", () => {
        if (link.matches(":focus-visible")) schedule(link);
      });
      link.addEventListener("blur", leave);
      link.addEventListener("click", () => close());
      link.addEventListener("keydown", event => {
        if (event.key !== "ArrowDown" || event.altKey || event.metaKey || event.ctrlKey) return;
        event.preventDefault();
        open(link, link, true);
      });
      const trigger = button.cloneNode(true);
      trigger.setAttribute("aria-label", "预览" + link.textContent.trim());
      trigger.addEventListener("click", () => {
        if (current?.trigger === trigger) close(true);
        else open(link, trigger, true);
      });
      link.after(trigger);
    }
  }

  function dismissOutside(event) {
    if (!current || current.panel.contains(event.target) || current.trigger.contains(event.target)) return;
    close();
  }
  document.addEventListener("pointerdown", dismissOutside, true);
  document.addEventListener("focus", event => {
    if (current?.panel.contains(event.target)) clearTimeout(dismissal);
    else dismissOutside(event);
  }, true);
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    clearTimeout(pending);
    if (!current) return;
    event.preventDefault();
    close(current.panel.contains(document.activeElement));
  });
  window.addEventListener("scroll", reposition, { passive: true });
  window.addEventListener("resize", reposition);
  window.addEventListener("hashchange", () => close());
  if (typeof document$ !== "undefined") document$.subscribe(setup);
  else setup();
})();
