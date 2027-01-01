"use client";

import type { EkGitRestoreMessage } from "@editkraft/schema";
import { isSafeRichHref, sanitizeRichHtml } from "@editkraft/schema/rich-html";
import { GIT_REGISTRY_KEY, GIT_SESSION_KEY } from "./git-hello";
import { createGitMessage, parseGitStudioMessage, type GitSiteMessage } from "./git-protocol";
import { createCanvas, type Canvas, type Leaf, type Property } from "./bridge-canvas";
import { createStructure, PREVIEW_ATTR, STRUCTURE_STYLES, type Structure } from "./bridge-structure";
import { canHoldBlocks, normalizeRich, richConforms, richStructure, serializeRich } from "./rich";

/**
 * Framework-neutraler Kern der Preview-Bridge für den Git-Modus. Gegenstück zur
 * Build-Annotation (`@editkraft/react/source/next` bzw. `…/source/vite`): macht `[data-ek-loc]`-Texte und Bilder im
 * Studio-iframe anklick- und editierbar und meldet Änderungen per postMessage.
 *
 * Bewusst getrennt von `preview.tsx` (Block-/Supabase-Modus) und ohne React-State:
 * die Bridge arbeitet rein auf dem gerenderten DOM der Kundenseite.
 *
 * Diese Datei importiert nichts aus `next/*`, kein React und kein Zod. Sie wird
 * NIE statisch gebunden: `bridge-entry.ts` lädt sie per `import()` erst nach, wenn
 * die Seite im iframe läuft und eine erlaubte Studio-Origin sich gemeldet hat.
 * Die Einstiege liegen daneben: `bridge.tsx` (Next: `usePathname`,
 * `/_next/image`) und `client.tsx` (routerunabhängig: History-API).
 */

const LOC_ATTR = "data-ek-loc";
// Link ohne eigenen Text (Karte, Logo): nur die Stelle seines Ziels.
const HREF_ATTR = "data-ek-href";
// Container mit dangerouslySetInnerHTML (formatierter Text): editierbar, solange der
// Inhalt nur aus Allowlist-Markup besteht (siehe `rich.ts`), sonst nur Hinweis.
const RICH_ATTR = "data-ek-rich";
// Text aus mehreren Quellen (`© {year} {name}`): im Quelltext nicht als ein Literal
// auffindbar – sichtbar, aber nicht inline editierbar.
const MIXED_ATTR = "data-ek-mixed";
const CONTEXT_MAX = 80;
const HOVER_ATTR = "data-ek-git-hover";
const EDITING_ATTR = "data-ek-git-editing";
const UI_ATTR = "data-ek-git-ui";
// Temporärer `<span>` um den Text eines Elements mit dekorativen Kindern (Icon +
// Text): nur er wird contenteditable, das Icon bleibt unantastbar.
const WRAP_ATTR = "data-ek-git-wrap";
// Höchster z-index, den Browser akzeptieren (32-Bit-Integer).
const TOP_Z = "2147483647";
const SESSION_KEY = GIT_SESSION_KEY;
const LEAVING = ["beforeunload", "pagehide"] as const;
// Vom Studio als "nicht im Quelltext auffindbar" gemeldet (ek:git-mark-unresolvable);
// der Wert ist der gemeldete Grund.
const UNRESOLVABLE_ATTR = "data-ek-git-unresolvable";
const ACCENT = "#2563eb";
const UNREADABLE_NOTICE = "Couldn't read this text. Please try again.";
const LINK_UNSAFE = "Use a link that starts with https://, mailto:, tel:, / or #";
const LINK_NEEDS_SELECTION = "Select the text you want to link first";
const NOTICE_MS = 5000;
const SCAN_DELAY_MS = 500;

// Elemente, in denen ein Klick eine eigene Aktion auslöst (Navigation, Submit …).
const INTERACTIVE = "a[href],button,summary,label,[role='button'],[role='link']";
// Nie als Text editierbar, auch wenn annotiert.
const NON_TEXT_TAGS = new Set(["OPTION", "TEXTAREA", "SELECT", "SCRIPT", "STYLE", "TITLE"]);

export interface EditkraftSourceBridgeProps {
  /** Erlaubte Studio-Origins (exakt, z. B. "https://studio.editkraft.com"). */
  studioOrigins: string | string[];
}

/** `via` = das tatsächlich getroffene Element (z. B. ein Link IM formatierten Text). */
type Hit = {
  el: HTMLElement;
  kind: "text" | "image" | "rich" | "rich-locked" | "mixed" | "unresolvable";
  via: Element;
};

type SavedNode = { node: ChildNode; data: string | null };

/** Laufender Text-Edit. `host` ist das contenteditable-Element: `el` selbst oder
 *  – bei dekorativen Kindern – der temporäre Wrapper um dessen Text. */
type TextEditing = {
  el: HTMLElement;
  host: HTMLElement;
  nodes: SavedNode[];
  oldText: string;
  /** Text vor dem Edit mit dem Leerraum, wie er im DOM stand (Plausibilitätsprüfung). */
  rawOld: string;
  /** Hatte das Element schon einen `<br>`? Nur dann sind Umbrüche erlaubt. */
  multiline: boolean;
  /** Pfad beim Beginn: gemeldet wird oft erst nach einem Seitenwechsel. */
  pathname: string;
  /** Text nach der letzten Eingabe; danach kann ihn nur noch die Seite geändert haben. */
  typed: string | null;
};

type EditRecord =
  | { kind: "text"; el: HTMLElement; nodes: SavedNode[]; original: string }
  | {
      kind: "image";
      el: HTMLImageElement;
      src: string | null;
      srcset: string | null;
      sizes: string | null;
    }
  // Linkziel oder Alt-Text; `value` = Attribut vor diesem Edit (`null` = fehlte).
  | { kind: Property; el: HTMLElement; value: string | null }
  // `saved` = Klone des Inhalts vor diesem Edit, `oldHtml` = dessen Markup.
  | { kind: "rich"; el: HTMLElement; saved: Node[]; oldHtml: string };

type RichEditing = {
  el: HTMLElement;
  pathname: string;
  /** Stand nach der letzten Eingabe (siehe `TextEditing.typed`): Markup und die Knoten selbst. */
  typed: { html: string; nodes: Node[] } | null;
  saved: Node[];
  /** Markup im DOM beim Beginn (`oldHtml` ist das zuletzt gemeldete). */
  startHtml: string;
  oldHtml: string;
  canonicalOld: string;
  oldText: string;
  paragraphs: boolean;
  blocks: boolean;
  keepB: boolean;
  keepI: boolean;
  keepNbsp: boolean;
  original: WeakSet<Node>;
  dirty: boolean;
  occurrence: { index: number; total: number };
  context: { before: string | null; after: string | null };
  /** Dokument-globale Editor-Einstellungen VOR dieser Sitzung – nur gesetzt, wenn
   *  die Sitzung sie verändert hat; `finishRich` stellt sie wieder her. */
  previousSeparator: string | null;
  previousStyleWithCss: boolean | null;
};

// Fallback, falls getComputedStyle keinen display-Wert liefert (losgelöste Knoten).
const BLOCK_TAGS = new Set([
  "ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "DD", "DIV", "DL", "DT", "FIELDSET", "FIGCAPTION",
  "FIGURE", "FOOTER", "FORM", "H1", "H2", "H3", "H4", "H5", "H6", "HEADER", "HR", "LI", "MAIN",
  "NAV", "OL", "P", "PRE", "SECTION", "TABLE", "TBODY", "TD", "TFOOT", "TH", "THEAD", "TR", "UL",
]);

/** Erzeugt das Element im gerenderten Text einen Umbruch (Block) – oder fließt es
 *  wie `<span>`/`inline-block` ohne Trenner im Text mit? */
function breaksText(el: Element): boolean {
  let display = "";
  try {
    display = window.getComputedStyle(el).display;
  } catch {
    // ohne Styles entscheidet der Tag-Name
  }
  if (!display) return BLOCK_TAGS.has(el.tagName);
  return !(display.startsWith("inline") || display === "contents" || display === "ruby");
}

/** Trägt das Element Inhalt, der nicht zum sichtbaren/gesprochenen Text gehört?
 *  `<svg>` (inkl. `<title>`/`<text>` darin) und alles mit `aria-hidden="true"`. */
function hidesText(el: Element): boolean {
  return el.localName === "svg" || el.getAttribute("aria-hidden") === "true";
}

/** Dekoratives Kind neben dem Text (Icon): `<svg>`, `<img>`, `aria-hidden="true"`
 *  sowie leere `<i>`/`<span>` (Icon-Fonts, CSS-Icons). Solche Kinder machen ein
 *  Element nicht "kompliziert" – editiert wird nur der Text daneben. */
function isDecorative(el: Element): boolean {
  const tag = el.localName;
  if (tag === "img" || hidesText(el)) return true;
  return (tag === "i" || tag === "span") && (el.textContent ?? "").trim() === "";
}

/** Gehört der Kindknoten zum Text des Elements (sichtbarer Text oder `<br>`)? */
function isTextContent(node: Node): boolean {
  if (node.nodeType === Node.TEXT_NODE) return (node as Text).data.trim() !== "";
  return node.nodeType === Node.ELEMENT_NODE && (node as Element).tagName === "BR";
}

/**
 * Text eines Elements, abgeleitet NUR aus der DOM-Struktur – nie `innerText`
 * (das hängt am Layout: pro Buchstabe verpackte Block-/Flex-Kinder ergäben eine
 * Zeile je Zeichen). Es zählen Textknoten, `<br>` (Umbruch) und Block-Elemente
 * (Umbruch davor/danach). Ein Element trennt nur, wenn es vom TAG her ein Block
 * ist (`<div>`, `<p>` … – so verpackt der Browser Zeilen) und nicht per CSS inline
 * fließt; `<span>`, `<b>`, `<font>` … trennen nie, auch nicht als Flex-/Grid-Kind
 * (dessen `display` der Browser zu `block` umrechnet) oder mit `display:block`.
 * Icons (`<svg>`, `aria-hidden`) tragen nichts bei – ihr Inhalt steht nicht als
 * Text im Quelltext.
 *
 * Roh, also mit dem Leerraum, wie er im DOM steht: Grundlage der
 * Plausibilitätsprüfung (`textAnomaly`). Gemeldet wird `collapseText(…)`.
 */
function rawText(el: Node): string {
  let out = "";
  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) out += (node as Text).data;
    else if (node.nodeType === Node.ELEMENT_NODE) {
      const child = node as Element;
      if (child.tagName === "BR") out += "\n";
      else if (hidesText(child)) return;
      else {
        const sep = BLOCK_TAGS.has(child.tagName) && breaksText(child) ? "\n" : "";
        out += sep;
        node.childNodes.forEach(visit);
        out += sep;
      }
    }
  };
  el.childNodes.forEach(visit);
  return out;
}

/** Whitespace (auch Umbrüche, `&nbsp;`) zu einzelnen Leerzeichen, Ränder weg. */
function collapseText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Text eines Elements, wie er gemeldet und verglichen wird. ALTER und NEUER Text
 *  eines Edits entstehen beide hier – dieselbe Funktion, dieselben Regeln. */
function renderedText(el: Node): string {
  return collapseText(rawText(el));
}

// Dieselben Schwellen wie die Prüfung im Studio (`text-sanity.ts`).
const MAX_NEWLINE_RUN = 2;
const MAX_WHITESPACE_RATIO = 0.8;
const MIN_VISIBLE_FOR_RATIO = 8;
// Ab so vielen Zeichen gilt "jedes Zeichen einzeln" als zerlegter Text.
const MIN_SPACED_LETTERS = 3;

/** Meiste Zeilenumbrüche in EINEM zusammenhängenden Leerraum-Block. */
function newlineRun(raw: string): number {
  let most = 0;
  for (const block of raw.replace(/\r\n?/g, "\n").trim().match(/\s+/g) ?? []) {
    const count = block.split("\n").length - 1;
    if (count > most) most = count;
  }
  return most;
}

function tooMuchWhitespace(text: string): boolean {
  const whitespace = text.length - text.replace(/\s/g, "").length;
  const visible = text.length - whitespace;
  return visible >= MIN_VISIBLE_FOR_RATIO && whitespace > visible * MAX_WHITESPACE_RATIO;
}

/** "H e l l o": jedes sichtbare Zeichen durch Leerraum vom nächsten getrennt. */
function isSpacedOut(text: string): boolean {
  return text.replace(/\s/g, "").length >= MIN_SPACED_LETTERS && /^\S(?:\s\S)+$/.test(text);
}

/**
 * Letzte Prüfung, bevor ein Text-Edit gemeldet wird: bringt der neue Text eine
 * Auffälligkeit mit, die der alte nicht hatte? Dann wurde das DOM während des
 * Edits zerlegt (Animations-Bibliothek, Re-Render, Browser-Eigenheit) – der Text
 * ist nicht verlässlich lesbar und wird NICHT gemeldet.
 *  - mehr als zwei Zeilenumbrüche am Stück (roher Text),
 *  - Leerraum-Anteil explodiert (gemeldeter Text),
 *  - `foreign` (fremde Elemente im editierten Bereich) und jedes Zeichen einzeln.
 */
