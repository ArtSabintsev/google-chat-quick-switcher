# AGENTS.md

Guide for coding agents working in `google-chat-quick-switcher`.

## Project Overview

Zero-dependency Manifest V3 browser extension providing a `Cmd+K` / `Ctrl+K` quick switcher for `https://chat.google.com/*`. Compatible with Zen/Firefox (Gecko 115+) and Chromium browsers.

### Files

| File | Responsibility |
| --- | --- |
| `manifest.json` | MV3 extension manifest. Uses PNG icons (`48`, `96`, `128`) for Chromium + Gecko compatibility and `gecko.id` for Zen/Firefox sideloading. |
| `match.js` | Pure, DOM-free logic exported on `globalThis.GChatMatch`: normalization, scoring/ranking, highlight range mapping, list navigation, sidebar leaf parsing, suggestion parsing/validation, result merging, luminance parsing, and input text editing. |
| `content.js` | Browser content script (`run_at: "document_start"`, `all_frames: true`). Manages shortcut interception, iframe delegation, palette UI, sidebar scraping, Google Chat search box bridging, and SPA conversation activation. |
| `palette.css` | Styles for the palette overlay and the `html.gqs-open` rule that hides Google Chat's native `Suggestions` listbox while the palette is open. |
| `match.test.js` | Node `node:assert/strict` unit test suite for `match.js`. |
| `install-zen` | Bash + Python script that packages `dist/google-chat-quick-switcher.xpi`, validates the archive, resolves the active Zen profile (macOS & Linux), installs atomically, and ensures required prefs/host permissions. |
| `icons/` | Vector source (`icon.svg`) and pre-rendered PNGs (`icon-48.png`, `icon-96.png`, `icon-128.png`). |

## Architecture Invariants (Do Not Break)

1. **Focus intentionally stays on Google Chat's search box during remote search.**
   - Google Chat immediately tears down `[role="listbox"][aria-label="Suggestions"]` when its search `<input>` loses focus.
   - `runSearch()` calls `writeSearch(searchInput, query)` and deliberately does **not** refocus `palette.input`.
   - Instead, `redirectTyping()` and capture-phase `paste`/`copy`/`cut` listeners in `content.js` intercept editing keys and clipboard events and apply them to `palette.input` via `match.editInputText()`.
   - Do **not** "fix" this by blindly calling `palette.input.focus()` inside `runSearch()`, or remote people search and clicking suggestions will break.

2. **Hide native Suggestions via `html.gqs-open`, not `body:has(...)`.**
   - `.gqs-backdrop` is appended to `document.documentElement` (`<html>`), **not** `document.body`.
   - `body:has(.gqs-backdrop)` never matches, and `:has()` breaks Firefox 115–120. Always toggle `gqs-open` on `document.documentElement`.

3. **Keep `touchedSearch` gating `restoreSearch()`.**
   - Opening and closing the palette without triggering remote search must **not** touch Google Chat's search input.
   - Conversely, if remote search *did* write to Google Chat's search input and the user then opens a local sidebar conversation (`keepSearch = false, navigated = true`), `restoreSearch()` **must** run to clear the search input and close the native dropdown.

4. **Never let stale suggestions overwrite a newer query or hang on busy status.**
   - Always capture the `setInterval` handle in a local `pollId` so an old callback never clears a newer search's `palette.poll`.
   - Reject polling results when `match.suggestionsConflictWithQuery(labels, query)` is true (the DOM explicitly shows a quoted search query for a different string).
   - On timeout or missing search box, call `finishWithoutSuggestions()` so the palette never stays stuck on `"Searching people and chats"`.

5. **Preserve the UTF-16 span invariant in `match.js`.**
   - In `normalizedWithMap()`, `spans.length === norm.length` must hold for every UTF-16 code unit, including surrogate pairs (emojis such as `🚀`, astral letters) and NFKD decompositions.
   - Breaking this invariant causes out-of-bounds `undefined` crashes inside `matchRanges()` on Spaces with emojis in their names.

6. **Frame delegation (`all_frames: true`).**
   - Subframes on `chat.google.com` that do not own the Chat UI (`!hasChatUI()`) must forward `Cmd+K` / `Ctrl+K` to `window.top` via `postMessage` (origin-checked + `isRelatedFrame()` verified) rather than opening a clipped/empty palette inside a child iframe.

7. **Trusted keyup suppression.**
   - `suppressedKeyUp` prevents physical `keyup` leakage to Google Chat after `Escape`, `Enter`, or `Cmd/Ctrl+K` closes the palette.
   - Always guard `suppressedKeyUp` matching with `if (!event.isTrusted) return;` so it never swallows our own synthetic `pressKey(target, "Enter")` inside `openConversation()`.

8. **Keep `keepRowVisible()` independent of `offsetParent`.**
   - Use `getBoundingClientRect()` deltas against `palette.list`, never raw `row.offsetTop`, and keep `position: relative` on `.gqs-list`.

## Coding Conventions

- **Zero dependencies & no build pipeline:** Keep everything vanilla ES2020+ JS and plain CSS.
- **Keep pure logic in `match.js`:** Put any new ranking, parsing, text-editing, or state-calculation logic in `match.js` and cover it in `match.test.js`.
- **DOM safety:** Build all palette DOM nodes with `document.createElement` / `document.createTextNode`. Never use `innerHTML` or `outerHTML`.
- **Browser compatibility:** Maintain Firefox 115+ and Chromium MV3 compatibility. If changing `icons/icon.svg`, regenerate `icons/icon-{48,96,128}.png` and keep `manifest.json` pointing to PNGs.
- **Version bumps:** Increment `version` in `manifest.json` when shipping behavior changes so Zen/Firefox treats sideloaded `.xpi` installs as clean addon updates.

## Verification Checklist

Run all of these before committing:

```bash
node --check match.js
node --check content.js
node match.test.js
bash -n install-zen
python3 -c 'import json; json.load(open("manifest.json"))'
```

To package and test locally in Zen:

```bash
./install-zen
```
