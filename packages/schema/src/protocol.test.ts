import { describe, expect, it } from "vitest";
import {
  PROTOCOL_VERSION,
  PROTOCOL_CHANNEL,
  parseMessage,
  createMessage,
  isAllowedOrigin,
  ekMessage,
  ekFocusFieldMessage,
  type BlockSchemaDescriptor,
} from "./protocol";

describe("postMessage-Protokoll", () => {
  it("createMessage setzt channel und Version automatisch", () => {
    const msg = createMessage("ek:select", { blockId: "b1" });
    expect(msg).toEqual({
      channel: PROTOCOL_CHANNEL,
      v: PROTOCOL_VERSION,
      type: "ek:select",
      blockId: "b1",
    });
  });

  it("alle vier Message-Typen sind gültig", () => {
    expect(ekMessage.safeParse(createMessage("ek:ready", { schemaVersion: "0.1.0" })).success).toBe(
      true,
    );
    expect(ekMessage.safeParse(createMessage("ek:select", { blockId: "b" })).success).toBe(true);
    expect(
      ekMessage.safeParse(createMessage("ek:update", { blockId: "b", props: { x: 1 } })).success,
    ).toBe(true);
    expect(
      ekMessage.safeParse(
        createMessage("ek:tree", { content: { schemaVersion: "0.1.0", blocks: [] } }),
      ).success,
    ).toBe(true);
  });

  it("parseMessage gibt typisierte Nachricht zurück", () => {
    const parsed = parseMessage(createMessage("ek:update", { blockId: "b", props: { a: 1 } }));
    expect(parsed?.type).toBe("ek:update");
  });

  it("parseMessage ignoriert fremde/ungültige Daten (null statt Fehler)", () => {
    expect(parseMessage({ type: "something-else" })).toBeNull();
    expect(parseMessage({ channel: "andere-app", type: "ek:select", blockId: "b" })).toBeNull();
    expect(parseMessage(null)).toBeNull();
    expect(parseMessage("string")).toBeNull();
  });

  it("falsche Protokollversion wird abgelehnt", () => {
    expect(
      parseMessage({ channel: PROTOCOL_CHANNEL, v: 99, type: "ek:select", blockId: "b" }),
    ).toBeNull();
  });

  it("isAllowedOrigin prüft exakt gegen Einzelwert und Liste", () => {
    expect(isAllowedOrigin("https://studio.editkraft.dev", "https://studio.editkraft.dev")).toBe(
      true,
    );
    expect(isAllowedOrigin("https://evil.example", "https://studio.editkraft.dev")).toBe(false);
    expect(
      isAllowedOrigin("https://a.dev", ["https://a.dev", "http://localhost:3000"]),
    ).toBe(true);
  });
});

describe("ek:schema", () => {
  const blocks: BlockSchemaDescriptor[] = [
    { type: "Hero", label: "Hero", slots: [], fields: [{ kind: "text", key: "headline", optional: false }] },
  ];

  it("ist ein gültiger Message-Typ", () => {
    const msg = createMessage("ek:schema", { blocks });
    expect(ekMessage.safeParse(msg).success).toBe(true);
    expect(parseMessage(msg)?.type).toBe("ek:schema");
  });

  it("verlangt type/label/slots/fields je Block", () => {
    const bad = createMessage("ek:schema", { blocks: [{ type: "X" }] as never });
    expect(ekMessage.safeParse(bad).success).toBe(false);
  });
});

describe("ek:focus-field", () => {
  it("createMessage baut eine gültige focus-field-Nachricht", () => {
    const msg = createMessage("ek:focus-field", { blockId: "b1", fieldKey: "headline" });
    expect(msg).toEqual({
      channel: "editkraft",
      v: 1,
      type: "ek:focus-field",
      blockId: "b1",
      fieldKey: "headline",
    });
  });

  it("parseMessage akzeptiert focus-field und liefert die Felder typisiert", () => {
    const parsed = parseMessage(createMessage("ek:focus-field", { blockId: "b2", fieldKey: "body" }));
    expect(parsed?.type).toBe("ek:focus-field");
    expect(parsed && parsed.type === "ek:focus-field" ? parsed.fieldKey : null).toBe("body");
  });

  it("das direkte Schema lehnt eine focus-field-Nachricht ohne fieldKey ab", () => {
    expect(ekFocusFieldMessage.safeParse({ channel: "editkraft", v: 1, type: "ek:focus-field", blockId: "b1" }).success).toBe(false);
  });
});

