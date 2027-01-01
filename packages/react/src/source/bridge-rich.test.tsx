import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { render, cleanup, fireEvent } from "@testing-library/react";
import { createMessage, parseMessage, sanitizeRichHtml } from "@editkraft/schema";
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

const INTRO = 'Intro with <a href="/more">a link</a> and <em>emphasis</em> &amp;&nbsp;more';

/** Seite mit formatierten Blöcken (`dangerouslySetInnerHTML`), wie sie der Loader annotiert. */
function RichPage({ blocks }: { blocks: { html: string; tag?: string }[] }) {
  return (
    <main>
      <h1 data-ek-loc="app/rich.tsx:1:0">Title</h1>
      {blocks.map((block, index) =>
        createElement(block.tag ?? "div", {
          key: index,
          "data-ek-loc": `app/rich.tsx:${index + 2}:0`,
          "data-ek-rich": "1",
          dangerouslySetInnerHTML: { __html: block.html },
        }),
      )}
      <p data-ek-loc="app/rich.tsx:99:0">Footer</p>
      <EditkraftSourceBridge studioOrigins={[STUDIO]} />
    </main>
  );
}

function setup(...htmls: (string | { html: string; tag?: string })[]) {
  Object.defineProperty(window, "parent", { value: fakeParent, configurable: true });
  const blocks = htmls.map((entry) => (typeof entry === "string" ? { html: entry } : entry));
  const { container } = render(<RichPage blocks={blocks} />);
  fromStudio(createMessage("ek:git-hello", {}));
  post.mockClear();
  const rich = Array.from(container.querySelectorAll<HTMLElement>("[data-ek-rich]"));
  const pill = document.querySelector("button[data-ek-git-ui]") as HTMLButtonElement;
  const toolbar = document.querySelector("[data-ek-git-ui][role='toolbar']") as HTMLElement;
  const button = (command: string) =>
    toolbar.querySelector(`[data-ek-git-command="${command}"]`) as HTMLButtonElement;
  const input = toolbar.querySelector("input") as HTMLInputElement;
  return { container, rich, pill, toolbar, button, input };
}

/** Markiert `text` innerhalb von `el` (erster Treffer in einem Textknoten). */
function selectText(el: HTMLElement, text: string) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = (node as Text).data.indexOf(text);
    if (at === -1) continue;
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + text.length);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    return;
  }
  throw new Error(`text not found: ${text}`);
}

function paste(el: HTMLElement, data: Record<string, string>) {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { getData: (type: string) => data[type] ?? "" } });
  act(() => {
    el.dispatchEvent(event);
  });
  return event;
}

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

