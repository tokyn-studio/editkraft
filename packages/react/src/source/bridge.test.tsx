import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { render, cleanup, fireEvent } from "@testing-library/react";
import { createMessage } from "@editkraft/schema";
import { EditkraftSourceBridge } from "./bridge";

const STUDIO = "https://studio.editkraft.test";
const realParent = Object.getOwnPropertyDescriptor(window, "parent");

let post: ReturnType<typeof vi.fn>;
let fakeParent: { postMessage: ReturnType<typeof vi.fn> };

/** Simuliert "Seite läuft im iframe": window.parent ist ein fremdes Fenster. */
function embed() {
  Object.defineProperty(window, "parent", { value: fakeParent, configurable: true });
}

function fromStudio(message: unknown, origin = STUDIO, source: unknown = fakeParent) {
  const event = new MessageEvent("message", { data: message, origin });
  Object.defineProperty(event, "source", { value: source });
  act(() => {
    window.dispatchEvent(event);
  });
}

function Page() {
  return (
    <main>
      <h1 data-ek-loc="app/page.tsx:3:6">Hello   world</h1>
      <p data-ek-loc="app/page.tsx:4:6">
        Rich <strong data-ek-loc="app/page.tsx:4:14">bold</strong>
      </p>
      <a href="/about" data-ek-loc="app/page.tsx:5:6">About</a>
      <img data-ek-loc="app/page.tsx:6:6" src="/_next/image?url=%2Fhero.jpg&w=640&q=75" srcSet="/a 1x, /b 2x" alt="Hero" />
      <EditkraftSourceBridge studioOrigins={[STUDIO]} />
    </main>
  );
}

/** Preisliste mit wiederholten Texten, Link-Label und formatiertem Container. */
function Pricing() {
  return (
    <main>
      <h2 data-ek-loc="app/pricing.tsx:1:0">Prices</h2>
      <ul>
        <li>
          <span data-ek-loc="app/pricing.tsx:2:0">Basic</span>
          <b data-ek-loc="app/pricing.tsx:3:0">49 €</b>
        </li>
        <li>
          <span data-ek-loc="app/pricing.tsx:2:0">Plus</span>
          <b data-ek-loc="app/pricing.tsx:3:0">49   €</b>
        </li>
        <li>
          <span data-ek-loc="app/pricing.tsx:2:0">{"Premium ".repeat(20)}</span>
          <b data-ek-loc="app/pricing.tsx:3:0">49 €</b>
        </li>
      </ul>
      <div
        data-ek-loc="app/pricing.tsx:9:0"
        data-ek-rich="1"
        dangerouslySetInnerHTML={{ __html: 'Intro with <a href="/more">a link</a> and <em>emphasis</em>' }}
      />
      <p data-ek-loc="app/pricing.tsx:10:0" data-ek-rich="1" dangerouslySetInnerHTML={{ __html: "49 €" }} />
      <EditkraftSourceBridge studioOrigins={[STUDIO]} />
    </main>
  );
}

function sent(type: string) {
  return post.mock.calls.map((call) => call[0]).filter((message) => message.type === type);
}

beforeEach(() => {
  post = vi.fn();
  fakeParent = { postMessage: post };
});

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
  if (realParent) Object.defineProperty(window, "parent", realParent);
});

