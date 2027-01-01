import type { EkGitListToolsMessage } from "@editkraft/schema";
import { createGitMessage, type GitSiteMessage } from "./git-protocol";

/**
 * Struktur-Bearbeitung der Preview-Bridge (Git-Modus): Einträge datengetriebener
 * Listen verschieben / duplizieren / entfernen / hinzufügen und Sektionen der
 * Seite verschieben / aus- und einblenden.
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
const TARGET_ATTR = "data-ek-git-target";
const FLASH_ATTR = "data-ek-git-flash";
/** Umrandungen des Auswahl-Modells (`bridge-canvas.ts`) – hier nur, damit Klone sie nicht erben. */
export const CANVAS_ATTR = "data-ek-git-canvas";
export const REVEAL_ATTR = "data-ek-git-reveal";
const TOP_Z = "2147483647";
const ACCENT = "#2563eb";
const HIDE_DELAY_MS = 400;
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
  `[${TARGET_ATTR}]{outline:2px solid ${ACCENT}!important;outline-offset:2px!important}` +
  `@media (prefers-reduced-motion:no-preference){[${FLASH_ATTR}]{animation:ek-git-flash .6s ease-out}}` +
  `@keyframes ek-git-flash{from{box-shadow:0 0 0 6px rgba(37,99,235,.35)}to{box-shadow:0 0 0 0 rgba(37,99,235,0)}}`;

export interface StructureContext {
  /** Container der Bridge-UI (Top-Layer). */
  layer: HTMLElement;
  post(message: GitSiteMessage): void;
  newEditId(): string;
  /** Läuft gerade ein Text-Edit? Dann bleibt die Struktur-UI aus. */
  busy(): boolean;
  /** Text eines Elements, wie die Bridge ihn meldet. */
  renderedText(el: Node): string;
  /** Originaltext eines lokal (ungespeichert) geänderten Elements – sonst null. */
  originalText(el: HTMLElement): string | null;
  /** Ist das Element "simple text" (ein editierbarer Text ohne Formatierung)? */
  isSimpleText(el: HTMLElement): boolean;
  /** `src`, wie es am ehesten im Quelltext steht. */
  sourceSrc(img: HTMLImageElement): string;
  /** `code` = derselbe Hinweis für ein Studio, das ihn selbst formuliert (`ek:git-selection.message`). */
  notice(el: HTMLElement, text: string, code: string): void;
  raise(): void;
  /** Das Studio zeichnet die Werkzeuge (`ek:git-canvas`): keine Leisten in der Seite. */
  quiet(): boolean;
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
   */
  revert(editId: string): boolean;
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
  hidden(el: HTMLElement): boolean;
  hide(): void;
  reposition(): void;
  destroy(): void;
}

/** `container` = Elternelement der Liste bzw. der Sektionen: Operationen darin bilden eine Kette. */
type Undo = {
  el: HTMLElement;
  container: HTMLElement;
  lockKey: string;
  undo: () => void;
  /** Nur Listen: der betroffene Eintrag und seine Texte zum Zeitpunkt der Operation. */
  source?: { el: HTMLElement; texts: string };
};
type Step = Pick<Undo, "el" | "undo">;
type SectionInfo = { loc: string; key: string; host: boolean };
type ItemTool = "move" | "duplicate" | "remove" | "add";
type ListTarget = { kind: "item"; el: HTMLElement };
type SectionTarget = { kind: "section"; el: HTMLElement };

