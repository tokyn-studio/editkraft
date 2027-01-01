import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { render, cleanup, fireEvent } from "@testing-library/react";
import { createMessage, parseMessage, type EkGitCanvasNode, type EkGitOutlineMessage, type EkGitSelectionMessage } from "@editkraft/schema";
import { EditkraftSourceBridge } from "./bridge";
import { loadBridgeCore } from "./bridge-entry";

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
const selected = () => selection().selected as EkGitCanvasNode;
const outline = () => sent("ek:git-outline").at(-1) as EkGitOutlineMessage;
const action = (name: string, id = selected().id) => fromStudio(createMessage("ek:git-action", { id, action: name as "edit" }));
const q = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const LIST = "src/team.tsx:9:12";

const onButton = vi.fn();

function Page({ bridge = 0, title = "Welcome home" }: { bridge?: number | null; title?: string }) {
  return (
    <main data-ek-section-list="1a2b3c4d;app/page.tsx;4:6,5:6">
      <section data-ek-section="app/page.tsx:4:6" id="hero">
        <h1 data-ek-loc="app/page.tsx:4:30">{title}</h1>
        <p id="intro" data-ek-loc="app/page.tsx:4:60">
          Some intro
        </p>
        <a id="cta" href="/book" data-ek-loc="app/page.tsx:4:90">
          Book now
        </a>
        <img id="photo" data-ek-loc="app/page.tsx:4:99" src="/photo.jpg" alt="A horse" />
        <p id="mixed" data-ek-loc="app/page.tsx:4:120" data-ek-mixed="1">
          © 2026 Acme
        </p>
        <div id="rich" data-ek-loc="app/page.tsx:4:130" data-ek-rich="1" dangerouslySetInnerHTML={{ __html: "Read <em>this</em> carefully" }} />
        <div id="locked" data-ek-loc="app/page.tsx:4:140" data-ek-rich="1" dangerouslySetInnerHTML={{ __html: "<video></video>x" }} />
        <span id="foreign">From a package</span>
        <button id="menu" type="button" onClick={onButton}>
          Menu
        </button>
      </section>
      <section>
        <h2 data-ek-loc="src/team.tsx:7:6">Our team</h2>
        <ul>
          {["Ada", "Bob"].map((name) => (
            <li key={name} id={name} data-ek-list={LIST} data-ek-item="">
              <h3 data-ek-loc="src/team.tsx:10:8">{name}</h3>
            </li>
          ))}
        </ul>
      </section>
      {bridge !== null && <EditkraftSourceBridge key={bridge} studioOrigins={[STUDIO]} />}
    </main>
  );
}

type Options = Partial<Parameters<typeof createMessage<"ek:git-canvas">>[1]>;
function start(options: Options = {}, structure = true) {
  const view = render(<Page />);
  fromStudio(createMessage("ek:git-hello", {}));
  if (structure) fromStudio(createMessage("ek:git-structure", { enabled: true }));
  fromStudio(createMessage("ek:git-canvas", { enabled: true, editOn: "second", ...options }));
  return view;
}

beforeEach(() => {
  post = vi.fn();
  onButton.mockReset();
  fakeParent = { postMessage: post };
  Object.defineProperty(window, "parent", { value: fakeParent, configurable: true });
  window.sessionStorage.clear();
  window.focus = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  delete (document as { execCommand?: unknown }).execCommand;
  delete (window as unknown as Record<string, unknown>).__editkraftGitBridge;
  // Was die Bridge sendet, muss das Studio annehmen können – in jedem Test.
  for (const [message] of post.mock.calls) expect(parseMessage(message), JSON.stringify(message)).not.toBeNull();
  if (realParent) Object.defineProperty(window, "parent", realParent);
  vi.useRealTimers();
});

describe("Canvas: Aushandlung", () => {
  it("meldet die Fähigkeit im ready; ohne ek:git-canvas bleibt alles beim Alten", () => {
    render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    expect(sent("ek:git-ready")[0].features).toContain("canvas");
    fireEvent.mouseOver(q("#cta"));
    expect(q("button[data-ek-git-ui]").style.display).toBe("block");
    fireEvent.click(q("h1"));
    expect(q("h1").hasAttribute("contenteditable")).toBe(true);
    expect(sent("ek:git-selection")).toEqual([]);
    expect(sent("ek:git-outline")).toEqual([]);
  });

  it("eingeschaltet erscheint keine eigene Oberfläche in der Seite – ausgeschaltet kommt sie zurück", () => {
    start();
    fireEvent.mouseOver(q("#cta"));
    fireEvent.mouseOver(q("#Ada h3"));
    for (const ui of Array.from(document.querySelectorAll<HTMLElement>("[data-ek-git-ui=layer] > *"))) {
      expect(ui.style.display).toBe("none");
    }
    fireEvent.click(q("h1"));
    fromStudio(createMessage("ek:git-canvas", { enabled: false }));
    expect(q("[data-ek-git-canvas]")).toBeNull();
    expect(selection()).toMatchObject({ hover: null, selected: null });
    fireEvent.mouseOver(q("#cta"));
    expect(q("button[data-ek-git-ui]").style.display).toBe("block");
  });
});

