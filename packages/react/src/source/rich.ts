import { RICH_HTML_ALLOWLIST, isSafeRichHref, sanitizeRichHtml } from "@editkraft/schema/rich-html";

/**
 * DOM-Helfer für formatierten Text im Git-Modus (`data-ek-rich`): Konformitäts-
 * prüfung, kanonischer Serializer und die Normalisierung dessen, was der Browser
 * beim Editieren in ein contenteditable schreibt. Reine Funktionen auf dem DOM,
 * kein Zustand – die Edit-Sitzung selbst lebt in `bridge.tsx`.
 */

const HTML_NS = "http://www.w3.org/1999/xhtml";
const NBSP = /\u00a0/g;

const isAllowedTag = (tag: string): tag is keyof typeof RICH_HTML_ALLOWLIST =>
  Object.hasOwn(RICH_HTML_ALLOWLIST, tag);

function escapeText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(NBSP, "&nbsp;");
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(NBSP, "&nbsp;");
}

/**
 * Kanonische Serialisierung der KINDER von `root` – bewusst nicht `innerHTML`:
 * nur Allowlist-Tags, einziges Attribut `<a href>`, Text escaped (wie
 * `innerHTML`: `&`, `<`, `>`, geschütztes Leerzeichen), Whitespace unverändert.
 * Unbekannte Elemente werden nicht ausgegeben (nur ihr Inhalt), Kommentare
 * entfallen – der Aufrufer prüft das Ergebnis ohnehin mit `sanitizeRichHtml`.
 */
export function serializeRich(root: Node): string {
  let out = "";
  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += escapeText((node as Text).data);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    const tag = el.localName;
    if (!isAllowedTag(tag)) {
      el.childNodes.forEach(visit);
      return;
    }
    if (tag === "br") {
      out += "<br>";
      return;
    }
    const href = tag === "a" ? el.getAttribute("href") : null;
    out += href === null ? `<${tag}>` : `<a href="${escapeAttr(href)}">`;
    el.childNodes.forEach(visit);
    out += `</${tag}>`;
  };
  root.childNodes.forEach(visit);
  return out;
}

/**
 * Gerüst eines KANONISCHEN Markups (Ausgabe von `serializeRich`): alle Tags samt
 * `href`, jeder nicht leere Textabschnitt ersetzt durch einen Platzhalter. Zwei
 * Markups mit gleichem Gerüst unterscheiden sich nur im Wortlaut. Verlässt sich
 * darauf, dass `<`/`>` im kanonischen Markup nur als Tag-Grenzen vorkommen (Text
 * und Attributwerte sind escaped).
 */
export function richStructure(html: string): string {
  return html
    .split(/(<[^>]*>)/)
    .map((part, index) => (index % 2 === 1 ? part : part === "" ? "" : "\u0000"))
    .join("");
}

/**
 * Besteht der AKTUELLE Inhalt von `root` ausschließlich aus Allowlist-Markup?
 * Nur dann ist ein formatierter Block editierbar – sonst würde beim Speichern
 * Markup (Klassen, Bilder, Überschriften …) stillschweigend verloren gehen.
 */
export function richConforms(root: Element): boolean {
  const walk = (node: Node): boolean => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) continue;
      if (child.nodeType !== Node.ELEMENT_NODE) return false; // Kommentare, CDATA, PI
      const el = child as Element;
      if (el.namespaceURI !== HTML_NS || !isAllowedTag(el.localName)) return false;
      const allowed: readonly string[] = RICH_HTML_ALLOWLIST[el.localName];
      const attrs = Array.from(el.attributes);
      if (attrs.some((attr) => !allowed.includes(attr.name))) return false;
      if (el.localName === "a") {
        const href = el.getAttribute("href");
        if (href === null || !isSafeRichHref(href)) return false;
      }
      if (el.localName === "br" ? el.childNodes.length > 0 : !walk(el)) return false;
    }
    return true;
  };
  // Der Tokenizer prüft zusätzlich die Struktur (li nur in Listen, kein Block in <p> …).
  return walk(root) && sanitizeRichHtml(serializeRich(root)).ok;
}

export interface NormalizeRichOptions {
  /** Inhalt ist absatzbasiert (`<p>` auf oberster Ebene): `<div>` wird zu `<p>`. */
  paragraphs: boolean;
  /** Das Original nutzt `<b>` / `<i>` – sonst werden neue zu `<strong>` / `<em>`. */
  keepB: boolean;
  keepI: boolean;
  /** Das Original enthält geschützte Leerzeichen. Sonst stammen sie vom Browser
   *  (Tippen eines Leerzeichens neben einem Leerzeichen) und werden zu normalen. */
  keepNbsp?: boolean;
  /** Knoten, die schon vor dem Edit da waren: sie werden nie als "leer" entfernt. */
  original: WeakSet<Node>;
}

const BLOCKS = new Set(["p", "ul", "ol"]);
const DROPPED = new Set(["script", "style", "template", "noscript", "iframe", "object", "embed", "svg", "math", "head", "title", "meta", "link"]);
const BR_PARENTS = new Set(["p", "div", "li"]);

const isBlock = (node: Node) =>
  node.nodeType === Node.ELEMENT_NODE && BLOCKS.has((node as Element).localName);
const isBlank = (node: Node) =>
  node.nodeType === Node.TEXT_NODE && (node as Text).data.trim() === "";