function reducedMotion(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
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
  /** Zuletzt überfahrenes Element: trifft die Antwort erst dann ein, erscheinen die Werkzeuge sofort. */
  let hoverTarget: Element | null = null;
  // Originaltexte geklonter Elemente (Klon eines lokal geänderten Texts).
  const cloneOriginals = new WeakMap<HTMLElement, string>();
  // Sektion → Position im Quelltext. Einmal aus der Build-Annotation gelesen; danach
  // zählt die Identität des Knotens (die DOM-Reihenfolge ändert sich durch die Vorschau).
  const sections = new WeakMap<HTMLElement, SectionInfo>();
  const containers = new WeakMap<HTMLElement, boolean>();
  // Lokal ein-/ausgeblendet (Vorschau), abweichend vom Quelltext.
  const hiddenState = new WeakMap<HTMLElement, boolean>();
  let item: HTMLElement | null = null;
  let section: HTMLElement | null = null;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  let destroyed = false;

  // --- UI ---------------------------------------------------------------------

  const BUTTON =
    "margin:0;padding:0 7px;min-width:26px;height:26px;border:0;border-radius:4px;background:transparent;" +
    "color:#111827;font:500 12px/26px system-ui,sans-serif;cursor:pointer;white-space:nowrap";
  const BAR =
    `display:none;position:fixed;z-index:${TOP_Z};pointer-events:auto;box-sizing:border-box;align-items:center;gap:2px;` +
    "padding:3px;border:1px solid #d1d5db;border-radius:8px;background:#fff;color:#111827;" +
    "box-shadow:0 4px 16px rgba(0,0,0,.16);font:500 12px/26px system-ui,sans-serif";

  const makeButton = (label: string, title: string, command: string): HTMLButtonElement => {
    const el = document.createElement("button");
    el.type = "button";
    el.textContent = label;
    el.title = title;
    el.setAttribute("aria-label", title);
    el.setAttribute("data-ek-git-structure", command);
    el.style.cssText = BUTTON;
    return el;
  };
  const makeBar = (label: string, buttons: HTMLElement[]): HTMLDivElement => {
    const bar = document.createElement("div");
    bar.setAttribute(UI_ATTR, "structure");
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", label);
    bar.style.cssText = BAR;
    bar.append(...buttons);
    ctx.layer.appendChild(bar);
    return bar;
  };

  const itemUp = makeButton("↑", "Move item up", "item-up");
  const itemDown = makeButton("↓", "Move item down", "item-down");
  const itemDuplicate = makeButton("Duplicate", "Duplicate item", "item-duplicate");
  const itemRemove = makeButton("Remove", "Remove item", "item-remove");
  const twinHint = document.createElement("b");
  twinHint.textContent = "Change this item's text first, then you can move it";
  const itemBar = makeBar("List item", [twinHint, itemUp, itemDown, itemDuplicate, itemRemove]);

  const addButton = makeButton("+ Add item", "Add an item to the end of this list", "item-add");
  const addBar = makeBar("List", [addButton]);

  const sectionName = document.createElement("span");
  sectionName.style.cssText = "padding:0 6px;color:#4b5563;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
  const sectionUp = makeButton("↑", "Move section up", "section-up");
  const sectionDown = makeButton("↓", "Move section down", "section-down");
  const sectionToggle = makeButton("Hide", "Hide section", "section-toggle");
  const sectionBar = makeBar("Section", [sectionName, sectionUp, sectionDown, sectionToggle]);

  // Tastatur-Einstieg: nur bei Fokus sichtbar (am Ende der Tab-Reihenfolge der Seite).
  const launcher = document.createElement("button");
  launcher.type = "button";
  launcher.setAttribute(UI_ATTR, "structure");
  launcher.textContent = "Arrange lists and sections";
  launcher.style.cssText =
    `position:fixed;z-index:${TOP_Z};top:8px;left:8px;margin:0;padding:6px 10px;border:0;border-radius:6px;` +
    `background:${ACCENT};color:#fff;font:500 13px/20px system-ui,sans-serif;pointer-events:none;opacity:0;display:none`;
  // Unsichtbar fängt sie keine Klicks der Seite darunter ab.
  launcher.addEventListener("focus", () => {
    launcher.style.opacity = "1";
    launcher.style.pointerEvents = "auto";
  });
  launcher.addEventListener("blur", () => {
    launcher.style.opacity = "0";
    launcher.style.pointerEvents = "none";
  });
  ctx.layer.appendChild(launcher);

  const setDisabled = (button: HTMLButtonElement, disabled: boolean, title?: string) => {
    button.disabled = disabled;
    button.style.opacity = disabled ? ".35" : "1";
    button.style.cursor = disabled ? "default" : "pointer";
    if (title !== undefined) {
      button.title = title;
      button.setAttribute("aria-label", title);
    }
  };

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

  const findSection = (target: Element): HTMLElement | null => {
    for (let at: Element | null = target; at && at !== document.documentElement; at = at.parentElement) {
      const parent = at.parentElement;
      if (parent instanceof HTMLElement && parent.hasAttribute(SECTION_LIST_ATTR) && at instanceof HTMLElement) {
        if (readContainer(parent) && sections.has(at) && !locked.has(sections.get(at)!.loc)) return at;
      }
    }
    return null;
  };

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
    if (!checked || !enabled || destroyed) return;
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

  const findItem = (target: Element): HTMLElement | null => {
    let twin: HTMLElement | null = null;
    for (let at: Element | null = target; at; at = at.parentElement) {
      if (!(at instanceof HTMLElement) || !at.hasAttribute(ITEM_ATTR) || !at.hasAttribute(LIST_ATTR)) continue;
      if (at.hasAttribute(REMOVED_ATTR)) return null;
      // Gesperrte (innere) Liste: der umgebende Eintrag kann trotzdem änderbar sein.
      if (locked.has(at.getAttribute(LIST_ATTR) ?? "")) continue;
      // Liste IN einem Nur-Vorschau-Eintrag: es gibt sie im Quelltext noch nicht.
      if (at.parentElement?.closest(`[${PREVIEW_ATTR}]`)) continue;
      // Hier ginge nichts (oder die Auskunft steht noch aus): gar nicht erst anbieten.
      if (checked && !tools.get(at)?.size) {
        // Ein änderbarer Eintrag darum herum geht dem Hinweis vor.
        if (twins.has(at)) twin = at;
        continue;
      }
      if (changedElsewhere(at)) continue;
      return at;
    }
    return twin;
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
    clone.removeAttribute(TARGET_ATTR);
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
    hideBars();
    ctx.notice(container, "The page changed, so your rearranging here is no longer shown", "page_changed");
    ctx.changed();
  };

  const flash = (el: HTMLElement) => {
    el.setAttribute(FLASH_ATTR, "");
    setTimeout(() => el.removeAttribute(FLASH_ATTR), 700);
    try {
      el.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
    } catch {
      // ohne scrollIntoView bleibt die Ansicht stehen
    }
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
    undos.set(editId, { ...step, container: el.parentElement!, lockKey: listLoc, source: { el, texts: JSON.stringify(itemFingerprint.texts) } });
    own(el.parentElement!);
    const src = el.getAttribute(LIST_SRC_ATTR);
    const label = listLabel(el);
    ctx.post(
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

  const moveItem = (el: HTMLElement, direction: -1 | 1) => {
    const items = listItems(el);
    const index = items.indexOf(el);
    const other = items[index + direction];
    const parent = el.parentElement;
    if (index < 0 || !other || !parent) return;
    const before = el.nextSibling;
    remember(parent);
    parent.insertBefore(el, direction < 0 ? other : other.nextSibling);
    sendListOp(
      el,
      "move",
      index,
      items.length,
      { el, undo: putBack(el, parent, before) },
      index + direction,
    );
    flash(el);
  };

  const duplicateItem = (el: HTMLElement): HTMLElement | void => {
    const items = listItems(el);
    const index = items.indexOf(el);
    const parent = el.parentElement;
    if (index < 0 || !parent) return;
    const clone = clonePreview(el, false);
    remember(parent);
    parent.insertBefore(clone, el.nextSibling);
    sendListOp(el, "duplicate", index, items.length, { el: clone, undo: () => clone.remove() });
    flash(clone);
    return clone;
  };

  const removeItem = (el: HTMLElement) => {
    const items = listItems(el);
    const index = items.indexOf(el);
    if (index < 0) return;
    if (items.length <= 1) {
      ctx.notice(el, "A list needs at least one item", "last_item");
      return;
    }
    remember(el.parentElement!);
    // Erst melden, dann ausblenden: danach zählt der Eintrag nicht mehr zur Liste.
    sendListOp(el, "remove", index, items.length, { el, undo: () => el.removeAttribute(REMOVED_ATTR) });
    el.setAttribute(REMOVED_ATTR, "");
    hideBars();
  };

  const addItem = (el: HTMLElement): HTMLElement | void => {
    const items = listItems(el);
    const template = items[items.length - 1];
    const parent = template?.parentElement;
    if (!template || !parent) return;
    const clone = clonePreview(template, true);
    remember(parent);
    parent.insertBefore(clone, template.nextSibling);
    sendListOp(template, "add", items.length - 1, items.length, { el: clone, undo: () => clone.remove() });
    showItem(clone);
    flash(clone);
    return clone;
  };

  // --- Sektions-Operationen -------------------------------------------------------

  const sendSectionOp = (el: HTMLElement, op: "move" | "hide" | "show", index: number, count: number, step: Step, toIndex?: number) => {
    const info = sections.get(el);
    if (!info) return;
    const editId = ctx.newEditId();
    undos.set(editId, { ...step, container: el.parentElement!, lockKey: info.loc });
    own(el.parentElement!);
    const label = sectionLabel(el);
    const files = sectionFiles(el);
    ctx.post(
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

  const moveSection = (el: HTMLElement, direction: -1 | 1) => {
    const all = sectionSiblings(el);
    const index = all.indexOf(el);
    const other = all[index + direction];
    const parent = el.parentElement;
    if (index < 0 || !other || !parent) return;
    const before = el.nextSibling;
    remember(parent);
    parent.insertBefore(el, direction < 0 ? other : other.nextSibling);
    sendSectionOp(
      el,
      "move",
      index,
      all.length,
      { el, undo: putBack(el, parent, before) },
      index + direction,
    );
    flash(el);
    showSection(el);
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
    applyHidden(el, !wasHidden);
    sendSectionOp(el, wasHidden ? "show" : "hide", all.indexOf(el), all.length, {
      el,
      undo: () => {
        if (previous === undefined) hiddenState.delete(el);
        else hiddenState.set(el, previous);
        if (hadAttr) el.setAttribute("hidden", "");
        if (ghost === null) el.removeAttribute(GHOST_ATTR);
        else el.setAttribute(GHOST_ATTR, ghost);
      },
    });
    showSection(el);
  };

  // --- Anzeigen / Positionieren -----------------------------------------------------

  const place = (bar: HTMLElement, top: number, left: number) => {
    const width = bar.offsetWidth || 160;
    const height = bar.offsetHeight || 34;
    bar.style.top = `${Math.min(Math.max(4, top), Math.max(4, window.innerHeight - height - 4))}px`;
    bar.style.left = `${Math.min(Math.max(4, left), Math.max(4, window.innerWidth - width - 4))}px`;
  };

  const reposition = () => {
    if (item && item.isConnected && (itemBar.style.display !== "none" || addBar.style.display !== "none")) {
      const rect = item.getBoundingClientRect();
      place(itemBar, rect.top + 4, rect.right - (itemBar.offsetWidth || 200) - 4);
      const items = listItems(item);
      const last = items[items.length - 1];
      if (last) {
        const lastRect = last.getBoundingClientRect();
        place(addBar, lastRect.bottom + 4, lastRect.left);
      }
    }
    if (section && section.isConnected && sectionBar.style.display !== "none") {
      const rect = section.getBoundingClientRect();
      const height = sectionBar.offsetHeight || 34;
      // Im sichtbaren Teil der Sektion halten (hohe Sektionen: am oberen Fensterrand).
      place(sectionBar, Math.min(Math.max(rect.top + 4, 4), rect.bottom - height - 4), rect.left + 4);
    }
  };

  const mark = (el: HTMLElement | null, previous: HTMLElement | null) => {
    if (previous && previous !== el) previous.removeAttribute(TARGET_ATTR);
  };

  function showItem(el: HTMLElement) {
    if (ctx.quiet()) return;
    mark(el, item);
    item = el;
    const items = listItems(el);
    const index = items.indexOf(el);
    // Was das Studio ablehnen würde, fehlt ganz; gesperrt ist nur, was an DIESER Stelle nicht geht.
    const offer = (button: HTMLButtonElement, tool: ItemTool, disabled: boolean, title?: string) => {
      const allowed = can(el, tool);
      setDisabled(button, disabled || !allowed, title);
      button.style.display = allowed ? "" : "none";
      return allowed;
    };
    const offered = [
      offer(itemUp, "move", index <= 0),
      offer(itemDown, "move", index < 0 || index >= items.length - 1),
      offer(itemDuplicate, "duplicate", false),
      offer(itemRemove, "remove", items.length <= 1, items.length <= 1 ? "A list needs at least one item" : "Remove item"),
    ].includes(true);
    twinHint.hidden = offered;
    const adds = offer(addButton, "add", false);
    if (itemBar.style.display === "none" && addBar.style.display === "none") ctx.raise();
    itemBar.style.display = offered || twins.has(el) ? "flex" : "none";
    addBar.style.display = adds ? "flex" : "none";
    reposition();
  }

  function showSection(el: HTMLElement) {
    if (ctx.quiet()) return;
    mark(el, section);
    section = el;
    const info = sections.get(el);
    const all = sectionSiblings(el);
    const index = all.indexOf(el);
    const hidden = isHidden(el);
    sectionName.textContent = `${hidden ? "Hidden: " : ""}${sectionLabel(el) ?? "Section"}`;
    setDisabled(sectionUp, index <= 0);
    setDisabled(sectionDown, index < 0 || index >= all.length - 1);
    sectionToggle.textContent = hidden ? "Show" : "Hide";
    setDisabled(
      sectionToggle,
      !info?.host,
      !info?.host ? "Hiding this section needs a change by your developer" : hidden ? "Show section" : "Hide section",
    );
    if (sectionBar.style.display === "none") ctx.raise();
    sectionBar.style.display = "flex";
    reposition();
  }

  function hideBars() {
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = null;
    item?.removeAttribute(TARGET_ATTR);
    section?.removeAttribute(TARGET_ATTR);
    item = null;
    section = null;
    itemBar.style.display = "none";
    addBar.style.display = "none";
    sectionBar.style.display = "none";
  }

  const inUi = (target: EventTarget | null): boolean =>
    target instanceof Node && (itemBar.contains(target) || addBar.contains(target) || sectionBar.contains(target));

  const onMouseOver = (event: MouseEvent) => {
    if (!enabled) return;
    if (ctx.busy()) {
      hideBars();
      return;
    }
    const target = event.target;
    if (inUi(target)) {
      if (hideTimer) clearTimeout(hideTimer);
      hideTimer = null;
      return;
    }
    if (!(target instanceof Element) || target.closest(`[${UI_ATTR}]`)) return;
    hoverTarget = target;
    // Seit der letzten Anfrage nachgeladene Liste.
    const listed = checked ? target.closest<HTMLElement>(`[${ITEM_ATTR}][${LIST_ATTR}]`) : null;
    if (listed && !tools.has(listed)) ask();
    const nextItem = findItem(target);
    const nextSection = findSection(target);
    if (nextItem || nextSection) {
      if (hideTimer) clearTimeout(hideTimer);
      hideTimer = null;
    }
    if (nextItem) showItem(nextItem);
    else if (item && nextSection) {
      // Zeiger hat die Liste verlassen, steht aber weiter in einer Sektion.
      item.removeAttribute(TARGET_ATTR);
      item = null;
      itemBar.style.display = "none";
      addBar.style.display = "none";
    }
    if (nextSection) showSection(nextSection);
    if (!nextItem && !nextSection && (item || section) && !hideTimer) hideTimer = setTimeout(hideBars, HIDE_DELAY_MS);
  };

  const onFocusIn = (event: FocusEvent) => {
    if (!enabled || ctx.busy() || inUi(event.target) || !(event.target instanceof Element)) return;
    if (event.target.closest(`[${UI_ATTR}]`)) return;
    const nextItem = findItem(event.target);
    const nextSection = findSection(event.target);
    if (nextItem) showItem(nextItem);
    if (nextSection) showSection(nextSection);
  };

  const run = (command: string) => {
    if (command.startsWith("item") && item) {
      if (command === "item-up") moveItem(item, -1);
      else if (command === "item-down") moveItem(item, 1);
      else if (command === "item-duplicate") duplicateItem(item);
      else if (command === "item-remove") removeItem(item);
      else if (command === "item-add") addItem(item);
      if (item?.isConnected && !item.hasAttribute(REMOVED_ATTR)) showItem(item);
    } else if (command.startsWith("section") && section) {
      if (command === "section-up") moveSection(section, -1);
      else if (command === "section-down") moveSection(section, 1);
      else if (command === "section-toggle") toggleSection(section);
    }
  };

  const onBarClick = (event: MouseEvent) => {
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("[data-ek-git-structure]") : null;
    if (!button || button.disabled) return;
    event.preventDefault();
    event.stopPropagation();
    run(button.getAttribute("data-ek-git-structure") ?? "");
    // Die Schaltfläche kann jetzt gesperrt sein (Eintrag steht am Rand) – Fokus halten.
    if (button.disabled) (button.parentElement?.querySelector<HTMLButtonElement>("button:not(:disabled)") ?? button).focus();
  };

  /** Alle Struktur-Ziele der Seite in Dokumentreihenfolge (für die Tastatur-Navigation). */
  const targets = (): (ListTarget | SectionTarget)[] => {
    const found: (ListTarget | SectionTarget)[] = [];
    for (const container of Array.from(document.querySelectorAll<HTMLElement>(`[${SECTION_LIST_ATTR}]`))) {
      if (readContainer(container)) {
        for (const el of sectionSiblingsOf(container)) {
          if (!locked.has(sections.get(el)!.loc)) found.push({ kind: "section", el });
        }
      }
    }
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(`[${ITEM_ATTR}][${LIST_ATTR}]`))) {
      if (findItem(el) === el && (!checked || tools.get(el)?.size)) found.push({ kind: "item", el });
    }
    return found.sort((a, b) =>
      a.el === b.el ? 0 : a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    );
  };

  function sectionSiblingsOf(container: HTMLElement): HTMLElement[] {
    return Array.from(container.children).filter(
      (child): child is HTMLElement => child instanceof HTMLElement && sections.has(child),
    );
  }

  const focusTarget = (target: ListTarget | SectionTarget) => {
    hideBars();
    target.el.setAttribute(TARGET_ATTR, "");
    try {
      target.el.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
    } catch {
      // siehe flash()
    }
    if (target.kind === "item") {
      showItem(target.el);
      const owner = findSection(target.el);
      if (owner) showSection(owner);
    } else showSection(target.el);
    const bar = target.kind === "section" ? sectionBar : itemBar.querySelector("button:not(:disabled)") ? itemBar : addBar;
    bar.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  };

  /** Pfeiltasten in einer Leiste: links/rechts = Schaltflächen, hoch/runter = voriges/nächstes Ziel. */
  const onBarKeyDown = (event: KeyboardEvent) => {
    const bar = event.currentTarget as HTMLElement;
    const buttons = Array.from(bar.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      const next = buttons[(at + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length];
      next?.focus();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const current = bar === sectionBar ? section : item;
      const all = targets().filter((target) => (bar === sectionBar ? target.kind === "section" : target.kind === "item"));
      const index = all.findIndex((target) => target.el === current);
      const next = all[index + (event.key === "ArrowDown" ? 1 : -1)];
      if (next) focusTarget(next);
    } else if (event.key === "Escape") {
      event.preventDefault();
      hideBars();
      launcher.focus();
    } else return;
    event.stopPropagation();
  };

  const onLauncherClick = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const first = targets()[0];
    if (first) focusTarget(first);
    else ctx.notice(launcher, "This page has no lists or sections that can be arranged here", "nothing_to_arrange");
  };

  const onFocusOut = (event: FocusEvent) => {
    // Fokus verlässt die Leisten ganz (nicht per Zeiger bedient) → nach kurzer Zeit ausblenden.
    if (inUi(event.relatedTarget) || event.relatedTarget === launcher) return;
    if (!hideTimer) hideTimer = setTimeout(hideBars, HIDE_DELAY_MS);
  };

  const bars = [itemBar, addBar, sectionBar];
  for (const bar of bars) {
    bar.addEventListener("click", onBarClick);
    bar.addEventListener("keydown", onBarKeyDown);
    bar.addEventListener("focusout", onFocusOut);
    // Klick nimmt der Seite nicht den Fokus/die Auswahl weg.
    bar.addEventListener("mousedown", (event) => event.preventDefault());
  }
  launcher.addEventListener("click", onLauncherClick);
  document.addEventListener("mouseover", onMouseOver, true);
  document.addEventListener("focusin", onFocusIn, true);
  window.addEventListener("resize", reposition);

  const showLauncher = () => {
    launcher.style.display = !ctx.quiet() && targets().length > 0 ? "block" : "none";
  };

  const scan = () => {
    if (destroyed || !enabled) return;
    ask();
    showLauncher();
    for (const container of Array.from(document.querySelectorAll<HTMLElement>(`[${SECTION_LIST_ATTR}]`))) {
      if (!readContainer(container)) continue;
      for (const el of sectionSiblingsOf(container)) {
        if (el.getAttribute(HIDDEN_MARK_ATTR) !== "true" || !el.hasAttribute("hidden")) continue;
        if (hiddenState.has(el) || el.hasAttribute(GHOST_ATTR)) continue;
        // Blass anzeigen, damit „Show" erreichbar ist. Zeigt das CSS der Seite die
        // Sektion trotz `hidden` (z. B. `display:flex` per Klasse), bleibt sie wie
        // sie ist – der Griff nennt sie trotzdem „Hidden".
        el.setAttribute(GHOST_ATTR, "hidden");
      }
    }
  };

  /** Nimmt die Operation und alle späteren desselben Containers zurück (neueste zuerst). */
  const revert = (editId: string): Undo | null => {
    const record = undos.get(editId);
    if (!record) return null;
    const ids = Array.from(undos.keys());
    const chain = ids.slice(ids.indexOf(editId)).filter((id) => undos.get(id)!.container === record.container);
    for (const id of chain.reverse()) {
      const step = undos.get(id)!;
      undos.delete(id);
      try {
        step.undo();
      } catch {
        // Knoten inzwischen von der Seite ersetzt – es gibt nichts mehr zurückzunehmen
      }
    }
    if (!Array.from(undos.values()).some((other) => other.container === record.container)) {
      forget(record.container);
    } else own(record.container);
    if (item && (!item.isConnected || item.hasAttribute(REMOVED_ATTR))) hideBars();
    else {
      if (item) showItem(item);
      if (section) showSection(section);
    }
    return record;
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
      const possible = [index > 0 && "up", index < all.length - 1 && "down", info.host && (isHidden(el) ? "show" : "hide")];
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
    const move = can(el, "move");
    const possible = [
      move && index > 0 && "up",
      move && index < items.length - 1 && "down",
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
      if (kind === "section") {
        if (action === "up" || action === "down") moveSection(el, action === "up" ? -1 : 1);
        else toggleSection(el);
        return el;
      }
      if (action === "duplicate") return duplicateItem(el) ?? el;
      if (action === "add") return addItem(el) ?? el;
      if (action === "remove") removeItem(el);
      else moveItem(el, action === "up" ? -1 : 1);
      return action === "remove" ? null : el;
    },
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
      showLauncher();
      ctx.changed();
      if (ctx.busy() || item || !hoverTarget?.isConnected) return;
      const under = findItem(hoverTarget);
      if (under) showItem(under);
    },
    setEnabled(next, withCheck) {
      if (destroyed || (enabled === next && checked === withCheck)) return;
      enabled = next;
      checked = withCheck;
      if (next) scan();
      else {
        hideBars();
        launcher.style.display = "none";
      }
      ctx.changed();
    },
    revert: (editId) => revert(editId) !== null,
    lock(editId) {
      const record = revert(editId);
      if (!record) return false;
      locked.add(record.lockKey);
      hideBars();
      ctx.notice(record.el.isConnected ? record.el : record.container, "This part is managed by your developer and can't be rearranged here", "managed_by_developer");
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
    hide: hideBars,
    reposition,
    destroy() {
      destroyed = true;
      hideBars();
      document.removeEventListener("mouseover", onMouseOver, true);
      document.removeEventListener("focusin", onFocusIn, true);
      window.removeEventListener("resize", reposition);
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
      document.querySelectorAll(`[${TARGET_ATTR}]`).forEach((el) => el.removeAttribute(TARGET_ATTR));
      for (const bar of bars) bar.remove();
      launcher.remove();
    },
  };
}
