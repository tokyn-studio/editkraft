import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, useState } from "react";
import { render, cleanup, fireEvent } from "@testing-library/react";
import { createMessage, parseMessage, type EkGitCanvasNode, type EkGitGeometryMessage, type EkGitSelectionMessage } from "@editkraft/schema";
import { EditkraftSourceBridge } from "./bridge";
import { loadBridgeCore } from "./bridge-entry";

/** Verschieben an eine Stelle, die Seite benutzen, eigene Tasten, Cursor, Marken, Wiederherstellen. */

beforeAll(async () => {
  await loadBridgeCore();
});

const STUDIO = "https://studio.editkraft.test";
const realParent = Object.getOwnPropertyDescriptor(window, "parent");
let post: ReturnType<typeof vi.fn>;
let fakeParent: { postMessage: ReturnType<typeof vi.fn> };

function fromStudio(message: unknown) {
  const event = new MessageEvent("message", { data: message, origin: STUDIO });
  Object.defineProperty(event, "source", { value: fakeParent });
  act(() => {
    window.dispatchEvent(event);
  });
}

const sent = (type: string) => post.mock.calls.map((call) => call[0]).filter((message) => message.type === type);
const selection = () => sent("ek:git-selection").at(-1) as EkGitSelectionMessage;
const geometry = () => sent("ek:git-geometry").at(-1) as EkGitGeometryMessage;
const selected = () => selection().selected as EkGitCanvasNode;
const q = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const move = (toIndex: number | null, preview?: boolean, id = selected().id) =>
  fromStudio(createMessage("ek:git-move", { id, toIndex, ...(preview === undefined ? {} : { preview }) }));
const names = () => Array.from(document.querySelectorAll("li h3")).map((el) => el.textContent);
const line = () => document.querySelector<HTMLElement>("[data-ek-git-ui=drop]");
const box = (el: Element, x: number, y: number, w: number, h: number) =>
  (el.getBoundingClientRect = () => ({ left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, x, y }) as DOMRect);

const onTab = vi.fn();
const LIST = "src/team.tsx:9:12";

function Page({ open = true }: { open?: boolean }) {
  const [tab, setTab] = useState("One");
  return (
    <main data-ek-section-list="1a2b3c4d;app/page.tsx;4:6,5:6,6:6">
      <section data-ek-section="app/page.tsx:4:6" id="hero">
        <h1 data-ek-loc="app/page.tsx:4:30">Welcome home</h1>
        <button
          id="tab"
          type="button"
          data-ek-loc="app/page.tsx:4:60"
          onClick={() => {
            onTab();
            setTab("Two");
          }}
        >
          Show more
        </button>
        <p id="state">{tab}</p>
        <a id="out" href="https://elsewhere.test/x" data-ek-loc="app/page.tsx:4:90">
          Partner
        </a>
        <a id="in" href="#more" data-ek-loc="app/page.tsx:4:95">
          <span id="icon" aria-hidden="true" />
          More
        </a>
        <input id="field" />
      </section>
      <section data-ek-section="app/page.tsx:5:6" id="team">
        <ul>
          {["Ada", "Bob", "Cyd", "Dan"].map((name) => (
            <li key={name} id={name} data-ek-list={LIST} data-ek-item="">
              {open && <h3 data-ek-loc="src/team.tsx:10:8">{name}</h3>}
            </li>
          ))}
        </ul>
      </section>
      <section data-ek-section="app/page.tsx:6:6" id="end">
        <h2 data-ek-loc="app/page.tsx:6:30">The end</h2>
      </section>
      <EditkraftSourceBridge studioOrigins={[STUDIO]} />
    </main>
  );
}

type Options = Partial<Parameters<typeof createMessage<"ek:git-canvas">>[1]>;
const configure = (options: Options = {}) => fromStudio(createMessage("ek:git-canvas", { enabled: true, ...options }));
function start(options: Options = {}) {
  const view = render(<Page />);
  fromStudio(createMessage("ek:git-hello", {}));
  fromStudio(createMessage("ek:git-structure", { enabled: true }));
  configure(options);
  return view;
}

beforeEach(() => {
  post = vi.fn();
  onTab.mockReset();
  fakeParent = { postMessage: post };
  Object.defineProperty(window, "parent", { value: fakeParent, configurable: true });
  window.sessionStorage.clear();
  window.focus = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  delete (window as unknown as Record<string, unknown>).__editkraftGitBridge;
  for (const [message] of post.mock.calls) expect(parseMessage(message), JSON.stringify(message)).toEqual(message);
  if (realParent) Object.defineProperty(window, "parent", realParent);
  vi.useRealTimers();
});