/**
 * Baut aus dem vom Browser bearbeiteten Inhalt von `root` saubere, neue Knoten:
 * `<div>` → `<p>` bzw. `<br>`, `<font>`/`<span style>` und alles Unbekannte wird
 * ausgepackt, Attribute fallen weg (außer einem sicheren `href`), vom Browser
 * eingefügte Platzhalter (`<p><br></p>`, leere Inline-Tags, abschließendes
 * `<br>`) verschwinden. Auf bereits konformem Inhalt ist das Ergebnis identisch.
 */
export function normalizeRich(root: Element, options: NormalizeRichOptions): Node[] {
  const doc = root.ownerDocument;
  const { original } = options;

  const make = (tag: string, children: Node[]): HTMLElement => {
    const el = doc.createElement(tag);
    el.append(...children);
    return el;
  };

  /** `<p>` darf keine Blöcke enthalten: an Listen/Absätzen aufteilen. */
  const paragraph = (children: Node[], keepEmpty: boolean): Node[] => {
    if (!children.some(isBlock)) {
      return children.every(isBlank) && !keepEmpty ? [] : [make("p", children)];
    }
    const out: Node[] = [];
    let run: Node[] = [];
    const flush = () => {
      if (!run.every(isBlank)) out.push(make("p", run));
      run = [];
    };
    for (const child of children) {
      if (isBlock(child)) {
        flush();
        out.push(child);
      } else run.push(child);
    }
    flush();
    return out;
  };

  /** `<ul>`/`<ol>` enthalten nur `<li>`: Streuner einpacken, lose Unterlisten anhängen. */
  const list = (tag: string, children: Node[]): Node[] => {
    const items: Node[] = [];
    let lastItem: HTMLElement | null = null;
    for (const child of children) {
      if (child.nodeType === Node.ELEMENT_NODE && (child as Element).localName === "li") {
        lastItem = child as HTMLElement;
        items.push(child);
      } else if (isBlank(child)) {
        items.push(child);
      } else if (lastItem && isBlock(child) && (child as Element).localName !== "p") {
        lastItem.append(child);
      } else {
        lastItem = make("li", [child]);
        items.push(lastItem);
      }
    }
    return items.some((item) => !isBlank(item)) ? [make(tag, items)] : [];
  };

  const convertChildren = (parent: Node): Node[] =>
    Array.from(parent.childNodes).flatMap((child) => convert(child));

  const convert = (node: Node): Node[] => {
    if (node.nodeType === Node.TEXT_NODE) {
      const raw = (node as Text).data;
      const data = options.keepNbsp ? raw : raw.replace(NBSP, " ");
      return data === "" ? [] : [doc.createTextNode(data)];
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return [];
    const el = node as Element;
    const tag = el.localName;
    const kept = original.has(el);
    if (DROPPED.has(tag)) return [];

    if (tag === "br") {
      // Platzhalter des Browsers am Blockende (`<p>text<br></p>`, `<p><br></p>`).
      const parentTag = el.parentElement?.localName ?? "";
      const trailing = el.nextSibling === null && (el.parentNode === root || BR_PARENTS.has(parentTag));
      return trailing && !kept ? [] : [doc.createElement("br")];
    }

    const children = convertChildren(el);
    switch (tag) {
      case "p":
        return paragraph(children, kept);
      case "div": {
        if (options.paragraphs) return paragraph(children, false);
        // Zeilenbasierter Inhalt: der Block wird zu Umbrüchen davor/danach.
        const out: Node[] = [];
        const prev = el.previousSibling;
        const prevBreaks =
          prev === null ||
          (prev.nodeType === Node.ELEMENT_NODE && ["br", "div", "p", "ul", "ol"].includes((prev as Element).localName));
        if (!prevBreaks) out.push(doc.createElement("br"));
        out.push(...children);
        if (el.nextSibling !== null) out.push(doc.createElement("br"));
        return out;
      }
      case "ul":
      case "ol":
        return list(tag, children);
      case "li":
        return [make("li", children)];
      case "a": {
        const href = el.getAttribute("href");
        if (href === null || !isSafeRichHref(href)) return children;
        if (children.length === 0 && !kept) return [];
        const a = make("a", children);
        a.setAttribute("href", href);
        return [a];
      }
      case "span":
        // `<span style>` stammt vom Browser (Originale haben keine Attribute).
        if (el.attributes.length > 0) return children;
        return children.length === 0 && !kept ? [] : [make("span", children)];
      case "b":
      case "strong":
      case "i":
      case "em":
      case "u": {
        if (children.length === 0 && !kept) return [];
        const mapped =
          tag === "b" && !options.keepB ? "strong" : tag === "i" && !options.keepI ? "em" : tag;
        return [make(mapped, children)];
      }
      default:
        // `<font>` und alles andere: auspacken, Text behalten.
        return children;
    }
  };

  return convertChildren(root);
}

/** Tags, in denen Block-Inhalt (Absätze, Listen) gültiges HTML ist. */
const BLOCK_CONTAINERS = new Set([
  "DIV", "SECTION", "ARTICLE", "ASIDE", "MAIN", "HEADER", "FOOTER", "BLOCKQUOTE", "LI", "TD", "TH",
  "DD", "FIGCAPTION", "FIGURE", "DETAILS", "FIELDSET", "FORM", "NAV",
]);

export const canHoldBlocks = (el: Element) => BLOCK_CONTAINERS.has(el.tagName);
