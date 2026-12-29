"use strict";

const assert = require("node:assert/strict");
require("./match.js");

const match = globalThis.GChatMatch;

function element(tag, fields) {
  return Object.assign(
    {
      tagName: tag,
      isConnected: true,
      focus() {},
      closest() {
        return null;
      },
    },
    fields
  );
}

function extractHighlights(query, text) {
  return match.matchRanges(query, text).map(([s, e]) => text.slice(s, e));
}

// ============================================================================
// 1. suggestionsMatchQuery & suggestionsConflictWithQuery
// ============================================================================
const staleBob = [
  'More search results for "Bob" in Chat',
  "Chat with Bob bob@x.com 1 of 4.",
];

assert.equal(
  match.suggestionsMatchQuery(staleBob, "a"),
  false,
  "a letter inside the boilerplate is not the quoted query"
);
assert.equal(match.suggestionsMatchQuery(staleBob, "chat"), false);
assert.equal(match.suggestionsMatchQuery(staleBob, "search"), false);
assert.equal(match.suggestionsMatchQuery(staleBob, "in"), false);
assert.equal(match.suggestionsMatchQuery(staleBob, "bob"), true);
assert.equal(match.suggestionsMatchQuery(staleBob, "Bob"), true);
assert.equal(match.suggestionsMatchQuery(staleBob, "@bob"), true, "strips leading @ scope prefix");
assert.equal(
  match.suggestionsMatchQuery(['More search results for "Launch" in Google Chat 4 of 4.'], "#launch"),
  true,
  "matches 'in Google Chat' and strips leading # scope prefix"
);
assert.equal(
  match.suggestionsMatchQuery(['More search results for “José” in Chat'], "jose"),
  true
);
assert.equal(
  match.suggestionsMatchQuery(['More search results for "say "hi"" in Chat'], 'say "hi"'),
  true,
  "queries containing double quotes match greedily before closing quote"
);
assert.equal(match.suggestionsMatchQuery([], "bob"), false);
assert.equal(match.suggestionsMatchQuery(staleBob, "   "), false);
assert.equal(match.suggestionsMatchQuery(staleBob, "@"), false);

assert.equal(match.suggestionsConflictWithQuery(staleBob, "bobby"), true);
assert.equal(match.suggestionsConflictWithQuery(staleBob, "@bobby"), true);
assert.equal(match.suggestionsConflictWithQuery(staleBob, "bob"), false);
assert.equal(match.suggestionsConflictWithQuery(staleBob, "@bob"), false);
assert.equal(match.suggestionsConflictWithQuery(["Chat with Bob bob@x.com 1 of 4."], "bobby"), false);
assert.equal(match.suggestionsConflictWithQuery([], "bobby"), false);

// ============================================================================
// 2. suggestionIdentity & parseSuggestion
// ============================================================================
const counted = "Chat with Ada Lovelace ada@x.com 1 of 4.";
const recounted = "Chat with Ada Lovelace ada@x.com 2 of 4.";
assert.equal(match.suggestionIdentity(counted), match.suggestionIdentity(recounted));
assert.notEqual(
  match.suggestionIdentity(counted),
  match.suggestionIdentity("Chat with Ada Lovelace other@x.com 1 of 4.")
);
assert.notEqual(
  match.suggestionIdentity('More search results for "ada" in Chat'),
  match.suggestionIdentity('More search results for "bob" in Chat')
);
assert.equal(match.suggestionIdentity("from history"), "");
assert.equal(match.parseSuggestion("bob from history 1 of 3."), null);
assert.equal(match.parseSuggestion("Chat with Team @office 1 of 2.").detail, "");
assert.equal(match.parseSuggestion("Chat with Team @office 1 of 2.").name, "Team @office");
assert.equal(match.parseSuggestion(counted).name, "Ada Lovelace");
assert.equal(match.parseSuggestion(counted).detail, "ada@x.com");
assert.equal(match.parseSuggestion(counted).kind, "Person");
assert.equal(match.parseSuggestion("Open Launch 1 of 2.").kind, "Space");
assert.equal(match.parseSuggestion("Chat with Group Chat: Ada, Bob 1 of 2.").kind, "Group");
assert.equal(match.parseSuggestion("Chat with Direct Chat: Ada Lovelace 1 of 2.").kind, "Direct message");
assert.equal(match.parseSuggestion('More search results for "ada" in Chat').type, "more");
assert.equal(match.parseSuggestion('More search results for "ada" in Google Chat').type, "more");

