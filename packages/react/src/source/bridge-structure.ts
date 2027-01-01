import type { EkGitListToolsMessage } from "@editkraft/schema";
import { createGitMessage, type GitSiteMessage } from "./git-protocol";

/**
 * Struktur-Bearbeitung der Preview-Bridge (Git-Modus): Einträge datengetriebener
 * Listen verschieben / duplizieren / entfernen / hinzufügen und Sektionen der
 * Seite verschieben / aus- und einblenden.
 *
 * Werkzeuge zeichnet allein das Studio (`bridge-canvas.ts` nennt ihm über `describe`,
 * was geht, und führt es über `run`/`move` aus). Ein Studio ohne Auswahl-Modell
 * bearbeitet Texte und Bilder, aber keine Listen und Sektionen.
 *
 * Alles, was hier am DOM passiert, ist NUR VORSCHAU: Knoten werden verschoben,
 * geklont oder per Attribut ausgeblendet – nie gelöscht – und jede Operation
 * lässt sich über ihre `editId` vollständig zurücknehmen (`ek:git-revert`). Ob
 * die Änderung im Quelltext beweisbar sicher ist, entscheidet allein das Studio.
 *
 * Teil des nachgeladenen Kerns (`bridge-core.tsx`), nie im statischen Bundle der
 * Kundenseite. Kein React, kein Zod.
 */

const LIST_ATTR = "data-ek-list";
const ITEM_ATTR = "data-ek-item";
const LIST_SRC_ATTR = "data-ek-list-src";
const SECTION_ATTR = "data-ek-section";
const SECTION_LIST_ATTR = "data-ek-section-list";
/** Im Quelltext vom Studio gesetzt, wenn eine Sektion ausgeblendet wurde. */
const HIDDEN_MARK_ATTR = "data-ek-hidden";
const LOC_ATTR = "data-ek-loc";
const RICH_ATTR = "data-ek-rich";
const MIXED_ATTR = "data-ek-mixed";
const UI_ATTR = "data-ek-git-ui";
/** Nur-Vorschau-Knoten (Duplikat / neuer Eintrag): existiert im Quelltext noch nicht. */
export const PREVIEW_ATTR = "data-ek-git-preview";
/** Lokal entfernter Eintrag: bleibt im DOM (React hält Referenzen), wird nur ausgeblendet. */
const REMOVED_ATTR = "data-ek-git-removed";
/** Ausgeblendete Sektion, im Editor blass sichtbar (sonst ließe sie sich nie wieder einblenden). */
const GHOST_ATTR = "data-ek-git-ghost";
const FLASH_ATTR = "data-ek-git-flash";
/** Umrandungen des Auswahl-Modells (`bridge-canvas.ts`) – hier nur, damit Klone sie nicht erben. */
export const CANVAS_ATTR = "data-ek-git-canvas";
export const REVEAL_ATTR = "data-ek-git-reveal";
const MAX_TEXTS = 12;
const MAX_TEXT = 200;
const MAX_IMAGES = 12;
const MAX_SRC = 2000;
const MAX_LABEL = 80;
const MAX_FILES = 20;
/** Grenzen von `ek:git-lists`. */
const MAX_LISTS = 30;
const MAX_LIST_ITEMS = 200;
/** Kommt so lange keine Antwort, darf dieselbe Liste erneut angefragt werden. */
const ASK_AGAIN_MS = 20_000;
const NEW_ITEM_TEXT = "New item";
// Kinder eines Containers, die nie eine Sektion sind.
const NON_SECTION_TAGS = new Set(["SCRIPT", "STYLE", "TEMPLATE", "LINK", "META", "NOSCRIPT"]);

export const STRUCTURE_STYLES =
  `[${REMOVED_ATTR}]{display:none!important}` +
  `[${GHOST_ATTR}]{opacity:.4!important;outline:2px dashed #6b7280!important;outline-offset:-2px!important}` +
  `[${GHOST_ATTR}="hidden"]{display:block!important}` +
  `@media (prefers-reduced-motion:no-preference){[${FLASH_ATTR}]{animation:ek-git-flash .6s ease-out}}` +
  `@keyframes ek-git-flash{from{box-shadow:0 0 0 6px rgba(37,99,235,.35)}to{box-shadow:0 0 0 0 rgba(37,99,235,0)}}`;

export interface StructureContext {
  post(message: GitSiteMessage): void;
  newEditId(): string;
  /** Läuft gerade ein Text-Edit? */
  busy(): boolean;
  /** Text eines Elements, wie die Bridge ihn meldet. */
  renderedText(el: Node): string;
  /** Originaltext eines lokal (ungespeichert) geänderten Elements – sonst null. */
  originalText(el: HTMLElement): string | null;
  /** Ist das Element "simple text" (ein editierbarer Text ohne Formatierung)? */
  isSimpleText(el: HTMLElement): boolean;
  /** `src`, wie es am ehesten im Quelltext steht. */
  sourceSrc(img: HTMLImageElement): string;
  /** Einmaliger Hinweis, den das Studio formuliert (`ek:git-selection.message`). */
  notice(code: string): void;
  /** Zeichnet das Studio die Werkzeuge (`ek:git-canvas`)? Sonst bleibt hier alles aus. */
  active(): boolean;
  /** Werkzeuge oder Aufbau der Seite haben sich geändert. */
  changed(): void;
}

