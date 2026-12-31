import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { render, cleanup, fireEvent } from "@testing-library/react";
import { createMessage, parseMessage } from "@editkraft/schema";
import { EditkraftSourceBridge } from "./client";
import { loadBridgeCore } from "./bridge-entry";
import { textAnomaly } from "./bridge-core";

// Ableitung von altem und neuem Text bei Klartext-Edits: nur aus der DOM-Struktur
// (Textknoten + <br>), zerlegter Text (Hüllen pro Zeichen/Wort), Umbrüche in
// einzeiligen Elementen, Plausibilitätsprüfung vor dem Senden – und `ek:git-key`.
// Was am Layout hängt (Flex-Kinder, `display` aus Stylesheets), prüft zusätzlich
// der Headless-Chrome-Lauf (siehe docs/GIT-MODE.md, "Text derivation").

beforeAll(async () => {
  await loadBridgeCore();
});

const STUDIO = "https://studio.editkraft.test";
const NOTICE = "Couldn't read this text. Please try again.";
const realParent = Object.getOwnPropertyDescriptor(window, "parent");
const realExec = Object.getOwnPropertyDescriptor(document, "execCommand");

let post: ReturnType<typeof vi.fn>;
let fakeParent: { postMessage: ReturnType<typeof vi.fn> };

function fromStudio(message: unknown) {
  const event = new MessageEvent("message", { data: message, origin: STUDIO });
  Object.defineProperty(event, "source", { value: fakeParent });
  act(() => {
    window.dispatchEvent(event);
  });
}

function sent(type: string) {
  return post.mock.calls.map((call) => call[0]).filter((message) => message.type === type);
}

const Icon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16">
    <title>Phone icon</title>
    <path d="M0 0h24v24H0z" />
  </svg>
);

/** Pro Zeichen verpackt, wie es Split-Text-Bibliotheken zur Laufzeit tun. */
function splitChars(el: HTMLElement, tag = "span") {
  const text = el.textContent ?? "";
  el.replaceChildren(
    ...Array.from(text).map((char) => {
      const wrapper = document.createElement(tag);
      wrapper.textContent = char === " " ? "\u00a0" : char;
      return wrapper;
    }),
  );
}

function Page() {
  return (
    <main>
      <h1 id="title" data-ek-loc="app/page.tsx:1:0">Hello world</h1>
      <h2 id="chars" data-ek-loc="app/page.tsx:2:0">Split heading</h2>
      <h2 id="words" data-ek-loc="app/page.tsx:3:0">
        <span className="word">Hello</span> <span className="word">brave</span> <span className="word">world</span>
      </h2>
      <h2 id="nested" data-ek-loc="app/page.tsx:4:0">
        <span><span>H</span><span>i</span></span> <span><span>y</span><span>o</span><span>u</span></span>
      </h2>
      <h2 id="lines" data-ek-loc="app/page.tsx:5:0">
        <div>Line one</div>
        <div>Line two</div>
      </h2>
      <p id="formatted" data-ek-loc="app/page.tsx:6:0">
        Plain <strong>bold</strong> part
      </p>
      <p id="annotated" data-ek-loc="app/page.tsx:7:0">
        <span data-ek-loc="app/page.tsx:7:4">Own</span> <span data-ek-loc="app/page.tsx:7:30">source</span>
      </p>
      <p id="multi" data-ek-loc="app/page.tsx:8:0">
        Line one
        <br />
        Line two
      </p>
      <a id="phone" href="tel:+49123" data-ek-loc="app/page.tsx:9:0">
        <Icon />
        Contact us
      </a>
      <a id="iconsplit" href="/x" data-ek-loc="app/page.tsx:10:0">
        <Icon />
        <span>Go</span> <span>on</span>
      </a>
      <div
        id="rich"
        data-ek-loc="app/page.tsx:11:0"
        data-ek-rich="1"
        dangerouslySetInnerHTML={{ __html: "Rich <strong>text</strong>" }}
      />
      <EditkraftSourceBridge studioOrigins={[STUDIO]} />
    </main>
  );
}

function setup() {
  Object.defineProperty(window, "parent", { value: fakeParent, configurable: true });
  const { container, unmount } = render(<Page />);
  // Zur Laufzeit zerlegt (nicht von React gerendert).
  splitChars(container.querySelector("#chars")!);
  fromStudio(createMessage("ek:git-hello", {}));
  post.mockClear();
  const $ = (id: string) => container.querySelector(`#${id}`) as HTMLElement;
  const notice = () => {
    const el = document.querySelector("[data-ek-git-ui][role='status']") as HTMLElement;
    return el.style.display === "none" ? null : el.textContent;
  };
  return { container, unmount, $, notice };
}