export function textAnomaly(rawOld: string, rawNew: string, foreign = false): boolean {
  if (newlineRun(rawNew) > MAX_NEWLINE_RUN && newlineRun(rawOld) <= MAX_NEWLINE_RUN) return true;
  const oldText = collapseText(rawOld);
  const newText = collapseText(rawNew);
  if (tooMuchWhitespace(newText) && !tooMuchWhitespace(oldText)) return true;
  return foreign && isSpacedOut(newText) && !isSpacedOut(oldText);
}

// Hüllen, wie Split-Text-Bibliotheken (GSAP SplitText, framer "stagger letters" …)
// sie zur Laufzeit um Zeichen/Wörter legen.
const WRAPPER_TAGS = new Set(["SPAN", "DIV"]);
const WRAPPER_DEPTH = 3;

/**
 * Reine Hülle um ein Stück Text: `<span>`/`<div>`, das inline fließt, selbst keine
 * Quelltext-Position trägt (im Quelltext geschriebene `<span>`s mit Text sind
 * annotiert – diese hier entstehen zur Laufzeit) und nur Text oder weitere solche
 * Hüllen enthält. Zeilen-Hüllen (Block) zählen NICHT: wo sie umbrechen, bestimmt
 * das Layout, nicht der Quelltext.
 */
function isBareWrapper(el: Element, depth = 0): boolean {
  if (!WRAPPER_TAGS.has(el.tagName) || depth >= WRAPPER_DEPTH) return false;
  if (hidesText(el) || breaksText(el)) return false;
  if (el.hasAttribute(LOC_ATTR) || el.hasAttribute(RICH_ATTR) || el.hasAttribute(MIXED_ATTR)) return false;
  if (el.hasAttribute(UI_ATTR) || el.hasAttribute(WRAP_ATTR)) return false;
  if ((el.textContent ?? "") === "") return false; // leer = Icon/Platzhalter, keine Text-Hülle
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) continue;
    if (child.nodeType !== Node.ELEMENT_NODE) return false;
    if (!isBareWrapper(child as Element, depth + 1)) return false;
  }
  return true;
}

/** Der zusammenhängende Text-Lauf eines Elements: Kindknoten von `first` bis
 *  `last` (jeweils einschließlich). `split` = der Text steckt (auch) in Hüllen. */
type TextRun = { first: number; last: number; split: boolean };

/**
 * "Simple text": abgesehen von dekorativen Kindern nur Textknoten und `<br>`, mit
 * sichtbarem Text. Dekorative Kinder dürfen nur VOR und/oder NACH dem Text stehen
 * (`<a><svg/>Text</a>`, `<a>Weiter <span aria-hidden="true">→</span></a>`): der
 * Text muss ein zusammenhängender Lauf sein, damit er als Ganzes editierbar ist.
 *
 * Ebenfalls editierbar: Text, den eine Bibliothek zur Laufzeit in reine Hüllen
 * zerlegt hat (`<h1><span>H</span><span>i</span></h1>`, siehe `isBareWrapper`).
 * Sein Text ist die Verkettung der Hüllen-Inhalte; editiert wird über einen
 * temporären, flachen Textknoten (`prepareHost`). Alles andere mit
 * Element-Kindern (Formatierung, Zeilen-Hüllen, annotierte Kinder) bleibt gesperrt.
 */
function textRun(el: HTMLElement): TextRun | null {
  if (NON_TEXT_TAGS.has(el.tagName)) return null;
  const kids = Array.from(el.childNodes);
  const wrapper = (node: Node) => node.nodeType === Node.ELEMENT_NODE && isBareWrapper(node as Element);
  const split = kids.some((kid) => wrapper(kid) && (kid.textContent ?? "").trim() !== "");
  let hasText = false;
  let first = -1;
  let last = -1;
  // 0 = vor dem Text, 1 = im Text, 2 = dekoratives Kind nach dem Text gesehen
  let phase = 0;
  for (let index = 0; index < kids.length; index++) {
    const child = kids[index]!;
    // Im zerlegten Text gehören auch Hüllen um ein Leerzeichen zum Lauf.
    const inWrapper = split && wrapper(child);
    if (inWrapper || isTextContent(child)) {
      if (phase === 2) return null;
      phase = 1;
      if (first < 0) first = index;
      last = index;
      if (child.nodeType === Node.TEXT_NODE || (inWrapper && (child.textContent ?? "").trim() !== "")) hasText = true;
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      if (!isDecorative(child as Element)) return null;
      if (phase === 1) phase = 2;
    }
  }
  return hasText ? { first, last, split } : null;
}

function isSimpleText(el: HTMLElement): boolean {
  return textRun(el) !== null;
}

/**
 * Bereitet `el` zum Editieren vor und liefert das Element, das contenteditable
 * wird (`el` selbst oder einen temporären Wrapper):
 *  - Zerlegter Text (Hüllen pro Zeichen/Wort) wird durch EINEN Textknoten mit
 *    demselben Text ersetzt – im Hüllen-Geflecht würde der Browser beim Tippen
 *    beliebige Fragmente hinterlassen.
 *  - Hat `el` dekorative Kinder (Icon), wandert der Text in einen temporären
 *    `<span>`: nur er wird editierbar, das Icon bleibt unantastbar.
 * Die Originalknoten hält `snapshot` fest; `restore` stellt sie wieder her.
 */
function prepareHost(el: HTMLElement): HTMLElement {
  const run = textRun(el);
  if (!run) return el;
  const kids = Array.from(el.childNodes);
  let content: ChildNode[] = kids.slice(run.first, run.last + 1);
  if (run.split) {
    // `&nbsp;` setzen Split-Bibliotheken für Leerzeichen ein – zurück zu Leerzeichen.
    const holder = document.createElement("span");
    const anchor = content[0]!;
    el.insertBefore(holder, anchor);
    holder.append(...content);
    const flat = document.createTextNode(collapseText(rawText(holder)));
    holder.replaceWith(flat);
    content = [flat];
  }
  const decorated = kids.some(
    (kid, index) =>
      (index < run.first || index > run.last) &&
      kid.nodeType === Node.ELEMENT_NODE &&
      isDecorative(kid as Element),
  );
  // WebKit nimmt einem editierbaren <button> den Fokus sofort wieder; ein Kind darin behält ihn.
  if (!decorated && el.localName !== "button") return el;
  const wrap = document.createElement("span");
  wrap.setAttribute(WRAP_ATTR, "");
  el.insertBefore(wrap, content[0]!);
  wrap.append(...content);
  return wrap;
}

/** Löst den temporären Wrapper wieder auf: sein Inhalt rückt an seine Stelle. */
function unwrapText(el: HTMLElement, wrap: HTMLElement): void {
  if (wrap.parentNode === el) wrap.replaceWith(...Array.from(wrap.childNodes));
  else wrap.remove();
}

/** Der Text-Lauf nach einem Edit: alles zwischen den dekorativen Rand-Kindern. */
function editedRun(el: HTMLElement): ChildNode[] {
  const kids = Array.from(el.childNodes);
  const outside = (node: ChildNode) =>
    node.nodeType === Node.ELEMENT_NODE
      ? (node as Element).tagName !== "BR" && isDecorative(node as Element)
      : node.nodeType !== Node.TEXT_NODE || (node as Text).data.trim() === "";
  let first = 0;
  let last = kids.length - 1;
  while (first <= last && outside(kids[first]!)) first++;
  while (last >= first && outside(kids[last]!)) last--;
  return kids.slice(first, last + 1);
}

/** Hat der Browser (oder fremder Code) Elemente im editierten Text hinterlassen?
 *  Erwartet sind dort nur Textknoten und `<br>`. */
function hasForeignElements(nodes: ChildNode[]): boolean {
  return nodes.some((node) => node.nodeType === Node.ELEMENT_NODE && (node as Element).tagName !== "BR");
}

/**
 * Link/Button, dessen einziger Inhalt – neben dekorativen Kindern – EIN annotiertes
 * Textelement ist (`<a><svg/><span data-ek-loc>Text</span></a>`): liefert dieses
 * Element. So erscheint die Pill auch, wenn der Zeiger auf dem Icon oder dem
 * Innenabstand des Links steht. Nicht annotierte Hüllen dazwischen werden
 * durchschritten (begrenzte Tiefe).
 */
function soleLabel(container: Element | null): HTMLElement | null {
  let at: Element | null = container;
  for (let depth = 0; at && depth < 4; depth++) {
    let only: Element | null = null;
    for (const child of Array.from(at.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        if ((child as Text).data.trim() !== "") return null;
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const el = child as Element;
        if (el.tagName === "BR" || isDecorative(el)) continue;
        if (only) return null;
        only = el;
      }
    }
    if (!(only instanceof HTMLElement)) return null;
    if (only.hasAttribute(RICH_ATTR) || only.hasAttribute(UI_ATTR)) return null;
    if (only.hasAttribute(LOC_ATTR) && isSimpleText(only)) return only;
    at = only;
  }
  return null;
}

type Disambiguation = {
  occurrence: { index: number; total: number };
  context: { before: string | null; after: string | null };
};

/** Reihenfolge zweier Knoten im Quelltext-Stand der Seite (< 0: `a` steht davor). */
type Order = (a: Node, b: Node) => number;

/** Alle annotierten "simple text"-Elemente der Seite in der Reihenfolge, in der sie
 *  im QUELLTEXT stehen: nur lokal verschobene Listeneinträge/Sektionen zählen an
 *  ihrem alten Platz, Nur-Vorschau-Knoten gar nicht. */
function simpleTextElements(originals: ReadonlyMap<HTMLElement, string>, order: Order): HTMLElement[] {
  // Lokal geleerte Elemente fallen aus isSimpleText heraus, gehören im Original aber dazu.
  return Array.from(document.querySelectorAll<HTMLElement>(`[${LOC_ATTR}]`)).filter(
    (other) =>
      !other.closest(`[${PREVIEW_ATTR}]`) &&
      !other.hasAttribute(RICH_ATTR) &&
      !other.hasAttribute(MIXED_ATTR) &&
      !other.closest(`[${UI_ATTR}]`) &&
      !other.closest(`[${RICH_ATTR}]`) &&
      (originals.has(other) || isSimpleText(other)),
  ).sort(order);
}

/** Originaltext des vorherigen / nächsten "simple text"-Elements um einen
 *  formatierten Block herum (der selbst nicht in der Liste steht). */
function richContext(
  el: HTMLElement,
  originals: ReadonlyMap<HTMLElement, string>,
  order: Order,
): { before: string | null; after: string | null } {
  let before: HTMLElement | undefined;
  let after: HTMLElement | undefined;
  for (const other of simpleTextElements(originals, order)) {
    if (other.contains(el) || el.contains(other)) continue;
    if (order(other, el) < 0) before = other;
    else {
      after = other;
      break;
    }
  }
  const text = (other: HTMLElement | undefined) =>
    other ? (originals.get(other) ?? renderedText(other)).slice(0, CONTEXT_MAX) : null;
  return { before: text(before), after: text(after) };
}

/** Position des Elements unter gleichlautenden Texten plus Nachbartexte. Muss
 *  VOR der Textänderung laufen – danach passt der Originaltext nicht mehr.
 *  `originals` liefert für lokal bereits geänderte Elemente den ORIGINALtext:
 *  occurrence/context beschreiben die Seite, wie sie im Quelltext steht, nicht
 *  die ungespeicherten Edits der Nachbarn. */
function disambiguate(
  el: HTMLElement,
  oldText: string,
  originals: ReadonlyMap<HTMLElement, string>,
  order: Order,
): Disambiguation {
  const all = simpleTextElements(originals, order);
  const originalText = (other: HTMLElement) => originals.get(other) ?? renderedText(other);
  const same = all.filter((other) => other === el || originalText(other) === oldText);
  // Vorfahren/Nachfahren des Elements zählen nicht als Nachbarn.
  const related = (other: HTMLElement) => other !== el && (other.contains(el) || el.contains(other));
  const neighbours = all.filter((other) => !related(other));
  const at = neighbours.indexOf(el);
  const text = (other: HTMLElement | undefined) =>
    other ? originalText(other).slice(0, CONTEXT_MAX) : null;
  return {
    occurrence: { index: Math.max(0, same.indexOf(el)), total: Math.max(1, same.length) },
    context: {
      before: at > 0 ? text(neighbours[at - 1]) : null,
      after: at >= 0 ? text(neighbours[at + 1]) : null,
    },
  };
}

function snapshot(el: HTMLElement): SavedNode[] {
  return Array.from(el.childNodes).map((node) => ({
    node,
    data: node.nodeType === Node.TEXT_NODE ? (node as Text).data : null,
  }));
}