// Hardened parseSuggestion edge cases
assert.deepEqual(match.parseSuggestion("Open Phase 1 of 2 1 of 3."), {
  type: "suggestion",
  name: "Phase 1 of 2",
  detail: "",
  kind: "Space",
});
assert.deepEqual(match.parseSuggestion("Open Space: Launch 1 of 2."), {
  type: "suggestion",
  name: "Launch",
  detail: "",
  kind: "Space",
});
assert.deepEqual(match.parseSuggestion("Chat with Ada Lovelace, ada@x.com 1 of 4."), {
  type: "suggestion",
  name: "Ada Lovelace",
  detail: "ada@x.com",
  kind: "Person",
});
assert.deepEqual(match.parseSuggestion("Chat with Ada Lovelace (ada@x.com) 1 of 4."), {
  type: "suggestion",
  name: "Ada Lovelace",
  detail: "ada@x.com",
  kind: "Person",
});
assert.deepEqual(match.parseSuggestion("Chat with Ada Lovelace <ada@x.com> 1 of 4."), {
  type: "suggestion",
  name: "Ada Lovelace",
  detail: "ada@x.com",
  kind: "Person",
});
assert.deepEqual(match.parseSuggestion("Chat with ada@x.com 1 of 2."), {
  type: "suggestion",
  name: "ada@x.com",
  detail: "",
  kind: "Person",
});

// ============================================================================
// 3. listKind & acceptConversationRow
// ============================================================================
assert.equal(match.listKind("Direct messages"), "sidebar");
assert.equal(match.listKind("Spaces"), "sidebar");
assert.equal(match.listKind("Starred Direct messages"), "sidebar");
assert.equal(match.listKind("Apps"), "apps");
assert.equal(match.listKind("Message list"), "messages");
assert.equal(match.listKind("Chat history"), "messages");
assert.equal(match.listKind("Direct messages message list"), "messages", "messages beats sidebar on nested labels");
assert.equal(match.listKind("Direct messages Apps"), "apps", "apps beats sidebar on nested labels");
assert.equal(match.listKind(""), "unknown");
assert.equal(match.listKind("Projects"), "unknown");

const row = { width: 280, height: 48 };
const wideRow = { width: 600, height: 48 };
const offscreen = { width: 0, height: 0 };
const narrowList = { width: 320, left: 640 };
const wideList = { width: 900, left: 200 };

assert.equal(match.acceptConversationRow("Direct messages", offscreen, wideList), true);
assert.equal(match.acceptConversationRow("Spaces", wideRow, wideList), true);
assert.equal(match.acceptConversationRow("Apps", row, narrowList), false);
assert.equal(match.acceptConversationRow("Message list", row, narrowList), false);
assert.equal(match.acceptConversationRow("", row, narrowList), true);
assert.equal(match.acceptConversationRow("Projects", wideRow, narrowList), false);
assert.equal(match.acceptConversationRow("Projects", row, wideList), false);
assert.equal(match.acceptConversationRow("Projects", { width: 280, height: 120 }, narrowList), false);
assert.equal(match.acceptConversationRow("Projects", row, null), false);
assert.equal(match.acceptConversationRow("Projects", { width: NaN, height: 48 }, narrowList), false);
assert.equal(match.acceptConversationRow("Projects", { width: 280, height: undefined }, narrowList), false);
assert.equal(match.acceptConversationRow("Projects", row, { width: Infinity }), false);

// ============================================================================
// 4. isSelectable, shouldRestoreFocus, kindBucket, conversationKey, parseQuery
// ============================================================================
assert.equal(match.isSelectable({ type: "suggestion" }), true);
assert.equal(match.isSelectable({ type: "sidebar" }), true);
assert.equal(match.isSelectable({ type: "more" }), true);
assert.equal(match.isSelectable({ type: "status" }), false);
assert.equal(match.isSelectable({ type: "header" }), false);
assert.equal(match.isSelectable(null), false);

const search = element("INPUT");
const field = element("DIV");
const body = element("BODY");
const paletteInput = element("INPUT", {
  closest(selector) {
    return selector === ".gqs-backdrop" ? element("DIV") : null;
  },
});
const detached = element("DIV", { isConnected: false });
assert.equal(match.shouldRestoreFocus(field, search), true);
assert.equal(match.shouldRestoreFocus(search, search), false);
assert.equal(match.shouldRestoreFocus(search, search, true), false);
assert.equal(match.shouldRestoreFocus(search, search, false), true);
assert.equal(match.shouldRestoreFocus(body, search), false);
assert.equal(match.shouldRestoreFocus(element("body"), search), false, "case-insensitive tagName");
assert.equal(match.shouldRestoreFocus(element("HTML"), search), false);
assert.equal(match.shouldRestoreFocus(element("html"), search), false);
assert.equal(match.shouldRestoreFocus(paletteInput, search), false);
assert.equal(match.shouldRestoreFocus(detached, search), false);
assert.equal(match.shouldRestoreFocus(null, search), false);