function altClick(el: HTMLElement) {
  const stop = (event: Event) => event.preventDefault();
  el.addEventListener("click", stop);
  el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, altKey: true }));
  el.removeEventListener("click", stop);
}

const wrapOf = (el: HTMLElement) => el.querySelector("[data-ek-git-wrap]") as HTMLElement | null;

function key(el: Element, init: KeyboardEventInit) {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  el.dispatchEvent(event);
  return event;
}

function beforeInput(el: Element, inputType: string, data: string | null = null) {
  const event = new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType, data });
  el.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  post = vi.fn();
  fakeParent = { postMessage: post };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.sessionStorage.clear();
  delete (window as unknown as Record<string, unknown>).__editkraftGitBridge;
  if (realParent) Object.defineProperty(window, "parent", realParent);
  if (realExec) Object.defineProperty(document, "execCommand", realExec);
  else delete (document as unknown as Record<string, unknown>).execCommand;
});

describe("textAnomaly (dieselbe Regel wie im Studio)", () => {
  it("mehr als zwei Zeilenumbrüche am Stück, die der alte Text nicht hatte", () => {
    expect(textAnomaly("Hello", "Hello".split("").join("\n".repeat(150)))).toBe(true);
    expect(textAnomaly("Hello", "He\n\n\nllo")).toBe(true);
    expect(textAnomaly("Hello", "He\n\nllo")).toBe(false);
    expect(textAnomaly("Hello", "He\r\n\r\n\r\nllo")).toBe(true);
    // Leerraum am Rand zählt nicht (Einrückung im Markup).
    expect(textAnomaly("Hello", "\n\n\n\n  Hello there\n\n\n\n")).toBe(false);
    // Hatte der alte Text dieselbe Eigenschaft, ist sie Inhalt der Seite.
    expect(textAnomaly("A\n\n\n\nB", "A\n\n\n\nC")).toBe(false);
  });

  it("Leerraum-Anteil explodiert (»H e l l o w o r l d«)", () => {
    expect(textAnomaly("Hello world", "H e l l o w o r l d")).toBe(true);
    expect(textAnomaly("Hello world", "Hello new world")).toBe(false);
    expect(textAnomaly("A – B", "A – B – C")).toBe(false);
    expect(textAnomaly("S A L E S A L E", "S A L E N O W O N")).toBe(false);
    // Einrückung im rohen Text ist kein Leerraum-Anteil: gezählt wird der gemeldete Text.
    expect(textAnomaly("Hello world", "Hello\n            world again")).toBe(false);
  });

  it("jedes Zeichen einzeln zählt nur, wenn fremde Elemente im Text stehen", () => {
    expect(textAnomaly("Hello", "H e l l o", true)).toBe(true);
    expect(textAnomaly("Hello", "H e l l o", false)).toBe(false);
    expect(textAnomaly("A B C", "A B D", true)).toBe(false);
    expect(textAnomaly("Hello", "a b", true)).toBe(false);
  });
});

