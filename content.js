(function () {
  "use strict";

  const match = globalThis.GChatMatch;
  const IS_MAC = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || "");
  const SKIP_TAGS = new Set(["STYLE", "SCRIPT", "NOSCRIPT", "TEMPLATE", "SVG"]);
  const SEARCH_DEBOUNCE_MS = 160;
  const SEARCH_POLL_MS = 70;
  const SEARCH_RELEVANT_SETTLE_MS = 180;
  const SEARCH_TIMEOUT_MS = 1800;

  let palette = null;
  let suppressedKeyUp = { key: "", code: "", until: 0 };

  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keypress", onKeyPress, true);
  window.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("paste", onPaste, true);
  window.addEventListener("copy", onCopy, true);
  window.addEventListener("cut", onCut, true);
  window.addEventListener("message", onFrameMessage);

  function rememberSuppressedKeyUp(event) {
    suppressedKeyUp = {
      key: event.key || "",
      code: event.code || "",
      until: Date.now() + 500,
    };
  }

  function onFrameMessage(event) {
    if (event.origin !== location.origin) return;
    if (!event.data || event.data.source !== "gqs" || event.data.action !== "toggle") return;
    if (!isRelatedFrame(event.source)) return;
    if (palette) closePalette();
    else openPalette();
  }

  function isRelatedFrame(source) {
    if (!source || source === window) return false;
    if (source === window.top || source === window.parent) return true;
    return isDescendantFrame(window, source, 0);
  }

  function isDescendantFrame(win, target, depth) {
    if (depth > 4) return false;
    let len = 0;
    try {
      len = win.frames.length;
    } catch {
      return false;
    }
    for (let i = 0; i < len; i += 1) {
      let child;
      try {
        child = win.frames[i];
      } catch {
        continue;
      }
      if (child === target) return true;
      if (isDescendantFrame(child, target, depth + 1)) return true;
    }
    return false;
  }

  function topIsSameOrigin() {
    if (window === window.top) return false;
    try {
      return window.top.location.origin === location.origin;
    } catch {
      return false;
    }
  }

  function hasChatUI(doc) {
    const root = doc || document;
    if (!root) return false;
    if (findSearch(root)) return true;
    for (const item of root.querySelectorAll("[role='listitem']")) {
      if (item.closest(".gqs-backdrop")) continue;
      const list = item.closest("[role='list']");
      const listRect = list ? list.getBoundingClientRect() : null;
      if (match.acceptConversationRow(listLabels(item), item.getBoundingClientRect(), listRect)) return true;
    }
    return false;
  }

  function findChatChildFrame(win, depth) {
    if (depth > 3) return null;
    let len = 0;
    try {
      len = win.frames.length;
    } catch {
      return null;
    }
    for (let i = 0; i < len; i += 1) {
      let child;
      try {
        child = win.frames[i];
        if (child.location.origin !== location.origin) continue;
        if (hasChatUI(child.document)) return child;
        const deeper = findChatChildFrame(child, depth + 1);
        if (deeper) return deeper;
      } catch {
        continue;
      }
    }
    return null;
  }

  function toggleFromShortcut(event) {
    if (palette) {
      rememberSuppressedKeyUp(event);
      closePalette();
      return;
    }
    if (window !== window.top) {
      if (topIsSameOrigin() && !hasChatUI()) {
        rememberSuppressedKeyUp(event);
        window.top.postMessage({ source: "gqs", action: "toggle" }, location.origin);
        return;
      }
      if (!hasChatUI() && (window.innerWidth < 300 || window.innerHeight < 200)) return;
    } else if (!hasChatUI()) {
      const child = findChatChildFrame(window, 0);
      if (child) {
        rememberSuppressedKeyUp(event);
        child.postMessage({ source: "gqs", action: "toggle" }, location.origin);
        return;
      }
    }
    openPalette();
  }

  function onKeyDown(event) {
    if (isSwitcherShortcut(event)) {
      takeKey(event);
      toggleFromShortcut(event);
      return;
    }
    if (!palette) return;
    if (redirectTyping(event)) return;
    onPaletteKey(event);
  }

  function onKeyPress(event) {
    if (isSwitcherShortcut(event)) {
      takeKey(event);
      return;
    }
    if (palette && event.target !== palette.input) {
      takeKey(event);
    }
  }

  function onKeyUp(event) {
    if (isSwitcherShortcut(event)) {
      takeKey(event);
      return;
    }
    if (palette) {
      if (event.target !== palette.input) {
        takeKey(event);
        return;
      }
      if (
        event.key === "Escape" ||
        event.key === "Enter" ||
        event.key === "ArrowDown" ||
        event.key === "ArrowUp" ||
        event.key === "PageDown" ||
        event.key === "PageUp" ||
        event.key === "Tab"
      ) {
        takeKey(event);
      }
      return;
    }
    if (!event.isTrusted) return;
    if (Date.now() <= suppressedKeyUp.until) {
      if (
        (suppressedKeyUp.key && event.key === suppressedKeyUp.key) ||
        (suppressedKeyUp.code && event.code === suppressedKeyUp.code)
      ) {
        suppressedKeyUp = { key: "", code: "", until: 0 };
        takeKey(event);
      }
    }
  }

  function onPaste(event) {
    if (!palette || event.target === palette.input) return;
    takeKey(event);
    const raw = event.clipboardData ? event.clipboardData.getData("text/plain") : "";
    const cleaned = raw.replace(/[\r\n]+/g, " ");
    if (cleaned) applyInputEdit("insert", cleaned);
  }

  function onCopy(event) {
    if (!palette || event.target === palette.input) return;
    takeKey(event);
    const input = palette.input;
    const start = input.selectionStart == null ? 0 : input.selectionStart;
    const end = input.selectionEnd == null ? 0 : input.selectionEnd;
    if (start !== end && event.clipboardData) {
      event.clipboardData.setData("text/plain", input.value.slice(start, end));
    }
  }

  function onCut(event) {
    if (!palette || event.target === palette.input) return;
    takeKey(event);
    const input = palette.input;
    const start = input.selectionStart == null ? 0 : input.selectionStart;
    const end = input.selectionEnd == null ? 0 : input.selectionEnd;
    if (start !== end && event.clipboardData) {
      event.clipboardData.setData("text/plain", input.value.slice(start, end));
      applyInputEdit("backspace");
    }
  }

  function isSwitcherShortcut(event) {
    if (event.repeat || event.isComposing || event.altKey || event.shiftKey) return false;
    if (Number(event.metaKey) + Number(event.ctrlKey) !== 1) return false;
    if (event.key === "k" || event.key === "K") return true;
    if (!/^[a-z]$/i.test(event.key || "") && event.code === "KeyK") return true;
    return false;
  }

  function redirectTyping(event) {
    if (event.isComposing || event.keyCode === 229) return false;
    if (event.target === palette.input) return false;

    const key = event.key;
    const lower = key.toLowerCase();
    const chord = event.metaKey || event.ctrlKey;

    if (chord && !event.altKey && !event.shiftKey) {
      if (lower === "a") {
        takeKey(event);
        palette.input.focus();
        palette.input.select();
        return true;
      }
      if (lower === "v" || lower === "c" || lower === "x") {
        // Let the browser fire the clipboard event, which our capture-phase
        // paste/copy/cut listener intercepts and redirects to palette.input.
        return false;
      }
      if (lower === "z" || lower === "y") {
        takeKey(event);
        return true;
      }
      if (IS_MAC && event.ctrlKey && !event.metaKey && (lower === "n" || lower === "p")) {
        return false;
      }
    }

    if (key === "Backspace") {
      takeKey(event);
      if (IS_MAC && event.metaKey) applyInputEdit("backspaceLine");
      else if ((IS_MAC && event.altKey) || (!IS_MAC && event.ctrlKey)) applyInputEdit("backspaceWord");
      else applyInputEdit("backspace");
      return true;
    }

    if (key === "Delete") {
      takeKey(event);
      if ((IS_MAC && event.altKey) || (!IS_MAC && event.ctrlKey)) applyInputEdit("deleteWord");
      else applyInputEdit("delete");
      return true;
    }

    if (key === "ArrowLeft") {
      takeKey(event);
      if (IS_MAC && event.metaKey) applyInputEdit("moveStart");
      else if ((IS_MAC && event.altKey) || (!IS_MAC && event.ctrlKey)) applyInputEdit("moveWordLeft");
      else applyInputEdit("moveLeft");
      return true;
    }

    if (key === "ArrowRight") {
      takeKey(event);
      if (IS_MAC && event.metaKey) applyInputEdit("moveEnd");
      else if ((IS_MAC && event.altKey) || (!IS_MAC && event.ctrlKey)) applyInputEdit("moveWordRight");
      else applyInputEdit("moveRight");
      return true;
    }

    if (key === "Home") {
      takeKey(event);
      applyInputEdit("moveStart");
      return true;
    }

    if (key === "End") {
      takeKey(event);
      applyInputEdit("moveEnd");
      return true;
    }

    if (chord || event.altKey) return false;
    if (key.length !== 1) return false;
    takeKey(event);
    applyInputEdit("insert", key);
    return true;
  }

  function applyInputEdit(action, text) {
    const input = palette.input;
    const next = match.editInputText(input.value, input.selectionStart, input.selectionEnd, action, text);
    input.value = next.value;
    input.selectionStart = next.start;
    input.selectionEnd = next.end;
    if (next.changed) {
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }

  function onPaletteKey(event) {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      takeKey(event);
      rememberSuppressedKeyUp(event);
      closePalette();
      return;
    }
    if (
      event.key === "ArrowDown" ||
      event.key === "ArrowUp" ||
      event.key === "PageDown" ||
      event.key === "PageUp"
    ) {
      takeKey(event);
      moveSelection(event.key);
      return;
    }
    if (IS_MAC && event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
      const lower = event.key.toLowerCase();
      if (lower === "n") {
        takeKey(event);
        moveSelection("ArrowDown");
        return;
      }
      if (lower === "p") {
        takeKey(event);
        moveSelection("ArrowUp");
        return;
      }
    }
    if (event.key === "Enter") {
      takeKey(event);
      rememberSuppressedKeyUp(event);
      activate(palette.results[palette.selected]);
      return;
    }
    if (event.key === "Tab") takeKey(event);
  }

  function takeKey(event) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  function openPalette() {
    if (!document.documentElement) return;
    suppressedKeyUp = { key: "", code: "", until: 0 };
    const previousFocus = document.activeElement instanceof Element ? document.activeElement : null;
    const root = document.createElement("div");
    root.className = "gqs-backdrop";
    if (pageIsDark()) root.classList.add("gqs-dark");
    root.addEventListener("mousedown", (event) => {
      if (event.target === root) {
        event.preventDefault();
        closePalette();
      }
    });

    const panel = document.createElement("div");
    panel.className = "gqs-panel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-label", "Search Google Chat");
    root.appendChild(panel);

    const input = document.createElement("input");
    input.className = "gqs-input";
    input.type = "text";
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-expanded", "true");
    input.setAttribute("aria-controls", "gqs-results");
    input.placeholder = "Search chats, spaces, and people";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.addEventListener("input", scheduleSearch);
    panel.appendChild(input);

    const list = document.createElement("div");
    list.className = "gqs-list";
    list.id = "gqs-results";
    list.setAttribute("role", "listbox");
    panel.appendChild(list);

    const foot = document.createElement("div");
    foot.className = "gqs-foot";
    const hints = document.createElement("div");
    hints.className = "gqs-foot-hints";
    hints.append(hint(["↑", "↓"], "move"), hint(["↵"], "open"), hint(["esc"], "close"));
    const footStatus = document.createElement("span");
    footStatus.className = "gqs-foot-status";
    footStatus.setAttribute("aria-live", "polite");
    foot.append(hints, footStatus);
    panel.appendChild(foot);

    document.documentElement.classList.add("gqs-open");
    document.documentElement.appendChild(root);
    const search = findSearch();
    palette = {
      root,
      input,
      list,
      footStatus,
      conversations: collectConversations(),
      results: [],
      selected: 0,
      userMovedSelection: false,
      token: 0,
      timer: 0,
      poll: 0,
      searching: false,
      lastRemoteQuery: "",
      previousSearch: search ? search.value : "",
      previousFocus,
      touchedSearch: false,
      keepSearch: false,
      navigated: false,
    };
    scheduleSearch();
    input.focus();
  }

  function hint(keys, label) {
    const span = document.createElement("span");
    for (const key of keys) {
      const kbd = document.createElement("kbd");
      kbd.textContent = key;
      span.appendChild(kbd);
    }
    span.appendChild(document.createTextNode(" " + label));
    return span;
  }

  function setSearching(active) {
    if (!palette) return;
    palette.searching = Boolean(active);
    palette.footStatus.textContent = active ? "Searching directory…" : "";
  }

  function closePalette() {
    if (!palette) return;
    window.clearTimeout(palette.timer);
    window.clearInterval(palette.poll);
    const candidate = palette.previousFocus;
    const keepSearch = palette.keepSearch;
    const navigated = palette.navigated;
    const touchedSearch = palette.touchedSearch;
    const previousSearch = palette.previousSearch;
    const search = findSearch();
    document.documentElement.classList.remove("gqs-open");
    palette.root.remove();
    palette = null;
    if (!keepSearch && touchedSearch) restoreSearch(previousSearch);
    if (!keepSearch && !navigated && match.shouldRestoreFocus(candidate, search, touchedSearch)) {
      try {
        candidate.focus();
      } catch {
        /* Ignore focus errors on elements that became non-focusable. */
      }
    }
  }

  function scheduleSearch() {
    if (!palette) return;
    const query = palette.input.value;
    const trimmed = query.trim();

    if (trimmed && trimmed === palette.lastRemoteQuery && !palette.searching) {
      return;
    }

    const token = ++palette.token;
    window.clearTimeout(palette.timer);
    window.clearInterval(palette.poll);
    palette.userMovedSelection = false;

    const local = localResults(query);
    palette.results = local;
    if (trimmed && !local.length) {
      palette.results = [{ type: "status", name: "Searching people and chats", detail: "", kind: "Search", busy: true }];
    }
    palette.selected = 0;
    paintResults();

    if (!trimmed) {
      palette.lastRemoteQuery = "";
      setSearching(false);
      if (palette.touchedSearch) {
        const search = findSearch();
        if (search && search.value !== (palette.previousSearch || "")) {
          writeSearch(search, palette.previousSearch || "");
        }
      }
      palette.input.focus();
      return;
    }

    if (!findSearch()) {
      palette.lastRemoteQuery = "";
      setSearching(false);
      if (!local.length) {
        palette.results = [{ type: "status", name: "No matches", detail: "Try another name", kind: "Search" }];
        paintResults();
      }
      return;
    }

    setSearching(true);
    palette.timer = window.setTimeout(() => runSearch(token, trimmed), SEARCH_DEBOUNCE_MS);
  }

  function localResults(query) {
    return match.rank(query, palette.conversations, query.trim() ? 8 : 12).map((conversation) => ({
      type: "sidebar",
      name: conversation.name,
      detail: conversation.detail,
      kind: conversation.kind,
      element: conversation.element,
    }));
  }

  function runSearch(token, query) {
    if (!palette || token !== palette.token) return;
    const input = findSearch();
    if (!input) {
      setSearching(false);
      finishWithoutSuggestions();
      return;
    }
    const before = suggestionEntries(input).map((entry) => entry.label).join("\n");
    writeSearch(input, query);
    const started = Date.now();
    let signature = "";
    let stableAt = started;

    const pollId = window.setInterval(() => {
      if (!palette || token !== palette.token) {
        window.clearInterval(pollId);
        return;
      }
      const entries = suggestionEntries(input);
      const labels = entries.map((entry) => entry.label);
      const joined = labels.join("\n");
      if (joined !== signature) {
        signature = joined;
        stableAt = Date.now();
        return;
      }
      const now = Date.now();
      const relevant = match.suggestionsMatchQuery(labels, query);
      const settled = relevant && now - stableAt >= SEARCH_RELEVANT_SETTLE_MS;
      const timedOut = now - started >= SEARCH_TIMEOUT_MS;

      if (settled || timedOut) {
        window.clearInterval(pollId);
        if (palette.poll === pollId) palette.poll = 0;
        setSearching(false);
        const stale = match.suggestionsConflictWithQuery(labels, query) || (!relevant && joined === before);
        if (stale) {
          finishWithoutSuggestions();
          return;
        }
        palette.lastRemoteQuery = query;
        applySuggestions(query, entries);
      }
    }, SEARCH_POLL_MS);
    palette.poll = pollId;
  }

  function finishWithoutSuggestions() {
    if (!palette) return;
    if (palette.results.length === 1 && palette.results[0].type === "status" && palette.results[0].busy) {
      palette.results = [{ type: "status", name: "No matches", detail: "Try another name or email", kind: "Search" }];
      palette.selected = 0;
      paintResults();
    }
  }

  function itemSelectionKey(item) {
    if (!item || !match.isSelectable(item)) return "";
    return [match.normalize(item.name), match.normalize(item.detail)].join("\n");
  }

  function applySuggestions(query, entries) {
    if (!palette) return;
    const previousKey = palette.userMovedSelection ? itemSelectionKey(palette.results[palette.selected]) : "";
    const suggestions = [];
    const more = [];
    for (const entry of entries) {
      const parsed = match.parseSuggestion(entry.label);
      if (!parsed) continue;
      const row = {
        type: parsed.type === "more" ? "more" : "suggestion",
        name: parsed.name,
        detail: parsed.detail,
        kind: parsed.kind,
        label: entry.label,
        element: entry.element,
      };
      if (row.type === "more") more.push(row);
      else suggestions.push(row);
    }
    const local = localResults(query);
    palette.results = match.mergeResults(suggestions, local, more, 12);
    if (!palette.results.length) {
      palette.results = [{ type: "status", name: "No matches", detail: "Try another name or email", kind: "Search" }];
    }
    let nextSelected = 0;
    if (previousKey) {
      const preserved = palette.results.findIndex((item) => itemSelectionKey(item) === previousKey);
      if (preserved !== -1) nextSelected = preserved;
    }
    palette.selected = nextSelected;
    paintResults();
  }

  function renderHighlightedText(container, text, query) {
    const ranges = match.matchRanges(query, text);
    if (!ranges.length) {
      container.textContent = text;
      return;
    }
    let cursor = 0;
    for (const [start, end] of ranges) {
      if (start > cursor) container.appendChild(document.createTextNode(text.slice(cursor, start)));
      const mark = document.createElement("mark");
      mark.className = "gqs-mark";
      mark.textContent = text.slice(start, end);
      container.appendChild(mark);
      cursor = end;
    }
    if (cursor < text.length) container.appendChild(document.createTextNode(text.slice(cursor)));
  }

  function paintResults() {
    const list = palette.list;
    list.replaceChildren();
    list.removeAttribute("aria-busy");
    if (!palette.results.length) {
      appendStatus("No chats are visible yet. Type a name to search people.");
      return;
    }
    if (palette.results.every((item) => !match.isSelectable(item))) {
      const item = palette.results[0];
      if (item.busy) list.setAttribute("aria-busy", "true");
      appendStatus(item.detail ? item.name + ". " + item.detail : item.name);
      return;
    }
    const query = palette.input.value.trim();
    palette.results.forEach((item, index) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "gqs-row" + (index === palette.selected ? " gqs-active" : "");
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", index === palette.selected ? "true" : "false");
      row.id = "gqs-option-" + index;

      const copy = document.createElement("span");
      copy.className = "gqs-copy";
      const name = document.createElement("div");
      name.className = "gqs-name";
      if (query && item.type !== "more" && match.isSelectable(item)) {
        renderHighlightedText(name, item.name, query);
      } else {
        name.textContent = item.name;
      }
      copy.appendChild(name);
      if (item.detail) {
        const detail = document.createElement("div");
        detail.className = "gqs-detail";
        detail.textContent = item.detail;
        copy.appendChild(detail);
      }
      const kind = document.createElement("span");
      kind.className = "gqs-kind";
      kind.textContent = item.kind;
      row.append(copy, kind);

      row.addEventListener("mousemove", (event) => {
        if (!palette || !match.isSelectable(item)) return;
        const spot = event.screenX + ":" + event.screenY;
        if (palette.lastPointer === spot) return;
        palette.lastPointer = spot;
        if (palette.selected !== index) setSelected(index, true);
      });
      row.addEventListener("mousedown", (event) => event.preventDefault());
      row.addEventListener("click", () => activate(item));
      list.appendChild(row);
    });

    const active = list.querySelector(".gqs-active");
    palette.input.setAttribute("aria-activedescendant", active ? active.id : "");
    if (active) keepRowVisible(active);
  }

  function appendStatus(text) {
    const status = document.createElement("p");
    status.className = "gqs-empty";
    status.setAttribute("role", "status");
    status.textContent = text;
    palette.list.appendChild(status);
    palette.input.removeAttribute("aria-activedescendant");
  }

  function keepRowVisible(row) {
    const list = palette.list;
    const listRect = list.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    if (listRect.height <= 0) return;
    if (rowRect.top < listRect.top) {
      list.scrollTop -= listRect.top - rowRect.top;
    } else if (rowRect.bottom > listRect.bottom) {
      list.scrollTop += rowRect.bottom - listRect.bottom;
    }
  }

  function moveSelection(key) {
    const next = match.nextSelectableIndex(palette.results, palette.selected, key);
    if (next === -1) return;
    setSelected(next, true);
  }

  function setSelected(index, userInitiated) {
    palette.selected = index;
    if (userInitiated) palette.userMovedSelection = true;
    const rows = palette.list.querySelectorAll(".gqs-row");
    rows.forEach((row, rowIndex) => {
      const active = rowIndex === index;
      row.classList.toggle("gqs-active", active);
      row.setAttribute("aria-selected", active ? "true" : "false");
    });
    const activeRow = rows[index];
    palette.input.setAttribute("aria-activedescendant", activeRow ? activeRow.id : "");
    if (activeRow) keepRowVisible(activeRow);
  }

  function activate(item) {
    if (!match.isSelectable(item)) return;
    if (item.type === "suggestion" || item.type === "more") {
      palette.keepSearch = true;
      const searchInput = findSearch();
      closePalette();
      const clicked = clickSuggestion(item, searchInput);
      if (!clicked && item.type === "more" && searchInput && searchInput.isConnected) {
        searchInput.focus();
        pressKey(searchInput, "Enter");
      }
      return;
    }
    const element = resolveConversation(item);
    palette.navigated = true;
    closePalette();
    openConversation(element);
  }

  function resolveConversation(item) {
    if (item.element && item.element.isConnected) return item.element;
    const want = match.normalize(item.name);
    const live = collectConversations().find((candidate) => match.normalize(candidate.name) === want);
    return live && live.element && live.element.isConnected ? live.element : null;
  }

  function activationTarget(scope) {
    return (
      scope.querySelector("a[href]:not([href^='javascript:'])") ||
      scope.querySelector("[role='link']") ||
      scope.querySelector("[jsaction*='click']:not([role='button'])") ||
      scope.querySelector("[tabindex='0']:not([role='button'])") ||
      scope
    );
  }

  // Chat opens a sidebar row on Enter while that row is focused. A bare click on
  // the list item misses the inner control, and the palette was covering it.
  function openConversation(element) {
    if (!element || !element.isConnected) return;
    const scope = element.closest("[role='listitem']") || element;
    let rect = scope.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > window.innerHeight) {
      try {
        scope.scrollIntoView({ block: "nearest" });
        rect = scope.getBoundingClientRect();
      } catch {
        /* Ignore scroll failures on non-scrollable containers. */
      }
    }
    const x = rect.left + Math.max(12, Math.min(rect.width / 2, 48));
    const y = rect.top + rect.height / 2;
    let target = activationTarget(scope);
    if (rect.width > 0 && rect.height > 0) {
      const hit = document.elementFromPoint(x, y);
      if (hit && (hit === scope || scope.contains(hit))) {
        const candidate = hit.closest("[role='link'], a[href], [jsaction], [tabindex='0']");
        if (
          candidate &&
          (candidate === scope || scope.contains(candidate)) &&
          candidate.getAttribute("role") !== "button"
        ) {
          target = candidate;
        } else if (hit.getAttribute("role") !== "button") {
          target = hit;
        }
      }
    }
    if (!target || !target.isConnected) return;
    const beforeHref = location.href;
    pointerClickAt(target, x, y);
    if (location.href !== beforeHref) return;
    try {
      target.focus({ preventScroll: true });
    } catch {
      /* The row can reject focus. Enter still goes to the click target. */
    }
    pressKey(target, "Enter");
  }

  function pointerClickAt(element, x, y) {
    const base = {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: x,
      clientY: y,
      screenX: x,
      screenY: y,
      button: 0,
    };
    const blockLoad = (event) => event.preventDefault();
    window.addEventListener("click", blockLoad);
    try {
      const events = [
        ["pointerover", 0],
        ["mouseover", 0],
        ["pointerdown", 1],
        ["mousedown", 1],
        ["pointerup", 0],
        ["mouseup", 0],
        ["click", 0],
      ];
      for (const [type, buttons] of events) {
        const Ctor = type.startsWith("pointer") && typeof PointerEvent === "function" ? PointerEvent : MouseEvent;
        element.dispatchEvent(new Ctor(type, Object.assign({ buttons }, base)));
      }
    } finally {
      window.removeEventListener("click", blockLoad);
    }
  }

  function pressKey(element, key) {
    const init = { key, code: key, bubbles: true, cancelable: true, view: window };
    const blockLoad = (event) => event.preventDefault();
    window.addEventListener("keydown", blockLoad);
    try {
      element.dispatchEvent(new KeyboardEvent("keydown", init));
      element.dispatchEvent(new KeyboardEvent("keyup", init));
    } finally {
      window.removeEventListener("keydown", blockLoad);
    }
  }

  function collectConversations() {
    const found = [];
    const seen = new Set();
    for (const item of document.querySelectorAll("[role='listitem']")) {
      if (item.closest(".gqs-backdrop")) continue;
      const list = item.closest("[role='list']");
      const listRect = list ? list.getBoundingClientRect() : null;
      const labels = listLabels(item);
      if (!match.acceptConversationRow(labels, item.getBoundingClientRect(), listRect)) continue;
      const ariaLabel = item.getAttribute("aria-label") || "";
      let parsed = match.conversationFromLeaves(leafTexts(item, false), ariaLabel, labels);
      if (!parsed) {
        parsed = match.conversationFromLeaves(leafTexts(item, true), ariaLabel, labels);
      }
      if (!parsed || match.isSkippableName(parsed.name)) continue;
      const key = match.normalize(parsed.name) + "\n" + parsed.kind;
      if (seen.has(key)) continue;
      seen.add(key);
      const link = item.querySelector("[role='link'], a[href]");
      found.push({
        name: parsed.name,
        detail: "",
        kind: parsed.kind,
        element: link || item,
      });
    }
    return found;
  }

  function listLabels(item) {
    const labels = [];
    let node = item.parentElement;
    while (node) {
      if (node.getAttribute && node.getAttribute("role") === "list") labels.push(node.getAttribute("aria-label") || "");
      node = node.parentElement;
    }
    return labels.join(" ");
  }

  function leafTexts(root, includeAriaHidden) {
    const out = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
      acceptNode(node) {
        if (SKIP_TAGS.has((node.tagName || "").toUpperCase())) return NodeFilter.FILTER_REJECT;
        if (!includeAriaHidden && node.getAttribute && node.getAttribute("aria-hidden") === "true") {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let node = walker.nextNode();
    while (node) {
      let hasElementChild = false;
      for (let child = node.firstChild; child; child = child.nextSibling) {
        if (child.nodeType === 1) {
          hasElementChild = true;
          break;
        }
      }
      if (!hasElementChild) {
        const text = (node.textContent || "").replace(/\s+/g, " ").trim();
        if (text) out.push(text);
      }
      node = walker.nextNode();
    }
    if (!out.length) {
      const direct = (root.textContent || "").replace(/\s+/g, " ").trim();
      if (direct) out.push(direct);
    }
    return out;
  }

  function findSearch(doc) {
    const root = doc || document;
    const selector = [
      "input[aria-label='Search chat']",
      "input[aria-label='Search in chat']",
      "input[aria-label='Search Google Chat']",
      "form[role='search'] input:not([type='hidden']):not([disabled])",
      "input[role='searchbox']:not([disabled])",
    ].join(", ");
    const candidates = [...root.querySelectorAll(selector)].filter((el) => !el.closest(".gqs-backdrop"));
    if (!candidates.length) return null;
    const visible = candidates.find((el) => {
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
    return visible || candidates[0];
  }

  function writeSearch(input, query) {
    if (palette) palette.touchedSearch = true;
    input.focus();
    input.select();
    let wrote = false;
    try {
      wrote = query ? document.execCommand("insertText", false, query) : document.execCommand("delete");
    } catch {
      wrote = false;
    }
    if (wrote && input.value === query) return;
    const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
    if (descriptor && descriptor.set) descriptor.set.call(input, query);
    else input.value = query;
    const event =
      typeof InputEvent === "function"
        ? new InputEvent("input", {
            bubbles: true,
            inputType: query ? "insertText" : "deleteContentBackward",
            data: query || null,
          })
        : new Event("input", { bubbles: true });
    input.dispatchEvent(event);
  }

  function findSuggestionsBox(searchInput) {
    const labeled = document.querySelector("[role='listbox'][aria-label='Suggestions']");
    if (labeled && !labeled.closest(".gqs-backdrop")) return labeled;
    const input = searchInput || findSearch();
    if (input) {
      const refIds = [input.getAttribute("aria-controls"), input.getAttribute("aria-owns")]
        .filter(Boolean)
        .join(" ")
        .split(/\s+/)
        .filter(Boolean);
      for (const id of refIds) {
        const el = document.getElementById(id);
        if (!el || el.closest(".gqs-backdrop")) continue;
        if (el.getAttribute("role") === "listbox" || el.querySelector("[role='option']")) return el;
      }
    }
    return null;
  }

  function suggestionEntries(searchInput) {
    const box = findSuggestionsBox(searchInput);
    if (!box) return [];
    return [...box.querySelectorAll("[role='option']")]
      .map((element) => ({
        element,
        label: (element.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim(),
      }))
      .filter((entry) => entry.label);
  }

  function clickSuggestion(item, searchInput) {
    const option = item.element && item.element.isConnected ? item.element : null;
    if (option) {
      const rect = option.getBoundingClientRect();
      pointerClickAt(option, rect.left + rect.width / 2, rect.top + rect.height / 2);
      return true;
    }
    const want = match.suggestionIdentity(item.label);
    if (!want) return false;
    const box = findSuggestionsBox(searchInput);
    if (!box) return false;
    const fallback = [...box.querySelectorAll("[role='option']")].find(
      (element) => match.suggestionIdentity(element.getAttribute("aria-label") || "") === want
    );
    if (!fallback) return false;
    const rect = fallback.getBoundingClientRect();
    pointerClickAt(fallback, rect.left + rect.width / 2, rect.top + rect.height / 2);
    return true;
  }

  function restoreSearch(previousSearch) {
    const input = findSearch();
    if (!input || !input.isConnected) return;
    writeSearch(input, previousSearch || "");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
    input.blur();
  }

  function pageIsDark() {
    const sources = [
      document.body,
      document.querySelector("[role='main']"),
      document.querySelector("[role='navigation']"),
      document.documentElement,
    ].filter(Boolean);
    for (const source of sources) {
      const parsed = match.parseRgbLuminance(getComputedStyle(source).backgroundColor);
      if (!parsed || parsed.transparent) continue;
      return parsed.dark;
    }
    try {
      return window.matchMedia("(prefers-color-scheme: dark)").matches;
    } catch {
      return false;
    }
  }
})();