describe("EditkraftSourceBridge: formatierter Text (data-ek-rich)", () => {
  it("konformer Inhalt wird editierbar und meldet ek:git-rich-edit mit exaktem oldHtml", () => {
    const { rich, pill, toolbar } = setup(INTRO);
    const el = rich[0]!;
    const served = el.innerHTML;
    expect(served).toBe(INTRO);

    fireEvent.mouseOver(el.querySelector("em")!);
    expect(el.getAttribute("data-ek-git-hover")).toBe("rich");
    expect(pill.textContent).toBe("Edit formatted text");

    fireEvent.click(el);
    expect(el.getAttribute("contenteditable")).toBe("true");
    expect(toolbar.style.display).toBe("block");
    expect(Array.from(toolbar.querySelectorAll("button")).map((b) => b.getAttribute("aria-label"))).toEqual([
      "Bold", "Italic", "Link", "Bulleted list", "Clear formatting", "Done", "Apply link", "Cancel link",
    ]);

    el.querySelector("em")!.textContent = "new emphasis";
    fireEvent.input(el);
    fireEvent.blur(el);

    expect(el.hasAttribute("contenteditable")).toBe(false);
    expect(toolbar.style.display).toBe("none");
    const [edit] = sent("ek:git-rich-edit");
    expect(edit).toEqual({
      channel: "editkraft",
      v: 1,
      type: "ek:git-rich-edit",
      editId: expect.any(String),
      loc: "app/rich.tsx:2:0",
      pathname: window.location.pathname,
      oldHtml: served,
      newHtml: 'Intro with <a href="/more">a link</a> and <em>new emphasis</em> &amp;&nbsp;more',
      oldText: "Intro with a link and emphasis & more",
      newText: "Intro with a link and new emphasis & more",
      tag: "div",
      occurrence: { index: 0, total: 1 },
      context: { before: "Title", after: "Footer" },
      formattingChanged: false,
    });
    expect(parseMessage(edit)).not.toBeNull();
    expect(sanitizeRichHtml(edit.newHtml)).toEqual({ ok: true, html: edit.newHtml });
    expect(post.mock.calls.at(-1)![1]).toBe(STUDIO);
    // Kein Text-Edit für denselben Block.
    expect(sent("ek:git-text-edit")).toHaveLength(0);
  });

  it("Done committet; ohne Änderung (oder bei identischem Ergebnis) wird nichts gemeldet", () => {
    const { rich, button } = setup("<p>One</p>\n<p>Two</p>");
    const el = rich[0]!;
    fireEvent.click(el);
    fireEvent.click(button("done"));
    expect(el.hasAttribute("contenteditable")).toBe(false);
    expect(el.innerHTML).toBe("<p>One</p>\n<p>Two</p>");

    // Getippt und wieder zurückgenommen: kanonisch identisch → keine Nachricht.
    fireEvent.click(el);
    el.querySelector("p")!.textContent = "One";
    fireEvent.input(el);
    fireEvent.click(button("done"));
    expect(post).not.toHaveBeenCalled();

    fireEvent.click(el);
    el.querySelector("p")!.textContent = "Uno";
    fireEvent.input(el);
    fireEvent.click(button("done"));
    expect(sent("ek:git-rich-edit")[0]).toMatchObject({
      oldHtml: "<p>One</p>\n<p>Two</p>",
      newHtml: "<p>Uno</p>\n<p>Two</p>",
    });
  });

  it.each([
    ['<p>Text</p><img src="/a.png" alt="">', "Bild"],
    ["<h2>Heading</h2><p>Text</p>", "Überschrift"],
    ['<p class="lead">Text</p>', "Klasse"],
    ['<p style="color:red">Text</p>', "Inline-Style"],
    ['<p>Text</p><iframe src="https://example.com"></iframe>', "iframe"],
    ["<p>Text</p><!-- note -->", "Kommentar"],
    ['<a href="javascript:alert(1)">Text</a>', "javascript:-Link"],
    ['<a href="/x" target="_blank">Text</a>', "Link mit target"],
    ["<div>Text</div>", "div"],
  ])("nicht konformer Inhalt bleibt gesperrt: %s (%s)", (html) => {
    const { rich, pill, toolbar } = setup(html);
    const el = rich[0]!;
    const target = el.querySelector("p, h2, div") ?? el;
    fireEvent.mouseOver(target);
    expect(el.getAttribute("data-ek-git-hover")).toBe("rich-locked");
    expect(pill.style.display).toBe("block");
    expect(pill.textContent).toBe("This formatted block uses elements that can't be edited here yet");

    fireEvent.click(target);
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, altKey: true }));
    fireEvent.click(pill);
    expect(el.hasAttribute("contenteditable")).toBe(false);
    expect(toolbar.style.display).toBe("none");
    expect(el.innerHTML).toBe(html);
    expect(post).not.toHaveBeenCalled();
  });

  it("Bild in einem gesperrten Block meldet keinen Bild-Edit", () => {
    const { rich } = setup('<p>Text</p><img src="/a.png" alt="">');
    fireEvent.click(rich[0]!.querySelector("img")!);
    expect(post).not.toHaveBeenCalled();
  });

  it("Links im formatierten Text navigieren weiter; Pill oder Alt-Klick starten das Bearbeiten", () => {
    const { rich, pill } = setup(INTRO);
    const el = rich[0]!;
    const link = el.querySelector("a")!;
    let prevented = true;
    link.addEventListener("click", (e) => { prevented = e.defaultPrevented; e.preventDefault(); }, { once: true });
    link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(prevented).toBe(false);
    expect(el.hasAttribute("contenteditable")).toBe(false);

    fireEvent.mouseOver(link);
    fireEvent.click(pill);
    expect(el.getAttribute("contenteditable")).toBe("true");
    fireEvent.keyDown(el, { key: "Escape" });

    // Abbrechen ersetzt den Inhalt durch das Original – den Link neu holen.
    const restored = el.querySelector("a")!;
    const alt = new MouseEvent("click", { bubbles: true, cancelable: true, altKey: true });
    restored.dispatchEvent(alt);
    expect(alt.defaultPrevented).toBe(true);
    expect(el.getAttribute("contenteditable")).toBe("true");
    // Klick auf den Link während des Editierens setzt nur den Cursor.
    const inside = new MouseEvent("click", { bubbles: true, cancelable: true });
    restored.dispatchEvent(inside);
    expect(inside.defaultPrevented).toBe(true);
  });

  it("Einfügen ist reiner Text – auch wenn die Zwischenablage HTML enthält", () => {
    const { rich } = setup("<p>Hello</p>");
    const el = rich[0]!;
    fireEvent.click(el);
    selectText(el, "Hello");
    const event = paste(el, {
      "text/html": '<img src=x onerror=alert(1)><b style="color:red">bold</b>',
      "text/plain": '<img src=x onerror=alert(1)> plain & "simple"',
    });
    expect(event.defaultPrevented).toBe(true);
    expect(el.querySelector("img")).toBeNull();
    expect(el.querySelector("b")).toBeNull();
    fireEvent.blur(el);
    const [edit] = sent("ek:git-rich-edit");
    expect(edit.newHtml).toBe('<p>&lt;img src=x onerror=alert(1)&gt; plain &amp; "simple"</p>');
    expect(edit.newText).toBe('<img src=x onerror=alert(1)> plain & "simple"');
    expect(el.querySelector("img")).toBeNull();
  });

  it("Drop wird unterbunden", () => {
    const { rich } = setup("<p>Hello</p>");
    fireEvent.click(rich[0]!);
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    rich[0]!.dispatchEvent(drop);
    expect(drop.defaultPrevented).toBe(true);
  });

  it("Escape bricht ab und stellt das Markup wieder her", () => {
    const { rich, toolbar } = setup(INTRO);
    const el = rich[0]!;
    fireEvent.click(el);
    el.innerHTML = "<div>completely <font color=red>different</font></div>";
    fireEvent.input(el);
    fireEvent.keyDown(el, { key: "Escape" });
    expect(el.innerHTML).toBe(INTRO);
    expect(el.hasAttribute("contenteditable")).toBe(false);
    expect(toolbar.style.display).toBe("none");
    expect(post).not.toHaveBeenCalled();
  });

  it("Link: javascript:-URL wird von der Toolbar abgelehnt, eine sichere URL gesetzt", () => {
    const prompt = vi.spyOn(window, "prompt");
    const { rich, toolbar, button, input } = setup("<p>Read the docs now</p>");
    const el = rich[0]!;
    fireEvent.click(el);
    selectText(el, "the docs");
    fireEvent.click(button("link"));
    expect((input.closest("form") as HTMLElement).style.display).toBe("flex");

    for (const bad of ["javascript:alert(1)", " JaVaScRiPt:alert(1)", "java\tscript:alert(1)", "data:text/html,x", "//evil.example", "example.com"]) {
      fireEvent.change(input, { target: { value: bad } });
      fireEvent.click(button("link-apply"));
      expect(el.querySelector("a"), bad).toBeNull();
      expect(toolbar.querySelector("[role='alert']")!.textContent).toBe(
        "Use a link that starts with https://, mailto:, tel:, / or #",
      );
      // Das Feld bleibt offen, die Sitzung auch.
      expect(el.getAttribute("contenteditable")).toBe("true");
    }
    expect(el.innerHTML).toBe("<p>Read the docs now</p>");

    fireEvent.change(input, { target: { value: "https://example.com/docs?a=1&b=2" } });
    fireEvent.submit(input.closest("form")!);
    expect(el.querySelector("a")!.getAttribute("href")).toBe("https://example.com/docs?a=1&b=2");
    expect(toolbar.querySelector("[role='alert']")!.textContent).toBe("");
    fireEvent.click(button("done"));
    expect(sent("ek:git-rich-edit")[0].newHtml).toBe(
      '<p>Read <a href="https://example.com/docs?a=1&amp;b=2">the docs</a> now</p>',
    );
    expect(sent("ek:git-rich-edit")[0].formattingChanged).toBe(true);
    expect(prompt).not.toHaveBeenCalled();
    prompt.mockRestore();
  });

  it("Link: nur abgelehnte Eingaben ändern nichts und melden nichts", () => {
    const { rich, button, input } = setup("<p>Read the docs now</p>");
    const el = rich[0]!;
    fireEvent.click(el);
    selectText(el, "docs");
    fireEvent.click(button("link"));
    fireEvent.change(input, { target: { value: "javascript:alert(1)" } });
    fireEvent.click(button("link-apply"));
    fireEvent.click(button("link-cancel"));
    fireEvent.click(button("done"));
    expect(el.innerHTML).toBe("<p>Read the docs now</p>");
    expect(post).not.toHaveBeenCalled();
  });

  it("Link: bestehendes Ziel ändern und (leeres Feld) entfernen", () => {
    const { rich, button, input } = setup('<p>See <a href="/old">here</a>.</p>');
    const el = rich[0]!;
    fireEvent.click(el);
    selectText(el, "here");
    fireEvent.click(button("link"));
    expect(input.value).toBe("/old");
    fireEvent.change(input, { target: { value: "/new" } });
    fireEvent.click(button("link-apply"));
    fireEvent.click(button("done"));
    expect(sent("ek:git-rich-edit")[0].newHtml).toBe('<p>See <a href="/new">here</a>.</p>');

    fireEvent.click(el);
    selectText(el, "here");
    fireEvent.click(button("link"));
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.click(button("link-apply"));
    fireEvent.click(button("done"));
    expect(sent("ek:git-rich-edit")[1]).toMatchObject({
      oldHtml: '<p>See <a href="/new">here</a>.</p>',
      newHtml: "<p>See here.</p>",
    });
  });

  it("Bold/Italic formatieren die Auswahl (<strong>/<em>, bzw. <b>/<i> wenn das Original sie nutzt)", () => {
    const { rich, button } = setup("<p>Make this bold and this italic</p>", "<b>Old</b> style and more");
    fireEvent.click(rich[0]!);
    selectText(rich[0]!, "this bold");
    fireEvent.click(button("bold"));
    selectText(rich[0]!, "this italic");
    fireEvent.click(button("italic"));
    fireEvent.click(button("done"));
    expect(sent("ek:git-rich-edit")[0].newHtml).toBe(
      "<p>Make <strong>this bold</strong> and <em>this italic</em></p>",
    );

    fireEvent.click(rich[1]!);
    selectText(rich[1]!, "more");
    fireEvent.click(button("bold"));
    fireEvent.click(button("done"));
    expect(sent("ek:git-rich-edit")[1].newHtml).toBe("<b>Old</b> style and <b>more</b>");
    expect(sent("ek:git-rich-edit").map((edit) => edit.formattingChanged)).toEqual([true, true]);
  });

  it("formattingChanged: false bei reiner Wortlaut-Änderung, true bei Tags, Link-Zielen oder verschobenem Text", () => {
    // Die Site verpackt einen reinen String selbst in <p>: nur der Wortlaut ändert sich.
    const { rich, button, input } = setup(
      "<p>Plain text wrapped by the site</p>",
      '<p>See <a href="/a">the docs</a> today</p>',
      "<p>One <strong>bold</strong> word</p>",
      "<p>First</p><p>Second</p>",
    );
    const edit = (el: HTMLElement, change: () => void) => {
      fireEvent.click(el);
      change();
      fireEvent.input(el);
      fireEvent.click(button("done"));
      return sent("ek:git-rich-edit").at(-1)!;
    };

    expect(edit(rich[0]!, () => (rich[0]!.querySelector("p")!.textContent = "Other wording & more"))).toMatchObject({
      newHtml: "<p>Other wording &amp; more</p>",
      formattingChanged: false,
    });
    // Folge-Edit desselben Blocks: Vergleich gegen den vorherigen (kanonischen) Stand.
    expect(edit(rich[0]!, () => (rich[0]!.querySelector("p")!.innerHTML = "Other <em>wording</em>"))).toMatchObject({
      oldHtml: "<p>Other wording &amp; more</p>",
      formattingChanged: true,
    });
    // Text in bestehenden Tags ändern: weiterhin nur Wortlaut.
    expect(
      edit(rich[1]!, () => (rich[1]!.querySelector("a")!.textContent = "our documentation")),
    ).toMatchObject({ formattingChanged: false });
    // Nur das Link-Ziel ändert sich: das ist Formatierung, kein Wortlaut.
    fireEvent.click(rich[1]!);
    selectText(rich[1]!, "documentation");
    fireEvent.click(button("link"));
    fireEvent.change(input, { target: { value: "/b" } });
    fireEvent.submit(input.closest("form")!);
    fireEvent.click(button("done"));
    expect(sent("ek:git-rich-edit").at(-1)).toMatchObject({
      newHtml: '<p>See <a href="/b">our documentation</a> today</p>',
      newText: "See our documentation today",
      formattingChanged: true,
    });
    // Gleiche Tags, aber der Text wandert aus dem <strong> heraus.
    expect(
      edit(rich[2]!, () => (rich[2]!.querySelector("p")!.innerHTML = "<strong>One bold</strong> word")),
    ).toMatchObject({ formattingChanged: true });
    // Absatz entfernt.
    expect(edit(rich[3]!, () => rich[3]!.querySelector("p")!.remove())).toMatchObject({
      newHtml: "<p>Second</p>",
      formattingChanged: true,
    });
    for (const message of sent("ek:git-rich-edit")) expect(parseMessage(message)).toEqual(message);
  });

  it("normalisiert, was der Browser beim Editieren hinterlässt, und meldet nur Allowlist-Markup", () => {
    const { rich } = setup("<p>One</p><p>Two</p>");
    const el = rich[0]!;
    fireEvent.click(el);
    // So sieht ein contenteditable nach Enter, Bold und Schriftfarbe typischerweise aus.
    el.innerHTML =
      '<p>One <b style="font-weight:700">bold</b></p><div>New <font color="#ff0000">para</font></div>' +
      '<p><br></p><p>Two<span style="font-size:1em"> more</span><br></p>';
    fireEvent.input(el);
    fireEvent.blur(el);
    const [edit] = sent("ek:git-rich-edit");
    expect(edit.newHtml).toBe("<p>One <strong>bold</strong></p><p>New para</p><p>Two more</p>");
    expect(sanitizeRichHtml(edit.newHtml).ok).toBe(true);
    // Die Vorschau zeigt exakt das gemeldete Markup.
    expect(el.innerHTML).toBe(edit.newHtml);
  });

  it("Enter: Zeilenumbruch (<br>) außerhalb von Absätzen/Listen, sonst übernimmt der Browser", () => {
    const { rich } = setup({ html: "Line one", tag: "p" }, "<p>Para</p><ul><li>Item</li></ul>");
    const line = rich[0]!;
    fireEvent.click(line);
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    line.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    line.append("Line two");
    fireEvent.input(line);
    fireEvent.blur(line);
    expect(sent("ek:git-rich-edit")[0]).toMatchObject({ newHtml: "Line one<br>Line two", tag: "p" });

    const block = rich[1]!;
    fireEvent.click(block);
    for (const text of ["Para", "Item"]) {
      selectText(block, text);
      const native = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
      block.dispatchEvent(native);
      expect(native.defaultPrevented, text).toBe(false);
    }
    // Shift+Enter bleibt immer beim Browser.
    const shift = new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true, cancelable: true });
    block.dispatchEvent(shift);
    expect(shift.defaultPrevented).toBe(false);
  });

  it("Liste ist nur in Block-Containern verfügbar", () => {
    const { rich, button } = setup({ html: "Inline only", tag: "p" }, "<p>Block</p>");
    fireEvent.click(rich[0]!);
    expect(button("list").disabled).toBe(true);
    fireEvent.keyDown(rich[0]!, { key: "Escape" });
    fireEvent.click(rich[1]!);
    expect(button("list").disabled).toBe(false);
  });

  it("ek:git-revert stellt formatierten Text wieder her; Folge-Edits melden das vorherige newHtml als oldHtml", () => {
    const { rich } = setup("<p>One</p>");
    const el = rich[0]!;
    const edit = (text: string) => {
      fireEvent.click(el);
      el.querySelector("p")!.textContent = text;
      fireEvent.input(el);
      fireEvent.blur(el);
    };
    edit("Two");
    edit("Three");
    const [first, second] = sent("ek:git-rich-edit");
    expect(first).toMatchObject({ oldHtml: "<p>One</p>", newHtml: "<p>Two</p>" });
    expect(second).toMatchObject({ oldHtml: "<p>Two</p>", newHtml: "<p>Three</p>", oldText: "Two" });

    fromStudio(createMessage("ek:git-revert", { editId: second.editId }));
    expect(el.innerHTML).toBe("<p>Two</p>");
    edit("Four");
    expect(sent("ek:git-rich-edit")[2]).toMatchObject({ oldHtml: "<p>Two</p>", newHtml: "<p>Four</p>" });
    fromStudio(createMessage("ek:git-revert", { editId: sent("ek:git-rich-edit")[2].editId }));
    fromStudio(createMessage("ek:git-revert", { editId: first.editId }));
    expect(el.innerHTML).toBe("<p>One</p>");

    // Revert während des Editierens beendet die Sitzung ohne Nachricht.
    edit("Five");
    const last = sent("ek:git-rich-edit").at(-1)!;
    expect(last.oldHtml).toBe("<p>One</p>");
    fireEvent.click(el);
    fromStudio(createMessage("ek:git-revert", { editId: last.editId }));
    expect(el.hasAttribute("contenteditable")).toBe(false);
    expect(el.innerHTML).toBe("<p>One</p>");
    expect(sent("ek:git-rich-edit")).toHaveLength(4);
  });

  it("Revert zweier Edits desselben Blocks – ältester zuerst – zeigt das Original, nicht den Zwischenstand", () => {
    const { rich } = setup("<p>One</p>");
    const el = rich[0]!;
    const edit = (text: string) => {
      fireEvent.click(el);
      el.querySelector("p")!.textContent = text;
      fireEvent.input(el);
      fireEvent.blur(el);
    };
    edit("Two");
    edit("Three");
    const [first, second] = sent("ek:git-rich-edit");
    fromStudio(createMessage("ek:git-revert", { editId: first.editId }));
    // Der jüngere Edit ist noch offen: Anzeige und "letztes gemeldetes Markup" bleiben.
    expect(el.innerHTML).toBe("<p>Three</p>");
    fromStudio(createMessage("ek:git-revert", { editId: second.editId }));
    expect(el.innerHTML).toBe("<p>One</p>");
    edit("Four");
    expect(sent("ek:git-rich-edit")[2]).toMatchObject({ oldHtml: "<p>One</p>", newHtml: "<p>Four</p>" });
  });

  it("IME: Enter/Escape während einer Komposition gehören der IME", () => {
    const { rich } = setup({ html: "Line one", tag: "p" });
    const line = rich[0]!;
    fireEvent.click(line);
    for (const init of [
      { key: "Enter", isComposing: true },
      { key: "Enter", keyCode: 229 },
      { key: "Escape", isComposing: true },
    ]) {
      const event = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
      line.dispatchEvent(event);
      // Kein erzwungener Zeilenumbruch, kein Abbruch der Sitzung.
      expect(event.defaultPrevented, JSON.stringify(init)).toBe(false);
      expect(line.hasAttribute("contenteditable"), JSON.stringify(init)).toBe(true);
    }
    fireEvent.blur(line);
    expect(sent("ek:git-rich-edit")).toHaveLength(0);
  });

  it("setzt defaultParagraphSeparator / styleWithCSS nach dem Editieren auf die vorherigen Werte zurück", () => {
    const calls: [string, string | undefined][] = [];
    // Minimaler Browser-Zustand: beide Einstellungen gelten dokumentweit.
    const state = { separator: "div", styleWithCss: true };
    const exec = vi.spyOn(document, "execCommand").mockImplementation((command, _ui, value) => {
      calls.push([command, value]);
      if (command === "defaultParagraphSeparator") state.separator = String(value);
      if (command === "styleWithCSS") state.styleWithCss = value === "true";
      return command === "defaultParagraphSeparator" || command === "styleWithCSS";
    });
    const doc = document as unknown as Record<string, unknown>;
    const previous = { value: doc.queryCommandValue, state: doc.queryCommandState };
    doc.queryCommandValue = (command: string) => (command === "defaultParagraphSeparator" ? state.separator : "");
    doc.queryCommandState = (command: string) => command === "styleWithCSS" && state.styleWithCss;
    try {
      const { rich, button } = setup("<p>Para one</p>", { html: "Inline", tag: "p" });
      fireEvent.click(rich[0]!);
      expect(state.separator).toBe("p");
      selectText(rich[0]!, "Para");
      fireEvent.click(button("bold"));
      expect(state.styleWithCss).toBe(false);
      fireEvent.keyDown(rich[0]!, { key: "Escape" });
      expect(state).toEqual({ separator: "div", styleWithCss: true });

      // Ohne Absätze und ohne Toolbar-Befehl fasst die Sitzung nichts davon an.
      calls.length = 0;
      fireEvent.click(rich[1]!);
      fireEvent.blur(rich[1]!);
      expect(calls.filter(([command]) => command === "defaultParagraphSeparator" || command === "styleWithCSS")).toEqual([]);
      expect(state).toEqual({ separator: "div", styleWithCss: true });
    } finally {
      exec.mockRestore();
      doc.queryCommandValue = previous.value;
      doc.queryCommandState = previous.state;
    }
  });

  it("occurrence zählt gleichlautende formatierte Blöcke im Original", () => {
    const { rich } = setup("<p>Same</p>", "<p>Other</p>", "<p>Same</p>");
    const edit = (el: HTMLElement, text: string) => {
      fireEvent.click(el);
      el.querySelector("p")!.textContent = text;
      fireEvent.input(el);
      fireEvent.blur(el);
    };
    edit(rich[0]!, "Changed");
    edit(rich[2]!, "Changed too");
    const [first, second] = sent("ek:git-rich-edit");
    expect(first.occurrence).toEqual({ index: 0, total: 2 });
    // Der erste Block ist lokal geändert, zählt aber mit seinem Original.
    expect(second.occurrence).toEqual({ index: 1, total: 2 });
  });

  it("Unmount während des Editierens räumt auf und meldet, was getippt wurde", () => {
    const { rich, container } = setup("<p>One</p>");
    const el = rich[0]!;
    fireEvent.click(el);
    el.querySelector("p")!.textContent = "Changed";
    fireEvent.input(el);
    cleanup();
    expect(document.querySelector("[data-ek-git-ui]")).toBeNull();
    expect(el.hasAttribute("contenteditable")).toBe(false);
    expect(container.isConnected).toBe(false);
    expect(post.mock.calls.map((call) => call[0])).toMatchObject([{ type: "ek:git-rich-edit", oldHtml: "<p>One</p>", newHtml: "<p>Changed</p>" }]);
  });
});
