(function () {
  "use strict";

  const match = globalThis.GChatMatch;
  const IS_MAC = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || "");
  const SKIP_TAGS = new Set(["STYLE", "SCRIPT", "NOSCRIPT", "TEMPLATE", "SVG"]);
  const SVG_NS = "http://www.w3.org/2000/svg";
  const SEARCH_DEBOUNCE_MS = 160;
  const SEARCH_POLL_MS = 70;
  const SEARCH_RELEVANT_SETTLE_MS = 160;
  const SEARCH_CHANGED_SETTLE_MS = 320;
  const SEARCH_TIMEOUT_MS = 1800;
  const RECOVERY_POLL_MS = 60;
  const RECOVERY_TIMEOUT_MS = 800;
  const MAX_RECENT_KEYS = 30;
  const MAX_UNDO_STATES = 50;
  const LIST_PADDING_Y = 6;

  let palette = null;
  let suppressedKeyUp = { key: "", code: "", until: 0 };
  let recoveryPoll = 0;

  // Pure in-memory tab-session recency (never persisted to storage).
  let recentKeys = [];
  let lastKnownCurrentKey = "";

  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keypress", onKeyPress, true);
  window.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("paste", onPaste, true);
  window.addEventListener("copy", onCopy, true);
  window.addEventListener("cut", onCut, true);
  window.addEventListener("compositionstart", onCompositionStart, true);
  window.addEventListener("focusin", onFocusChange, true);
  window.addEventListener("focusout", onFocusChange, true);
  window.addEventListener("message", onFrameMessage);

  function rememberSuppressedKeyUp(event) {
    suppressedKeyUp = {
      key: event.key || "",
      code: event.code || "",
      until: Date.now() + 500,
    };
  }

  function recordRecentKey(key) {
    if (!key) return;
    recentKeys = [key, ...recentKeys.filter((existing) => existing !== key)].slice(0, MAX_RECENT_KEYS);
  }

  function focusNoScroll(element) {
    if (!element || typeof element.focus !== "function") return;
    try {
      element.focus({ preventScroll: true });
    } catch {
      try {
        element.focus();
      } catch {
        /* Ignore focus failures on detached/non-focusable elements. */
      }
    }
  }

  function onFrameMessage(event) {
    if (event.origin !== location.origin) return;
    if (!event.data || event.data.source !== "gqs" || event.data.action !== "toggle") return;
    if (!isRelatedFrame(event.source)) return;
    if (palette) {
      closePalette();
      return;
    }
    if (window === window.top && !hasChatUI() && !event.data.delegated) {
      const child = findChatChildFrame(window, 0);
      if (child) {
        child.postMessage({ source: "gqs", action: "toggle", delegated: true }, location.origin);
        return;
      }
    }
    openPalette();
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
        child.postMessage({ source: "gqs", action: "toggle", delegated: true }, location.origin);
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

  function onCompositionStart(event) {
    if (!palette || event.target === palette.input) return;
    // Let OS IME compose cleanly inside palette.input instead of Chat's hidden search box.
    focusNoScroll(palette.input);
    updateProxyFocus();
  }

  function onFocusChange() {
    if (!palette) return;
    updateProxyFocus();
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

  function eventKeyCodeLetter(event) {
    const key = event.key || "";
    if (/^[a-z]$/i.test(key)) return key.toLowerCase();
    const code = event.code || "";
    if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
    return "";
  }

  function isSwitcherShortcut(event) {
    if (event.repeat || event.isComposing || event.altKey || event.shiftKey) return false;
    if (Number(event.metaKey) + Number(event.ctrlKey) !== 1) return false;
    if (event.key === "k" || event.key === "K") return true;
    if (!/^[a-z]$/i.test(event.key || "") && event.code === "KeyK") return true;
    return false;
  }

  function isSinglePrintableChar(key) {
    if (!key) return false;
    if (key.length === 1) return true;
    return [...key].length === 1;
  }

  function redirectTyping(event) {
    if (event.target === palette.input) return false;

    const key = event.key || "";
    if (key === "Dead" || event.isComposing || event.keyCode === 229) {
      focusNoScroll(palette.input);
      updateProxyFocus();
      return false;
    }

    const letter = eventKeyCodeLetter(event);
    const primaryMod = IS_MAC ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;

    if (primaryMod && !event.altKey) {
      if (!event.shiftKey && letter === "a") {
        takeKey(event);
        // Never focus palette.input here (Invariant #1: keep Chat Suggestions alive).
        applyInputEdit("selectAll");
        return true;
      }
      if (!event.shiftKey && (letter === "v" || letter === "c" || letter === "x")) {
        // Let the browser fire the clipboard event, which our capture-phase
        // paste/copy/cut listener intercepts and redirects to palette.input.
        return false;
      }
      if (letter === "z") {
        takeKey(event);
        if (event.shiftKey) performRedo();
        else performUndo();
        return true;
      }
      if (!IS_MAC && !event.shiftKey && letter === "y") {
        takeKey(event);
        performRedo();
        return true;
      }
    }

    if (IS_MAC && event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
      if (letter === "n" || letter === "p") return false;
      if (letter === "a") {
        takeKey(event);
        applyInputEdit("moveStart");
        return true;
      }
      if (letter === "e") {
        takeKey(event);
        applyInputEdit("moveEnd");
        return true;
      }
      if (letter === "u") {
        takeKey(event);
        applyInputEdit("backspaceLine");
        return true;
      }
      if (letter === "w") {
        takeKey(event);
        applyInputEdit("backspaceWord");
        return true;
      }
      if (letter === "b") {
        takeKey(event);
        applyInputEdit("moveLeft");
        return true;
      }
      if (letter === "f") {
        takeKey(event);
        applyInputEdit("moveRight");
        return true;
      }
      if (letter === "h") {
        takeKey(event);
        applyInputEdit("backspace");
        return true;
      }
      if (letter === "d") {
        takeKey(event);
        applyInputEdit("delete");
        return true;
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
      if (IS_MAC && event.metaKey) applyInputEdit("deleteLine");
      else if ((IS_MAC && event.altKey) || (!IS_MAC && event.ctrlKey)) applyInputEdit("deleteWord");
      else applyInputEdit("delete");
      return true;
    }

    const shift = Boolean(event.shiftKey);

    if (key === "ArrowLeft") {
      takeKey(event);
      if (IS_MAC && event.metaKey) applyInputEdit(shift ? "selectStart" : "moveStart");
      else if ((IS_MAC && event.altKey) || (!IS_MAC && event.ctrlKey)) {
        applyInputEdit(shift ? "selectWordLeft" : "moveWordLeft");
      } else {
        applyInputEdit(shift ? "selectLeft" : "moveLeft");
      }
      return true;
    }

    if (key === "ArrowRight") {
      takeKey(event);
      if (IS_MAC && event.metaKey) applyInputEdit(shift ? "selectEnd" : "moveEnd");
      else if ((IS_MAC && event.altKey) || (!IS_MAC && event.ctrlKey)) {
        applyInputEdit(shift ? "selectWordRight" : "moveWordRight");
      } else {
        applyInputEdit(shift ? "selectRight" : "moveRight");
      }
      return true;
    }

    if (key === "Home") {
      takeKey(event);
      applyInputEdit(shift ? "selectStart" : "moveStart");
      return true;
    }

    if (key === "End") {
      takeKey(event);
      applyInputEdit(shift ? "selectEnd" : "moveEnd");
      return true;
    }

    const isAltGr =
      (typeof event.getModifierState === "function" && event.getModifierState("AltGraph")) ||
      (!IS_MAC && event.ctrlKey && event.altKey && !event.metaKey);
    const isMacOptionChar = IS_MAC && event.altKey && !event.metaKey && !event.ctrlKey;
    const isPlainChar = !event.metaKey && !event.ctrlKey && !event.altKey;

    if ((isPlainChar || isAltGr || isMacOptionChar) && isSinglePrintableChar(key)) {
      takeKey(event);
      applyInputEdit("insert", key);
      return true;
    }

    return false;
  }

  function snapshotInputState() {
    const input = palette.input;
    const value = input.value;
    const start = input.selectionStart == null ? value.length : input.selectionStart;
    const end = input.selectionEnd == null ? value.length : input.selectionEnd;
    const direction = palette.selectionDirection || input.selectionDirection || "none";
    return { value, start, end, direction };
  }

  function pushUndoState(state) {
    if (!palette) return;
    const stack = palette.undoStack;
    const top = stack[stack.length - 1];
    if (top && top.value === state.value && top.start === state.start && top.end === state.end) return;
    stack.push(state);
    if (stack.length > MAX_UNDO_STATES) stack.shift();
    palette.redoStack.length = 0;
  }

  function applySnapshot(state) {
    const input = palette.input;
    input.value = state.value;
    try {
      input.setSelectionRange(state.start, state.end, state.direction || "none");
    } catch {
      input.selectionStart = state.start;
      input.selectionEnd = state.end;
    }
    palette.selectionDirection = state.direction || "none";
    palette.lastInputSnapshot = { ...state };
    syncMirrorCaret();
    palette.suppressUndoCapture = true;
    try {
      input.dispatchEvent(new Event("input", { bubbles: true }));
    } finally {
      palette.suppressUndoCapture = false;
    }
  }

  function performUndo() {
    if (!palette || !palette.undoStack.length) return;
    const current = snapshotInputState();
    const prev = palette.undoStack.pop();
    palette.redoStack.push(current);
    applySnapshot(prev);
  }

  function performRedo() {
    if (!palette || !palette.redoStack.length) return;
    const current = snapshotInputState();
    const next = palette.redoStack.pop();
    palette.undoStack.push(current);
    applySnapshot(next);
  }

  function applyInputEdit(action, text) {
    const input = palette.input;
    const prev = snapshotInputState();
    const next = match.editInputText(prev.value, prev.start, prev.end, action, text, prev.direction);
    if (next.changed) pushUndoState(prev);
    input.value = next.value;
    try {
      input.setSelectionRange(next.start, next.end, next.direction || "none");
    } catch {
      input.selectionStart = next.start;
      input.selectionEnd = next.end;
    }
    palette.selectionDirection = next.direction || "none";
    syncMirrorCaret();
    if (next.changed) {
      palette.lastInputSnapshot = {
        value: next.value,
        start: next.start,
        end: next.end,
        direction: palette.selectionDirection,
      };
      palette.suppressUndoCapture = true;
      try {
        input.dispatchEvent(new Event("input", { bubbles: true }));
      } finally {
        palette.suppressUndoCapture = false;
      }
    }
  }

  function onPaletteKey(event) {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      takeKey(event);
      if (event.repeat) return;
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
      const letter = eventKeyCodeLetter(event);
      if (letter === "n") {
        takeKey(event);
        moveSelection("ArrowDown");
        return;
      }
      if (letter === "p") {
        takeKey(event);
        moveSelection("ArrowUp");
        return;
      }
    }
    if (event.key === "Enter") {
      takeKey(event);
      if (event.repeat) return;
      const item = palette.results[palette.selected];
      if (!match.isSelectable(item)) {
        if (palette.pendingSearch) {
          const pending = palette.pendingSearch;
          palette.pendingSearch = null;
          window.clearTimeout(palette.timer);
          palette.timer = 0;
          runSearch(pending.token, pending.rawQuery, pending.remoteText);
        }
        return;
      }
      rememberSuppressedKeyUp(event);
      activate(item);
      return;
    }
    if (event.key === "Tab") takeKey(event);
  }

  function takeKey(event) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  function createSvg(size, viewBox, shapes) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("viewBox", viewBox);
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.75");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    for (const [tag, attrs] of shapes) {
      const node = document.createElementNS(SVG_NS, tag);
      for (const [attr, value] of Object.entries(attrs)) {
        node.setAttribute(attr, value);
      }
      svg.appendChild(node);
    }
    return svg;
  }

  function iconSvg(kindKey, size) {
    const s = size || 15;
    switch (kindKey) {
      case "search":
        return createSvg(s, "0 0 16 16", [
          ["circle", { cx: "7", cy: "7", r: "4.75" }],
          ["path", { d: "M10.75 10.75L14 14" }],
        ]);
      case "clear":
        return createSvg(s, "0 0 16 16", [
          ["path", { d: "M4.5 4.5L11.5 11.5" }],
          ["path", { d: "M11.5 4.5L4.5 11.5" }],
        ]);
      case "space":
        return createSvg(s, "0 0 16 16", [
          ["path", { d: "M6.2 3L4.8 13" }],
          ["path", { d: "M11.2 3L9.8 13" }],
          ["path", { d: "M3 6.2H13.2" }],
          ["path", { d: "M2.8 9.8H13" }],
        ]);
      case "group":
        return createSvg(s, "0 0 16 16", [
          ["circle", { cx: "6", cy: "5.5", r: "2.2" }],
          ["path", { d: "M2.2 13C2.5 10.8 4 9.5 6 9.5C8 9.5 9.5 10.8 9.8 13" }],
          ["circle", { cx: "11", cy: "6.2", r: "1.7" }],
          ["path", { d: "M10.8 9.8C12.3 9.9 13.5 11 13.8 12.8" }],
        ]);
      case "person":
        return createSvg(s, "0 0 16 16", [
          ["circle", { cx: "8", cy: "5.2", r: "2.6" }],
          ["path", { d: "M3.2 13.2C3.7 10.8 5.6 9.5 8 9.5C10.4 9.5 12.3 10.8 12.8 13.2" }],
        ]);
      case "dm":
      default:
        return createSvg(s, "0 0 16 16", [
          ["path", { d: "M3 4.5C3 3.67 3.67 3 4.5 3H11.5C12.33 3 13 3.67 13 4.5V9.5C13 10.33 12.33 11 11.5 11H6.5L3.6 13.2C3.3 13.4 3 13.2 3 12.8V4.5Z" }],
        ]);
    }
  }

  function itemIconKind(item) {
    if (item.type === "more") return "search";
    if (item.kind === "Person") return "person";
    const bucket = match.kindBucket(item.kind);
    if (bucket === "space") return "space";
    if (bucket === "group") return "group";
    return "dm";
  }

  function updateProxyFocus() {
    if (!palette) return;
    const proxied = document.activeElement !== palette.input;
    palette.panel.classList.toggle("gqs-proxy-focus", proxied);
    if (proxied) syncMirrorCaret();
  }

  function syncMirrorCaret() {
    if (!palette || !palette.panel.classList.contains("gqs-proxy-focus")) return;
    const input = palette.input;
    const track = palette.mirrorTrack;
    const val = input.value;
    const start = input.selectionStart == null ? val.length : Math.max(0, Math.min(val.length, input.selectionStart));
    const end = input.selectionEnd == null ? val.length : Math.max(start, Math.min(val.length, input.selectionEnd));
    const dir = palette.selectionDirection || input.selectionDirection || "none";

    track.replaceChildren();
    let caretX = 0;

    if (start === end) {
      if (start > 0) track.appendChild(document.createTextNode(val.slice(0, start)));
      const caret = document.createElement("span");
      caret.className = "gqs-caret";
      track.appendChild(caret);
      if (start < val.length) track.appendChild(document.createTextNode(val.slice(start)));
      caretX = caret.offsetParent === track ? caret.offsetLeft : caret.offsetLeft - track.offsetLeft;
    } else {
      if (start > 0) track.appendChild(document.createTextNode(val.slice(0, start)));
      const sel = document.createElement("span");
      sel.className = "gqs-sel";
      sel.textContent = val.slice(start, end);
      track.appendChild(sel);
      if (end < val.length) track.appendChild(document.createTextNode(val.slice(end)));
      const selOffset = sel.offsetParent === track ? sel.offsetLeft : sel.offsetLeft - track.offsetLeft;
      caretX = dir === "backward" ? selOffset : selOffset + sel.offsetWidth;
    }
    caretX = Math.max(0, caretX);

    const style = getComputedStyle(input);
    const padLeft = parseFloat(style.paddingLeft) || 0;
    const padRight = parseFloat(style.paddingRight) || 0;
    const visibleWidth = input.clientWidth - padLeft - padRight;
    if (visibleWidth > 0) {
      const maxScroll = Math.max(0, track.scrollWidth - visibleWidth + 4);
      let scroll = Math.min(input.scrollLeft, maxScroll);
      if (caretX < scroll) scroll = caretX;
      else if (caretX > scroll + visibleWidth - 4) scroll = caretX - visibleWidth + 4;
      input.scrollLeft = Math.max(0, Math.min(scroll, maxScroll));
    }
    track.style.transform = input.scrollLeft > 0 ? "translateX(" + -input.scrollLeft + "px)" : "";
  }

  function openPalette() {
    if (!document.documentElement) return;
    if (recoveryPoll) {
      window.clearInterval(recoveryPoll);
      recoveryPoll = 0;
    }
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

    const header = document.createElement("div");
    header.className = "gqs-header";

    const searchIcon = document.createElement("span");
    searchIcon.className = "gqs-search-icon";
    searchIcon.setAttribute("aria-hidden", "true");
    searchIcon.appendChild(iconSvg("search", 16));

    const inputWrap = document.createElement("div");
    inputWrap.className = "gqs-input-wrap";

    const mirror = document.createElement("div");
    mirror.className = "gqs-mirror";
    mirror.setAttribute("aria-hidden", "true");
    const mirrorTrack = document.createElement("span");
    mirrorTrack.className = "gqs-mirror-track";
    mirror.appendChild(mirrorTrack);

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
    input.addEventListener("input", onPaletteInput);
    input.addEventListener("select", syncNativeSelectionState);
    input.addEventListener("keyup", syncNativeSelectionState);
    input.addEventListener("mouseup", syncNativeSelectionState);

    inputWrap.append(mirror, input);

    const clearBtn = document.createElement("button");
    clearBtn.className = "gqs-clear";
    clearBtn.type = "button";
    clearBtn.tabIndex = -1;
    clearBtn.setAttribute("aria-label", "Clear search");
    clearBtn.hidden = true;
    clearBtn.appendChild(iconSvg("clear", 14));
    clearBtn.addEventListener("mousedown", (event) => event.preventDefault());
    clearBtn.addEventListener("click", () => {
      if (!palette) return;
      if (palette.input.value) {
        pushUndoState(snapshotInputState());
        palette.input.value = "";
        palette.selectionDirection = "none";
        palette.lastInputSnapshot = { value: "", start: 0, end: 0, direction: "none" };
        palette.suppressUndoCapture = true;
        try {
          palette.input.dispatchEvent(new Event("input", { bubbles: true }));
        } finally {
          palette.suppressUndoCapture = false;
        }
      }
      focusNoScroll(palette.input);
      updateProxyFocus();
    });

    const progress = document.createElement("div");
    progress.className = "gqs-progress";
    progress.setAttribute("aria-hidden", "true");

    header.append(searchIcon, inputWrap, clearBtn, progress);
    panel.appendChild(header);

    const list = document.createElement("div");
    list.className = "gqs-list";
    list.id = "gqs-results";
    list.setAttribute("role", "listbox");
    panel.appendChild(list);

    const foot = document.createElement("div");
    foot.className = "gqs-foot";
    const hints = document.createElement("div");
    hints.className = "gqs-foot-hints";
    const filterHint = hint(["@", "#"], "filter");
    filterHint.className = "gqs-hint-extra";
    hints.append(hint(["↑", "↓"], "move"), hint(["↵"], "open"), hint(["esc"], "close"), filterHint);
    const footStatus = document.createElement("span");
    footStatus.className = "gqs-foot-status";
    footStatus.setAttribute("aria-live", "polite");
    foot.append(hints, footStatus);
    panel.appendChild(foot);

    document.documentElement.classList.add("gqs-open");
    document.documentElement.appendChild(root);

    const conversations = collectConversations();
    const currentConv = conversations.find((c) => c.isCurrent);
    const currentKey = currentConv ? match.conversationKey(currentConv) : "";
    if (currentKey) {
      if (lastKnownCurrentKey && lastKnownCurrentKey !== currentKey) {
        recordRecentKey(lastKnownCurrentKey);
      }
      recordRecentKey(currentKey);
      lastKnownCurrentKey = currentKey;
    }

    const search = findSearch();
    palette = {
      root,
      panel,
      input,
      mirrorTrack,
      clearBtn,
      list,
      footStatus,
      conversations,
      currentKey,
      results: [],
      selected: 0,
      userMovedSelection: false,
      selectionDirection: "none",
      undoStack: [],
      redoStack: [],
      lastInputSnapshot: { value: "", start: 0, end: 0, direction: "none" },
      suppressUndoCapture: false,
      token: 0,
      timer: 0,
      poll: 0,
      pendingSearch: null,
      searching: false,
      lastRemoteQuery: "",
      lastRemoteApplied: false,
      previousSearch: search ? search.value : "",
      previousFocus,
      touchedSearch: false,
      keepSearch: false,
      navigated: false,
    };
    scheduleSearch();
    focusNoScroll(input);
    updateProxyFocus();
  }

  function syncNativeSelectionState() {
    if (!palette || document.activeElement !== palette.input) return;
    palette.selectionDirection = palette.input.selectionDirection || "none";
  }

  function onPaletteInput() {
    if (!palette) return;
    if (!palette.suppressUndoCapture) {
      if (palette.lastInputSnapshot && palette.lastInputSnapshot.value !== palette.input.value) {
        pushUndoState(palette.lastInputSnapshot);
      }
      palette.lastInputSnapshot = snapshotInputState();
    }
    palette.clearBtn.hidden = !palette.input.value;
    syncMirrorCaret();
    scheduleSearch();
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
    palette.panel.classList.toggle("gqs-searching", palette.searching);
    palette.footStatus.textContent = palette.searching ? "Searching directory…" : "";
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
      focusNoScroll(candidate);
    }
  }

  function rankOptions() {
    return {
      recentKeys: recentKeys.slice(),
      currentKey: palette ? palette.currentKey : "",
    };
  }

  function scheduleSearch() {
    if (!palette) return;
    const rawQuery = palette.input.value;
    const parsed = match.parseQuery(rawQuery);
    const trimmed = rawQuery.trim();
    const remoteText = parsed.text;

    palette.clearBtn.hidden = !rawQuery;

    if (
      remoteText &&
      trimmed === palette.lastRemoteQuery &&
      palette.lastRemoteApplied &&
      !palette.searching &&
      findSuggestionsBox()
    ) {
      return;
    }

    palette.lastRemoteQuery = "";
    palette.lastRemoteApplied = false;

    const token = ++palette.token;
    window.clearTimeout(palette.timer);
    palette.timer = 0;
    window.clearInterval(palette.poll);
    palette.poll = 0;
    palette.pendingSearch = null;
    palette.userMovedSelection = false;

    const local = localResults(rawQuery);
    palette.results = local;
    if (remoteText && !local.length) {
      palette.results = [{ type: "status", name: "Searching people and chats", detail: "", kind: "Search", busy: true }];
    }
    palette.selected = 0;
    paintResults();

    if (!remoteText) {
      setSearching(false);
      if (palette.touchedSearch) {
        const search = findSearch();
        if (search && search.value !== (palette.previousSearch || "")) {
          writeSearch(search, palette.previousSearch || "");
        }
      }
      focusNoScroll(palette.input);
      updateProxyFocus();
      return;
    }

    if (!findSearch()) {
      setSearching(false);
      if (!local.length) {
        palette.results = [{ type: "status", name: "No matches", detail: "Try another name", kind: "Search" }];
        paintResults();
      }
      return;
    }

    setSearching(true);
    palette.pendingSearch = { token, rawQuery, remoteText };
    palette.timer = window.setTimeout(() => {
      if (!palette || token !== palette.token) return;
      palette.timer = 0;
      palette.pendingSearch = null;
      runSearch(token, rawQuery, remoteText);
    }, SEARCH_DEBOUNCE_MS);
  }

  function localResults(rawQuery) {
    const parsed = match.parseQuery(rawQuery);
    const limit = parsed.text ? 8 : 12;
    return match.rank(rawQuery, palette.conversations, limit, rankOptions()).map((conversation) => ({
      type: "sidebar",
      name: conversation.name,
      detail: conversation.detail,
      kind: conversation.kind,
      element: conversation.element,
      href: conversation.href,
      unread: Boolean(conversation.unread),
      unreadCount: conversation.unreadCount || 0,
      mentioned: Boolean(conversation.mentioned),
      hasDraft: Boolean(conversation.hasDraft),
      isCurrent: Boolean(conversation.isCurrent),
    }));
  }

  function runSearch(token, rawQuery, remoteText) {
    if (!palette || token !== palette.token) return;
    const input = findSearch();
    if (!input) {
      setSearching(false);
      finishWithoutSuggestions();
      return;
    }
    const before = suggestionEntries(input).map((entry) => entry.label).join("\n");
    const sameInputBefore = match.normalize(input.value) === match.normalize(remoteText);
    writeSearch(input, remoteText);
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
      const relevant = match.suggestionsMatchQuery(labels, rawQuery);
      const conflict = match.suggestionsConflictWithQuery(labels, rawQuery);
      const settledRelevant = relevant && now - stableAt >= SEARCH_RELEVANT_SETTLE_MS;
      const settledChanged =
        !conflict && joined !== before && entries.length > 0 && now - stableAt >= SEARCH_CHANGED_SETTLE_MS;
      const timedOut = now - started >= SEARCH_TIMEOUT_MS;

      if (settledRelevant || settledChanged || timedOut) {
        window.clearInterval(pollId);
        if (palette.poll === pollId) palette.poll = 0;
        setSearching(false);
        const stale =
          conflict ||
          (!relevant && joined === before && !(sameInputBefore && entries.length > 0));
        if (stale) {
          finishWithoutSuggestions();
          return;
        }
        palette.lastRemoteQuery = rawQuery.trim();
        palette.lastRemoteApplied = true;
        applySuggestions(rawQuery, entries);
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
    if (item.type === "more") return "more\n" + match.normalize(item.detail);
    return [match.conversationKey(item), match.normalize(item.detail)].join("\n");
  }

  function applySuggestions(rawQuery, entries) {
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
    const local = localResults(rawQuery);
    palette.results = match.mergeResults(suggestions, local, more, 12, rawQuery, rankOptions());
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
    const ranges = query ? match.matchRanges(query, text) : [];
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

  function sectionLabelForEmpty(item, recentSet, scope) {
    if ((item.mentioned || item.unread) && !item.isCurrent) return "Unread";
    if (!item.isCurrent && recentSet.has(match.conversationKey(item))) return "Recent";
    if (scope === "space") return "Spaces";
    if (scope === "dm") return "Direct messages";
    return "Chats";
  }

  function paintResults() {
    const list = palette.list;
    list.replaceChildren();
    list.removeAttribute("aria-busy");
    const rawQuery = palette.input.value;
    const parsedQuery = match.parseQuery(rawQuery);
    const highlightQuery = parsedQuery.text;

    if (!palette.results.length) {
      if (parsedQuery.scope === "space") {
        appendStatus("No spaces found", "Type a space name to search directory");
      } else if (parsedQuery.scope === "dm") {
        appendStatus("No direct messages found", "Type a name or email to search people");
      } else {
        appendStatus("No chats are visible yet", "Type a name to search people");
      }
      return;
    }
    if (palette.results.every((item) => !match.isSelectable(item))) {
      const item = palette.results[0];
      if (item.busy) list.setAttribute("aria-busy", "true");
      appendStatus(item.name, item.detail, Boolean(item.busy));
      return;
    }

    let sectionLabels = null;
    if (!highlightQuery) {
      const recentSet = new Set(recentKeys);
      const computed = palette.results.map((item) => sectionLabelForEmpty(item, recentSet, parsedQuery.scope));
      if (new Set(computed).size >= 2) sectionLabels = computed;
    }

    let lastSection = "";
    palette.results.forEach((item, index) => {
      if (sectionLabels) {
        const sec = sectionLabels[index];
        if (sec !== lastSection) {
          const heading = document.createElement("div");
          heading.className = "gqs-section";
          heading.setAttribute("role", "presentation");
          heading.textContent = sec;
          list.appendChild(heading);
          lastSection = sec;
        }
      }

      const row = document.createElement("button");
      row.type = "button";
      let rowClass = "gqs-row";
      if (index === palette.selected) rowClass += " gqs-active";
      if (item.unread || item.mentioned) rowClass += " gqs-unread";
      if (item.isCurrent) rowClass += " gqs-current";
      if (item.type === "more") rowClass += " gqs-row-more";
      row.className = rowClass;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", index === palette.selected ? "true" : "false");
      row.id = "gqs-option-" + index;

      const kindIconKey = itemIconKind(item);
      const icon = document.createElement("span");
      icon.className = "gqs-icon gqs-icon-" + kindIconKey;
      icon.setAttribute("aria-hidden", "true");
      icon.appendChild(iconSvg(kindIconKey, 15));

      const copy = document.createElement("span");
      copy.className = "gqs-copy";
      const name = document.createElement("div");
      name.className = "gqs-name";
      if (highlightQuery && item.type !== "more" && match.isSelectable(item)) {
        renderHighlightedText(name, item.name, highlightQuery);
      } else {
        name.textContent = item.name;
      }
      copy.appendChild(name);
      if (item.detail) {
        const detail = document.createElement("div");
        detail.className = "gqs-detail";
        if (highlightQuery && item.type !== "more" && match.isSelectable(item)) {
          renderHighlightedText(detail, item.detail, highlightQuery);
        } else {
          detail.textContent = item.detail;
        }
        copy.appendChild(detail);
      }

      const meta = document.createElement("span");
      meta.className = "gqs-meta";
      let showKind = true;
      if (item.mentioned) {
        const mention = document.createElement("span");
        mention.className = "gqs-unread-count gqs-unread-mention";
        const countText = item.unreadCount > 99 ? "99+" : String(item.unreadCount);
        mention.textContent = item.unreadCount > 0 ? "@" + countText : "@";
        const mentionLabel =
          item.unreadCount > 0 ? "Mentioned, " + item.unreadCount + " unread" : "Mentioned";
        mention.setAttribute("aria-label", mentionLabel);
        mention.title = mentionLabel;
        meta.appendChild(mention);
      } else if (item.unreadCount > 0) {
        const count = document.createElement("span");
        count.className = "gqs-unread-count";
        count.textContent = item.unreadCount > 99 ? "99+" : String(item.unreadCount);
        const countLabel = item.unreadCount + " unread";
        count.setAttribute("aria-label", countLabel);
        count.title = countLabel;
        meta.appendChild(count);
      } else if (item.unread) {
        const dot = document.createElement("span");
        dot.className = "gqs-unread-dot";
        dot.setAttribute("aria-hidden", "true");
        meta.appendChild(dot);
      } else if (item.hasDraft) {
        const draftBadge = document.createElement("span");
        draftBadge.className = "gqs-badge gqs-badge-draft";
        draftBadge.textContent = "Draft";
        meta.appendChild(draftBadge);
      } else if (item.isCurrent) {
        const currentBadge = document.createElement("span");
        currentBadge.className = "gqs-badge gqs-badge-current";
        currentBadge.textContent = "Current";
        meta.appendChild(currentBadge);
        showKind = false;
      }
      if (showKind && item.kind) {
        const kind = document.createElement("span");
        kind.className = "gqs-kind";
        kind.textContent = item.kind;
        meta.appendChild(kind);
      }

      row.append(icon, copy, meta);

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
    if (active) {
      palette.input.setAttribute("aria-activedescendant", active.id);
      keepRowVisible(active);
    } else {
      palette.input.removeAttribute("aria-activedescendant");
    }
  }

  function appendStatus(titleText, detailText, busy) {
    const status = document.createElement("div");
    status.className = "gqs-empty" + (busy ? " gqs-empty-busy" : "");
    status.setAttribute("role", "status");
    const title = document.createElement("div");
    title.className = "gqs-empty-title";
    title.textContent = titleText;
    status.appendChild(title);
    if (detailText) {
      const detail = document.createElement("div");
      detail.className = "gqs-empty-detail";
      detail.textContent = detailText;
      status.appendChild(detail);
    }
    palette.list.appendChild(status);
    palette.input.removeAttribute("aria-activedescendant");
  }

  function keepRowVisible(row) {
    const list = palette.list;
    const listRect = list.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    if (listRect.height <= 0) return;
    if (rowRect.top < listRect.top + LIST_PADDING_Y) {
      list.scrollTop -= listRect.top + LIST_PADDING_Y - rowRect.top;
    } else if (rowRect.bottom > listRect.bottom - LIST_PADDING_Y) {
      list.scrollTop += rowRect.bottom - (listRect.bottom - LIST_PADDING_Y);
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
    if (activeRow) {
      palette.input.setAttribute("aria-activedescendant", activeRow.id);
      keepRowVisible(activeRow);
    } else {
      palette.input.removeAttribute("aria-activedescendant");
    }
  }

  function recordActivatedConversation(item) {
    if (!palette || !item || item.type === "more") return;
    const activeKey = match.conversationKey(item);
    if (palette.currentKey && palette.currentKey !== activeKey) {
      recordRecentKey(palette.currentKey);
    }
    if (activeKey) {
      recordRecentKey(activeKey);
      lastKnownCurrentKey = activeKey;
    }
  }

  function activate(item) {
    if (!palette || !match.isSelectable(item)) return;
    if (item.type === "suggestion" || item.type === "more") {
      const remoteText = match.parseQuery(palette.input.value).text;
      recordActivatedConversation(item);
      palette.keepSearch = true;
      const searchInput = findSearch();
      closePalette();
      const clicked = clickSuggestion(item, searchInput);
      if (!clicked && searchInput && searchInput.isConnected) {
        if (item.type === "more") {
          if (remoteText && searchInput.value !== remoteText) writeSearch(searchInput, remoteText);
          focusNoScroll(searchInput);
          pressKey(searchInput, "Enter");
        } else if (remoteText) {
          recoverAndClickSuggestion(item, searchInput, remoteText);
        }
      }
      return;
    }
    recordActivatedConversation(item);
    const element = resolveConversation(item);
    palette.navigated = true;
    closePalette();
    openConversation(element);
  }

  function recoverAndClickSuggestion(item, searchInput, remoteText) {
    const want = match.suggestionIdentity(item.label);
    if (!want || !searchInput || !searchInput.isConnected) return;
    if (recoveryPoll) {
      window.clearInterval(recoveryPoll);
      recoveryPoll = 0;
    }
    writeSearch(searchInput, remoteText);
    const started = Date.now();
    const pollId = window.setInterval(() => {
      if (palette || !searchInput.isConnected) {
        window.clearInterval(pollId);
        if (recoveryPoll === pollId) recoveryPoll = 0;
        return;
      }
      if (clickSuggestion({ label: item.label, element: null }, searchInput)) {
        window.clearInterval(pollId);
        if (recoveryPoll === pollId) recoveryPoll = 0;
        return;
      }
      if (Date.now() - started >= RECOVERY_TIMEOUT_MS) {
        window.clearInterval(pollId);
        if (recoveryPoll === pollId) recoveryPoll = 0;
      }
    }, RECOVERY_POLL_MS);
    recoveryPoll = pollId;
  }

  function resolveConversation(item) {
    if (item.element && item.element.isConnected) return item.element;
    const live = collectConversations();
    if (item.href) {
      const byHref = live.find((candidate) => candidate.href && candidate.href === item.href);
      if (byHref && byHref.element && byHref.element.isConnected) return byHref.element;
    }
    const wantKey = match.conversationKey(item);
    if (wantKey) {
      const exactKind = live.find(
        (candidate) => match.conversationKey(candidate) === wantKey && candidate.kind === item.kind
      );
      if (exactKind && exactKind.element && exactKind.element.isConnected) return exactKind.element;
      const byKey = live.find((candidate) => match.conversationKey(candidate) === wantKey);
      if (byKey && byKey.element && byKey.element.isConnected) return byKey.element;
    }
    const wantName = match.normalize(item.name);
    const byName = live.find((candidate) => match.normalize(candidate.name) === wantName);
    return byName && byName.element && byName.element.isConnected ? byName.element : null;
  }

  function isInsideButton(element, scope) {
    let cur = element;
    while (cur && cur !== scope) {
      if (
        (cur.tagName || "").toUpperCase() === "BUTTON" ||
        (cur.getAttribute && cur.getAttribute("role") === "button")
      ) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function activationTarget(scope) {
    const direct =
      scope.querySelector("a[href]:not([href^='javascript:'])") ||
      scope.querySelector("[role='link']");
    if (direct && !isInsideButton(direct, scope)) return direct;
    for (const candidate of scope.querySelectorAll("[jsaction*='click'], [tabindex='0']")) {
      if (!isInsideButton(candidate, scope)) return candidate;
    }
    return scope;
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
      if (hit && (hit === scope || scope.contains(hit)) && !isInsideButton(hit, scope)) {
        const candidate = hit.closest("[role='link'], a[href], [jsaction], [tabindex='0']");
        if (
          candidate &&
          (candidate === scope || scope.contains(candidate)) &&
          !isInsideButton(candidate, scope)
        ) {
          target = candidate;
        } else {
          target = hit;
        }
      }
    }
    if (!target || !target.isConnected) return;
    const beforeHref = location.href;
    pointerClickAt(target, x, y);
    if (location.href !== beforeHref) return;
    if (!target.isConnected) return;
    focusNoScroll(target);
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

  function isSameConversationUrl(candidateHref, currentHref) {
    try {
      const a = new URL(candidateHref, currentHref);
      const b = new URL(currentHref);
      if (a.origin !== b.origin) return false;
      if (a.hash && b.hash && a.hash === b.hash && a.hash.length > 2) return true;
      if (a.pathname === b.pathname && /\/(dm|room|space|chat)\/[^/]+/i.test(a.pathname)) return true;
      return false;
    } catch {
      return false;
    }
  }

  function isCurrentConversation(item, link, anchor) {
    if (item.getAttribute("aria-current") === "page" || item.getAttribute("aria-selected") === "true") return true;
    if (link && (link.getAttribute("aria-current") === "page" || link.getAttribute("aria-selected") === "true")) {
      return true;
    }
    if (anchor && anchor.href && isSameConversationUrl(anchor.href, location.href)) return true;
    return false;
  }

  function isBoldElement(node) {
    if (!node || node.nodeType !== 1) return false;
    try {
      const weight = getComputedStyle(node).fontWeight;
      if (weight === "bold" || weight === "bolder") return true;
      const numeric = parseInt(weight, 10);
      return Number.isFinite(numeric) && numeric >= 600;
    } catch {
      return false;
    }
  }

  function collectRowAriaLabel(item, link) {
    const parts = [];
    const seen = new Set();
    const push = (val) => {
      const trimmed = (val || "").replace(/\s+/g, " ").trim();
      if (!trimmed || seen.has(trimmed)) return;
      seen.add(trimmed);
      parts.push(trimmed);
    };
    push(item.getAttribute("aria-label"));
    if (link) push(link.getAttribute("aria-label"));
    for (const labeled of item.querySelectorAll("[aria-label]")) {
      if (labeled === link || isInsideButton(labeled, item)) continue;
      const text = (labeled.getAttribute("aria-label") || "").trim();
      if (/\b(unread|mention|draft|direct|group|space)\b/i.test(text)) push(text);
    }
    return parts.join(" ");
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
      const link = item.querySelector("[role='link'], a[href]");
      const anchor = item.querySelector("a[href]:not([href^='javascript:'])");
      const ariaLabel = collectRowAriaLabel(item, link);

      let leafData = leafTextsWithNodes(item, false);
      let parsed = match.conversationFromLeaves(leafData.texts, ariaLabel, labels);
      if (!parsed) {
        leafData = leafTextsWithNodes(item, true);
        parsed = match.conversationFromLeaves(leafData.texts, ariaLabel, labels);
      }
      if (!parsed || match.isSkippableName(parsed.name)) continue;

      const key = match.conversationKey(parsed);
      if (!key || seen.has(key)) continue;
      seen.add(key);

      let unread = Boolean(parsed.unread);
      if (!unread) {
        if (item.getAttribute("data-unread") === "true") {
          unread = true;
        } else {
          const nameNorm = match.normalize(parsed.name);
          const nameEntry = leafData.entries.find((entry) => match.normalize(entry.text) === nameNorm);
          if (nameEntry && isBoldElement(nameEntry.node)) unread = true;
        }
      }

      const href = anchor ? anchor.getAttribute("href") || "" : "";
      const isCurrent = isCurrentConversation(item, link, anchor);

      found.push({
        name: parsed.name,
        detail: "",
        kind: parsed.kind,
        element: link || item,
        href,
        unread,
        unreadCount: parsed.unreadCount || 0,
        mentioned: Boolean(parsed.mentioned),
        hasDraft: Boolean(parsed.hasDraft),
        isCurrent,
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

  function leafTextsWithNodes(root, includeAriaHidden) {
    const entries = [];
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
        if (text) entries.push({ text, node });
      }
      node = walker.nextNode();
    }
    if (!entries.length) {
      const direct = (root.textContent || "").replace(/\s+/g, " ").trim();
      if (direct) entries.push({ text: direct, node: root });
    }
    return { texts: entries.map((entry) => entry.text), entries };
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
    focusNoScroll(input);
    updateProxyFocus();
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
      document.querySelector("[role='main']"),
      document.querySelector("[role='navigation']"),
      document.body,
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
