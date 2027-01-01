import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, StrictMode } from "react";
import { render, cleanup, fireEvent } from "@testing-library/react";
import { createMessage } from "@editkraft/schema";
import { EditkraftSourceBridge } from "./bridge";
import { loadBridgeCore } from "./bridge-entry";

// Der Kern wird in Produktion erst nach dem Handshake per import() nachgeladen.
// Hier vorab laden: danach startet der Einstieg ihn synchronisiert mit dem Hello.
beforeAll(async () => {
  await loadBridgeCore();
});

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
  vi.useRealTimers();
  window.sessionStorage.clear();
  // Pro-Load-Zustand der Bridge: jeder Test ist ein frischer "Seiten-Load".
  delete (window as unknown as Record<string, unknown>).__editkraftGitBridge;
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
      createMessage("ek:git-ready", { pathname: window.location.pathname, annotated: 5, features: expect.arrayContaining(["canvas"]), instance: expect.any(String) }),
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

  it("Revert zweier Edits desselben Elements – ältester zuerst – zeigt das Original, nicht den Zwischenstand", () => {
    embed();
    const { container } = render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    const h1 = container.querySelector("h1")!;
    const edit = (text: string) => {
      fireEvent.click(h1);
      h1.textContent = text;
      fireEvent.blur(h1);
    };
    edit("First");
    edit("Second");
    const [first, second] = sent("ek:git-text-edit");
    expect(second.oldText).toBe("First");

    // Ältester zuerst: der jüngere Edit ist noch offen, seine Anzeige bleibt.
    fromStudio(createMessage("ek:git-revert", { editId: first.editId }));
    expect(h1.textContent).toBe("Second");
    fromStudio(createMessage("ek:git-revert", { editId: second.editId }));
    expect(h1.textContent).toBe("Hello   world");

    // Umgekehrt (jüngster zuerst) wie bisher: Schritt für Schritt zurück.
    edit("Third");
    edit("Fourth");
    const [, , third, fourth] = sent("ek:git-text-edit");
    expect(third.oldText).toBe("Hello world");
    fromStudio(createMessage("ek:git-revert", { editId: fourth.editId }));
    expect(h1.textContent).toBe("Third");
    fromStudio(createMessage("ek:git-revert", { editId: third.editId }));
    expect(h1.textContent).toBe("Hello   world");

    // Drei Edits, der mittlere zuerst: am Ende steht trotzdem das Original.
    edit("A");
    edit("B");
    edit("C");
    const [a, b, c] = sent("ek:git-text-edit").slice(4);
    fromStudio(createMessage("ek:git-revert", { editId: b.editId }));
    expect(h1.textContent).toBe("C");
    fromStudio(createMessage("ek:git-revert", { editId: c.editId }));
    expect(h1.textContent).toBe("A");
    fromStudio(createMessage("ek:git-revert", { editId: a.editId }));
    expect(h1.textContent).toBe("Hello   world");
    // Danach zählt wieder der DOM-Text als Original.
    edit("Again");
    expect(sent("ek:git-text-edit").at(-1).oldText).toBe("Hello world");
  });

  it("Revert zweier Bild-Edits – ältester zuerst – stellt das ursprüngliche Bild wieder her", () => {
    embed();
    const { container } = render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    const img = container.querySelector("img")!;
    fireEvent.click(img);
    const [one] = sent("ek:git-image-pick");
    fromStudio(createMessage("ek:git-image-set", { editId: one.editId, src: "blob:one" }));
    fireEvent.click(img);
    const two = sent("ek:git-image-pick")[1];
    fromStudio(createMessage("ek:git-image-set", { editId: two.editId, src: "blob:two" }));

    fromStudio(createMessage("ek:git-revert", { editId: one.editId }));
    expect(img.getAttribute("src")).toBe("blob:two");
    fromStudio(createMessage("ek:git-revert", { editId: two.editId }));
    expect(img.getAttribute("src")).toBe("/_next/image?url=%2Fhero.jpg&w=640&q=75");
    expect(img.getAttribute("srcset")).toBe("/a 1x, /b 2x");
  });

  it("IME: Enter/Escape während einer Komposition beenden den Edit nicht", () => {
    embed();
    const { container } = render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    const h1 = container.querySelector("h1")!;
    fireEvent.click(h1);
    h1.textContent = "こんにちは";

    // Bestätigt den Kandidaten der IME – nicht den Edit.
    for (const init of [
      { key: "Enter", isComposing: true },
      { key: "Enter", keyCode: 229 }, // Safari: isComposing ist beim bestätigenden Enter schon false
      { key: "Process", keyCode: 229 },
      { key: "Escape", isComposing: true },
    ]) {
      const event = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
      h1.dispatchEvent(event);
      expect(event.defaultPrevented, JSON.stringify(init)).toBe(false);
      expect(h1.hasAttribute("contenteditable"), JSON.stringify(init)).toBe(true);
    }
    expect(sent("ek:git-text-edit")).toHaveLength(0);
    expect(h1.textContent).toBe("こんにちは");

    // Das Enter NACH der Komposition committet wie gewohnt.
    fireEvent.keyDown(h1, { key: "Enter" });
    expect(h1.hasAttribute("contenteditable")).toBe(false);
    expect(sent("ek:git-text-edit")[0]).toMatchObject({ newText: "こんにちは" });
  });

  it("räumt beim Unmount Listener und UI auf", () => {
    embed();
    const { container, unmount } = render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    expect(document.querySelectorAll("[data-ek-git-ui]").length).toBe(5);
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

    // Position bezieht sich auf die ORIGINAL-Seite: der lokal schon geänderte
    // zweite Preis zählt weiter als "49 €".
    fireEvent.click(prices[2]!);
    prices[2]!.textContent = "99 €";
    fireEvent.blur(prices[2]!);
    const third = sent("ek:git-text-edit")[1];
    expect(third.oldText).toBe("49 €");
    expect(third.occurrence).toEqual({ index: 2, total: 3 });
  });

  it("context/occurrence beschreiben die Originalseite, nicht ungespeicherte Edits der Nachbarn", () => {
    embed();
    const { container } = render(<Pricing />);
    fromStudio(createMessage("ek:git-hello", {}));
    const names = container.querySelectorAll("span");
    const prices = container.querySelectorAll("b");

    // Nachbarn lokal ändern: Name davor, Preis danach – einen davon sogar leeren.
    fireEvent.click(names[1]!);
    names[1]!.textContent = "Plus EDITED";
    fireEvent.blur(names[1]!);
    fireEvent.click(prices[1]!);
    prices[1]!.textContent = "";
    fireEvent.blur(prices[1]!);
    const [nameEdit, priceEdit] = sent("ek:git-text-edit");
    expect(priceEdit.context.before).toBe("Plus"); // nicht "Plus EDITED"

    fireEvent.click(prices[0]!);
    prices[0]!.textContent = "39 €";
    fireEvent.blur(prices[0]!);
    const basic = sent("ek:git-text-edit")[2];
    expect(basic.context).toEqual({ before: "Basic", after: "Plus" });
    expect(basic.occurrence).toEqual({ index: 0, total: 3 }); // geleerter Preis zählt weiter mit

    // Erneuter Edit desselben Elements: Position anhand seines Originals.
    fireEvent.click(names[1]!);
    names[1]!.textContent = "Plus AGAIN";
    fireEvent.blur(names[1]!);
    const again = sent("ek:git-text-edit")[3];
    expect(again.oldText).toBe("Plus EDITED");
    expect(again.occurrence).toEqual({ index: 0, total: 1 });
    expect(again.context).toEqual({ before: "49 €", after: "49 €" });

    // Nach dem Revert aller Edits eines Elements gilt wieder der DOM-Text.
    fromStudio(createMessage("ek:git-revert", { editId: again.editId }));
    fromStudio(createMessage("ek:git-revert", { editId: nameEdit.editId }));
    expect(names[1]!.textContent).toBe("Plus");
    fromStudio(createMessage("ek:git-revert", { editId: priceEdit.editId }));
    fireEvent.click(prices[2]!);
    prices[2]!.textContent = "99 €";
    fireEvent.blur(prices[2]!);
    expect(sent("ek:git-text-edit")[4].occurrence).toEqual({ index: 2, total: 3 });
  });

  it("genau ein ek:git-ready pro Seiten-Load – egal wie viele Hellos kommen (auch unter StrictMode)", () => {
    embed();
    render(
      <StrictMode>
        <Page />
      </StrictMode>,
    );
    // Das Studio wiederholt sein Hello, bis ein Ready ankommt – und oft darüber hinaus.
    for (let i = 0; i < 5; i++) fromStudio(createMessage("ek:git-hello", {}));
    expect(sent("ek:git-ready")).toHaveLength(1);
    // Nur ein Listener-Satz / eine UI aktiv (Style, Container, Pill, Hinweis, Toolbar).
    expect(document.querySelectorAll("[data-ek-git-ui]").length).toBe(5);
  });

  it("Reload: aktiviert still aus dem sessionStorage und beantwortet genau das erste Hello", () => {
    embed();
    vi.useFakeTimers();
    window.sessionStorage.setItem("editkraft:git-studio-origin", STUDIO);
    const { container } = render(
      <StrictMode>
        <Page />
      </StrictMode>,
    );
    // Editieren funktioniert nach dem Reload sofort, aber ohne eigene Ready-Meldung.
    expect(sent("ek:git-ready")).toHaveLength(0);
    fireEvent.click(container.querySelector("h1")!);
    expect(container.querySelector("h1")!.hasAttribute("contenteditable")).toBe(true);
    fireEvent.keyDown(container.querySelector("h1")!, { key: "Escape" });

    // Hello-Retry des Studios (alle 500 ms), auch weit nach dem Load: genau ein Ready.
    for (let i = 0; i < 20; i++) {
      fromStudio(createMessage("ek:git-hello", {}));
      vi.advanceTimersByTime(500);
    }
    expect(sent("ek:git-ready")).toHaveLength(1);
    expect(sent("ek:git-ready")[0]).toMatchObject({ pathname: window.location.pathname, annotated: 5 });
  });

  it("ein Hello nach einem Pfadwechsel wird wieder beantwortet – einmal je Pfad", () => {
    embed();
    render(<Page />);
    const start = window.location.pathname;
    fromStudio(createMessage("ek:git-hello", {}));
    fromStudio(createMessage("ek:git-hello", {}));
    expect(sent("ek:git-ready")).toHaveLength(1);

    window.history.pushState({}, "", "/other");
    try {
      fromStudio(createMessage("ek:git-hello", {}));
      fromStudio(createMessage("ek:git-hello", {}));
      expect(sent("ek:git-ready")).toHaveLength(2);
      expect(sent("ek:git-ready")[1].pathname).toBe("/other");
    } finally {
      window.history.pushState({}, "", start);
    }
    fromStudio(createMessage("ek:git-hello", {}));
    expect(sent("ek:git-ready")).toHaveLength(3);
  });

  it("zwei eingebundene Bridges registrieren nur einen Listener-Satz", () => {
    embed();
    const { container, unmount } = render(
      <>
        <Page />
        <EditkraftSourceBridge studioOrigins={[STUDIO]} />
      </>,
    );
    fromStudio(createMessage("ek:git-hello", {}));
    // Höchstens ein Ready je Bridge; das letzte gehört der, die aktiv ist.
    expect(new Set(sent("ek:git-ready").map((ready) => ready.instance)).size).toBe(sent("ek:git-ready").length);
    expect(document.querySelectorAll("[data-ek-git-ui]").length).toBe(5);
    const h1 = container.querySelector("h1")!;
    fireEvent.click(h1);
    h1.textContent = "Once";
    fireEvent.blur(h1);
    expect(sent("ek:git-text-edit")).toHaveLength(1);
    unmount();
    expect(document.querySelectorAll("[data-ek-git-ui]").length).toBe(0);
  });

  it("Inline-Elemente im editierten Text erzeugen keine Leerzeichen (pro Buchstabe verpackte Spans)", () => {
    embed();
    const { container } = render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    const h1 = container.querySelector("h1")!;
    fireEvent.click(h1);
    // Während des Tippens landet jeder Buchstabe in einem eigenen Inline-Element
    // (Browser-/Animations-Wrapper, auch inline-block).
    h1.replaceChildren(
      ...Array.from("Lass Dein").map((char, i) => {
        const span = document.createElement(i % 2 ? "span" : "font");
        if (i === 2) span.style.display = "inline-block";
        span.textContent = char;
        return span;
      }),
    );
    fireEvent.blur(h1);
    expect(sent("ek:git-text-edit")[0].newText).toBe("Lass Dein");
  });

  it("Block-Kinder und <br> trennen im editierten Text weiterhin", () => {
    embed();
    const { container } = render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    const h1 = container.querySelector("h1")!;
    fireEvent.click(h1);
    h1.innerHTML = "One<div>Two</div>Three<br>Four<b>Five</b>";
    fireEvent.blur(h1);
    expect(sent("ek:git-text-edit")[0].newText).toBe("One Two Three FourFive");
  });

  it("Alt-Klick auf Text IN einem Link startet das Bearbeiten und verhindert die Navigation", () => {
    embed();
    const { container } = render(
      <main>
        <a href="/pricing">
          <span data-ek-loc="app/nav.tsx:1:0">Pricing</span>
        </a>
        <EditkraftSourceBridge studioOrigins={[STUDIO]} />
      </main>,
    );
    fromStudio(createMessage("ek:git-hello", {}));
    const a = container.querySelector("a")!;
    const span = a.querySelector("span")!;
    // Der Link selbst sieht, ob die Bridge die Navigation verhindert hat.
    let seenByLink: boolean | null = null;
    a.addEventListener("click", (e) => { seenByLink = e.defaultPrevented; e.preventDefault(); });

    const plain = new MouseEvent("click", { bubbles: true, cancelable: true });
    span.dispatchEvent(plain);
    expect(seenByLink).toBe(false); // normaler Klick: Bridge greift nicht ein → Navigation
    expect(span.hasAttribute("contenteditable")).toBe(false);

    seenByLink = null;
    const alt = new MouseEvent("click", { bubbles: true, cancelable: true, altKey: true });
    span.dispatchEvent(alt);
    expect(alt.defaultPrevented).toBe(true);
    expect(seenByLink).toBeNull(); // in der Capture-Phase gestoppt: der Link-Handler läuft gar nicht
    expect(span.getAttribute("contenteditable")).toBe("plaintext-only");

    // Klick ins editierte Label (Cursor setzen) navigiert ebenfalls nicht.
    const inside = new MouseEvent("click", { bubbles: true, cancelable: true });
    span.dispatchEvent(inside);
    expect(inside.defaultPrevented).toBe(true);
    span.textContent = "Plans";
    fireEvent.keyDown(span, { key: "Enter" });
    expect(sent("ek:git-text-edit")[0]).toMatchObject({ oldText: "Pricing", newText: "Plans", tag: "span" });
  });

  it("zusammengesetzter Text (data-ek-mixed): Outline + Hinweis-Pill, nicht editierbar, keine Nachricht", () => {
    embed();
    const { container } = render(
      <main>
        <h2 data-ek-loc="app/footer.tsx:1:0">Contact</h2>
        <p data-ek-loc="app/footer.tsx:2:0" data-ek-mixed="1">© {2026} {"Acme"} · {"Berlin"}</p>
        <a href="/imprint"><small data-ek-loc="app/footer.tsx:3:0" data-ek-mixed="1">Imprint {2026}</small></a>
        <div data-ek-loc="app/footer.tsx:4:0" data-ek-mixed="1"><i>a</i><i>b</i></div>
        <span data-ek-loc="app/footer.tsx:5:0">Last</span>
        <EditkraftSourceBridge studioOrigins={[STUDIO]} />
      </main>,
    );
    fromStudio(createMessage("ek:git-hello", {}));
    post.mockClear();
    const p = container.querySelector("p")!;
    const pill = document.querySelector("button[data-ek-git-ui]") as HTMLButtonElement;

    fireEvent.mouseOver(p);
    expect(p.getAttribute("data-ek-git-hover")).toBe("mixed");
    expect(pill.style.display).toBe("block");
    expect(pill.textContent).toBe("This text is assembled from several parts and can't be edited here");

    fireEvent.click(p);
    p.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, altKey: true }));
    fireEvent.click(pill);
    expect(p.hasAttribute("contenteditable")).toBe(false);

    // In einem Link: Navigation bleibt, auch Alt-Klick editiert nicht.
    const small = container.querySelector("small")!;
    const alt = new MouseEvent("click", { bubbles: true, cancelable: true, altKey: true });
    container.querySelector("a")!.addEventListener("click", (e) => e.preventDefault(), { once: true });
    small.dispatchEvent(alt);
    expect(small.hasAttribute("contenteditable")).toBe(false);

    // Container mit Kind-Elementen bleibt unauffällig (kein Hinweis auf Layout-Wrappern).
    const div = container.querySelector("div")!;
    fireEvent.mouseOver(div);
    expect(div.hasAttribute("data-ek-git-hover")).toBe(false);
    expect(post).not.toHaveBeenCalled();

    // Zusammengesetzte Texte sind keine Nachbarn für den Kontext.
    const h2 = container.querySelector("h2")!;
    fireEvent.click(h2);
    h2.textContent = "Get in touch";
    fireEvent.blur(h2);
    expect(sent("ek:git-text-edit")[0].context).toEqual({ before: null, after: "Last" });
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
});
