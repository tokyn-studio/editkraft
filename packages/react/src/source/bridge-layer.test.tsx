import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { render, cleanup, fireEvent } from "@testing-library/react";
import { createMessage, parseMessage } from "@editkraft/schema";
import { EditkraftSourceBridge } from "./client";
import { loadBridgeCore } from "./bridge-entry";

// Der UI-Container der Bridge (Pill, Toolbar) über Overlays der Seite (Cookie-Banner).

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

function Page() {
  return (
    <main>
      <h1 data-ek-loc="app/page.tsx:1:0">Title</h1>
      <a href="/about" data-ek-loc="app/page.tsx:2:0">About</a>
      <div data-ek-loc="app/page.tsx:3:0" data-ek-rich="1" dangerouslySetInnerHTML={{ __html: "<p>Rich</p>" }} />
      {/* Cookie-Banner der Seite: fixiertes Overlay, als Dialog ausgezeichnet. */}
      <div id="cookie-banner" className="cookie-consent" role="dialog" aria-modal="true" style={{ position: "fixed", zIndex: 2147483647 }}>
        <p data-ek-loc="app/consent.tsx:1:0">We use cookies</p>
        <a href="/privacy" data-ek-loc="app/consent.tsx:2:0">Privacy policy</a>
        <button id="accept" type="button">
          <span data-ek-loc="app/consent.tsx:3:0">Accept</span>
        </button>
        <button id="plain" type="button" />
      </div>
      <EditkraftSourceBridge studioOrigins={[STUDIO]} />
    </main>
  );
}

function embed() {
  Object.defineProperty(window, "parent", { value: fakeParent, configurable: true });
}

function setup() {
  embed();
  const view = render(<Page />);
  fromStudio(createMessage("ek:git-hello", {}));
  const layer = document.querySelector<HTMLElement>('[data-ek-git-ui="layer"]')!;
  const pill = document.querySelector("button[data-ek-git-ui]") as HTMLButtonElement;
  const toolbar = document.querySelector("[data-ek-git-ui][role='toolbar']") as HTMLElement;
  return { ...view, layer, pill, toolbar };
}

/** Dokumentgröße und Viewport für das Clamping (jsdom layoutet nicht). */
function size(scroll: { width: number; height: number }, viewport = { width: 1000, height: 800 }) {
  const root = document.documentElement;
  for (const [key, value] of [
    ["scrollWidth", scroll.width],
    ["scrollHeight", scroll.height],
    ["clientWidth", viewport.width],
    ["clientHeight", viewport.height],
  ] as const) {
    Object.defineProperty(root, key, { value, configurable: true });
  }
}

let frames: (FrameRequestCallback | null)[];
let scrollTo: ReturnType<typeof vi.fn>;
const flushFrame = () => {
  const pending = frames;
  frames = [];
  for (const callback of pending) callback?.(0);
};

beforeEach(() => {
  post = vi.fn();
  fakeParent = { postMessage: post };
  frames = [];
  scrollTo = vi.fn();
  vi.stubGlobal("scrollTo", scrollTo);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    frames[id - 1] = null;
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
  delete (window as unknown as Record<string, unknown>).__editkraftGitBridge;
  for (const key of ["scrollWidth", "scrollHeight", "clientWidth", "clientHeight"]) {
    delete (document.documentElement as unknown as Record<string, unknown>)[key];
  }
  for (const key of ["showPopover", "hidePopover"]) {
    delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key];
  }
  if (realParent) Object.defineProperty(window, "parent", realParent);
});

