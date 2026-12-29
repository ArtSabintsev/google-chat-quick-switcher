(function (root) {
  "use strict";

  const SKIP = new Set([
    "home",
    "mentions",
    "starred",
    "drafts",
    "draft",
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
  const HAS_ALNUM = /[\p{L}\p{N}]/u;
  const WORD_CHAR = /[\p{L}\p{N}_]/u;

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
    if (/\b(message list|chat history|conversation history)\b/.test(text)) return "messages";
    if (/\bapps\b/.test(text)) return "apps";
    if (/\b(direct messages|spaces|starred|shortcuts|drafts)\b/.test(text)) return "sidebar";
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
    if (
      !Number.isFinite(row.width) ||
      !Number.isFinite(row.height) ||
      !Number.isFinite(list.width)
    ) {
      return false;
    }
    if (row.width < 80 || row.width > 480 || row.height < 20 || row.height > 90) return false;
    if (!(list.width > 0 && list.width <= 480)) return false;
    return true;
  }

  function isSelectable(item) {
    return Boolean(item && item.type !== "status" && item.type !== "header");
  }

  function shouldRestoreFocus(element, search, touchedSearch) {
    if (!element) return false;
    if (touchedSearch !== false && element === search) return false;
    const tag = String(element.tagName || "").toUpperCase();
    if (tag === "BODY" || tag === "HTML") return false;
    if (!element.isConnected || typeof element.focus !== "function") return false;
    if (element.closest && element.closest(".gqs-backdrop")) return false;
    return true;
  }

  function kindBucket(kind) {
    const lower = normalize(kind);
    if (lower === "space") return "space";
    if (lower === "group") return "group";
    return "dm";
  }

  function conversationKey(item) {
    if (!item || !item.name) return "";
    const norm = normalize(item.name);
    if (!norm) return "";
    return norm + "\n" + kindBucket(item.kind);
  }

  function parseQuery(rawQuery) {
    const trimmed = String(rawQuery || "").trim();
    if (!trimmed) return { text: "", scope: "" };
    if (trimmed[0] === "@") {
      return { text: trimmed.slice(1).trim(), scope: "dm" };
    }
    if (trimmed[0] === "#") {
      return { text: trimmed.slice(1).trim(), scope: "space" };
    }
    return { text: trimmed, scope: "" };
  }

  function matchesScope(item, scope) {
    if (!scope) return true;
    const bucket = kindBucket(item && item.kind);
    if (scope === "space") return bucket === "space";
    if (scope === "dm") return bucket === "dm" || bucket === "group";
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

  // Boundary- and consecutive-aware fuzzy subsequence matcher shared by scoring
  // and highlighting. Returns `{ score: 50..74, indices: number[] }` (UTF-16
  // start indices in `norm`) or `null` if `needle` is not a subsequence.
  function fuzzyMatch(needle, norm) {
    const qChars = [...needle];
    const m = qChars.length;
    if (!m || !norm) return null;

    const tChars = [];
    let prevSep = true;
    let quickQ = 0;
    for (let i = 0; i < norm.length; ) {
      const cp = norm.codePointAt(i);
      const ch = String.fromCodePoint(cp);
      const sep = WORD_SPLIT.test(ch);
      tChars.push({ ch, index: i, isBoundary: !sep && prevSep });
      if (quickQ < m && ch === qChars[quickQ]) quickQ += 1;
      prevSep = sep;
      i += ch.length;
    }
    if (quickQ < m) return null;

    const n = tChars.length;
    if (m > 48 || n > 160) {
      const indices = [];
      let qi = 0;
      for (let ti = 0; ti < n && qi < m; ti += 1) {
        if (tChars[ti].ch === qChars[qi]) {
          indices.push(tChars[ti].index);
          qi += 1;
        }
      }
      return { score: 50, indices };
    }

    const NEG_INF = -1e9;
    let prevRow = new Array(n).fill(NEG_INF);
    const prevIdx = new Array(m);

    prevIdx[0] = new Array(n).fill(-1);
    for (let ti = 0; ti < n; ti += 1) {
      if (tChars[ti].ch === qChars[0]) {
        prevRow[ti] = (tChars[ti].isBoundary ? 14 : 0) - Math.min(ti, 6);
      }
    }

    for (let qi = 1; qi < m; qi += 1) {
      const curRow = new Array(n).fill(NEG_INF);
      const back = new Array(n).fill(-1);
      let runningBest = NEG_INF;
      let runningBestTi = -1;

      for (let ti = 1; ti < n; ti += 1) {
        if (ti >= 2 && prevRow[ti - 2] > NEG_INF / 2) {
          const cand = prevRow[ti - 2] + (ti - 2);
          if (cand > runningBest) {
            runningBest = cand;
            runningBestTi = ti - 2;
          }
        }
        if (tChars[ti].ch !== qChars[qi]) continue;

        let best = NEG_INF;
        let bestPrev = -1;

        if (prevRow[ti - 1] > NEG_INF / 2) {
          best = prevRow[ti - 1] + 12 + (tChars[ti].isBoundary ? 4 : 0);
          bestPrev = ti - 1;
        }
        if (runningBest > NEG_INF / 2) {
          const nonConsec = runningBest - ti + 1 + (tChars[ti].isBoundary ? 14 : 0);
          if (nonConsec > best) {
            best = nonConsec;
            bestPrev = runningBestTi;
          }
        }
        curRow[ti] = best;
        back[ti] = bestPrev;
      }

      prevRow = curRow;
      prevIdx[qi] = back;
    }

    let bestEnd = -1;
    let bestRaw = NEG_INF;
    for (let ti = 0; ti < n; ti += 1) {
      if (prevRow[ti] > bestRaw) {
        bestRaw = prevRow[ti];
        bestEnd = ti;
      }
    }
    if (bestEnd === -1) return null;

    const indices = new Array(m);
    let cursor = bestEnd;
    for (let qi = m - 1; qi >= 0; qi -= 1) {
      indices[qi] = tChars[cursor].index;
      cursor = prevIdx[qi][cursor];
    }

    const maxRaw = 14 * m;
    const ratio = Math.max(0, Math.min(1, bestRaw / maxRaw));
    return { score: 50 + Math.round(ratio * 24), indices };
  }

  function hasAllSubstringsDistinct(tokens, text) {
    const byLen = tokens.slice().sort((a, b) => b.length - a.length);
    const used = [];
    const overlaps = (start, end) => used.some(([s, e]) => start < e && end > s);
    for (const token of byLen) {
      let from = 0;
      let matched = false;
      while (from < text.length) {
        const pos = text.indexOf(token, from);
        if (pos === -1) break;
        const end = pos + token.length;
        if (!overlaps(pos, end)) {
          used.push([pos, end]);
          matched = true;
          break;
        }
        from = pos + 1;
      }
      if (!matched) return false;
    }
    return true;
  }

  function scoreTokens(tokens, text, words) {
    let orderedWordPrefix = true;
    let lastWordIndex = -1;
    const usedOrdered = new Set();

    for (const token of tokens) {
      let matchedWordIndex = -1;
      for (let i = lastWordIndex + 1; i < words.length; i += 1) {
        if (!usedOrdered.has(i) && words[i].startsWith(token)) {
          matchedWordIndex = i;
          break;
        }
      }
      if (matchedWordIndex === -1) {
        orderedWordPrefix = false;
        break;
      }
      usedOrdered.add(matchedWordIndex);
      lastWordIndex = matchedWordIndex;
    }
    if (orderedWordPrefix) return 88;

    let allWordPrefix = true;
    const usedAny = new Set();
    const byLen = tokens.slice().sort((a, b) => b.length - a.length);
    for (const token of byLen) {
      let matchedWordIndex = -1;
      for (let i = 0; i < words.length; i += 1) {
        if (!usedAny.has(i) && words[i].startsWith(token)) {
          matchedWordIndex = i;
          break;
        }
      }
      if (matchedWordIndex === -1) {
        allWordPrefix = false;
        break;
      }
      usedAny.add(matchedWordIndex);
    }
    if (allWordPrefix) return 84;

    if (hasAllSubstringsDistinct(tokens, text)) return 76;
    return 0;
  }

  function scoreText(query, text) {
    if (!query || !text) return 0;
    if (text === query) return 120;
    if (text.startsWith(query)) return 100;

    const words = wordsOf(text);
    const firstChar = String.fromCodePoint(text.codePointAt(0));
    if (WORD_SPLIT.test(firstChar) && words.length) {
      const alnumText = words.join(" ");
      if (alnumText === query) return 115;
      if (alnumText.startsWith(query)) return 98;
    }

    if (words.some((word) => word.startsWith(query))) return 90;
    if (text.includes(query)) return 80;

    const tokens = query.split(" ").filter(Boolean);
    if (tokens.length > 1) {
      const tokenScore = scoreTokens(tokens, text, words);
      if (tokenScore > 0) return tokenScore;
    } else {
      const queryWords = wordsOf(query);
      if (queryWords.length > 1) {
        const tokenScore = scoreTokens(queryWords, text, words);
        if (tokenScore > 0) return tokenScore;
      }
    }

    const fuzzy = fuzzyMatch(query, text);
    return fuzzy ? fuzzy.score : 0;
  }

  function score(query, item) {
    if (!item) return 0;
    const parsed = parseQuery(query);
    if (!matchesScope(item, parsed.scope)) return 0;
    const needle = normalize(parsed.text);
    if (!needle) return 1;

    const name = normalize(item.name);
    const detail = normalize(item.detail);
    const nameScore = scoreText(needle, name);
    const detailScore = scoreText(needle, detail);
    const init = initials(item.name);
    let initialScore = 0;
    if (init === needle) initialScore = 95;
    else if (needle.length >= 2 && init.startsWith(needle)) initialScore = 85;

    let best = Math.max(nameScore, initialScore, detailScore > 0 ? detailScore - 10 : 0);

    if (best < 76 && name && detail) {
      const tokens = needle.split(" ").filter(Boolean);
      const effectiveTokens = tokens.length > 1 ? tokens : wordsOf(needle);
      if (effectiveTokens.length > 1) {
        const combined = name + " " + detail;
        const crossScore = scoreTokens(effectiveTokens, combined, wordsOf(combined));
        if (crossScore > 0) best = Math.max(best, crossScore - 8);
      }
    }

    return best;
  }

  function buildRecentMap(options) {
    const map = new Map();
    if (options && Array.isArray(options.recentKeys)) {
      for (let i = 0; i < options.recentKeys.length; i += 1) {
        const key = options.recentKeys[i];
        if (key && !map.has(key)) map.set(key, i);
      }
    }
    return map;
  }

  function itemIsCurrent(item, currentKey) {
    if (!item) return false;
    if (item.isCurrent) return true;
    return Boolean(currentKey && conversationKey(item) === currentKey);
  }

  function microBoostFor(item, recentMap, currentKey) {
    let boost = 0;
    if (item.mentioned || item.unread) boost += 3;
    const recentIdx = recentMap.get(conversationKey(item));
    if (recentIdx !== undefined) {
      boost += Math.max(1, 4 - recentIdx);
    }
    if (itemIsCurrent(item, currentKey)) boost -= 2;
    return boost;
  }

  function rank(query, items, limit, options) {
    const parsed = parseQuery(query);
    const needle = normalize(parsed.text);
    const recentMap = buildRecentMap(options);
    const currentKey = options && typeof options.currentKey === "string" ? options.currentKey : "";
    const max = limit || 12;

    if (!needle) {
      const entries = [];
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (!matchesScope(item, parsed.scope)) continue;
        const isCurrent = itemIsCurrent(item, currentKey);
        const recentIdx = recentMap.get(conversationKey(item));
        const hasRecent = recentIdx !== undefined;
        let tier;
        if (isCurrent) tier = 4;
        else if (item.mentioned) tier = 0;
        else if (item.unread) tier = 1;
        else if (hasRecent) tier = 2;
        else tier = 3;
        entries.push({ item, index: i, tier, recentIdx: hasRecent ? recentIdx : Infinity });
      }
      entries.sort((a, b) => a.tier - b.tier || a.recentIdx - b.recentIdx || a.index - b.index);
      return entries.slice(0, max).map((entry) => entry.item);
    }

    const entries = [];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const base = score(query, item);
      if (base <= 0) continue;
      const total = base + microBoostFor(item, recentMap, currentKey);
      entries.push({
        item,
        index: i,
        total,
        nameLen: normalize(item.name).length,
      });
    }
    entries.sort((a, b) => b.total - a.total || a.nameLen - b.nameLen || a.index - b.index);
    return entries.slice(0, max).map((entry) => entry.item);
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

      for (let u = 0; u < folded.length; u += 1) {
        const unit = folded[u];
        if (/\s/.test(unit)) {
          if (norm.length > 0 && !inSpace) {
            norm += " ";
            spans.push([i, nextI]);
            inSpace = true;
          } else if (inSpace && spans.length > 0) {
            spans[spans.length - 1][1] = nextI;
          }
        } else {
          inSpace = false;
          norm += unit;
          spans.push([i, nextI]);
        }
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

  function findDirectPosition(norm, needle) {
    let fallback = -1;
    let searchFrom = 0;
    while (searchFrom < norm.length) {
      const found = norm.indexOf(needle, searchFrom);
      if (found === -1) break;
      if (isWordBoundaryBefore(norm, found)) return found;
      if (fallback === -1) fallback = found;
      searchFrom = found + 1;
    }
    return fallback;
  }

  function matchTokenRanges(tokens, norm, spans) {
    const tokenRanges = [];
    const usedIntervals = [];
    const overlapsUsed = (start, end) =>
      usedIntervals.some(([s, e]) => start < e && end > s);

    const byLen = tokens.slice().sort((a, b) => b.length - a.length);
    for (const token of byLen) {
      let bestBoundary = -1;
      let bestAny = -1;
      let searchFrom = 0;
      while (searchFrom < norm.length) {
        const found = norm.indexOf(token, searchFrom);
        if (found === -1) break;
        const end = found + token.length;
        if (!overlapsUsed(found, end)) {
          if (isWordBoundaryBefore(norm, found)) {
            bestBoundary = found;
            break;
          }
          if (bestAny === -1) bestAny = found;
        }
        searchFrom = found + 1;
      }
      const pos = bestBoundary !== -1 ? bestBoundary : bestAny;
      if (pos === -1) return null;
      usedIntervals.push([pos, pos + token.length]);
      tokenRanges.push([spans[pos][0], spans[pos + token.length - 1][1]]);
    }
    return mergeRanges(tokenRanges);
  }

  function matchRanges(query, rawText) {
    const parsed = parseQuery(query);
    const needle = normalize(parsed.text);
    if (!needle || !rawText) return [];
    const { norm, spans } = normalizedWithMap(rawText);
    if (!norm || spans.length !== norm.length) return [];

    const directIndex = findDirectPosition(norm, needle);
    if (directIndex !== -1) {
      return mergeRanges([[spans[directIndex][0], spans[directIndex + needle.length - 1][1]]]);
    }

    const tokens = needle.split(" ").filter(Boolean);
    if (tokens.length > 1) {
      const ranges = matchTokenRanges(tokens, norm, spans);
      if (ranges) return ranges;
    } else {
      const queryWords = wordsOf(needle);
      if (queryWords.length > 1) {
        const ranges = matchTokenRanges(queryWords, norm, spans);
        if (ranges) return ranges;
      }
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

    const fuzzy = fuzzyMatch(needle, norm);
    if (fuzzy && fuzzy.indices.length) {
      return mergeRanges(fuzzy.indices.map((idx) => spans[idx]));
    }
    return [];
  }

  function nextSelectableIndex(results, current, key) {
    const count = results.length;
    if (!count) return -1;
    const hasSelectable = results.some(isSelectable);
    if (!hasSelectable) return -1;

    if (current < 0 || current >= count) {
      if (key === "ArrowUp" || key === "PageUp") {
        for (let i = count - 1; i >= 0; i -= 1) {
          if (isSelectable(results[i])) return i;
        }
        return -1;
      }
      for (let i = 0; i < count; i += 1) {
        if (isSelectable(results[i])) return i;
      }
      return -1;
    }

    if (key === "PageDown" || key === "PageUp") {
      const delta = key === "PageDown" ? 5 : -5;
      const target = Math.max(0, Math.min(count - 1, current + delta));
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
    let next = current;
    for (let attempt = 0; attempt < count; attempt += 1) {
      next = (((next + step) % count) + count) % count;
      if (isSelectable(results[next])) return next;
    }
    return -1;
  }

  const CHROME_LEAF = new Set([
    "away",
    "active",
    "available",
    "automatic",
    "busy",
    "dnd",
    "do not disturb",
    "in a meeting",
    "in a call",
    "out of office",
    "offline",
    "focus time",
    "presenting",
    "snoozed",
    "open in a pop-up",
    "options",
    "more options",
    "pinned",
    "pin",
    "unpin",
    "muted",
    "mute",
    "unmute",
    "notifications muted",
    "notifications off",
    "notification settings",
    "starred",
    "unstarred",
    "mark as read",
    "mark as unread",
    "leave",
    "block",
    "external",
    "external space",
    "external user",
    "bot",
    "app",
    "new",
    "today",
    "yesterday",
    "now",
    "just now",
    "mon",
    "tue",
    "wed",
    "thu",
    "fri",
    "sat",
    "sun",
  ]);

  const UNREAD_LEAF = new Set([
    "unread",
    "has unread",
    "unread message",
    "unread messages",
    "has unread messages",
  ]);

  const MENTION_LEAF = new Set([
    "mention",
    "mentioned",
    "you were mentioned",
    "unread mention",
    "unread mentions",
    "has unread mentions",
  ]);

  const DRAFT_LEAF = new Set(["draft", "draft:", "has draft"]);

  function isTimestampLeaf(text) {
    if (/^\d{1,2}:\d{2}(?:\s*[ap]m)?$/i.test(text)) return true;
    if (/^\d+[mhdw]$/.test(text)) return true;
    if (/^\d+\s*(?:secs?|mins?|hrs?|days?|wks?|mos?|yrs?)$/i.test(text)) return true;
    if (/^(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)\.?\s+\d{1,2}(?:,?\s+\d{2,4})?$/i.test(text)) {
      return true;
    }
    if (/^\d{1,2}\/\d{1,2}(?:\/\d{2,4})?$/.test(text)) return true;
    return false;
  }

  function conversationFromLeaves(leaves, ariaLabel, listLabel) {
    const listNorm = normalize(listLabel);
    const ariaNorm = normalize(ariaLabel);
    const lKind = listKind(listLabel);
    if (lKind === "apps" || lKind === "messages") return null;

    const inConversationList = /\b(direct messages|spaces|starred|drafts)\b/.test(listNorm);
    if (!inConversationList && /(?:^|[,\s])shortcut$/.test(ariaNorm)) return null;
    if (/\bshortcuts\b/.test(listNorm) && /\bshortcut\b/.test(ariaNorm)) return null;

    const textNames = [];
    const symbolNames = [];
    let kind = "";
    let unread = false;
    let explicitUnreadCount = 0;
    let bareNumericCount = 0;
    let mentioned = false;
    let hasDraft = false;

    for (const leaf of leaves || []) {
      const text = String(leaf || "").replace(/\s+/g, " ").trim();
      if (!text) continue;
      const lower = text.toLowerCase();

      if (lower === "space" || lower === "external space") {
        kind = "Space";
        continue;
      }
      if (lower === "conversation" || lower === "group chat" || lower === "group conversation" || lower === "group") {
        kind = kind || "Group";
        continue;
      }
      if (lower === "direct message" || lower === "direct chat") {
        kind = kind || "Direct message";
        continue;
      }
      if (UNREAD_LEAF.has(lower)) {
        unread = true;
        continue;
      }
      if (MENTION_LEAF.has(lower)) {
        mentioned = true;
        unread = true;
        continue;
      }
      if (DRAFT_LEAF.has(lower)) {
        hasDraft = true;
        continue;
      }
      if (CHROME_LEAF.has(lower)) continue;

      const mentionCount = text.match(/^(\d+)\+?\s+(?:unread\s+)?mentions?\b/i);
      if (mentionCount) {
        const count = parseInt(mentionCount[1], 10) || 0;
        if (count > 0) {
          mentioned = true;
          unread = true;
          explicitUnreadCount = Math.max(explicitUnreadCount, count);
        }
        continue;
      }
      const unreadMatch = text.match(/^(\d+)\+?\s+(?:unread|new)\b/i);
      if (unreadMatch) {
        const count = parseInt(unreadMatch[1], 10) || 0;
        if (count > 0) {
          unread = true;
          explicitUnreadCount = Math.max(explicitUnreadCount, count);
        }
        continue;
      }
      const bareNum = text.match(/^(\d+)\+?$/);
      if (bareNum) {
        const count = parseInt(bareNum[1], 10) || 0;
        if (count > 0) {
          unread = true;
          bareNumericCount = Math.max(bareNumericCount, count);
        }
        continue;
      }
      if (isTimestampLeaf(text)) continue;
      if (isSkippableName(text)) continue;

      if (HAS_ALNUM.test(text)) textNames.push(text);
      else symbolNames.push(text);
    }

    const name = textNames[0] || symbolNames[0] || "";
    if (!name) return null;

    // Strip the chosen conversation name once from ariaLabel before scanning for
    // metadata so names like "Draft Reviews" or "Space Station" don't false-positive.
    let ariaMeta = ariaNorm;
    const normName = normalize(name);
    if (normName && ariaMeta) {
      const idx = ariaMeta.indexOf(normName);
      if (idx !== -1) {
        ariaMeta = (ariaMeta.slice(0, idx) + " " + ariaMeta.slice(idx + normName.length)).trim();
      }
    }

    if (ariaMeta) {
      if (!kind) {
        if (/\bspace\b/.test(ariaMeta)) kind = "Space";
        else if (/\b(group chat|group conversation|group)\b/.test(ariaMeta)) kind = "Group";
        else if (/\b(direct message|direct chat)\b/.test(ariaMeta)) kind = "Direct message";
      }
      for (const m of ariaMeta.matchAll(/\b(\d+)\+?\s+(?:unread\s+)?mentions?\b/g)) {
        const count = parseInt(m[1], 10) || 0;
        if (count > 0) {
          mentioned = true;
          unread = true;
          explicitUnreadCount = Math.max(explicitUnreadCount, count);
        }
      }
      for (const m of ariaMeta.matchAll(/\b(\d+)\+?\s+(?:unread|new)\b/g)) {
        const count = parseInt(m[1], 10) || 0;
        if (count > 0) {
          unread = true;
          explicitUnreadCount = Math.max(explicitUnreadCount, count);
        }
      }
      const ariaMetaNoCounts = ariaMeta.replace(
        /\b\d+\+?\s+(?:unread\s+mentions?|unread\s+messages?|unread|new\s+messages?|new|mentions?)\b/g,
        " "
      );
      if (/\b(mentioned|you were mentioned|unread mention)\b/.test(ariaMetaNoCounts)) {
        mentioned = true;
        unread = true;
      }
      if (/\bunread\b/.test(ariaMetaNoCounts)) {
        unread = true;
      }
      if (/\b(has draft|draft)\b/.test(ariaMeta)) {
        hasDraft = true;
      }
    }

    if (!kind && /\bspaces\b/i.test(listLabel || "")) kind = "Space";
    const unreadCount = unread ? Math.max(explicitUnreadCount, bareNumericCount) : 0;
    return {
      name,
      kind: kind || "Direct message",
      unread,
      unreadCount,
      mentioned,
      hasDraft,
    };
  }

  function quotedSearchQuery(label) {
    const text = String(label || "").replace(/\s+/g, " ").trim();
    const more = text.match(/^More search results for ["“](.+)["”] in (?:Google )?Chat\b/i);
    return more ? more[1].trim() : "";
  }

  function suggestionsMatchQuery(labels, query) {
    const needle = normalize(parseQuery(query).text);
    if (!needle) return false;
    return labels.some((label) => normalize(quotedSearchQuery(label)) === needle);
  }

  function suggestionsConflictWithQuery(labels, query) {
    const needle = normalize(parseQuery(query).text);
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
    let rest = verb[2].replace(/\s+\d+\s+of\s+\d+\.?$/i, "").replace(/[.\s]+$/, "").trim();
    let kindHint = "";
    rest = rest.replace(/^(Group Chat|Direct Chat|Space):\s*/i, (prefix) => {
      if (/^group/i.test(prefix)) kindHint = "Group";
      else if (/^space/i.test(prefix)) kindHint = "Space";
      else kindHint = "Direct message";
      return "";
    });
    if (!rest) return null;

    const bareEmail = rest.match(/^[(<]?([^\s@()<>]+@[^\s@()<>]+\.[^\s@()<>]+)[)>]?$/);
    if (bareEmail) {
      return { type: "suggestion", name: bareEmail[1], detail: "", kind: "Person" };
    }
    const emailSplit = rest.match(/^(.+?)(?:\s+|,\s*|\s*[(<])([^\s@()<>]+@[^\s@()<>]+\.[^\s@()<>]+)[)>]?$/);
    if (emailSplit) {
      const name = emailSplit[1].replace(/[,·\-:\s]+$/, "").trim();
      const email = emailSplit[2];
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

  function kindsCompatibleForDedupe(suggKind, localKind) {
    const sBucket = kindBucket(suggKind);
    const lBucket = kindBucket(localKind);
    if (sBucket === lBucket) return true;
    if (normalize(suggKind) === "chat" && lBucket !== "space") return true;
    return false;
  }

  function copyLocalMetadata(target, localItem) {
    const merged = Object.assign({}, target);
    if (localItem.unread) merged.unread = true;
    if (localItem.unreadCount) {
      merged.unreadCount = Math.max(merged.unreadCount || 0, localItem.unreadCount);
    }
    if (localItem.mentioned) merged.mentioned = true;
    if (localItem.hasDraft) merged.hasDraft = true;
    if (localItem.isCurrent) merged.isCurrent = true;
    return merged;
  }

  function mergeResults(suggestions, local, more, limit, query, options) {
    const max = limit || 12;
    const hasQuery = query !== undefined && query !== null;
    const scope = hasQuery ? parseQuery(query).scope : "";

    const filteredSuggestions = (suggestions || []).filter((item) => matchesScope(item, scope));
    const filteredLocal = (local || []).filter((item) => matchesScope(item, scope));

    // Deduplicate suggestions: keep distinct emails for same-name people, but
    // collapse empty-detail duplicate when a richer email suggestion exists.
    const dedupedSuggestions = [];
    const seenSuggestionIds = new Set();
    for (const item of filteredSuggestions) {
      const normName = normalize(item.name);
      const normDetail = normalize(item.detail);
      const id = [item.type, normName, normDetail].join("\n");
      if (seenSuggestionIds.has(id)) continue;

      if (!normDetail) {
        const hasRicher = dedupedSuggestions.some(
          (existing) =>
            normalize(existing.name) === normName &&
            normalize(existing.detail) &&
            kindsCompatibleForDedupe(item.kind, existing.kind)
        );
        if (hasRicher) continue;
      } else {
        const weakIdx = dedupedSuggestions.findIndex(
          (existing) =>
            normalize(existing.name) === normName &&
            !normalize(existing.detail) &&
            kindsCompatibleForDedupe(existing.kind, item.kind)
        );
        if (weakIdx !== -1) {
          seenSuggestionIds.add(id);
          dedupedSuggestions[weakIdx] = item;
          continue;
        }
      }

      seenSuggestionIds.add(id);
      dedupedSuggestions.push(item);
    }

    // Track which suggestions absorbed a matching local sidebar conversation.
    const absorbedLocalIndices = new Set();
    const dedupedLocal = [];
    const seenLocalKeys = new Set();

    for (const item of filteredLocal) {
      const localKey = conversationKey(item);
      if (seenLocalKeys.has(localKey)) continue;
      seenLocalKeys.add(localKey);

      const normName = normalize(item.name);
      const matchingIndices = [];
      for (let i = 0; i < dedupedSuggestions.length; i += 1) {
        const sugg = dedupedSuggestions[i];
        if (normalize(sugg.name) === normName && kindsCompatibleForDedupe(sugg.kind, item.kind)) {
          matchingIndices.push(i);
        }
      }

      if (matchingIndices.length > 0) {
        if (matchingIndices.length === 1) {
          const idx = matchingIndices[0];
          dedupedSuggestions[idx] = copyLocalMetadata(dedupedSuggestions[idx], item);
          absorbedLocalIndices.add(idx);
        }
        continue;
      }

      dedupedLocal.push(item);
    }

    const dedupedMore = [];
    const seenMore = new Set();
    for (const item of more || []) {
      const id = [item.type, normalize(item.name), normalize(item.detail)].join("\n");
      if (seenMore.has(id)) continue;
      seenMore.add(id);
      dedupedMore.push(item);
    }

    const primaryBudget = Math.max(0, max - dedupedMore.length);
    let primary;
    if (!hasQuery || !normalize(parseQuery(query).text)) {
      primary = dedupedSuggestions.concat(dedupedLocal);
    } else {
      const recentMap = buildRecentMap(options);
      const currentKey = options && typeof options.currentKey === "string" ? options.currentKey : "";
      const scored = [];
      for (let i = 0; i < dedupedSuggestions.length; i += 1) {
        const item = dedupedSuggestions[i];
        const base = Math.max(40, score(query, item));
        const localAffinity = absorbedLocalIndices.has(i) ? 8 : 0;
        const total = base + localAffinity + microBoostFor(item, recentMap, currentKey);
        scored.push({ item, total, nameLen: normalize(item.name).length, order: i });
      }
      const offset = dedupedSuggestions.length;
      for (let i = 0; i < dedupedLocal.length; i += 1) {
        const item = dedupedLocal[i];
        const base = score(query, item);
        const total = base + 8 + microBoostFor(item, recentMap, currentKey);
        scored.push({ item, total, nameLen: normalize(item.name).length, order: offset + i });
      }
      scored.sort((a, b) => b.total - a.total || a.nameLen - b.nameLen || a.order - b.order);
      primary = scored.map((entry) => entry.item);
    }

    return primary.slice(0, primaryBudget).concat(dedupedMore).slice(0, max);
  }

  function parseAlphaValue(raw) {
    if (raw === undefined || raw === "") return 1;
    return raw.endsWith("%") ? parseFloat(raw) / 100 : parseFloat(raw);
  }

  function rgbLuminanceResult(red, green, blue, alpha) {
    if (!Number.isFinite(alpha) || alpha < 0.2) return { transparent: true, dark: false };
    if (!Number.isFinite(red) || !Number.isFinite(green) || !Number.isFinite(blue)) return null;
    const luminance = (red * 299 + green * 587 + blue * 114) / 1000;
    return { transparent: false, dark: luminance < 140 };
  }

  function parseHueDegrees(raw) {
    const lower = raw.toLowerCase();
    const num = parseFloat(lower);
    if (!Number.isFinite(num)) return NaN;
    if (lower.endsWith("turn")) return num * 360;
    if (lower.endsWith("rad")) return (num * 180) / Math.PI;
    if (lower.endsWith("grad")) return num * 0.9;
    return num;
  }

  function hslToRgb(hDeg, sPct, lPct) {
    const h = ((hDeg % 360) + 360) % 360;
    const s = Math.max(0, Math.min(1, sPct / 100));
    const l = Math.max(0, Math.min(1, lPct / 100));
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = l - c / 2;
    let r = 0;
    let g = 0;
    let b = 0;
    if (h < 60) [r, g, b] = [c, x, 0];
    else if (h < 120) [r, g, b] = [x, c, 0];
    else if (h < 180) [r, g, b] = [0, c, x];
    else if (h < 240) [r, g, b] = [0, x, c];
    else if (h < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
    return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
  }

  function parseRgbLuminance(color) {
    const text = String(color || "").trim();
    if (!text) return null;

    // #rgb, #rgba, #rrggbb, #rrggbbaa
    const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
    if (hex) {
      const h = hex[1];
      if (h.length === 3 || h.length === 4) {
        const r = parseInt(h[0] + h[0], 16);
        const g = parseInt(h[1] + h[1], 16);
        const b = parseInt(h[2] + h[2], 16);
        const a = h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1;
        return rgbLuminanceResult(r, g, b, a);
      }
      const r = parseInt(h.slice(0, 2), 16);
      const g = parseInt(h.slice(2, 4), 16);
      const b = parseInt(h.slice(4, 6), 16);
      const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
      return rgbLuminanceResult(r, g, b, a);
    }

    // rgb() / rgba() (numeric or % channels, comma or space syntax)
    const comma = text.match(
      /^rgba?\(\s*(\d*\.?\d+%?)\s*,\s*(\d*\.?\d+%?)\s*,\s*(\d*\.?\d+%?)(?:\s*,\s*(\d*\.?\d+%?))?\s*\)$/i
    );
    const space = !comma
      ? text.match(
          /^rgba?\(\s*(\d*\.?\d+%?)\s+(\d*\.?\d+%?)\s+(\d*\.?\d+%?)(?:\s*\/\s*(\d*\.?\d+%?))?\s*\)$/i
        )
      : null;
    const rgbParts = comma || space;
    if (rgbParts) {
      const ch = (raw) => (raw.endsWith("%") ? (parseFloat(raw) / 100) * 255 : parseFloat(raw));
      return rgbLuminanceResult(ch(rgbParts[1]), ch(rgbParts[2]), ch(rgbParts[3]), parseAlphaValue(rgbParts[4]));
    }

    // color(srgb r g b [/ a])
    const srgb = text.match(
      /^color\(\s*srgb\s+([+-]?\d*\.?\d+%?)\s+([+-]?\d*\.?\d+%?)\s+([+-]?\d*\.?\d+%?)(?:\s*\/\s*(\d*\.?\d+%?))?\s*\)$/i
    );
    if (srgb) {
      const ch = (raw) => (raw.endsWith("%") ? (parseFloat(raw) / 100) * 255 : parseFloat(raw) * 255);
      return rgbLuminanceResult(ch(srgb[1]), ch(srgb[2]), ch(srgb[3]), parseAlphaValue(srgb[4]));
    }

    // hsl() / hsla()
    const hslComma = text.match(
      /^hsla?\(\s*([+-]?\d*\.?\d+(?:deg|rad|grad|turn)?)\s*,\s*(\d*\.?\d+)%\s*,\s*(\d*\.?\d+)%(?:\s*,\s*(\d*\.?\d+%?))?\s*\)$/i
    );
    const hslSpace = !hslComma
      ? text.match(
          /^hsla?\(\s*([+-]?\d*\.?\d+(?:deg|rad|grad|turn)?)\s+(\d*\.?\d+)%\s+(\d*\.?\d+)%(?:\s*\/\s*(\d*\.?\d+%?))?\s*\)$/i
        )
      : null;
    const hslParts = hslComma || hslSpace;
    if (hslParts) {
      const [r, g, b] = hslToRgb(
        parseHueDegrees(hslParts[1]),
        parseFloat(hslParts[2]),
        parseFloat(hslParts[3])
      );
      return rgbLuminanceResult(r, g, b, parseAlphaValue(hslParts[4]));
    }

    // oklch() / oklab() — perceptual lightness L directly maps to dark/light.
    const ok = text.match(
      /^ok(?:lch|lab)\(\s*([+-]?\d*\.?\d+%?)\s+(?:none|[+-]?\d*\.?\d+%?)\s+(?:none|[+-]?\d*\.?\d+(?:deg|rad|grad|turn)?%?)(?:\s*\/\s*(\d*\.?\d+%?))?\s*\)$/i
    );
    if (ok) {
      const alpha = parseAlphaValue(ok[2]);
      if (!Number.isFinite(alpha) || alpha < 0.2) return { transparent: true, dark: false };
      const lightness = ok[1].endsWith("%") ? parseFloat(ok[1]) / 100 : parseFloat(ok[1]);
      if (!Number.isFinite(lightness)) return null;
      return { transparent: false, dark: lightness < 0.64 };
    }

    return null;
  }

  function prevCodePoint(str, pos) {
    if (pos <= 0) return 0;
    const prev = str.charCodeAt(pos - 1);
    if (prev >= 0xdc00 && prev <= 0xdfff && pos >= 2) {
      const lead = str.charCodeAt(pos - 2);
      if (lead >= 0xd800 && lead <= 0xdbff) return pos - 2;
    }
    return pos - 1;
  }

  function nextCodePoint(str, pos) {
    if (pos >= str.length) return str.length;
    const cur = str.charCodeAt(pos);
    if (cur >= 0xd800 && cur <= 0xdbff && pos + 1 < str.length) {
      const trail = str.charCodeAt(pos + 1);
      if (trail >= 0xdc00 && trail <= 0xdfff) return pos + 2;
    }
    return pos + 1;
  }

  function wordBoundaryLeft(value, pos) {
    let i = pos;
    while (i > 0) {
      const prev = prevCodePoint(value, i);
      if (!/\s/.test(value.slice(prev, i))) break;
      i = prev;
    }
    if (i <= 0) return 0;
    const firstPrev = prevCodePoint(value, i);
    const isWord = WORD_CHAR.test(value.slice(firstPrev, i));
    i = firstPrev;
    while (i > 0) {
      const prev = prevCodePoint(value, i);
      const ch = value.slice(prev, i);
      if (/\s/.test(ch) || WORD_CHAR.test(ch) !== isWord) break;
      i = prev;
    }
    return i;
  }

  function wordBoundaryRight(value, pos) {
    let i = pos;
    while (i < value.length) {
      const next = nextCodePoint(value, i);
      if (!/\s/.test(value.slice(i, next))) break;
      i = next;
    }
    if (i >= value.length) return value.length;
    const firstNext = nextCodePoint(value, i);
    const isWord = WORD_CHAR.test(value.slice(i, firstNext));
    i = firstNext;
    while (i < value.length) {
      const next = nextCodePoint(value, i);
      const ch = value.slice(i, next);
      if (/\s/.test(ch) || WORD_CHAR.test(ch) !== isWord) break;
      i = next;
    }
    return i;
  }

  function selectTo(str, anchorPos, nextFocus) {
    if (nextFocus === anchorPos) {
      return { value: str, start: anchorPos, end: anchorPos, direction: "none", changed: false };
    }
    if (nextFocus < anchorPos) {
      return { value: str, start: nextFocus, end: anchorPos, direction: "backward", changed: false };
    }
    return { value: str, start: anchorPos, end: nextFocus, direction: "forward", changed: false };
  }

  function editInputText(value, start, end, action, text, direction) {
    const str = String(value || "");
    let selStart = start == null ? str.length : Math.max(0, Math.min(str.length, start));
    let selEnd = end == null ? str.length : Math.max(0, Math.min(str.length, end));
    if (selStart > selEnd) {
      const tmp = selStart;
      selStart = selEnd;
      selEnd = tmp;
    }
    const hasSelection = selStart !== selEnd;
    const dir = direction === "backward" || direction === "forward" ? direction : "none";
    const anchor = dir === "backward" ? selEnd : selStart;
    const focus = dir === "backward" ? selStart : selEnd;

    switch (action) {
      case "insert": {
        const chunk = String(text || "");
        const next = str.slice(0, selStart) + chunk + str.slice(selEnd);
        const caret = selStart + chunk.length;
        return { value: next, start: caret, end: caret, direction: "none", changed: next !== str };
      }
      case "backspace": {
        const from = hasSelection ? selStart : prevCodePoint(str, selStart);
        const next = str.slice(0, from) + str.slice(selEnd);
        return { value: next, start: from, end: from, direction: "none", changed: next !== str };
      }
      case "backspaceWord": {
        const from = hasSelection ? selStart : wordBoundaryLeft(str, selStart);
        const next = str.slice(0, from) + str.slice(selEnd);
        return { value: next, start: from, end: from, direction: "none", changed: next !== str };
      }
      case "backspaceLine": {
        const from = hasSelection ? selStart : 0;
        const next = str.slice(0, from) + str.slice(selEnd);
        return { value: next, start: from, end: from, direction: "none", changed: next !== str };
      }
      case "delete": {
        const to = hasSelection ? selEnd : nextCodePoint(str, selEnd);
        const next = str.slice(0, selStart) + str.slice(to);
        return { value: next, start: selStart, end: selStart, direction: "none", changed: next !== str };
      }
      case "deleteWord": {
        const to = hasSelection ? selEnd : wordBoundaryRight(str, selEnd);
        const next = str.slice(0, selStart) + str.slice(to);
        return { value: next, start: selStart, end: selStart, direction: "none", changed: next !== str };
      }
      case "deleteLine": {
        const to = hasSelection ? selEnd : str.length;
        const next = str.slice(0, selStart) + str.slice(to);
        return { value: next, start: selStart, end: selStart, direction: "none", changed: next !== str };
      }
      case "moveLeft": {
        const caret = hasSelection ? selStart : prevCodePoint(str, selStart);
        return { value: str, start: caret, end: caret, direction: "none", changed: false };
      }
      case "moveRight": {
        const caret = hasSelection ? selEnd : nextCodePoint(str, selEnd);
        return { value: str, start: caret, end: caret, direction: "none", changed: false };
      }
      case "moveWordLeft": {
        const caret = wordBoundaryLeft(str, selStart);
        return { value: str, start: caret, end: caret, direction: "none", changed: false };
      }
      case "moveWordRight": {
        const caret = wordBoundaryRight(str, selEnd);
        return { value: str, start: caret, end: caret, direction: "none", changed: false };
      }
      case "moveStart":
        return { value: str, start: 0, end: 0, direction: "none", changed: false };
      case "moveEnd":
        return { value: str, start: str.length, end: str.length, direction: "none", changed: false };
      case "selectLeft":
        return selectTo(str, anchor, prevCodePoint(str, focus));
      case "selectRight":
        return selectTo(str, anchor, nextCodePoint(str, focus));
      case "selectWordLeft":
        return selectTo(str, anchor, wordBoundaryLeft(str, focus));
      case "selectWordRight":
        return selectTo(str, anchor, wordBoundaryRight(str, focus));
      case "selectStart":
        return selectTo(str, anchor, 0);
      case "selectEnd":
        return selectTo(str, anchor, str.length);
      case "selectAll":
        return {
          value: str,
          start: 0,
          end: str.length,
          direction: str.length ? "forward" : "none",
          changed: false,
        };
      default:
        return { value: str, start: selStart, end: selEnd, direction: dir, changed: false };
    }
  }

  root.GChatMatch = {
    normalize,
    isSkippableName,
    listKind,
    acceptConversationRow,
    isSelectable,
    shouldRestoreFocus,
    kindBucket,
    conversationKey,
    parseQuery,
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