export interface Structure {
  /**
   * Werkzeuge ein-/ausschalten (`ek:git-structure`). Standard: aus. `checked`:
   * Listen-Werkzeuge erst zeigen, wenn das Studio sie erlaubt (`allow`).
   */
  setEnabled(enabled: boolean, checked: boolean): void;
  /** Antwort des Studios auf `ek:git-lists`. */
  allow(lists: EkGitListToolsMessage["lists"]): void;
  /**
   * Nimmt die Vorschau einer Operation zurück – samt allen späteren desselben
   * Containers, deren Positionen auf ihr aufbauen. false = keine Struktur-Operation.
   * `again`: lässt sich mit `reapply` wiederholen, solange nichts anderes geändert wird.
   */
  revert(editId: string, again?: boolean): boolean;
  /** Führt Zurückgenommenes noch einmal aus und meldet es erneut. false = hier nicht bekannt. */
  reapply(editId: string): boolean;
  /** Wie `revert`; die Liste/Sektion bietet danach keine Werkzeuge mehr an, nur den Grund. */
  lock(editId: string): boolean;
  /** Reihenfolge zweier Elemente im QUELLTEXT-Stand (ohne lokale Verschiebungen). */
  compare(a: Node, b: Node): number;
  /** Liegt das Ziel in einem Nur-Vorschau-Knoten (noch nicht im Quelltext)? */
  isPreview(target: Element): boolean;
  /** Ausgeblendete Sektionen suchen und im Editor blass anzeigen (nach Laden/Navigation). */
  scan(): void;
  /** Was mit dem Eintrag bzw. der Sektion geht – oder ein Code, warum nichts (`EK_GIT_LOCK_CODES`). */
  describe(el: HTMLElement, kind: "item" | "section"): { tools: string[]; locked: string | null };
  /** Führt ein Werkzeug aus `describe` aus. Liefert das Element, das danach ausgewählt sein soll. */
  run(el: HTMLElement, kind: "item" | "section", action: string): HTMLElement | null;
  /** Verschiebt an eine Stelle unter `siblings`. false = diese Stelle gibt es nicht. */
  move(el: HTMLElement, kind: "item" | "section", toIndex: number): boolean;
  /** Der Eintrag bzw. die Sektion samt Geschwistern, in Reihenfolge; leer, wenn unbekannt. */
  siblings(el: HTMLElement, kind: "item" | "section"): HTMLElement[];
  hidden(el: HTMLElement): boolean;
  destroy(): void;
}

/** `container` = Elternelement der Liste bzw. der Sektionen: Operationen darin bilden eine Kette. */
type Undo = {
  el: HTMLElement;
  container: HTMLElement;
  lockKey: string;
  undo: () => void;
  /** Dieselbe Änderung noch einmal am DOM. */
  redo: () => void;
  message: GitSiteMessage;
  /** Nur Listen: der betroffene Eintrag und seine Texte zum Zeitpunkt der Operation. */
  source?: { el: HTMLElement; texts: string };
};
type Step = Pick<Undo, "el" | "undo" | "redo">;
type SectionInfo = { loc: string; key: string; host: boolean };
type ItemTool = "move" | "duplicate" | "remove" | "add";

function reducedMotion(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

/** Ganz im Bild: nicht abgeschnitten (Karussell) und nicht hinter einem festen Kopf der Seite. */
function inSight(el: Element): boolean {
  const { left, top, right, bottom, width } = el.getBoundingClientRect();
  if (!width || left < 0 || top < 0 || right > window.innerWidth || bottom > window.innerHeight) return false;
  for (let at = el.parentElement; at && at !== document.body; at = at.parentElement) {
    const box = at.getBoundingClientRect();
    if (/auto|scroll|hidden|clip/.test(getComputedStyle(at).overflow) && (left < box.left || top < box.top || right > box.right || bottom > box.bottom)) return false;
  }
  for (const y of [top + 2, bottom - 2]) {
    for (let at = document.elementFromPoint?.((left + right) / 2, y); at && !at.contains(el) && !el.contains(at); at = at.parentElement) {
      if (/fixed|sticky/.test(getComputedStyle(at).position)) return false;
    }
  }
  return true;
}

/**
 * Ins Bild holen – nur, was nicht schon da ist. Der Browser rechnet bei `position: sticky`
 * mit dem Platz im Dokument und rollte auch zu einem Menüpunkt, den man gerade angeklickt hat.
 */
export function show(el: Element, block: ScrollLogicalPosition = "nearest", calm = reducedMotion()): void {
  if (!inSight(el)) el.scrollIntoView?.({ block, behavior: calm ? "auto" : "smooth" });
}

function clip(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) : text;
}

/** Die Einträge der Liste, zu der `item` gehört: Geschwister mit derselben `.map`-Position. */
function listItems(item: HTMLElement): HTMLElement[] {
  const parent = item.parentElement;
  const loc = item.getAttribute(LIST_ATTR);
  if (!parent || !loc) return [];
  return Array.from(parent.children).filter(
    (child): child is HTMLElement =>
      child instanceof HTMLElement &&
      child.getAttribute(LIST_ATTR) === loc &&
      child.hasAttribute(ITEM_ATTR) &&
      !child.hasAttribute(REMOVED_ATTR),
  );
}