/** Stellt die ORIGINAL-Knoten wieder her (kein innerHTML): React hält Referenzen
 *  auf seine Textknoten und könnte ersetzte Knoten nicht mehr aktualisieren. */
function restore(el: HTMLElement, nodes: SavedNode[]): void {
  for (const { node, data } of nodes) {
    if (data !== null) (node as Text).data = data;
  }
  el.replaceChildren(...nodes.map((saved) => saved.node));
}

/**
 * Führt ein gerendertes `src` auf den Wert zurück, der am ehesten im Quelltext
 * steht (z. B. Optimizer-URL → Original-URL). `null`/`undefined` = unverändert.
 */
export type UnwrapImageSrc = (src: string, img: HTMLImageElement) => string | null | undefined;

/**
 * Meldet der Bridge Routenwechsel: `notify` nach jeder möglichen Pfadänderung
 * aufrufen; die Rückgabe räumt wieder auf. Wird erst nach dem Handshake
 * gestartet – für normale Besucher läuft nichts davon.
 */
export type WatchNavigation = (notify: () => void) => () => void;

export interface BridgeOptions {
  unwrapImageSrc?: UnwrapImageSrc | undefined;
  watchNavigation?: WatchNavigation | undefined;
}

function newEditId(): string {
  // randomUUID existiert nur im Secure Context (Preview über http://-LAN sonst nicht).
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `ek-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function setAttr(el: Element, name: string, value: string | null): void {
  if (value === null) el.removeAttribute(name);
  else el.setAttribute(name, value);
}

// --- Toolbar für formatierten Text -----------------------------------------------

type RichCommand = "bold" | "italic" | "link" | "list" | "clear";

interface RichToolbar {
  show(el: HTMLElement, options: { list: boolean }): void;
  hide(): void;
  place(el: HTMLElement): void;
  state(active: { bold: boolean; italic: boolean }): void;
  contains(target: EventTarget | null): boolean;
  destroy(): void;
}

/** `document.execCommand` – pragmatischer Weg für Formatierung; fehlt z. B. in jsdom. */
function exec(command: string, value?: string): boolean {
  try {
    return typeof document.execCommand === "function" && document.execCommand(command, false, value);
  } catch {
    return false;
  }
}

/** Läuft gerade eine IME-Komposition? `keyCode` 229 deckt Browser ab, die
 *  `isComposing` beim bestätigenden Enter nicht (mehr) setzen (Safari). */
function isComposing(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229;
}

function queryValue(command: string): string {
  try {
    return typeof document.queryCommandValue === "function" ? document.queryCommandValue(command) : "";
  } catch {
    return "";
  }
}

function queryState(command: string): boolean {
  try {
    return typeof document.queryCommandState === "function" && document.queryCommandState(command);
  } catch {
    return false;
  }
}

/**
 * Kleine schwebende Leiste über dem editierten Block: Bold, Italic, Link (mit
 * eigenem URL-Feld statt `window.prompt`), Liste, Formatierung entfernen, Done.
 * Buttons nehmen dem Block den Fokus nicht weg (mousedown wird unterdrückt),
 * damit die Textauswahl erhalten bleibt.
 */
function createRichToolbar(mount: HTMLElement, handlers: {
  /** Führt die Aktion aus; ein String ist eine Fehlermeldung (Link). */
  command: (command: RichCommand, value?: string) => string | null;
  done: () => void;
  /** Fokus verlässt die Toolbar (`to` = neues Ziel). */
  leave: (to: EventTarget | null) => void;
}): RichToolbar {
  const BUTTON =
    "margin:0;padding:0 8px;min-width:28px;height:28px;border:0;border-radius:4px;background:transparent;" +
    "color:inherit;font:inherit;cursor:pointer;white-space:nowrap";
  const root = document.createElement("div");
  root.setAttribute(UI_ATTR, "");
  root.setAttribute("role", "toolbar");
  root.setAttribute("aria-label", "Text formatting");
  root.style.cssText =
    `display:none;position:fixed;z-index:${TOP_Z};pointer-events:auto;box-sizing:border-box;max-width:calc(100vw - 8px);` +
    "padding:4px;border:1px solid #d1d5db;border-radius:8px;background:#fff;color:#111827;" +
    "box-shadow:0 4px 16px rgba(0,0,0,.16);font:500 13px/28px system-ui,sans-serif;text-align:left";

  const row = document.createElement("div");
  row.style.cssText = "display:flex;align-items:center;gap:2px";
  const button = (label: string, title: string, command: string, extra = "") => {
    const el = document.createElement("button");
    el.type = "button";
    el.textContent = label;
    el.title = title;
    el.setAttribute("aria-label", title);
    el.setAttribute("data-ek-git-command", command);
    el.style.cssText = BUTTON + extra;
    return el;
  };
  const bold = button("B", "Bold", "bold", ";font-weight:700");
  const italic = button("I", "Italic", "italic", ";font-style:italic");
  const link = button("Link", "Link", "link");
  const list = button("• List", "Bulleted list", "list");
  const clear = button("Clear", "Clear formatting", "clear");
  const done = button("Done", "Done", "done", `;margin-left:6px;background:${ACCENT};color:#fff`);
  row.append(bold, italic, link, list, clear, done);

  // Link-Zeile: eigenes Eingabefeld, kein window.prompt (im iframe oft blockiert).
  const form = document.createElement("form");
  form.noValidate = true;
  form.style.cssText = "display:none;align-items:center;gap:4px;margin:4px 0 0";
  const input = document.createElement("input");
  input.type = "text";
  input.inputMode = "url";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.placeholder = "https://…  (leave empty to remove the link)";
  input.setAttribute("aria-label", "Link URL");
  input.style.cssText =
    "flex:1;min-width:220px;height:28px;box-sizing:border-box;margin:0;padding:0 8px;border:1px solid #d1d5db;" +
    "border-radius:4px;background:#fff;color:inherit;font:inherit";
  const apply = button("Apply", "Apply link", "link-apply", `;background:${ACCENT};color:#fff`);
  apply.type = "submit";
  const cancel = button("Cancel", "Cancel link", "link-cancel");
  form.append(input, apply, cancel);
  const error = document.createElement("div");
  error.setAttribute("role", "alert");
  error.style.cssText = "display:none;padding:2px 4px 0;color:#b91c1c";
  root.append(row, form, error);
  mount.appendChild(root);

  // Auswahl im Block, solange das Link-Feld den Fokus hat.
  let savedRange: Range | null = null;
  let target: HTMLElement | null = null;

  const setError = (message: string | null) => {
    error.textContent = message ?? "";
    error.style.display = message ? "block" : "none";
    if (target) api.place(target);
  };

  const restoreSelection = () => {
    target?.focus();
    if (!savedRange) return;
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(savedRange);
  };

  const closeLink = () => {
    form.style.display = "none";
    setError(null);
    savedRange = null;
  };

  const cancelLink = () => {
    const range = savedRange;
    closeLink();
    savedRange = range;
    restoreSelection();
    savedRange = null;
  };

  const openLink = () => {
    const selection = window.getSelection();
    savedRange = selection && selection.rangeCount > 0 ? selection.getRangeAt(0).cloneRange() : null;
    // Steht der Cursor in einem Link, wird dessen Ziel bearbeitet.
    let existing: Node | null = savedRange?.commonAncestorContainer ?? null;
    while (existing && existing !== target && !(existing instanceof HTMLAnchorElement)) {
      existing = existing.parentNode;
    }
    input.value = existing instanceof HTMLAnchorElement ? (existing.getAttribute("href") ?? "") : "";
    setError(null);
    form.style.display = "flex";
    if (target) api.place(target);
    input.focus();
    input.select();
  };

  const submitLink = () => {
    restoreSelection();
    const message = handlers.command("link", input.value);
    if (message) {
      setError(message);
      input.focus();
      return;
    }
    closeLink();
  };

  const onMouseDown = (event: MouseEvent) => {
    // Nur das Eingabefeld darf den Fokus (und damit die Auswahl) übernehmen.
    if (event.target !== input) event.preventDefault();
  };

  const onClick = (event: MouseEvent) => {
    const el = event.target instanceof Element ? event.target.closest("[data-ek-git-command]") : null;
    const command = el?.getAttribute("data-ek-git-command");
    if (!command || (el as HTMLButtonElement).disabled) return;
    event.preventDefault();
    event.stopPropagation();
    if (command === "done") handlers.done();
    else if (command === "link") {
      if (form.style.display === "none") openLink();
      else {
        closeLink();
        restoreSelection();
      }
    } else if (command === "link-apply") submitLink();
    else if (command === "link-cancel") {
      cancelLink();
    } else handlers.command(command as RichCommand);
  };

  const onSubmit = (event: Event) => {
    event.preventDefault();
    submitLink();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && form.style.display !== "none") {
      event.preventDefault();
      cancelLink();
    }
    event.stopPropagation();
  };

  const onFocusOut = (event: FocusEvent) => {
    if (event.relatedTarget instanceof Node && root.contains(event.relatedTarget)) return;
    handlers.leave(event.relatedTarget);
  };

  root.addEventListener("mousedown", onMouseDown);
  root.addEventListener("click", onClick);
  form.addEventListener("submit", onSubmit);
  root.addEventListener("keydown", onKeyDown);
  root.addEventListener("focusout", onFocusOut);

  const api: RichToolbar = {
    show(el, options) {
      target = el;
      closeLink();
      list.disabled = !options.list;
      list.style.opacity = options.list ? "1" : ".4";
      list.style.cursor = options.list ? "pointer" : "default";
      root.style.display = "block";
      api.state({ bold: false, italic: false });
      api.place(el);
    },
    hide() {
      target = null;
      closeLink();
      root.style.display = "none";
    },
    place(el) {
      if (root.style.display === "none") return;
      const rect = el.getBoundingClientRect();
      const height = root.offsetHeight || 38;
      const width = root.offsetWidth || 320;
      // Über dem Block; ohne Platz darunter – immer im sichtbaren Bereich.
      let top = rect.top - height - 8;
      if (top < 4) top = Math.min(rect.bottom + 8, window.innerHeight - height - 4);
      const left = Math.min(Math.max(4, rect.left), Math.max(4, window.innerWidth - width - 4));
      root.style.top = `${Math.max(4, top)}px`;
      root.style.left = `${left}px`;
    },
    state(active) {
      for (const [el, on] of [[bold, active.bold], [italic, active.italic]] as const) {
        el.setAttribute("aria-pressed", String(on));
        el.style.background = on ? "#e5e7eb" : "transparent";
      }
    },
    contains(node) {
      return node instanceof Node && root.contains(node);
    },
    destroy() {
      root.removeEventListener("mousedown", onMouseDown);
      root.removeEventListener("click", onClick);
      form.removeEventListener("submit", onSubmit);
      root.removeEventListener("keydown", onKeyDown);
      root.removeEventListener("focusout", onFocusOut);
      root.remove();
    },
  };
  return api;
}

export interface Bridge {
  navigated(pathname: string): void;
  destroy(): void;
}

/** Zustand pro Seiten-Load (überlebt Re-Mounts der Komponente, z. B. React
 *  StrictMode): höchstens EINE aktive Bridge und höchstens EIN `ek:git-ready`
 *  je Bridge, Studio-Origin und Pfad. `memory` gehört den Elementen der Seite, nicht
 *  der Bridge: auch eine neue Instanz muss gemeldete Änderungen zurücknehmen können. */
type Registry = {
  active: Bridge | null;
  ready: { origin: string; pathname: string } | null;
  memory?: Memory;
};

type Memory = {
  edits: Map<string, EditRecord>;
  /** Normalisierter Originaltext jedes lokal geänderten Elements (vor dem ersten Edit). */
  originals: Map<HTMLElement, string>;
  /** Formatierter Text: Original-Markup (erster Edit) und das zuletzt gemeldete Markup je Element. */
  richOriginals: Map<HTMLElement, string>;
  richCurrent: Map<HTMLElement, string>;
  /** Zurückgenommenes für `ek:git-reapply`; `before` = was das Element danach zeigt. */
  undone: Map<string, { record: EditRecord; before: string; again: () => void }>;
};

function registry(): Registry {
  const host = window as unknown as Record<string, Registry | undefined>;
  return (host[GIT_REGISTRY_KEY] ??= { active: null, ready: null });
}

/**
 * Startet die Bridge. `hello` = Origin eines Handshakes, den der Einstieg
 * (`bridge-entry.ts`) bereits empfangen und geprüft hat: er wird sofort mit
 * `ek:git-ready` beantwortet. Aufrufer müssen sichergestellt haben, dass die
 * Seite in einem iframe läuft.
 */