describe("Klartext-Edit: alter und neuer Text aus der DOM-Struktur", () => {
  it("Browser-Zeilen (<div>) werden zu Leerzeichen und im DOM durch den gemeldeten Text ersetzt", () => {
    const { $ } = setup();
    const h1 = $("title");
    fireEvent.click(h1);
    h1.innerHTML = "First<div>Second</div><div>Third</div>";
    fireEvent.blur(h1);
    const [edit] = sent("ek:git-text-edit");
    expect(edit).toMatchObject({ oldText: "Hello world", newText: "First Second Third" });
    expect(h1.innerHTML).toBe("First Second Third");
  });

  it("Inline-Elemente trennen nie – auch nicht mit display:block (Flex-Kind, Animations-Hülle)", () => {
    const { $ } = setup();
    const h1 = $("title");
    fireEvent.click(h1);
    h1.replaceChildren(
      ...Array.from("New title").map((char) => {
        const span = document.createElement("span");
        span.style.display = "block";
        span.textContent = char;
        return span;
      }),
    );
    fireEvent.blur(h1);
    expect(sent("ek:git-text-edit")[0].newText).toBe("New title");
    expect(h1.innerHTML).toBe("New title");
  });

  it("zerlegt eine Bibliothek den Text während des Edits in Block-Elemente, wird nichts gemeldet", () => {
    const { $, notice } = setup();
    for (const text of ["Animated title", "Hello"]) {
      const h1 = $("title");
      const original = Array.from(h1.childNodes);
      fireEvent.click(h1);
      h1.textContent = text;
      splitChars(h1, "div");
      fireEvent.blur(h1);
      expect(sent("ek:git-text-edit")).toEqual([]);
      // Zurück auf die Originalknoten, mit Hinweis.
      expect(Array.from(h1.childNodes)).toEqual(original);
      expect(h1.textContent).toBe("Hello world");
      expect(notice()).toBe(NOTICE);
    }
  });

  it("Icon-Link: hunderte Zeilenumbrüche zwischen den Zeichen werden nicht gemeldet", () => {
    const { $, notice } = setup();
    const link = $("phone");
    const original = Array.from(link.childNodes);
    altClick(link);
    const wrap = wrapOf(link)!;
    expect(wrap.getAttribute("contenteditable")).toBe("plaintext-only");
    wrap.replaceChildren(
      ...Array.from("Hello").flatMap((char) => [
        document.createTextNode(char),
        ...Array.from({ length: 150 }, () => document.createElement("br")),
      ]),
    );
    fireEvent.blur(wrap);
    expect(sent("ek:git-text-edit")).toEqual([]);
    expect(wrapOf(link)).toBeNull();
    expect(Array.from(link.childNodes)).toEqual(original);
    expect(link.querySelector("svg")).not.toBeNull();
    expect(notice()).toBe(NOTICE);
  });

  it("Icon-Link: Umbrüche im Textknoten (plaintext-only) werden zu Leerzeichen", () => {
    const { $, notice } = setup();
    const link = $("phone");
    altClick(link);
    const wrap = wrapOf(link)!;
    wrap.textContent = "Call\nus\n\nnow";
    fireEvent.blur(wrap);
    expect(sent("ek:git-text-edit")[0]).toMatchObject({ oldText: "Contact us", newText: "Call us now", tag: "a" });
    expect(notice()).toBeNull();
  });

  it("der Hinweis verschwindet von selbst und beim nächsten Edit", () => {
    vi.useFakeTimers();
    const { $, notice } = setup();
    const h1 = $("title");
    fireEvent.click(h1);
    h1.textContent = "Animated title";
    splitChars(h1, "div");
    fireEvent.blur(h1);
    expect(notice()).toBe(NOTICE);
    vi.advanceTimersByTime(6000);
    expect(notice()).toBeNull();
    fireEvent.click(h1);
    h1.textContent = "Animated title";
    splitChars(h1, "div");
    fireEvent.blur(h1);
    expect(notice()).toBe(NOTICE);
    fireEvent.click(h1);
    expect(notice()).toBeNull();
  });
});