describe("Canvas: Auswahl", () => {
  it("Hover meldet Art, Name, Rechteck und Vorfahren – und umrandet per Attribut", () => {
    start();
    q("h1").getBoundingClientRect = () => ({ x: 10, y: 20, left: 10, top: 20, width: 300, height: 40 }) as DOMRect;
    fireEvent.mouseOver(q("h1"));
    expect(selection().hover).toMatchObject({
      kind: "text",
      tag: "h1",
      label: "Welcome home",
      rect: { x: 10, y: 20, w: 300, h: 40 },
      locked: null,
      ancestors: [{ kind: "section", label: "Welcome home" }],
    });
    expect(q("h1").getAttribute("data-ek-git-canvas")).toBe("hover");
    fireEvent.mouseLeave(document.documentElement);
    expect(selection().hover).toBeNull();
    expect(q("h1").hasAttribute("data-ek-git-canvas")).toBe(false);
  });

  it("der erste Klick wählt aus und liefert den Text, der zweite bearbeitet", () => {
    start();
    fireEvent.click(q("h1"));
    expect(selected()).toMatchObject({ kind: "text", text: "Welcome home", tools: ["edit", "set_text"] });
    expect(selection().editing).toBe(false);
    expect(q("h1").hasAttribute("contenteditable")).toBe(false);
    fireEvent.click(q("h1"));
    expect(q("h1").hasAttribute("contenteditable")).toBe(true);
    expect(selection()).toMatchObject({ editing: true, selected: { tools: ["done", "cancel", "hold", "set_text"] } });
    q("h1").textContent = "Hello";
    fireEvent.keyDown(q("h1"), { key: "Enter" });
    expect(sent("ek:git-text-edit")[0]).toMatchObject({ oldText: "Welcome home", newText: "Hello", target: selected().id });
    expect(selection()).toMatchObject({ editing: false, selected: { text: "Hello" } });
  });

  it("editOn: click bearbeitet sofort", () => {
    start({ editOn: "click" });
    fireEvent.click(q("h1"));
    expect(selection().editing).toBe(true);
  });

  it("Enter auf der Auswahl bearbeitet; Escape behält den Text, hebt dann die Auswahl auf und geht erst dann ans Studio", () => {
    start();
    fireEvent.click(q("h1"));
    fireEvent.keyDown(document.body, { key: "Enter" });
    expect(selection().editing).toBe(true);
    q("h1").textContent = "Typed";
    fireEvent.keyDown(q("h1"), { key: "Escape" });
    expect(selection()).toMatchObject({ editing: false, selected: { kind: "text", text: "Typed" } });
    expect(sent("ek:git-text-edit")[0]).toMatchObject({ newText: "Typed" });
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(selection().selected).toBeNull();
    expect(sent("ek:git-key")).toEqual([]);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(sent("ek:git-key")).toHaveLength(1);
  });

  it("Link: Klick wählt aus statt zu navigieren, nennt das Ziel; »open« löst ihn aus", () => {
    start();
    const clicks: boolean[] = [];
    q("#cta").addEventListener("click", (event) => {
      clicks.push(event.defaultPrevented);
      event.preventDefault();
    });
    expect(fireEvent.click(q("#cta"))).toBe(false);
    expect(clicks).toEqual([]);
    expect(selected()).toMatchObject({ kind: "text", link: { href: "/book", locked: null, source: { loc: expect.any(String) } }, tools: ["edit", "set_text", "open"] });
    action("open");
    expect(clicks).toEqual([false]);
  });

  it("Bild: Alt-Text mit Grund, »replace« meldet ek:git-image-pick", () => {
    start();
    fireEvent.click(q("#photo"));
    expect(sent("ek:git-image-pick")).toEqual([]);
    expect(selected()).toMatchObject({
      kind: "image",
      label: "A horse",
      tools: ["replace"],
      image: { src: "/photo.jpg", alt: "A horse", altLocked: null },
    });
    action("replace");
    expect(sent("ek:git-image-pick")[0]).toMatchObject({ src: "/photo.jpg" });
  });

  it.each([
    ["#mixed", "assembled", "text"],
    ["#locked", "unsupported_markup", "rich"],
    ["#foreign", "not_annotated", "text"],
  ])("%s ist gesperrt: %s", (selector, locked, kind) => {
    start();
    fireEvent.mouseOver(q(selector));
    expect(q(selector).getAttribute("data-ek-git-canvas")).toBe("locked");
    fireEvent.click(q(selector));
    expect(selected()).toMatchObject({ kind, locked, tools: [] });
    fireEvent.click(q(selector));
    expect(selection().editing).toBe(false);
  });

  it("vom Studio als nicht auffindbar gemeldet → managed_elsewhere", () => {
    start();
    fireEvent.click(q("#intro"));
    fromStudio(createMessage("ek:git-set-text", { id: selected().id, text: "New" }));
    fromStudio(createMessage("ek:git-mark-unresolvable", { editIds: [sent("ek:git-text-edit")[0].editId], reason: "not_found" }));
    expect(q("#intro").textContent!.trim()).toBe("Some intro");
    expect(selected()).toMatchObject({ locked: "managed_elsewhere", tools: [] });
  });

  it("Bedienelemente ohne editierbaren Text funktionieren weiter", () => {
    start();
    fireEvent.click(q("#menu"));
    expect(onButton).toHaveBeenCalledTimes(1);
  });

  it("freie Fläche wählt den Listeneintrag bzw. die Sektion; außerhalb hebt auf", () => {
    start();
    fireEvent.click(q("#Bob"));
    expect(selected()).toMatchObject({ kind: "item", label: "Bob", locked: null, tools: ["move", "up", "duplicate", "remove", "add"] });
    fireEvent.click(q("#hero"));
    expect(selected()).toMatchObject({ kind: "section", label: "Welcome home", tools: ["move", "down", "hide"] });
    fireEvent.click(document.body);
    expect(selection().selected).toBeNull();
  });

  it("das Studio wählt per id aus (Vorfahre, Gliederung) und hebt auf; unbekannte ids melden »gone«", () => {
    start();
    fireEvent.click(q("h1"));
    const section = selected().ancestors[0]!;
    fromStudio(createMessage("ek:git-select", { id: section.id, scroll: true }));
    expect(selected()).toMatchObject({ id: section.id, kind: "section" });
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    fromStudio(createMessage("ek:git-select", { id: null }));
    expect(selection().selected).toBeNull();
    fromStudio(createMessage("ek:git-select", { id: "nope" }));
    expect(selection()).toMatchObject({ selected: null, message: "gone" });
  });

  it("verschwindet das ausgewählte Element, endet die Auswahl", async () => {
    start();
    fireEvent.click(q("h1"));
    q("h1").remove();
    await vi.waitFor(() => expect(selection().selected).toBeNull());
  });
});

