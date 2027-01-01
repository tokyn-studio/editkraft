import { describe, expect, it } from "vitest";
import {
  PROTOCOL_CHANNEL,
  PROTOCOL_VERSION,
  createMessage,
  ekMessage,
  parseMessage,
} from "@editkraft/schema";
import { GIT_PROTOCOL_CHANNEL, GIT_PROTOCOL_VERSION, isGitHello } from "./git-hello";
import { createGitMessage, parseGitStudioMessage } from "./git-protocol";

/**
 * Die Bridge prüft eingehende Nachrichten mit handgeschriebenen Guards statt mit
 * Zod (Bundle-Größe der Kundenseite). Kanonisch bleiben die Zod-Schemas in
 * `@editkraft/schema` – diese Tests halten beide deckungsgleich: dieselben
 * Fixtures müssen von beiden angenommen bzw. abgelehnt werden, mit demselben Ergebnis.
 */

const STUDIO_TYPES = [
  "ek:git-hello",
  "ek:git-image-set",
  "ek:git-revert",
  "ek:git-reapply",
  "ek:git-mark-unresolvable",
  "ek:git-get-scroll",
  "ek:git-set-scroll",
  "ek:git-structure",
  "ek:git-list-tools",
  "ek:git-canvas",
  "ek:git-select",
  "ek:git-action",
  "ek:git-move",
  "ek:git-restore",
  "ek:git-format",
  "ek:git-set-text",
  "ek:git-preview-text",
  "ek:git-set-property",
  "ek:git-get-outline",
];
const env = { channel: "editkraft", v: 1 };
const long = (n: number) => "x".repeat(n);

const outline = { color: "#2563eb", width: 2, offset: 2, style: "solid" };

