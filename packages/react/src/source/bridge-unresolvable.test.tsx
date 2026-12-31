import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, useState } from "react";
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
const TEXT_NOTICE = "This text is managed elsewhere and can't be changed here";
const IMAGE_NOTICE = "This image is managed elsewhere and can't be changed here";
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

const pill = () => document.querySelector<HTMLButtonElement>("button[data-ek-git-ui]")!;

/** Produktliste, deren Namen zur Laufzeit aus einer API kämen: ein `loc`, viele Werte. */
function Page() {
  const [shown, setShown] = useState(true);
  return (
    <main>
      <h1 data-ek-loc="src/App.tsx:1:0">Shop</h1>
      <button type="button" id="toggle" onClick={() => setShown((value) => !value)}>
        toggle
      </button>
      {shown && (
        <ul>
          {["Saddle", "Bridle"].map((name) => (
            <li key={name} data-ek-loc="src/App.tsx:5:0">
              {name}
            </li>
          ))}
        </ul>
      )}
      <div data-ek-loc="src/App.tsx:9:0" data-ek-rich="1" dangerouslySetInnerHTML={{ __html: "From <em>the API</em>" }} />
      <img data-ek-loc="src/App.tsx:10:0" src="/remote.jpg" alt="" />
      <EditkraftSourceBridge studioOrigins={[STUDIO]} />
    </main>
  );
}

function editText(el: HTMLElement, text: string) {
  fireEvent.click(el);
  el.textContent = text;
  fireEvent.blur(el);
  return sent("ek:git-text-edit").at(-1)!;
}

beforeEach(() => {
  post = vi.fn();
  fakeParent = { postMessage: post };
  Object.defineProperty(window, "parent", { value: fakeParent, configurable: true });
});

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
  delete (window as unknown as Record<string, unknown>).__editkraftGitBridge;
  if (realParent) Object.defineProperty(window, "parent", realParent);
});