assert.equal(match.kindBucket("Space"), "space");
assert.equal(match.kindBucket("Group"), "group");
assert.equal(match.kindBucket("Direct message"), "dm");
assert.equal(match.kindBucket("Person"), "dm");
assert.equal(match.kindBucket("Chat"), "dm");

assert.equal(match.conversationKey({ name: "Apollo", kind: "Space" }), "apollo\nspace");
assert.equal(match.conversationKey({ name: "Apollo", kind: "Direct message" }), "apollo\ndm");
assert.equal(match.conversationKey({ name: "José", kind: "Group" }), "jose\ngroup");
assert.equal(match.conversationKey(null), "");
assert.equal(match.conversationKey({ name: "   ", kind: "Space" }), "");

assert.deepEqual(match.parseQuery(""), { text: "", scope: "" });
assert.deepEqual(match.parseQuery("   "), { text: "", scope: "" });
assert.deepEqual(match.parseQuery("@alice"), { text: "alice", scope: "dm" });
assert.deepEqual(match.parseQuery("  @  alice  "), { text: "alice", scope: "dm" });
assert.deepEqual(match.parseQuery("@"), { text: "", scope: "dm" });
assert.deepEqual(match.parseQuery("#launch"), { text: "launch", scope: "space" });
assert.deepEqual(match.parseQuery("#"), { text: "", scope: "space" });
assert.deepEqual(match.parseQuery("ada@x.com"), { text: "ada@x.com", scope: "" });
assert.deepEqual(match.parseQuery("Team @office"), { text: "Team @office", scope: "" });

// ============================================================================
// 5. score, rank, fuzzy quality, scope filters, MRU/unread/current ordering
// ============================================================================
const people = [
  { name: "Ada Lovelace", detail: "", kind: "Direct message" },
  { name: "Alan Turing", detail: "", kind: "Direct message" },
  { name: "Grace Hopper", detail: "grace@navy.mil", kind: "Direct message" },
  { name: "Katherine Coleman Johnson", detail: "", kind: "Direct message" },
  { name: "eng-platform", detail: "", kind: "Space" },
  { name: "🚀 Launch Crew", detail: "", kind: "Space" },
];
assert.deepEqual(
  match.rank("", people, 2).map((person) => person.name),
  ["Ada Lovelace", "Alan Turing"]
);
assert.equal(match.rank("gr", people)[0].name, "Grace Hopper");
assert.equal(match.rank("gh", people)[0].name, "Grace Hopper");
assert.equal(match.rank("katherine joh", people)[0].name, "Katherine Coleman Johnson");
assert.equal(match.rank("joh katherine", people)[0].name, "Katherine Coleman Johnson");
assert.equal(match.rank("kcj", people)[0].name, "Katherine Coleman Johnson");
assert.equal(match.rank("plat", people)[0].name, "eng-platform");
assert.equal(match.rank("launch", people)[0].name, "🚀 Launch Crew");
assert.equal(match.rank("🚀", people)[0].name, "🚀 Launch Crew");
assert.equal(match.initials("Алексей Петров"), "ап");

// scoreTokens must not double-match the same word
assert.equal(match.score("al a", { name: "Alice", detail: "" }), 0, "cannot match same word twice");
assert.equal(match.score("al al", { name: "Alice", detail: "" }), 0);
assert.equal(match.score("a al", { name: "Alice", detail: "" }), 0);
assert.ok(match.score("al al", { name: "Alice Alexander", detail: "" }) >= 84, "two distinct words still match");
assert.ok(match.score("a al", { name: "Alan Adams", detail: "" }) >= 84, "unordered longest-first token matching");

// Boundary-aware fuzzy scoring: Grace Hopper ("grh") beats Engineering Refresh Hub
const fuzzyItems = [
  { name: "Engineering Refresh Hub", detail: "", kind: "Space" },
  { name: "Grace Hopper", detail: "", kind: "Direct message" },
];
assert.equal(match.rank("grh", fuzzyItems)[0].name, "Grace Hopper");
assert.ok(
  match.score("grh", fuzzyItems[1]) > match.score("grh", fuzzyItems[0]),
  "word-boundary + consecutive fuzzy match must outscore scattered match"
);