describe("Verschieben an eine Stelle", () => {
  it("meldet die Fähigkeiten", () => {
    start();
    expect(sent("ek:git-ready")[0].features).toEqual(["canvas", "move", "use", "keys", "marked", "restore", "redo"]);
  });

  it("nennt Stelle, Anzahl, Fläche und Plätze der Liste", () => {
    start();
    ["Ada", "Bob", "Cyd", "Dan"].forEach((id, i) => box(q(`#${id}`), 10, i * 50, 100, 40));
    fireEvent.click(q("#Cyd"));
    expect(selected()).toMatchObject({ kind: "item", index: 2, count: 4, direction: "column" });
    expect(selected().tools).toContain("move");
    expect(geometry().list).toEqual({ area: { x: 10, y: 0, w: 100, h: 190 }, slots: [0, 50, 100, 150].map((y) => ({ x: 10, y, w: 100, h: 40 })) });
    fireEvent.click(q("#team"));
    expect(selected()).toMatchObject({ kind: "section", index: 1, count: 3 });
    expect(geometry().list!.slots).toHaveLength(3);
    fireEvent.click(q("h1"));
    expect(selected().index).toBeUndefined();
    expect(geometry().list).toBeUndefined();
  });

  it("ein Eintrag über mehrere Plätze: eine Operation, eine Rücknahme, Auswahl bleibt", () => {
    start();
    fireEvent.click(q("#Ada"));
    move(3);
    expect(names()).toEqual(["Bob", "Cyd", "Dan", "Ada"]);
    expect(sent("ek:git-list-op")).toHaveLength(1);
    expect(sent("ek:git-list-op")[0]).toMatchObject({ op: "move", index: 0, toIndex: 3, count: 4 });
    expect(selected()).toMatchObject({ label: "Ada", index: 3 });
    move(1);
    expect(names()).toEqual(["Bob", "Ada", "Cyd", "Dan"]);
    fromStudio(createMessage("ek:git-revert", { editId: sent("ek:git-list-op")[1].editId }));
    expect(names()).toEqual(["Bob", "Cyd", "Dan", "Ada"]);
    fromStudio(createMessage("ek:git-revert", { editId: sent("ek:git-list-op")[0].editId }));
    expect(names()).toEqual(["Ada", "Bob", "Cyd", "Dan"]);
  });

  it("ebenso Sektionen", () => {
    start();
    fireEvent.click(q("#hero"));
    move(2);
    expect(Array.from(document.querySelectorAll("section")).map((el) => el.id)).toEqual(["team", "end", "hero"]);
    expect(sent("ek:git-section-op")).toHaveLength(1);
    expect(sent("ek:git-section-op")[0]).toMatchObject({ op: "move", index: 0, toIndex: 2 });
  });

  it("dieselbe Stelle ändert nichts; außerhalb oder ohne Werkzeug folgt ein Hinweis", () => {
    start();
    fireEvent.click(q("#Ada"));
    move(0);
    expect(selection().message).toBeUndefined();
    move(4);
    expect(selection().message).toBe("not_available");
    fireEvent.click(q("h1"));
    move(1);
    expect(selection().message).toBe("not_available");
    move(1, false, "nope-1");
    expect(selection().message).toBe("gone");
    expect(names()).toEqual(["Ada", "Bob", "Cyd", "Dan"]);
    expect(sent("ek:git-list-op")).toEqual([]);
  });

  it("nicht erlaubt (Auskunft des Studios): kein `move`, auch nicht auf Befehl", () => {
    start();
    fromStudio(createMessage("ek:git-structure", { enabled: true, checked: true }));
    const { id } = sent("ek:git-lists")[0].lists[0];
    fromStudio(createMessage("ek:git-list-tools", { lists: [{ id, add: true, items: [["remove"], ["move"], ["move"], ["move"]] }] }));
    fireEvent.click(q("#Ada"));
    expect(selected().tools).toEqual(["remove", "add"]);
    move(2);
    expect(names()[0]).toBe("Ada");
  });

  it("Vorschau: die Seite zeichnet nur die Linie; jeder andere Befehl nimmt sie weg", () => {
    start({ outline: { drop: { color: "#ff0000", width: 3, offset: 0, style: "solid" } } });
    ["Ada", "Bob", "Cyd", "Dan"].forEach((id, i) => box(q(`#${id}`), 10, i * 50, 100, 40));
    fireEvent.click(q("#Ada"));
    move(2, true);
    // Nach Cyd (Unterkante 140), mittig in der Lücke bis Dan (150).
    expect(line()!.style.cssText).toContain("top: 143.5px");
    expect(line()!.style).toMatchObject({ left: "10px", width: "100px" });
    expect(line()!.style.borderTop).toContain("3px solid");
    expect(q("#Ada").getAttribute("data-ek-git-canvas")).toBe("moving");
    move(3, true);
    expect(line()!.style.top).toBe("192.5px");
    expect(document.querySelectorAll("[data-ek-git-ui=drop]")).toHaveLength(1);
    move(0, true); // da steht es schon
    expect(line()).toBeNull();
    move(1, true);
    move(null, true);
    expect(line()).toBeNull();
    expect(q("#Ada").getAttribute("data-ek-git-canvas")).toBe("selected");
    move(1, true);
    fromStudio(createMessage("ek:git-select", { id: null }));
    expect(line()).toBeNull();
    expect(names()).toEqual(["Ada", "Bob", "Cyd", "Dan"]);
    expect(sent("ek:git-list-op")).toEqual([]);
    fireEvent.click(q("#Dan"));
    move(1, true);
    expect(line()!.style.top).toBe("43.5px");
    move(1);
    expect(line()).toBeNull();
    expect(names()).toEqual(["Ada", "Dan", "Bob", "Cyd"]);
  });

  it("Vorschau im Raster: die Linie steht neben dem Ziel, auch am Zeilenanfang", () => {
    start();
    box(q("#Ada"), 0, 0, 100, 40);
    box(q("#Bob"), 120, 0, 100, 40);
    box(q("#Cyd"), 0, 60, 100, 40);
    box(q("#Dan"), 120, 60, 100, 40);
    fireEvent.click(q("#Dan"));
    expect(selected().direction).toBe("row");
    move(1, true);
    expect(line()!.style).toMatchObject({ left: "109px", top: "0px", height: "40px" });
    move(2, true);
    expect(line()!.style).toMatchObject({ left: "-5px", top: "60px" });
  });
});

