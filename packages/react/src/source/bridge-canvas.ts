import type {
  EkGitActionMessage,
  EkGitCanvasMessage,
  EkGitCanvasNode,
  EkGitCanvasRect,
  EkGitFormatMessage,
  EkGitMoveMessage,
  EkGitOutlineMessage,
  EkGitPreviewTextMessage,
  EkGitSelectionMessage,
  EkGitSelectMessage,
  EkGitSetPropertyMessage,
  EkGitSetTextMessage,
} from "@editkraft/schema";
import { CANVAS_ATTR, PREVIEW_ATTR, REVEAL_ATTR, show, type Structure } from "./bridge-structure";
import { createGitMessage, type GitSiteMessage } from "./git-protocol";

/**
 * Auswahl-Modell der Preview-Bridge (`ek:git-canvas`): das STUDIO zeichnet alle
 * Werkzeuge, die Seite nur Umrandungen. Diese Datei sagt dem Studio, was unter dem
 * Zeiger liegt, was ausgewählt ist, was damit geht – oder warum nicht – und wo es
 * liegt. Bearbeitet wird weiter im Kern (`bridge-core.tsx`) bzw. in
 * `bridge-structure.ts`; hier steht keine eigene Änderungs-Logik.
 *
 * Umrandungen als CSS `outline` am Element: sie bewegen sich beim Scrollen ohne
 * Verzug mit. Ein Overlay im Studio hinge 44–60 px hinterher – dessen Werkzeuge
 * blenden sich deshalb während `moving` aus.
 *
 * Teil des nachgeladenen Kerns, nie im statischen Bundle der Kundenseite.
 */

const SETTLE_MS = 120;
const MEASURE_MS = 100;
const REFRESH_MS = 150;
const MAX_LABEL = 80;
const MAX_TEXT = 10_000;
const MAX_URL = 2000;
const MAX_ANCESTORS = 12;
const MAX_SECTIONS = 100;
const MAX_HEADINGS = 200;
const MAX_ELEMENTS = 500;
const MAX_LINES = 100;
const MAX_NEARBY = 300;
const MAX_LOC = 500;
const MAX_SLOTS = 200;
/** Abstand der Einfügelinie, wo es keine Lücke gibt (Rand der Liste, Zeilenwechsel im Raster). */
const DROP_GAP = 4;
const MAX_GAP = 100;
const NON_SECTION = /^(SCRIPT|STYLE|TEMPLATE|LINK|META|NOSCRIPT)$/;
const FIELD = "input,textarea,select,[contenteditable]";

type Point = { x: number; y: number };
type StructureKind = "item" | "section";
/** `text`, `rich`, `image`: das kleinste Auswählbare. */
export type Leaf = { el: HTMLElement; kind: "text" | "rich" | "image"; locked: string | null };
type Found = { el: HTMLElement; kind: Leaf["kind"] | StructureKind; locked: string | null };
type Format = NonNullable<EkGitSelectionMessage["format"]>;
/** Laufende Sitzung. `format` nur bei formatiertem Text. */
export type Session = { el: HTMLElement; list: boolean; format: Format | null; dirty: boolean };

export type Property = EkGitSetPropertyMessage["prop"];

type PropertySource = NonNullable<NonNullable<EkGitCanvasNode["link"]>["source"]>;

export interface CanvasContext {
  /** Kennung der Bridge (`ek:git-ready`), Teil jeder id. */
  instance: string;
  post(message: GitSiteMessage): void;
  leaf(target: Element): Leaf | null;
  session(): Session | null;
  begin(leaf: Leaf, point?: Point): void;
  finish(commit: boolean): void;
  /** Liefert einen Code, wenn nichts geändert wurde. */
  setText(el: HTMLElement, text: string): string | null;
  /** Warum sich Linkziel bzw. Alt-Text von `el` nicht ändern lässt. */
  propertyLock(el: HTMLElement, prop: Property): string | null;
  /** Stelle im Quelltext, mit der das Studio vorab nachfragt; fehlt bei einer Sperre. */
  propertySource(el: HTMLElement, prop: Property): PropertySource | undefined;
  /** Liefert einen Code, wenn nichts geändert wurde. `target` = ausgewähltes Element. */
  setProperty(el: HTMLElement, prop: Property, value: string, target: string): string | null;
  format(command: EkGitFormatMessage["command"], value?: string): string | null;
  /** Zeigt einen Text nur an (`null` = wieder der eigene). Höchstens einer zugleich. */
  preview(el: HTMLElement | null, text: string | null): void;
  /** Element, das gerade eine Vorschau zeigt. */
  previewed(): HTMLElement | null;
  structure(): Structure | null;
  text(el: Node): string;
  src(img: HTMLImageElement): string;
  interactive: string;
  uiAttr: string;
  locAttr: string;
  editingAttr: string;
}

export interface Canvas {
  readonly on: boolean;
  /** Fokusverlust beendet die Sitzung gerade nicht (`hold`). */
  readonly held: boolean;
  configure(message: EkGitCanvasMessage): void;
  select(message: EkGitSelectMessage): void;
  action(message: EkGitActionMessage): void;
  move(message: EkGitMoveMessage): void;
  format(message: EkGitFormatMessage): void;
  setText(message: EkGitSetTextMessage): void;
  setProperty(message: EkGitSetPropertyMessage): void;
  preview(message: EkGitPreviewTextMessage): void;
  outline(): void;
  over(event: MouseEvent): void;
  click(event: MouseEvent): void;
  /** true = Taste verbraucht, nicht ans Studio weiterreichen. */
  key(event: KeyboardEvent): boolean;
  idOf(el: HTMLElement): string;
  /** Vor dem Fokussieren: der Fokusring der Seite stünde sonst neben unserer Umrandung. `null` = aufräumen. */
  calm(el: HTMLElement | null): void;
  /** Nach jeder Änderung (Sitzung, Struktur, Revert): Stand neu melden. */
  changed(message?: string): void;
  /** Struktur der Seite hat sich geändert: Gliederung bald neu melden. */
  refresh(): void;
  /** Navigation: Auswahl aufheben. */
  reset(): void;
  destroy(): void;
}

const clip = (text: string, max: number) => text.slice(0, max);

function rectOf(el: Element): EkGitCanvasRect {
  const { left, top, width, height } = el.getBoundingClientRect();
  return { x: left, y: top, w: width, h: height };
}

/** Kleinste Fläche um alle Rechtecke. */
function areaOf(rects: EkGitCanvasRect[]): EkGitCanvasRect {
  const x = Math.min(...rects.map((rect) => rect.x));
  const y = Math.min(...rects.map((rect) => rect.y));
  return { x, y, w: Math.max(...rects.map((rect) => rect.x + rect.w)) - x, h: Math.max(...rects.map((rect) => rect.y + rect.h)) - y };
}