// Leading-emoji near-exact beats prefix of longer word
const emojiVsPrefix = [
  { name: "Launchpad Discussion", detail: "", kind: "Space" },
  { name: "🚀 Launch", detail: "", kind: "Space" },
];
assert.equal(match.rank("launch", emojiVsPrefix)[0].name, "🚀 Launch");

// Punctuation-agnostic & cross-field token matching
assert.ok(match.score("eng-platform", { name: "eng platform", detail: "" }) >= 84);
assert.ok(match.score("john.smith", { name: "John Smith", detail: "" }) >= 84);
assert.ok(
  match.score("grace navy", { name: "Grace Hopper", detail: "grace@navy.mil" }) >= 70,
  "cross-field name + detail token matching"
);

// Scope filters (@ dm/group, # space)
assert.deepEqual(
  match.rank("#", people, 12).map((p) => p.name),
  ["eng-platform", "🚀 Launch Crew"]
);
assert.equal(match.rank("@", people, 12).every((p) => p.kind !== "Space"), true);
assert.deepEqual(
  match.rank("#launch", people, 12).map((p) => p.name),
  ["🚀 Launch Crew"]
);
assert.equal(match.rank("@launch", people, 12).length, 0);
assert.deepEqual(
  match.rank("@grace", people, 12).map((p) => p.name),
  ["Grace Hopper"]
);

// Empty-query smart ordering: mentioned > unread > recent > other > current
const smartChats = [
  { name: "Current Chat", kind: "Direct message" },
  { name: "Plain Chat", kind: "Direct message" },
  { name: "Recent Chat", kind: "Direct message" },
  { name: "Unread Older", kind: "Direct message", unread: true },
  { name: "Unread Recent", kind: "Direct message", unread: true },
  { name: "Mentioned Space", kind: "Space", unread: true, mentioned: true },
];
const recentKeys = [
  match.conversationKey(smartChats[2]), // Recent Chat (idx 0)
  match.conversationKey(smartChats[4]), // Unread Recent (idx 1)
];
const currentKey = match.conversationKey(smartChats[0]);
assert.deepEqual(
  match.rank("", smartChats, 12, { recentKeys, currentKey }).map((c) => c.name),
  [
    "Mentioned Space",
    "Unread Recent",
    "Unread Older",
    "Recent Chat",
    "Plain Chat",
    "Current Chat",
  ]
);

// Non-empty query micro-boosts & shorter-name tie-break
const tieChats = [
  { name: "Design Weekly Sync", kind: "Space" },
  { name: "Design", kind: "Space" },
  { name: "Design Ops", kind: "Space", unread: true },
];
assert.deepEqual(
  match.rank("des", tieChats, 12).map((c) => c.name),
  ["Design Ops", "Design", "Design Weekly Sync"],
  "unread micro-boost wins tie, then shorter name wins remaining tie"
);

// ============================================================================
// 6. matchRanges (diacritics, tokens, initials, emojis, NFKD whitespace, boundary)
// ============================================================================
assert.deepEqual(extractHighlights("jose", "José García"), ["José"]);
assert.deepEqual(extractHighlights("katherine joh", "Katherine Coleman Johnson"), ["Katherine", "Joh"]);
assert.deepEqual(extractHighlights("gh", "Grace Hopper"), ["G", "H"]);
assert.deepEqual(extractHighlights("launch", "🚀 Launch Crew"), ["Launch"]);
assert.deepEqual(extractHighlights("#launch", "🚀 Launch Crew"), ["Launch"], "highlights stripped scope query");
assert.deepEqual(extractHighlights("🚀", "🚀 Launch Crew"), ["🚀"]);
assert.deepEqual(extractHighlights("lc", "🚀 Launch Crew"), ["L", "C"]);
assert.deepEqual(extractHighlights("crew", "🚀🔥 Launch Crew"), ["Crew"]);
assert.deepEqual(extractHighlights("", "Ada Lovelace"), []);
assert.deepEqual(extractHighlights("zzz", "Ada Lovelace"), []);

// Word-boundary-first direct highlighting
assert.deepEqual(
  extractHighlights("plat", "Template Platform"),
  ["Plat"],
  "prefers word-boundary match in Platform over mid-word Template"
);
const platRanges = match.matchRanges("plat", "Template Platform");
assert.deepEqual(platRanges, [[9, 13]]);

