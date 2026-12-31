import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { render, cleanup, fireEvent } from "@testing-library/react";
import { createMessage, parseMessage } from "@editkraft/schema";
import { EditkraftSourceBridge } from "./client";
import { loadBridgeCore } from "./bridge-entry";

// Scroll-Erhalt über Preview-Reloads: ek:git-get-scroll / ek:git-scroll / ek:git-set-scroll.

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

describe("Scroll-Position", () => {
  it("vor dem Handshake: keine Antwort, kein Scrollen", () => {
    embed();
    render(<Page />);
    fromStudio(createMessage("ek:git-get-scroll", {}));
    fromStudio(createMessage("ek:git-set-scroll", { x: 0, y: 100 }));
    expect(post).not.toHaveBeenCalled();
    expect(scrollTo).not.toHaveBeenCalled();
    expect(frames).toHaveLength(0);
  });

  it("ek:git-get-scroll → ek:git-scroll mit window.scrollX/Y", () => {
    setup();
    vi.stubGlobal("scrollX", 12);
    vi.stubGlobal("scrollY", 3456.5);
    fromStudio(createMessage("ek:git-get-scroll", {}));
    const [message] = sent("ek:git-scroll");
    expect(message).toEqual({ channel: "editkraft", v: 1, type: "ek:git-scroll", x: 12, y: 3456.5 });
    expect(parseMessage(message)).toEqual(message);
    expect(post.mock.calls.at(-1)![1]).toBe(STUDIO);
  });

  it("ek:git-set-scroll: sofort, ohne Animation, und in den nächsten zwei Frames erneut", () => {
    setup();
    size({ width: 1000, height: 5000 });
    fromStudio(createMessage("ek:git-set-scroll", { x: 0, y: 1200 }));
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 0, top: 1200, behavior: "instant" });
    flushFrame();
    expect(scrollTo).toHaveBeenCalledTimes(2);
    flushFrame();
    expect(scrollTo).toHaveBeenCalledTimes(3);
    flushFrame();
    flushFrame();
    expect(scrollTo).toHaveBeenCalledTimes(3);
    expect(scrollTo.mock.calls.every(([options]) => options.top === 1200 && options.behavior === "instant")).toBe(true);
  });

  it("begrenzt auf die Dokumentgröße – in jedem Frame neu (Layout wächst nach dem Reload)", () => {
    setup();
    // Direkt nach dem Reload ist das Dokument erst 1000px hoch (Viewport 800).
    size({ width: 1000, height: 1000 });
    fromStudio(createMessage("ek:git-set-scroll", { x: 500, y: 3000 }));
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 0, top: 200, behavior: "instant" });
    size({ width: 1200, height: 2500 });
    flushFrame();
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 200, top: 1700, behavior: "instant" });
    size({ width: 1200, height: 6000 });
    flushFrame();
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 200, top: 3000, behavior: "instant" });

    // Negative Werte und ein Dokument, das kleiner als der Viewport ist.
    size({ width: 800, height: 600 });
    fromStudio(createMessage("ek:git-set-scroll", { x: -50, y: -1 }));
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 0, top: 0, behavior: "instant" });
  });

  it("ein neues ek:git-set-scroll ersetzt ausstehende Wiederholungen; Unmount bricht sie ab", () => {
    const { unmount } = setup();
    size({ width: 1000, height: 9000 });
    fromStudio(createMessage("ek:git-set-scroll", { x: 0, y: 100 }));
    fromStudio(createMessage("ek:git-set-scroll", { x: 0, y: 700 }));
    scrollTo.mockClear();
    flushFrame();
    flushFrame();
    expect(scrollTo.mock.calls.map(([options]) => options.top)).toEqual([700, 700]);

    fromStudio(createMessage("ek:git-set-scroll", { x: 0, y: 900 }));
    scrollTo.mockClear();
    unmount();
    flushFrame();
    flushFrame();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("ungültige Koordinaten werden verworfen; scrollTo ohne Options-Objekt als Fallback", () => {
    setup();
    size({ width: 1000, height: 5000 });
    for (const bad of [{ x: "0", y: 10 }, { x: 0 }, { x: Number.NaN, y: 0 }, { x: 0, y: Number.POSITIVE_INFINITY }]) {
      fromStudio({ channel: "editkraft", v: 1, type: "ek:git-set-scroll", ...bad });
    }
    expect(scrollTo).not.toHaveBeenCalled();

    // Alter Browser: die Options-Form wirft → Koordinaten-Form.
    scrollTo.mockImplementation((first: unknown) => {
      if (typeof first === "object") throw new TypeError("unsupported");
    });
    fromStudio(createMessage("ek:git-set-scroll", { x: 0, y: 40 }));
    expect(scrollTo).toHaveBeenLastCalledWith(0, 40);
  });
});
