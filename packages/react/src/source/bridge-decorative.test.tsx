import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { render, cleanup, fireEvent } from "@testing-library/react";
import { createMessage, parseMessage } from "@editkraft/schema";
import { EditkraftSourceBridge } from "./client";
import { loadBridgeCore } from "./bridge-entry";

// Text neben einem Icon: `<a><svg/>Text</a>` bzw. `<a><svg/><span data-ek-loc>Text</span></a>`
// (Footer-Links für Telefon, E-Mail, Instagram der Referenzseite).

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

function sent(type: string) {
  return post.mock.calls.map((call) => call[0]).filter((message) => message.type === type);
}

const Icon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16">
    <title>Phone icon</title>
    <path d="M0 0h24v24H0z" />
  </svg>
);

function Footer() {
  return (
    <footer>
      <h2 data-ek-loc="app/footer.tsx:1:0">Contact</h2>
      {/* Textknoten direkt neben dem Icon: der Link selbst ist annotiert. */}
      <a id="phone" href="tel:+49123" data-ek-loc="app/footer.tsx:2:0">
        <Icon />
        +49 123 456
      </a>
      {/* Text in einem annotierten Kind: der Link trägt keine Annotation. */}
      <a id="mail" href="mailto:hi@example.com">
        <Icon />
        <span data-ek-loc="app/footer.tsx:3:0">hi@example.com</span>
      </a>
      {/* Zusätzliche, nicht annotierte Hülle + Icon-Font davor. */}
      <a id="insta" href="https://instagram.com/example">
        <i className="icon-instagram" />
        <span className="label">
          <span data-ek-loc="app/footer.tsx:4:0">@example</span>
        </span>
      </a>
      <a id="more" href="/more" data-ek-loc="app/footer.tsx:5:0">
        Read more <span aria-hidden="true">→</span>
      </a>
      <button id="cta" type="button" data-ek-loc="app/footer.tsx:6:0">
        <img src="/spark.png" alt="" aria-hidden="true" />
        Book now
        <span className="chevron" />
      </button>
      {/* Icon mitten im Text und zwei Textkinder: kein zusammenhängender Text. */}
      <a id="split" href="/split" data-ek-loc="app/footer.tsx:7:0">
        Call <Icon /> us
      </a>
      <a id="two" href="/two">
        <span data-ek-loc="app/footer.tsx:8:0">One</span>
        <span data-ek-loc="app/footer.tsx:9:0">Two</span>
      </a>
      <p id="last" data-ek-loc="app/footer.tsx:10:0">Imprint</p>
      <EditkraftSourceBridge studioOrigins={[STUDIO]} />
    </footer>
  );
}

function setup() {
  Object.defineProperty(window, "parent", { value: fakeParent, configurable: true });
  const { container, unmount } = render(<Footer />);
  fromStudio(createMessage("ek:git-hello", {}));
  post.mockClear();
  const pill = document.querySelector("button[data-ek-git-ui]") as HTMLButtonElement;
  const $ = (id: string) => container.querySelector(`#${id}`) as HTMLElement;
  return { container, unmount, pill, $ };
}

/** Klick, bei dem der Link selbst sieht, ob die Bridge eingegriffen hat. */
function plainClick(link: HTMLElement, on: Element = link) {
  let prevented: boolean | null = null;
  const seen = (event: Event) => {
    prevented = event.defaultPrevented;
    event.preventDefault(); // jsdom kann nicht navigieren
  };
  link.addEventListener("click", seen, { once: true });
  on.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  link.removeEventListener("click", seen);
  return prevented;
}

/** Alt-Klick; ein nicht abgefangener Klick wird hier selbst gestoppt (jsdom kann nicht navigieren). */
function altClick(el: HTMLElement) {
  const stop = (event: Event) => event.preventDefault();
  el.addEventListener("click", stop);
  el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, altKey: true }));
  el.removeEventListener("click", stop);
}

const wrapOf = (el: HTMLElement) => el.querySelector("[data-ek-git-wrap]") as HTMLElement | null;