// Non-duplicate repeated token highlighting
assert.deepEqual(match.matchRanges("a a", "Alice Anderson"), [
  [0, 1],
  [6, 7],
]);

// Boundary-aware fuzzy highlighting
assert.deepEqual(extractHighlights("gla", "Google Launch"), ["G", "La"]);

// Punctuation-agnostic highlighting
assert.deepEqual(extractHighlights("john.smith", "John Smith"), ["John", "Smith"]);

// NFKD whitespace folding consistency (´ and ¨ decompose to space + combining mark)
assert.deepEqual(extractHighlights("a b", "a\u00a8 b"), ["a\u00a8 b"]);
assert.deepEqual(extractHighlights("abc", "\u00b4abc"), ["abc"]);
assert.deepEqual(extractHighlights("file", "ﬁle"), ["ﬁle"]);
assert.deepEqual(extractHighlights("e", "e\u0301"), ["e\u0301"]);

// ============================================================================
// 7. nextSelectableIndex
// ============================================================================
const small3 = [{ type: "sidebar" }, { type: "sidebar" }, { type: "sidebar" }];
assert.equal(match.nextSelectableIndex(small3, 0, "ArrowDown"), 1);
assert.equal(match.nextSelectableIndex(small3, 0, "ArrowUp"), 2);
assert.equal(match.nextSelectableIndex(small3, -1, "ArrowDown"), 0, "current=-1 ArrowDown lands on first item");
assert.equal(match.nextSelectableIndex(small3, -1, "ArrowUp"), 2, "current=-1 ArrowUp lands on last item");
assert.equal(match.nextSelectableIndex(small3, 0, "PageUp"), 0, "PageUp on <5 items must clamp, never go negative");
assert.equal(match.nextSelectableIndex(small3, 2, "PageUp"), 0);
assert.equal(match.nextSelectableIndex(small3, 0, "PageDown"), 2);
const withHeaders = [
  { type: "header" },
  { type: "sidebar" },
  { type: "header" },
  { type: "sidebar" },
];
assert.equal(match.nextSelectableIndex(withHeaders, -1, "ArrowDown"), 1);
assert.equal(match.nextSelectableIndex(withHeaders, 1, "ArrowDown"), 3);
assert.equal(match.nextSelectableIndex(withHeaders, 3, "ArrowDown"), 1);
const five = Array.from({ length: 5 }, () => ({ type: "sidebar" }));
assert.equal(match.nextSelectableIndex(five, 0, "PageDown"), 4, "PageDown on 5 items must move to end, not no-op");
assert.equal(match.nextSelectableIndex(five, 4, "PageUp"), 0);
const onlyStatus = [{ type: "status" }];
assert.equal(match.nextSelectableIndex(onlyStatus, 0, "ArrowDown"), -1);
assert.equal(match.nextSelectableIndex([], 0, "ArrowDown"), -1);

// ============================================================================
// 8. conversationFromLeaves
// ============================================================================
assert.deepEqual(match.conversationFromLeaves(["Unread", "Space", "Launch"], "", "Spaces"), {
  name: "Launch",
  kind: "Space",
  unread: true,
  unreadCount: 0,
  mentioned: false,
  hasDraft: false,
});
assert.deepEqual(match.conversationFromLeaves(["Pinned", "3", "2 unread messages", "Launch"], "", "Spaces"), {
  name: "Launch",
  kind: "Space",
  unread: true,
  unreadCount: 3,
  mentioned: false,
  hasDraft: false,
});
assert.deepEqual(match.conversationFromLeaves(["Space", "🚀 Launch Crew", "1 unread mention", "5"], "", "Spaces"), {
  name: "🚀 Launch Crew",
  kind: "Space",
  unread: true,
  unreadCount: 5,
  mentioned: true,
  hasDraft: false,
});
assert.deepEqual(
  match.conversationFromLeaves(
    ["0", "0 unread", "0 unread messages", "0 unread mentions", "Alice Smith"],
    "Alice Smith, 0 unread messages, 0 unread mentions",
    "Direct messages"
  ),
  {
    name: "Alice Smith",
    kind: "Direct message",
    unread: false,
    unreadCount: 0,
    mentioned: false,
    hasDraft: false,
  }
);
assert.deepEqual(
  match.conversationFromLeaves(["Alice Smith"], "Alice Smith, 0 unread mentions, 3 unread messages", "Direct messages"),
  {
    name: "Alice Smith",
    kind: "Direct message",
    unread: true,
    unreadCount: 3,
    mentioned: false,
    hasDraft: false,
  }
);
assert.equal(match.conversationFromLeaves(["Home"], "shortcut", "Shortcuts"), null);