describe("Die Seite benutzen", () => {
  it("`use`: Klicks gehören der Seite, Getipptes ist vorher übernommen", () => {
    start();
    fireEvent.click(q("h1"));
    q("h1").textContent = "Hello there";
    fireEvent.input(q("h1"));
    configure({ use: true });
    expect(sent("ek:git-text-edit")).toHaveLength(1);
    expect(selection()).toMatchObject({ using: true, editing: false, selected: null, hover: null });
    fireEvent.mouseOver(q("#tab"));
    expect(selection().hover).toBeNull();
    fireEvent.click(q("#tab"));
    expect(onTab).toHaveBeenCalledTimes(1);
    expect(q("#state").textContent).toBe("Two");
    expect(q("h1").textContent).toBe("Hello there");
    // Tasten ebenso: Esc schließt den Dialog der Seite und verlässt nichts im Studio.
    expect(fireEvent.keyDown(document.body, { key: "Escape" })).toBe(true);
    expect(sent("ek:git-key")).toEqual([]);
    fireEvent.keyDown(document.body, { key: "s", metaKey: true });
    expect(sent("ek:git-shortcut")).toHaveLength(1);
    configure();
    expect(selection().using).toBeUndefined();
    fireEvent.click(q("#tab"));
    expect(onTab).toHaveBeenCalledTimes(1);
    expect(selected().label).toBe("Show more");
  });

  it("ein Link aus der Site heraus führt nicht aus dem Editor", () => {
    start({ use: true });
    expect(fireEvent.click(q("#out"))).toBe(false);
    expect(selection().message).toBe("leaves_site");
    expect(fireEvent.click(q("#in"))).toBe(true);
    configure();
    expect(fireEvent.click(q("#out"), { metaKey: true })).toBe(false);
    expect(selection().message).toBe("leaves_site");
  });

  it("Alt+Klick reicht einen einzelnen Klick durch und übernimmt Getipptes", () => {
    start();
    fireEvent.click(q("h1"));
    q("h1").textContent = "Hello there";
    fireEvent.input(q("h1"));
    // Der echte Alt+Klick wird ersetzt: bei Links lüde der Browser sonst das Ziel herunter.
    expect(fireEvent.click(q("#tab"), { altKey: true })).toBe(false);
    expect(onTab).toHaveBeenCalledTimes(1);
    expect(sent("ek:git-text-edit")).toHaveLength(1);
    expect(selection()).toMatchObject({ editing: false });
    fireEvent.click(q("#field"), { altKey: true });
    expect(selection().editing).toBe(false);
  });
});

describe("Eigene Tasten des Studios", () => {
  it("meldet sie mit Namen; beim Tippen und in Feldern gehören Tasten ohne Cmd/Strg dem Text", () => {
    start({ keys: ["?", "mod+shift+u", "mod+alt+k", "mod+k"] });
    const key = (init: object, el: Element = document.body) => fireEvent.keyDown(el, init);
    const last = () => sent("ek:git-shortcut").at(-1);
    expect(key({ key: "?", shiftKey: true })).toBe(false);
    expect(last()).toMatchObject({ shortcut: "key", key: "?" });
    expect(key({ key: "U", metaKey: true, shiftKey: true })).toBe(false);
    expect(last()).toMatchObject({ shortcut: "key", key: "mod+shift+u" });
    // Mac: Alt ändert das Zeichen, die Taste bleibt dieselbe.
    key({ key: "˚", code: "KeyK", ctrlKey: true, altKey: true });
    expect(last()).toMatchObject({ key: "mod+alt+k" });
    key({ key: "k", metaKey: true });
    expect(last()).toMatchObject({ shortcut: "key", key: "mod+k" });
    const before = sent("ek:git-shortcut").length;
    expect(key({ key: "?", shiftKey: true }, q("#field"))).toBe(true);
    fireEvent.click(q("h1"));
    expect(key({ key: "?", shiftKey: true }, q("h1"))).toBe(true);
    expect(sent("ek:git-shortcut")).toHaveLength(before);
    key({ key: "u", metaKey: true, shiftKey: true }, q("h1"));
    expect(sent("ek:git-shortcut")).toHaveLength(before + 1);
    expect(selection().editing).toBe(true);
  });
});

describe("Lage: Cursor, Marken, Farben", () => {
  it("meldet den Cursor der Sitzung, ohne Zeilen und Nachbarn neu zu messen", () => {
    vi.useFakeTimers();
    const original = Object.getOwnPropertyDescriptor(Range.prototype, "getClientRects");
    let x = 40;
    Object.defineProperty(Range.prototype, "getClientRects", {
      configurable: true,
      value(this: Range) {
        return this.collapsed ? [{ left: x, top: 10, width: 0, height: 20 }] : [];
      },
    });
    try {
      start();
      fireEvent.click(q("h1"));
      window.getSelection()!.collapse(q("h1").firstChild, 3);
      vi.advanceTimersByTime(200);
      expect(geometry().caret).toEqual({ x: 40, y: 10, w: 0, h: 20 });
      const before = sent("ek:git-geometry").length;
      x = 60;
      window.getSelection()!.collapse(q("h1").firstChild, 4);
      fireEvent(document, new Event("selectionchange"));
      vi.advanceTimersByTime(200);
      expect(sent("ek:git-geometry")).toHaveLength(before + 1);
      expect(geometry().caret).toMatchObject({ x: 60 });
      expect(geometry().nearby).toBeUndefined();
      fromStudio(createMessage("ek:git-action", { id: selected().id, action: "done" }));
      vi.advanceTimersByTime(200);
      expect(geometry().caret).toBeUndefined();
    } finally {
      if (original) Object.defineProperty(Range.prototype, "getClientRects", original);
      else delete (Range.prototype as { getClientRects?: unknown }).getClientRects;
    }
  });

  it("umrandet und meldet Elemente, die das Studio verfolgt – auch ohne Auswahl", () => {
    vi.useFakeTimers();
    start();
    box(q("#Bob"), 5, 6, 7, 8);
    fireEvent.click(q("#Bob"));
    const { id } = selected();
    fromStudio(createMessage("ek:git-select", { id: null }));
    configure({ marked: [id, "gone-1"], outline: { marked: { color: "#00ff00", width: 1, offset: 0, style: "dotted" } } });
    expect(q("#Bob").getAttribute("data-ek-git-canvas")).toBe("marked");
    vi.advanceTimersByTime(200);
    expect(geometry().marked).toEqual([{ id, rect: { x: 5, y: 6, w: 7, h: 8 } }]);
    box(q("#Bob"), 5, 60, 7, 8);
    fireEvent.scroll(window);
    vi.advanceTimersByTime(200);
    expect(geometry()).toMatchObject({ moving: false, marked: [{ rect: { y: 60 } }] });
    configure();
    expect(q("#Bob").hasAttribute("data-ek-git-canvas")).toBe(false);
  });

  it("nennt Text- und Hintergrundfarbe der Auswahl", () => {
    start();
    q("#hero").style.backgroundColor = "rgb(10, 20, 30)";
    q("h1").style.color = "rgb(250, 250, 250)";
    fireEvent.click(q("h1"));
    expect(selected().colors).toEqual({ text: "rgb(250, 250, 250)", background: "rgb(10, 20, 30)" });
  });
});