describe("EditkraftSourceBridge", () => {
  it("bleibt außerhalb eines iframes inert", () => {
    const { container } = render(<Page />);
    const event = new MessageEvent("message", { data: createMessage("ek:git-hello", {}), origin: STUDIO });
    Object.defineProperty(event, "source", { value: window });
    act(() => void window.dispatchEvent(event));
    fireEvent.click(container.querySelector("h1")!);
    expect(container.querySelector("h1")!.hasAttribute("contenteditable")).toBe(false);
    expect(document.querySelector("[data-ek-git-ui]")).toBeNull();
  });

  it("ignoriert ein Hello von fremder Origin oder fremder Quelle", () => {
    embed();
    const { container } = render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}), "https://evil.test");
    fromStudio(createMessage("ek:git-hello", {}), STUDIO, {});
    fireEvent.click(container.querySelector("h1")!);
    expect(post).not.toHaveBeenCalled();
    expect(container.querySelector("h1")!.hasAttribute("contenteditable")).toBe(false);
  });

  it("Handshake → ek:git-ready mit Pfad und Anzahl annotierter Elemente", () => {
    embed();
    render(<Page />);
    expect(post).not.toHaveBeenCalled();
    fromStudio(createMessage("ek:git-hello", {}));
    expect(post).toHaveBeenCalledWith(
      createMessage("ek:git-ready", { pathname: window.location.pathname, annotated: 5 }),
      STUDIO,
    );
  });

  it("Klick + Edit + Blur meldet ek:git-text-edit mit normalisiertem Text und loc", () => {
    embed();
    const { container } = render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    const h1 = container.querySelector("h1")!;
    fireEvent.click(h1);
    expect(h1.getAttribute("contenteditable")).toBe("plaintext-only");
    h1.textContent = "  Hello\n  there  ";
    fireEvent.blur(h1);
    expect(h1.hasAttribute("contenteditable")).toBe(false);
    const [edit] = sent("ek:git-text-edit");
    expect(edit).toMatchObject({
      loc: "app/page.tsx:3:6",
      pathname: window.location.pathname,
      oldText: "Hello world",
      newText: "Hello there",
      tag: "h1",
    });
    expect(typeof edit.editId).toBe("string");
    expect(post.mock.calls.at(-1)![1]).toBe(STUDIO);
  });

  it("Enter committet, unveränderter Text meldet nichts", () => {
    embed();
    const { container } = render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    const h1 = container.querySelector("h1")!;
    fireEvent.click(h1);
    fireEvent.keyDown(h1, { key: "Enter" });
    expect(h1.hasAttribute("contenteditable")).toBe(false);
    expect(sent("ek:git-text-edit")).toHaveLength(0);

    fireEvent.click(h1);
    h1.textContent = "Changed";
    fireEvent.keyDown(h1, { key: "Enter" });
    expect(sent("ek:git-text-edit")).toHaveLength(1);
  });

  it("Escape bricht ab und stellt den Text wieder her", () => {
    embed();
    const { container } = render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    const h1 = container.querySelector("h1")!;
    const original = h1.firstChild;
    fireEvent.click(h1);
    h1.textContent = "Verworfen";
    fireEvent.keyDown(h1, { key: "Escape" });
    expect(h1.hasAttribute("contenteditable")).toBe(false);
    expect(h1.textContent).toBe("Hello   world");
    expect(h1.firstChild).toBe(original); // derselbe Textknoten (React-kompatibel)
    expect(sent("ek:git-text-edit")).toHaveLength(0);
  });

  it("macht nur 'simple text' editierbar (kein Element mit Kind-Elementen)", () => {
    embed();
    const { container } = render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    const p = container.querySelector("p")!;
    fireEvent.click(p);
    expect(p.hasAttribute("contenteditable")).toBe(false);
    fireEvent.click(p.querySelector("strong")!);
    expect(p.querySelector("strong")!.hasAttribute("contenteditable")).toBe(true);
  });

  it("Links navigieren normal; Alt-Klick oder die Pill starten das Bearbeiten", () => {
    embed();
    const { container } = render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    const a = container.querySelector("a")!;
    const plain = new MouseEvent("click", { bubbles: true, cancelable: true });
    // Bridge darf nicht eingreifen; danach selbst abbrechen (jsdom kann nicht navigieren).
    let bridgePrevented = true;
    a.addEventListener("click", (e) => { bridgePrevented = e.defaultPrevented; e.preventDefault(); }, { once: true });
    a.dispatchEvent(plain);
    expect(bridgePrevented).toBe(false);
    expect(a.hasAttribute("contenteditable")).toBe(false);

    fireEvent.mouseOver(a);
    const pill = document.querySelector("button[data-ek-git-ui]") as HTMLButtonElement;
    expect(pill.style.display).toBe("block");
    expect(pill.textContent).toBe("Edit text");
    fireEvent.click(pill);
    expect(a.hasAttribute("contenteditable")).toBe(true);
    fireEvent.keyDown(a, { key: "Escape" });

    const alt = new MouseEvent("click", { bubbles: true, cancelable: true, altKey: true });
    a.dispatchEvent(alt);
    expect(alt.defaultPrevented).toBe(true);
    expect(a.hasAttribute("contenteditable")).toBe(true);
  });

  it("Bild-Klick meldet ek:git-image-pick; image-set tauscht, revert stellt wieder her", () => {
    embed();
    const { container } = render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    const img = container.querySelector("img")!;
    fireEvent.click(img);
    const [pick] = sent("ek:git-image-pick");
    expect(pick).toMatchObject({
      loc: "app/page.tsx:6:6",
      pathname: window.location.pathname,
      src: "/hero.jpg", // aus der next/image-Optimizer-URL zurückgeführt
      alt: "Hero",
    });

    fromStudio(createMessage("ek:git-image-set", { editId: pick.editId, src: "blob:new" }));
    expect(img.getAttribute("src")).toBe("blob:new");
    expect(img.hasAttribute("srcset")).toBe(false);

    fromStudio(createMessage("ek:git-revert", { editId: pick.editId }));
    expect(img.getAttribute("src")).toBe("/_next/image?url=%2Fhero.jpg&w=640&q=75");
    expect(img.getAttribute("srcset")).toBe("/a 1x, /b 2x");
  });

  it("ek:git-revert stellt einen committeten Text wieder her", () => {
    embed();
    const { container } = render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    const h1 = container.querySelector("h1")!;
    fireEvent.click(h1);
    h1.textContent = "Neu";
    fireEvent.blur(h1);
    const [edit] = sent("ek:git-text-edit");
    expect(h1.textContent).toBe("Neu");
    fromStudio(createMessage("ek:git-revert", { editId: edit.editId }));
    expect(h1.textContent).toBe("Hello   world");
  });

  it("räumt beim Unmount Listener und UI auf", () => {
    embed();
    const { container, unmount } = render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    expect(document.querySelectorAll("[data-ek-git-ui]").length).toBe(2);
    const h1 = container.querySelector("h1")!;
    unmount();
    expect(document.querySelectorAll("[data-ek-git-ui]").length).toBe(0);
    document.body.appendChild(h1);
    fireEvent.click(h1);
    expect(h1.hasAttribute("contenteditable")).toBe(false);
    h1.remove();
  });

  it("meldet occurrence und context bei wiederholten Texten (Preisliste)", () => {
    embed();
    const { container } = render(<Pricing />);
    fromStudio(createMessage("ek:git-hello", {}));
    const prices = container.querySelectorAll("b");

    fireEvent.click(prices[1]!);
    prices[1]!.textContent = "59 €";
    fireEvent.blur(prices[1]!);
    const [second] = sent("ek:git-text-edit");
    // Der gleichlautende Rich-Container (<p data-ek-rich>) zählt nicht mit.
    expect(second.occurrence).toEqual({ index: 1, total: 3 });
    expect(second.context.before).toBe("Plus");
    // Nachbartext auf 80 Zeichen gekürzt.
    expect(second.context.after).toBe("Premium ".repeat(20).slice(0, 80));
    expect(second.context.after).toHaveLength(80);

    // Position bezieht sich auf den ORIGINAL-Text beim Edit-Start: nach dem
    // ersten Edit gibt es nur noch zwei "49 €".
    fireEvent.click(prices[2]!);
    prices[2]!.textContent = "99 €";
    fireEvent.blur(prices[2]!);
    const third = sent("ek:git-text-edit")[1];
    expect(third.oldText).toBe("49 €");
    expect(third.occurrence).toEqual({ index: 1, total: 2 });
  });

  it("context ist null vor dem ersten und nach dem letzten Element", () => {
    embed();
    const { container } = render(<Pricing />);
    fromStudio(createMessage("ek:git-hello", {}));

    const h2 = container.querySelector("h2")!;
    fireEvent.click(h2);
    h2.textContent = "Pricing";
    fireEvent.blur(h2);
    const first = sent("ek:git-text-edit")[0];
    expect(first.occurrence).toEqual({ index: 0, total: 1 });
    expect(first.context).toEqual({ before: null, after: "Basic" });

    // Letztes simple-text-Element: die Rich-Container dahinter sind keine Nachbarn.
    const last = container.querySelectorAll("b")[2]!;
    fireEvent.click(last);
    last.textContent = "79 €";
    fireEvent.blur(last);
    const lastEdit = sent("ek:git-text-edit")[1];
    expect(lastEdit.occurrence).toEqual({ index: 2, total: 3 });
    expect(lastEdit.context.after).toBeNull();
    expect(lastEdit.context.before).toHaveLength(80);
  });

  it("markiert beim Edit-Start den gesamten Inhalt (Tippen ersetzt den Text)", () => {
    embed();
    const { container } = render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    const h1 = container.querySelector("h1")!;
    window.getSelection()!.removeAllRanges();
    fireEvent.click(h1);
    const selection = window.getSelection()!;
    expect(selection.rangeCount).toBe(1);
    expect(selection.isCollapsed).toBe(false);
    expect(selection.toString()).toBe("Hello   world");
    const range = selection.getRangeAt(0);
    expect(range.startContainer).toBe(h1);
    expect(range.startOffset).toBe(0);
    expect(range.endContainer).toBe(h1);
    expect(range.endOffset).toBe(h1.childNodes.length);
    fireEvent.keyDown(h1, { key: "Escape" });

    // gilt auch für den Start über die Pill (Link-Label)
    const a = container.querySelector("a")!;
    fireEvent.mouseOver(a);
    fireEvent.click(document.querySelector("button[data-ek-git-ui]")!);
    expect(window.getSelection()!.toString()).toBe("About");
  });

  it("formatierter Text (data-ek-rich): Outline + Hinweis-Pill, nicht editierbar, keine Nachricht", () => {
    embed();
    const { container } = render(<Pricing />);
    fromStudio(createMessage("ek:git-hello", {}));
    post.mockClear();
    const rich = container.querySelector("div[data-ek-rich]") as HTMLElement;
    const pill = document.querySelector("button[data-ek-git-ui]") as HTMLButtonElement;

    // Hover auf einem Kind-Element des Containers trifft den Container.
    fireEvent.mouseOver(rich.querySelector("em")!);
    expect(rich.getAttribute("data-ek-git-hover")).toBe("rich");
    expect(pill.style.display).toBe("block");
    expect(pill.textContent).toBe("Formatted text — edit coming soon");

    // Klick: nicht editierbar, Bridge fängt nichts ab (Links im Text funktionieren).
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    let bridgePrevented = true;
    const link = rich.querySelector("a")!;
    link.addEventListener("click", (e) => { bridgePrevented = e.defaultPrevented; e.preventDefault(); }, { once: true });
    link.dispatchEvent(click);
    expect(bridgePrevented).toBe(false);
    fireEvent.click(rich);
    const alt = new MouseEvent("click", { bubbles: true, cancelable: true, altKey: true });
    rich.dispatchEvent(alt);
    fireEvent.click(pill);
    expect(rich.hasAttribute("contenteditable")).toBe(false);

    // Auch ein Rich-Container mit reinem Text bleibt gesperrt.
    const plainRich = container.querySelector("p[data-ek-rich]") as HTMLElement;
    fireEvent.click(plainRich);
    expect(plainRich.hasAttribute("contenteditable")).toBe(false);
    expect(post).not.toHaveBeenCalled();
  });
});