function headingText(root: Element, text: (el: Node) => string): string | null {
  const heading = root.querySelector("h1,h2,h3,h4,h5,h6");
  const value = heading ? text(heading) : "";
  return value ? clip(value, MAX_LABEL) : null;
}

export function createStructure(ctx: StructureContext): Structure {
  const undos = new Map<string, Undo>();
  /** Zurückgenommenes; `children` = Stand danach. Nur auf genau dem lässt es sich wiederholen. */
  const undone = new Map<string, { record: Undo; children: ChildNode[] }>();
  // Kinder eines Containers vor der ersten lokalen Operation (= Reihenfolge im Quelltext).
  const sourceChildren = new Map<HTMLElement, ChildNode[]>();
  // Beobachtet Container mit offener Vorschau: rendert die Seite sie neu, gilt die Vorschau nicht mehr.
  const observers = new Map<HTMLElement, MutationObserver>();
  // Vom Studio als nicht änderbar gemeldete Listen/Sektionen (Position im Quelltext).
  const locked = new Set<string>();
  let enabled = false;
  // Fragt das Studio vorher, was geht? Ältere Studios nicht – dann ist alles erlaubt.
  let checked = false;
  // Eintrag → erlaubte Änderungen; ohne Eintrag hier (noch) keine.
  const tools = new WeakMap<HTMLElement, ReadonlySet<ItemTool>>();
  /** Abgelehnt, weil ein anderer Eintrag der Liste genauso aussieht: das kann der Kunde selbst lösen. */
  const twins = new WeakSet<HTMLElement>();
  const asked = new Map<string, { items: HTMLElement[]; at: number }>();
  let askCount = 0;
  // Originaltexte geklonter Elemente (Klon eines lokal geänderten Texts).
  const cloneOriginals = new WeakMap<HTMLElement, string>();
  // Sektion → Position im Quelltext. Einmal aus der Build-Annotation gelesen; danach
  // zählt die Identität des Knotens (die DOM-Reihenfolge ändert sich durch die Vorschau).
  const sections = new WeakMap<HTMLElement, SectionInfo>();
  const containers = new WeakMap<HTMLElement, boolean>();
  // Lokal ein-/ausgeblendet (Vorschau), abweichend vom Quelltext.
  const hiddenState = new WeakMap<HTMLElement, boolean>();
  let destroyed = false;

  // --- Sektionen ----------------------------------------------------------------

  /**
   * Liest die Build-Annotation eines Containers: `<prüfsumme>;<pfad>;<z:s>,<z:s>,…`.
   * Nur wenn die Zahl der DOM-Kinder genau der Zahl der Sektionen im Quelltext
   * entspricht (jede Komponente rendert genau ein Element) und annotierte Kinder
   * an der erwarteten Stelle stehen, ist die Zuordnung verlässlich – sonst bleibt
   * der Container ohne Sektions-Griffe.
   */
  const readContainer = (container: HTMLElement): boolean => {
    const known = containers.get(container);
    const candidates = Array.from(container.children).filter(
      (child): child is HTMLElement =>
        child instanceof HTMLElement && !NON_SECTION_TAGS.has(child.tagName) && !child.hasAttribute(UI_ATTR),
    );
    if (known === true && candidates.every((child) => sections.has(child))) return true;
    // Neue Kinder (Client-Navigation, nachgeladene Sektion): neu lesen – aber nie,
    // solange lokale Verschiebungen die Zuordnung über die Reihenfolge verfälschen.
    if (sourceChildren.has(container)) return false;
    let ok = false;
    const raw = container.getAttribute(SECTION_LIST_ATTR) ?? "";
    const first = raw.indexOf(";");
    const last = raw.lastIndexOf(";");
    if (first > 0 && last > first) {
      const key = raw.slice(0, first);
      const file = raw.slice(first + 1, last);
      const locs = raw.slice(last + 1).split(",");
      const children = candidates;
      ok = file !== "" && children.length === locs.length && locs.every((loc) => /^\d+:\d+$/.test(loc));
      if (ok) {
        ok = children.every((child, index) => {
          const own = child.getAttribute(SECTION_ATTR);
          return own === null || own === `${file}:${locs[index]}`;
        });
      }
      if (ok) {
        children.forEach((child, index) => {
          sections.set(child, { loc: `${file}:${locs[index]}`, key, host: child.hasAttribute(SECTION_ATTR) });
        });
      }
    }
    containers.set(container, ok);
    return ok;
  };

  const sectionSiblings = (el: HTMLElement): HTMLElement[] =>
    Array.from(el.parentElement?.children ?? []).filter(
      (child): child is HTMLElement => child instanceof HTMLElement && sections.has(child),
    );

  const isHidden = (el: HTMLElement): boolean =>
    hiddenState.get(el) ?? (el.getAttribute(HIDDEN_MARK_ATTR) === "true" && el.hasAttribute("hidden"));

  const sectionLabel = (el: HTMLElement): string | null =>
    headingText(el, ctx.renderedText) ?? (el.getAttribute("aria-label") || el.id || null)?.slice(0, MAX_LABEL) ?? null;

  /** Dateien, aus denen der sichtbare Inhalt stammt (Pfadteil der `data-ek-loc`-Werte). */
  const sectionFiles = (el: HTMLElement): string[] => {
    const files = new Set<string>();
    for (const node of [el, ...Array.from(el.querySelectorAll(`[${LOC_ATTR}]`))]) {
      const file = /^(.{1,400}):\d+:\d+$/.exec(node.getAttribute(LOC_ATTR) ?? "")?.[1];
      if (file) files.add(file);
      if (files.size >= MAX_FILES) break;
    }
    return Array.from(files);
  };

  // --- Listen -------------------------------------------------------------------

  const can = (el: HTMLElement, tool: ItemTool): boolean => !checked || (tools.get(el)?.has(tool) ?? false);

  /**
   * Dieselben Daten an anderer Stelle der Seite mit offener Änderung: diese
   * Liste zeigt noch die alte Reihenfolge – weitere Änderungen träfen den
   * falschen Eintrag. Bis zum Speichern keine Werkzeuge.
   */
  const changedElsewhere = (el: HTMLElement): boolean => {
    const loc = el.getAttribute(LIST_ATTR);
    let texts: Set<string> | null = null;
    for (const record of undos.values()) {
      if (!record.source || record.lockKey !== loc || record.container === el.parentElement) continue;
      texts ??= new Set(listItems(el).map((node) => JSON.stringify(fingerprint(node).texts)));
      if (texts.has(record.source.texts)) return true;
    }
    return false;
  };

  /** Fragt das Studio nach allen Listen, zu denen noch keine Auskunft vorliegt. */
  const ask = () => {
    if (!checked || !enabled || destroyed || !ctx.active()) return;
    const now = Date.now();
    const waiting = new Set<HTMLElement>();
    for (const [id, entry] of asked) {
      if (now - entry.at > ASK_AGAIN_MS) asked.delete(id);
      else for (const el of entry.items) waiting.add(el);
    }
    const seen = new Set<HTMLElement>();
    const groups: HTMLElement[][] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(`[${ITEM_ATTR}][${LIST_ATTR}]`))) {
      if (seen.has(el) || el.hasAttribute(REMOVED_ATTR)) continue;
      const items = listItems(el);
      for (const entry of items) seen.add(entry);
      // Offene Vorschau: Anzahl und Reihenfolge stimmen gerade nicht mit dem Quelltext überein.
      if (el.parentElement && sourceChildren.has(el.parentElement)) continue;
      if (el.closest(`[${PREVIEW_ATTR}]`) || items.length > MAX_LIST_ITEMS) continue;
      if (items.every((entry) => tools.has(entry)) || items.some((entry) => waiting.has(entry))) continue;
      groups.push(items);
    }
    // Listen in Listeneinträgen zuletzt: sie lassen sich fast nie ändern.
    const nested = (items: HTMLElement[]) => (items[0]!.parentElement?.closest(`[${ITEM_ATTR}]`) ? 1 : 0);
    groups.sort((a, b) => nested(a) - nested(b));
    let lists: Extract<GitSiteMessage, { type: "ek:git-lists" }>["lists"] = [];
    let total = 0;
    const flush = () => {
      if (lists.length > 0) ctx.post(createGitMessage("ek:git-lists", { lists }));
      lists = [];
      total = 0;
    };
    for (const items of groups) {
      if (lists.length >= MAX_LISTS || total + items.length > MAX_LIST_ITEMS) flush();
      const id = `l${++askCount}`;
      const src = items[0]!.getAttribute(LIST_SRC_ATTR);
      asked.set(id, { items, at: now });
      total += items.length;
      lists.push({ id, listLoc: items[0]!.getAttribute(LIST_ATTR)!, ...(src ? { listSrc: clip(src, 80) } : {}), items: items.map(fingerprint) });
    }
    flush();
  };

  const listLabel = (el: HTMLElement): string | null => {
    const list = el.parentElement;
    for (let at = list?.parentElement ?? null; list && at && at !== document.body; at = at.parentElement) {
      let label = "";
      for (const heading of Array.from(at.querySelectorAll("h1,h2,h3,h4,h5,h6"))) {
        // Überschriften IN den Einträgen benennen den Eintrag, nicht die Liste.
        if (list.contains(heading)) continue;
        // Die letzte VOR der Liste zählt; steht keine davor, die erste danach.
        const isBefore = (heading.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
        if (label && !isBefore) break;
        label = ctx.renderedText(heading) || label;
      }
      if (label) return clip(label, MAX_LABEL);
    }
    return null;
  };

  /** Texte und Bilder eines Eintrags – stets die ORIGINALtexte (wie im Quelltext). */
  const fingerprint = (el: HTMLElement): { texts: string[]; images: string[] } => {
    const texts: string[] = [];
    const mixed: string[] = [];
    const candidates = [el, ...Array.from(el.querySelectorAll<HTMLElement>(`[${LOC_ATTR}]`))];
    for (const node of candidates) {
      if (texts.length >= MAX_TEXTS) break;
      if (!node.hasAttribute(LOC_ATTR) || node instanceof HTMLImageElement) continue;
      if (node.hasAttribute(RICH_ATTR) || node.closest(`[${RICH_ATTR}]`)) continue;
      if (node.hasAttribute(MIXED_ATTR)) {
        const value = clip(ctx.renderedText(node), MAX_TEXT);
        if (value && node.children.length === 0 && mixed.length < MAX_TEXTS && !mixed.includes(value)) mixed.push(value);
        continue;
      }
      const original = ctx.originalText(node) ?? cloneOriginals.get(node) ?? null;
      if (original === null && !ctx.isSimpleText(node)) continue;
      const value = clip(original ?? ctx.renderedText(node), MAX_TEXT);
      if (value && !texts.includes(value)) texts.push(value);
    }
    const images: string[] = [];
    for (const img of Array.from(el.querySelectorAll("img"))) {
      if (images.length >= MAX_IMAGES) break;
      const src = ctx.sourceSrc(img);
      // Lokale Vorschau eines gerade ersetzten Bilds steht so nicht im Quelltext.
      if (!src || /^(data|blob):/i.test(src) || src.length > MAX_SRC) continue;
      if (!images.includes(src)) images.push(src);
    }
    // Zusammengesetzte Texte (`{vorname} {nachname}`) nur, wenn sonst nichts den Eintrag belegt:
    // enthalten sie berechnete Teile, könnte das Studio sie nicht erklären.
    return { texts: texts.length > 0 ? texts : mixed, images };
  };

  /** Klon für die Vorschau: als Nur-Vorschau markiert, ohne doppelte `id`s. */
  const clonePreview = (source: HTMLElement, fresh: boolean): HTMLElement => {
    const clone = source.cloneNode(true) as HTMLElement;
    clone.setAttribute(PREVIEW_ATTR, fresh ? "new" : "copy");
    const own = tools.get(source);
    if (own) tools.set(clone, own);
    clone.removeAttribute(FLASH_ATTR);
    const from = [source, ...Array.from(source.querySelectorAll<HTMLElement>("*"))];
    const to = [clone, ...Array.from(clone.querySelectorAll<HTMLElement>("*"))];
    to.forEach((node, index) => {
      node.removeAttribute("id");
      node.removeAttribute(CANVAS_ATTR);
      node.removeAttribute(REVEAL_ATTR);
      const origin = from[index];
      if (!origin || !node.hasAttribute(LOC_ATTR)) return;
      if (fresh) {
        // Neuer Eintrag: Texte durch den Platzhalter ersetzen (wie es das Studio im Quelltext tut).
        if (ctx.isSimpleText(node) && node.children.length === 0 && !node.hasAttribute(MIXED_ATTR)) {
          node.textContent = NEW_ITEM_TEXT;
        }
        return;
      }
      const original = ctx.originalText(origin) ?? cloneOriginals.get(origin);
      if (original !== undefined && original !== null) cloneOriginals.set(node, original);
    });
    // Verschachtelte Listen entstehen im Quelltext leer.
    if (fresh) clone.querySelectorAll(`[${ITEM_ATTR}][${LIST_ATTR}]`).forEach((node) => node.remove());
    return clone;
  };

  /** Vor jeder lokalen Änderung: Reihenfolge des Containers festhalten. */
  const remember = (container: HTMLElement) => {
    if (!sourceChildren.has(container)) sourceChildren.set(container, Array.from(container.childNodes));
    if (observers.has(container) || typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver((records) => reconcile(container, records));
    observers.set(container, observer);
    // Sektionen dürfen sich innen frei ändern (Slider, Zähler) – dort zählen nur die direkten Kinder.
    observer.observe(container, { childList: true, ...(container.hasAttribute(SECTION_LIST_ATTR) ? {} : { subtree: true, characterData: true }) });
  };

  const forget = (container: HTMLElement) => {
    sourceChildren.delete(container);
    observers.get(container)?.disconnect();
    observers.delete(container);
  };

  /** Eigene DOM-Änderungen sind keine der Seite. */
  const own = (container: HTMLElement) => void observers.get(container)?.takeRecords();

  /**
   * Die Seite (React) hat einen Container mit offener Vorschau neu gerendert:
   * Einträge kamen hinzu, fielen weg, oder derselbe Knoten zeigt jetzt einen
   * anderen Eintrag. Unsere Vorschau passt dann nicht mehr – ganz zurücknehmen,
   * statt Klone und Markierungen stehen zu lassen. Ob die im Studio noch offene
   * Änderung zum Quelltext passt, prüft das Studio beim Speichern.
   */
  const reconcile = (container: HTMLElement, records: MutationRecord[]) => {
    const open = Array.from(undos).filter(([, record]) => record.container === container);
    if (destroyed || open.length === 0) return;
    const rerendered = records.some((record) => record.type === "childList" && record.target === container);
    const replaced = () =>
      !ctx.busy() && open.some(([, { source }]) => source && JSON.stringify(fingerprint(source.el).texts) !== source.texts);
    if (!rerendered && !replaced()) return;
    const before = sourceChildren.get(container) ?? [];
    for (const [editId, record] of open.reverse()) {
      undos.delete(editId);
      record.undo();
    }
    // Von der Seite neu eingefügte Knoten bleiben vor ihrem Nachfolger; die übrigen stehen wieder in ihrer Reihenfolge.
    const groups: ChildNode[][] = [[]];
    for (const node of Array.from(container.childNodes)) {
      groups[groups.length - 1]!.push(node);
      if (before.includes(node)) groups.push([]);
    }
    const tail = groups.pop()!;
    const rank = (group: ChildNode[]) => before.indexOf(group[group.length - 1]!);
    const ordered = [...groups.sort((a, b) => rank(a) - rank(b)).flat(), ...tail];
    if (ordered.some((node, index) => container.childNodes[index] !== node)) container.append(...ordered);
    forget(container);
    ctx.notice("page_changed");
    ctx.changed();
  };

  /** Neues in die Mitte: darunter bleibt Platz für das nächste »Add item«. */
  const flash = (el: HTMLElement, block?: ScrollLogicalPosition) => {
    el.setAttribute(FLASH_ATTR, "");
    setTimeout(() => el.removeAttribute(FLASH_ATTR), 700);
    show(el, block);
  };

  const commit = (el: HTMLElement, step: Omit<Undo, "container" | "message">, message: Extract<GitSiteMessage, { editId: string }>) => {
    const container = el.parentElement!;
    undone.clear();
    undos.set(message.editId, { ...step, container, message });
    own(container);
    ctx.post(message);
  };

  const sendListOp = (
    el: HTMLElement,
    op: "move" | "duplicate" | "remove" | "add",
    index: number,
    count: number,
    step: Step,
    toIndex?: number,
  ) => {
    const editId = ctx.newEditId();
    const listLoc = el.getAttribute(LIST_ATTR) ?? "";
    const itemFingerprint = fingerprint(el);
    const src = el.getAttribute(LIST_SRC_ATTR);
    const label = listLabel(el);
    commit(
      el,
      { ...step, lockKey: listLoc, source: { el, texts: JSON.stringify(itemFingerprint.texts) } },
      createGitMessage("ek:git-list-op", {
        editId,
        listLoc,
        ...(src ? { listSrc: clip(src, 80) } : {}),
        route: window.location.pathname,
        op,
        index,
        ...(toIndex === undefined ? {} : { toIndex }),
        itemFingerprint,
        count,
        ...(label ? { label } : {}),
      }),
    );
  };

  /** Verschieben zurücknehmen – aber nie einen Knoten wieder einsetzen, den die Seite inzwischen entfernt hat. */
  const putBack = (el: HTMLElement, parent: HTMLElement, before: ChildNode | null) => () => {
    if (el.parentNode === parent) parent.insertBefore(el, before && before.parentNode === parent ? before : null);
  };

  const siblings = (el: HTMLElement, kind: "item" | "section"): HTMLElement[] =>
    kind === "item" ? listItems(el) : sections.has(el) ? sectionSiblings(el) : [];

  const move = (el: HTMLElement, kind: "item" | "section", toIndex: number): boolean => {
    const all = siblings(el, kind);
    const index = all.indexOf(el);
    const other = all[toIndex];
    const parent = el.parentElement;
    if (index < 0 || !other || !parent) return false;
    if (other === el) return true;
    const before = el.nextSibling;
    const redo = () => void parent.insertBefore(el, toIndex < index ? other : other.nextSibling);
    remember(parent);
    redo();
    (kind === "item" ? sendListOp : sendSectionOp)(el, "move", index, all.length, { el, undo: putBack(el, parent, before), redo }, toIndex);
    flash(el);
    return true;
  };

  const duplicateItem = (el: HTMLElement): HTMLElement | void => {
    const items = listItems(el);
    const index = items.indexOf(el);
    const parent = el.parentElement;
    if (index < 0 || !parent) return;
    const clone = clonePreview(el, false);
    const redo = () => void parent.insertBefore(clone, el.nextSibling);
    remember(parent);
    redo();
    sendListOp(el, "duplicate", index, items.length, { el: clone, undo: () => clone.remove(), redo });
    flash(clone, "center");
    return clone;
  };

  const removeItem = (el: HTMLElement) => {
    const items = listItems(el);
    const index = items.indexOf(el);
    if (index < 0) return;
    if (items.length <= 1) {
      ctx.notice("last_item");
      return;
    }
    remember(el.parentElement!);
    // Erst melden, dann ausblenden: danach zählt der Eintrag nicht mehr zur Liste.
    const redo = () => el.setAttribute(REMOVED_ATTR, "");
    sendListOp(el, "remove", index, items.length, { el, undo: () => el.removeAttribute(REMOVED_ATTR), redo });
    redo();
  };

  const addItem = (el: HTMLElement): HTMLElement | void => {
    const items = listItems(el);
    const template = items[items.length - 1];
    const parent = template?.parentElement;
    if (!template || !parent) return;
    const clone = clonePreview(template, true);
    const redo = () => void parent.insertBefore(clone, template.nextSibling);
    remember(parent);
    redo();
    sendListOp(template, "add", items.length - 1, items.length, { el: clone, undo: () => clone.remove(), redo });
    flash(clone, "center");
    return clone;
  };

  // --- Sektions-Operationen -------------------------------------------------------

  const sendSectionOp = (el: HTMLElement, op: "move" | "hide" | "show", index: number, count: number, step: Step, toIndex?: number) => {
    const info = sections.get(el);
    if (!info) return;
    const editId = ctx.newEditId();
    const label = sectionLabel(el);
    const files = sectionFiles(el);
    commit(
      el,
      { ...step, lockKey: info.loc },
      createGitMessage("ek:git-section-op", {
        editId,
        sectionLoc: info.loc,
        route: window.location.pathname,
        op,
        index,
        ...(toIndex === undefined ? {} : { toIndex }),
        count,
        sectionsKey: info.key,
        ...(files.length > 0 ? { files } : {}),
        ...(label ? { label } : {}),
      }),
    );
  };

  /** Blendet lokal aus/ein. Ausgeblendete Sektionen bleiben im Editor blass sichtbar. */
  const applyHidden = (el: HTMLElement, hidden: boolean) => {
    hiddenState.set(el, hidden);
    if (hidden) el.setAttribute(GHOST_ATTR, el.hasAttribute("hidden") ? "hidden" : "");
    else {
      el.removeAttribute(GHOST_ATTR);
      // Im Quelltext ausgeblendet (`hidden`): für die Vorschau sichtbar machen.
      if (el.hasAttribute("hidden")) el.removeAttribute("hidden");
    }
  };

  const toggleSection = (el: HTMLElement) => {
    const info = sections.get(el);
    if (!info?.host) return;
    const all = sectionSiblings(el);
    const wasHidden = isHidden(el);
    remember(el.parentElement!);
    const hadAttr = el.hasAttribute("hidden");
    const previous = hiddenState.get(el);
    const ghost = el.getAttribute(GHOST_ATTR);
    const redo = () => applyHidden(el, !wasHidden);
    redo();
    sendSectionOp(el, wasHidden ? "show" : "hide", all.indexOf(el), all.length, {
      el,
      redo,
      undo: () => {
        if (previous === undefined) hiddenState.delete(el);
        else hiddenState.set(el, previous);
        if (hadAttr) el.setAttribute("hidden", "");
        if (ghost === null) el.removeAttribute(GHOST_ATTR);
        else el.setAttribute(GHOST_ATTR, ghost);
      },
    });
  };

  // Seit der letzten Anfrage nachgeladene Liste.
  const onMouseOver = (event: MouseEvent) => {
    const listed = checked && event.target instanceof Element ? event.target.closest<HTMLElement>(`[${ITEM_ATTR}][${LIST_ATTR}]`) : null;
    if (listed && !tools.has(listed)) ask();
  };
  document.addEventListener("mouseover", onMouseOver, true);

  const scan = () => {
    if (destroyed || !enabled || !ctx.active()) return;
    ask();
    for (const container of Array.from(document.querySelectorAll<HTMLElement>(`[${SECTION_LIST_ATTR}]`))) {
      if (!readContainer(container)) continue;
      for (const el of Array.from(container.children)) {
        if (!(el instanceof HTMLElement) || !sections.has(el)) continue;
        if (el.getAttribute(HIDDEN_MARK_ATTR) !== "true" || !el.hasAttribute("hidden")) continue;
        if (hiddenState.has(el) || el.hasAttribute(GHOST_ATTR)) continue;
        // Blass anzeigen, damit „Show" erreichbar ist. Zeigt das CSS der Seite die
        // Sektion trotz `hidden` (z. B. `display:flex` per Klasse), bleibt sie wie
        // sie ist – `hidden` in der Gliederung nennt sie trotzdem.
        el.setAttribute(GHOST_ATTR, "hidden");
      }
    }
  };

  /** Nimmt die Operation und alle späteren desselben Containers zurück (neueste zuerst). */
  const revert = (editId: string, again = false): Undo | null => {
    const record = undos.get(editId);
    if (!record) return null;
    const ids = Array.from(undos.keys());
    const chain = ids.slice(ids.indexOf(editId)).filter((id) => undos.get(id)!.container === record.container);
    for (const id of chain.reverse()) {
      const step = undos.get(id)!;
      undos.delete(id);
      try {
        step.undo();
        if (again) undone.set(id, { record: step, children: Array.from(step.container.childNodes) });
      } catch {
        // Knoten inzwischen von der Seite ersetzt – es gibt nichts mehr zurückzunehmen
      }
    }
    if (!Array.from(undos.values()).some((other) => other.container === record.container)) {
      forget(record.container);
    } else own(record.container);
    return record;
  };

  const reapply = (editId: string): boolean => {
    const last = undone.get(editId);
    if (!last) return false;
    undone.delete(editId);
    const { record, children } = last;
    const { container, source } = record;
    const same =
      container.isConnected &&
      children.length === container.childNodes.length &&
      children.every((node, index) => node === container.childNodes[index]) &&
      (!source || JSON.stringify(fingerprint(source.el).texts) === source.texts);
    if (!same) ctx.notice("gone");
    else {
      remember(container);
      record.redo();
      undos.set(editId, record);
      own(container);
      ctx.post(record.message);
      if (!record.el.hasAttribute(REMOVED_ATTR)) flash(record.el);
    }
    return true;
  };

  const describe = (el: HTMLElement, kind: "item" | "section"): { tools: string[]; locked: string | null } => {
    const lock = (reason: string) => ({ tools: [], locked: reason });
    if (!enabled) return lock("not_enabled");
    if (kind === "section") {
      const parent = el.parentElement;
      const info = parent && readContainer(parent) ? sections.get(el) : undefined;
      if (!info || locked.has(info.loc)) return lock("managed_by_developer");
      const all = sectionSiblings(el);
      const index = all.indexOf(el);
      const possible = [all.length > 1 && "move", index > 0 && "up", index < all.length - 1 && "down", info.host && (isHidden(el) ? "show" : "hide")];
      return { tools: possible.filter((tool) => tool !== false), locked: null };
    }
    if (el.parentElement?.closest(`[${PREVIEW_ATTR}]`)) return lock("unsaved_item");
    if (locked.has(el.getAttribute(LIST_ATTR) ?? "")) return lock("managed_by_developer");
    const items = listItems(el);
    if (checked && !tools.get(el)?.size) {
      // Zu lange Listen fragt `ask` nie an – darauf zu warten wäre falsch.
      if (!tools.has(el) && items.length <= MAX_LIST_ITEMS) return lock("checking");
      return lock(twins.has(el) ? "twin" : "managed_by_developer");
    }
    if (changedElsewhere(el)) return lock("save_first");
    const index = items.indexOf(el);
    const movable = can(el, "move");
    const possible = [
      movable && items.length > 1 && "move",
      movable && index > 0 && "up",
      movable && index < items.length - 1 && "down",
      can(el, "duplicate") && "duplicate",
      can(el, "remove") && items.length > 1 && "remove",
      can(el, "add") && "add",
    ];
    return { tools: possible.filter((tool) => tool !== false), locked: null };
  };

  return {
    describe,
    hidden: isHidden,
    run(el, kind, action) {
      if (!describe(el, kind).tools.includes(action)) return el;
      if (action === "up" || action === "down") {
        const index = siblings(el, kind).indexOf(el);
        move(el, kind, index + (action === "up" ? -1 : 1));
        return el;
      }
      if (kind === "section") {
        toggleSection(el);
        return el;
      }
      if (action === "duplicate") return duplicateItem(el) ?? el;
      if (action === "add") return addItem(el) ?? el;
      removeItem(el);
      return null;
    },
    move,
    siblings,
    allow(lists) {
      if (destroyed || !enabled || !checked) return;
      for (const { id, add, items } of lists) {
        const entry = asked.get(id);
        asked.delete(id);
        if (!entry || entry.items.length !== items.length) continue;
        const looks = entry.items.map((el) => JSON.stringify(fingerprint(el)));
        // Nur wenn die Liste sonst änderbar ist – sonst verspräche der Hinweis zu viel.
        const open = items.flat().length;
        entry.items.forEach((el, index) => {
          const allowed: ItemTool[] = items[index]!;
          const look = looks[index]!;
          tools.set(el, new Set(add ? [...allowed, "add"] : allowed));
          // `{"texts":[]…`: ohne Text (nur Bilder) gäbe es nichts zu ändern.
          if (open && !allowed.length && look[10] !== "]" && looks.filter((other) => other === look)[1]) twins.add(el);
        });
      }
      ctx.changed();
    },
    setEnabled(next, withCheck) {
      if (destroyed || (enabled === next && checked === withCheck)) return;
      enabled = next;
      checked = withCheck;
      scan();
      ctx.changed();
    },
    revert: (editId, again) => revert(editId, again) !== null,
    reapply,
    lock(editId) {
      const record = revert(editId);
      if (!record) return false;
      locked.add(record.lockKey);
      ctx.notice("managed_by_developer");
      return true;
    },
    compare(a, b) {
      if (a === b) return 0;
      for (const [container, children] of sourceChildren) {
        if (!container.contains(a) || !container.contains(b)) continue;
        const at = children.findIndex((child) => child.contains(a));
        const other = children.findIndex((child) => child.contains(b));
        // Nur der Container, in dem sich die Zweige trennen, entscheidet.
        if (at >= 0 && other >= 0 && at !== other) return at - other;
      }
      return a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
    },
    isPreview(target) {
      return target.closest(`[${PREVIEW_ATTR}]`) !== null;
    },
    scan,
    destroy() {
      destroyed = true;
      document.removeEventListener("mouseover", onMouseOver, true);
      // Offene Vorschauen zurücknehmen (neueste zuerst): die Seite steht wieder wie geliefert.
      for (const [editId, record] of Array.from(undos).reverse()) {
        try {
          record.undo();
        } catch {
          // siehe revert()
        }
        undos.delete(editId);
      }
      for (const container of Array.from(observers.keys())) forget(container);
      document.querySelectorAll(`[${GHOST_ATTR}]`).forEach((el) => el.removeAttribute(GHOST_ATTR));
    },
  };
}