describe("Canvas: Text setzen", () => {
  it("unberührter Text: wirkt wie getippt, ohne Fokus, und lässt sich zurücknehmen", () => {
    start();
    fireEvent.click(q("#intro"));
    const before = q("#intro").innerHTML;
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    fromStudio(createMessage("ek:git-set-text", { id: selected().id, text: "A  better\nintro" }));
    expect(focus).not.toHaveBeenCalled();
    focus.mockRestore();
    const [edit] = sent("ek:git-text-edit");
    expect(edit).toMatchObject({ loc: "app/page.tsx:4:60", oldText: "Some intro", newText: "A better intro", target: selected().id });
    expect(selection()).toMatchObject({ editing: false, selected: { text: "A better intro" } });
    fromStudio(createMessage("ek:git-revert", { editId: edit.editId }));
    expect(q("#intro").innerHTML).toBe(before);
    expect(selected().text).toBe("Some intro");
  });

  it("in laufender Sitzung über execCommand (Undo des Browsers bleibt ganz)", () => {
    start();
    const exec = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", { value: exec, configurable: true });
    fireEvent.click(q("h1"));
    fireEvent.click(q("h1"));
    fromStudio(createMessage("ek:git-set-text", { id: selected().id, text: "Hi" }));
    expect(exec).toHaveBeenCalledWith("insertText", false, "Hi");
    expect(selection().editing).toBe(true);
    expect(sent("ek:git-text-edit")).toEqual([]);
  });

  it("leerer Text, gesperrter und formatierter Text bleiben unverändert", () => {
    start();
    fireEvent.click(q("h1"));
    fromStudio(createMessage("ek:git-set-text", { id: selected().id, text: "  " }));
    for (const selector of ["#mixed", "#rich"]) {
      const before = q(selector).innerHTML;
      fireEvent.click(q(selector));
      fromStudio(createMessage("ek:git-set-text", { id: selected().id, text: "x" }));
      expect(q(selector).innerHTML).toBe(before);
    }
    expect(q("h1").textContent).toBe("Welcome home");
    expect(sent("ek:git-text-edit")).toEqual([]);
    expect(sent("ek:git-rich-edit")).toEqual([]);
  });
});

describe("Canvas: formatierter Text", () => {
  const selectWord = () => {
    const range = document.createRange();
    range.setStart(q("#rich").firstChild!, 0);
    range.setEnd(q("#rich").firstChild!, 4);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
  };

  it("Befehle aus dem Studio formatieren; unsichere Links werden gemeldet, nicht gesetzt", () => {
    start();
    fireEvent.click(q("#rich"));
    expect(selected().tools).toEqual(["edit"]);
    action("edit");
    expect(selected().tools).toEqual(["done", "cancel", "hold", "bold", "italic", "link", "list", "clear"]);
    expect(selection().format).toEqual({ bold: false, italic: false, list: false, link: null });
    selectWord();
    fromStudio(createMessage("ek:git-format", { command: "link", value: "javascript:alert(1)" }));
    expect(selection().message).toBe("link_unsafe");
    fromStudio(createMessage("ek:git-format", { command: "link", value: "https://example.com" }));
    expect(selection().format!.link).toBe("https://example.com");
    expect(selection().message).toBeUndefined();
    action("done");
    expect(sent("ek:git-rich-edit")[0]).toMatchObject({ newHtml: '<a href="https://example.com">Read</a> <em>this</em> carefully', target: selected().id });
  });

  it("»hold« hält die Sitzung offen, während ein Feld des Studios den Fokus hat; ein Klick in die Seite übernimmt", () => {
    start();
    fireEvent.click(q("#rich"));
    action("edit");
    action("hold");
    expect(selection().held).toBe(true);
    fireEvent.blur(q("#rich"));
    expect(selection().editing).toBe(true);
    action("resume");
    expect(selection()).toMatchObject({ editing: true, held: false });
    fireEvent.blur(q("#rich"));
    expect(selection().editing).toBe(false);

    action("edit");
    action("hold");
    fireEvent.click(q("h1"));
    expect(selection()).toMatchObject({ editing: false, held: false, selected: { tag: "h1" } });
  });

  it("während einer IME-Komposition werden Befehle abgelehnt", () => {
    start();
    const exec = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", { value: exec, configurable: true });
    fireEvent.click(q("#rich"));
    action("edit");
    exec.mockClear();
    fireEvent.compositionStart(q("#rich"));
    fromStudio(createMessage("ek:git-format", { command: "bold" }));
    expect(exec).not.toHaveBeenCalled();
    expect(selection().message).toBe("composing");
    fireEvent.compositionEnd(q("#rich"));
    fromStudio(createMessage("ek:git-format", { command: "bold" }));
    expect(exec).toHaveBeenCalledWith("bold", false, undefined);
  });
});

describe("Canvas: Listen und Sektionen", () => {
  it("Aktionen melden ihre Operation", () => {
    start();
    fireEvent.click(q("#Bob"));
    action("up");
    expect(sent("ek:git-list-op")[0]).toMatchObject({ op: "move", index: 1, toIndex: 0 });
    expect(selected()).toMatchObject({ label: "Bob", tools: ["move", "down", "duplicate", "remove", "add"] });
    action("duplicate");
    expect(sent("ek:git-list-op")[1]).toMatchObject({ op: "duplicate", index: 0 });
    fireEvent.click(q("#hero"));
    action("hide");
    expect(sent("ek:git-section-op")[0]).toMatchObject({ op: "hide" });
    expect(selected().tools).toContain("show");
    // Nicht angebotene Werkzeuge tun nichts.
    action("up");
    expect(sent("ek:git-section-op")).toHaveLength(1);
  });

  it("Text in einem neuen Eintrag: erst speichern", () => {
    start();
    fireEvent.click(q("#Ada"));
    action("duplicate");
    const copy = document.querySelector("[data-ek-git-preview] h3")!;
    expect(copy.closest("li")!.querySelector("[data-ek-git-canvas]")).toBeNull();
    fireEvent.click(copy);
    expect(selected()).toMatchObject({ kind: "text", locked: "unsaved_item", tools: [] });
  });

  it("ein entfernter Eintrag ist nicht mehr ausgewählt", () => {
    start();
    fireEvent.click(q("#Ada"));
    action("remove");
    expect(sent("ek:git-list-op")[0]).toMatchObject({ op: "remove" });
    expect(selection().selected).toBeNull();
  });

  it("nennt den Grund: nicht eingeschaltet, Auskunft offen, gleich aussehend, Entwickler", () => {
    start({}, false);
    fireEvent.click(q("#Ada"));
    expect(selected()).toMatchObject({ kind: "item", locked: "not_enabled", tools: [] });
    fromStudio(createMessage("ek:git-structure", { enabled: true, checked: true }));
    expect(selected()).toMatchObject({ locked: "checking", tools: [] });
    const { id } = sent("ek:git-lists")[0].lists[0];
    fromStudio(createMessage("ek:git-list-tools", { lists: [{ id, add: false, items: [[], ["move"]] }] }));
    expect(selected()).toMatchObject({ locked: "managed_by_developer", tools: [] });
    fireEvent.click(q("#Bob"));
    expect(selected()).toMatchObject({ locked: null, tools: ["move", "up"] });
  });
});

