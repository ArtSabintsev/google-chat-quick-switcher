(function (root) {
  "use strict";

  const SKIP = new Set([
    "home",
    "mentions",
    "starred",
    "drafts",
    "shortcuts",
    "direct messages",
    "direct message",
    "spaces",
    "space",
    "apps",
    "app",
    "browse spaces",
    "new chat",
    "start a chat",
    "find a space",
    "show all",
    "show more",
    "hide",
    "hide all",
    "more options",
    "main menu",
    "search",
    "search chat",
    "search chats",
    "search in chat",
    "status",
    "settings",
    "custom sections",
    "unread",
    "chat",
  ]);

  const WORD_SPLIT = /[^\p{L}\p{N}]+/u;

  function normalize(value) {
    return String(value || "")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
  }

  function isSkippableName(name) {
    const cleaned = String(name || "").replace(/\s+/g, " ").trim();
    if (cleaned.length < 2 || cleaned.length > 80) return true;
    if (/^\d+\+?$/.test(cleaned)) return true;
    if (SKIP.has(cleaned.toLowerCase())) return true;
    if (/^(show all|show more|hide all|more options)\b/i.test(cleaned)) return true;
    return false;
  }

  function listKind(listLabel) {
    const text = normalize(listLabel);
    if (!text) return "unknown";
    if (/\b(direct messages|spaces|starred|shortcuts|drafts)\b/.test(text)) return "sidebar";
    if (/\bapps\b/.test(text)) return "apps";
    if (/\b(message list|chat history|conversation history)\b/.test(text)) return "messages";
    return "unknown";
  }

  // Labeled sidebar sections are conversation rows even when virtualized or shifted
  // by the browser's own sidebar. Unlabeled lists are accepted only when both the
  // row and the list are conversation-sized, so the message pane stays out.
  function acceptConversationRow(listLabel, row, list) {
    const kind = listKind(listLabel);
    if (kind === "apps" || kind === "messages") return false;
    if (kind === "sidebar") return true;
    if (!row || !list) return false;
    if (row.width < 80 || row.width > 480 || row.height < 20 || row.height > 90) return false;
    if (!(list.width > 0 && list.width <= 480)) return false;
    return true;
  }

  function isSelectable(item) {
    return Boolean(item && item.type !== "status");
  }

  function shouldRestoreFocus(element, search, touchedSearch) {
    if (!element) return false;
    if (touchedSearch !== false && element === search) return false;
    if (element.tagName === "BODY" || element.tagName === "HTML") return false;
    if (!element.isConnected || typeof element.focus !== "function") return false;
    if (element.closest && element.closest(".gqs-backdrop")) return false;
    return true;
  }

  function wordsOf(normalizedText) {
    return normalizedText.split(WORD_SPLIT).filter(Boolean);
  }

  function initials(name) {
    return wordsOf(normalize(name))
      .map((word) => String.fromCodePoint(word.codePointAt(0)))
      .join("");
  }

  function scoreTokens(tokens, text, words) {
    let allWordPrefix = true;
    let orderedWordPrefix = true;
    let lastWordIndex = -1;
    let allSubstring = true;

    for (const token of tokens) {
      let matchedWordIndex = -1;
      for (let i = 0; i < words.length; i += 1) {
        if (words[i].startsWith(token)) {
          if (i > lastWordIndex) {
            matchedWordIndex = i;
            break;
          }
          if (matchedWordIndex === -1) matchedWordIndex = i;
        }
      }
      if (matchedWordIndex === -1) {
        allWordPrefix = false;
        orderedWordPrefix = false;
      } else {
        if (matchedWordIndex <= lastWordIndex) orderedWordPrefix = false;
        lastWordIndex = Math.max(lastWordIndex, matchedWordIndex);
      }
      if (!text.includes(token)) allSubstring = false;
    }

    if (orderedWordPrefix) return 88;
    if (allWordPrefix) return 84;
    if (allSubstring) return 76;
    return 0;
  }

  function scoreText(query, text) {
    if (!query || !text) return 0;
    if (text === query) return 120;
    if (text.startsWith(query)) return 100;
    const words = wordsOf(text);
    if (words.some((word) => word.startsWith(query))) return 90;
    if (text.includes(query)) return 80;
    const tokens = query.split(" ").filter(Boolean);
    if (tokens.length > 1) {
      const tokenScore = scoreTokens(tokens, text, words);
      if (tokenScore > 0) return tokenScore;
    }
    const qChars = [...query];
    let index = 0;
    for (const character of text) {
      if (character === qChars[index]) index += 1;
      if (index === qChars.length) return 50;
    }
    return 0;
  }

  function score(query, item) {
    const needle = normalize(query);
    if (!needle) return 1;
    const name = normalize(item.name);
    const detail = normalize(item.detail);
    const nameScore = scoreText(needle, name);
    const detailScore = scoreText(needle, detail);
    const init = initials(item.name);
    let initialScore = 0;
    if (init === needle) initialScore = 95;
    else if (needle.length >= 2 && init.startsWith(needle)) initialScore = 85;
    return Math.max(nameScore, initialScore, detailScore > 0 ? detailScore - 10 : 0);
  }

  function rank(query, items, limit) {
    return items
      .map((item, index) => ({ item, index, score: score(query, item) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(0, limit || 12)
      .map((entry) => entry.item);
  }

  // Maps every UTF-16 code unit in `norm` to its originating [start, end] span
  // in `rawText` so `spans.length === norm.length` holds even for surrogate
  // pairs (emojis, astral letters) and NFKD decompositions.
  function normalizedWithMap(rawText) {
    const text = String(rawText || "");
    let norm = "";
    const spans = [];
    let i = 0;
    let inSpace = false;

    while (i < text.length) {
      const cp = text.codePointAt(i);
      const ch = String.fromCodePoint(cp);
      const nextI = i + ch.length;

      if (/\s/.test(ch)) {
        if (norm.length > 0 && !inSpace) {
          norm += " ";
          spans.push([i, nextI]);
          inSpace = true;
        } else if (inSpace && spans.length > 0) {
          spans[spans.length - 1][1] = nextI;
        }
        i = nextI;
        continue;
      }

      const folded = ch
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase();

      if (!folded) {
        if (spans.length > 0 && !inSpace) {
          const prevStart = spans[spans.length - 1][0];
          for (let j = spans.length - 1; j >= 0 && spans[j][0] === prevStart; j -= 1) {
            spans[j][1] = nextI;
          }
        }
        i = nextI;
        continue;
      }

      inSpace = false;
      for (let u = 0; u < folded.length; u += 1) {
        norm += folded[u];
        spans.push([i, nextI]);
      }
      i = nextI;
    }

    if (norm.endsWith(" ")) {
      norm = norm.slice(0, -1);
      spans.pop();
    }
    return { norm, spans };
  }

  function mergeRanges(ranges) {
    if (!ranges.length) return [];
    const sorted = ranges.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const out = [sorted[0].slice()];
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = out[out.length - 1];
      const curr = sorted[i];
      if (curr[0] <= prev[1]) prev[1] = Math.max(prev[1], curr[1]);
      else out.push(curr.slice());
    }
    return out;
  }

  function isWordBoundaryBefore(norm, index) {
    if (index <= 0) return true;
    const prevUnit = norm.charCodeAt(index - 1);
    let prevChar;
    if (prevUnit >= 0xdc00 && prevUnit <= 0xdfff && index >= 2) {
      prevChar = norm.slice(index - 2, index);
    } else {
      prevChar = norm[index - 1];
    }
    return WORD_SPLIT.test(prevChar);
  }

  function matchRanges(query, rawText) {
    const needle = normalize(query);
    if (!needle || !rawText) return [];
    const { norm, spans } = normalizedWithMap(rawText);
    if (!norm || spans.length !== norm.length) return [];

    const directIndex = norm.indexOf(needle);
    if (directIndex !== -1) {
      return mergeRanges([[spans[directIndex][0], spans[directIndex + needle.length - 1][1]]]);
    }

    const tokens = needle.split(" ").filter(Boolean);
    if (tokens.length > 1) {
      const tokenRanges = [];
      let allMatched = true;
      for (const token of tokens) {
        let pos = -1;
        let searchFrom = 0;
        while (searchFrom < norm.length) {
          const found = norm.indexOf(token, searchFrom);
          if (found === -1) break;
          if (isWordBoundaryBefore(norm, found)) {
            pos = found;
            break;
          }
          if (pos === -1) pos = found;
          searchFrom = found + 1;
        }
        if (pos === -1) {
          allMatched = false;
          break;
        }
        tokenRanges.push([spans[pos][0], spans[pos + token.length - 1][1]]);
      }
      if (allMatched) return mergeRanges(tokenRanges);
    }

    const wordStarts = [];
    let prevIsSep = true;
    for (let i = 0; i < norm.length; ) {
      const cp = norm.codePointAt(i);
      const ch = String.fromCodePoint(cp);
      const isSep = WORD_SPLIT.test(ch);
      if (!isSep && prevIsSep) wordStarts.push({ index: i, char: ch });
      prevIsSep = isSep;
      i += ch.length;
    }
    const init = wordStarts.map((entry) => entry.char).join("");
    const needleChars = [...needle];
    if (init === needle || (needleChars.length >= 2 && init.startsWith(needle))) {
      const initRanges = [];
      for (let i = 0; i < needleChars.length && i < wordStarts.length; i += 1) {
        initRanges.push(spans[wordStarts[i].index]);
      }
      return mergeRanges(initRanges);
    }

    const subRanges = [];
    let qIndex = 0;
    for (let i = 0; i < norm.length && qIndex < needleChars.length; ) {
      const cp = norm.codePointAt(i);
      const ch = String.fromCodePoint(cp);
      if (ch === needleChars[qIndex]) {
        subRanges.push(spans[i]);
        qIndex += 1;
      }
      i += ch.length;
    }
    if (qIndex === needleChars.length) return mergeRanges(subRanges);
    return [];
  }

  function nextSelectableIndex(results, current, key) {
    const count = results.length;
    if (!count) return -1;
    const hasSelectable = results.some(isSelectable);
    if (!hasSelectable) return -1;

    const safeCurrent = current >= 0 && current < count ? current : 0;

    if (key === "PageDown" || key === "PageUp") {
      const delta = key === "PageDown" ? 5 : -5;
      const target = Math.max(0, Math.min(count - 1, safeCurrent + delta));
      const step = key === "PageDown" ? 1 : -1;
      for (let i = target; i >= 0 && i < count; i += step) {
        if (isSelectable(results[i])) return i;
      }
      for (let i = target - step; i >= 0 && i < count; i -= step) {
        if (isSelectable(results[i])) return i;
      }
      return -1;
    }

    const step = key === "ArrowDown" ? 1 : -1;
    let next = safeCurrent;
    for (let attempt = 0; attempt < count; attempt += 1) {
      next = (((next + step) % count) + count) % count;
      if (isSelectable(results[next])) return next;
    }
    return -1;
  }

  const CHROME_LEAF = new Set([
    "unread",
    "away",
    "active",
    "busy",
    "dnd",
    "do not disturb",
    "in a meeting",
    "out of office",
    "offline",
    "has draft",
    "open in a pop-up",
    "options",
    "more options",
    "pinned",
    "muted",
    "has unread messages",
  ]);

  function conversationFromLeaves(leaves, ariaLabel, listLabel) {
    if (/shortcut/i.test(ariaLabel || "")) return null;
    if (/\bapps\b/i.test(listLabel || "")) return null;
    const names = [];
    let kind = "";
    for (const leaf of leaves) {
      const text = String(leaf || "").replace(/\s+/g, " ").trim();
      const lower = text.toLowerCase();
      if (!text) continue;
      if (lower === "space") {
        kind = "Space";
        continue;
      }
      if (lower === "conversation") {
        kind = kind || "Group";
        continue;
      }
      if (CHROME_LEAF.has(lower)) continue;
      if (/^\d+\+?$/.test(text) || /^\d+\s+unread\b/i.test(text)) continue;
      if (text.length < 2 || text.length > 80) continue;
      names.push(text);
    }
    if (!names.length) return null;
    if (!kind && /\bspaces\b/i.test(listLabel || "")) kind = "Space";
    return { name: names[0], kind: kind || "Direct message" };
  }

  function quotedSearchQuery(label) {
    const text = String(label || "").replace(/\s+/g, " ").trim();
    const more = text.match(/^More search results for ["“](.+)["”] in Chat/i);
    return more ? more[1].trim() : "";
  }

  function suggestionsMatchQuery(labels, query) {
    const needle = normalize(query);
    if (!needle) return false;
    return labels.some((label) => normalize(quotedSearchQuery(label)) === needle);
  }

  function suggestionsConflictWithQuery(labels, query) {
    const needle = normalize(query);
    if (!needle) return false;
    let sawQuoted = false;
    for (const label of labels) {
      const quoted = normalize(quotedSearchQuery(label));
      if (!quoted) continue;
      sawQuoted = true;
      if (quoted === needle) return false;
    }
    return sawQuoted;
  }

  function suggestionIdentity(label) {
    const parsed = parseSuggestion(label);
    if (!parsed) return "";
    return [parsed.type, normalize(parsed.name), normalize(parsed.detail)].join("\n");
  }

  function parseSuggestion(label) {
    const text = String(label || "").replace(/\s+/g, " ").trim();
    if (!text || /\bfrom history(?:\s+\d+\s+of\s+\d+)?\.?$/i.test(text)) return null;
    const quoted = quotedSearchQuery(text);
    if (quoted) {
      return { type: "more", name: "Search messages", detail: "For “" + quoted + "”", kind: "Search" };
    }
    const verb = text.match(/^(Chat with|Open)\s+([\s\S]+)$/i);
    if (!verb) return null;
    let rest = verb[2].replace(/\s*\d+\s+of\s+\d+.*$/i, "").replace(/[.\s]+$/, "").trim();
    let kindHint = "";
    rest = rest.replace(/^(Group Chat|Direct Chat):\s*/i, (prefix) => {
      kindHint = /^group/i.test(prefix) ? "Group" : "Direct message";
      return "";
    });
    if (!rest) return null;
    const emailSplit = rest.match(/^(.*)\s+([^\s@]+@[^\s@]+\.[^\s@]+)$/);
    if (emailSplit || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rest)) {
      const name = emailSplit ? emailSplit[1].trim() : "";
      const email = emailSplit ? emailSplit[2] : rest;
      return { type: "suggestion", name: name || email, detail: name ? email : "", kind: "Person" };
    }
    let kind = kindHint;
    if (!kind) {
      if (/^open\b/i.test(verb[1])) kind = "Space";
      else if (rest.includes(",")) kind = "Group";
      else kind = "Chat";
    }
    return { type: "suggestion", name: rest, detail: "", kind };
  }

  function kindBucket(kind) {
    const lower = normalize(kind);
    if (lower === "space") return "space";
    if (lower === "group") return "group";
    return "dm";
  }

  function mergeResults(suggestions, local, more, limit) {
    const max = limit || 12;
    const dedupedSuggestions = [];
    const seenSuggestionIds = new Set();
    const seenLocalKeys = new Set();

    for (const item of suggestions) {
      const id = [item.type, normalize(item.name), normalize(item.detail)].join("\n");
      if (seenSuggestionIds.has(id)) continue;
      seenSuggestionIds.add(id);
      seenLocalKeys.add(normalize(item.name) + "\n" + kindBucket(item.kind));
      dedupedSuggestions.push(item);
    }

    const dedupedLocal = [];
    for (const item of local) {
      const key = normalize(item.name) + "\n" + kindBucket(item.kind);
      if (seenLocalKeys.has(key)) continue;
      seenLocalKeys.add(key);
      dedupedLocal.push(item);
    }

    const dedupedMore = [];
    const seenMore = new Set();
    for (const item of more) {
      const id = [item.type, normalize(item.name), normalize(item.detail)].join("\n");
      if (seenMore.has(id)) continue;
      seenMore.add(id);
      dedupedMore.push(item);
    }

    const primaryBudget = Math.max(0, max - dedupedMore.length);
    return dedupedSuggestions.concat(dedupedLocal).slice(0, primaryBudget).concat(dedupedMore).slice(0, max);
  }

  function parseRgbLuminance(color) {
    const text = String(color || "").trim();
    const comma = text.match(/^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*(\d*(?:\.\d+)?))?\s*\)$/i);
    const space = !comma
      ? text.match(/^rgba?\(\s*(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)(?:\s*\/\s*(\d*(?:\.\d+)?%?))?\s*\)$/i)
      : null;
    const parts = comma || space;
    if (!parts) return null;
    let alpha = 1;
    if (parts[4] !== undefined) {
      alpha = parts[4].endsWith("%") ? parseFloat(parts[4]) / 100 : parseFloat(parts[4]);
    }
    if (!Number.isFinite(alpha) || alpha <= 0) return { transparent: true, dark: false };
    const red = Number(parts[1]);
    const green = Number(parts[2]);
    const blue = Number(parts[3]);
    const luminance = (red * 299 + green * 587 + blue * 114) / 1000;
    return { transparent: false, dark: luminance < 140 };
  }

  function wordBoundaryLeft(value, pos) {
    let i = pos;
    while (i > 0 && /\s/.test(value[i - 1])) i -= 1;
    while (i > 0 && !/\s/.test(value[i - 1])) i -= 1;
    return i;
  }

  function wordBoundaryRight(value, pos) {
    let i = pos;
    while (i < value.length && /\s/.test(value[i])) i += 1;
    while (i < value.length && !/\s/.test(value[i])) i += 1;
    return i;
  }

  function editInputText(value, start, end, action, text) {
    const str = String(value || "");
    const selStart = start == null ? str.length : Math.max(0, Math.min(str.length, start));
    const selEnd = end == null ? str.length : Math.max(selStart, Math.min(str.length, end));
    const hasSelection = selStart !== selEnd;

    switch (action) {
      case "insert": {
        const chunk = String(text || "");
        const next = str.slice(0, selStart) + chunk + str.slice(selEnd);
        const caret = selStart + chunk.length;
        return { value: next, start: caret, end: caret, changed: true };
      }
      case "backspace": {
        const from = hasSelection ? selStart : Math.max(0, selStart - 1);
        const next = str.slice(0, from) + str.slice(selEnd);
        return { value: next, start: from, end: from, changed: next !== str };
      }
      case "backspaceWord": {
        const from = hasSelection ? selStart : wordBoundaryLeft(str, selStart);
        const next = str.slice(0, from) + str.slice(selEnd);
        return { value: next, start: from, end: from, changed: next !== str };
      }
      case "backspaceLine": {
        const from = hasSelection ? selStart : 0;
        const next = str.slice(0, from) + str.slice(selEnd);
        return { value: next, start: from, end: from, changed: next !== str };
      }
      case "delete": {
        const to = hasSelection ? selEnd : Math.min(str.length, selEnd + 1);
        const next = str.slice(0, selStart) + str.slice(to);
        return { value: next, start: selStart, end: selStart, changed: next !== str };
      }
      case "deleteWord": {
        const to = hasSelection ? selEnd : wordBoundaryRight(str, selEnd);
        const next = str.slice(0, selStart) + str.slice(to);
        return { value: next, start: selStart, end: selStart, changed: next !== str };
      }
      case "moveLeft": {
        const caret = hasSelection ? selStart : Math.max(0, selStart - 1);
        return { value: str, start: caret, end: caret, changed: false };
      }
      case "moveRight": {
        const caret = hasSelection ? selEnd : Math.min(str.length, selEnd + 1);
        return { value: str, start: caret, end: caret, changed: false };
      }
      case "moveWordLeft": {
        const caret = wordBoundaryLeft(str, selStart);
        return { value: str, start: caret, end: caret, changed: false };
      }
      case "moveWordRight": {
        const caret = wordBoundaryRight(str, selEnd);
        return { value: str, start: caret, end: caret, changed: false };
      }
      case "moveStart":
        return { value: str, start: 0, end: 0, changed: false };
      case "moveEnd":
        return { value: str, start: str.length, end: str.length, changed: false };
      default:
        return { value: str, start: selStart, end: selEnd, changed: false };
    }
  }

  root.GChatMatch = {
    normalize,
    isSkippableName,
    listKind,
    acceptConversationRow,
    isSelectable,
    shouldRestoreFocus,
    initials,
    score,
    rank,
    matchRanges,
    nextSelectableIndex,
    conversationFromLeaves,
    suggestionsMatchQuery,
    suggestionsConflictWithQuery,
    suggestionIdentity,
    parseSuggestion,
    mergeResults,
    parseRgbLuminance,
    editInputText,
  };
})(globalThis);