describe("ek:git-mark-unresolvable", () => {
  it("stellt den Text wieder her, zeigt den Hinweis und lässt kein weiteres Bearbeiten zu", () => {
    const { container } = render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    const [saddle, bridle] = Array.from(container.querySelectorAll("li")) as unknown as [HTMLElement, HTMLElement];
    const edit = editText(saddle, "Saddle XL");
    expect(saddle.textContent).toBe("Saddle XL");

    fromStudio(createMessage("ek:git-mark-unresolvable", { editIds: [edit.editId], reason: "no-source-literal" }));
    expect(saddle.textContent).toBe("Saddle");
    expect(saddle.getAttribute("data-ek-git-unresolvable")).toBe("no-source-literal");

    // Hover: Outline + Hinweis-Pill, die keine Aktion ist.
    fireEvent.mouseOver(saddle);
    expect(saddle.getAttribute("data-ek-git-hover")).toBe("unresolvable");
    expect(pill().style.display).toBe("block");
    expect(pill().textContent).toBe(TEXT_NOTICE);
    expect(pill().style.cursor).toBe("default");
    post.mockClear();
    fireEvent.click(pill());
    fireEvent.click(saddle);
    fireEvent.click(saddle, { altKey: true });
    expect(saddle.hasAttribute("contenteditable")).toBe(false);
    expect(post).not.toHaveBeenCalled();

    // Das Geschwister-Element mit demselben loc, aber anderem Text bleibt editierbar.
    expect(editText(bridle, "Bridle XL")).toMatchObject({ oldText: "Bridle", newText: "Bridle XL" });
  });

  it("nimmt mehrere Edits desselben Elements zurück – auch wenn nur der letzte genannt wird", () => {
    const { container } = render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    const saddle = container.querySelector("li")! as HTMLElement;
    editText(saddle, "One");
    const second = editText(saddle, "Two");
    fromStudio(createMessage("ek:git-mark-unresolvable", { editIds: [second.editId], reason: "r" }));
    expect(saddle.textContent).toBe("Saddle");

    // Nachbarn sehen wieder den Originaltext (context beschreibt die Originalseite).
    const h1 = container.querySelector("h1")! as HTMLElement;
    expect(editText(h1, "Store").context).toEqual({ before: null, after: "Saddle" });
  });

  it("gilt für den Rest der Sitzung: auch nach einem Re-Render des Elements", () => {
    const { container } = render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    const edit = editText(container.querySelector("li")! as HTMLElement, "Changed");
    fromStudio(createMessage("ek:git-mark-unresolvable", { editIds: [edit.editId], reason: "r" }));

    // Liste aus- und wieder einblenden: React erzeugt neue DOM-Knoten.
    fireEvent.click(container.querySelector("#toggle")!);
    expect(container.querySelector("li")).toBeNull();
    fireEvent.click(container.querySelector("#toggle")!);
    const [fresh, other] = Array.from(container.querySelectorAll("li")) as unknown as [HTMLElement, HTMLElement];
    expect(fresh.hasAttribute("data-ek-git-unresolvable")).toBe(false);

    post.mockClear();
    fireEvent.mouseOver(fresh);
    expect(pill().textContent).toBe(TEXT_NOTICE);
    fireEvent.click(fresh);
    expect(fresh.hasAttribute("contenteditable")).toBe(false);
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(other);
    expect(other.getAttribute("contenteditable")).toBe("plaintext-only");
  });

  it("formatierter Text und Bilder: zurückgesetzt und gesperrt", () => {
    const { container } = render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    const rich = container.querySelector("[data-ek-rich]")! as HTMLElement;
    fireEvent.click(rich);
    rich.innerHTML = "From <em>somewhere</em> else";
    fireEvent.input(rich);
    fireEvent.blur(rich);
    const [richEdit] = sent("ek:git-rich-edit");
    expect(richEdit).toMatchObject({ newHtml: "From <em>somewhere</em> else" });

    const img = container.querySelector("img")!;
    fireEvent.click(img);
    const [pick] = sent("ek:git-image-pick");
    fromStudio(createMessage("ek:git-image-set", { editId: pick.editId, src: "blob:new" }));

    fromStudio(
      createMessage("ek:git-mark-unresolvable", { editIds: [richEdit.editId, pick.editId], reason: "remote" }),
    );
    expect(rich.innerHTML).toBe("From <em>the API</em>");
    expect(img.getAttribute("src")).toBe("/remote.jpg");

    post.mockClear();
    fireEvent.mouseOver(rich);
    expect(pill().textContent).toBe(TEXT_NOTICE);
    fireEvent.click(rich);
    expect(rich.hasAttribute("contenteditable")).toBe(false);
    fireEvent.mouseOver(img);
    expect(pill().textContent).toBe(IMAGE_NOTICE);
    fireEvent.click(img);
    expect(post).not.toHaveBeenCalled();
  });

  it("ignoriert unbekannte editIds und Nachrichten vor dem Handshake", () => {
    const { container } = render(<Page />);
    fromStudio(createMessage("ek:git-mark-unresolvable", { editIds: ["nope"], reason: "r" }));
    fromStudio(createMessage("ek:git-hello", {}));
    fromStudio(createMessage("ek:git-mark-unresolvable", { editIds: ["nope"], reason: "r" }));
    expect(container.querySelector("[data-ek-git-unresolvable]")).toBeNull();
    const h1 = container.querySelector("h1")! as HTMLElement;
    fireEvent.click(h1);
    expect(h1.getAttribute("contenteditable")).toBe("plaintext-only");
  });

  it("ein späteres ek:git-revert desselben Edits ist wirkungslos; Unmount entfernt die Markierung", () => {
    const { container, unmount } = render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    const saddle = container.querySelector("li")! as HTMLElement;
    const edit = editText(saddle, "X");
    fromStudio(createMessage("ek:git-mark-unresolvable", { editIds: [edit.editId], reason: "r" }));
    fromStudio(createMessage("ek:git-revert", { editId: edit.editId }));
    expect(saddle.textContent).toBe("Saddle");
    document.body.appendChild(saddle);
    unmount();
    expect(saddle.hasAttribute("data-ek-git-unresolvable")).toBe(false);
    saddle.remove();
  });
});