// Space emoji avatar leaf skipped in favor of real name
assert.equal(
  match.conversationFromLeaves(["🚀", "Launch Crew"], "", "Spaces").name,
  "Launch Crew"
);
// Symbol-only space still works when no alphanumeric leaf exists
assert.equal(
  match.conversationFromLeaves(["🔥🔥"], "", "Spaces").name,
  "🔥🔥"
);

// Space named "Keyboard Shortcuts" is NOT dropped
assert.equal(
  match.conversationFromLeaves(["Keyboard Shortcuts"], "Keyboard Shortcuts, Space", "Spaces").name,
  "Keyboard Shortcuts"
);

// Timestamps, chrome, and skippable leaves don't leak or drop the conversation
assert.deepEqual(
  match.conversationFromLeaves(
    ["Direct message", "External", "10:42 AM", "Yesterday", "2m", "Draft", "Alice Smith"],
    "Alice Smith, 1 unread mention",
    "Direct messages"
  ),
  {
    name: "Alice Smith",
    kind: "Direct message",
    unread: true,
    unreadCount: 1,
    mentioned: true,
    hasDraft: true,
  }
);

// ariaLabel kind inference in Starred list + no false positives from chat's own name
assert.deepEqual(
  match.conversationFromLeaves(["Draft Reviews"], "Draft Reviews, Space", "Starred"),
  {
    name: "Draft Reviews",
    kind: "Space",
    unread: false,
    unreadCount: 0,
    mentioned: false,
    hasDraft: false,
  }
);

// ============================================================================
// 9. mergeResults (dedup, metadata preservation, query-aware ordering, scope)
// ============================================================================
const merged = match.mergeResults(
  [
    { type: "suggestion", name: "John Smith", detail: "john1@corp.com", kind: "Person" },
    { type: "suggestion", name: "John Smith", detail: "john2@corp.com", kind: "Person" },
    { type: "suggestion", name: "Apollo", detail: "apollo@corp.com", kind: "Person" },
  ],
  [
    { type: "sidebar", name: "John Smith", detail: "", kind: "Direct message" },
    { type: "sidebar", name: "Apollo", detail: "", kind: "Space" },
  ],
  [{ type: "more", name: "Search messages", detail: "For “john”", kind: "Search" }],
  5
);
assert.deepEqual(
  merged.map((m) => [m.name, m.detail, m.kind]),
  [
    ["John Smith", "john1@corp.com", "Person"],
    ["John Smith", "john2@corp.com", "Person"],
    ["Apollo", "apollo@corp.com", "Person"],
    ["Apollo", "", "Space"],
    ["Search messages", "For “john”", "Search"],
  ]
);

// Deduplicate "Chat" vs "Group", same-person email/no-email, and preserve local unread metadata
const localUnreadAda = {
  type: "sidebar",
  name: "Ada Lovelace",
  detail: "",
  kind: "Direct message",
  unread: true,
  unreadCount: 3,
  hasDraft: true,
};
const dedupedRich = match.mergeResults(
  [
    { type: "suggestion", name: "Ada Lovelace", detail: "", kind: "Direct message" },
    { type: "suggestion", name: "Ada Lovelace", detail: "ada@x.com", kind: "Person" },
    { type: "suggestion", name: "Frontend Crew", detail: "", kind: "Chat" },
  ],
  [
    localUnreadAda,
    { type: "sidebar", name: "Frontend Crew", detail: "", kind: "Group", unread: true },
  ],
  [],
  10,
  "ada"
);
assert.equal(dedupedRich.length, 2);
assert.equal(dedupedRich[0].name, "Ada Lovelace");
assert.equal(dedupedRich[0].detail, "ada@x.com");
assert.equal(dedupedRich[0].unread, true);
assert.equal(dedupedRich[0].unreadCount, 3);
assert.equal(dedupedRich[0].hasDraft, true);
assert.equal(dedupedRich[1].name, "Frontend Crew");
assert.equal(dedupedRich[1].unread, true);