describe("UI-Container über Overlays der Seite", () => {
  it("ohne Popover-API: ein 0×0-Container direkt unter <html>, höchster z-index, ohne Pointer-Events", () => {
    const { layer, pill, toolbar, unmount } = setup();
    expect(layer.parentElement).toBe(document.documentElement);
    expect(layer.hasAttribute("popover")).toBe(false);
    expect(layer.style.position).toBe("fixed");
    expect(layer.style.zIndex).toBe("2147483647");
    expect(layer.style.width).toBe("0px");
    expect(layer.style.height).toBe("0px");
    expect(layer.style.isolation).toBe("isolate");
    // Der Container fängt nie einen Klick ab; nur Pill/Toolbar reagieren.
    expect(layer.style.pointerEvents).toBe("none");
    expect(pill.parentElement).toBe(layer);
    expect(toolbar.parentElement).toBe(layer);
    expect(toolbar.style.pointerEvents).toBe("auto");
    expect(pill.style.display).toBe("none");

    fireEvent.mouseOver(document.querySelector("main a")!);
    expect(pill.style.display).toBe("block");
    expect(pill.style.pointerEvents).toBe("auto");

    unmount();
    expect(document.querySelector("[data-ek-git-ui]")).toBeNull();
    expect(document.documentElement.children.length).toBe(2); // head, body
  });

  it("mit Popover-API: Container liegt als manuelles Popover im Top-Layer und wird beim Einblenden nach oben geholt", () => {
    const calls: string[] = [];
    Object.assign(HTMLElement.prototype, {
      showPopover(this: HTMLElement) {
        calls.push(`show:${this.getAttribute("popover")}`);
      },
      hidePopover() {
        calls.push("hide");
      },
    });
    const { layer, pill } = setup();
    expect(layer.getAttribute("popover")).toBe("manual");
    expect(calls).toEqual(["show:manual"]);
    // Inline-Styles neutralisieren die UA-Styles für [popover] (inset, margin, border, padding, Hintergrund).
    expect(layer.style.margin).toBe("0px");
    expect(layer.style.padding).toBe("0px");
    expect(layer.style.borderWidth).toBe("0px");
    expect(layer.style.right).toBe("auto");
    expect(layer.style.bottom).toBe("auto");
    expect(layer.style.overflow).toBe("visible");
    expect(layer.style.pointerEvents).toBe("none");

    // Pill wird eingeblendet: Container an die Spitze des Top-Layers.
    fireEvent.mouseOver(document.querySelector("main a")!);
    expect(calls).toEqual(["show:manual", "hide", "show:manual"]);
    // Bleibt sie sichtbar (Zeiger wandert auf die Pill / dasselbe Ziel), passiert nichts weiter.
    fireEvent.mouseOver(document.querySelector("main a")!);
    fireEvent.mouseOver(pill);
    expect(calls).toHaveLength(3);

    // Formatierter Text: vor dem Fokussieren des Blocks erneut nach oben.
    fireEvent.click(document.querySelector("[data-ek-rich]")!);
    expect(calls.slice(3)).toEqual(["hide", "show:manual"]);
  });

  it("showPopover wirft: Fallback auf den z-index-Container", () => {
    Object.assign(HTMLElement.prototype, {
      showPopover() {
        throw new DOMException("not allowed", "InvalidStateError");
      },
      hidePopover: vi.fn(),
    });
    const { layer, pill } = setup();
    expect(layer.hasAttribute("popover")).toBe(false);
    fireEvent.mouseOver(document.querySelector("main a")!);
    expect(pill.style.display).toBe("block");
    expect(HTMLElement.prototype.hidePopover).not.toHaveBeenCalled();
  });

  it("Klicks auf die Seite bleiben unberührt, solange kein editierbares Element getroffen ist", () => {
    setup();
    const plain = document.querySelector("#plain")!;
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    plain.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    const onMain = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.querySelector("main")!.dispatchEvent(onMain);
    expect(onMain.defaultPrevented).toBe(false);
  });

  it("Inhalte in role=dialog / aria-modal / Consent-Containern zählen mit und sind editierbar wie alles andere", () => {
    const { pill } = setup();
    // 3 auf der Seite + 3 im Banner.
    expect(sent("ek:git-ready")[0].annotated).toBe(6);
    const banner = document.querySelector("#cookie-banner")!;

    const text = banner.querySelector("p")!;
    fireEvent.mouseOver(text);
    expect(text.getAttribute("data-ek-git-hover")).toBe("text");
    fireEvent.click(text);
    expect(text.getAttribute("contenteditable")).toBe("plaintext-only");
    text.textContent = "This site uses cookies";
    fireEvent.blur(text);
    expect(sent("ek:git-text-edit")[0]).toMatchObject({
      loc: "app/consent.tsx:1:0",
      oldText: "We use cookies",
      newText: "This site uses cookies",
      context: { before: "About", after: "Privacy policy" },
    });

    // Der "Accept"-Button funktioniert normal (die Bridge greift nicht ein) …
    const accept = banner.querySelector("#accept")!;
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    accept.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    // … und sein Text ist über die Pill editierbar.
    fireEvent.mouseOver(accept);
    expect(pill.style.display).toBe("block");
    expect(pill.textContent).toBe("Edit text");
    fireEvent.click(pill);
    expect(accept.querySelector("span")!.hasAttribute("contenteditable")).toBe(true);
  });
});