describe("Canvas: Gliederung", () => {
  it("nennt Sektionen, Überschriften und alles Editierbare – auch Gesperrtes mit Grund", () => {
    start();
    expect(outline().sections).toMatchObject([
      { label: "Welcome home", hidden: false, locked: null, tools: ["move", "down", "hide"] },
      { label: "Our team", hidden: false, tools: ["move", "up"] },
    ]);
    expect(outline().headings.map(({ level, text }) => [level, text])).toEqual([
      [1, "Welcome home"],
      [2, "Our team"],
      [3, "Ada"],
      [3, "Bob"],
    ]);
    expect(outline().headings[1]!.section).toBe(outline().sections[1]!.id);
    expect(outline().elements.map(({ kind, locked }) => [kind, locked])).toEqual([
      ["text", null],
      ["text", null],
      ["text", null],
      ["image", null],
      ["text", "assembled"],
      ["rich", null],
      ["rich", "unsupported_markup"],
      ["text", null],
      ["text", null],
      ["text", null],
    ]);
    expect(outline().truncated).toBe(false);
    post.mockClear();
    fromStudio(createMessage("ek:git-get-outline", {}));
    expect(sent("ek:git-outline")).toHaveLength(1);
  });

  it("ohne Sektions-Annotation: Kinder von <main>, gesperrt", () => {
    render(
      <main>
        <section aria-label="Opening hours">
          <p data-ek-loc="a.tsx:1:1">Mon</p>
        </section>
        <EditkraftSourceBridge studioOrigins={[STUDIO]} />
      </main>,
    );
    fromStudio(createMessage("ek:git-hello", {}));
    fromStudio(createMessage("ek:git-canvas", { enabled: true }));
    expect(outline().sections).toMatchObject([{ label: "Opening hours", locked: "managed_by_developer", tools: [] }]);
  });

  it("reveal markiert alles Editierbare, Gesperrtes mit eigenem Aussehen, und räumt wieder auf", () => {
    start({ reveal: true, outline: { revealLocked: { color: "#111111", width: 1, offset: 3, style: "dashed" } } });
    expect(q("#intro").getAttribute("data-ek-git-reveal")).toBe("");
    expect(q("#mixed").getAttribute("data-ek-git-reveal")).toBe("locked");
    fireEvent.click(q("#mixed"));
    expect(q("#mixed").getAttribute("data-ek-git-canvas")).toBe("selectedLocked");
    const css = Array.from(document.querySelectorAll("style[data-ek-git-ui]")).map((el) => el.textContent).join("");
    expect(css).toContain('[data-ek-git-reveal="locked"]{outline:1px dashed #111111!important');
    expect(css).toContain('[data-ek-git-canvas="selectedLocked"]{outline:2px dashed #6b7280!important');
    fromStudio(createMessage("ek:git-canvas", { enabled: true }));
    expect(q("[data-ek-git-reveal]")).toBeNull();
  });
});

describe("Canvas: Lage", () => {
  it("meldet Bewegung einmal beim Scrollen und die endgültige Lage danach", () => {
    vi.useFakeTimers();
    start();
    let y = 100;
    q("h1").getBoundingClientRect = () => ({ left: 0, top: y, width: 10, height: 10 }) as DOMRect;
    fireEvent.click(q("h1"));
    post.mockClear();
    for (let i = 0; i < 5; i++) {
      y -= 10;
      fireEvent.scroll(window);
      vi.advanceTimersByTime(16);
    }
    expect(sent("ek:git-geometry")).toHaveLength(1);
    expect(sent("ek:git-geometry")[0]).toMatchObject({ moving: true });
    expect(sent("ek:git-geometry")[0].lines).toBeUndefined();
    vi.advanceTimersByTime(150);
    expect(sent("ek:git-geometry").at(-1)).toMatchObject({ moving: false, hover: null, selected: { y: 50 } });
    post.mockClear();
    vi.advanceTimersByTime(500);
    expect(post).not.toHaveBeenCalled();
    // Layout verschiebt sich ohne Scrollen (Bild geladen, Akkordeon).
    y = 300;
    vi.advanceTimersByTime(150);
    expect(sent("ek:git-geometry").at(-1)).toMatchObject({ moving: false, selected: { y: 300 } });
  });

  it("ohne Hover und Auswahl meldet Scrollen nichts", () => {
    start();
    post.mockClear();
    fireEvent.scroll(window);
    expect(post).not.toHaveBeenCalled();
  });
});

describe("Canvas: Aussehen", () => {
  it("übernimmt Farbe und Maße aus der Nachricht", () => {
    start({ outline: { hover: { color: "#ff0000", width: 1, offset: -2, style: "dashed" } } });
    const css = Array.from(document.querySelectorAll("style[data-ek-git-ui]")).map((el) => el.textContent).join("");
    expect(css).toContain('[data-ek-git-canvas="hover"]{outline:1px dashed #ff0000!important;outline-offset:-2px!important}');
  });
});

