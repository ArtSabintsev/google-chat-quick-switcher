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

// suggestionsMatchQuery & suggestionsConflictWithQuery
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

assert.equal(match.suggestionsConflictWithQuery(staleBob, "bobby"), true);
assert.equal(match.suggestionsConflictWithQuery(staleBob, "bob"), false);
assert.equal(match.suggestionsConflictWithQuery(["Chat with Bob bob@x.com 1 of 4."], "bobby"), false);
assert.equal(match.suggestionsConflictWithQuery([], "bobby"), false);

// suggestionIdentity & parseSuggestion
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

// listKind & acceptConversationRow
assert.equal(match.listKind("Direct messages"), "sidebar");
assert.equal(match.listKind("Spaces"), "sidebar");
assert.equal(match.listKind("Starred Direct messages"), "sidebar");
assert.equal(match.listKind("Apps"), "apps");
assert.equal(match.listKind("Message list"), "messages");
assert.equal(match.listKind("Chat history"), "messages");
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

// isSelectable
assert.equal(match.isSelectable({ type: "suggestion" }), true);
assert.equal(match.isSelectable({ type: "sidebar" }), true);
assert.equal(match.isSelectable({ type: "more" }), true);
assert.equal(match.isSelectable({ type: "status" }), false);
assert.equal(match.isSelectable(null), false);

// shouldRestoreFocus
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
assert.equal(match.shouldRestoreFocus(element("HTML"), search), false);
assert.equal(match.shouldRestoreFocus(paletteInput, search), false);
assert.equal(match.shouldRestoreFocus(detached, search), false);
assert.equal(match.shouldRestoreFocus(null, search), false);

// rank, multi-token, word boundaries, initials, unicode
const people = [
  { name: "Ada Lovelace", detail: "" },
  { name: "Alan Turing", detail: "" },
  { name: "Grace Hopper", detail: "grace@navy.mil" },
  { name: "Katherine Coleman Johnson", detail: "" },
  { name: "eng-platform", detail: "" },
  { name: "🚀 Launch Crew", detail: "" },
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

// matchRanges (including diacritics, tokens, initials, emojis / surrogate pairs)
function extractHighlights(query, text) {
  return match.matchRanges(query, text).map(([s, e]) => text.slice(s, e));
}
assert.deepEqual(extractHighlights("jose", "José García"), ["José"]);
assert.deepEqual(extractHighlights("katherine joh", "Katherine Coleman Johnson"), ["Katherine", "Joh"]);
assert.deepEqual(extractHighlights("gh", "Grace Hopper"), ["G", "H"]);
assert.deepEqual(extractHighlights("launch", "🚀 Launch Crew"), ["Launch"]);
assert.deepEqual(extractHighlights("🚀", "🚀 Launch Crew"), ["🚀"]);
assert.deepEqual(extractHighlights("lc", "🚀 Launch Crew"), ["L", "C"]);
assert.deepEqual(extractHighlights("crew", "🚀🔥 Launch Crew"), ["Crew"]);
assert.deepEqual(extractHighlights("", "Ada Lovelace"), []);
assert.deepEqual(extractHighlights("zzz", "Ada Lovelace"), []);

// nextSelectableIndex (including PageUp/PageDown on small lists!)
const small3 = [{ type: "sidebar" }, { type: "sidebar" }, { type: "sidebar" }];
assert.equal(match.nextSelectableIndex(small3, 0, "ArrowDown"), 1);
assert.equal(match.nextSelectableIndex(small3, 0, "ArrowUp"), 2);
assert.equal(match.nextSelectableIndex(small3, 0, "PageUp"), 0, "PageUp on <5 items must clamp, never go negative");
assert.equal(match.nextSelectableIndex(small3, 2, "PageUp"), 0);
assert.equal(match.nextSelectableIndex(small3, 0, "PageDown"), 2);
const five = Array.from({ length: 5 }, () => ({ type: "sidebar" }));
assert.equal(match.nextSelectableIndex(five, 0, "PageDown"), 4, "PageDown on 5 items must move to end, not no-op");
assert.equal(match.nextSelectableIndex(five, 4, "PageUp"), 0);
const onlyStatus = [{ type: "status" }];
assert.equal(match.nextSelectableIndex(onlyStatus, 0, "ArrowDown"), -1);
assert.equal(match.nextSelectableIndex([], 0, "ArrowDown"), -1);

// conversationFromLeaves
assert.equal(
  match.conversationFromLeaves(["Unread", "Space", "Launch"], "", "Spaces").name,
  "Launch"
);
assert.equal(match.conversationFromLeaves(["Unread", "Space", "Launch"], "", "Spaces").kind, "Space");
assert.equal(
  match.conversationFromLeaves(["Pinned", "3", "2 unread messages", "Launch"], "", "Spaces").kind,
  "Space",
  "inherits Space kind from Spaces list label and skips numeric/unread chrome"
);
assert.equal(match.conversationFromLeaves(["Home"], "shortcut", "Shortcuts"), null);

// mergeResults (same-name different-email people, Space vs DM, reserving slot for more)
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

// parseRgbLuminance
assert.deepEqual(match.parseRgbLuminance("rgb(255, 255, 255)"), { transparent: false, dark: false });
assert.deepEqual(match.parseRgbLuminance("rgb(32, 33, 36)"), { transparent: false, dark: true });
assert.deepEqual(match.parseRgbLuminance("rgba(0, 0, 0, 0)"), { transparent: true, dark: false });
assert.deepEqual(match.parseRgbLuminance("rgb(32 33 36 / 1)"), { transparent: false, dark: true });
assert.deepEqual(match.parseRgbLuminance("rgb(0 0 0 / 0%)"), { transparent: true, dark: false });
assert.equal(match.parseRgbLuminance("transparent"), null);

// editInputText
assert.deepEqual(match.editInputText("hello world", 11, 11, "backspaceWord"), {
  value: "hello ",
  start: 6,
  end: 6,
  changed: true,
});
assert.deepEqual(match.editInputText("hello world", 5, 5, "deleteWord"), {
  value: "hello",
  start: 5,
  end: 5,
  changed: true,
});
assert.deepEqual(match.editInputText("hello world", 7, 7, "backspaceLine"), {
  value: "orld",
  start: 0,
  end: 0,
  changed: true,
});
assert.deepEqual(match.editInputText("hello", 1, 4, "insert", "a"), {
  value: "hao",
  start: 2,
  end: 2,
  changed: true,
});
assert.deepEqual(match.editInputText("hello world", 11, 11, "moveWordLeft"), {
  value: "hello world",
  start: 6,
  end: 6,
  changed: false,
});

console.log("match.test.js: ok");