const fixtures: unknown[] = [
  // --- gültig
  { ...env, type: "ek:git-hello" },
  { ...env, type: "ek:git-hello", extra: "wird entfernt" },
  { ...env, type: "ek:git-image-set", editId: "e1", src: "blob:x" },
  { ...env, type: "ek:git-image-set", editId: "", src: "" },
  { ...env, type: "ek:git-image-set", editId: "e1", src: "blob:x", more: 1 },
  { ...env, type: "ek:git-revert", editId: "e1" },
  { ...env, type: "ek:git-reapply", editId: "e1", extra: 1 },
  { ...env, type: "ek:git-revert", editId: "" },
  { ...env, type: "ek:git-mark-unresolvable", editIds: ["a"], reason: "no-source-literal" },
  { ...env, type: "ek:git-mark-unresolvable", editIds: ["a", "b"], reason: "" },
  { ...env, type: "ek:git-mark-unresolvable", editIds: [long(200)], reason: long(200) },
  { ...env, type: "ek:git-mark-unresolvable", editIds: Array.from({ length: 200 }, (_, i) => `e${i}`), reason: "r" },
  { ...env, type: "ek:git-get-scroll" },
  { ...env, type: "ek:git-get-scroll", x: 1, extra: "wird entfernt" },
  { ...env, type: "ek:git-set-scroll", x: 0, y: 0 },
  { ...env, type: "ek:git-set-scroll", x: 12.5, y: 4800, smooth: true },
  { ...env, type: "ek:git-set-scroll", x: -20, y: 1e9 },
  { ...env, type: "ek:git-structure", enabled: true },
  { ...env, type: "ek:git-structure", enabled: false, extra: "wird entfernt" },
  { ...env, type: "ek:git-structure", enabled: true, checked: true },
  { ...env, type: "ek:git-structure", enabled: true, checked: false },
  { ...env, type: "ek:git-list-tools", lists: [] },
  { ...env, type: "ek:git-list-tools", lists: [{ id: "l1", add: true, items: [["move", "duplicate", "remove"], [], ["move"]], extra: 1 }] },
  { ...env, type: "ek:git-list-tools", lists: Array.from({ length: 30 }, (_, i) => ({ id: `l${i}`, add: false, items: [] })) },
  { ...env, type: "ek:git-canvas", enabled: true },
  { ...env, type: "ek:git-canvas", enabled: true, editOn: "click", reveal: true, extra: 1 },
  { ...env, type: "ek:git-canvas", enabled: false, editOn: "second", reveal: false, outline: {} },
  { ...env, type: "ek:git-canvas", enabled: true, outline: { hover: outline, selected: outline, editing: outline, locked: outline, reveal: { ...outline, color: "#ABCDEF", width: 4, offset: -8, style: "dotted" }, other: 1 } },
  { ...env, type: "ek:git-canvas", enabled: true, use: true, keys: ["?", "mod+/", "mod+alt+shift+u", "escape"], marked: ["n1", "n2"], outline: { revealLocked: outline, selectedLocked: outline, marked: { ...outline, width: 0, offset: 24 }, moving: { ...outline, color: "#2563eb80" }, drop: { ...outline, width: 12, offset: -24 } } },
  { ...env, type: "ek:git-canvas", enabled: true, use: false, keys: [], marked: [] },
  { ...env, type: "ek:git-move", id: "n1", toIndex: 0 },
  { ...env, type: "ek:git-move", id: "n1", toIndex: 10_000, preview: true, extra: 1 },
  { ...env, type: "ek:git-move", id: "n1", toIndex: null, preview: false },
  { ...env, type: "ek:git-restore", edits: [] },
  { ...env, type: "ek:git-restore", edits: [{ editId: "e1", loc: "a.tsx:1:2", oldText: "", newText: "x", extra: 1 }] },
  { ...env, type: "ek:git-select", id: "n1" },
  { ...env, type: "ek:git-select", id: null, scroll: true },
  { ...env, type: "ek:git-select", id: "n1", focus: true },
  { ...env, type: "ek:git-select", id: "n1", scroll: false, extra: 1 },
  ...["edit", "done", "cancel", "hold", "resume", "replace", "open", "up", "down", "duplicate", "remove", "add", "hide", "show"].map((action) => ({ ...env, type: "ek:git-action", id: "n1", action })),
  ...["bold", "italic", "link", "list", "clear"].map((command) => ({ ...env, type: "ek:git-format", command })),
  { ...env, type: "ek:git-format", command: "link", value: "https://example.com", extra: 1 },
  { ...env, type: "ek:git-format", command: "link", value: "" },
  { ...env, type: "ek:git-set-text", id: "n1", text: long(10_000) },
  { ...env, type: "ek:git-set-property", id: "n1", prop: "href", value: long(2_000), extra: "wird entfernt" },
  { ...env, type: "ek:git-set-property", id: "n1", prop: "alt", value: "" },
  { ...env, type: "ek:git-get-outline", extra: 1 },
  { ...env, type: "ek:git-preview-text", id: "n1", text: "Better" },
  { ...env, type: "ek:git-preview-text", id: "n1", text: null, extra: 1 },
  // --- Umschlag
  null,
  undefined,
  "ek:git-hello",
  42,
  [],
  [{ ...env, type: "ek:git-hello" }],
  {},
  { type: "ek:git-hello" },
  { channel: "editkraft", type: "ek:git-hello" },
  { v: 1, type: "ek:git-hello" },
  { channel: "other", v: 1, type: "ek:git-hello" },
  { channel: "editkraft", v: 2, type: "ek:git-hello" },
  { channel: "editkraft", v: "1", type: "ek:git-hello" },
  { ...env },
  { ...env, type: 1 },
  { ...env, type: "ek:git-unknown" },
  { ...env, type: "EK:GIT-HELLO" },
  // --- Felder
  { ...env, type: "ek:git-image-set", editId: "e1" },
  { ...env, type: "ek:git-image-set", src: "x" },
  { ...env, type: "ek:git-image-set", editId: 1, src: "x" },
  { ...env, type: "ek:git-image-set", editId: "e1", src: null },
  { ...env, type: "ek:git-revert" },
  { ...env, type: "ek:git-revert", editId: null },
  { ...env, type: "ek:git-reapply", editId: null },
  { ...env, type: "ek:git-revert", editId: ["e1"] },
  { ...env, type: "ek:git-mark-unresolvable", editIds: [], reason: "r" },
  { ...env, type: "ek:git-mark-unresolvable", editIds: "a", reason: "r" },
  { ...env, type: "ek:git-mark-unresolvable", editIds: ["a"] },
  { ...env, type: "ek:git-mark-unresolvable", editIds: ["a"], reason: 1 },
  { ...env, type: "ek:git-mark-unresolvable", editIds: [""], reason: "r" },
  { ...env, type: "ek:git-mark-unresolvable", editIds: ["a", 1], reason: "r" },
  { ...env, type: "ek:git-mark-unresolvable", editIds: ["a", null], reason: "r" },
  // eslint-disable-next-line no-sparse-arrays
  { ...env, type: "ek:git-mark-unresolvable", editIds: [, "a"], reason: "r" },
  { ...env, type: "ek:git-mark-unresolvable", editIds: [long(201)], reason: "r" },
  { ...env, type: "ek:git-mark-unresolvable", editIds: ["a"], reason: long(201) },
  { ...env, type: "ek:git-mark-unresolvable", editIds: Array.from({ length: 201 }, (_, i) => `e${i}`), reason: "r" },
  { ...env, type: "ek:git-mark-unresolvable", editIds: { 0: "a", length: 1 }, reason: "r" },
  { ...env, type: "ek:git-set-scroll" },
  { ...env, type: "ek:git-set-scroll", x: 1 },
  { ...env, type: "ek:git-set-scroll", y: 1 },
  { ...env, type: "ek:git-set-scroll", x: "1", y: 2 },
  { ...env, type: "ek:git-set-scroll", x: 1, y: null },
  { ...env, type: "ek:git-set-scroll", x: Number.NaN, y: 0 },
  { ...env, type: "ek:git-set-scroll", x: 0, y: Number.POSITIVE_INFINITY },
  { ...env, type: "ek:git-set-scroll", x: Number.NEGATIVE_INFINITY, y: 0 },
  { ...env, type: "ek:git-set-scroll", x: [1], y: 0 },
  { ...env, type: "ek:git-structure" },
  { ...env, type: "ek:git-structure", enabled: "true" },
  { ...env, type: "ek:git-structure", enabled: 1 },
  { ...env, type: "ek:git-structure", enabled: true, checked: "yes" },
  { ...env, type: "ek:git-structure", enabled: true, checked: null },
  { ...env, type: "ek:git-list-tools" },
  { ...env, type: "ek:git-list-tools", lists: [null] },
  { ...env, type: "ek:git-list-tools", lists: [{ id: "", add: true, items: [] }] },
  { ...env, type: "ek:git-list-tools", lists: [{ id: long(41), add: true, items: [] }] },
  { ...env, type: "ek:git-list-tools", lists: [{ id: "l1", items: [] }] },
  { ...env, type: "ek:git-list-tools", lists: [{ id: "l1", add: true, items: [["sort"]] }] },
  { ...env, type: "ek:git-list-tools", lists: [{ id: "l1", add: true, items: ["move"] }] },
  { ...env, type: "ek:git-list-tools", lists: [{ id: "l1", add: true, items: [["move", "move", "move", "move"]] }] },
  { ...env, type: "ek:git-list-tools", lists: [{ id: "l1", add: true, items: Array(201).fill([]) }] },
  { ...env, type: "ek:git-list-tools", lists: Array(31).fill({ id: "l1", add: true, items: [] }) },
  { ...env, type: "ek:git-canvas" },
  { ...env, type: "ek:git-canvas", enabled: 1 },
  { ...env, type: "ek:git-canvas", enabled: true, editOn: "hover" },
  { ...env, type: "ek:git-canvas", enabled: true, editOn: null },
  { ...env, type: "ek:git-canvas", enabled: true, reveal: "yes" },
  { ...env, type: "ek:git-canvas", enabled: true, outline: null },
  { ...env, type: "ek:git-canvas", enabled: true, outline: [] },
  { ...env, type: "ek:git-canvas", enabled: true, outline: { hover: null } },
  // Nur Farben und Zahlen, nie CSS.
  ...["red", "#fff", "#12345g", "#1234567", "#123456789", "#123456;}body{display:none", "url(https://x.test)", 1].map((color) => ({ ...env, type: "ek:git-canvas", enabled: true, outline: { hover: { ...outline, color } } })),
  ...[-1, 13, 1.5, "2", null, Number.NaN].map((width) => ({ ...env, type: "ek:git-canvas", enabled: true, outline: { selected: { ...outline, width } } })),
  ...[-25, 25, 0.5, "0"].map((offset) => ({ ...env, type: "ek:git-canvas", enabled: true, outline: { selected: { ...outline, offset } } })),
  { ...env, type: "ek:git-canvas", enabled: true, outline: { selected: { ...outline, style: "double" } } },
  ...[1, null].map((use) => ({ ...env, type: "ek:git-canvas", enabled: true, use })),
  ...["mod+S", "shift+mod+s", "", "a b", "mod+", 1, [, "a"], null].map((key) => ({ ...env, type: "ek:git-canvas", enabled: true, keys: Array.isArray(key) ? key : [key] })),
  ...[null, "a", Array(41).fill("a")].map((keys) => ({ ...env, type: "ek:git-canvas", enabled: true, keys })),
  ...[null, [""], [1], Array(101).fill("n1")].map((marked) => ({ ...env, type: "ek:git-canvas", enabled: true, marked })),
  { ...env, type: "ek:git-move", id: "n1" },
  { ...env, type: "ek:git-move", toIndex: 1 },
  ...[-1, 1.5, "1", 10_001].map((toIndex) => ({ ...env, type: "ek:git-move", id: "n1", toIndex })),
  { ...env, type: "ek:git-move", id: "n1", toIndex: 1, preview: 1 },
  { ...env, type: "ek:git-restore" },
  { ...env, type: "ek:git-restore", edits: Array(201).fill({ editId: "e1", loc: "a", oldText: "a", newText: "b" }) },
  ...[null, { editId: "" }, { loc: "" }, { oldText: 1 }, { newText: long(10_001) }, { loc: long(501) }].map((over) => ({ ...env, type: "ek:git-restore", edits: [over && { editId: "e1", loc: "a", oldText: "a", newText: "b", ...over }] })),
  { ...env, type: "ek:git-select" },
  { ...env, type: "ek:git-select", id: "" },
  { ...env, type: "ek:git-select", id: long(41) },
  { ...env, type: "ek:git-select", id: "n1", scroll: 1 },
  { ...env, type: "ek:git-select", id: "n1", focus: null },
  { ...env, type: "ek:git-action", id: "n1" },
  { ...env, type: "ek:git-action", id: "n1", action: "publish" },
  { ...env, type: "ek:git-action", id: null, action: "edit" },
  { ...env, type: "ek:git-action", action: "edit" },
  { ...env, type: "ek:git-format", command: "underline" },
  { ...env, type: "ek:git-format", command: "link", value: 1 },
  { ...env, type: "ek:git-format", command: "link", value: long(2_001) },
  { ...env, type: "ek:git-set-text", id: "n1" },
  { ...env, type: "ek:git-set-text", id: "n1", text: long(10_001) },
  { ...env, type: "ek:git-set-text", text: "x" },
  { ...env, type: "ek:git-set-property", id: "n1", prop: "href" },
  { ...env, type: "ek:git-set-property", id: "n1", prop: "href", value: long(2_001) },
  { ...env, type: "ek:git-set-property", id: "n1", prop: "onclick", value: "x" },
  { ...env, type: "ek:git-set-property", id: "", prop: "alt", value: "x" },
  { ...env, type: "ek:git-preview-text", id: "n1" },
  { ...env, type: "ek:git-preview-text", id: "n1", text: long(10_001) },
  { ...env, type: "ek:git-preview-text", text: null },
  // Gegenrichtung: die Site SENDET ek:git-scroll, sie empfängt es nicht.
  { ...env, type: "ek:git-scroll", x: 1, y: 2 },
  { ...env, type: "ek:git-key", key: "Escape" },
];

