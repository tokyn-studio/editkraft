import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, useState } from "react";
import { render, cleanup, fireEvent } from "@testing-library/react";
import { createMessage, parseMessage } from "@editkraft/schema";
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

const LIST = "src/components/Team.tsx:9:12";

function Page({ team = ["Ada", "Bob", "Cyd"] }: { team?: string[] }) {
  return (
    <main data-ek-section-list="1a2b3c4d;app/page.tsx;4:6,5:6,6:6">
      <section data-ek-section="app/page.tsx:4:6" id="hero">
        <h1 data-ek-loc="app/page.tsx:4:30">Welcome</h1>
      </section>
      {/* Komponente: kein data-ek-section, aber Inhalt aus ihrer Datei */}
      <section>
        <h2 data-ek-loc="src/components/Team.tsx:7:6">Our team</h2>
        <ul>
          {team.map((name, i) => (
            <li key={i} id={`m${i}`} data-ek-list={LIST} data-ek-item="" data-ek-list-src="team">
              <h3 data-ek-loc="src/components/Team.tsx:10:8">{name}</h3>
              <a href="/more" data-ek-loc="src/components/Team.tsx:11:8">
                More
              </a>
              <img data-ek-loc="src/components/Team.tsx:12:8" src={`/team/${name}.jpg`} alt="" />
            </li>
          ))}
        </ul>
      </section>
      <section data-ek-section="app/page.tsx:6:6" data-ek-hidden="true" hidden>
        <h2 data-ek-loc="app/page.tsx:6:30">Archive</h2>
      </section>
      <EditkraftSourceBridge studioOrigins={[STUDIO]} />
    </main>
  );
}

const names = () => Array.from(document.querySelectorAll("li:not([data-ek-git-removed]) h3")).map((el) => el.textContent);
const headings = () => Array.from(document.querySelectorAll("main > section")).map((el) => el.querySelector("h1,h2")!.textContent);
const button = (command: string) => document.querySelector<HTMLButtonElement>(`[data-ek-git-structure="${command}"]`)!;
const visible = (command: string) => (button(command)?.parentElement?.style.display ?? "none") !== "none";
const sent = (type: string) =>
  post.mock.calls.map((call) => call[0]).filter((message) => message.type === type);
const over = (el: Element) => fireEvent.mouseOver(el);
const item = (name: string) => Array.from(document.querySelectorAll("li h3")).find((el) => el.textContent === name)!;

function start(enabled = true) {
  const view = render(<Page />);
  fromStudio(createMessage("ek:git-hello", {}));
  if (enabled) fromStudio(createMessage("ek:git-structure", { enabled: true }));
  return view;
}

beforeEach(() => {
  post = vi.fn();
  fakeParent = { postMessage: post };
  Object.defineProperty(window, "parent", { value: fakeParent, configurable: true });
  window.sessionStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  if (realParent) Object.defineProperty(window, "parent", realParent);
  vi.useRealTimers();
});

describe("Struktur: Freischaltung", () => {
  it("ohne ek:git-structure erscheinen keine Werkzeuge", () => {
    start(false);
    over(item("Ada"));
    expect(visible("item-up")).toBe(false);
    expect(document.querySelector("[data-ek-git-ghost]")).toBeNull();
  });

  it("enabled:false blendet sie wieder aus", () => {
    start();
    over(item("Ada"));
    expect(visible("item-up")).toBe(true);
    fromStudio(createMessage("ek:git-structure", { enabled: false }));
    expect(visible("item-up")).toBe(false);
  });
});

