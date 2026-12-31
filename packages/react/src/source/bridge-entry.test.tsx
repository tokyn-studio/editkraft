import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { render, cleanup } from "@testing-library/react";
import { createMessage } from "@editkraft/schema";

/**
 * Der Einstieg lädt den Kern (`bridge-core.tsx`) NUR im iframe und NUR nach dem
 * Handshake einer erlaubten Studio-Origin. Der Kern ist hier gemockt: gezählt
 * wird, wie oft das Modul geladen und die Bridge gestartet wird.
 *
 * Die Tests bauen aufeinander auf (Modulzustand: der Kern wird pro Seiten-Load
 * einmal geladen) und laufen deshalb in dieser Reihenfolge.
 */
const mocks = vi.hoisted(() => ({
  loads: 0,
  failNext: false,
  createBridge: vi.fn(),
  destroy: vi.fn(),
  navigated: vi.fn(),
}));

vi.mock("./bridge-core", () => {
  mocks.loads++;
  if (mocks.failNext) {
    mocks.failNext = false;
    throw new Error("chunk load failed");
  }
  return { createBridge: mocks.createBridge };
});

import { EditkraftSourceBridge } from "./client";
import { EditkraftSourceBridge as NextBridge } from "./bridge";

vi.mock("next/navigation", () => ({ usePathname: () => "/from-next" }));

const STUDIO = "https://studio.editkraft.test";
const realParent = Object.getOwnPropertyDescriptor(window, "parent");
const fakeParent = { postMessage: vi.fn() };

function embed() {
  Object.defineProperty(window, "parent", { value: fakeParent, configurable: true });
}

function message(data: unknown, origin = STUDIO, source: unknown = fakeParent) {
  const event = new MessageEvent("message", { data, origin });
  Object.defineProperty(event, "source", { value: source });
  act(() => {
    window.dispatchEvent(event);
  });
}

/** Lässt das dynamische import() und die daran hängenden Promises durchlaufen. */
async function settle() {
  await act(async () => {
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  mocks.createBridge.mockReset();
  mocks.destroy.mockReset();
  mocks.navigated.mockReset();
  mocks.createBridge.mockImplementation(() => ({ destroy: mocks.destroy, navigated: mocks.navigated }));
});

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
  if (realParent) Object.defineProperty(window, "parent", realParent);
});

describe("Bridge-Einstieg: der Kern wird nur im Studio-iframe nachgeladen", () => {
  it("außerhalb eines iframes: kein Listener, kein Laden – auch nicht bei einem Hello", async () => {
    const add = vi.spyOn(window, "addEventListener");
    render(<EditkraftSourceBridge studioOrigins={[STUDIO]} />);
    expect(add.mock.calls.filter(([type]) => type === "message")).toEqual([]);
    add.mockRestore();
    message(createMessage("ek:git-hello", {}), STUDIO, window);
    await settle();
    expect(mocks.loads).toBe(0);
    expect(mocks.createBridge).not.toHaveBeenCalled();
  });

  it("im iframe ohne (gültigen) Handshake: kein Laden", async () => {
    embed();
    window.sessionStorage.setItem("editkraft:git-studio-origin", "https://evil.test");
    render(<EditkraftSourceBridge studioOrigins={[STUDIO]} />);
    message(createMessage("ek:git-hello", {}), "https://evil.test");
    message(createMessage("ek:git-hello", {}), STUDIO, {});
    message({ type: "ek:git-hello" });
    message({ channel: "editkraft", v: 2, type: "ek:git-hello" });
    message(createMessage("ek:git-revert", { editId: "e1" }));
    message("ek:git-hello");
    await settle();
    expect(mocks.loads).toBe(0);
    expect(mocks.createBridge).not.toHaveBeenCalled();
  });

  it("ohne erlaubte Origins: kein Laden", async () => {
    embed();
    render(<EditkraftSourceBridge studioOrigins={[]} />);
    message(createMessage("ek:git-hello", {}));
    await settle();
    expect(mocks.loads).toBe(0);
  });

  it("Unmount, bevor der Kern geladen ist: die Bridge startet nicht mehr; Ladefehler → nächstes Hello versucht es erneut", async () => {
    embed();
    mocks.failNext = true;
    const first = render(<EditkraftSourceBridge studioOrigins={[STUDIO]} />);
    message(createMessage("ek:git-hello", {}));
    await settle();
    expect(mocks.loads).toBe(1);
    expect(mocks.createBridge).not.toHaveBeenCalled();

    // Das Studio wiederholt sein Hello: neuer Versuch – diesmal wird vorher unmountet.
    message(createMessage("ek:git-hello", {}));
    first.unmount();
    await settle();
    expect(mocks.loads).toBe(2);
    expect(mocks.createBridge).not.toHaveBeenCalled();
  });

  it("Handshake einer erlaubten Origin: startet die Bridge genau einmal und reicht das Hello durch", async () => {
    embed();
    const unwrap = vi.fn(() => "/unwrapped.png");
    const view = render(<EditkraftSourceBridge studioOrigins={[STUDIO]} unwrapImageSrc={unwrap} />);
    message(createMessage("ek:git-hello", {}));
    message(createMessage("ek:git-hello", {}));
    await settle();
    message(createMessage("ek:git-hello", {}));
    await settle();

    expect(mocks.loads).toBe(2); // Modul ist seit dem vorigen Test geladen
    expect(mocks.createBridge).toHaveBeenCalledTimes(1);
    const [origins, options, hello] = mocks.createBridge.mock.calls[0]!;
    expect(origins).toEqual([STUDIO]);
    expect(hello).toBe(STUDIO);
    expect(typeof options.watchNavigation).toBe("function");
    expect(options.unwrapImageSrc("/x.png", document.createElement("img"))).toBe("/unwrapped.png");

    view.unmount();
    expect(mocks.destroy).toHaveBeenCalledTimes(1);
  });

  it("Reload im iframe: gemerkte, erlaubte Origin startet ohne Hello (still – kein hello-Argument)", async () => {
    embed();
    window.sessionStorage.setItem("editkraft:git-studio-origin", STUDIO);
    render(<EditkraftSourceBridge studioOrigins={[STUDIO]} />);
    await settle();
    expect(mocks.createBridge).toHaveBeenCalledTimes(1);
    expect(mocks.createBridge.mock.calls[0]![2]).toBeUndefined();
  });

  it("Next-Einstieg: gleicher Ablauf, meldet den Router-Pfad an die gestartete Bridge", async () => {
    embed();
    const view = render(<NextBridge studioOrigins={STUDIO} />);
    expect(mocks.createBridge).not.toHaveBeenCalled();
    message(createMessage("ek:git-hello", {}));
    await settle();
    expect(mocks.createBridge).toHaveBeenCalledTimes(1);
    expect(mocks.createBridge.mock.calls[0]![0]).toEqual([STUDIO]);
    expect(mocks.createBridge.mock.calls[0]![1].watchNavigation).toBeUndefined();
    view.rerender(<NextBridge studioOrigins={STUDIO} />);
    view.unmount();
    expect(mocks.destroy).toHaveBeenCalledTimes(1);
  });
});