// Query-aware merge prevents weak remote directory hits from jumping ahead of strong local chat
const noJump = match.mergeResults(
  [
    { type: "suggestion", name: "Benjamin Engstrom", detail: "ben@x.com", kind: "Person" },
    { type: "suggestion", name: "Peng Liu", detail: "peng@x.com", kind: "Person" },
  ],
  [{ type: "sidebar", name: "eng-platform", detail: "", kind: "Space" }],
  [{ type: "more", name: "Search messages", detail: "For “eng”", kind: "Search" }],
  12,
  "eng"
);
assert.equal(noJump[0].name, "eng-platform", "strong local prefix match stays ahead of weaker remote matches");
assert.equal(noJump[noJump.length - 1].type, "more");

// Scope filter inside mergeResults keeps `more` at bottom
const scopedMerge = match.mergeResults(
  [
    { type: "suggestion", name: "Launch Person", detail: "l@x.com", kind: "Person" },
    { type: "suggestion", name: "Launch Space", detail: "", kind: "Space" },
  ],
  [
    { type: "sidebar", name: "Launch DM", detail: "", kind: "Direct message" },
    { type: "sidebar", name: "🚀 Launch", detail: "", kind: "Space" },
  ],
  [{ type: "more", name: "Search messages", detail: "For “launch”", kind: "Search" }],
  12,
  "#launch"
);
assert.deepEqual(
  scopedMerge.map((r) => r.name),
  ["🚀 Launch", "Launch Space", "Search messages"]
);

// mergeResults reserves slot for `more` even when suggestions + local exceed limit
const many = Array.from({ length: 15 }, (_, i) => ({
  type: "sidebar",
  name: "Chat " + i,
  detail: "",
  kind: "Direct message",
}));
const capped = match.mergeResults(
  [],
  many,
  [{ type: "more", name: "Search messages", detail: "For “chat”", kind: "Search" }],
  12
);
assert.equal(capped.length, 12);
assert.equal(capped[11].type, "more");

// ============================================================================
// 10. parseRgbLuminance (CSS Color 4 + alpha < 0.2 transparency guard)
// ============================================================================
assert.deepEqual(match.parseRgbLuminance("rgb(255, 255, 255)"), { transparent: false, dark: false });
assert.deepEqual(match.parseRgbLuminance("rgb(32, 33, 36)"), { transparent: false, dark: true });
assert.deepEqual(match.parseRgbLuminance("rgba(0, 0, 0, 0)"), { transparent: true, dark: false });
assert.deepEqual(match.parseRgbLuminance("rgba(0, 0, 0, 0.04)"), { transparent: true, dark: false });
assert.deepEqual(match.parseRgbLuminance("rgb(32 33 36 / 1)"), { transparent: false, dark: true });
assert.deepEqual(match.parseRgbLuminance("rgb(0 0 0 / 0%)"), { transparent: true, dark: false });
assert.deepEqual(match.parseRgbLuminance("rgb(100% 100% 100%)"), { transparent: false, dark: false });
assert.deepEqual(match.parseRgbLuminance("rgb(12% 13% 14%)"), { transparent: false, dark: true });
assert.deepEqual(match.parseRgbLuminance("#fff"), { transparent: false, dark: false });
assert.deepEqual(match.parseRgbLuminance("#202124"), { transparent: false, dark: true });
assert.deepEqual(match.parseRgbLuminance("#0000"), { transparent: true, dark: false });
assert.deepEqual(match.parseRgbLuminance("#00000010"), { transparent: true, dark: false });
assert.deepEqual(match.parseRgbLuminance("color(srgb 0.12 0.13 0.14)"), { transparent: false, dark: true });
assert.deepEqual(match.parseRgbLuminance("color(srgb 0.98 0.98 0.99 / 1)"), { transparent: false, dark: false });
assert.deepEqual(match.parseRgbLuminance("color(srgb 0 0 0 / 0.1)"), { transparent: true, dark: false });
assert.deepEqual(match.parseRgbLuminance("hsl(220, 10%, 14%)"), { transparent: false, dark: true });
assert.deepEqual(match.parseRgbLuminance("hsl(0 0% 98% / 1)"), { transparent: false, dark: false });
assert.deepEqual(match.parseRgbLuminance("oklch(0.24 0.01 260)"), { transparent: false, dark: true });
assert.deepEqual(match.parseRgbLuminance("oklch(96% 0.01 260)"), { transparent: false, dark: false });
assert.deepEqual(match.parseRgbLuminance("oklab(0.22 -0.01 0.01 / 0.1)"), { transparent: true, dark: false });
assert.equal(match.parseRgbLuminance("transparent"), null);