export function createBridge(origins: string[], options: BridgeOptions = {}, hello?: string): Bridge {
  const shared = registry();
  // Idempotent: eine zweite Instanz (doppelt eingebundene Komponente, Re-Mount ohne
  // Cleanup) ersetzt die erste, statt Listener zu verdoppeln.
  shared.active?.destroy();
  let destroyed = false;
  const parent = window.parent;
  let studioOrigin: string | null = null;
  let lastPath = window.location.pathname;
  /** Kennung dieser Bridge; sie steckt auch in den ids des Auswahl-Modells. */
  const instance = newEditId().slice(0, 8);
  const { edits, originals, richOriginals, richCurrent, undone } = (shared.memory ??= {
    edits: new Map(),
    originals: new Map(),
    richOriginals: new Map(),
    richCurrent: new Map(),
    undone: new Map(),
  });
  let editing: (TextEditing & Disambiguation) | null = null;
  // Formatierter Text: laufende Sitzung und Cache der Konformitätsprüfung.
  let rich: RichEditing | null = null;
  const richOk = new WeakMap<HTMLElement, boolean>();
  let toolbar: RichToolbar | null = null;
  let hovered: HTMLElement | null = null;
  let styleEl: HTMLStyleElement | null = null;
  // Eigene UI (Pill, Toolbar) lebt in EINEM Container – im Top-Layer (Popover-API),
  // wo verfügbar; sonst mit höchstem z-index direkt unter <html>.
  let layer: HTMLElement | null = null;
  let layerIsPopover = false;
  let scrollFrame: number | null = null;
  let pill: HTMLButtonElement | null = null;
  let pillTarget: Hit | null = null;
  let pillTimer: ReturnType<typeof setTimeout> | null = null;
  let notice: HTMLElement | null = null;
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;
  let stopWatching: (() => void) | null = null;
  // Listen und Sektionen (bridge-structure.ts): erst nach `ek:git-structure` sichtbar.
  let structure: Structure | null = null;
  // Auswahl-Modell (bridge-canvas.ts): aus, bis das Studio `ek:git-canvas` schickt.
  let canvas: Canvas | null = null;
  /** Element, das gerade einen Vorschlag nur zeigt; `text` = sein echter Text. */
  let previewed: { el: HTMLElement; nodes: SavedNode[]; shown: SavedNode[]; text: string } | null = null;
  let scanTimer: ReturnType<typeof setTimeout> | null = null;
  const order = (a: Node, b: Node): number =>
    structure?.compare(a, b) ?? (a === b ? 0 : a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
  // Vom Studio als nicht auflösbar gemeldet. Zusätzlich zum Element selbst merken
  // wir Position + Originalinhalt: rendert React das Element neu (Routenwechsel
  // und zurück), bleibt der Hinweis für den Rest der Sitzung bestehen.
  const unresolvableKeys = new Map<string, string>();

  /** `src`, wie es am ehesten im Quelltext steht (siehe `UnwrapImageSrc`). */
  const sourceSrc = (img: HTMLImageElement): string => {
    const raw = img.getAttribute("src") ?? "";
    try {
      return options.unwrapImageSrc?.(raw, img) || raw;
    } catch {
      return raw; // fehlerhafte Fremdfunktion: Attributwert unverändert melden
    }
  };

  const unresolvableKey = (el: HTMLElement, content: string) =>
    `${el.getAttribute(LOC_ATTR) ?? ""}\n${el.tagName}\n${content}`;

  /** Aktueller (unbearbeiteter) Inhalt, wie er für den Schlüssel zählt. */
  const contentOf = (el: HTMLElement): string =>
    el instanceof HTMLImageElement
      ? sourceSrc(el)
      : el.hasAttribute(RICH_ATTR)
        ? el.innerHTML
        : renderedText(el);

  const isUnresolvable = (el: HTMLElement): boolean => {
    if (el.hasAttribute(UNRESOLVABLE_ATTR)) return true;
    if (unresolvableKeys.size === 0) return false;
    const reason = unresolvableKeys.get(unresolvableKey(el, contentOf(el)));
    if (reason === undefined) return false;
    el.setAttribute(UNRESOLVABLE_ATTR, reason);
    return true;
  };

  const post = (message: GitSiteMessage) => {
    if (studioOrigin) parent.postMessage(message, studioOrigin);
  };

  // --- Treffer-Ermittlung ---------------------------------------------------

  const textHit = (el: HTMLElement, via: Element): Hit => {
    if (isUnresolvable(el)) return { el, kind: "unresolvable", via };
    // Zusammengesetzter Text: im Quelltext nicht eindeutig auffindbar.
    return { el, kind: el.hasAttribute(MIXED_ATTR) ? "mixed" : "text", via };
  };

  const classify = (target: EventTarget | null): Hit | null => {
    if (!(target instanceof Element)) return null;
    if (target.closest(`[${UI_ATTR}]`)) return null;
    // Duplikat/neuer Eintrag: steht noch nicht im Quelltext, Texte darin auch nicht.
    if (structure?.isPreview(target)) return null;
    const el = target.closest(`[${LOC_ATTR}]`);
    // Bilder IM formatierten Text gehören zum Block (der damit gesperrt ist).
    if (target instanceof HTMLImageElement && !(el !== target && el?.hasAttribute(RICH_ATTR))) {
      if (!target.getAttribute("src")) return null;
      return { el: target, kind: isUnresolvable(target) ? "unresolvable" : "image", via: target };
    }
    if (el instanceof HTMLElement) {
      if (el.hasAttribute(RICH_ATTR)) {
        if (isUnresolvable(el)) return { el, kind: "unresolvable", via: target };
        // Editierbar nur, wenn der Inhalt vollständig aus Allowlist-Markup besteht.
        let ok = richOk.get(el);
        if (ok === undefined) richOk.set(el, (ok = richConforms(el)));
        return { el, kind: ok ? "rich" : "rich-locked", via: target };
      }
      if (isSimpleText(el)) return textHit(el, target);
    }
    // Zeiger auf Icon/Innenabstand eines Links, dessen Text in einem annotierten
    // Kind steht: dieses Kind ist das Ziel (die Pill hängt an ihm).
    const label = soleLabel(target.closest(INTERACTIVE));
    return label ? textHit(label, target) : null;
  };

  // Formatierter Text: auch ein Link IM Text zählt (er soll weiter navigieren).
  const isInteractive = (hit: Hit) =>
    (hit.kind === "rich" ? hit.via : hit.el).closest(INTERACTIVE) !== null;
  // Nur Hinweis, keine Aktion.
  const isNotice = (hit: Hit) =>
    hit.kind === "rich-locked" || hit.kind === "mixed" || hit.kind === "unresolvable";

  // --- Hover + "Edit"-Pill ----------------------------------------------------

  const setHover = (hit: Hit | null) => {
    if (hovered && hovered !== hit?.el) hovered.removeAttribute(HOVER_ATTR);
    hovered = hit?.el ?? null;
    if (hit) {
      const plain = hit.kind === "text" || hit.kind === "image";
      hit.el.setAttribute(HOVER_ATTR, plain && isInteractive(hit) ? "link" : hit.kind);
    }
  };

  /**
   * Hebt den UI-Container an die Spitze des Top-Layers: Top-Layer-Elemente stapeln
   * in der Reihenfolge ihres Öffnens, ein später geöffnetes Popover/Dialog der
   * Seite (Cookie-Banner) läge sonst über der Pill. Nur aufrufen, wenn der Fokus
   * nicht in der eigenen UI liegt (Schließen könnte ihn sonst verschieben).
   */
  const raiseLayer = () => {
    if (!layer || !layerIsPopover) return;
    try {
      layer.hidePopover();
      layer.showPopover();
    } catch {
      // Zustand unklar (z. B. vom Dokument gelöst): beim nächsten Mal erneut versuchen
    }
  };

  const hidePill = () => {
    if (pillTimer) clearTimeout(pillTimer);
    pillTimer = null;
    pillTarget = null;
    if (pill) pill.style.display = "none";
  };

  // Texte/Bilder in Links und Buttons: ein Klick soll weiter navigieren. Zum
  // Bearbeiten erscheint stattdessen eine kleine Pill über dem Element
  // (alternativ Alt-Klick).
  const showPill = (hit: Hit) => {
    if (!pill) return;
    if (pillTimer) clearTimeout(pillTimer);
    pillTimer = null;
    // Neu eingeblendet: über inzwischen geöffnete Overlays der Seite heben.
    if (pill.style.display === "none") raiseLayer();
    pillTarget = hit;
    const rect = hit.el.getBoundingClientRect();
    pill.textContent =
      hit.kind === "rich"
        ? "Edit formatted text"
        : hit.kind === "rich-locked"
          ? "This formatted block uses elements that can't be edited here yet"
          : hit.kind === "mixed"
          ? "This text is assembled from several parts and can't be edited here"
          : hit.kind === "unresolvable"
            ? hit.el instanceof HTMLImageElement
              ? "This image is managed elsewhere and can't be changed here"
              : "This text is managed elsewhere and can't be changed here"
          : hit.kind === "text"
            ? "Edit text"
            : "Change image";
    // Die Hinweise (gesperrt / zusammengesetzt / woanders gepflegt) sind keine Aktion.
    pill.style.cursor = isNotice(hit) ? "default" : "pointer";
    // Ein Hinweis darf Klicks auf das, was er überdeckt (z. B. die Listenzeile
    // darüber), nicht abfangen.
    pill.style.pointerEvents = isNotice(hit) ? "none" : "auto";
    pill.style.display = "block";
    // Über dem Element; ohne Platz darüber (Navigation am oberen Rand) darunter –
    // die Pill darf das Element selbst nie überdecken, sonst fängt sie dessen Klick ab.
    const above = rect.top >= 24;
    pill.style.top = `${above ? rect.top - 24 : Math.max(0, rect.bottom)}px`;
    pill.style.borderRadius = above ? "4px 4px 0 0" : "0 0 4px 4px";
    pill.style.left = `${Math.max(0, rect.left)}px`;
  };

  const onMouseOver = (event: MouseEvent) => {
    if (canvas?.on) {
      canvas.over(event);
      return;
    }
    if (editing || rich) return;
    const target = event.target;
    if (pill && target instanceof Node && pill.contains(target)) {
      if (pillTimer) clearTimeout(pillTimer);
      pillTimer = null;
      return;
    }
    const hit = classify(target);
    setHover(hit);
    if (hit && (isNotice(hit) || hit.kind === "rich" || isInteractive(hit))) showPill(hit);
    else if (pillTarget && !pillTimer) pillTimer = setTimeout(hidePill, 300);
  };

  // Escape in der Seite, während NICHT editiert wird: ans Studio weiterreichen (der
  // Fokus liegt im iframe, das Studio sähe die Taste sonst nie). Capture-Phase: ein
  // laufender Edit ist hier noch offen – sein Escape bricht nur ihn ab. Die Seite
  // selbst behält die Taste (Menü schließen …): kein preventDefault.
  const onKeyDown = (event: KeyboardEvent) => {
    if (isComposing(event) || (canvas?.on && canvas.key(event))) return;
    if (event.key !== "Escape" || event.repeat) return;
    if (editing || rich) return;
    if (toolbar?.contains(event.target)) return;
    post(createGitMessage("ek:git-key", { key: "Escape" }));
  };

  const onScroll = () => {
    hidePill();
    hideNotice();
    if (rich) toolbar?.place(rich.el);
  };

  // --- Text-Edit -------------------------------------------------------------

  const hideNotice = () => {
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = null;
    if (notice) notice.style.display = "none";
  };

  /** Kurzer Hinweis am Element (kein Dialog): verschwindet von selbst. */
  const showNotice = (el: Element, text: string, code: string) => {
    if (canvas?.on) {
      canvas.changed(code); // das Studio formuliert den Hinweis
      return;
    }
    if (!notice) return;
    hideNotice();
    raiseLayer();
    const rect = el.getBoundingClientRect();
    notice.textContent = text;
    notice.style.display = "block";
    const above = rect.top >= 28;
    notice.style.top = `${above ? rect.top - 28 : Math.max(0, rect.bottom + 4)}px`;
    notice.style.left = `${Math.max(0, rect.left)}px`;
    noticeTimer = setTimeout(hideNotice, NOTICE_MS);
  };

  const endPreview = () => {
    const last = previewed;
    previewed = null;
    if (!last) return;
    // Was React inzwischen geschrieben hat, gewinnt: neue Knoten bleiben stehen,
    // ein geänderter Textknoten behält seinen neuen Wert.
    const { el, nodes, shown } = last;
    if (el.childNodes.length !== shown.length || shown.some(({ node }, i) => el.childNodes[i] !== node)) return;
    restore(
      el,
      nodes.map((saved) => {
        const seen = shown.find(({ node }) => node === saved.node) ?? saved;
        const now = seen.data === null ? null : (saved.node as Text).data;
        return now === seen.data ? saved : { ...saved, data: now };
      }),
    );
  };

  /**
   * Die Seite geht (Seitenwechsel, Neuladen, Bridge ausgehängt): laufende Sitzung
   * übernehmen. React kann den Text des Elements schon überschrieben haben – gemeldet
   * wird, was getippt wurde, nie der neue Inhalt der Seite.
   */
  const leave = () => {
    const text = editing;
    if (text && rawText(text.el) !== (text.typed ?? text.rawOld)) {
      editing = null;
      release(text);
      const newText = collapseText(text.typed ?? "");
      if (newText !== "" && newText !== text.oldText) reportText(text, newText, newEditId());
      canvas?.changed();
    } else finishEdit(true);
    finishRich(true);
  };

  /** Beendet das Bearbeiten im DOM; der Text bleibt, wie er ist. */
  const release = ({ el, host }: TextEditing) => {
    host.removeEventListener("keydown", onEditKeyDown);
    host.removeEventListener("blur", onEditBlur);
    host.removeEventListener("paste", onEditPaste);
    host.removeEventListener("beforeinput", onEditBeforeInput);
    host.removeEventListener("input", onEditInput);
    host.removeEventListener("drop", onEditDrop);
    host.removeAttribute("contenteditable");
    host.removeAttribute(EDITING_ATTR);
    if (host !== el) {
      // Wrapper auflösen: das Element hat wieder seine ursprüngliche Form
      // (dekorative Kinder + Text), nur der Text ist ggf. neu.
      if (document.activeElement === host) host.blur();
      unwrapText(el, host);
    }
  };

  const reportText = ({ el, oldText, pathname, occurrence, context }: TextEditing & Disambiguation, newText: string, editId: string) =>
    post(
      createGitMessage("ek:git-text-edit", {
        editId,
        loc: el.getAttribute(LOC_ATTR),
        pathname,
        oldText,
        newText,
        tag: el.tagName.toLowerCase(),
        occurrence,
        context,
        ...(canvas?.on ? { target: canvas.idOf(el) } : {}),
      }),
    );

  /** `known`: wieder gezeigter Edit (`ek:git-restore`) – das Studio kennt ihn schon. */
  const finishEdit = (commit: boolean, known?: string) => {
    const current = editing;
    if (!current) return;
    editing = null; // zuerst: blur() unten feuert sonst rekursiv
    const { el, nodes, oldText, rawOld } = current;
    release(current);
    // Derselbe Weg wie beim alten Text (startEdit): Struktur des DOM, nie innerText.
    const rawNew = rawText(el);
    const newText = collapseText(rawNew);
    const run = editedRun(el);
    const foreign = hasForeignElements(run);
    // Das Studio verspricht, dass kein Text verloren geht: geleert = zurück, mit Hinweis.
    const emptied = commit && newText === "" && (canvas?.on ?? false);
    if (!commit || emptied || newText === oldText) {
      restore(el, nodes);
    } else if (textAnomaly(rawOld, rawNew, foreign)) {
      // Das DOM wurde während des Edits zerlegt – lieber nichts melden als
      // einen falsch gelesenen Text in den Quelltext schreiben lassen.
      restore(el, nodes);
      showNotice(el, UNREADABLE_NOTICE, "unreadable");
    } else {
      // Fremde Elemente (z. B. `<div>`-Zeilen des Browsers) nicht stehen lassen:
      // angezeigt wird genau der gemeldete Text.
      if (foreign) {
        const flat = document.createTextNode(newText);
        run[0]!.replaceWith(flat);
        for (const node of run.slice(1)) node.remove();
      }
      const editId = known ?? newEditId();
      edits.set(editId, { kind: "text", el, nodes, original: oldText });
      // Erster Edit dieses Elements: oldText ist der Text aus dem Quelltext.
      if (!originals.has(el)) originals.set(el, oldText);
      if (!known) reportText(current, newText, editId);
    }
    if (document.activeElement === el) el.blur();
    canvas?.changed(emptied ? "empty_text" : undefined);
  };

  /** Fügt Text an der Cursorposition ein – Umbrüche/Tabs als Leerzeichen. */
  const insertPlain = (text: string) => {
    const flat = text.replace(/\s+/g, " ");
    if (flat !== "") exec("insertText", flat);
  };

  function onEditKeyDown(event: KeyboardEvent) {
    // IME (japanisch, chinesisch, koreanisch …): Enter/Escape gehören der laufenden
    // Komposition (Kandidat bestätigen/verwerfen), nicht dem Edit.
    if (isComposing(event)) {
      event.stopPropagation();
      return;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      finishEdit(true);
    } else if (event.key === "Enter" && !editing?.multiline) {
      // Einzeiliger Text (kein `<br>` im Original): kein Umbruch, auch nicht per Shift.
      event.preventDefault();
    } else if (event.key === "Escape") {
      event.preventDefault();
      // Canvas: Escape geht eine Ebene zurück und behält den Text; verwerfen ist `cancel`.
      finishEdit(canvas?.on ?? false);
    }
    // Tastatur-Shortcuts der Seite (z. B. "/" für Suche) nicht auslösen.
    event.stopPropagation();
  }

  function onEditInput() {
    if (editing) editing.typed = rawText(editing.el);
  }

  function onEditBlur() {
    if (canvas?.held) return;
    finishEdit(true);
  }

  // Einfügen ist immer reiner, einzeiliger Text (auch mit "plaintext-only": dort
  // kämen Umbrüche der Zwischenablage als Zeilen im Element an).
  function onEditPaste(event: ClipboardEvent) {
    const text = event.clipboardData?.getData("text/plain");
    if (text === undefined) return;
    event.preventDefault();
    insertPlain(text);
  }

  function onEditDrop(event: DragEvent) {
    event.preventDefault();
  }

  /**
   * Fängt ab, was an Tastatur und Paste-Handler vorbei Umbrüche einfügt: Enter
   * virtueller Tastaturen (kein brauchbares keydown), IME, Diktat, Autokorrektur,
   * Automatisierung. Sonst legt der Browser je Zeile ein `<div>` an bzw. schreibt
   * Umbrüche in den Text.
   */
  function onEditBeforeInput(event: InputEvent) {
    const type = event.inputType;
    if (type === "insertParagraph" || type === "insertLineBreak") {
      // Mehrzeilige Elemente dürfen den Umbruch behalten (keydown regelt Shift+Enter).
      if (type === "insertParagraph" || !editing?.multiline) event.preventDefault();
      return;
    }
    if (event.isComposing || !type.startsWith("insert")) return;
    let text: string | null = event.data;
    if (text === null) {
      try {
        text = event.dataTransfer?.getData("text/plain") ?? null;
      } catch {
        text = null;
      }
    }
    if (text === null || !/[\r\n\t]/.test(text)) return;
    event.preventDefault();
    insertPlain(text);
  }

  /** Setzt den Cursor an die Klickstelle; false, wenn sie nicht im Text liegt. */
  const caretAt = (el: HTMLElement, point: { x: number; y: number }): boolean => {
    const doc = document as Document & {
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
      caretRangeFromPoint?: (x: number, y: number) => Range | null;
    };
    // Mit der Maus markiert und losgelassen: die Markierung ist gewollt.
    const marked = window.getSelection();
    if (canvas?.on && marked && !marked.isCollapsed && el.contains(marked.anchorNode) && el.contains(marked.focusNode)) return true;
    let range: Range | null = null;
    if (doc.caretPositionFromPoint) {
      const caret = doc.caretPositionFromPoint(point.x, point.y);
      if (caret && el.contains(caret.offsetNode)) {
        range = document.createRange();
        range.setStart(caret.offsetNode, caret.offset);
      }
    } else if (doc.caretRangeFromPoint) {
      const caret = doc.caretRangeFromPoint(point.x, point.y);
      if (caret && el.contains(caret.startContainer)) range = caret;
    }
    if (!range) return false;
    range.collapse(true);
    selectRange(range);
    return true;
  };

  /** `point`: Cursor dorthin statt alles zu markieren. `quiet`: ohne Fokus – der Text kommt vom Studio. */
  const startEdit = (el: HTMLElement, point?: { x: number; y: number }, quiet = false) => {
    if (editing) finishEdit(true);
    if (rich) finishRich(true);
    endPreview();
    setHover(null);
    hidePill();
    hideNotice();
    // Alter Text: aus der DOM-Struktur, bevor irgendetwas umgebaut wird.
    const rawOld = rawText(el);
    const oldText = collapseText(rawOld);
    const multiline = el.querySelector("br") !== null;
    // Position/Nachbarn jetzt bestimmen – nach dem Tippen stimmt der Text nicht mehr.
    // Wurde das Element schon einmal geändert, zählt für die Position sein Original.
    const position = disambiguate(el, originals.get(el) ?? oldText, originals, order);
    // Erst den Stand festhalten (Originalknoten in Originalreihenfolge), dann ggf.
    // zerlegten Text flach machen und den Text neben einem Icon in den temporären
    // Wrapper verschieben.
    const nodes = snapshot(el);
    const host = prepareHost(el);
    editing = { el, host, nodes, oldText, rawOld, multiline, pathname: window.location.pathname, typed: null, ...position };
    host.setAttribute("contenteditable", "plaintext-only");
    // Ältere Browser kennen "plaintext-only" nicht → normales contenteditable.
    if (host.isContentEditable === false) host.setAttribute("contenteditable", "true");
    host.setAttribute(EDITING_ATTR, "");
    host.addEventListener("keydown", onEditKeyDown);
    host.addEventListener("blur", onEditBlur);
    host.addEventListener("paste", onEditPaste);
    host.addEventListener("beforeinput", onEditBeforeInput);
    host.addEventListener("input", onEditInput);
    host.addEventListener("drop", onEditDrop);
    if (quiet) return;
    canvas?.calm(host);
    host.focus({ preventScroll: canvas?.on ?? false });
    try {
      const selection = window.getSelection();
      if (selection && !(point && caretAt(host, point))) {
        const range = document.createRange();
        range.selectNodeContents(host);
        // Ohne Auswahl-Modell alles markieren: Tippen ersetzt den Text. Mit ihm nie – der erste Buchstabe
        // löschte sonst den ganzen Text; der Cursor steht am Ende.
        if (canvas?.on) range.collapse(false);
        selection.removeAllRanges();
        selection.addRange(range);
      }
    } catch {
      // ohne Selection-API bleibt der Cursor am Anfang
    }
  };

  // --- Formatierter Text (data-ek-rich) ----------------------------------------

  const richSelection = (): Range | null => {
    const selection = window.getSelection();
    if (!rich || !selection || selection.rangeCount === 0) return null;
    const range = selection.getRangeAt(0);
    return rich.el.contains(range.commonAncestorContainer) ? range : null;
  };

  const selectRange = (range: Range) => {
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  };

  /** Nächster Vorfahre mit diesem Tag INNERHALB des editierten Blocks. */
  const enclosing = (node: Node | null, tag: string): HTMLElement | null => {
    for (let at = node; at && rich && at !== rich.el; at = at.parentNode) {
      if (at.nodeType === Node.ELEMENT_NODE && (at as Element).localName === tag) return at as HTMLElement;
    }
    return null;
  };

  /** Fallback ohne execCommand: Auswahl in ein Element packen. */
  const wrapSelection = (tag: string, href?: string): boolean => {
    const range = richSelection();
    if (!range || range.collapsed) return false;
    const wrapper = document.createElement(tag);
    if (href !== undefined) wrapper.setAttribute("href", href);
    wrapper.appendChild(range.extractContents());
    range.insertNode(wrapper);
    const inner = document.createRange();
    inner.selectNodeContents(wrapper);
    selectRange(inner);
    return true;
  };

  const insertAtSelection = (node: Node): boolean => {
    const range = richSelection();
    if (!range) return false;
    range.deleteContents();
    range.insertNode(node);
    const after = document.createRange();
    after.setStartAfter(node);
    after.collapse(true);
    selectRange(after);
    return true;
  };

  /** Toolbar-Aktionen. Liefert einen Fehlertext (nur beim Link) oder null. */
  function richCommand(command: RichCommand, value?: string): string | null {
    const current = rich;
    if (!current) return null;
    if (document.activeElement !== current.el) current.el.focus({ preventScroll: canvas?.on ?? false });
    // Der Browser soll Tags schreiben, keine `style`-Attribute. Die Einstellung
    // gilt dokumentweit – den vorherigen Wert merken, finishRich setzt ihn zurück.
    if (current.previousStyleWithCss === null) current.previousStyleWithCss = queryState("styleWithCSS");
    exec("styleWithCSS", "false");
    if (command === "bold") {
      if (!exec("bold")) wrapSelection(current.keepB ? "b" : "strong");
    } else if (command === "italic") {
      if (!exec("italic")) wrapSelection(current.keepI ? "i" : "em");
    } else if (command === "list") {
      if (!current.blocks) return null;
      exec("insertUnorderedList");
    } else if (command === "clear") {
      exec("removeFormat");
      exec("unlink");
    } else if (command === "link") {
      const range = richSelection();
      const existing = range ? enclosing(range.commonAncestorContainer, "a") : null;
      const href = (value ?? "").trim();
      if (href === "") {
        // Leeres Feld entfernt den Link.
        if (existing) existing.replaceWith(...Array.from(existing.childNodes));
        else exec("unlink");
      } else if (!isSafeRichHref(href)) {
        return LINK_UNSAFE;
      } else if (existing) {
        existing.setAttribute("href", href);
      } else if (!range || range.collapsed) {
        return LINK_NEEDS_SELECTION;
      } else if (!exec("createLink", href)) {
        wrapSelection("a", href);
      }
    }
    touched(current);
    toolbar?.place(current.el);
    return null;
  }

  function restoreRich(el: HTMLElement, saved: Node[]) {
    el.replaceChildren(...saved.map((node) => node.cloneNode(true)));
  }

  function finishRich(commit: boolean) {
    const current = rich;
    if (!current) return;
    rich = null; // zuerst: blur() unten feuert sonst rekursiv
    const { el, saved } = current;
    el.removeEventListener("keydown", onRichKeyDown);
    el.removeEventListener("blur", onRichBlur);
    el.removeEventListener("paste", onRichPaste);
    el.removeEventListener("drop", onRichDrop);
    el.removeEventListener("input", onRichInput);
    document.removeEventListener("selectionchange", onRichSelection);
    el.removeAttribute("contenteditable");
    el.removeAttribute(EDITING_ATTR);
    toolbar?.hide();
    // `defaultParagraphSeparator` / `styleWithCSS` gelten für das ganze Dokument:
    // andere Editoren der Seite sollen sie so vorfinden wie vor der Sitzung.
    if (current.previousSeparator !== null) exec("defaultParagraphSeparator", current.previousSeparator);
    if (current.previousStyleWithCss) exec("styleWithCSS", "true");

    // React schreibt das Markup bei jedem Rendern neu (`dangerouslySetInnerHTML`): es gilt, was getippt wurde.
    const page = el.innerHTML;
    const overwritten = commit && current.typed !== null && page !== current.typed.html;
    if (overwritten) el.replaceChildren(...current.typed!.nodes);
    const left = overwritten && current.pathname !== window.location.pathname;

    let newHtml: string | null = null;
    let emptied = false;
    if (commit && current.dirty) {
      // Was der Browser hinterlassen hat, wird durch saubere Knoten ersetzt und
      // mit dem eigenen Serializer (nicht innerHTML) kanonisch ausgegeben.
      el.replaceChildren(...normalizeRich(el, current));
      const html = serializeRich(el);
      // Dieselbe Prüfung wie im Studio: nur was sie besteht, wird gemeldet.
      emptied = renderedText(el) === "" && (canvas?.on ?? false);
      if (!emptied && html !== current.canonicalOld && sanitizeRichHtml(html).ok) newHtml = html;
    }
    if (newHtml === null) {
      // Unberührt bleiben die Originalknoten stehen; sonst zurück auf den Stand vor dem Edit.
      if (current.dirty) restoreRich(el, saved);
    } else {
      const editId = newEditId();
      // Steht im Element schon die nächste Seite, gibt es hier nichts mehr zurückzunehmen.
      if (!left) {
        edits.set(editId, { kind: "rich", el, saved, oldHtml: current.oldHtml });
        if (!richOriginals.has(el)) richOriginals.set(el, current.oldHtml);
        richCurrent.set(el, newHtml);
      }
      post(
        createGitMessage("ek:git-rich-edit", {
          editId,
          loc: el.getAttribute(LOC_ATTR),
          pathname: current.pathname,
          oldHtml: current.oldHtml,
          newHtml,
          oldText: current.oldText,
          newText: renderedText(el),
          tag: el.tagName.toLowerCase(),
          occurrence: current.occurrence,
          context: current.context,
          // Nur der Wortlaut anders (gleiche Tags, gleiche Link-Ziele, Text an
          // denselben Stellen) → false.
          formattingChanged: richStructure(newHtml) !== richStructure(current.canonicalOld),
          ...(canvas?.on ? { target: canvas.idOf(el) } : {}),
        }),
      );
    }
    if (left) el.innerHTML = page;
    if (document.activeElement === el) el.blur();
    canvas?.changed(emptied ? "empty_text" : undefined);
  }

  function onRichKeyDown(event: KeyboardEvent) {
    const current = rich;
    if (!current) return;
    // IME: siehe onEditKeyDown.
    if (isComposing(event)) {
      event.stopPropagation();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      finishRich(canvas?.on ?? false);
    } else if (event.key === "Enter" && !event.shiftKey) {
      // In Listen und Absätzen teilt der Browser selbst (neues <li> / <p>);
      // überall sonst entsteht ein Zeilenumbruch statt eines <div>.
      const anchor = window.getSelection()?.anchorNode ?? null;
      const native = enclosing(anchor, "li") || (current.paragraphs && enclosing(anchor, "p"));
      if (!native) {
        event.preventDefault();
        if (!exec("insertLineBreak")) insertAtSelection(document.createElement("br"));
        touched(current);
      }
    }
    // Tastatur-Shortcuts der Seite (z. B. "/" für Suche) nicht auslösen.
    event.stopPropagation();
  }

  function onRichBlur(event: FocusEvent) {
    // Fokus wandert in die Toolbar (Link-Feld): Sitzung bleibt offen.
    if (canvas?.held || toolbar?.contains(event.relatedTarget)) return;
    finishRich(true);
  }

  /** Einfügen ist immer reiner Text – fremdes Markup kommt nie in den Block. */
  function onRichPaste(event: ClipboardEvent) {
    event.preventDefault();
    const current = rich;
    const text = event.clipboardData?.getData("text/plain") ?? "";
    if (!current || text === "") return;
    if (!exec("insertText", text)) {
      insertAtSelection(document.createTextNode(text.replace(/\s+/g, " ")));
    }
    touched(current);
  }

  function onRichDrop(event: DragEvent) {
    event.preventDefault();
  }

  function touched(current: RichEditing) {
    current.dirty = true;
    current.typed = { html: current.el.innerHTML, nodes: Array.from(current.el.childNodes) };
  }

  function onRichInput() {
    if (!rich) return;
    touched(rich);
    toolbar?.place(rich.el);
  }

  function onRichSelection() {
    toolbar?.state({ bold: queryState("bold"), italic: queryState("italic") });
  }

  function startRich(el: HTMLElement, point?: { x: number; y: number }) {
    if (editing) finishEdit(true);
    if (rich) finishRich(true);
    endPreview();
    setHover(null);
    hidePill();
    // Vor dem Fokussieren: die Toolbar soll über Overlays der Seite liegen.
    raiseLayer();
    // Markup VOR jeder Änderung festhalten: beim ersten Edit exakt das vom Server
    // gelieferte innerHTML, danach das zuletzt gemeldete (kanonische) Markup.
    const oldHtml = richCurrent.get(el) ?? el.innerHTML;
    const originalHtml = richOriginals.get(el) ?? oldHtml;
    const sameMarkup = Array.from(document.querySelectorAll<HTMLElement>(`[${RICH_ATTR}]`)).filter(
      (other) => other === el || (richOriginals.get(other) ?? other.innerHTML) === originalHtml,
    );
    const original = new WeakSet<Node>();
    const collect = (node: Node) => {
      original.add(node);
      node.childNodes.forEach(collect);
    };
    el.childNodes.forEach(collect);
    const paragraphs = Array.from(el.children).some((child) => child.localName === "p");
    rich = {
      el,
      pathname: window.location.pathname,
      typed: null,
      saved: Array.from(el.childNodes).map((node) => node.cloneNode(true)),
      startHtml: el.innerHTML,
      oldHtml,
      canonicalOld: serializeRich(el),
      oldText: renderedText(el),
      paragraphs,
      blocks: canHoldBlocks(el),
      keepB: el.querySelector("b") !== null,
      keepI: el.querySelector("i") !== null,
      keepNbsp: (el.textContent ?? "").includes("\u00a0"),
      original,
      dirty: false,
      occurrence: { index: Math.max(0, sameMarkup.indexOf(el)), total: Math.max(1, sameMarkup.length) },
      context: richContext(el, originals, order),
      previousSeparator: null,
      previousStyleWithCss: null,
    };
    el.setAttribute("contenteditable", "true");
    el.setAttribute(EDITING_ATTR, "");
    el.addEventListener("keydown", onRichKeyDown);
    el.addEventListener("blur", onRichBlur);
    el.addEventListener("paste", onRichPaste);
    el.addEventListener("drop", onRichDrop);
    el.addEventListener("input", onRichInput);
    document.addEventListener("selectionchange", onRichSelection);
    canvas?.calm(el);
    el.focus({ preventScroll: canvas?.on ?? false });
    if (paragraphs) {
      // Ohne Auskunft des Browsers gilt dessen Standard (`div`).
      rich.previousSeparator = queryValue("defaultParagraphSeparator") || "div";
      exec("defaultParagraphSeparator", "p");
    }

    // Cursor an die Klickstelle (nicht alles markieren: Tippen würde sonst die
    // gesamte Formatierung ersetzen); ohne Klickposition ans Ende.
    try {
      if (!point || !caretAt(el, point)) {
        const range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
        selectRange(range);
      }
    } catch {
      // ohne Selection-API bleibt der Cursor, wo der Browser ihn setzt
    }
    if (!canvas?.on) toolbar?.show(el, { list: rich.blocks });
  }

  /**
   * Ersetzt den Text eines Elements durch einen vom Studio. In laufender Sitzung als
   * Eingabe (gehört zum Undo-Verlauf des Browsers), sonst als eigener, fertiger Edit.
   */
  const setText = (el: HTMLElement, text: string, known?: string): string | null => {
    const flat = collapseText(text);
    if (flat === "") return "empty_text";
    if (editing?.el === el) {
      const range = document.createRange();
      range.selectNodeContents(editing.host);
      selectRange(range);
      if (!exec("insertText", flat)) editing.host.textContent = flat;
      onEditInput();
      return null;
    }
    startEdit(el, undefined, true);
    fill(editing!.host, flat);
    finishEdit(true, known);
    return null;
  };

  /** Texte des Studios nach einem Neuladen wieder zeigen – nur, wo genau ein Element noch den alten zeigt. */
  const restoreEdits = (list: EkGitRestoreMessage["edits"]) => {
    const shown = list.filter(({ editId, loc, oldText, newText }) => {
      if (edits.get(editId)?.el.isConnected) return true;
      if (!canvas?.on || editing || rich) return false;
      const [el, twin] = simpleTextElements(originals, order).filter(
        (other) => other.getAttribute(LOC_ATTR) === loc && renderedText(other) === oldText && !isUnresolvable(other),
      );
      return el && !twin && setText(el, newText, editId) === null && edits.has(editId);
    });
    if (canvas?.on) post(createGitMessage("ek:git-restored", { edits: shown.map(({ editId }) => ({ editId, target: canvas!.idOf(edits.get(editId)!.el) })) }));
  };

  /** Den Textknoten der Seite behalten: React hält eine Referenz darauf. */
  const fill = (host: HTMLElement, text: string) => {
    const own = Array.from(host.childNodes).find((node) => node.nodeType === Node.TEXT_NODE) as Text | undefined;
    if (own) {
      own.data = text;
      host.replaceChildren(own);
    } else host.textContent = text;
  };

  /** Text nur zeigen (`ek:git-preview-text`): keine Änderung, nichts wird gemeldet. */
  const showPreview = (el: HTMLElement | null, text: string | null) => {
    endPreview();
    const flat = collapseText(text ?? "");
    if (!el || flat === "") return;
    const [nodes, real] = [snapshot(el), renderedText(el)];
    const host = prepareHost(el);
    fill(host, flat);
    if (host !== el) unwrapText(el, host);
    previewed = { el, nodes, shown: snapshot(el), text: real };
  };

  // --- Bilder ----------------------------------------------------------------

  const pickImage = (img: HTMLImageElement) => {
    hidePill();
    const editId = newEditId();
    edits.set(editId, {
      kind: "image",
      el: img,
      src: img.getAttribute("src"),
      srcset: img.getAttribute("srcset"),
      sizes: img.getAttribute("sizes"),
    });
    post(
      createGitMessage("ek:git-image-pick", {
        editId,
        loc: img.getAttribute(LOC_ATTR),
        pathname: window.location.pathname,
        src: sourceSrc(img),
        alt: img.getAttribute("alt") ?? "",
      }),
    );
  };

  // --- Linkziel und Alt-Text ---------------------------------------------------

  const propertyLoc = (el: HTMLElement, prop: Property) =>
    (prop === "href" ? el.getAttribute(HREF_ATTR) : null) ?? el.getAttribute(LOC_ATTR);

  const propertyKey = (el: HTMLElement, prop: Property) => `${prop}|${propertyLoc(el, prop)}|${el.getAttribute(prop)}`;

  const propertyLock = (el: HTMLElement, prop: Property): string | null =>
    structure?.isPreview(el)
      ? "unsaved_item"
      : !propertyLoc(el, prop)
        ? "not_annotated"
        : unresolvableKeys.has(propertyKey(el, prop))
          ? "managed_elsewhere"
          : null;

  const propertySource = (el: HTMLElement, prop: Property) =>
    propertyLock(el, prop)
      ? undefined
      : {
          loc: propertyLoc(el, prop)!.slice(0, 500),
          pathname: window.location.pathname,
          tag: el.localName,
          near: (el instanceof HTMLImageElement ? sourceSrc(el) : (originals.get(el) ?? renderedText(el))).slice(0, 300),
        };

  const setProperty = (el: HTMLElement, prop: Property, input: string, target: string): string | null => {
    const source = propertySource(el, prop);
    if (!source) return "not_available";
    const value = prop === "alt" ? collapseText(input) : input.trim();
    if (prop === "href" && !isSafeRichHref(value)) return "link_unsafe";
    const before = el.getAttribute(prop);
    const old = before ?? "";
    if (value === old) return null;
    const editId = newEditId();
    edits.set(editId, { kind: prop, el, value: before });
    el.setAttribute(prop, value);
    post(
      createGitMessage("ek:git-property-edit", {
        editId,
        target,
        prop,
        ...source,
        oldValue: old.slice(0, 2000),
        newValue: value,
      }),
    );
    return null;
  };

  const begin = (hit: Hit, point?: { x: number; y: number }) => {
    if (hit.kind === "text") startEdit(hit.el);
    else if (hit.kind === "rich") startRich(hit.el, point);
    else if (hit.kind === "image") pickImage(hit.el as HTMLImageElement);
    // "rich-locked"/"mixed"/"unresolvable": bewusst keine Aktion und keine Nachricht
  };

  // --- Auswahl-Modell (Canvas) -------------------------------------------------

  /** Das kleinste Auswählbare unter `target` – im Unterschied zu `classify` auch Text, der sich nicht bearbeiten lässt. */
  const leafOf = (target: Element): Leaf | null => {
    if (target.closest(`[${UI_ATTR}]`)) return null;
    // Während der Bearbeitung steckt Text neben einem Icon in einem Wrapper – sonst ginge die Auswahl verloren.
    if (editing?.el.contains(target)) return { el: editing.el, kind: "text", locked: null };
    const unsaved = structure?.isPreview(target) ?? false;
    const hit = unsaved ? null : classify(target);
    if (hit) {
      const kind = hit.el instanceof HTMLImageElement ? "image" : hit.el.hasAttribute(RICH_ATTR) ? "rich" : "text";
      const locked =
        hit.kind === "mixed"
          ? "assembled"
          : hit.kind === "rich-locked"
            ? "unsupported_markup"
            : hit.kind === "unresolvable"
              ? "managed_elsewhere"
              : null;
      return { el: hit.el, kind, locked };
    }
    if (!(target instanceof HTMLElement) || NON_TEXT_TAGS.has(target.tagName)) return null;
    if (target instanceof HTMLImageElement) return { el: target, kind: "image", locked: unsaved ? "unsaved_item" : "not_annotated" };
    const ownText = Array.from(target.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && (node as Text).data.trim() !== "");
    if (!ownText) return null;
    return { el: target, kind: "text", locked: unsaved ? "unsaved_item" : target.hasAttribute(LOC_ATTR) ? "unsupported_markup" : "not_annotated" };
  };

  const LINK_ERRORS: Record<string, string> = { [LINK_UNSAFE]: "link_unsafe", [LINK_NEEDS_SELECTION]: "link_needs_selection" };

  const startCanvas = () =>
    createCanvas({
      instance,
      post,
      leaf: leafOf,
      session: () => {
        if (editing) return { el: editing.el, list: false, format: null, dirty: collapseText(editing.typed ?? editing.rawOld) !== editing.oldText };
        if (!rich) return null;
        const range = richSelection();
        const at = range?.commonAncestorContainer ?? null;
        // Nach dem Verlinken umschließt die Auswahl den Link, statt in ihm zu liegen.
        const only = at === rich.el && range!.startOffset + 1 === range!.endOffset ? rich.el.childNodes[range!.startOffset]! : at;
        return {
          el: rich.el,
          list: rich.blocks,
          dirty: rich.typed !== null && rich.typed.html !== rich.startHtml,
          format: {
            bold: queryState("bold"),
            italic: queryState("italic"),
            list: enclosing(at, "li") !== null,
            link: enclosing(only, "a")?.getAttribute("href")?.slice(0, 2000) ?? null,
          },
        };
      },
      begin: (leaf, point) => {
        if (leaf.kind === "text") startEdit(leaf.el, point);
        else if (leaf.kind === "rich") startRich(leaf.el, point);
        else pickImage(leaf.el as HTMLImageElement);
      },
      finish: (commit) => {
        finishEdit(commit);
        finishRich(commit);
      },
      setText,
      propertyLock,
      propertySource,
      setProperty,
      format: (command, value) => {
        const error = richCommand(command, value);
        return error && (LINK_ERRORS[error] ?? "not_available");
      },
      preview: showPreview,
      previewed: () => previewed?.el ?? null,
      structure: () => structure,
      text: (el) => (previewed?.el === el ? previewed.text : renderedText(el)),
      src: sourceSrc,
      interactive: INTERACTIVE,
      uiAttr: UI_ATTR,
      locAttr: LOC_ATTR,
      editingAttr: EDITING_ATTR,
    });

  // --- Klick -----------------------------------------------------------------

  const onClick = (event: MouseEvent) => {
    if (canvas?.on) {
      canvas.click(event);
      return;
    }
    const target = event.target;
    if (pill && pillTarget && target instanceof Node && pill.contains(target)) {
      event.preventDefault();
      event.stopPropagation();
      begin(pillTarget);
      return;
    }
    const active = editing?.el ?? rich?.el;
    if (active) {
      // Klick ins editierte Element (z. B. ein <a>): Cursor setzen, nicht navigieren.
      if (target instanceof Node && active.contains(target)) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (target instanceof Element && structure?.isPreview(target)) {
      event.preventDefault();
      event.stopPropagation();
      showNotice(target, "Save your changes first – you can edit this item once the preview has been updated", "unsaved_item");
      return;
    }
    const hit = classify(target);
    if (!hit) return;
    // Gesperrter/zusammengesetzter Text: nichts abfangen (Links funktionieren weiter), nichts melden.
    if (isNotice(hit)) return;
    // Links/Buttons funktionieren normal weiter; bearbeiten per Pill oder Alt-Klick.
    if (isInteractive(hit) && !event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    begin(hit, { x: event.clientX, y: event.clientY });
  };

  // --- Nachrichten vom Studio --------------------------------------------------

  /** Beantwortet ein Hello mit `ek:git-ready` – genau EINMAL pro Seiten-Load
   *  (je Bridge, Studio-Origin und Pfad). Das Studio wiederholt sein Hello, bis ein Ready
   *  ankommt; alle weiteren Hellos desselben Loads sind damit schon beantwortet.
   *  Erst ein geänderter Pfad (Client-Navigation) wird erneut gemeldet. */
  const sendReady = () => {
    lastPath = window.location.pathname;
    const origin = studioOrigin;
    if (!origin) return;
    if (shared.ready?.origin === origin && shared.ready.pathname === lastPath) return;
    shared.ready = { origin, pathname: lastPath };
    const annotated = document.querySelectorAll(`[${LOC_ATTR}]`).length;
    post(createGitMessage("ek:git-ready", { pathname: lastPath, annotated, features: ["canvas", "move", "use", "keys", "marked", "restore", "redo"], instance }));
  };

  const activate = (origin: string, solicited: boolean) => {
    const first = studioOrigin === null;
    studioOrigin = origin;
    if (first) {
      styleEl = document.createElement("style");
      styleEl.setAttribute(UI_ATTR, "");
      styleEl.textContent =
        `[${HOVER_ATTR}],[${EDITING_ATTR}]{outline:2px solid ${ACCENT}!important;outline-offset:2px!important}` +
        `[${HOVER_ATTR}="text"],[${HOVER_ATTR}="rich"],[${EDITING_ATTR}]{cursor:text!important}` +
        `[${HOVER_ATTR}="image"]{cursor:pointer!important}` +
        STRUCTURE_STYLES;
      document.head.appendChild(styleEl);

      // Container der eigenen UI: 0×0 groß und ohne Pointer-Events – er fängt nie
      // einen Klick ab; nur Pill/Toolbar darin reagieren. Direkt unter <html>,
      // damit kein Stacking-Context/Transform von <body> ihn einsperrt. Die
      // Inline-Styles überschreiben zugleich die UA-Styles für [popover].
      layer = document.createElement("div");
      layer.setAttribute(UI_ATTR, "layer");
      layer.style.cssText =
        `position:fixed;top:0;left:0;right:auto;bottom:auto;width:0;height:0;margin:0;padding:0;border:0;` +
        `background:transparent;overflow:visible;pointer-events:none;isolation:isolate;z-index:${TOP_Z}`;
      document.documentElement.appendChild(layer);
      layerIsPopover = false;
      if (typeof layer.showPopover === "function") {
        try {
          // "manual": kein Light-Dismiss, schließt keine Popover der Seite.
          layer.setAttribute("popover", "manual");
          layer.showPopover();
          layerIsPopover = true;
        } catch {
          layer.removeAttribute("popover"); // Fallback: z-index
        }
      }

      pill = document.createElement("button");
      pill.type = "button";
      pill.setAttribute(UI_ATTR, "");
      pill.style.cssText =
        `display:none;position:fixed;z-index:${TOP_Z};margin:0;padding:2px 8px;border:0;` +
        `border-radius:4px 4px 0 0;background:${ACCENT};color:#fff;font:500 12px/20px system-ui,sans-serif;` +
        `cursor:pointer;white-space:nowrap`;
      layer.appendChild(pill);
      notice = document.createElement("div");
      notice.setAttribute(UI_ATTR, "");
      notice.setAttribute("role", "status");
      notice.style.cssText =
        `display:none;position:fixed;z-index:${TOP_Z};margin:0;padding:2px 8px;border-radius:4px;` +
        `background:#111827;color:#fff;font:500 12px/20px system-ui,sans-serif;white-space:nowrap;pointer-events:none`;
      layer.appendChild(notice);
      toolbar = createRichToolbar(layer, {
        command: richCommand,
        done: () => finishRich(true),
        leave: (to) => {
          if (rich && !(to instanceof Node && rich.el.contains(to))) finishRich(true);
        },
      });

      document.addEventListener("click", onClick, true);
      document.addEventListener("mouseover", onMouseOver, true);
      document.addEventListener("keydown", onKeyDown, true);
      window.addEventListener("scroll", onScroll, true);
      // `beforeunload` zuerst: was erst bei `pagehide` abgeht, kommt in Chrome ohne `source` an –
      // und ohne Absender nimmt das Studio zu Recht nichts an.
      for (const type of LEAVING) window.addEventListener(type, leave);
      // Routenwechsel erst ab jetzt beobachten (History-Patch nur im Studio-iframe).
      try {
        stopWatching = options.watchNavigation?.(() => bridge.navigated(window.location.pathname)) ?? null;
      } catch {
        stopWatching = null;
      }
      try {
        // Nach einem Full-Page-Reload im iframe ohne erneutes Hello weiterarbeiten.
        window.sessionStorage.setItem(SESSION_KEY, origin);
      } catch {
        // Storage im Third-Party-iframe ggf. gesperrt – dann eben neuer Handshake
      }
    }
    // Nach einem Reload (Origin aus dem sessionStorage) wird still aktiviert: das
    // Ready ist immer die Antwort auf ein Hello, nie eine zweite, eigene Meldung.
    // Ausnahme: diese Bridge löst in derselben Seite eine ab, die das Studio schon kennt
    // (neu eingehängte Komponente). Kennung und Einstellungen sind dann hinfällig –
    // sie meldet sich von selbst, denn das Studio schickt kein Hello mehr.
    const replaces = first && shared.ready?.origin === origin;
    if (replaces) shared.ready = null;
    if (solicited || replaces) sendReady();
  };

  /**
   * Nimmt einen Edit lokal zurück; liefert das betroffene Element (oder null).
   *
   * Mehrere Edits desselben Elements bilden eine Kette (Original → A → B …); jeder
   * Eintrag kennt den Stand VOR sich. Zurückgenommen wird in beliebiger Reihenfolge:
   *  - der JÜNGSTE Edit: das Element zeigt wieder den Stand vor ihm;
   *  - ein ÄLTERER Edit: die Anzeige bleibt (sie gehört dem jüngeren, noch offenen
   *    Edit), aber dessen "Stand davor" rückt auf den des entfernten Edits vor.
   * So zeigt das Element nach dem letzten Revert immer sein echtes Original – nie
   * einen Zwischenstand.
   */
  const revert = (editId: string): HTMLElement | null => {
    endPreview();
    const record = edits.get(editId);
    if (!record) return null;
    // Map = Einfügereihenfolge: der nächste spätere Edit desselben Elements.
    let after = false;
    let later: EditRecord | undefined;
    for (const [id, other] of edits) {
      if (id === editId) after = true;
      else if (after && other.el === record.el && other.kind === record.kind) {
        later = other;
        break;
      }
    }
    edits.delete(editId);
    if (record.kind === "text") {
      if (later?.kind === "text") {
        later.nodes = record.nodes;
        later.original = record.original;
        return record.el;
      }
      if (editing?.el === record.el) finishEdit(false);
      restore(record.el, record.nodes);
      // Kein Edit dieses Elements mehr offen → es zeigt wieder sein Original.
      const stillEdited = Array.from(edits.values()).some((other) => other.el === record.el && other.kind === "text");
      if (!stillEdited) originals.delete(record.el);
    } else if (record.kind === "rich") {
      if (later?.kind === "rich") {
        later.saved = record.saved;
        later.oldHtml = record.oldHtml;
        return record.el;
      }
      if (rich?.el === record.el) finishRich(false);
      restoreRich(record.el, record.saved);
      const stillEdited = Array.from(edits.values()).some((other) => other.el === record.el && other.kind === "rich");
      if (stillEdited) richCurrent.set(record.el, record.oldHtml);
      else {
        richCurrent.delete(record.el);
        richOriginals.delete(record.el);
      }
    } else if (record.kind === "image") {
      if (later?.kind === "image") {
        later.src = record.src;
        later.srcset = record.srcset;
        later.sizes = record.sizes;
        return record.el;
      }
      setAttr(record.el, "srcset", record.srcset);
      setAttr(record.el, "sizes", record.sizes);
      setAttr(record.el, "src", record.src);
    } else {
      if (later?.kind === record.kind) later.value = record.value;
      else setAttr(record.el, record.kind, record.value);
    }
    return record.el;
  };

  const lookOf = ({ kind, el }: EditRecord): string =>
    kind === "text" || kind === "rich"
      ? el.innerHTML
      : JSON.stringify((kind === "image" ? ["src", "srcset", "sizes"] : [kind]).map((name) => el.getAttribute(name)));

  /** Hält fest, was `record.el` gerade zeigt. */
  const keep = (record: EditRecord): (() => void) => {
    const { el } = record;
    if (record.kind === "text") {
      const nodes = snapshot(el);
      return () => {
        restore(el, nodes);
        if (!originals.has(el)) originals.set(el, record.original);
      };
    }
    if (record.kind === "rich") {
      const nodes = Array.from(el.childNodes).map((node) => node.cloneNode(true));
      const [original, current] = [richOriginals.get(el), richCurrent.get(el)];
      return () => {
        restoreRich(el, nodes);
        if (original !== undefined) richOriginals.set(el, original);
        if (current !== undefined) richCurrent.set(el, current);
      };
    }
    const values = (record.kind === "image" ? ["srcset", "sizes", "src"] : [record.kind]).map((name) => [name, el.getAttribute(name)] as const);
    return () => values.forEach(([name, value]) => setAttr(el, name, value));
  };

  /** `ek:git-revert`: wie `revert`, lässt sich per `ek:git-reapply` wiederholen. */
  const undoEdit = (editId: string) => {
    endPreview();
    const record = edits.get(editId);
    const busy = record && (editing?.el === record.el || rich?.el === record.el);
    const again = record && !busy ? keep(record) : null;
    revert(editId);
    if (record && again) undone.set(editId, { record, before: lookOf(record), again });
  };

  const reapply = (editId: string) => {
    endPreview();
    const last = undone.get(editId);
    undone.delete(editId);
    const el = last?.record.el;
    // Nur auf genau dem Stand, den die Rücknahme hinterließ – sonst stünde alter Text auf neuem.
    if (!last || !el?.isConnected || editing?.el === el || rich?.el === el || lookOf(last.record) !== last.before) {
      canvas?.changed("gone");
      return;
    }
    last.again();
    edits.set(editId, last.record);
  };

  // --- Scroll-Position (Erhalt über Preview-Reloads) ----------------------------

  const applyScroll = (x: number, y: number) => {
    const root = document.scrollingElement ?? document.documentElement;
    // Auf die Dokumentgröße begrenzen – jedes Mal neu: das Layout kann noch wachsen.
    const left = Math.min(Math.max(0, x), Math.max(0, root.scrollWidth - root.clientWidth));
    const top = Math.min(Math.max(0, y), Math.max(0, root.scrollHeight - root.clientHeight));
    try {
      // "instant" übersteuert `scroll-behavior: smooth` der Seite.
      window.scrollTo({ left, top, behavior: "instant" });
    } catch {
      try {
        window.scrollTo(left, top);
      } catch {
        // ohne scrollTo bleibt die Position
      }
    }
  };

  const cancelScroll = () => {
    if (scrollFrame !== null && typeof cancelAnimationFrame === "function") cancelAnimationFrame(scrollFrame);
    scrollFrame = null;
  };

  /** Sofort setzen und in den nächsten zwei Frames wiederholen: direkt nach einem
   *  Reload ist das Dokument oft noch nicht in voller Höhe gelayoutet. */
  const setScroll = (x: number, y: number) => {
    cancelScroll();
    applyScroll(x, y);
    if (typeof requestAnimationFrame !== "function") return;
    let remaining = 2;
    const again = () => {
      scrollFrame = null;
      applyScroll(x, y);
      if (--remaining > 0) scrollFrame = requestAnimationFrame(again);
    };
    scrollFrame = requestAnimationFrame(again);
  };

  const onMessage = (event: MessageEvent) => {
    if (event.source !== parent) return;
    if (!origins.includes(event.origin)) return;
    const message = parseGitStudioMessage(event.data);
    if (!message) return;

    if (message.type === "ek:git-hello") {
      activate(event.origin, true);
      return;
    }
    if (!studioOrigin) return; // alles andere erst nach dem Handshake

    if (message.type === "ek:git-image-set") {
      const record = edits.get(message.editId);
      if (record?.kind !== "image") return;
      // srcset/sizes würden das neue src überstimmen.
      record.el.removeAttribute("srcset");
      record.el.removeAttribute("sizes");
      record.el.setAttribute("src", message.src);
    } else if (message.type === "ek:git-structure") {
      if (message.enabled && !structure) {
        structure = createStructure({
          post,
          newEditId,
          busy: () => editing !== null || rich !== null,
          renderedText,
          originalText: (el) => originals.get(el) ?? null,
          isSimpleText,
          sourceSrc,
          notice: (code) => canvas?.changed(code),
          active: () => canvas?.on ?? false,
          changed: () => canvas?.refresh(),
        });
      }
      structure?.setEnabled(message.enabled, message.checked === true);
    } else if (message.type === "ek:git-list-tools") {
      structure?.allow(message.lists);
    } else if (message.type === "ek:git-revert") {
      if (!structure?.revert(message.editId, true)) undoEdit(message.editId);
      canvas?.refresh();
    } else if (message.type === "ek:git-reapply") {
      if (!structure?.reapply(message.editId)) reapply(message.editId);
      canvas?.refresh();
    } else if (message.type === "ek:git-canvas") {
      if (!canvas && !message.enabled) return;
      canvas ??= startCanvas();
      canvas.configure(message);
      if (message.enabled) {
        setHover(null);
        hidePill();
        hideNotice();
        toolbar?.hide();
          }
      // Listen anfragen und ausgeblendete Sektionen zeigen – beides erst mit dem Auswahl-Modell.
      structure?.scan();
    } else if (message.type === "ek:git-select") {
      canvas?.select(message);
    } else if (message.type === "ek:git-action") {
      canvas?.action(message);
    } else if (message.type === "ek:git-move") {
      canvas?.move(message);
    } else if (message.type === "ek:git-restore") {
      restoreEdits(message.edits);
    } else if (message.type === "ek:git-format") {
      canvas?.format(message);
    } else if (message.type === "ek:git-set-text") {
      canvas?.setText(message);
    } else if (message.type === "ek:git-set-property") {
      canvas?.setProperty(message);
    } else if (message.type === "ek:git-preview-text") {
      canvas?.preview(message);
    } else if (message.type === "ek:git-get-outline") {
      canvas?.outline();
    } else if (message.type === "ek:git-get-scroll") {
      const finite = (value: number) => (Number.isFinite(value) ? value : 0);
      post(createGitMessage("ek:git-scroll", { x: finite(window.scrollX), y: finite(window.scrollY) }));
    } else if (message.type === "ek:git-set-scroll") {
      setScroll(message.x, message.y);
    } else if (message.type === "ek:git-mark-unresolvable") {
      // Reihenfolge egal: jeder Edit wird auf den Stand VOR sich zurückgesetzt und
      // das Element erst markiert, wenn es wieder seinen Originalinhalt zeigt.
      const reason = message.reason.slice(0, 200);
      const affected = new Set<HTMLElement>();
      // Linkziel und Alt-Text sperren nur sich selbst, nicht den Text des Elements.
      const lockedProperties = new Map<HTMLElement, Property>();
      for (const editId of message.editIds) {
        if (structure?.lock(editId)) continue;
        const kind = edits.get(editId)?.kind;
        const el = revert(editId);
        if (!el) continue;
        if (kind === "href" || kind === "alt") lockedProperties.set(el, kind);
        else affected.add(el);
      }
      for (const [el, prop] of lockedProperties) {
        for (const [otherId, other] of Array.from(edits)) if (other.el === el && other.kind === prop) revert(otherId);
        unresolvableKeys.set(propertyKey(el, prop), reason);
      }
      for (const el of affected) {
        // Weitere, nicht genannte Edits desselben Elements wären danach unsichtbar
        // „offen“ – sie gehören zum selben, nicht auflösbaren Inhalt.
        for (const [otherId, other] of Array.from(edits)) if (other.el === el && other.kind !== "href" && other.kind !== "alt") revert(otherId);
        unresolvableKeys.set(unresolvableKey(el, contentOf(el)), reason);
        el.setAttribute(UNRESOLVABLE_ATTR, reason);
        richOk.delete(el);
        if (hovered === el) setHover(null);
      }
      if (canvas?.on) {
        canvas.refresh();
        return;
      }
      if (pillTarget && affected.has(pillTarget.el)) hidePill();
      // Der Zeiger steht meist noch auf dem gerade bearbeiteten Element: den Hinweis
      // sofort zeigen, nicht erst nach der nächsten Mausbewegung.
      for (const el of affected) {
        let under = false;
        try {
          under = el.matches(":hover");
        } catch {
          // ohne :hover-Unterstützung erscheint der Hinweis beim nächsten Überfahren
        }
        const hit = under && !editing && !rich ? classify(el) : null;
        if (hit) {
          setHover(hit);
          showPill(hit);
          break;
        }
      }
    }
  };

  window.addEventListener("message", onMessage);

  try {
    const stored = window.sessionStorage.getItem(SESSION_KEY);
    if (stored && origins.includes(stored)) activate(stored, false);
  } catch {
    // siehe oben
  }
  const known = shared.ready?.origin;
  if (!studioOrigin && known && origins.includes(known)) activate(known, false);

  const bridge: Bridge = {
    navigated(pathname) {
      if (!studioOrigin || pathname === lastPath) return;
      lastPath = pathname;
      leave();
      hidePill();
        post(createGitMessage("ek:git-navigated", { pathname }));
      canvas?.reset();
      // Der Router meldet den Pfad oft vor dem Rendern der neuen Seite.
      if (scanTimer) clearTimeout(scanTimer);
      scanTimer = setTimeout(() => {
        structure?.scan();
        canvas?.refresh();
      }, SCAN_DELAY_MS);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (shared.active === bridge) shared.active = null;
      window.removeEventListener("message", onMessage);
      leave();
      if (scanTimer) clearTimeout(scanTimer);
      canvas?.destroy();
      canvas = null;
      structure?.destroy();
      structure = null;
      toolbar?.destroy();
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("mouseover", onMouseOver, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onScroll, true);
      for (const type of LEAVING) window.removeEventListener(type, leave);
      if (pillTimer) clearTimeout(pillTimer);
      if (noticeTimer) clearTimeout(noticeTimer);
      cancelScroll();
      try {
        stopWatching?.();
      } catch {
        // Aufräumen einer Fremdfunktion darf das eigene nicht verhindern
      }
      stopWatching = null;
      hovered?.removeAttribute(HOVER_ATTR);
      document
        .querySelectorAll(`[${UNRESOLVABLE_ATTR}]`)
        .forEach((el) => el.removeAttribute(UNRESOLVABLE_ATTR));
      styleEl?.remove();
      pill?.remove();
      notice?.remove();
      layer?.remove();
      layer = null;
      studioOrigin = null;
    },
  };
  shared.active = bridge;
  // Der Handshake kam schon beim Einstieg an (der Kern wurde erst danach geladen).
  if (hello !== undefined && origins.includes(hello)) activate(hello, true);
  return bridge;
}