describe("Site-Globals-Messages", () => {
  it("createMessage baut eine gültige ek:globals-Nachricht", () => {
    const msg = createMessage("ek:globals", {
      fields: [{ kind: "text", label: "Telefon", key: "phone", optional: false }],
      values: { phone: "0176 1" },
    });
    expect(parseMessage(msg)?.type).toBe("ek:globals");
  });

  it("ek:globals verlangt fields und values", () => {
    expect(
      ekMessage.safeParse({ channel: "editkraft", v: 1, type: "ek:globals", fields: [] }).success,
    ).toBe(false);
  });

  it("ek:global-update transportiert einen Werte-Patch", () => {
    const parsed = parseMessage(createMessage("ek:global-update", { values: { phone: "x" } }));
    expect(parsed?.type).toBe("ek:global-update");
    expect(parsed && parsed.type === "ek:global-update" ? parsed.values : null).toEqual({
      phone: "x",
    });
  });

  it("Rückwärtskompatibilität: unbekannte Typen parsen weiterhin zu null", () => {
    expect(parseMessage({ channel: "editkraft", v: 1, type: "ek:does-not-exist" })).toBeNull();
  });
});

describe("Git-Modus-Messages", () => {
  const edit = {
    editId: "e1",
    loc: "app/page.tsx:12:6",
    pathname: "/",
    oldText: "Hello",
    newText: "Hello world",
    tag: "h1",
  };

  it("alle ek:git-*-Typen laufen durch createMessage + parseMessage", () => {
    const messages = [
      createMessage("ek:git-hello", {}),
      createMessage("ek:git-ready", { pathname: "/", annotated: 12 }),
      createMessage("ek:git-navigated", { pathname: "/about" }),
      createMessage("ek:git-text-edit", edit),
      createMessage("ek:git-image-pick", {
        editId: "e2",
        loc: null,
        pathname: "/",
        src: "/hero.jpg",
        alt: "",
      }),
      createMessage("ek:git-image-set", { editId: "e2", src: "blob:x" }),
      createMessage("ek:git-revert", { editId: "e1" }),
      createMessage("ek:git-reapply", { editId: "e1" }),
      createMessage("ek:git-mark-unresolvable", { editIds: ["e1", "e2"], reason: "no-source-literal" }),
      createMessage("ek:git-get-scroll", {}),
      createMessage("ek:git-scroll", { x: 0, y: 1234.5 }),
      createMessage("ek:git-set-scroll", { x: 0, y: 1234.5 }),
      createMessage("ek:git-key", { key: "Escape" }),
    ];
    for (const msg of messages) {
      expect(msg.channel).toBe(PROTOCOL_CHANNEL);
      expect(parseMessage(msg)).toEqual(msg);
    }
  });

  const listOp = {
    editId: "s1",
    listLoc: "src/components/Team.tsx:12:15",
    listSrc: "team",
    route: "/",
    op: "move" as const,
    index: 2,
    toIndex: 0,
    itemFingerprint: { texts: ["Ada Lovelace", "Engineer"], images: ["/team/ada.jpg"] },
    count: 3,
  };
  const sectionOp = {
    editId: "s2",
    sectionLoc: "src/app/page.tsx:8:6",
    route: "/",
    op: "hide" as const,
    count: 4,
  };

  it("ek:git-list-op und ek:git-section-op: gültige Formen", () => {
    for (const msg of [
      createMessage("ek:git-list-op", listOp),
      createMessage("ek:git-list-op", { ...listOp, op: "add", toIndex: undefined, listSrc: undefined, label: "Team" }),
      createMessage("ek:git-list-op", { ...listOp, itemFingerprint: { texts: [], images: [] } }),
      createMessage("ek:git-section-op", sectionOp),
      createMessage("ek:git-section-op", { ...sectionOp, op: "move", toIndex: 0, sectionsKey: "1a2b3c4d", files: ["src/Hero.tsx"], label: "Hero" }),
      createMessage("ek:git-structure", { enabled: true }),
    ]) {
      expect(parseMessage(msg)).toEqual(JSON.parse(JSON.stringify(msg)));
    }
  });

  it("ek:git-list-op und ek:git-section-op: Grenzen und Pflichtfelder", () => {
    const list = createMessage("ek:git-list-op", listOp);
    expect(parseMessage({ ...list, op: "sort" })).toBeNull();
    expect(parseMessage({ ...list, index: -1 })).toBeNull();
    expect(parseMessage({ ...list, index: 1.5 })).toBeNull();
    expect(parseMessage({ ...list, count: 0 })).toBeNull();
    expect(parseMessage({ ...list, editId: "" })).toBeNull();
    expect(parseMessage({ ...list, listLoc: "" })).toBeNull();
    expect(parseMessage({ ...list, listSrc: "x".repeat(81) })).toBeNull();
    expect(parseMessage({ ...list, itemFingerprint: undefined })).toBeNull();
    expect(parseMessage({ ...list, itemFingerprint: { texts: ["a"] } })).toBeNull();
    expect(parseMessage({ ...list, itemFingerprint: { texts: Array(13).fill("a"), images: [] } })).toBeNull();
    expect(parseMessage({ ...list, itemFingerprint: { texts: ["x".repeat(201)], images: [] } })).toBeNull();
    const section = createMessage("ek:git-section-op", sectionOp);
    expect(parseMessage({ ...section, op: "remove" })).toBeNull();
    expect(parseMessage({ ...section, count: 0 })).toBeNull();
    expect(parseMessage({ ...section, sectionLoc: undefined })).toBeNull();
    expect(parseMessage({ ...section, toIndex: -1 })).toBeNull();
    expect(parseMessage({ ...section, sectionsKey: "x".repeat(65) })).toBeNull();
    expect(parseMessage({ ...section, files: Array(21).fill("a") })).toBeNull();
    expect(parseMessage({ ...createMessage("ek:git-structure", { enabled: true }), enabled: "yes" })).toBeNull();
  });

  it("ek:git-lists und ek:git-list-tools: Formen und Grenzen", () => {
    const items = [{ texts: ["Ada"], images: [] }];
    const lists = createMessage("ek:git-lists", { lists: [{ id: "l1", listLoc: "a.tsx:1:2", items }] });
    const tools = createMessage("ek:git-list-tools", { lists: [{ id: "l1", add: false, items: [["move"], []] }] });
    for (const msg of [lists, tools, createMessage("ek:git-structure", { enabled: true, checked: true })]) expect(parseMessage(msg)).toEqual(msg);
    const list = (over: object) => parseMessage({ ...lists, lists: [{ id: "l1", listLoc: "a.tsx:1:2", items, ...over }] });
    expect(list({ items: [] })).toBeNull();
    expect(list({ items: Array(201).fill(items[0]) })).toBeNull();
    expect(list({ id: "" })).toBeNull();
    expect(parseMessage({ ...lists, lists: [] })).toBeNull();
    expect(parseMessage({ ...lists, lists: Array(31).fill(lists.lists[0]) })).toBeNull();
    expect(parseMessage({ ...tools, lists: [{ id: "l1", add: true, items: [["sort"]] }] })).toBeNull();
    // Gründe und Pfade gehören nicht in die Antwort: sie werden verworfen.
    expect(parseMessage({ ...tools, lists: [{ ...tools.lists[0], reason: "mutated", path: "src/x.ts" }] })).toEqual(tools);
  });

  it("loc darf null sein, aber nicht fehlen", () => {
    expect(parseMessage(createMessage("ek:git-text-edit", { ...edit, loc: null }))).not.toBeNull();
    const { loc: _loc, ...withoutLoc } = edit;
    expect(
      parseMessage({ channel: PROTOCOL_CHANNEL, v: PROTOCOL_VERSION, type: "ek:git-text-edit", ...withoutLoc }),
    ).toBeNull();
  });

  it("occurrence und context sind optional und werden validiert", () => {
    const full = createMessage("ek:git-text-edit", {
      ...edit,
      occurrence: { index: 1, total: 3 },
      context: { before: null, after: "Next" },
    });
    expect(parseMessage(full)).toEqual(full);
    // ohne die Felder weiterhin gültig (ältere Runtime)
    expect(parseMessage(createMessage("ek:git-text-edit", edit))).not.toBeNull();
    expect(parseMessage({ ...full, occurrence: { index: -1, total: 3 } })).toBeNull();
    expect(parseMessage({ ...full, occurrence: { index: 0, total: 0 } })).toBeNull();
    expect(parseMessage({ ...full, occurrence: { index: 0 } })).toBeNull();
    expect(parseMessage({ ...full, context: { before: "a" } })).toBeNull();
    expect(parseMessage({ ...full, context: { before: 1, after: null } })).toBeNull();
  });

  it("verwirft unvollständige oder falsch getypte Payloads", () => {
    const env = { channel: PROTOCOL_CHANNEL, v: PROTOCOL_VERSION };
    expect(parseMessage({ ...env, type: "ek:git-ready", pathname: "/" })).toBeNull();
    expect(parseMessage({ ...env, type: "ek:git-ready", pathname: "/", annotated: -1 })).toBeNull();
    expect(parseMessage({ ...env, type: "ek:git-image-set", editId: "e" })).toBeNull();
    expect(parseMessage({ ...env, type: "ek:git-revert" })).toBeNull();
    // ek:git-mark-unresolvable: editIds nicht leer, begrenzt; reason Pflicht und begrenzt.
    const mark = { ...env, type: "ek:git-mark-unresolvable" };
    expect(parseMessage({ ...mark, editIds: ["e1"], reason: "" })).not.toBeNull();
    expect(parseMessage({ ...mark, editIds: [], reason: "x" })).toBeNull();
    expect(parseMessage({ ...mark, editIds: ["e1"] })).toBeNull();
    expect(parseMessage({ ...mark, editIds: "e1", reason: "x" })).toBeNull();
    expect(parseMessage({ ...mark, editIds: [""], reason: "x" })).toBeNull();
    expect(parseMessage({ ...mark, editIds: ["e1"], reason: "x".repeat(201) })).toBeNull();
    expect(
      parseMessage({ ...mark, editIds: Array.from({ length: 201 }, (_, i) => `e${i}`), reason: "x" }),
    ).toBeNull();
    expect(parseMessage({ channel: "other", v: 1, type: "ek:git-hello" })).toBeNull();
  });

  it("Scroll-Nachrichten: x und y sind endliche Zahlen", () => {
    const env = { channel: PROTOCOL_CHANNEL, v: PROTOCOL_VERSION };
    for (const type of ["ek:git-scroll", "ek:git-set-scroll"]) {
      expect(parseMessage({ ...env, type, x: 0, y: 0 })).toEqual({ ...env, type, x: 0, y: 0 });
      expect(parseMessage({ ...env, type, x: -3, y: 10.25 })).not.toBeNull();
      expect(parseMessage({ ...env, type, x: 0 })).toBeNull();
      expect(parseMessage({ ...env, type, y: 0 })).toBeNull();
      expect(parseMessage({ ...env, type, x: "0", y: 0 })).toBeNull();
      expect(parseMessage({ ...env, type, x: Number.NaN, y: 0 })).toBeNull();
      expect(parseMessage({ ...env, type, x: 0, y: Number.POSITIVE_INFINITY })).toBeNull();
    }
    // Unbekannte Felder werden entfernt.
    expect(parseMessage({ ...env, type: "ek:git-get-scroll", x: 1 })).toEqual({ ...env, type: "ek:git-get-scroll" });
  });

  it("ek:git-key: nur Escape", () => {
    const env = { channel: PROTOCOL_CHANNEL, v: PROTOCOL_VERSION };
    const type = "ek:git-key";
    expect(parseMessage({ ...env, type, key: "Escape", code: "Escape" })).toEqual({ ...env, type, key: "Escape" });
    for (const key of ["Enter", "escape", "Esc", "", 27, null, undefined]) {
      expect(parseMessage({ ...env, type, key })).toBeNull();
    }
  });
});