describe("Nicht gespeicherte Texte wieder zeigen (ek:git-restore)", () => {
  const restore = (...edits: [string, string, string, string][]) =>
    fromStudio(createMessage("ek:git-restore", { edits: edits.map(([editId, loc, oldText, newText]) => ({ editId, loc, oldText, newText })) }));

  it("zeigt sie, meldet nichts neu, nimmt sie per editId zurück; die nächste Eingabe setzt darauf auf", () => {
    start();
    restore(["e1", "app/page.tsx:4:30", "Welcome home", "Hello"], ["e2", "app/page.tsx:4:30", "Hello", "Hello there"], ["e3", "src/team.tsx:10:8", "Cyd", "Cindy"]);
    expect(q("h1").textContent).toBe("Hello there");
    expect(names()).toEqual(["Ada", "Bob", "Cindy", "Dan"]);
    expect(sent("ek:git-text-edit")).toEqual([]);
    const { edits } = sent("ek:git-restored")[0];
    expect(edits.map((edit: { editId: string }) => edit.editId)).toEqual(["e1", "e2", "e3"]);
    fromStudio(createMessage("ek:git-select", { id: edits[2].target }));
    expect(selected().label).toBe("Cindy");
    fromStudio(createMessage("ek:git-set-text", { id: edits[0].target, text: "Hi" }));
    expect(sent("ek:git-text-edit")[0]).toMatchObject({ oldText: "Hello there", newText: "Hi" });
    for (const editId of ["e2", "e1", "e3", sent("ek:git-text-edit")[0].editId]) fromStudio(createMessage("ek:git-revert", { editId }));
    expect(q("h1").textContent).toBe("Welcome home");
    expect(names()).toEqual(["Ada", "Bob", "Cyd", "Dan"]);
  });

  it("nur, wo genau ein Element noch den alten Text zeigt – und nie über eine laufende Eingabe", () => {
    const view = start();
    q("#Bob h3").textContent = "Ada";
    restore(["e1", "app/page.tsx:4:30", "Older", "x"], ["e2", "src/team.tsx:10:8", "Ada", "x"], ["e3", "app/page.tsx:6:30", "The end", " "]);
    expect(sent("ek:git-restored")[0].edits).toEqual([]);
    fireEvent.click(q("h1"));
    restore(["e4", "app/page.tsx:6:30", "The end", "Fin"]);
    expect(q("h2").textContent).toBe("The end");
    expect(selection().editing).toBe(true);
    view.unmount();
  });

  it("ein Element, das die Seite neu aufbaut (Akkordeon), zeigt den Text auf Nachfrage wieder", () => {
    const view = start();
    restore(["e1", "src/team.tsx:10:8", "Cyd", "Cindy"]);
    view.rerender(<Page open={false} />);
    view.rerender(<Page />);
    expect(names()).toEqual(["Ada", "Bob", "Cyd", "Dan"]);
    restore(["e1", "src/team.tsx:10:8", "Cyd", "Cindy"]);
    expect(names()).toEqual(["Ada", "Bob", "Cindy", "Dan"]);
    // Steht er noch da, ändert eine zweite Nachfrage nichts.
    restore(["e1", "src/team.tsx:10:8", "Cyd", "Cindy"]);
    expect(sent("ek:git-restored").at(-1).edits).toHaveLength(1);
    fromStudio(createMessage("ek:git-revert", { editId: "e1" }));
    expect(names()).toEqual(["Ada", "Bob", "Cyd", "Dan"]);
  });
});

describe("Ein Element ist Text UND Eintrag (`<li>{name}</li>`)", () => {
  it("der Klick trifft den Text, der Vorfahre ist der Eintrag – mit eigener id und eigenen Werkzeugen", () => {
    render(
      <main>
        <ul>
          {["Ada", "Bob"].map((name) => (
            <li key={name} id={name} data-ek-loc="src/team.tsx:10:8" data-ek-list={LIST} data-ek-item="">
              {name}
            </li>
          ))}
        </ul>
        <EditkraftSourceBridge studioOrigins={[STUDIO]} />
      </main>,
    );
    fromStudio(createMessage("ek:git-hello", {}));
    fromStudio(createMessage("ek:git-structure", { enabled: true }));
    configure({ editOn: "second" });
    fireEvent.click(q("#Ada"));
    const text = selected();
    expect(text).toMatchObject({ kind: "text", ancestors: [{ kind: "item", label: "Ada" }, { kind: "section" }] });
    expect(text.ancestors[0]!.id).not.toBe(text.id);
    fireEvent.keyDown(document.body, { key: "Enter", shiftKey: true });
    expect(selected()).toMatchObject({ id: text.ancestors[0]!.id, kind: "item", index: 0, count: 2 });
    move(1);
    expect(Array.from(document.querySelectorAll("li")).map((el) => el.id)).toEqual(["Bob", "Ada"]);
    expect(selected()).toMatchObject({ kind: "item", index: 1 });
    fireEvent.keyDown(document.body, { key: "Enter" });
    expect(selected()).toMatchObject({ id: text.id, kind: "text" });
    fromStudio(createMessage("ek:git-set-text", { id: text.id, text: "Eve" }));
    expect(sent("ek:git-text-edit")[0]).toMatchObject({ target: text.id, newText: "Eve" });
  });
});