describe("Canvas: Vorgaben des Entwurfs", () => {
  const plain = (options: Options = {}) => start({ editOn: undefined, ...options });
  const key = (name: string, over: object = {}) => fireEvent.keyDown(document.body, { key: name, ...over });

  it("ein Klick setzt den Cursor – auch in verlinktem Text; Cmd/Strg+Klick folgt dem Link", () => {
    plain();
    const followed = vi.fn((event: Event) => event.preventDefault());
    q("#cta").addEventListener("click", followed);
    fireEvent.click(q("#cta"));
    expect(selection()).toMatchObject({ editing: true, selected: { tag: "a" } });
    expect(followed).not.toHaveBeenCalled();
    fireEvent.click(q("#cta"), { metaKey: true });
    expect(followed).toHaveBeenCalledTimes(1);
  });

  it("Berührung: der erste Tipp wählt aus, der zweite öffnet die Tastatur", () => {
    plain();
    const tap = () => {
      const down = new Event("pointerdown", { bubbles: true });
      Object.defineProperty(down, "pointerType", { value: "touch" });
      fireEvent(q("h1"), down);
      fireEvent.click(q("h1"));
    };
    tap();
    expect(selection().editing).toBe(false);
    tap();
    expect(selection().editing).toBe(true);
  });

  it("ein geleerter Text bekommt seinen Wortlaut zurück – mit Hinweis statt Änderung", () => {
    plain();
    fireEvent.click(q("h1"));
    q("h1").textContent = "";
    fireEvent.keyDown(q("h1"), { key: "Escape" });
    expect(q("h1").textContent).toBe("Welcome home");
    expect(selection()).toMatchObject({ message: "empty_text", selected: { text: "Welcome home" } });
    expect(sent("ek:git-text-edit")).toEqual([]);
    fireEvent.click(q("#rich"));
    q("#rich").innerHTML = "<em></em>";
    fireEvent.input(q("#rich"));
    fireEvent.keyDown(q("#rich"), { key: "Escape" });
    expect(q("#rich").textContent).toBe("Read this carefully");
    expect(sent("ek:git-rich-edit")).toEqual([]);
  });

  it("Vorschau eines Texts ist keine Änderung und verschwindet bei allem, was folgt", () => {
    start();
    const before = q("#intro").innerHTML;
    fireEvent.click(q("#intro"));
    const { id } = selected();
    const preview = (text: string | null) => fromStudio(createMessage("ek:git-preview-text", { id, text }));
    preview("Suggested");
    expect(q("#intro").textContent).toBe("Suggested");
    // Gemeldet wird weiter der echte Text.
    expect(selection()).toMatchObject({ previewing: true, selected: { text: "Some intro" } });
    preview("Another");
    preview(null);
    expect(q("#intro").innerHTML).toBe(before);
    expect(selection().previewing).toBeUndefined();
    preview("Suggested");
    fromStudio(createMessage("ek:git-set-text", { id, text: "Suggested" }));
    expect(sent("ek:git-text-edit")).toHaveLength(1);
    expect(sent("ek:git-text-edit")[0]).toMatchObject({ oldText: "Some intro", newText: "Suggested" });
    preview("Third");
    fireEvent.click(q("h1"));
    expect(q("#intro").textContent).toBe("Suggested");
    fireEvent.click(q("#mixed"));
    fromStudio(createMessage("ek:git-preview-text", { id: selected().id, text: "x" }));
    expect(selection().message).toBe("not_available");
  });

  it("meldet Textzeilen der Auswahl und sichtbare Nachbarn, aber keine aus der Auswahl selbst", () => {
    const box = (x: number, y: number, w: number, h: number) => ({ left: x, top: y, width: w, height: h, right: x + w, bottom: y + h }) as DOMRect;
    const original = Object.getOwnPropertyDescriptor(Range.prototype, "getClientRects");
    Object.defineProperty(Range.prototype, "getClientRects", {
      configurable: true,
      value(this: Range) {
        const text = this.toString();
        // Zwei Zeilen; die erste besteht aus zwei Stücken (formatierter Text).
        if (text.includes("Welcome")) return [box(0, 0, 50, 20), box(50, 1, 30, 18), box(0, 24, 40, 20)];
        if (text.includes("intro")) return [box(0, 60, 90, 20)];
        if (text.includes("Archive") || text.includes("team")) return [box(0, 5000, 90, 20)];
        return [];
      },
    });
    const rects = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return this.id === "menu" ? box(200, 0, 60, 30) : this.id === "photo" ? box(300, 0, 60, 30) : box(0, 0, 500, 500);
    });
    try {
      start();
      fireEvent.click(q("h1"));
      const geometry = sent("ek:git-geometry").at(-1);
      expect(geometry.lines).toEqual([{ x: 0, y: 0, w: 80, h: 20 }, { x: 0, y: 24, w: 40, h: 20 }]);
      expect(geometry.nearby).toContainEqual({ kind: "text", rect: { x: 0, y: 60, w: 90, h: 20 } });
      expect(geometry.nearby).toContainEqual({ kind: "control", rect: { x: 200, y: 0, w: 60, h: 30 } });
      expect(geometry.nearby).toContainEqual({ kind: "image", rect: { x: 300, y: 0, w: 60, h: 30 } });
      expect(geometry.nearby.some(({ rect }: { rect: { y: number } }) => rect.y === 24 || rect.y >= 5000)).toBe(false);
    } finally {
      rects.mockRestore();
      if (original) Object.defineProperty(Range.prototype, "getClientRects", original);
      else delete (Range.prototype as { getClientRects?: unknown }).getClientRects;
    }
  });

  it("nennt die Quelltext-Stelle und die Richtung der Liste", () => {
    start();
    const at = (el: HTMLElement, left: number) => (el.getBoundingClientRect = () => ({ left, top: 0, width: 10, height: 10 }) as DOMRect);
    at(q("#Ada"), 0);
    at(q("#Bob"), 50);
    fireEvent.click(q("#Ada"));
    expect(selected().direction).toBe("row");
    fireEvent.click(q("#Ada h3"));
    expect(selected().loc).toBe("src/team.tsx:10:8");
  });

  it("Tastatur: Nachbar, Elternteil, hinein, bewegen, entfernen", () => {
    start();
    fireEvent.click(q("h1"));
    key("ArrowDown");
    expect(selected()).toMatchObject({ label: "Some intro" });
    key("ArrowUp");
    key("Enter", { shiftKey: true });
    expect(selected()).toMatchObject({ kind: "section", label: "Welcome home" });
    key("Enter");
    expect(selected()).toMatchObject({ kind: "text", label: "Welcome home" });
    fireEvent.click(q("#Bob"));
    key("ArrowUp", { altKey: true });
    expect(sent("ek:git-list-op").at(-1)).toMatchObject({ op: "move", toIndex: 0 });
    key("d", { metaKey: true });
    expect(sent("ek:git-list-op").at(-1)).toMatchObject({ op: "duplicate" });
    fireEvent.click(q("#Ada"));
    key("Delete");
    expect(sent("ek:git-list-op").at(-1)).toMatchObject({ op: "remove" });
  });

  it("Tastenkürzel des Studios werden weitergereicht; Cmd+Z in einer Sitzung gehört dem Browser", () => {
    start();
    for (const [name, over, shortcut] of [
      ["s", { metaKey: true }, "save"],
      ["z", { ctrlKey: true }, "undo"],
      ["Z", { metaKey: true, shiftKey: true }, "redo"],
      ["k", { metaKey: true }, "menu"],
      ["E", { metaKey: true, shiftKey: true }, "reveal"],
    ] as const) {
      expect(key(name, over)).toBe(false);
      expect(sent("ek:git-shortcut").at(-1).shortcut).toBe(shortcut);
    }
    expect(key("c", { metaKey: true })).toBe(true);
    fireEvent.click(q("#rich"));
    action("edit");
    post.mockClear();
    expect(fireEvent.keyDown(q("#rich"), { key: "z", metaKey: true })).toBe(true);
    expect(sent("ek:git-shortcut")).toEqual([]);
    window.getSelection()!.selectAllChildren(q("#rich"));
    fireEvent.keyDown(q("#rich"), { key: "k", metaKey: true });
    expect(sent("ek:git-shortcut").at(-1).shortcut).toBe("link");
  });

  it("Tab geht in die Werkzeuge und hält die Sitzung offen", () => {
    start();
    expect(key("Tab")).toBe(true);
    fireEvent.click(q("h1"));
    action("edit");
    expect(fireEvent.keyDown(q("h1"), { key: "Tab" })).toBe(false);
    expect(sent("ek:git-shortcut").at(-1).shortcut).toBe("tools");
    expect(selection()).toMatchObject({ editing: true, held: true });
  });
});