/** Cursor (oder die Stelle, an der die Markierung endet). */
function caretOf(el: HTMLElement): EkGitCanvasRect | null {
  const { focusNode, focusOffset } = window.getSelection() ?? {};
  if (!focusNode || !el.contains(focusNode)) return null;
  const range = document.createRange();
  range.setStart(focusNode, focusOffset!);
  // Leere Zeile: der Browser nennt kein Rechteck – dann auch kein Cursor.
  const rect = range.getClientRects?.()[0];
  return rect ? { x: rect.left, y: rect.top, w: rect.width, h: rect.height } : null;
}

const FILE = /\.(pdf|zip|rar|7z|docx?|xlsx?|pptx?|csv|ics|vcf|epub|mp[34]|dmg|exe)$/i;

/** Warum ein Ziel im Editor nicht geöffnet wird: die Vorschau wäre weg. null = Seite dieser Site. `stay`: auch die nicht. */
function blocked(href: string, download: boolean, stay: boolean): string | null {
  try {
    const url = new URL(href, document.baseURI);
    if (url.protocol === "javascript:") return null;
    if (url.origin !== location.origin) return "leaves_site";
    if (download || FILE.test(url.pathname)) return "download_blocked";
    return stay && !(url.hash && url.pathname + url.search === location.pathname + location.search) ? "save_first" : null;
  } catch {
    return null;
  }
}

/** Dasselbe für den Link unter einem Klick, auch in SVG und Web-Komponenten. */
function blockedLink(event: Event, stay: boolean): string | null {
  const link = event.composedPath().find((node): node is Element => node instanceof Element && /^(a|area)$/.test(node.localName));
  const href = link?.getAttribute("href") ?? link?.getAttribute("xlink:href");
  if (!link || !href) return null;
  return /^_(top|parent)$/i.test(link.getAttribute("target") ?? "") ? "leaves_site" : blocked(href, link.hasAttribute("download"), stay);
}

/**
 * Pos1/Ende und Cmd+Pfeile: auf dem Mac (und in kurzen Texten) rollt der Browser damit
 * die Seite, der Cursor bleibt stehen. true = erledigt.
 */
function moveCaret(event: KeyboardEvent, host: HTMLElement | null): boolean {
  const selection = window.getSelection();
  const arrow = event.metaKey ? /^Arrow(.+)$/.exec(event.key)?.[1]?.toLowerCase() : undefined;
  const edge = event.key === "Home" ? "backward" : event.key === "End" ? "forward" : null;
  if (!host || !selection?.rangeCount || event.altKey || (!arrow && !edge)) return false;
  const vertical = arrow === "up" || arrow === "down";
  if (vertical || (edge && (event.metaKey || event.ctrlKey))) {
    const end = arrow === "down" || edge === "forward" ? host.childNodes.length : 0;
    if (event.shiftKey) selection.extend(host, end);
    else selection.collapse(host, end);
  } else if (typeof selection.modify === "function") selection.modify(event.shiftKey ? "extend" : "move", (arrow ?? edge)!, "lineboundary");
  else return false;
  return true;
}

/** `mod+alt+shift+k`. Alt ändert auf dem Mac das Zeichen – dann zählt die Taste; bei Satzzeichen steckt Shift schon im Zeichen. */
function comboOf(event: KeyboardEvent): string {
  const key = ((event.altKey && /^(?:Key|Digit)(.)$/.exec(event.code)?.[1]) || event.key).toLowerCase();
  return (event.metaKey || event.ctrlKey ? "mod+" : "") + (event.altKey ? "alt+" : "") + (event.shiftKey && /^([a-z0-9]|..+)$/.test(key) ? "shift+" : "") + key;
}

/** Textzeilen in einem Bereich: Stücke derselben Zeile (Link, Fettung) zusammengefasst. */
function linesOf(range: Range): EkGitCanvasRect[] {
  const lines: EkGitCanvasRect[] = [];
  if (typeof range.getClientRects !== "function") return lines; // z. B. jsdom
  for (const { left, top, width, height } of Array.from(range.getClientRects())) {
    if (width < 1 || height < 1) continue;
    const line = lines.find(
      (other) => Math.min(other.y + other.h, top + height) - Math.max(other.y, top) > Math.min(other.h, height) / 2,
    );
    if (!line) lines.push({ x: left, y: top, w: width, h: height });
    else {
      const right = Math.max(line.x + line.w, left + width);
      const bottom = Math.max(line.y + line.h, top + height);
      line.x = Math.min(line.x, left);
      line.y = Math.min(line.y, top);
      line.w = right - line.x;
      line.h = bottom - line.y;
    }
  }
  return lines;
}

const visible = ({ x, y, w, h }: EkGitCanvasRect) =>
  w > 0 && h > 0 && x + w > 0 && y + h > 0 && x < window.innerWidth && y < window.innerHeight;

/** Kürzel, die das Studio beantwortet. `undo`/`redo` in einer Sitzung gehören dem Browser. */
function shortcutOf(event: KeyboardEvent, session: Session | null): string | null {
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return null;
  const key = event.key.toLowerCase();
  if (key === "s" && !event.shiftKey) return "save";
  if (key === "e" && event.shiftKey) return "reveal";
  if (key === "k" && !event.shiftKey) return session?.format && !window.getSelection()?.isCollapsed ? "link" : "menu";
  if (session) return null;
  if (key === "z") return event.shiftKey ? "redo" : "undo";
  return key === "y" && !event.shiftKey ? "redo" : null;
}

/** Auch in einem (offenen) Shadow Root: `target` nennt dort nur dessen Wirt. */
const innermost = (event: Event): Element => {
  const [inner] = event.composedPath();
  return inner instanceof Element ? inner : document.documentElement;
};