describe("Tippen, ohne etwas zu verlieren", () => {
  const key = (el: Element, name: string, over: object = {}) => fireEvent.keyDown(el, { key: name, ...over });
  const caret = () => {
    const { anchorNode, anchorOffset, isCollapsed } = window.getSelection()!;
    return { text: anchorNode?.textContent, before: isCollapsed ? (anchorNode!.nodeType === 3 ? anchorOffset : anchorNode!.textContent!.length * Math.sign(anchorOffset)) : "marked" };
  };

  it("»edit« und Enter markieren nichts: der Cursor steht am Ende", () => {
    start({ editOn: "second" });
    fireEvent.click(q("h1"));
    fromStudio(createMessage("ek:git-action", { id: selected().id, action: "edit" }));
    expect(selection().editing).toBe(true);
    expect(caret()).toEqual({ text: "Welcome home", before: 12 });
    fromStudio(createMessage("ek:git-action", { id: selected().id, action: "done" }));
    key(document.body, "Enter");
    expect(caret().before).toBe(12);
  });

  it("»edit« nach einem Tipp: an der getippten Stelle, auch nach dem Scrollen", () => {
    const at = vi.fn(() => ({ offsetNode: q("h1").firstChild, offset: 4 }));
    Object.defineProperty(document, "caretPositionFromPoint", { configurable: true, value: at });
    try {
      start({ editOn: "second" });
      box(q("h1"), 10, 100, 300, 40);
      fireEvent.click(q("h1"), { clientX: 60, clientY: 110 });
      box(q("h1"), 10, 40, 300, 40);
      fromStudio(createMessage("ek:git-action", { id: selected().id, action: "edit" }));
      expect(at).toHaveBeenCalledWith(60, 50);
      expect(caret().before).toBe(4);
    } finally {
      delete (document as { caretPositionFromPoint?: unknown }).caretPositionFromPoint;
    }
  });

  it("Pos1/Ende und Cmd+Pfeile bewegen den Cursor statt der Seite; Shift markiert", () => {
    const modify = vi.fn();
    window.getSelection()!.modify = modify;
    start();
    fireEvent.click(q("h1"));
    expect(key(q("h1"), "End")).toBe(false);
    expect(modify).toHaveBeenLastCalledWith("move", "forward", "lineboundary");
    expect(key(q("h1"), "Home", { shiftKey: true })).toBe(false);
    expect(modify).toHaveBeenLastCalledWith("extend", "backward", "lineboundary");
    expect(key(q("h1"), "ArrowLeft", { metaKey: true })).toBe(false);
    expect(modify).toHaveBeenLastCalledWith("move", "left", "lineboundary");
    expect(key(q("h1"), "ArrowUp", { metaKey: true })).toBe(false);
    expect(caret().before).toBe(0);
    expect(key(q("h1"), "End", { ctrlKey: true })).toBe(false);
    expect(caret().before).toBe(12);
    // Wortweise (Strg+Pfeil) und zeilenweise bleibt beim Browser.
    expect(key(q("h1"), "ArrowLeft", { ctrlKey: true })).toBe(true);
    expect(key(q("h1"), "ArrowDown")).toBe(true);
    expect(modify).toHaveBeenCalledTimes(3);
  });

  it("`dirty` erst, wenn der Text wirklich anders ist", () => {
    vi.useFakeTimers();
    start();
    fireEvent.click(q("h1"));
    expect(selection()).toMatchObject({ editing: true, dirty: false });
    const type = (text: string) => {
      q("h1").firstChild!.textContent = text;
      fireEvent.input(q("h1"));
      vi.advanceTimersByTime(150);
    };
    type("Welcome homes");
    expect(selection().dirty).toBe(true);
    type("Welcome home");
    expect(selection().dirty).toBe(false);
    fromStudio(createMessage("ek:git-action", { id: selected().id, action: "done" }));
    expect(selection().dirty).toBeUndefined();
  });

  it("eine Linie statt zwei: der Fokusring der Seite entfällt, ihr Schatten bleibt", () => {
    start();
    q("h1").style.boxShadow = "0 1px 2px black";
    fireEvent.click(q("h1"));
    expect(q("h1").style.boxShadow).toBe("0 1px 2px black");
    expect(q("h1").style.getPropertyPriority("box-shadow")).toBe("important");
    fromStudio(createMessage("ek:git-action", { id: selected().id, action: "done" }));
    fromStudio(createMessage("ek:git-select", { id: null }));
    expect(q("h1").style.boxShadow).toBe("0 1px 2px black");
    expect(q("h1").style.getPropertyPriority("box-shadow")).toBe("");
    fireEvent.click(q("#Ada h3"));
    expect(q("#Ada h3").style.boxShadow).toBe("none");
    fromStudio(createMessage("ek:git-action", { id: selected().id, action: "done" }));
    fromStudio(createMessage("ek:git-select", { id: null }));
    expect(q("#Ada h3").hasAttribute("style")).toBe(false);
  });
});

describe("Nur mit der Tastatur", () => {
  const key = (name: string, over: object = {}, el: Element = document.body) => fireEvent.keyDown(el, { key: name, ...over });
  const view = (...visible: string[]) => {
    for (const el of Array.from(document.querySelectorAll("main *"))) box(el, 0, -500, 10, 10);
    for (const selector of visible) box(q(selector), 0, 10, 10, 10);
  };

  it("Pfeil ohne Auswahl beginnt beim ersten sichtbaren, editierbaren Teil und gibt ihm den Fokus", () => {
    start();
    view("#state", "#Bob h3", "#Cyd h3");
    expect(key("ArrowDown")).toBe(false);
    expect(selected()).toMatchObject({ kind: "text", label: "Bob" });
    expect(document.activeElement).toBe(q("#Bob h3"));
    key("ArrowDown");
    expect(document.activeElement).toBe(q("#Cyd h3"));
    // Die geliehene Fokussierbarkeit geht wieder weg.
    expect(q("#Bob h3").hasAttribute("tabindex")).toBe(false);
  });

  it("nichts Editierbares zu sehen: die Seite scrollt wie gewohnt; eigene Bedienelemente behalten ihre Pfeile", () => {
    start();
    view();
    expect(key("ArrowDown")).toBe(true);
    view("h1");
    q("#tab").setAttribute("role", "tab");
    expect(key("ArrowDown", {}, q("#tab"))).toBe(true);
    expect(selection().selected).toBeNull();
  });

  it("Gliederung, Tab, Enter: gilt der Auswahl, nie dem Link, auf dem der Fokus landet", () => {
    start({ editOn: "second" });
    fireEvent.click(q("h1"));
    act(() => q("#in").focus());
    expect(key("Enter", {}, q("#in"))).toBe(false);
    expect(selection()).toMatchObject({ editing: true, selected: { label: "Welcome home" } });
  });

  it("ohne Auswahl wählt Enter auf einem Link ihn erst aus; das zweite Enter bearbeitet", () => {
    start();
    act(() => q("#in").focus());
    expect(key("Enter", {}, q("#in"))).toBe(false);
    expect(selection()).toMatchObject({ editing: false, selected: { label: "More" } });
    key("Enter", {}, q("#in"));
    expect(selection().editing).toBe(true);
  });

  it("`ek:git-select` mit `focus` holt den Fokus auf das gewählte Element", () => {
    start();
    fireEvent.click(q("#Cyd"));
    const { id } = selected();
    fromStudio(createMessage("ek:git-select", { id: null }));
    fromStudio(createMessage("ek:git-select", { id, focus: true }));
    expect(window.focus).toHaveBeenCalled();
    expect(document.activeElement).toBe(q("#Cyd"));
  });
});