/** Zod-Ergebnis, eingeschränkt auf die Nachrichten, die die Bridge empfängt. */
function canonical(data: unknown) {
  const message = parseMessage(data);
  return message && STUDIO_TYPES.includes(message.type) ? message : null;
}

describe("Git-Protokoll: handgeschriebene Guards ≙ Zod-Schemas", () => {
  it("Kanal und Version stimmen mit @editkraft/schema überein", () => {
    expect(GIT_PROTOCOL_CHANNEL).toBe(PROTOCOL_CHANNEL);
    expect(GIT_PROTOCOL_VERSION).toBe(PROTOCOL_VERSION);
  });

  it("deckt genau die Studio→Site-Nachrichten des Git-Modus ab", () => {
    // Kommt im Schema eine neue ek:git-*-Nachricht dazu, muss hier entschieden
    // werden, ob die Bridge sie empfängt (Guard) oder sendet (createGitMessage).
    const gitTypes = ekMessage.options
      .map((option) => option.shape.type.value as string)
      .filter((type) => type.startsWith("ek:git-"));
    expect(gitTypes.sort()).toEqual(
      [
        ...STUDIO_TYPES,
        "ek:git-restored",
        "ek:git-ready",
        "ek:git-navigated",
        "ek:git-text-edit",
        "ek:git-rich-edit",
        "ek:git-property-edit",
        "ek:git-image-pick",
        "ek:git-scroll",
        "ek:git-key",
        "ek:git-list-op",
        "ek:git-lists",
        "ek:git-section-op",
        "ek:git-selection",
        "ek:git-geometry",
        "ek:git-shortcut",
        "ek:git-outline",
      ].sort(),
    );
  });

  it.each(fixtures.map((fixture) => [JSON.stringify(fixture) ?? String(fixture), fixture] as const))(
    "%s",
    (_label, fixture) => {
      const expected = canonical(fixture);
      expect(parseGitStudioMessage(fixture)).toEqual(expected);
      expect(isGitHello(fixture)).toBe(expected?.type === "ek:git-hello");
    },
  );

  it("nimmt Nachrichten des anderen Modus und der Gegenrichtung nicht an", () => {
    for (const message of [
      createMessage("ek:git-ready", { pathname: "/", annotated: 1 }),
      createMessage("ek:git-navigated", { pathname: "/x" }),
      createMessage("ek:git-key", { key: "Escape" }),
      createMessage("ek:select", { blockId: "b1" } as never),
    ]) {
      expect(parseGitStudioMessage(message)).toBeNull();
      expect(isGitHello(message)).toBe(false);
    }
  });

  it("wirft nie für fremde Daten", () => {
    for (const data of [Object.create(null), new Map(), () => 1, Symbol("x"), 1n, new Date()]) {
      expect(parseGitStudioMessage(data)).toBeNull();
      expect(isGitHello(data)).toBe(false);
    }
  });

  it("createGitMessage erzeugt, was das Schema als gültig ansieht – identisch zu createMessage", () => {
    const cases = [
      ["ek:git-ready", { pathname: "/a", annotated: 3 }],
      ["ek:git-navigated", { pathname: "/b" }],
      [
        "ek:git-text-edit",
        {
          editId: "e1",
          loc: "app/page.tsx:1:2",
          pathname: "/",
          oldText: "a",
          newText: "b",
          tag: "h1",
          occurrence: { index: 0, total: 1 },
          context: { before: null, after: "x" },
        },
      ],
      [
        "ek:git-rich-edit",
        {
          editId: "e2",
          loc: null,
          pathname: "/",
          oldHtml: "<p>a</p>",
          newHtml: "<p>b</p>",
          oldText: "a",
          newText: "b",
          tag: "div",
          occurrence: { index: 0, total: 1 },
          context: { before: null, after: null },
          formattingChanged: false,
        },
      ],
      ["ek:git-scroll", { x: 0, y: 1234.5 }],
      ["ek:git-key", { key: "Escape" }],
      [
        "ek:git-list-op",
        {
          editId: "s1",
          listLoc: "src/Team.tsx:3:9",
          listSrc: "team",
          route: "/",
          op: "move",
          index: 1,
          toIndex: 0,
          itemFingerprint: { texts: ["Ada"], images: ["/a.jpg"] },
          count: 3,
          label: "Team",
        },
      ],
      ["ek:git-lists", { lists: [{ id: "l1", listLoc: "src/Team.tsx:3:9", listSrc: "team", items: [{ texts: ["Ada"], images: [] }] }] }],
      [
        "ek:git-section-op",
        {
          editId: "s2",
          sectionLoc: "app/page.tsx:4:6",
          route: "/",
          op: "hide",
          count: 2,
          sectionsKey: "1a2b3c4d",
          files: ["components/Hero.tsx"],
          label: "Hero",
        },
      ],
      ["ek:git-ready", { pathname: "/a", annotated: 3, features: ["canvas"], instance: "a1b2c3d4" }],
      [
        "ek:git-selection",
        {
          hover: null,
          selected: {
            id: "n1",
            kind: "text",
            tag: "a",
            label: "Book now",
            rect: { x: 1, y: -2.5, w: 3, h: 4 },
            ancestors: [{ id: "n2", kind: "section", label: "Hero" }],
            tools: ["edit", "set_text", "open"],
            locked: null,
            loc: "app/page.tsx:1:2",
            direction: "row",
            text: "Book now",
            link: { href: "/book", locked: null },
          },
          editing: true,
          held: false,
          format: { bold: true, italic: false, list: false, link: null },
          previewing: true,
          message: "link_unsafe",
        },
      ],
      ["ek:git-geometry", { moving: false, viewport: { w: 800, h: 600 }, hover: null, selected: { x: 0, y: 0, w: 1, h: 1 }, lines: [{ x: 0, y: 0, w: 1, h: 1 }], nearby: [{ kind: "control", rect: { x: 9, y: 0, w: 1, h: 1 } }] }],
      ["ek:git-shortcut", { shortcut: "save" }],
      [
        "ek:git-outline",
        {
          pathname: "/",
          sections: [{ id: "n2", tag: "section", label: "Hero", hidden: false, tools: ["down"], locked: null }],
          headings: [{ id: "n3", level: 1, text: "Hi", section: "n2" }],
          elements: [{ id: "n1", kind: "text", label: "Book now", section: null, locked: "assembled" }],
          truncated: false,
        },
      ],
      [
        "ek:git-property-edit",
        { editId: "e4", target: "n1", prop: "href", loc: "app/page.tsx:1:2", pathname: "/", tag: "a", oldValue: "/book", newValue: "/contact", near: "Book now" },
      ],
      ["ek:git-image-pick", { editId: "e3", loc: null, pathname: "/", src: "/a.png", alt: "" }],
    ] as const;
    for (const [type, payload] of cases) {
      const message = createGitMessage(type, payload as never);
      expect(message).toEqual(createMessage(type, payload as never));
      expect(parseMessage(message)).toEqual(message);
    }
  });
});