describe("Canvas: Linkziel und Alt-Text", () => {
  const set = (prop: "href" | "alt", value: string, id = selected().id) => fromStudio(createMessage("ek:git-set-property", { id, prop, value }));
  const edits = () => sent("ek:git-property-edit");
  function add(html: string): HTMLElement {
    const box = document.createElement("div");
    box.innerHTML = html;
    q("#hero").append(box);
    return box;
  }

  it("Linkziel: zeigt es an, meldet die Stelle des Links und lässt sich zurücknehmen – auch in der Mitte einer Folge", () => {
    start();
    fireEvent.click(q("#cta"));
    set("href", " /contact ");
    expect(q("#cta").getAttribute("href")).toBe("/contact");
    expect(selected().link).toEqual({ href: "/contact", locked: null, source: { loc: "app/page.tsx:4:90", pathname: "/", tag: "a", near: "Book now" } });
    expect(edits()).toEqual([
      expect.objectContaining({ prop: "href", loc: "app/page.tsx:4:90", tag: "a", pathname: "/", oldValue: "/book", newValue: "/contact", near: "Book now", target: selected().id }),
    ]);
    set("href", "/team");
    expect(edits()[1]).toMatchObject({ oldValue: "/contact", newValue: "/team" });
    fromStudio(createMessage("ek:git-revert", { editId: edits()[0].editId }));
    expect(q("#cta").getAttribute("href")).toBe("/team");
    fromStudio(createMessage("ek:git-revert", { editId: edits()[1].editId }));
    expect(q("#cta").getAttribute("href")).toBe("/book");
    expect(selected().link!.href).toBe("/book");
  });

  it("nennt die Stelle nur bei der Auswahl und nur ohne Sperre – gleich wie beim Ändern", () => {
    start();
    fireEvent.pointerOver(q("#photo"));
    expect(selection().hover?.image?.source).toBeUndefined();
    fireEvent.click(q("#photo"));
    const { source: altSource } = selected().image!;
    expect(altSource).toEqual({ loc: "app/page.tsx:4:99", pathname: "/", tag: "img", near: "/photo.jpg" });
    set("alt", "X");
    expect(edits()[0]).toMatchObject(altSource!);
    fireEvent.click(add('<a href="/q"><span data-ek-loc="a.tsx:9:9">Q</span></a>').querySelector("span")!);
    expect(selected().link).toEqual({ href: "/q", locked: "not_annotated" });
  });

  it("Karte: der umschließende Link trägt seine eigene Stelle, nicht die des Texts", () => {
    start();
    const box = add('<a data-ek-href="src/card.tsx:3:4" href="/a"><h4 data-ek-loc="src/card.tsx:4:6">Card</h4><p>Body</p></a>');
    fireEvent.click(box.querySelector("h4")!);
    set("href", "https://example.com/?a=1&b=2");
    expect(edits()[0]).toMatchObject({ loc: "src/card.tsx:3:4", tag: "a", near: "Card Body" });
  });

  it("Alt-Text: leer ist erlaubt (dekorativ); fehlt das Attribut, wird es ergänzt und beim Zurücknehmen entfernt", () => {
    start();
    fireEvent.click(q("#photo"));
    set("alt", "  A   brown\nhorse ");
    expect(q("#photo").getAttribute("alt")).toBe("A brown horse");
    expect(edits()[0]).toMatchObject({ prop: "alt", tag: "img", loc: "app/page.tsx:4:99", oldValue: "A horse", newValue: "A brown horse", near: "/photo.jpg" });
    set("alt", "");
    expect(edits()[1]).toMatchObject({ newValue: "" });
    const box = add('<img data-ek-loc="a.tsx:1:1" src="/x.png">');
    const img = box.querySelector("img")!;
    fireEvent.click(img);
    expect(selected().image).toMatchObject({ alt: "", altLocked: null });
    set("alt", " ");
    expect(edits()).toHaveLength(2);
    expect(img.hasAttribute("alt")).toBe(false);
    set("alt", "X");
    expect(edits()[2]).toMatchObject({ prop: "alt", loc: "a.tsx:1:1", oldValue: "", newValue: "X", near: "/x.png" });
    fromStudio(createMessage("ek:git-revert", { editId: edits()[2].editId }));
    expect(img.hasAttribute("alt")).toBe(false);
    fromStudio(createMessage("ek:git-reapply", { editId: edits()[2].editId }));
    expect(img.getAttribute("alt")).toBe("X");
    const unknown = add('<img src="/y.png">').querySelector("img")!;
    fireEvent.click(unknown);
    expect(selected().image).toMatchObject({ altLocked: "not_annotated" });
  });

  it("unsichere Ziele, Ziele ohne Link und gleiche Werte ändern nichts", () => {
    start();
    fireEvent.click(q("#cta"));
    for (const value of ["javascript:alert(1)", " java\nscript:alert(1)", "data:text/html,x", "//evil.test", "contact", ""]) {
      set("href", value);
      expect(selection().message, value).toBe("link_unsafe");
    }
    set("href", "/book");
    set("alt", "x");
    expect(selection().message).toBe("not_available");
    fireEvent.click(q("h1"));
    set("href", "/x");
    expect(selection().message).toBe("not_available");
    set("href", "/x", "n999");
    expect(selection().message).toBe("gone");
    expect(edits()).toEqual([]);
  });

  it("gesperrt: ohne Stelle, im ungespeicherten Eintrag und nach Ablehnung durch das Studio", () => {
    start();
    const box = add('<a href="/a"><h4 data-ek-loc="a.tsx:4:6">Card</h4></a>');
    fireEvent.click(box.querySelector("h4")!);
    expect(selected().link).toEqual({ href: "/a", locked: "not_annotated" });
    fireEvent.click(q("#cta"));
    fromStudio(createMessage("ek:git-set-text", { id: selected().id, text: "Reserve" }));
    set("href", "/contact");
    fromStudio(createMessage("ek:git-mark-unresolvable", { editIds: [edits()[0].editId], reason: "not_found" }));
    expect(q("#cta").getAttribute("href")).toBe("/book");
    // Nur das Ziel ist gesperrt; die offene Textänderung bleibt.
    expect(selected()).toMatchObject({ locked: null, text: "Reserve", link: { href: "/book", locked: "managed_elsewhere" } });
  });

  it("wird der Text abgelehnt, bleibt die Änderung am Ziel bestehen", () => {
    start();
    fireEvent.click(q("#cta"));
    fromStudio(createMessage("ek:git-set-text", { id: selected().id, text: "Reserve" }));
    set("href", "/contact");
    fromStudio(createMessage("ek:git-mark-unresolvable", { editIds: [sent("ek:git-text-edit")[0].editId], reason: "not_found" }));
    expect(q("#cta").textContent).toContain("Book now");
    expect(selected()).toMatchObject({ locked: "managed_elsewhere", link: { href: "/contact", locked: null } });
  });
});