describe("Struktur: Listen", () => {
  it("benennt die Liste nach der letzten Überschrift davor", () => {
    start();
    const section = document.querySelector("ul")!.parentElement!;
    section.insertAdjacentHTML("afterbegin", "<h2>Page title</h2>");
    section.insertAdjacentHTML("beforeend", "<h2>Next topic</h2>");
    over(item("Cyd"));
    fireEvent.click(button("item-up"));
    expect(sent("ek:git-list-op")[0].label).toBe("Our team");
  });

  it("verschiebt, meldet eine schema-gültige Nachricht und nimmt zurück", () => {
    start();
    const before = document.querySelector("ul")!.innerHTML;
    over(item("Cyd"));
    fireEvent.click(button("item-up"));
    expect(names()).toEqual(["Ada", "Cyd", "Bob"]);
    const [message] = sent("ek:git-list-op");
    expect(message).toMatchObject({
      listLoc: LIST,
      listSrc: "team",
      op: "move",
      index: 2,
      toIndex: 1,
      count: 3,
      itemFingerprint: { texts: ["Cyd", "More"], images: ["/team/Cyd.jpg"] },
      label: "Our team",
    });
    expect(parseMessage(message)).toEqual(message);
    fromStudio(createMessage("ek:git-revert", { editId: message.editId }));
    document.querySelectorAll("li, h3").forEach((el) => ["flash", "hover"].forEach((n) => el.removeAttribute(`data-ek-git-${n}`)));
    expect(document.querySelector("ul")!.innerHTML).toBe(before);
  });

  it("dupliziert ohne doppelte ids; Texte im Klon sind nicht editierbar", () => {
    start();
    over(item("Ada"));
    fireEvent.click(button("item-duplicate"));
    expect(names()).toEqual(["Ada", "Ada", "Bob", "Cyd"]);
    expect(document.querySelectorAll("#m0")).toHaveLength(1);
    const clone = document.querySelector("[data-ek-git-preview]")!;
    fireEvent.click(clone.querySelector("h3")!);
    expect(document.querySelector("[contenteditable]")).toBeNull();
    // Der Link im Klon navigiert nicht weg.
    expect(fireEvent.click(clone.querySelector("a")!)).toBe(false);
  });

  it("entfernt nur optisch und nie den letzten Eintrag", () => {
    start();
    for (const name of ["Ada", "Bob"]) {
      over(item(name));
      fireEvent.click(button("item-remove"));
    }
    expect(names()).toEqual(["Cyd"]);
    expect(document.querySelectorAll("li")).toHaveLength(3);
    expect(sent("ek:git-list-op").map((m) => [m.op, m.index, m.count])).toEqual([
      ["remove", 0, 3],
      ["remove", 0, 2],
    ]);
    over(item("Cyd"));
    expect(button("item-remove").disabled).toBe(true);
  });

  it("fügt am Ende einen Eintrag mit Platzhaltern hinzu", () => {
    start();
    over(item("Ada"));
    fireEvent.click(button("item-add"));
    expect(names()).toEqual(["Ada", "Bob", "Cyd", "New item"]);
    expect(sent("ek:git-list-op")[0]).toMatchObject({ op: "add", index: 2, count: 3 });
  });

  it("Zurücknehmen einer früheren Operation nimmt die späteren derselben Liste mit", () => {
    start();
    over(item("Ada"));
    fireEvent.click(button("item-down"));
    fireEvent.click(button("item-down"));
    expect(names()).toEqual(["Bob", "Cyd", "Ada"]);
    const [first] = sent("ek:git-list-op");
    fromStudio(createMessage("ek:git-revert", { editId: first.editId }));
    expect(names()).toEqual(["Ada", "Bob", "Cyd"]);
  });

  it("mark-unresolvable nimmt zurück und sperrt die Liste", () => {
    start();
    over(item("Ada"));
    fireEvent.click(button("item-down"));
    fromStudio(
      createMessage("ek:git-mark-unresolvable", { editIds: [sent("ek:git-list-op")[0].editId], reason: "not-a-list" }),
    );
    expect(names()).toEqual(["Ada", "Bob", "Cyd"]);
    over(item("Ada"));
    expect(visible("item-up")).toBe(false);
    // Die Sektion darum bleibt bedienbar.
    expect(visible("section-up")).toBe(true);
  });

  it("Text-Edits melden nach einem Verschieben die Position im QUELLTEXT", () => {
    start();
    over(item("Cyd"));
    fireEvent.click(button("item-up"));
    fireEvent.click(button("item-up"));
    expect(names()).toEqual(["Cyd", "Ada", "Bob"]);
    over(item("Ada"));
    fireEvent.click(button("item-duplicate"));
    const link = item("Cyd").parentElement!.querySelector("a")!;
    fireEvent.click(link, { altKey: true });
    link.textContent = "Read more";
    fireEvent.keyDown(link, { key: "Enter" });
    expect(sent("ek:git-text-edit")[0]).toMatchObject({
      oldText: "More",
      occurrence: { index: 2, total: 3 },
      context: { before: "Cyd" },
    });
    // Der Fingerabdruck nennt weiter den Originaltext.
    over(item("Cyd"));
    fireEvent.click(button("item-down"));
    expect(sent("ek:git-list-op").at(-1).itemFingerprint.texts).toEqual(["Cyd", "More"]);
  });

  it("Tastatur: Einstieg, Pfeiltasten zum nächsten Eintrag, Escape zurück", () => {
    start();
    const launcher = Array.from(document.querySelectorAll("button")).find((b) => b.textContent === "Arrange lists and sections")!;
    expect(launcher.style.pointerEvents).toBe("none");
    act(() => launcher.focus());
    expect(launcher.style.opacity).toBe("1");
    fireEvent.click(launcher);
    expect(button("section-down").parentElement!.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(button("section-up").parentElement!.textContent).toContain("Our team");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(document.activeElement).toBe(launcher);
    expect(visible("section-up")).toBe(false);
  });
});

describe("Struktur: die Seite rendert neu", () => {
  let setTeam: (team: string[]) => void;
  function Live({ byIndex = false }: { byIndex?: boolean }) {
    const [team, set] = useState(["Ada", "Bob", "Cyd"]);
    setTeam = set;
    return (
      <main>
        <ul>
          {team.map((name, i) => (
            <li key={byIndex ? i : name} data-ek-list={LIST} data-ek-item="" data-ek-list-src="team">
              <h3 data-ek-loc="src/components/Team.tsx:10:8">{name}</h3>
            </li>
          ))}
        </ul>
        <EditkraftSourceBridge studioOrigins={[STUDIO]} />
      </main>
    );
  }
  const live = (byIndex = false) => {
    render(<Live byIndex={byIndex} />);
    fromStudio(createMessage("ek:git-hello", {}));
    fromStudio(createMessage("ek:git-structure", { enabled: true }));
  };
  const rerender = async (team: string[]) => {
    await act(async () => setTeam(team));
    await act(async () => {});
  };

  it("ein verschobener, von der Seite entfernter Eintrag kommt beim Zurücknehmen nicht wieder", async () => {
    live();
    over(item("Bob"));
    fireEvent.click(button("item-up"));
    act(() => setTeam(["Ada", "Cyd"]));
    // Noch vor dem Aufräumen: die Rücknahme setzt den gelösten Knoten nicht wieder ein.
    fromStudio(createMessage("ek:git-revert", { editId: sent("ek:git-list-op")[0].editId }));
    expect(names()).toEqual(["Ada", "Cyd"]);
    await rerender([]);
    expect(names()).toEqual([]);
  });

  it("Klone verschwinden, neue Reihenfolge der Seite gilt", async () => {
    live();
    over(item("Bob"));
    fireEvent.click(button("item-duplicate"));
    await rerender(["Ada"]);
    expect(names()).toEqual(["Ada"]);
    await rerender(["Dan", "Ada", "Bob"]);
    expect(names()).toEqual(["Dan", "Ada", "Bob"]);
    over(item("Bob"));
    fireEvent.click(button("item-up"));
    await rerender(["Eve", "Dan", "Ada", "Bob"]);
    expect(names()).toEqual(["Eve", "Dan", "Ada", "Bob"]);
  });

  it("derselbe Knoten zeigt einen anderen Eintrag (Index-Keys): Entfernen gilt nicht mehr", async () => {
    live(true);
    over(item("Ada"));
    fireEvent.click(button("item-remove"));
    await act(async () => {});
    expect(names()).toEqual(["Bob", "Cyd"]);
    await rerender(["Xia", "Yan", "Zoe"]);
    expect(names()).toEqual(["Xia", "Yan", "Zoe"]);
  });

  it("zusammengesetzte Texte belegen den Eintrag, wenn es keinen einfachen gibt", () => {
    render(
      <ul>
        {["Ada", "Bob"].map((name) => (
          <li key={name} data-ek-loc="a.tsx:1:1" data-ek-mixed="1" data-ek-list={LIST} data-ek-item="">
            {name} – {"Dev"}
          </li>
        ))}
        <EditkraftSourceBridge studioOrigins={[STUDIO]} />
      </ul>,
    );
    fromStudio(createMessage("ek:git-hello", {}));
    fromStudio(createMessage("ek:git-structure", { enabled: true }));
    over(document.querySelector("li")!);
    fireEvent.click(button("item-down"));
    expect(sent("ek:git-list-op")[0].itemFingerprint).toEqual({ texts: ["Ada – Dev"], images: [] });
  });
});

describe("Struktur: Sektionen", () => {
  it("verschiebt eine Komponente und nennt deren Dateien", () => {
    start();
    over(document.querySelector("main > section:nth-of-type(2) h2")!);
    fireEvent.click(button("section-up"));
    expect(headings()).toEqual(["Our team", "Welcome", "Archive"]);
    const [message] = sent("ek:git-section-op");
    expect(message).toMatchObject({
      sectionLoc: "app/page.tsx:5:6",
      op: "move",
      index: 1,
      toIndex: 0,
      count: 3,
      sectionsKey: "1a2b3c4d",
      files: ["src/components/Team.tsx"],
      label: "Our team",
    });
    expect(parseMessage(message)).toEqual(message);
    // Komponenten lassen sich nicht ausblenden.
    expect(button("section-toggle").disabled).toBe(true);
    fromStudio(createMessage("ek:git-revert", { editId: message.editId }));
    expect(headings()).toEqual(["Welcome", "Our team", "Archive"]);
  });

  it("blendet eine Host-Sektion aus und wieder ein", () => {
    start();
    const hero = document.querySelector("#hero")!;
    over(hero);
    fireEvent.click(button("section-toggle"));
    expect(hero.hasAttribute("data-ek-git-ghost")).toBe(true);
    expect(sent("ek:git-section-op")[0]).toMatchObject({ op: "hide", sectionLoc: "app/page.tsx:4:6" });
    expect(button("section-toggle").textContent).toBe("Show");
    fromStudio(createMessage("ek:git-revert", { editId: sent("ek:git-section-op")[0].editId }));
    expect(hero.hasAttribute("data-ek-git-ghost")).toBe(false);
  });

  it("zeigt im Quelltext ausgeblendete Sektionen blass und bietet Show an", () => {
    start();
    const archive = document.querySelector("main > section:nth-of-type(3)")!;
    expect(archive.getAttribute("data-ek-git-ghost")).toBe("hidden");
    over(archive);
    fireEvent.click(button("section-toggle"));
    expect(archive.hasAttribute("hidden")).toBe(false);
    const [message] = sent("ek:git-section-op");
    expect(message.op).toBe("show");
    fromStudio(createMessage("ek:git-revert", { editId: message.editId }));
    expect(archive.hasAttribute("hidden")).toBe(true);
    expect(archive.getAttribute("data-ek-git-ghost")).toBe("hidden");
  });

  it("stimmt die Zahl der Elemente nicht mit dem Quelltext überein, gibt es keine Griffe", () => {
    render(
      <main data-ek-section-list="1a2b3c4d;app/page.tsx;4:6,5:6">
        <section>A</section>
        <EditkraftSourceBridge studioOrigins={[STUDIO]} />
      </main>,
    );
    fromStudio(createMessage("ek:git-hello", {}));
    fromStudio(createMessage("ek:git-structure", { enabled: true }));
    over(document.querySelector("main > section")!);
    expect(visible("section-up")).toBe(false);
  });

  it("räumt beim Abbau alles auf", () => {
    const view = start();
    over(item("Cyd"));
    fireEvent.click(button("item-up"));
    const list = document.querySelector("ul")!;
    view.unmount();
    expect(Array.from(list.querySelectorAll("h3")).map((el) => el.textContent)).toEqual(["Ada", "Bob", "Cyd"]);
    expect(document.querySelector("[data-ek-git-structure]")).toBeNull();
  });
});

describe("Struktur: nur anbieten, was das Studio erlaubt (`checked`)", () => {
  const shown = (command: string) => visible(command) && button(command).style.display !== "none";
  const bar = () => ["item-up", "item-down", "item-duplicate", "item-remove", "item-add"].filter(shown);
  const answer = (add: boolean, ...items: ("move" | "duplicate" | "remove")[][]) => {
    const { lists } = sent("ek:git-lists").at(-1);
    fromStudio(createMessage("ek:git-list-tools", { lists: [{ id: lists[0].id, add, items }] }));
  };
  const begin = (page = <Page />) => {
    const view = render(page);
    fromStudio(createMessage("ek:git-hello", {}));
    fromStudio(createMessage("ek:git-structure", { enabled: true, checked: true }));
    return view;
  };

  it("fragt einmal nach allen Listen; bis zur Antwort keine Werkzeuge, danach sofort unter dem Zeiger", () => {
    begin();
    const [message, ...more] = sent("ek:git-lists");
    expect(more).toEqual([]);
    expect(parseMessage(message)).toEqual(message);
    expect(message.lists).toEqual([
      expect.objectContaining({
        listLoc: LIST,
        listSrc: "team",
        items: ["Ada", "Bob", "Cyd"].map((name) => ({ texts: [name, "More"], images: [`/team/${name}.jpg`] })),
      }),
    ]);
    over(item("Bob"));
    over(item("Ada"));
    expect(sent("ek:git-lists")).toHaveLength(1);
    expect(bar()).toEqual([]);
    // Die Sektion darum herum ist davon unabhängig.
    expect(visible("section-up")).toBe(true);
    answer(true, ["move", "duplicate", "remove"], ["move"], []);
    expect(bar()).toEqual(["item-up", "item-down", "item-duplicate", "item-remove", "item-add"]);
    over(item("Bob"));
    expect(bar()).toEqual(["item-up", "item-down", "item-add"]);
    over(item("Cyd"));
    expect(bar()).toEqual(["item-add"]);
  });

  it("nichts erlaubt → keine Leiste, nicht im Tastatur-Einstieg, keine erneute Anfrage", () => {
    begin(
      <div>
        <Page />
      </div>,
    );
    answer(false, [], [], []);
    over(item("Ada"));
    expect(bar()).toEqual([]);
    expect(sent("ek:git-lists")).toHaveLength(1);
    expect(sent("ek:git-list-op")).toEqual([]);
  });

  it("gleich aussehende Einträge: statt der Werkzeuge steht dort, was hilft – sonst kein Hinweis", () => {
    const twinPage = () => <Page team={["Ada", "Bob", "Bob"]} />;
    const hint = () => {
      const el = Array.from(document.querySelectorAll<HTMLElement>("[data-ek-git-ui] b")).find((node) => /^Change this item's text/.test(node.textContent ?? ""))!;
      return !el.hidden && el.parentElement!.style.display !== "none";
    };
    const second = () => document.querySelectorAll("li h3")[2]!;
    const view = begin(twinPage());
    over(second());
    expect(hint()).toBe(false);
    answer(false, ["move", "remove"], [], []);
    expect(hint()).toBe(true);
    expect(bar()).toEqual([]);
    over(item("Ada"));
    expect(hint()).toBe(false);
    expect(bar()).toEqual(["item-up", "item-down", "item-remove"]);
    view.unmount();

    // Mit „Add item" stehen beide nebeneinander; die Leiste mit Hinweis bekommt keinen Tastaturfokus.
    const withAdd = begin(twinPage());
    answer(true, ["move"], [], []);
    over(second());
    expect([hint(), bar()]).toEqual([true, ["item-add"]]);
    withAdd.unmount();

    // Ganz gesperrte Liste oder anderer Grund (kein Zwilling): der Hinweis würde nicht helfen.
    const locked = begin(twinPage());
    answer(false, [], [], []);
    over(second());
    expect(hint()).toBe(false);
    locked.unmount();
    begin();
    answer(false, ["move"], [], ["move"]);
    over(item("Bob"));
    expect([hint(), bar()]).toEqual([false, []]);
  });

  it("Kopie und neuer Eintrag erben die Auskunft; Antworten zu fremden Anfragen zählen nicht", () => {
    begin();
    fromStudio(createMessage("ek:git-list-tools", { lists: [{ id: "other", add: true, items: [["move"], ["move"], ["move"]] }] }));
    over(item("Ada"));
    expect(bar()).toEqual([]);
    answer(false, ["duplicate"], ["duplicate"], ["duplicate"]);
    fireEvent.click(button("item-duplicate"));
    expect(names()).toEqual(["Ada", "Ada", "Bob", "Cyd"]);
    over(document.querySelectorAll("li h3")[1]!);
    expect(bar()).toEqual(["item-duplicate"]);
  });

  it("nachgeladene Liste: Anfrage beim Überfahren", () => {
    const view = begin(<Page team={[]} />);
    expect(sent("ek:git-lists")).toEqual([]);
    view.rerender(<Page team={["Eve"]} />);
    over(item("Eve"));
    expect(sent("ek:git-lists")).toHaveLength(1);
    answer(true, ["move", "remove"]);
    expect(bar()).toEqual(["item-up", "item-down", "item-remove", "item-add"]);
    expect(button("item-remove").disabled).toBe(true);
  });

  it("dieselbe Liste an zweiter Stelle bleibt gesperrt, solange dort eine Änderung offen ist", () => {
    const Twice = () => (
      <main>
        {["one", "two"].map((id) => (
          <ul key={id} id={id}>
            {["Ada", "Bob"].map((name) => (
              <li key={name} data-ek-list={LIST} data-ek-item="">
                <h3 data-ek-loc="src/components/Team.tsx:10:8">{name}</h3>
              </li>
            ))}
          </ul>
        ))}
        <EditkraftSourceBridge studioOrigins={[STUDIO]} />
      </main>
    );
    render(<Twice />);
    fromStudio(createMessage("ek:git-hello", {}));
    fromStudio(createMessage("ek:git-structure", { enabled: true }));
    over(document.querySelector("#one h3")!);
    fireEvent.click(button("item-down"));
    fromStudio(createMessage("ek:git-structure", { enabled: false }));
    fromStudio(createMessage("ek:git-structure", { enabled: true }));
    over(document.querySelector("#two h3")!);
    expect(visible("item-up")).toBe(false);
    fromStudio(createMessage("ek:git-revert", { editId: sent("ek:git-list-op")[0].editId }));
    over(document.querySelector("#two h3")!);
    expect(visible("item-up")).toBe(true);
  });
});
