import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { render, cleanup, fireEvent } from "@testing-library/react";
import { createMessage } from "@editkraft/schema";
import { EditkraftSourceBridge } from "./client";
import { loadBridgeCore } from "./bridge-entry";

// Der Kern wird in Produktion erst nach dem Handshake per import() nachgeladen.
// Hier vorab laden: danach startet der Einstieg ihn synchronisiert mit dem Hello.
beforeAll(async () => {
  await loadBridgeCore();
});

const STUDIO = "https://studio.editkraft.test";
const realParent = Object.getOwnPropertyDescriptor(window, "parent");
const START = window.location.pathname;

let post: ReturnType<typeof vi.fn>;
let fakeParent: { postMessage: ReturnType<typeof vi.fn> };

function embed() {
  Object.defineProperty(window, "parent", { value: fakeParent, configurable: true });
}

function fromStudio(message: unknown, origin = STUDIO) {
  const event = new MessageEvent("message", { data: message, origin });
  Object.defineProperty(event, "source", { value: fakeParent });
  act(() => {
    window.dispatchEvent(event);
  });
}

/** Führt die Navigation aus und wartet den einen Task ab, nach dem die Bridge meldet. */
async function navigate(run: () => void) {
  await act(async () => {
    run();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function sent(type: string) {
  return post.mock.calls.map((call) => call[0]).filter((message) => message.type === type);
}

function Page(props: { unwrap?: (src: string) => string | null }) {
  return (
    <main>
      <h1 data-ek-loc="src/App.tsx:3:6">Hello</h1>
      <img data-ek-loc="src/App.tsx:4:6" src="/_next/image?url=%2Fhero.jpg&w=640" alt="Hero" />
      <EditkraftSourceBridge
        studioOrigins={[STUDIO]}
        {...(props.unwrap ? { unwrapImageSrc: props.unwrap } : {})}
      />
    </main>
  );
}

const ownsHistoryMethods = () =>
  Object.prototype.hasOwnProperty.call(window.history, "pushState") ||
  Object.prototype.hasOwnProperty.call(window.history, "replaceState");

beforeEach(() => {
  post = vi.fn();
  fakeParent = { postMessage: post };
});

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
  delete (window as unknown as Record<string, unknown>).__editkraftGitBridge;
  if (realParent) Object.defineProperty(window, "parent", realParent);
  window.history.replaceState(null, "", START);
});

describe("EditkraftSourceBridge (routerunabhängig, @editkraft/react/source/client)", () => {
  it("importiert nichts aus next/* – weder der Einstieg noch der Kern", () => {
    for (const file of ["client.tsx", "bridge-entry.ts", "bridge-core.tsx", "git-hello.ts", "git-protocol.ts", "rich.ts"]) {
      const code = readFileSync(path.join(__dirname, file), "utf8");
      expect(code).not.toMatch(/from\s+["']next(\/|["'])/);
      expect(code).not.toMatch(/require\(["']next/);
    }
  });

  it("außerhalb eines iframes und vor dem Handshake wird die History-API nicht angefasst", async () => {
    const pushState = window.history.pushState;
    render(<Page />);
    expect(window.history.pushState).toBe(pushState);
    expect(ownsHistoryMethods()).toBe(false);
    cleanup();

    embed();
    render(<Page />);
    expect(window.history.pushState).toBe(pushState);
    expect(ownsHistoryMethods()).toBe(false);
    await navigate(() => window.history.pushState(null, "", "/before-hello"));
    expect(post).not.toHaveBeenCalled();
  });

  it("Handshake → ready; pushState/replaceState/popstate melden ek:git-navigated", async () => {
    embed();
    render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    expect(sent("ek:git-ready")).toEqual([
      createMessage("ek:git-ready", { pathname: START, annotated: 2, features: expect.arrayContaining(["canvas"]), instance: expect.any(String) }),
    ]);

    await navigate(() => window.history.pushState(null, "", "/about"));
    expect(sent("ek:git-navigated").at(-1)).toEqual(createMessage("ek:git-navigated", { pathname: "/about" }));
    expect(post.mock.calls.at(-1)![1]).toBe(STUDIO);

    await navigate(() => window.history.replaceState(null, "", "/contact"));
    expect(sent("ek:git-navigated").at(-1)).toMatchObject({ pathname: "/contact" });

    // Gleicher Pfad (nur Query/Hash): keine Meldung.
    await navigate(() => window.history.pushState(null, "", "/contact?tab=2#x"));
    expect(sent("ek:git-navigated")).toHaveLength(2);

    // Zurück/Vor: der Browser hat den Pfad geändert und feuert popstate. jsdom
    // navigiert bei history.back() nicht synchron – daher Pfad + Event von Hand,
    // am Patch vorbei über den Prototyp.
    await navigate(() => {
      History.prototype.replaceState.call(window.history, null, "", "/back-target");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(sent("ek:git-navigated").at(-1)).toMatchObject({ pathname: "/back-target" });
    expect(sent("ek:git-navigated")).toHaveLength(3);

    // Ein Hello nach dem Routenwechsel wird mit dem neuen Pfad beantwortet.
    fromStudio(createMessage("ek:git-hello", {}));
    expect(sent("ek:git-ready").at(-1)).toMatchObject({ pathname: "/back-target" });
  });

  it("meldet einen Task später und fasst Redirect-Ketten zu einer Meldung zusammen", async () => {
    embed();
    render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    await navigate(() => {
      window.history.pushState(null, "", "/old");
      // Synchron ist noch nichts gemeldet: der Router rendert erst nach pushState.
      expect(sent("ek:git-navigated")).toHaveLength(0);
      window.history.replaceState(null, "", "/new");
    });
    expect(sent("ek:git-navigated")).toEqual([createMessage("ek:git-navigated", { pathname: "/new" })]);
  });

  it("gibt Argumente und Rückgabewert der History-Methoden unverändert weiter", () => {
    embed();
    render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    window.history.pushState({ a: 1 }, "", "/state");
    expect(window.history.state).toEqual({ a: 1 });
    expect(window.location.pathname).toBe("/state");
  });

  it("Unmount stellt die History-API exakt wieder her", async () => {
    const pushState = window.history.pushState;
    const replaceState = window.history.replaceState;
    embed();
    const { unmount } = render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    expect(window.history.pushState).not.toBe(pushState);
    unmount();
    expect(window.history.pushState).toBe(pushState);
    expect(window.history.replaceState).toBe(replaceState);
    expect(ownsHistoryMethods()).toBe(false);
    post.mockClear();
    await navigate(() => {
      window.history.pushState(null, "", "/after-unmount");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(post).not.toHaveBeenCalled();
  });

  it("eine beim Unmount noch ausstehende Meldung wird verworfen", async () => {
    embed();
    const { unmount } = render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    post.mockClear();
    await navigate(() => {
      window.history.pushState(null, "", "/pending");
      unmount();
    });
    expect(post).not.toHaveBeenCalled();
  });

  it("lässt einen späteren fremden Patch intakt und verstummt nur selbst", async () => {
    embed();
    const { unmount } = render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    const ours = window.history.pushState;
    const foreign = vi.fn(function (this: History, ...args: Parameters<History["pushState"]>) {
      return ours.apply(this, args);
    });
    window.history.pushState = foreign;
    try {
      unmount();
      expect(window.history.pushState).toBe(foreign); // nicht überschrieben
      post.mockClear();
      await navigate(() => window.history.pushState(null, "", "/foreign"));
      expect(foreign).toHaveBeenCalledOnce();
      expect(window.location.pathname).toBe("/foreign"); // Kette funktioniert weiter
      expect(post).not.toHaveBeenCalled();
    } finally {
      delete (window.history as unknown as Record<string, unknown>).pushState;
    }
  });

  it("ein bereits vorhandener fremder Patch wird beim Aufräumen wieder eingesetzt", () => {
    const native = window.history.pushState;
    const foreign = function (this: History, ...args: Parameters<History["pushState"]>) {
      return native.apply(this, args);
    };
    window.history.pushState = foreign;
    try {
      embed();
      const { unmount } = render(<Page />);
      fromStudio(createMessage("ek:git-hello", {}));
      expect(window.history.pushState).not.toBe(foreign);
      unmount();
      expect(window.history.pushState).toBe(foreign);
    } finally {
      delete (window.history as unknown as Record<string, unknown>).pushState;
    }
  });

  it("Bild-URLs bleiben ohne unwrapImageSrc wie geschrieben; mit Funktion wird zurückgeführt", () => {
    embed();
    const first = render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    fireEvent.click(first.container.querySelector("img")!);
    expect(sent("ek:git-image-pick")[0]).toMatchObject({ src: "/_next/image?url=%2Fhero.jpg&w=640" });
    first.unmount();

    post.mockClear();
    const unwrap = vi.fn((src: string) => new URL(src, "https://x.test").searchParams.get("url"));
    const second = render(<Page unwrap={unwrap} />);
    fireEvent.click(second.container.querySelector("img")!);
    expect(sent("ek:git-image-pick")[0]).toMatchObject({ src: "/hero.jpg" });
    expect(unwrap).toHaveBeenCalledWith("/_next/image?url=%2Fhero.jpg&w=640", expect.any(HTMLImageElement));
  });

  it("eine werfende oder leere unwrapImageSrc-Funktion fällt auf das Attribut zurück", () => {
    embed();
    const { container } = render(
      <Page
        unwrap={() => {
          throw new Error("boom");
        }}
      />,
    );
    fromStudio(createMessage("ek:git-hello", {}));
    fireEvent.click(container.querySelector("img")!);
    expect(sent("ek:git-image-pick")[0]).toMatchObject({ src: "/_next/image?url=%2Fhero.jpg&w=640" });
  });

  it("Text-Edit funktioniert wie im Next-Einstieg", () => {
    embed();
    const { container } = render(<Page />);
    fromStudio(createMessage("ek:git-hello", {}));
    const h1 = container.querySelector("h1")!;
    fireEvent.click(h1);
    h1.textContent = "Hi";
    fireEvent.blur(h1);
    expect(sent("ek:git-text-edit")[0]).toMatchObject({ loc: "src/App.tsx:3:6", oldText: "Hello", newText: "Hi" });
  });
});