describe("Canvas: getippter Text geht nie verloren", () => {
  /** Tippen wie im Browser: Text ändert sich, `input` folgt. */
  const type = (el: HTMLElement, text: string) => {
    el.textContent = text;
    fireEvent.input(el);
  };
  const texts = () => sent("ek:git-text-edit").map((edit) => edit.newText);

  it.each([
    ["Klick in den Text", () => fireEvent.click(q("h1"))],
    ["Fokus im Text", () => fireEvent.focusIn(q("h1"))],
    ["Weitertippen, ohne dass das Studio den Fokus nahm", () => type(q("h1"), "New!")],
  ])("gehalten und zurück per %s → der nächste Fokusverlust übernimmt", (_name, back) => {
    start({ editOn: "click" });
    fireEvent.click(q("h1"));
    type(q("h1"), "New");
    fireEvent.keyDown(q("h1"), { key: "Tab" });
    expect(selection().held).toBe(true);
    fireEvent.blur(q("h1"));
    expect(texts()).toEqual([]);
    back();
    expect(selection()).toMatchObject({ editing: true, held: false });
    fireEvent.blur(q("h1"));
    expect(texts()).toHaveLength(1);
  });

  it.each(["beforeunload", "pagehide"])("die Seite wird verlassen (%s): auch eine gehaltene Sitzung wird übernommen", (event) => {
    start({ editOn: "click" });
    fireEvent.click(q("h1"));
    type(q("h1"), "New");
    action("hold");
    window.dispatchEvent(new Event(event));
    expect(texts()).toEqual(["New"]);
  });

  it("die Bridge verschwindet: Text übernommen, Auswahl geleert", () => {
    const { rerender } = start({ editOn: "click" });
    fireEvent.click(q("h1"));
    type(q("h1"), "New");
    rerender(<Page bridge={null} />);
    expect(texts()).toEqual(["New"]);
    expect(selection()).toMatchObject({ selected: null, editing: false });
    expect(document.querySelector("[contenteditable]")).toBeNull();
  });

  it("formatierter Text ebenso", () => {
    const { rerender } = start({ editOn: "click" });
    fireEvent.click(q("#rich"));
    q("#rich").append("!");
    fireEvent.input(q("#rich"));
    rerender(<Page bridge={null} />);
    expect(sent("ek:git-rich-edit")).toMatchObject([{ newHtml: "Read <em>this</em> carefully!" }]);
  });

  it("Seitenwechsel im Router: gemeldet mit dem Pfad, auf dem getippt wurde", () => {
    const { rerender } = start({ editOn: "click" });
    const before = window.location.pathname;
    fireEvent.click(q("h1"));
    type(q("h1"), "New");
    window.history.pushState({}, "", "/two");
    try {
      // Die neue Seite schreibt ihren Text in dasselbe Element.
      rerender(<Page title="Second page" bridge={1} />);
      expect(sent("ek:git-text-edit")).toMatchObject([{ pathname: before, oldText: "Welcome home", newText: "New" }]);
      expect(q("h1").textContent).toBe("Second page");
    } finally {
      window.history.pushState({}, "", before);
    }
  });
});