export function createCanvas(ctx: CanvasContext): Canvas {
  // Mit der Kennung der Bridge: eine id von vor dem Neuladen trifft nie ein anderes Element.
  const ids = new WeakMap<HTMLElement, string>();
  const byId = new Map<string, HTMLElement>();
  let count = 0;
  let on = false;
  let editOn: EkGitCanvasMessage["editOn"];
  let reveal = false;
  let using = false;
  let stay = false;
  let keys: string[] = [];
  let marked: { id: string; el: HTMLElement }[] = [];
  /** Einfügelinie (`ek:git-move` mit `preview`). */
  let drop: HTMLElement | null = null;
  let look: EkGitCanvasMessage["outline"];
  /** Letzter Klick auf ein Element, relativ zu ihm: dort steht der Cursor, wenn »Edit« folgt. */
  let tap: { el: HTMLElement; x: number; y: number } | null = null;
  let calmed: { el: HTMLElement; value: string; priority: string } | null = null;
  /** Von uns fokussierbar gemacht. */
  let lent: HTMLElement | null = null;
  let style: HTMLStyleElement | null = null;
  let hover: Found | null = null;
  let selected: Found | null = null;
  let held = false;
  let composing = false;
  let touch = false;
  /** Eigener Klick (`open`) – läuft unverändert durch die Seite. */
  let opening = false;
  let lastSelection = "";
  let lastGeometry = "";
  let lastExtra = "";
  let lastShape = "";
  let measuredAt = 0;
  let pointer: MouseEvent | null = null;
  let rested = false;
  let moving = false;
  let frame: number | null = null;
  let settleTimer: ReturnType<typeof setTimeout> | null = null;
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;
  let inputTimer: ReturnType<typeof setTimeout> | null = null;
  let caretTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * `outer`: das Element als Eintrag/Sektion. Eigene id, denn es kann zugleich Text
   * sein (`<li>{name}</li>`) – beides muss sich auswählen lassen.
   */
  const idOf = (el: HTMLElement, outer = false): string => {
    let id = ids.get(el);
    if (!id) {
      id = `n${ctx.instance}-${++count}`;
      ids.set(el, id);
      byId.set(id, el);
      byId.set(`${id}s`, el);
    }
    return outer ? `${id}s` : id;
  };
  const isOuter = (kind: string): kind is StructureKind => kind === "item" || kind === "section";

  // --- Was ist das? ------------------------------------------------------------

  /** Ohne Annotation der Sektionen zählen die Kinder von `<main>`, sonst die äußersten `<section>`. */
  const sectionRoot = () =>
    document.querySelector("[data-ek-section-list]") ? "list" : document.querySelector("main") ? "main" : "tag";
  const isSection = (el: HTMLElement, root = sectionRoot()): boolean => {
    const parent = el.parentElement;
    if (!parent || NON_SECTION.test(el.tagName) || el.hasAttribute(ctx.uiAttr)) return false;
    if (root === "list") return parent.hasAttribute("data-ek-section-list");
    if (root === "main") return parent.localName === "main";
    return el.localName === "section" && !parent.closest("section");
  };
  const structureKind = (el: HTMLElement, root?: string): StructureKind | null =>
    el.hasAttribute("data-ek-item") && el.hasAttribute("data-ek-list")
      ? "item"
      : isSection(el, root as ReturnType<typeof sectionRoot>)
        ? "section"
        : null;

  /** Listeneinträge und Sektionen um `el` herum, innerster zuerst. */
  const around = (el: Element | null): { el: HTMLElement; kind: StructureKind }[] => {
    const found: { el: HTMLElement; kind: StructureKind }[] = [];
    const root = sectionRoot();
    for (let at = el; at; at = at.parentElement) {
      if (!(at instanceof HTMLElement)) continue;
      const kind = structureKind(at, root);
      if (kind) found.push({ el: at, kind });
    }
    return found;
  };

  const describe = (el: HTMLElement, kind: StructureKind): { tools: string[]; locked: string | null } =>
    ctx.structure()?.describe(el, kind) ?? { tools: [], locked: "not_enabled" };

  const find = (target: Element): Found | null => {
    const leaf = ctx.leaf(target);
    if (leaf) return leaf;
    const outer = around(target)[0];
    return outer ? { ...outer, locked: describe(outer.el, outer.kind).locked } : null;
  };

  /** Dieselbe Frage für ein bekanntes Element (Auswahl per id, Stand nach einer Änderung). */
  const refind = (el: HTMLElement, outer = false): Found | null => {
    if (!el.isConnected || el.closest("[data-ek-git-removed]")) return null;
    const leaf = outer ? null : ctx.leaf(el);
    if (leaf?.el === el) return leaf;
    const kind = structureKind(el);
    return kind && { el, kind, locked: describe(el, kind).locked };
  };

  const label = (el: HTMLElement, kind: string): string => {
    if (el instanceof HTMLImageElement) {
      const src = ctx.src(el);
      return clip(el.alt || (/^(data|blob):/i.test(src) ? "" : (src.split(/[?#]/)[0]!.split("/").pop() ?? "")), MAX_LABEL);
    }
    if (!isOuter(kind)) return clip(ctx.text(el), MAX_LABEL);
    const heading = el.querySelector("h1,h2,h3,h4,h5,h6");
    const name = (heading && ctx.text(heading)) || el.getAttribute("aria-label") || (kind === "section" ? el.id : "");
    if (name || kind === "section") return clip(name, MAX_LABEL);
    return clip(ctx.text(el.querySelector(`[${ctx.locAttr}]`) ?? el), MAX_LABEL);
  };

  /** Link/Button, den ein Klick auf das Element auslösen würde. */
  const control = (el: Element) => el.closest<HTMLElement>(ctx.interactive);

  const toolsOf = ({ el, kind, locked }: Found, session: Session | null): string[] => {
    if (isOuter(kind)) return describe(el, kind).tools;
    if (session?.el === el) {
      const format = ["bold", "italic", "link", ...(session.list ? ["list"] : []), "clear"];
      return ["done", "cancel", "hold", ...(session.format ? format : ["set_text"])];
    }
    const open = control(el) ? ["open"] : [];
    if (locked) return open;
    return [...(kind === "image" ? ["replace"] : kind === "rich" ? ["edit"] : ["edit", "set_text"]), ...open];
  };

  /** Der Link um das Element bzw. das Bild selbst. */
  const carrier = ({ el, kind }: Found, prop: Property): HTMLElement | null =>
    isOuter(kind) ? null : prop === "href" ? el.closest<HTMLElement>("a[href]") : el instanceof HTMLImageElement ? el : null;

  const siblings = ({ el, kind }: Found): HTMLElement[] =>
    isOuter(kind) ? (ctx.structure()?.siblings(el, kind) ?? []) : [];

  /** Der nächste Eintrag um einen Text oder ein Bild, mit dem etwas geht. */
  const hostOf = (found: Found | null): Found | null => {
    for (const outer of found && !isOuter(found.kind) ? around(found.el) : []) {
      if (outer.kind === "item" && describe(outer.el, "item").tools[0]) return { ...outer, locked: null };
    }
    return null;
  };

  const directionOf = ([a, b]: EkGitCanvasRect[]): "row" | "column" =>
    a && b && Math.abs(b.x - a.x) > Math.abs(b.y - a.y) ? "row" : "column";

  /** Gerenderte Farben; Hintergrund = der nächste, der nicht durchsichtig ist (Bilder zählen nicht). */
  const colorsOf = (el: HTMLElement) => {
    let background = "";
    for (let at: HTMLElement | null = el; at && /^(|transparent|rgba\(.*, 0\))$/.test(background); at = at.parentElement) background = getComputedStyle(at).backgroundColor;
    return { text: clip(getComputedStyle(el).color, 100), background: clip(background, 100) };
  };

  const node = (found: Found, full: boolean): EkGitCanvasNode => {
    const { el, kind, locked } = found;
    const leaf = !isOuter(kind);
    const link = carrier(found, "href");
    const text = full && leaf && kind !== "image" ? ctx.text(el) : null;
    const src = el instanceof HTMLImageElement ? ctx.src(el) : "";
    const loc = el.getAttribute(ctx.locAttr);
    const all = siblings(found);
    const index = all.indexOf(el);
    return {
      id: idOf(el, !leaf),
      kind,
      tag: clip(el.localName, 40),
      label: label(el, kind),
      rect: rectOf(el),
      ancestors: around(leaf ? el : el.parentElement)
        .slice(0, MAX_ANCESTORS)
        .map((outer) => ({ id: idOf(outer.el, true), kind: outer.kind, label: label(outer.el, outer.kind) })),
      tools: toolsOf(found, ctx.session()),
      locked,
      ...(loc && loc.length <= MAX_LOC ? { loc } : {}),
      ...(leaf ? {} : { direction: directionOf(all.slice(0, 2).map(rectOf)) }),
      ...(index >= 0 ? { index, count: all.length } : {}),
      ...(el.closest(`[${PREVIEW_ATTR}]`) ? { unsaved: true as const } : {}),
      ...(full ? { colors: colorsOf(el) } : {}),
      ...(text !== null && text.length <= MAX_TEXT ? { text } : {}),
      ...(link ? { link: { href: clip(link.getAttribute("href")!, MAX_URL), locked: ctx.propertyLock(link, "href"), source: full ? ctx.propertySource(link, "href") : undefined } } : {}),
      ...(el instanceof HTMLImageElement
        ? {
            image: {
              src: /^(data|blob):/i.test(src) ? "" : clip(src, MAX_URL),
              alt: clip(el.getAttribute("alt") ?? "", MAX_URL),
              altLocked: ctx.propertyLock(el, "alt"),
              source: full ? ctx.propertySource(el, "alt") : undefined,
            },
          }
        : {}),
    };
  };

  // --- Melden --------------------------------------------------------------------

  const paint = () => {
    const session = ctx.session();
    const looks = new Map<Element, string>();
    for (const { el } of marked) looks.set(el, "marked");
    if (hover) looks.set(hover.el, hover.locked ? "locked" : "hover");
    if (selected) looks.set(selected.el, drop ? "moving" : session?.el === selected.el ? "editing" : selected.locked ? "selectedLocked" : "selected");
    document.querySelectorAll(`[${CANVAS_ATTR}]`).forEach((el) => {
      if (!looks.has(el)) el.removeAttribute(CANVAS_ATTR);
    });
    for (const [el, look] of looks) if (el.getAttribute(CANVAS_ATTR) !== look) el.setAttribute(CANVAS_ATTR, look);
  };

  const push = (message?: string) => {
    if (!on) return;
    hover = hover && refind(hover.el, isOuter(hover.kind));
    selected = selected && refind(selected.el, isOuter(selected.kind));
    const session = ctx.session();
    // Die Seite hat das Element entfernt: übernehmen, was getippt ist.
    if (session && !session.el.isConnected) return ctx.finish(true);
    if (!session) held = false;
    paint();
    const editing = session !== null && session.el === selected?.el;
    const host = hostOf(selected);
    const next = createGitMessage("ek:git-selection", {
      // Liegt der Zeiger auf der Auswahl, genügt diese.
      hover: hover && hover.el !== selected?.el ? node(hover, false) : null,
      selected: selected && node(selected, true),
      ...(host ? { item: node(host, false) } : {}),
      editing,
      ...(editing ? { dirty: session.dirty } : {}),
      held,
      ...(ctx.previewed() ? { previewing: true } : {}),
      ...(using ? { using } : {}),
      ...(editing && session.format ? { format: session.format } : {}),
      ...(message ? { message } : {}),
    });
    const json = JSON.stringify(next);
    // Ein Hinweis gilt dem letzten Befehl – auch derselbe noch einmal.
    if (json !== lastSelection || message) ctx.post(next);
    lastSelection = json;
    lastGeometry = JSON.stringify([next.hover?.rect ?? null, next.selected?.rect ?? null, host && rectOf(host.el)]);
    watch();
    // Andere Auswahl oder anderer Umbruch: Zeilen und Nachbarn neu melden.
    const shape = selected ? JSON.stringify([next.selected!.id, next.selected!.text, next.selected!.index, next.selected!.count, next.previewing, next.item?.id, next.item?.index, next.item?.count]) : "";
    if (shape !== lastShape && selected && !moving) sendGeometry(true);
    lastShape = shape;
  };

  const layout = (found: Found) => {
    const { el, kind } = found;
    const slots = siblings(hostOf(found) ?? found).slice(0, MAX_SLOTS).map(rectOf);
    const leaf = !isOuter(kind);
    const range = document.createRange();
    range.selectNodeContents(el);
    const nearby: { kind: string; rect: EkGitCanvasRect }[] = [];
    const add = (name: string, rect: EkGitCanvasRect) => {
      if (nearby.length < MAX_NEARBY && visible(rect)) nearby.push({ kind: name, rect });
    };
    // Teile der Auswahl sind keine Nachbarn. Bei Eintrag/Sektion schon: deren Inhalt soll lesbar bleiben.
    const own = (other: Element) => leaf && (el.contains(other) || other.contains(el));
    for (const other of all(ctx.interactive)) if (!own(other)) add("control", rectOf(other));
    for (const other of all("img,video")) if (!own(other)) add("image", rectOf(other));
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text && nearby.length < MAX_NEARBY; text = walker.nextNode()) {
      const parent = text.parentElement;
      if (!parent || (text as Text).data.trim() === "" || (leaf && el.contains(parent)) || control(parent)) continue;
      if (parent.closest(`[${ctx.uiAttr}]`) || !visible(rectOf(parent))) continue;
      range.selectNodeContents(text);
      for (const line of linesOf(range)) add("text", line);
    }
    range.selectNodeContents(el);
    return { ...(leaf ? { lines: kind === "image" ? [rectOf(el)] : linesOf(range).slice(0, MAX_LINES) } : {}), nearby, ...(slots.length ? { list: { area: areaOf(slots), slots } } : {}) };
  };

  const sendGeometry = (force: boolean) => {
    const rects = {
      hover: hover && hover.el !== selected?.el ? rectOf(hover.el) : null,
      selected: selected && rectOf(selected.el),
    };
    const host = hostOf(selected);
    const item = host && rectOf(host.el);
    const session = ctx.session();
    const caret = session && caretOf(session.el);
    const extra = {
      ...(caret ? { caret } : {}),
      ...(marked.length ? { marked: marked.filter(({ el }) => el.isConnected).map(({ id, el }) => ({ id, rect: rectOf(el) })) } : {}),
    };
    const [json, more] = [JSON.stringify([rects.hover, rects.selected, item]), JSON.stringify(extra)];
    const moved = force || json !== lastGeometry;
    if (!moved && more === lastExtra) return;
    lastGeometry = json;
    lastExtra = more;
    // Nur der Cursor wandert: Zeilen und Nachbarn gelten weiter – sie neu zu messen kostet auf langen Seiten.
    ctx.post(
      createGitMessage("ek:git-geometry", { moving, viewport: { w: window.innerWidth, h: window.innerHeight }, ...rects, ...(item ? { item } : {}), ...extra, ...(moved && selected && !moving ? layout(selected) : {}) }),
    );
  };

  const idle = () => !hover && !selected && !marked.length;

  /** Solange etwas markiert ist: Verschiebungen ohne Scroll-Ereignis bemerken (Bild geladen, Akkordeon, Animation). */
  const watch = () => {
    if (frame !== null || idle()) return;
    frame = requestAnimationFrame((now) => {
      frame = null;
      if (!on) return;
      if ((hover && !hover.el.isConnected) || (selected && !selected.el.isConnected)) push();
      else if (!moving && now - measuredAt >= MEASURE_MS) {
        measuredAt = now;
        sendGeometry(false);
      }
      watch();
    });
  };

  const onMove = () => {
    if (idle()) return;
    if (!moving) {
      moving = true;
      sendGeometry(true);
    }
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      moving = false;
      sendGeometry(true);
    }, SETTLE_MS);
  };

  const endDrop = () => {
    drop?.remove();
    drop = null;
  };

  /** Linie dort, wo das Element landen würde – in Koordinaten des Dokuments, damit sie mitscrollt. */
  const showDrop = (found: Found, toIndex: number) => {
    const rects = siblings(found).map(rectOf);
    const from = siblings(found).indexOf(found.el);
    endDrop();
    if (toIndex === from) return paint();
    const to = rects[toIndex]!;
    const sign = toIndex < from ? -1 : 1;
    const next = rects[toIndex + sign];
    const row = directionOf(rects) === "row";
    const [start, size] = row ? (["x", "w"] as const) : (["y", "h"] as const);
    const edge = sign < 0 ? to[start] : to[start] + to[size];
    const gap = next ? ((sign < 0 ? next[start] + next[size] : next[start]) - edge) * sign : -1;
    const { width, style: line, color } = look?.drop ?? { width: 2, style: "solid", color: "#2563eb" };
    const at = edge + sign * (gap >= 0 && gap < MAX_GAP ? gap / 2 : DROP_GAP) - width / 2;
    drop = document.createElement("div");
    drop.setAttribute(ctx.uiAttr, "drop");
    drop.style.cssText = "position:absolute;top:0;left:0;margin:0;pointer-events:none;z-index:2147483647";
    document.documentElement.append(drop);
    const origin = rectOf(drop);
    drop.style.left = `${(row ? at : to.x) - origin.x}px`;
    drop.style.top = `${(row ? to.y : at) - origin.y}px`;
    drop.style[row ? "height" : "width"] = `${row ? to.h : to.w}px`;
    drop.style[row ? "borderLeft" : "borderTop"] = `${width}px ${line} ${color}`;
    paint();
  };

  const pick = (found: Found | null, message?: string) => {
    endDrop();
    if (found?.el !== selected?.el) {
      unlend();
      calm(null);
    }
    if (ctx.previewed() && ctx.previewed() !== found?.el) ctx.preview(null, null);
    selected = found;
    push(message);
  };

  // --- Gliederung ----------------------------------------------------------------

  const shown = (el: Element): boolean => {
    try {
      return el.checkVisibility?.() ?? true;
    } catch {
      return true;
    }
  };

  const all = (selector: string): HTMLElement[] =>
    Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(
      (el) => el instanceof HTMLElement && !el.closest(`[${ctx.uiAttr}],[data-ek-git-removed]`),
    );

  /** Alle Texte und Bilder in Seitenreihenfolge, auch gesperrte. */
  const allLeaves = (): Leaf[] =>
    all(`[${ctx.locAttr}],img`).flatMap((el) => {
      const leaf = ctx.leaf(el);
      return leaf?.el === el && shown(el) ? [leaf] : [];
    });

  const outline = () => {
    if (!on) return;
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = null;
    // Knoten, die die Seite ersetzt hat, nicht festhalten.
    for (const [id, el] of byId) if (!el.isConnected) byId.delete(id);
    const root = sectionRoot();
    const sections = all(root === "list" ? "[data-ek-section-list]>*" : root === "main" ? "main>*" : "section").filter((el) =>
      isSection(el, root),
    );
    const headings = all("h1,h2,h3,h4,h5,h6").filter((el) => shown(el) && ctx.text(el) !== "");
    const leaves = allLeaves();
    const sectionId = (el: Element) => {
      const section = around(el).find((outer) => outer.kind === "section");
      return section ? idOf(section.el, true) : null;
    };
    const shownNow = new Map<Element, string>(reveal ? leaves.map((leaf) => [leaf.el, leaf.locked ? "locked" : ""]) : []);
    document.querySelectorAll(`[${REVEAL_ATTR}]`).forEach((el) => {
      if (!shownNow.has(el)) el.removeAttribute(REVEAL_ATTR);
    });
    shownNow.forEach((value, el) => el.setAttribute(REVEAL_ATTR, value));
    const message: Omit<EkGitOutlineMessage, "channel" | "v" | "type"> = {
      pathname: clip(window.location.pathname, MAX_URL),
      sections: sections.slice(0, MAX_SECTIONS).map((el) => {
        const { tools, locked } = describe(el, "section");
        return {
          id: idOf(el, true),
          tag: clip(el.localName, 40),
          label: label(el, "section"),
          hidden: ctx.structure()?.hidden(el) ?? el.hidden,
          tools,
          locked: locked === "not_enabled" && !el.parentElement?.hasAttribute("data-ek-section-list") ? "managed_by_developer" : locked,
        };
      }),
      headings: headings.slice(0, MAX_HEADINGS).map((el) => ({
        id: idOf(el),
        level: Number(el.localName[1]),
        text: clip(ctx.text(el), MAX_LABEL),
        section: sectionId(el),
      })),
      elements: leaves.slice(0, MAX_ELEMENTS).map(({ el, kind, locked }) => ({
        id: idOf(el),
        kind,
        label: label(el, kind),
        section: sectionId(el),
        locked,
      })),
      truncated: sections.length > MAX_SECTIONS || headings.length > MAX_HEADINGS || leaves.length > MAX_ELEMENTS,
    };
    ctx.post(createGitMessage("ek:git-outline", message));
  };

  // --- Ereignisse der Seite --------------------------------------------------------

  const onPointerDown = (event: Event) => {
    touch = (event as PointerEvent).pointerType === "touch";
  };
  /** Ab jetzt zählt erst wieder ein bewegter Zeiger: rutscht etwas unter den alten Punkt, meldet der Browser auch das. */
  const rest = () => {
    rested = true;
    hover = null;
  };
  const onPointer = (event: Event) => {
    pointer = event as MouseEvent;
  };
  const onLeave = (event: Event) => {
    if (event.target !== document.documentElement) return;
    const had = hover;
    rest();
    if (had) push();
  };
  const onComposition = (event: Event) => {
    composing = event.type === "compositionstart";
  };
  /** Die Eingabe ist zurück im Text – ab jetzt zählt ein Fokusverlust wieder. */
  const onBack = (event: Event) => {
    if (!held || !(event.target instanceof Node) || !ctx.session()?.el.contains(event.target)) return;
    held = false;
    push();
  };
  const onInput = (event: Event) => {
    onBack(event);
    if (!inputTimer && ctx.session()) {
      inputTimer = setTimeout(() => {
        inputTimer = null;
        push();
      }, MEASURE_MS);
    }
  };
  const onSelectionChange = () => {
    const session = ctx.session();
    if (session?.format) push();
    if (session && !caretTimer) {
      caretTimer = setTimeout(() => {
        caretTimer = null;
        sendGeometry(false);
      }, MEASURE_MS);
    }
  };

  const block = (event: Event, code: string) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    push(code);
  };
  // Auch `onSubmit` der Seite bleibt aus: es würde die Anfrage selbst abschicken. `method="dialog"` schließt nur ein Fenster.
  const onSubmit = (event: Event) => {
    const form = event.target as Element;
    const method = (event as SubmitEvent).submitter?.getAttribute("formmethod") ?? form.getAttribute("method");
    if (on && method !== "dialog" && !form.closest(`[${ctx.uiAttr}]`)) block(event, "form_blocked");
  };
  /** `submit` verlässt eine Web-Komponente nicht: dort selbst zuhören, sobald jemand sie benutzt. */
  const guard = (event: Event) => {
    for (const node of event.composedPath()) if (node instanceof ShadowRoot) node.addEventListener("submit", onSubmit, true);
  };
  /** Wechsel durch den Code der Seite (`location.href = …`). Neuladen durch das Studio meldet der Browser hier nicht. */
  const onNavigate = (event: Event) => {
    const { destination, downloadRequest, formData } = event as Event & { destination: { url: string; sameDocument?: boolean }; downloadRequest: unknown; formData: unknown };
    // Im selben Dokument bleibt die Änderung offen; abgebrochen hätte der Router die Seite trotzdem schon getauscht.
    const code = blocked(destination.url, downloadRequest != null, stay && !destination.sameDocument) ?? (formData ? "form_blocked" : null);
    if (code && event.cancelable) block(event, code);
  };
  const nativeSubmit = HTMLFormElement.prototype.submit;
  const noSubmit = () => push("form_blocked");

  const listen = (add: boolean) => {
    const toggle = (target: EventTarget, type: string, listener: (event: Event) => void) =>
      add ? target.addEventListener(type, listener, true) : target.removeEventListener(type, listener, true);
    toggle(document, "pointerdown", onPointerDown);
    toggle(document, "mousemove", onPointer);
    toggle(document, "mouseleave", onLeave);
    toggle(document, "compositionstart", onComposition);
    toggle(document, "compositionend", onComposition);
    toggle(document, "focusin", onBack);
    toggle(document, "input", onInput);
    toggle(document, "selectionchange", onSelectionChange);
    toggle(window, "submit", onSubmit);
    const { navigation } = window as { navigation?: EventTarget };
    if (navigation) toggle(navigation, "navigate", onNavigate);
    // `form.submit()` löst kein Ereignis aus.
    const forms = HTMLFormElement.prototype;
    if (add) forms.submit = noSubmit;
    else if (forms.submit === noSubmit) forms.submit = nativeSubmit;
    toggle(window, "scroll", onMove);
    toggle(window, "resize", onMove);
  };

  const follow = (el: HTMLElement | null) => {
    opening = true;
    try {
      // Links in SVG kennen kein click().
      if (el?.click) el.click();
      else el?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    } finally {
      opening = false;
    }
  };

  const shortcut = (name: string, key?: string) => ctx.post(createGitMessage("ek:git-shortcut", { shortcut: name, ...(key ? { key } : {}) }));

  const calm = (el: HTMLElement | null) => {
    if (el === calmed?.el) return;
    if (calmed) {
      calmed.el.style.setProperty("box-shadow", calmed.value, calmed.priority);
      if (calmed.el.getAttribute("style") === "") calmed.el.removeAttribute("style");
    }
    calmed = null;
    if (!el) return;
    const { style: own } = el;
    calmed = { el, value: own.boxShadow, priority: own.getPropertyPriority("box-shadow") };
    // Der Schatten der Seite bleibt. Ist der Ring schon da, lässt sich beides nicht mehr trennen.
    own.setProperty("box-shadow", (!el.matches(":focus-visible") && getComputedStyle(el).boxShadow) || "none", "important");
  };

  const begin = (leaf: Leaf, point?: Point) => {
    unlend();
    // Der Fokus selbst rollt nichts; weggerollter Text kommt zurück.
    if (!visible(rectOf(leaf.el))) show(leaf.el, "nearest", true);
    ctx.begin(leaf, point);
    push();
  };

  const unlend = () => {
    lent?.removeAttribute("tabindex");
    lent = null;
  };

  /** Fokus auf das gewählte Element: Vorlesehilfen nennen es, Tab und Enter setzen dort an. */
  const focusOn = (el: HTMLElement) => {
    unlend();
    if (el.tabIndex < 0 && !el.hasAttribute("tabindex")) {
      lent = el;
      el.tabIndex = -1;
    }
    calm(el);
    el.focus({ preventScroll: true });
  };

  const runStructure = (el: HTMLElement, kind: StructureKind, action: string) => {
    if (!describe(el, kind).tools.includes(action)) return;
    rest();
    const next = ctx.structure()?.run(el, kind, action) ?? null;
    pick(next && refind(next, true));
    outline();
  };

  const stop = () => {
    if (on) ctx.preview(null, null);
    on = false;
    held = false;
    hover = null;
    selected = null;
    moving = false;
    composing = false;
    using = stay = false;
    marked = [];
    endDrop();
    unlend();
    calm(null);
    listen(false);
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    for (const timer of [settleTimer, refreshTimer, inputTimer, caretTimer]) if (timer) clearTimeout(timer);
    settleTimer = refreshTimer = inputTimer = caretTimer = null;
    style?.remove();
    style = null;
    for (const name of [CANVAS_ATTR, REVEAL_ATTR]) {
      document.querySelectorAll(`[${name}]`).forEach((el) => el.removeAttribute(name));
    }
  };

  const off = () => {
    if (!on) return;
    stop();
    lastSelection = lastShape = "";
    ctx.post(createGitMessage("ek:git-selection", { hover: null, selected: null, editing: false, held: false }));
  };

  const byKnownId = (id: string): Found | null => {
    const el = byId.get(id);
    return el ? refind(el, id.endsWith("s")) : null;
  };

  const focusSession = () => {
    held = false;
    // Der Fokus liegt im Studio: erst das Fenster, dann das Element – Auswahl und Undo bleiben erhalten.
    window.focus();
    const host = document.querySelector<HTMLElement>(`[${ctx.editingAttr}]`);
    host?.focus({ preventScroll: true });
  };

  return {
    get on() {
      return on;
    },
    get held() {
      return held;
    },
    configure(message) {
      if (!message.enabled) {
        off();
        return;
      }
      editOn = message.editOn;
      reveal = message.reveal ?? false;
      look = message.outline;
      keys = message.keys ?? [];
      marked = (message.marked ?? []).flatMap((id) => (byId.has(id) ? { id, el: byId.get(id)! } : []));
      if (!on) {
        on = true;
        listen(true);
        style = document.createElement("style");
        style.setAttribute(ctx.uiAttr, "");
        document.head.appendChild(style);
      }
      const css = (name: keyof NonNullable<typeof look>, width: number, line: string, color = "#2563eb", offset = 2) => {
        const own = look?.[name] ?? { width, style: line, color, offset };
        return `{outline:${own.width}px ${own.style} ${own.color}!important;outline-offset:${own.offset}px!important}`;
      };
      const state = (name: keyof NonNullable<typeof look>, width: number, line?: string, color?: string) =>
        `[${CANVAS_ATTR}="${name}"]${css(name, width, line ?? "solid", color)}`;
      style!.textContent =
        // Bei Icon + Text ist nur ein innerer Wrapper editierbar – umrandet wird das ganze Element.
        `[${ctx.editingAttr}]{outline:none!important;cursor:text!important}` +
        `[${REVEAL_ATTR}]${css("reveal", 1, "dashed")}` +
        `[${REVEAL_ATTR}="locked"]${css("revealLocked", 1, "dashed", "#6b7280")}` +
        state("marked", 1, "dotted") +
        state("hover", 1) +
        state("locked", 1, "dashed", "#6b7280") +
        state("selected", 2) +
        state("selectedLocked", 2, "dashed", "#6b7280") +
        state("editing", 2) +
        state("moving", 2, "dashed") +
        `[${CANVAS_ATTR}="moving"]{opacity:.5!important}`;
      using = message.use ?? false;
      stay = message.stay ?? false;
      if (using) {
        ctx.finish(true);
        hover = null;
        pick(null);
      } else push();
      watch();
      outline();
    },
    select({ id, scroll, focus }) {
      if (!on) return;
      const found = id === null ? null : byKnownId(id);
      const session = ctx.session();
      if (session && session.el !== found?.el) ctx.finish(true);
      pick(found, id !== null && !found ? "gone" : undefined);
      if (found && scroll) show(found.el, found.kind === "section" ? "start" : "center");
      if (found && focus && ctx.session()?.el !== found.el) {
        window.focus();
        focusOn(found.el);
      }
    },
    action({ id, action }) {
      if (!on) return;
      const found = byKnownId(id);
      if (!found) return push("gone");
      const session = ctx.session();
      const { el, kind } = found;
      if (action === "resume") {
        if (session?.el === el) focusSession();
        return push();
      }
      // Nur, was gerade angeboten wird: der Stand kann sich seit dem Klick im Studio geändert haben.
      if (!toolsOf(found, session).includes(action)) return push("not_available");
      ctx.preview(null, null);
      endDrop();
      if (session && session.el !== el) ctx.finish(true);
      if (action === "done" || action === "cancel") return ctx.finish(action === "done");
      if (action === "hold") {
        held = true;
        return push();
      }
      selected = found;
      if (action === "edit") window.focus();
      if (action === "edit" || action === "replace") {
        const { left, top } = el.getBoundingClientRect();
        return begin(found as Leaf, tap?.el === el ? { x: left + tap.x, y: top + tap.y } : undefined);
      }
      if (action === "open") {
        follow(control(el));
        return push();
      }
      runStructure(el, kind as StructureKind, action);
    },
    move({ id, toIndex, preview }) {
      if (!on) return;
      const found = byKnownId(id);
      if (!found) return push("gone");
      if (toIndex === null) {
        endDrop();
        return paint();
      }
      const { el, kind } = found;
      if (!toolsOf(found, null).includes("move") || toIndex >= siblings(found).length) return push("not_available");
      if (ctx.session()) ctx.finish(true);
      rest();
      if (preview) {
        if (selected?.el !== el) pick(found);
        return showDrop(found, toIndex);
      }
      ctx.structure()!.move(el, kind as StructureKind, toIndex);
      pick(refind(el, true));
      outline();
    },
    format({ command, value }) {
      if (!on || !ctx.session()?.format) return;
      if (composing) return push("composing");
      focusSession();
      push(ctx.format(command, value) ?? undefined);
    },
    setText({ id, text }) {
      if (!on) return;
      const found = byKnownId(id);
      if (!found) return push("gone");
      if (!toolsOf(found, ctx.session()).includes("set_text")) return push("not_available");
      if (composing) return push("composing");
      if (ctx.session()?.el === found.el) focusSession();
      push(ctx.setText(found.el, text) ?? undefined);
    },
    setProperty({ id, prop, value }) {
      if (!on) return;
      const found = byKnownId(id);
      if (!found) return push("gone");
      const el = carrier(found, prop);
      if (!el) return push("not_available");
      push(ctx.setProperty(el, prop, value, id) ?? undefined);
    },
    preview({ id, text }) {
      if (!on) return;
      const found = byKnownId(id);
      if (!found) return push("gone");
      // Nur, wo der Text danach auch übernommen werden könnte – und nicht über eine laufende Eingabe hinweg.
      if (ctx.session() || !toolsOf(found, null).includes("set_text")) return push("not_available");
      ctx.preview(found.el, text);
      push();
    },
    outline,
    over(event) {
      const { target } = event;
      // Nach einer Berührung schickt der Browser ein nachgeahmtes mouseover – das ist kein Hover.
      if (using || touch || ctx.session() || !(target instanceof Element)) return;
      if (rested && event.clientX === pointer?.clientX && event.clientY === pointer.clientY) return;
      rested = false;
      const next = target.closest(`[${ctx.uiAttr}]`) ? null : find(target);
      if (next?.el === hover?.el) return;
      hover = next;
      push();
    },
    click(event) {
      const target = event.target;
      const inner = innermost(event);
      if (!(target instanceof Element) || target.closest(`[${ctx.uiAttr}]`)) return;
      guard(event);
      const swallow = () => {
        event.preventDefault();
        event.stopPropagation();
      };
      /** Der Klick gehört der Seite – außer er führt aus ihr heraus. */
      const pass = () => {
        const code = blockedLink(event, stay);
        if (code) block(event, code);
      };
      if (opening || using) return pass();
      const session = ctx.session();
      const link = control(inner) ?? control(target);
      // Alt+Klick: diesen einen Klick bekommt die Seite (Akkordeon, Tab, Cookie-Banner). Nachgestellt,
      // denn ein echter Alt+Klick auf einen Link lädt dessen Ziel herunter.
      if (event.altKey) {
        swallow();
        if (session) ctx.finish(true);
        return follow(link ?? inner.closest<HTMLElement>(FIELD) ?? (target as HTMLElement));
      }
      // Cmd/Strg+Klick folgt dem Link – ein einfacher Klick setzt den Cursor.
      if ((event.metaKey || event.ctrlKey) && link) {
        swallow();
        if (session) ctx.finish(true);
        return follow(link);
      }
      if (session) {
        // Ins editierte Element (z. B. ein <a>): Cursor setzen, nicht navigieren.
        if (session.el.contains(target)) {
          onBack(event);
          return swallow();
        }
        ctx.finish(true);
      }
      const leaf = ctx.leaf(target);
      const active = link ?? inner.closest<HTMLElement>(FIELD) ?? target.closest<HTMLElement>(FIELD);
      // Menü, Akkordeon, Formular: funktioniert weiter; ein gesperrter Text darin nennt zusätzlich seinen Grund.
      // Ein Link mit gesperrtem Text nicht: die Seite wäre weg, bevor jemand den Grund liest.
      if (active && (!leaf || (leaf.locked && !active.matches("a[href]")))) {
        if (leaf) pick(leaf);
        return pass();
      }
      swallow();
      hover = null;
      const found = leaf ?? find(target);
      const { left, top } = (found?.el ?? document.body).getBoundingClientRect();
      tap = found && { el: found.el, x: event.clientX - left, y: event.clientY - top };
      const again = selected?.el === found?.el && selected?.kind === found?.kind;
      pick(found);
      const direct = editOn ? editOn === "click" : !touch;
      if (leaf && !leaf.locked && leaf.kind !== "image" && (again || direct)) {
        begin(leaf, { x: event.clientX, y: event.clientY });
      }
    },
    key(event) {
      const session = ctx.session();
      const target = event.target;
      const used = () => {
        event.preventDefault();
        event.stopPropagation();
        return true;
      };
      // In Feldern der Seite gehören alle Tasten der Seite – auch in Web-Komponenten, in die niemand hineinsieht.
      const inner = innermost(event);
      guard(event);
      if (!session && (inner.matches(FIELD) || inner.localName.includes("-"))) return false;
      const combo = comboOf(event);
      // Beim Tippen gehört dem Text alles ohne Cmd/Strg.
      if (keys.includes(combo) && (!session || combo.startsWith("mod+"))) {
        shortcut("key", combo);
        return used();
      }
      const name = shortcutOf(event, session);
      if (name) {
        // Das Studio nimmt gleich den Fokus (Linkfeld): die Sitzung bleibt offen.
        if (name === "link") held = true;
        push();
        shortcut(name);
        return used();
      }
      // Auch nicht ans Studio: Esc schließt hier den Dialog der Seite.
      if (using) return true;
      if (session && moveCaret(event, document.querySelector(`[${ctx.editingAttr}]`))) {
        onSelectionChange();
        return used();
      }
      const plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
      if (!selected && plain && !inner.hasAttribute("role")) {
        // Erst auswählen: ein Link des Menüs soll nicht unbemerkt in Bearbeitung gehen.
        const leaf = event.key === "Enter" && control(inner) ? ctx.leaf(inner) : null;
        const first = /^Arrow(Up|Down)$/.test(event.key) ? allLeaves().find((other) => !other.locked && visible(rectOf(other.el))) : leaf;
        if (first) {
          pick(first);
          focusOn(first.el);
          return used();
        }
      }
      if (!selected) return false;
      if (event.key === "Tab" && !event.shiftKey) {
        if (session) {
          held = true;
          push();
        }
        shortcut("tools");
        return used();
      }
      if (session || (event.metaKey || event.ctrlKey ? event.key.toLowerCase() !== "d" : false)) return false;
      const { el, kind } = selected;
      const structural = isOuter(kind);
      if (event.key === "Escape") {
        pick(null);
        return true;
      }
      const step = /^Arrow(Up|Left)$/.test(event.key) ? -1 : /^Arrow(Down|Right)$/.test(event.key) ? 1 : 0;
      if (structural && event.altKey && step) {
        runStructure(el, kind, step < 0 ? "up" : "down");
        return used();
      }
      if (kind === "item" && ((event.metaKey || event.ctrlKey) || /^(Delete|Backspace)$/.test(event.key))) {
        runStructure(el, kind, event.metaKey || event.ctrlKey ? "duplicate" : "remove");
        return used();
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return false;
      const go = (found: Found | null | undefined) => {
        if (!found) return used();
        pick(found);
        focusOn(found.el);
        show(found.el, "nearest", true);
        return used();
      };
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        const following = step < 0 ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
        const leaves = allLeaves().filter((leaf) => leaf.el !== el && el.compareDocumentPosition(leaf.el) & following);
        return go(step < 0 ? leaves.at(-1) : leaves[0]);
      }
      if (event.key !== "Enter" && event.key !== "F2") return false;
      // Gilt immer der Auswahl: kommt der Fokus per Tab aus dem Studio, liegt er auf dem ersten Link der Seite.
      if (event.shiftKey) {
        const outer = around(structural ? el.parentElement : el)[0];
        return go(outer && refind(outer.el, true));
      }
      if (structural) return go(allLeaves().find((leaf) => el.contains(leaf.el)));
      if (selected.locked || kind === "image") shortcut("tools");
      else {
        begin(selected as Leaf);
      }
      return used();
    },
    idOf,
    calm,
    changed: push,
    refresh() {
      if (!on) return;
      push();
      if (!refreshTimer) refreshTimer = setTimeout(outline, REFRESH_MS);
    },
    reset() {
      if (!on) return;
      hover = null;
      pick(null);
    },
    destroy: off,
  };
}
