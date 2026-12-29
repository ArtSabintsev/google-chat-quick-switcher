# Quick Switcher for Google Chat

A fast, zero-dependency Manifest V3 browser extension that adds a Slack/Linear-style `Cmd+K` / `Ctrl+K` command palette to [Google Chat](https://chat.google.com).

Jump to direct messages, group chats, and spaces already in your sidebar instantaneously, or search your workspace directory to start a DM with anyone—without taking your hands off the keyboard.

## Features

- **Instant local matching** across visible sidebar DMs, groups, and spaces with multi-token, word-prefix, initials, diacritic-insensitive, and boundary-aware fuzzy ranking.
- **Smart empty-state ordering:** surfaces unread chats and mentions first, followed by your most recent tab-session chats (so `Cmd+K` → `Enter` jumps right back to your previous chat), while demoting the chat you are already viewing.
- **Lightweight scope filtering:** start a query with `@` to filter people/DMs/groups or `#` to filter spaces.
- **Directory search** powered by Google Chat's own search endpoint (no extra APIs or auth tokens) so you can find people outside your recent sidebar and start a DM.
- **Match highlighting & clear visual hierarchy** with full Unicode/emoji support, type icons, unread/draft/mention cues, and automatic light & dark theme detection.
- **Frame-safe** across Google Chat's subframes and embedded layouts.
- **Privacy-first:** runs strictly on `https://chat.google.com/*`, stores nothing on disk (recency is tab-session memory only), has no background service worker, and makes zero external network requests.

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Cmd+K` / `Ctrl+K` | Open or close the switcher (works on non-Latin keyboard layouts too) |
| `↑` / `↓` | Move selection up / down |
| `Ctrl+P` / `Ctrl+N` | Move selection up / down (macOS) |
| `PageUp` / `PageDown` | Jump 5 results up / down |
| `@` / `#` prefix | Filter to DMs/people (`@`) or spaces (`#`) |
| `Enter` | Open selected chat, space, person, or message search |
| `Esc` | Close switcher and restore prior focus |

Standard text editing (`Backspace`, `Option/Ctrl+Backspace`, `Cmd+Backspace`, `Delete`, `←`/`→`, `Shift+←`/`→`, `Home`/`End`, `Cmd/Ctrl+A`, `Cmd/Ctrl+Z`, `Cmd/Ctrl+V`, `Cmd/Ctrl+C`, `Cmd/Ctrl+X`, macOS `Ctrl+A/E/U/W/B/F/H/D`, `AltGr`, and IME composition) works inside the palette even while Google Chat's background search suggestions are active.

## Installation

### Zen Browser (macOS & Linux)

```bash
git clone https://github.com/ArtSabintsev/google-chat-quick-switcher.git
cd google-chat-quick-switcher
./install-zen
```

Then quit and reopen Zen.

To target a non-default Zen profile:

```bash
ZEN_PROFILE="/path/to/your/profile" ./install-zen
```

> **Security note on sideloading in Zen:** Because this extension is not signed by Mozilla AMO, `./install-zen` adds `user_pref("xpinstall.signatures.required", false);` and `user_pref("extensions.autoDisableScopes", 0);` to your Zen profile's `user.js`, and grants the `https://chat.google.com/*` host permission in `extension-preferences.json`. Disabling signature verification applies profile-wide in Zen. If you prefer not to disable signing globally, load the extension temporarily via `about:debugging` instead.

### Chrome, Brave, Arc, Edge, and other Chromium browsers

1. Clone or download this repository.
2. Open `chrome://extensions` (or your browser's extensions page).
3. Enable **Developer mode**.
4. Click **Load unpacked** and select this repository directory.
5. Reload any open `https://chat.google.com` tabs.

### Firefox

- **Temporary install (any Firefox edition):** Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…**, and select `manifest.json`.
- **Persistent sideload:** Only supported on Firefox Developer Edition, Nightly, ESR, Zen, and LibreWolf (standard Firefox Release enforces Mozilla add-on signing and ignores `xpinstall.signatures.required`).

## How It Works

1. On `document_start`, [content.js](content.js) registers capture-phase keyboard listeners so `Cmd+K` / `Ctrl+K` is intercepted before Google Chat's own handlers.
2. Opening the palette scrapes visible sidebar conversation rows (filtering out navigation shortcuts, apps, message panes, icon ligatures, and decorative `aria-hidden` elements) and ranks them locally with [match.js](match.js).
3. After a short debounce (`160ms`), the query is written into Google Chat's native search box while Google Chat's native `Suggestions` dropdown is hidden via `html.gqs-open`. Results are polled, validated against the active query to discard stale responses, deduplicated against sidebar entries, and merged into the palette.
4. Selecting a sidebar conversation triggers Google Chat's SPA router cleanly without a full-page reload; selecting a directory person or `"Search messages"` activates Google Chat's corresponding suggestion.

## Development & Testing

Requires Node.js (v18+ recommended) for tests and Python 3 + `zip` for `./install-zen`. No `npm install` or build step is required.

```bash
# Run unit tests
node match.test.js

# Syntax and manifest checks
node --check match.js && node --check content.js
bash -n install-zen
python3 -c 'import json; json.load(open("manifest.json"))'
```

If you are using a coding agent in this repository, see [AGENTS.md](AGENTS.md) for architecture invariants and Google Chat DOM pitfalls.

## License

[MIT](LICENSE)