describe("Buttons", () => {
  it("editierbar ist ein Kind des Buttons: in WebKit verlöre er selbst den Fokus sofort", () => {
    start({ editOn: "second" });
    fireEvent.click(q("#tab"));
    fireEvent.keyDown(q("#tab"), { key: "Enter" });
    expect(selection()).toMatchObject({ editing: true, selected: { label: "Show more" } });
    expect(q("#tab").hasAttribute("contenteditable")).toBe(false);
    expect(q("#tab > span").hasAttribute("contenteditable")).toBe(true);
    fromStudio(createMessage("ek:git-action", { id: selected().id, action: "done" }));
    expect(q("#tab").innerHTML).toBe("Show more");
  });
});

describe("Nichts verlässt den Editor: Formulare, fremde Links, Downloads", () => {
  const sentForms = vi.fn();
  const startForms = (config: object = {}) => {
    sentForms.mockClear();
    render(
      <main>
        <form id="form" action="https://elsewhere.test/mail" onSubmit={sentForms}>
          <input id="name" />
          <button id="send" type="submit">
            <i aria-hidden="true" />
          </button>
          <button id="toggle" type="button" onClick={onTab}>
            <i aria-hidden="true" />
          </button>
        </form>
        <form id="dialog" method="dialog" onSubmit={sentForms} />
        <a id="logo" href="https://elsewhere.test/"><img src="/a.png" alt="" /></a>
        <a id="tab-out" href="https://elsewhere.test/" target="_blank">x</a>
        <a id="top" href="/about" target="_top">x</a>
        <a id="mail" href="mailto:a@b.test">x</a>
        <a id="pdf" href="/menu.PDF?v=2">x</a>
        <a id="dl" href="/menu" download="">x</a>
        <a id="page" href="#about">x</a>
        <svg><a id="svg" href="https://elsewhere.test/"><text>x</text></a></svg>
        <div id="host" />
        <EditkraftSourceBridge studioOrigins={[STUDIO]} />
      </main>,
    );
    // React lässt `javascript:` nicht durch – Websites mit fremdem Markup haben es.
    const script = Object.assign(document.createElement("a"), { id: "script" });
    script.setAttribute("href", "javascript:void(0)");
    q("#host").append(script);
    fromStudio(createMessage("ek:git-hello", {}));
    configure(config);
  };
  const submit = (el: Element, init: object = {}) => {
    const event = new Event("submit", { bubbles: true, cancelable: true, ...init });
    el.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it.each([["use", { use: true }], ["bearbeiten", {}]])("%s: ein Formular wird nicht gesendet, auch nicht vom Code der Seite; das Studio erfährt warum", (_, config) => {
    startForms(config);
    fireEvent.click(q("#send"), { altKey: true });
    expect(sentForms).not.toHaveBeenCalled();
    expect(selection().message).toBe("form_blocked");
    post.mockClear();
    (q("#form") as HTMLFormElement).submit();
    expect(selection().message).toBe("form_blocked");
    // Schließt nur einen Dialog der Seite.
    submit(q("#dialog"));
    expect(sentForms).toHaveBeenCalledTimes(1);
    onTab.mockClear();
    fireEvent.click(q("#toggle"), { altKey: true });
    expect(onTab).toHaveBeenCalledTimes(1);
  });

  it("auch nicht in einer Web-Komponente", () => {
    startForms({ use: true });
    const root = q("#host").attachShadow({ mode: "open" });
    root.innerHTML = '<form><button type="button">Send</button></form>';
    fireEvent.click(root.querySelector("button")!, { composed: true });
    expect(submit(root.querySelector("form")!)).toBe(true);
    expect(selection().message).toBe("form_blocked");
  });

  it("danach gehört die Seite wieder sich selbst", () => {
    const before = HTMLFormElement.prototype.submit;
    startForms();
    expect(HTMLFormElement.prototype.submit).not.toBe(before);
    fromStudio(createMessage("ek:git-canvas", { enabled: false }));
    expect(HTMLFormElement.prototype.submit).toBe(before);
    submit(q("#form"));
    expect(sentForms).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["#logo img", "leaves_site"],
    ["#tab-out", "leaves_site"],
    ["#top", "leaves_site"],
    ["#mail", "leaves_site"],
    ["#svg text", "leaves_site"],
    ["#pdf", "download_blocked"],
    ["#dl", "download_blocked"],
  ])("%s → %s, mit Alt+Klick und in `use`", (selector, code) => {
    startForms();
    for (const use of [false, true]) {
      configure({ use });
      post.mockClear();
      expect(fireEvent.click(q(selector), { altKey: !use })).toBe(false);
      expect(selection().message).toBe(code);
    }
  });

  it("ein einfacher Klick auf ein fremdes Logo führt auch nicht weg; Links der Site und `javascript:` bleiben frei", () => {
    startForms();
    expect(fireEvent.click(q("#logo"))).toBe(false);
    expect(selection().message).toBe("leaves_site");
    configure({ use: true });
    for (const free of ["#page", "#script"]) expect(fireEvent.click(q(free))).toBe(true);
  });

  it("vom Code der Seite ausgelöste Wechsel, wo der Browser sie abbrechen lässt (Navigation API)", () => {
    const navigation = new EventTarget();
    Object.defineProperty(window, "navigation", { configurable: true, value: navigation });
    try {
      startForms();
      const go = (url: string, over: object = {}) => {
        const event = Object.assign(new Event("navigate", { cancelable: true }), { destination: { url }, downloadRequest: null, formData: null, ...over });
        navigation.dispatchEvent(event);
        return event.defaultPrevented ? selection().message : null;
      };
      expect(go("https://elsewhere.test/")).toBe("leaves_site");
      expect(go(`${location.origin}/menu`, { downloadRequest: "" })).toBe("download_blocked");
      expect(go(`${location.origin}/send`, { formData: new FormData() })).toBe("form_blocked");
      expect(go(`${location.origin}/about`)).toBeNull();
      fromStudio(createMessage("ek:git-canvas", { enabled: false }));
      expect(go("https://elsewhere.test/")).toBeNull();
    } finally {
      delete (window as { navigation?: unknown }).navigation;
    }
  });
});

describe("Was zu sehen ist, bleibt stehen", () => {
  const scrolled = () => (Element.prototype.scrollIntoView as ReturnType<typeof vi.fn>).mock.calls.length;
  const at = document.elementFromPoint;
  let over: Element | null = null;
  beforeEach(() => {
    over = null;
    document.elementFromPoint = () => over;
  });
  afterEach(() => {
    document.elementFromPoint = at;
  });
  const choose = (selector: string) => {
    start();
    fireEvent.click(q(selector));
    const { id } = selected();
    fromStudio(createMessage("ek:git-select", { id: null }));
    const before = scrolled();
    return () => {
      fromStudio(createMessage("ek:git-select", { id, scroll: true }));
      return scrolled() - before;
    };
  };

  it("ein ganz sichtbares Element wird gewählt, ohne dass die Seite rollt", () => {
    const select = choose("#Bob");
    box(q("#Bob"), 10, 20, 100, 30);
    expect(select()).toBe(0);
  });

  it("gerollt wird, was außerhalb, angeschnitten, im Karussell verdeckt oder hinter dem festen Kopf liegt", () => {
    const select = choose("#Bob");
    box(q("#Bob"), 10, 5000, 100, 30);
    expect(select()).toBe(1);
    box(q("#Bob"), 10, window.innerHeight - 10, 100, 30);
    expect(select()).toBe(2);
    box(q("#Bob"), 200, 20, 100, 30);
    q("ul").style.overflow = "auto";
    box(q("ul"), 0, 0, 150, 60);
    expect(select()).toBe(3);
    q("ul").style.overflow = "";
    q("#hero").style.position = "sticky";
    over = q("h1");
    expect(select()).toBe(4);
  });

  it("Text bearbeiten: der Fokus rollt die Seite nicht", () => {
    start();
    box(q("h1"), 10, 20, 100, 30);
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    fireEvent.click(q("h1"));
    expect(selection().editing).toBe(true);
    expect(focus.mock.calls.length).toBeGreaterThan(0);
    for (const [options] of focus.mock.calls) expect(options).toEqual({ preventScroll: true });
    focus.mockRestore();
  });
});

describe("Zeiger nach einem Umbau", () => {
  const over = (selector: string, clientX: number, clientY: number) => {
    fireEvent.mouseOver(q(selector), { clientX, clientY });
    fireEvent.mouseMove(q(selector), { clientX, clientY });
  };

  it("rutscht ein anderer Eintrag unter den ruhenden Zeiger, wird er nicht umrandet – erst, wenn sich der Zeiger bewegt", () => {
    start();
    fireEvent.click(q("#Bob"));
    over("#Cyd", 50, 60);
    expect(selection().hover).toMatchObject({ label: "Cyd" });
    move(3);
    expect(selection().hover).toBeNull();
    // Der Browser meldet das neue Element unter dem alten Punkt, ohne dass sich etwas bewegt hat.
    fireEvent.mouseOver(q("#Cyd"), { clientX: 50, clientY: 60 });
    expect(selection().hover).toBeNull();
    expect(document.querySelectorAll('[data-ek-git-canvas="hover"]')).toHaveLength(0);
    over("#Ada", 51, 20);
    expect(selection().hover).toMatchObject({ label: "Ada" });
  });

  it("dasselbe, nachdem der Zeiger die Seite verlassen hat", () => {
    start();
    over("#Cyd", 50, 60);
    fireEvent.mouseLeave(document.documentElement);
    expect(selection().hover).toBeNull();
    fireEvent.mouseOver(q("#Ada"), { clientX: 50, clientY: 60 });
    expect(selection().hover).toBeNull();
  });
});

describe("Offene Listen-/Sektions-Änderungen: nichts wirft sie weg", () => {
  const away = (attributes: Record<string, string>) => {
    const link = document.createElement("a");
    for (const [name, value] of Object.entries({ href: "/prices", ...attributes })) link.setAttribute(name, value);
    link.append(document.createElement("i"));
    document.body.append(link);
    return link;
  };
  /** Kommt der Klick beim Link an, folgt ihm der Browser. */
  const followed = (el: HTMLElement, init: MouseEventInit = {}) => {
    const reached = vi.fn();
    const listener = (event: Event) => {
      if (!event.defaultPrevented) reached();
      event.preventDefault();
    };
    el.addEventListener("click", listener);
    fireEvent.click(el, init);
    el.removeEventListener("click", listener);
    return reached.mock.calls.length > 0;
  };

  it.each([["Klick auf ein Logo", {}], ["Cmd+Klick", { metaKey: true }], ["Alt+Klick", { altKey: true }]])("%s: die Seite bleibt, das Studio erfährt warum", (_, init) => {
    start({ stay: true });
    const link = away({});
    expect(followed(link, init)).toBe(false);
    expect(selection().message).toBe("save_first");
    link.remove();
  });

  it("Sprünge in derselben Seite gehen; ohne offene Änderung auch andere Seiten", () => {
    start({ stay: true });
    const jump = away({ href: "#more" });
    expect(followed(jump)).toBe(true);
    jump.remove();
    configure();
    const link = away({});
    expect(followed(link)).toBe(true);
    link.remove();
  });

  it("auch ein Wechsel oder Neuladen durch den Code der Seite (Navigation API)", () => {
    const navigation = new EventTarget();
    Object.defineProperty(window, "navigation", { value: navigation, configurable: true });
    const go = (url: string, over: object = {}) => {
      const event = Object.assign(new Event("navigate", { cancelable: true }), { destination: { url: new URL(url, location.href).href, sameDocument: false, ...over }, downloadRequest: null, formData: null });
      act(() => void navigation.dispatchEvent(event));
      return !event.defaultPrevented;
    };
    start({ stay: true });
    expect(go("/prices")).toBe(false);
    expect(go(location.href)).toBe(false);
    // Im selben Dokument (Router, Anker): das Studio behält die Änderung und sagt es.
    expect(go("/prices", { sameDocument: true })).toBe(true);
    configure();
    expect(go("/prices")).toBe(true);
    cleanup();
    delete (window as unknown as Record<string, unknown>).navigation;
  });
});

describe("Text oder Bild in einem Eintrag: der Eintrag ist mit dabei", () => {
  it("nennt den nächsten Eintrag, seine Lage und die Plätze der Liste", () => {
    start();
    ["Ada", "Bob", "Cyd", "Dan"].forEach((id, i) => box(q(`#${id}`), 10, i * 50, 100, 40));
    fireEvent.click(q("#Cyd h3"));
    expect(selected().kind).toBe("text");
    expect(selection().item).toMatchObject({ kind: "item", label: "Cyd", index: 2, count: 4, direction: "column" });
    expect(selection().item!.tools).toEqual(expect.arrayContaining(["move", "add"]));
    expect(geometry().item).toEqual({ x: 10, y: 100, w: 100, h: 40 });
    expect(geometry().list!.slots).toHaveLength(4);
    move(0, undefined, selection().item!.id);
    expect(names()).toEqual(["Cyd", "Ada", "Bob", "Dan"]);
    fireEvent.click(q("h1"));
    expect(selection().item).toBeUndefined();
    expect(geometry().item).toBeUndefined();
  });

  it("ein neuer Eintrag sagt, dass er noch nicht gespeichert ist – auch sein Text", () => {
    start();
    fireEvent.click(q("#Ada"));
    expect(selected().unsaved).toBeUndefined();
    fromStudio(createMessage("ek:git-action", { id: selected().id, action: "add" }));
    expect(selected()).toMatchObject({ kind: "item", unsaved: true });
    fireEvent.click(q("li[data-ek-git-preview] h3"));
    expect(selected()).toMatchObject({ kind: "text", locked: "unsaved_item", unsaved: true });
  });
});

describe("Wiederholen von Listen und Sektionen (`ek:git-reapply`)", () => {
  const act_ = (action: "add" | "duplicate" | "remove" | "hide") => fromStudio(createMessage("ek:git-action", { id: selected().id, action }));
  const last = () => post.mock.calls.map(([m]) => m).filter((m) => /-(list|section)-op$/.test(m.type)).at(-1);
  const undo = (editId: string) => fromStudio(createMessage("ek:git-revert", { editId }));
  const redo = (editId: string) => (post.mockClear(), fromStudio(createMessage("ek:git-reapply", { editId })));
  const said = () => sent("ek:git-selection").some((message) => message.message === "gone");

  it("verschieben, hinzufügen, duplizieren, entfernen: dieselbe Meldung noch einmal, dieselbe Reihenfolge", () => {
    start();
    const states = [names()];
    const ops: { editId: string }[] = [];
    const step = (run: () => void) => {
      fireEvent.click(q("#Bob"));
      run();
      ops.push(last());
      states.push(Array.from(document.querySelectorAll("li:not([data-ek-git-removed]) h3")).map((el) => el.textContent));
    };
    const shown = () => Array.from(document.querySelectorAll("li:not([data-ek-git-removed]) h3")).map((el) => el.textContent);
    step(() => move(3));
    step(() => act_("add"));
    step(() => act_("duplicate"));
    step(() => act_("remove"));
    // Kopie statt Original: dieselben Namen wie davor.
    expect(new Set(states.map(String)).size).toBe(4);
    for (let i = 3; i >= 0; i--) {
      undo(ops[i]!.editId);
      expect(shown()).toEqual(states[i]);
    }
    for (let i = 0; i < 4; i++) {
      redo(ops[i]!.editId);
      expect(shown()).toEqual(states[i + 1]);
      expect(last()).toEqual(ops[i]);
    }
    undo(ops[3]!.editId);
    expect(shown()).toEqual(states[3]);
  });

  it("eine ausgeblendete Sektion", () => {
    start();
    fireEvent.click(q("#team"));
    act_("hide");
    const op = last();
    undo(op.editId);
    expect(q("#team").hasAttribute("data-ek-git-ghost")).toBe(false);
    redo(op.editId);
    expect(q("#team").hasAttribute("data-ek-git-ghost")).toBe(true);
    expect(last()).toEqual(op);
  });

  it("passt der Stand nicht mehr (andere Änderung, Liste neu aufgebaut), geschieht nichts und die Seite sagt es", () => {
    const view = start();
    fireEvent.click(q("#Ada"));
    move(3);
    const first = last();
    undo(first.editId);
    fireEvent.click(q("#Dan"));
    move(0);
    const second = last();
    redo(first.editId);
    expect(names()).toEqual(["Dan", "Ada", "Bob", "Cyd"]);
    expect(said()).toBe(true);
    undo(second.editId);
    fireEvent.click(q("#Bob"));
    move(0);
    const third = last();
    undo(third.editId);
    q("#Cyd").remove();
    redo(third.editId);
    expect(names()).toEqual(["Ada", "Bob", "Dan"]);
    expect(said()).toBe(true);
    document.querySelector("ul")!.append(document.createElement("i"));
    view.unmount();
  });
});