describe("Zerlegter Text (Hüllen pro Zeichen/Wort)", () => {
  it("pro Zeichen verpackt: editierbar über einen flachen Textknoten, &nbsp; wird Leerzeichen", () => {
    const { $ } = setup();
    const h2 = $("chars");
    const original = Array.from(h2.childNodes);
    expect(original).toHaveLength(13);
    fireEvent.click(h2);
    expect(h2.getAttribute("contenteditable")).toBe("plaintext-only");
    expect(h2.childNodes).toHaveLength(1);
    expect(h2.firstChild!.nodeType).toBe(Node.TEXT_NODE);
    expect(h2.textContent).toBe("Split heading");
    // Escape: exakt die ursprünglichen Hüllen, unverändert.
    key(h2, { key: "Escape" });
    expect(Array.from(h2.childNodes)).toEqual(original);
    expect(h2.textContent).toBe("Split\u00a0heading");
    expect(sent("ek:git-text-edit")).toEqual([]);

    fireEvent.click(h2);
    h2.firstChild!.textContent = "New heading";
    key(h2, { key: "Enter" });
    const [edit] = sent("ek:git-text-edit");
    expect(edit).toMatchObject({ oldText: "Split heading", newText: "New heading", tag: "h2" });
    expect(parseMessage(edit)).toEqual(edit);
    expect(h2.innerHTML).toBe("New heading");

    // Folge-Edit des nun flachen Texts, dann beide zurück: wieder die Hüllen.
    fireEvent.click(h2);
    h2.firstChild!.textContent = "Newer heading";
    key(h2, { key: "Enter" });
    const second = sent("ek:git-text-edit")[1];
    expect(second).toMatchObject({ oldText: "New heading", newText: "Newer heading" });
    fromStudio(createMessage("ek:git-revert", { editId: edit.editId }));
    fromStudio(createMessage("ek:git-revert", { editId: second.editId }));
    expect(Array.from(h2.childNodes)).toEqual(original);
  });

  it("pro Wort verpackt und verschachtelt (Wort > Zeichen): Text ist die Verkettung", () => {
    const { $ } = setup();
    for (const [id, oldText] of [["words", "Hello brave world"], ["nested", "Hi you"]] as const) {
      const el = $(id);
      fireEvent.click(el);
      expect(el.getAttribute("contenteditable")).toBe("plaintext-only");
      expect(el.querySelector("span")).toBeNull();
      expect(el.textContent).toBe(oldText);
      el.firstChild!.textContent = `${oldText}!`;
      key(el, { key: "Enter" });
      expect(sent("ek:git-text-edit").at(-1)).toMatchObject({ oldText, newText: `${oldText}!` });
    }
  });

  it("zerlegter Text neben einem Icon: flacher Text im Wrapper, Icon bleibt", () => {
    const { $ } = setup();
    const link = $("iconsplit");
    const original = Array.from(link.childNodes);
    altClick(link);
    const wrap = wrapOf(link)!;
    expect(wrap.textContent).toBe("Go on");
    expect(wrap.querySelector("span")).toBeNull();
    expect(link.firstElementChild!.localName).toBe("svg");
    key(wrap, { key: "Escape" });
    expect(Array.from(link.childNodes)).toEqual(original);
    altClick(link);
    wrapOf(link)!.textContent = "Go further";
    key(wrapOf(link)!, { key: "Enter" });
    expect(sent("ek:git-text-edit")[0]).toMatchObject({ oldText: "Go on", newText: "Go further" });
    expect(link.querySelector("svg")).not.toBeNull();
    expect(wrapOf(link)).toBeNull();
  });

  it("nicht editierbar: Zeilen-Hüllen (Block), Formatierung, annotierte Kinder", () => {
    const { $ } = setup();
    for (const id of ["lines", "formatted", "annotated"]) {
      const el = $(id);
      fireEvent.click(el);
      expect(el.hasAttribute("contenteditable")).toBe(false);
    }
    // Das annotierte Kind selbst bleibt editierbar.
    const own = $("annotated").querySelector("span")!;
    fireEvent.click(own);
    expect(own.getAttribute("contenteditable")).toBe("plaintext-only");
  });

  it("occurrence/context zählen zerlegte Elemente mit ihrem verketteten Text", () => {
    const { $ } = setup();
    const h1 = $("title");
    fireEvent.click(h1);
    h1.textContent = "Changed";
    key(h1, { key: "Enter" });
    expect(sent("ek:git-text-edit")[0].context).toEqual({ before: null, after: "Split heading" });
  });
});