// ============================================================================
// 11. editInputText (surrogate pairs, punctuation words, selection direction)
// ============================================================================
assert.deepEqual(match.editInputText("hello world", 11, 11, "backspaceWord"), {
  value: "hello ",
  start: 6,
  end: 6,
  direction: "none",
  changed: true,
});
assert.deepEqual(match.editInputText("hello world", 5, 5, "deleteWord"), {
  value: "hello",
  start: 5,
  end: 5,
  direction: "none",
  changed: true,
});
assert.deepEqual(match.editInputText("hello world", 7, 7, "backspaceLine"), {
  value: "orld",
  start: 0,
  end: 0,
  direction: "none",
  changed: true,
});
assert.deepEqual(match.editInputText("hello world", 5, 5, "deleteLine"), {
  value: "hello",
  start: 5,
  end: 5,
  direction: "none",
  changed: true,
});
assert.deepEqual(match.editInputText("hello", 1, 4, "insert", "a"), {
  value: "hao",
  start: 2,
  end: 2,
  direction: "none",
  changed: true,
});
assert.deepEqual(match.editInputText("hello", 2, 2, "insert", ""), {
  value: "hello",
  start: 2,
  end: 2,
  direction: "none",
  changed: false,
});
assert.deepEqual(match.editInputText("hello world", 11, 11, "moveWordLeft"), {
  value: "hello world",
  start: 6,
  end: 6,
  direction: "none",
  changed: false,
});

// Punctuation-aware word boundaries
assert.deepEqual(match.editInputText("eng-platform", 12, 12, "backspaceWord"), {
  value: "eng-",
  start: 4,
  end: 4,
  direction: "none",
  changed: true,
});
assert.deepEqual(match.editInputText("ada@x.com", 9, 9, "backspaceWord"), {
  value: "ada@x.",
  start: 6,
  end: 6,
  direction: "none",
  changed: true,
});

// Surrogate pair safety (🚀 is UTF-16 length 2)
assert.deepEqual(match.editInputText("a🚀b", 3, 3, "backspace"), {
  value: "ab",
  start: 1,
  end: 1,
  direction: "none",
  changed: true,
});
assert.deepEqual(match.editInputText("a🚀b", 1, 1, "delete"), {
  value: "ab",
  start: 1,
  end: 1,
  direction: "none",
  changed: true,
});
assert.deepEqual(match.editInputText("a🚀b", 3, 3, "moveLeft"), {
  value: "a🚀b",
  start: 1,
  end: 1,
  direction: "none",
  changed: false,
});
assert.deepEqual(match.editInputText("a🚀b", 1, 1, "moveRight"), {
  value: "a🚀b",
  start: 3,
  end: 3,
  direction: "none",
  changed: false,
});

// Selection extension & anchor/focus direction
let sel = match.editInputText("a🚀b", 3, 3, "selectLeft", "", "none");
assert.deepEqual(sel, { value: "a🚀b", start: 1, end: 3, direction: "backward", changed: false });
sel = match.editInputText(sel.value, sel.start, sel.end, "selectLeft", "", sel.direction);
assert.deepEqual(sel, { value: "a🚀b", start: 0, end: 3, direction: "backward", changed: false });
sel = match.editInputText(sel.value, sel.start, sel.end, "selectRight", "", sel.direction);
assert.deepEqual(sel, { value: "a🚀b", start: 1, end: 3, direction: "backward", changed: false });
sel = match.editInputText(sel.value, sel.start, sel.end, "selectEnd", "", sel.direction);
assert.deepEqual(sel, { value: "a🚀b", start: 3, end: 4, direction: "forward", changed: false });
sel = match.editInputText(sel.value, sel.start, sel.end, "selectStart", "", sel.direction);
assert.deepEqual(sel, { value: "a🚀b", start: 0, end: 3, direction: "backward", changed: false });
assert.deepEqual(match.editInputText("hello world", 5, 5, "selectWordRight", "", "none"), {
  value: "hello world",
  start: 5,
  end: 11,
  direction: "forward",
  changed: false,
});
assert.deepEqual(match.editInputText("hello world", 11, 11, "selectWordLeft", "", "none"), {
  value: "hello world",
  start: 6,
  end: 11,
  direction: "backward",
  changed: false,
});
assert.deepEqual(match.editInputText("hello", 2, 2, "selectAll", "", "none"), {
  value: "hello",
  start: 0,
  end: 5,
  direction: "forward",
  changed: false,
});

console.log("match.test.js: ok");