describe("Canvas: neue Bridge in derselben Seite", () => {
  it("meldet sich von selbst, mit eigener Kennung; alte ids treffen nichts mehr", () => {
    const { rerender } = start();
    const [first] = sent("ek:git-ready");
    fireEvent.click(q("#intro"));
    const old = selected().id;
    rerender(<Page bridge={1} />);
    const ready = sent("ek:git-ready");
    expect(ready).toHaveLength(2);
    expect(ready[1]).toMatchObject({ features: expect.arrayContaining(["canvas"]), pathname: first.pathname });
    expect(ready[1].instance).not.toBe(first.instance);
    fromStudio(createMessage("ek:git-hello", {}));
    expect(sent("ek:git-ready")).toHaveLength(2);

    fromStudio(createMessage("ek:git-canvas", { enabled: true }));
    expect(outline().elements.map((element) => element.id)).not.toContain(old);
    fromStudio(createMessage("ek:git-set-text", { id: old, text: "Elsewhere" }));
    expect(selection().message).toBe("gone");
    expect(sent("ek:git-text-edit")).toEqual([]);
  });

  it("auch ohne sessionStorage (im fremden iframe oft gesperrt)", () => {
    const { rerender } = start();
    window.sessionStorage.clear();
    rerender(<Page bridge={1} />);
    expect(sent("ek:git-ready")).toHaveLength(2);
  });

  it("nimmt Änderungen der vorigen Bridge zurück", () => {
    const { rerender } = start();
    fireEvent.click(q("h1"));
    fromStudio(createMessage("ek:git-set-text", { id: selected().id, text: "New" }));
    rerender(<Page bridge={1} />);
    fromStudio(createMessage("ek:git-revert", { editId: sent("ek:git-text-edit")[0].editId }));
    expect(q("h1").textContent).toBe("Welcome home");
  });
});

describe("Canvas: Felder in einem Shadow Root", () => {
  it("Tasten und Klicks darin gehören der Seite", () => {
    start();
    const host = document.createElement("div");
    q("#Ada").append(host);
    host.attachShadow({ mode: "open" }).innerHTML = "<input>";
    const input = host.shadowRoot!.querySelector("input")!;
    fireEvent.click(q("#Ada"));
    expect(selected().kind).toBe("item");
    const press = new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, composed: true, cancelable: true });
    act(() => void input.dispatchEvent(press));
    expect(press.defaultPrevented).toBe(false);
    expect(sent("ek:git-list-op")).toEqual([]);
    fireEvent.click(q("#intro"));
    const click = new MouseEvent("click", { bubbles: true, composed: true, cancelable: true });
    act(() => void input.dispatchEvent(click));
    expect(click.defaultPrevented).toBe(false);
  });
});

describe("Canvas: Vorschau und React", () => {
  it("ein Update der Seite während der Vorschau bleibt stehen", () => {
    const { rerender } = start({ editOn: "click" });
    fireEvent.click(q("h1"));
    fireEvent.keyDown(q("h1"), { key: "Escape" });
    fromStudio(createMessage("ek:git-preview-text", { id: selected().id, text: "Suggested" }));
    rerender(<Page title="Fresh" />);
    expect(q("h1").textContent).toBe("Fresh");
    fireEvent.click(q("#intro"));
    expect(q("h1").textContent).toBe("Fresh");
    // React kann das Element weiter aktualisieren.
    rerender(<Page title="Fresher" />);
    expect(q("h1").textContent).toBe("Fresher");
  });
});

describe("ohne Canvas (altes Studio)", () => {
  it("eine mit der Maus gezogene Markierung fällt beim Bearbeiten wie bisher zum Cursor zusammen", () => {
    render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    const text = q("#rich").firstChild!;
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 4);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    fireEvent.click(q("#rich"));
    expect(window.getSelection()!.isCollapsed).toBe(true);
  });
});

describe("Zurückgenommenes wieder herstellen (ek:git-reapply)", () => {
  const revert = (editId: string) => fromStudio(createMessage("ek:git-revert", { editId }));
  const reapply = (editId: string) => fromStudio(createMessage("ek:git-reapply", { editId }));

  it("Text, Folge von Texten, formatierter Text, Linkziel – mit denselben editIds und ohne neue Meldung", () => {
    start();
    fireEvent.click(q("#cta"));
    const { id } = selected();
    fromStudio(createMessage("ek:git-set-text", { id, text: "One" }));
    fromStudio(createMessage("ek:git-set-text", { id, text: "Two" }));
    fromStudio(createMessage("ek:git-set-property", { id, prop: "href", value: "/contact" }));
    fireEvent.click(q("#rich"));
    action("edit");
    q("#rich").append("!");
    fireEvent.input(q("#rich"));
    action("done");
    const ids = [...sent("ek:git-text-edit"), ...sent("ek:git-property-edit"), ...sent("ek:git-rich-edit")].map((edit) => edit.editId);
    expect(ids).toHaveLength(4);
    const look = () => [q("#cta").textContent, q("#cta").getAttribute("href"), q("#rich").innerHTML];
    for (const editId of [...ids].reverse()) revert(editId);
    expect(look()).toEqual(["Book now", "/book", "Read <em>this</em> carefully"]);
    for (const editId of ids) reapply(editId);
    expect(look()).toEqual(["Two", "/contact", "Read <em>this</em> carefully!"]);
    expect(sent("ek:git-text-edit")).toHaveLength(2);
    // Und noch einmal zurück: nichts ging verloren.
    for (const editId of [...ids].reverse()) revert(editId);
    expect(look()).toEqual(["Book now", "/book", "Read <em>this</em> carefully"]);
  });

  it("zeigt das Element inzwischen etwas anderes oder ist es weg, bleibt alles, wie es ist – mit Hinweis", () => {
    const { rerender } = start();
    fireEvent.click(q("h1"));
    fromStudio(createMessage("ek:git-set-text", { id: selected().id, text: "One" }));
    const { editId } = sent("ek:git-text-edit")[0];
    revert(editId);
    rerender(<Page title="Fresh" />);
    reapply(editId);
    expect(q("h1").textContent).toBe("Fresh");
    expect(sent("ek:git-selection").filter((message) => message.message === "gone")).toHaveLength(1);
    reapply("unknown");
    expect(q("h1").textContent).toBe("Fresh");
  });
});