beforeEach(() => {
  post = vi.fn();
  fakeParent = { postMessage: post };
});

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
  delete (window as unknown as Record<string, unknown>).__editkraftGitBridge;
  if (realParent) Object.defineProperty(window, "parent", realParent);
});

describe("Text neben dekorativen Kindern (Icon + Text)", () => {
  it("<a><svg/>Text</a>: Pill erscheint, normaler Klick navigiert, editiert wird nur der Text", () => {
    const { pill, $ } = setup();
    const a = $("phone");
    const svg = a.querySelector("svg")!;
    const text = Array.from(a.childNodes).find((node) => node.nodeType === Node.TEXT_NODE)!;
    const shape = Array.from(a.childNodes);

    // Normaler Klick (auf Text oder Icon): die Bridge greift nicht ein.
    expect(plainClick(a)).toBe(false);
    expect(plainClick(a, svg)).toBe(false);
    expect(wrapOf(a)).toBeNull();

    fireEvent.mouseOver(svg);
    expect(a.getAttribute("data-ek-git-hover")).toBe("link");
    expect(pill.style.display).toBe("block");
    expect(pill.textContent).toBe("Edit text");

    fireEvent.click(pill);
    // Der Link selbst wird NICHT contenteditable – das Icon wäre sonst löschbar.
    expect(a.hasAttribute("contenteditable")).toBe(false);
    const wrap = wrapOf(a)!;
    expect(wrap.getAttribute("contenteditable")).toBe("plaintext-only");
    expect(wrap.hasAttribute("data-ek-git-editing")).toBe(true);
    expect(wrap.contains(svg)).toBe(false);
    expect(wrap.firstChild).toBe(text); // derselbe Knoten, kein Klon
    expect(a.firstElementChild).toBe(svg);
    // Der gesamte Text ist markiert – nur im Wrapper.
    expect(window.getSelection()!.toString()).toBe("+49 123 456");

    // Klick in den editierten Link setzt den Cursor, navigiert nicht.
    const inside = new MouseEvent("click", { bubbles: true, cancelable: true });
    wrap.dispatchEvent(inside);
    expect(inside.defaultPrevented).toBe(true);

    wrap.textContent = "+49 987 654";
    fireEvent.keyDown(wrap, { key: "Enter" });

    // DOM-Form wie vorher: Icon + Textknoten, kein Wrapper, keine Editor-Attribute.
    expect(wrapOf(a)).toBeNull();
    expect(a.querySelector("[contenteditable]")).toBeNull();
    expect(a.firstElementChild).toBe(svg);
    expect(a.childNodes.length).toBe(shape.length);
    expect(a.textContent).toBe("Phone icon+49 987 654");
    const [edit] = sent("ek:git-text-edit");
    // Alter/neuer Text ohne den <title> des Icons.
    expect(edit).toMatchObject({
      loc: "app/footer.tsx:2:0",
      oldText: "+49 123 456",
      newText: "+49 987 654",
      tag: "a",
      occurrence: { index: 0, total: 1 },
      context: { before: "Contact", after: "hi@example.com" },
    });
    expect(parseMessage(edit)).toEqual(edit);

    // Danach navigiert der Link wieder ganz normal.
    expect(plainClick(a)).toBe(false);
  });

  it("Escape und unveränderter Text stellen exakt die ursprünglichen Knoten wieder her", () => {
    const { $ } = setup();
    const a = $("phone");
    const before = Array.from(a.childNodes);

    altClick(a);
    let wrap = wrapOf(a)!;
    wrap.textContent = "typed";
    fireEvent.keyDown(wrap, { key: "Escape" });
    expect(Array.from(a.childNodes)).toEqual(before);
    expect(before.every((node, index) => a.childNodes[index] === node)).toBe(true);
    expect(a.textContent).toBe("Phone icon+49 123 456");

    altClick(a);
    wrap = wrapOf(a)!;
    fireEvent.blur(wrap);
    expect(before.every((node, index) => a.childNodes[index] === node)).toBe(true);
    expect(wrapOf(a)).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it("ek:git-revert stellt Text UND Icon-Knoten wieder her – auch bei zwei Edits, ältester zuerst", () => {
    const { $ } = setup();
    const a = $("phone");
    const before = Array.from(a.childNodes);
    const edit = (value: string) => {
      altClick(a);
      const wrap = wrapOf(a)!;
      wrap.textContent = value;
      fireEvent.blur(wrap);
    };
    edit("first");
    edit("second");
    const [first, second] = sent("ek:git-text-edit");
    expect(second).toMatchObject({ oldText: "first", newText: "second" });

    fromStudio(createMessage("ek:git-revert", { editId: first.editId }));
    expect(a.textContent).toBe("Phone iconsecond");
    fromStudio(createMessage("ek:git-revert", { editId: second.editId }));
    expect(before.every((node, index) => a.childNodes[index] === node)).toBe(true);
    expect(a.childNodes.length).toBe(before.length);
    expect(a.textContent).toBe("Phone icon+49 123 456");

    // Revert WÄHREND eines laufenden Edits: Wrapper weg, Original zurück.
    edit("third");
    altClick(a);
    expect(wrapOf(a)).not.toBeNull();
    fromStudio(createMessage("ek:git-revert", { editId: sent("ek:git-text-edit")[2].editId }));
    expect(wrapOf(a)).toBeNull();
    expect(before.every((node, index) => a.childNodes[index] === node)).toBe(true);
  });

  it("<a><svg/><span data-ek-loc>: das annotierte Kind ist das Ziel, auch wenn der Zeiger auf dem Link steht", () => {
    const { pill, $ } = setup();
    for (const [id, loc, oldText] of [
      ["mail", "app/footer.tsx:3:0", "hi@example.com"],
      ["insta", "app/footer.tsx:4:0", "@example"],
    ] as const) {
      const a = $(id);
      const label = a.querySelector("[data-ek-loc]") as HTMLElement;
      const icon = a.firstElementChild!;

      // Zeiger auf dem Link selbst (Innenabstand) bzw. auf dem Icon.
      for (const over of [a, icon]) {
        fireEvent.mouseOver(document.body);
        fireEvent.mouseOver(over);
        expect(label.getAttribute("data-ek-git-hover"), id).toBe("link");
        expect(a.hasAttribute("data-ek-git-hover")).toBe(false);
        expect(pill.style.display).toBe("block");
        expect(pill.textContent).toBe("Edit text");
      }
      // Normaler Klick – auf Link, Icon oder Label – navigiert.
      expect(plainClick(a)).toBe(false);
      expect(plainClick(a, icon)).toBe(false);
      expect(plainClick(a, label)).toBe(false);
      expect(label.hasAttribute("contenteditable")).toBe(false);

      fireEvent.mouseOver(a);
      fireEvent.click(pill);
      expect(label.getAttribute("contenteditable")).toBe("plaintext-only");
      expect(a.hasAttribute("contenteditable")).toBe(false);
      label.textContent = `${oldText}!`;
      fireEvent.keyDown(label, { key: "Enter" });
      expect(sent("ek:git-text-edit").at(-1)).toMatchObject({ loc, oldText, newText: `${oldText}!`, tag: "span" });
      expect(a.firstElementChild).toBe(icon);
    }
    // Alt-Klick auf das Icon startet ebenfalls das Bearbeiten des Labels.
    const mail = $("mail");
    const alt = new MouseEvent("click", { bubbles: true, cancelable: true, altKey: true });
    mail.querySelector("svg")!.dispatchEvent(alt);
    expect(alt.defaultPrevented).toBe(true);
    expect(mail.querySelector("span")!.hasAttribute("contenteditable")).toBe(true);
  });

  it("aria-hidden, <img> und leere <span>/<i> sind dekorativ und bleiben beim Edit stehen", () => {
    const { $ } = setup();
    const more = $("more");
    const arrow = more.querySelector("[aria-hidden]")!;
    altClick(more);
    let wrap = wrapOf(more)!;
    expect(wrap.contains(arrow)).toBe(false);
    wrap.textContent = "Learn more ";
    fireEvent.blur(wrap);
    // Der Pfeil (aria-hidden) zählt nicht zum Text.
    expect(sent("ek:git-text-edit")[0]).toMatchObject({ oldText: "Read more", newText: "Learn more", tag: "a" });
    expect(more.lastElementChild).toBe(arrow);
    expect(arrow.textContent).toBe("→");

    // Button: kein Link, also direkt per Klick? Nein – Buttons lösen eine Aktion aus → Alt-Klick/Pill.
    const cta = $("cta");
    const img = cta.querySelector("img")!;
    const chevron = cta.querySelector(".chevron")!;
    altClick(cta);
    wrap = wrapOf(cta)!;
    expect(wrap.textContent).toBe("Book now");
    wrap.textContent = "Reserve";
    fireEvent.keyDown(wrap, { key: "Enter" });
    expect(sent("ek:git-text-edit")[1]).toMatchObject({ oldText: "Book now", newText: "Reserve", tag: "button" });
    expect(Array.from(cta.children)).toEqual([img, chevron]);
    expect(cta.textContent).toBe("Reserve");
  });

  it("kein zusammenhängender Text (Icon mittendrin) oder mehrere Textkinder: nicht über den Link editierbar", () => {
    const { pill, $ } = setup();
    const split = $("split");
    fireEvent.mouseOver(split);
    expect(pill.style.display).toBe("none");
    altClick(split);
    expect(split.querySelector("[contenteditable]")).toBeNull();

    const two = $("two");
    fireEvent.mouseOver(two);
    expect(pill.style.display).toBe("none");
    // Die einzelnen Labels bleiben direkt erreichbar.
    fireEvent.mouseOver(two.querySelector("span")!);
    expect(pill.style.display).toBe("block");
    expect(two.querySelector("span")!.getAttribute("data-ek-git-hover")).toBe("link");
  });

  it("occurrence/context der Nachbarn zählen Elemente mit Icon mit – auch während und nach deren Edit", () => {
    const { $ } = setup();
    const phone = $("phone");
    altClick(phone);
    wrapOf(phone)!.textContent = "changed";
    fireEvent.blur(wrapOf(phone)!);

    const heading = document.querySelector("h2")!;
    fireEvent.click(heading);
    heading.textContent = "Get in touch";
    fireEvent.blur(heading);
    // Nachbar ist der ORIGINALtext des Telefon-Links, ohne Icon-Titel.
    expect(sent("ek:git-text-edit")[1]).toMatchObject({ context: { before: null, after: "+49 123 456" } });
  });

  it("ek:git-mark-unresolvable: Hinweis statt Editor, Icon bleibt", () => {
    const { pill, $ } = setup();
    const a = $("phone");
    const svg = a.querySelector("svg")!;
    altClick(a);
    wrapOf(a)!.textContent = "x";
    fireEvent.blur(wrapOf(a)!);
    fromStudio(
      createMessage("ek:git-mark-unresolvable", { editIds: [sent("ek:git-text-edit")[0].editId], reason: "no-source-literal" }),
    );
    expect(a.firstElementChild).toBe(svg);
    expect(a.textContent).toBe("Phone icon+49 123 456");
    fireEvent.mouseOver(svg);
    expect(pill.textContent).toBe("This text is managed elsewhere and can't be changed here");
    altClick(a);
    expect(wrapOf(a)).toBeNull();
  });

  it("Unmount während des Editierens entfernt den Wrapper", () => {
    const { $, unmount } = setup();
    const a = $("phone");
    const before = Array.from(a.childNodes);
    altClick(a);
    expect(wrapOf(a)).not.toBeNull();
    // Bridge abbauen, solange der Link noch im DOM hängt.
    (window as unknown as { __editkraftGitBridge: { active: { destroy(): void } } }).__editkraftGitBridge.active.destroy();
    expect(wrapOf(a)).toBeNull();
    expect(before.every((node, index) => a.childNodes[index] === node)).toBe(true);
    unmount();
  });
});
