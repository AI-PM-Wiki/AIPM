(() => {
  "use strict";

  // 各功能继续管理 select 的选项、表单值和事件。展开时只创建当前列表。
  const isSelect = node => node instanceof HTMLSelectElement &&
    !node.multiple && node.size <= 1 && node.matches(":enabled");
  const controlFor = target => target instanceof HTMLSelectElement ? target : target.closest("label")?.control;
  const list = document.createElement("div");
  list.id = "aipm-select-list";
  list.className = "aipm-select-list rr-block";
  list.popover = "manual";
  list.tabIndex = -1;
  list.setAttribute("role", "listbox");
  let select;
  let options;
  let active;
  let search = "";
  let lastKey = 0;

  function close(restoreFocus = false) {
    if (!select) return;
    const trigger = select;
    select = null;
    changes.disconnect();
    visibility.disconnect();
    trigger.setAttribute("aria-expanded", "false");
    trigger.removeAttribute("aria-controls");
    if (list.matches(":popover-open")) list.hidePopover();
    list.remove();
    list.replaceChildren();
    list.removeAttribute("aria-activedescendant");
    options = active = null;
    search = "";
    if (restoreFocus) trigger.focus({ preventScroll: true });
  }

  function choose(option) {
    const trigger = select;
    if (!option || option.matches(":disabled") || !trigger.contains(option)) return;
    close(true);
    if (option.selected) return;
    trigger.selectedIndex = option.index;
    trigger.dispatchEvent(new Event("input", { bubbles: true }));
    trigger.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function highlight(item, scroll = true) {
    if (!item || item === active) return;
    active?.row.classList.remove("is-active");
    active = item;
    active.row.classList.add("is-active");
    list.setAttribute("aria-activedescendant", active.row.id);
    if (scroll) active.row.scrollIntoView({ block: "nearest" });
  }

  function position() {
    const anchor = select.getBoundingClientRect();
    const viewport = window.visualViewport;
    const left = viewport.offsetLeft + 8;
    const top = viewport.offsetTop + 8;
    const right = viewport.offsetLeft + viewport.width - 8;
    const bottom = viewport.offsetTop + viewport.height - 8;
    if (anchor.bottom < top || anchor.top > bottom || anchor.right < left || anchor.left > right) return close();
    const gap = 5;
    const below = bottom - anchor.bottom - gap;
    const above = anchor.top - top - gap;
    list.style.minWidth = Math.min(right - left, Math.max(140, anchor.width)) + "px";
    list.style.maxWidth = Math.min(right - left, Math.max(420, anchor.width)) + "px";
    list.style.maxHeight = Math.min(360, Math.max(above, below)) + "px";
    const { width, height } = list.getBoundingClientRect();
    list.style.left = Math.max(left, Math.min(anchor.left, right - width)) + "px";
    list.style.top = (height > below && above > below ? anchor.top - height - gap : anchor.bottom + gap) + "px";
  }

  function render() {
    if (!isSelect(select) || !select.isConnected || !select.options.length) return close();
    list.replaceChildren();
    list.removeAttribute("aria-activedescendant");
    options = [];
    active = null;
    let current;
    const groups = new Map([[select, list]]);
    for (const option of select.options) {
      const group = option.parentElement;
      if (option.hidden || group.hidden) continue;
      if (!groups.has(group)) {
        const container = document.createElement("div");
        container.setAttribute("role", "group");
        container.setAttribute("aria-label", group.label);
        list.append(container);
        groups.set(group, container);
      }
      const row = document.createElement("div");
      row.id = list.id + "-" + option.index;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(option.selected));
      row.textContent = option.label;
      groups.get(group).append(row);
      if (option.matches(":disabled")) {
        row.setAttribute("aria-disabled", "true");
        continue;
      }
      const item = { option, row };
      options.push(item);
      if (option.selected) current = item;
      row.addEventListener("click", () => choose(option));
      row.addEventListener("pointermove", event => {
        if (event.pointerType === "mouse") highlight(item, false);
      });
    }
    if (!list.childElementCount) return close();
    position();
    if (select) highlight(current || options[0]);
  }

  const changes = new MutationObserver(render);
  const visibility = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.target === select && !entry.isIntersecting)) close();
  });

  function open(trigger) {
    select = trigger;
    list.ariaLabel = select.ariaLabel || select.labels[0]?.firstChild?.textContent.trim() || select.title;
    select.setAttribute("aria-controls", list.id);
    select.setAttribute("aria-expanded", "true");
    (select.closest('dialog, [role="dialog"], [role="complementary"]') || document.body).append(list);
    list.showPopover();
    render();
    if (!select) return;
    list.focus({ preventScroll: true });
    changes.observe(select, { childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ["disabled", "hidden", "label", "selected"] });
    visibility.observe(select);
  }

  // 阻止系统选择器接管鼠标与触摸点击，保留 label 关联和键盘焦点。
  document.addEventListener("pointerdown", event => {
    if (select && controlFor(event.target) !== select && !list.contains(event.target)) close();
  }, true);
  document.addEventListener("mousedown", event => {
    if (event.button === 0 && isSelect(controlFor(event.target))) event.preventDefault();
  }, true);
  document.addEventListener("click", event => {
    const trigger = controlFor(event.target);
    if (!isSelect(trigger)) return;
    event.preventDefault();
    event.stopPropagation();
    if (select === trigger) return close(true);
    close();
    open(trigger);
  }, true);
  document.addEventListener("keydown", event => {
    if (!isSelect(event.target) || event.isComposing) return;
    if (!["Enter", " ", "ArrowDown", "ArrowUp", "F4", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    open(event.target);
    if (select && event.key === "Home") highlight(options[0]);
    if (select && event.key === "End") highlight(options.at(-1));
  }, true);
  list.addEventListener("keydown", event => {
    if (event.isComposing) return;
    if (event.key === "Tab") return close(true);
    event.stopPropagation();
    if (event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    if (event.key === "Escape" || event.key === "F4") return close(true);
    if (!active) return;
    const index = options.indexOf(active);
    const step = Math.max(1, Math.floor(list.clientHeight / active.row.offsetHeight) - 1);
    switch (event.key) {
      case "Enter": case " ": return choose(active.option);
      case "Home": return highlight(options[0]);
      case "End": return highlight(options.at(-1));
      case "ArrowUp": return event.altKey ? close(true) : highlight(options.at(index - 1));
      case "ArrowDown": return highlight(options[(index + 1) % options.length]);
      case "PageUp": return highlight(options[Math.max(0, index - step)]);
      case "PageDown": return highlight(options[Math.min(options.length - 1, index + step)]);
    }
    if (event.key.length !== 1 || event.altKey) return;
    const key = event.key.toLowerCase();
    search = event.timeStamp - lastKey < 700 && search !== key ? search + key : key;
    lastKey = event.timeStamp;
    const start = search.length === 1 ? index + 1 : index;
    const ordered = options.slice(start).concat(options.slice(0, start));
    highlight(ordered.find(item => item.option.label.toLowerCase().startsWith(search)));
  });
  list.addEventListener("mousedown", event => event.preventDefault());
  list.addEventListener("blur", () => close());
  window.addEventListener("blur", () => close());
  window.addEventListener("pagehide", () => close());
  document.addEventListener("scroll", event => {
    if (select && event.target.contains(select)) position();
  }, true);
  window.visualViewport.addEventListener("resize", () => { if (select) position(); });
  window.visualViewport.addEventListener("scroll", () => { if (select) position(); });
})();