describe("Einzeilige Elemente: keine Umbrüche", () => {
  it("Shift+Enter wird in Elementen ohne <br> unterdrückt, mit <br> bleibt es beim Browser", () => {
    const { $ } = setup();
    const h1 = $("title");
    fireEvent.click(h1);
    expect(key(h1, { key: "Enter", shiftKey: true }).defaultPrevented).toBe(true);
    // Der Edit läuft weiter.
    expect(h1.getAttribute("contenteditable")).toBe("plaintext-only");
    key(h1, { key: "Escape" });

    const multi = $("multi");
    fireEvent.click(multi);
    expect(key(multi, { key: "Enter", shiftKey: true }).defaultPrevented).toBe(false);
    expect(multi.getAttribute("contenteditable")).toBe("plaintext-only");
  });

  it("beforeinput: Absatz/Zeilenumbruch werden abgelehnt (virtuelle Tastatur, IME, Automatisierung)", () => {
    const { $ } = setup();
    const h1 = $("title");
    fireEvent.click(h1);
    expect(beforeInput(h1, "insertParagraph").defaultPrevented).toBe(true);
    expect(beforeInput(h1, "insertLineBreak").defaultPrevented).toBe(true);
    expect(beforeInput(h1, "insertText", "a").defaultPrevented).toBe(false);
    expect(beforeInput(h1, "deleteContentBackward").defaultPrevented).toBe(false);
    key(h1, { key: "Escape" });

    const multi = $("multi");
    fireEvent.click(multi);
    expect(beforeInput(multi, "insertLineBreak").defaultPrevented).toBe(false);
    expect(beforeInput(multi, "insertParagraph").defaultPrevented).toBe(true);
  });

  it("Text mit Umbrüchen (Einfügen, Drop, insertText) kommt als eine Zeile an", () => {
    const exec = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", { value: exec, configurable: true });
    const { $ } = setup();
    const h1 = $("title");
    fireEvent.click(h1);

    const event = beforeInput(h1, "insertText", "H\ne\nl\nl\no");
    expect(event.defaultPrevented).toBe(true);
    expect(exec).toHaveBeenLastCalledWith("insertText", false, "H e l l o");

    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", {
      value: { getData: (type: string) => (type === "text/plain" ? "One\r\n\r\n\r\nTwo\tThree" : "<b>x</b>") },
    });
    h1.dispatchEvent(paste);
    expect(paste.defaultPrevented).toBe(true);
    expect(exec).toHaveBeenLastCalledWith("insertText", false, "One Two Three");

    // Leere Zwischenablage: nichts einfügen (auch nicht die Auswahl löschen).
    exec.mockClear();
    const empty = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(empty, "clipboardData", { value: { getData: () => "" } });
    h1.dispatchEvent(empty);
    expect(empty.defaultPrevented).toBe(true);
    expect(exec).not.toHaveBeenCalled();

    const drop = new Event("drop", { bubbles: true, cancelable: true });
    h1.dispatchEvent(drop);
    expect(drop.defaultPrevented).toBe(true);
  });
});

describe("ek:git-key", () => {
  it("Escape außerhalb eines Edits wird gemeldet – die Seite behält die Taste", () => {
    setup();
    const event = key(document.body, { key: "Escape" });
    const [message] = sent("ek:git-key");
    expect(message).toEqual(createMessage("ek:git-key", { key: "Escape" }));
    expect(parseMessage(message)).toEqual(message);
    expect(event.defaultPrevented).toBe(false);
    expect(post.mock.calls[0]![1]).toBe(STUDIO);
    // Andere Tasten, Auto-Repeat und IME-Kompositionen nicht.
    key(document.body, { key: "Enter" });
    key(document.body, { key: "Escape", repeat: true });
    key(document.body, { key: "Escape", isComposing: true });
    expect(sent("ek:git-key")).toHaveLength(1);
  });

  it("während eines Text-Edits bricht Escape nur den Edit ab", () => {
    const { $ } = setup();
    const h1 = $("title");
    fireEvent.click(h1);
    h1.textContent = "Changed";
    key(h1, { key: "Escape" });
    expect(h1.hasAttribute("contenteditable")).toBe(false);
    expect(h1.textContent).toBe("Hello world");
    expect(sent("ek:git-key")).toEqual([]);
    expect(sent("ek:git-text-edit")).toEqual([]);
    // Danach, ohne Edit: wird gemeldet.
    key(h1, { key: "Escape" });
    expect(sent("ek:git-key")).toHaveLength(1);
  });

  it("während eines formatierten Edits (auch aus der Toolbar) nicht", () => {
    const { $ } = setup();
    const richEl = $("rich");
    fireEvent.click(richEl);
    expect(richEl.getAttribute("contenteditable")).toBe("true");
    const toolbar = document.querySelector("[data-ek-git-ui][role='toolbar']")!;
    key(toolbar.querySelector("button")!, { key: "Escape" });
    expect(sent("ek:git-key")).toEqual([]);
    key(richEl, { key: "Escape" });
    expect(richEl.hasAttribute("contenteditable")).toBe(false);
    expect(sent("ek:git-key")).toEqual([]);
  });

  it("vor dem Handshake und nach dem Unmount wird nichts gemeldet", () => {
    Object.defineProperty(window, "parent", { value: fakeParent, configurable: true });
    const { unmount } = render(<Page />);
    key(document.body, { key: "Escape" });
    expect(post).not.toHaveBeenCalled();
    fromStudio(createMessage("ek:git-hello", {}));
    post.mockClear();
    unmount();
    key(document.body, { key: "Escape" });
    expect(post).not.toHaveBeenCalled();
  });
});
