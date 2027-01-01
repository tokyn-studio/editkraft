import type {
  EkGitActionMessage,
  EkGitCanvasMessage,
  EkGitCanvasNode,
  EkGitCanvasRect,
  EkGitFormatMessage,
  EkGitOutlineMessage,
  EkGitPreviewTextMessage,
  EkGitSelectionMessage,
  EkGitSelectMessage,
  EkGitSetPropertyMessage,
  EkGitSetTextMessage,
} from "@editkraft/schema";
import { CANVAS_ATTR, REVEAL_ATTR, type Structure } from "./bridge-structure";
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
const NON_SECTION = /^(SCRIPT|STYLE|TEMPLATE|LINK|META|NOSCRIPT)$/;
const FIELD = "input,textarea,select,[contenteditable]";

type Point = { x: number; y: number };
type StructureKind = "item" | "section";
/** `text`, `rich`, `image`: das kleinste Auswählbare. */
export type Leaf = { el: HTMLElement; kind: "text" | "rich" | "image"; locked: string | null };
type Found = { el: HTMLElement; kind: Leaf["kind"] | StructureKind; locked: string | null };
type Format = NonNullable<EkGitSelectionMessage["format"]>;
/** Laufende Sitzung. `format` nur bei formatiertem Text. */
export type Session = { el: HTMLElement; list: boolean; format: Format | null };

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
  format(message: EkGitFormatMessage): void;
  setText(message: EkGitSetTextMessage): void;
  setProperty(message: EkGitSetPropertyMessage): void;
  preview(message: EkGitPreviewTextMessage): void;
  outline(): void;
  over(target: EventTarget | null): void;
  click(event: MouseEvent): void;
  /** true = Taste verbraucht, nicht ans Studio weiterreichen. */
  key(event: KeyboardEvent): boolean;
  idOf(el: HTMLElement): string;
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
  let lastShape = "";
  let measuredAt = 0;
  let moving = false;
  let frame: number | null = null;
  let settleTimer: ReturnType<typeof setTimeout> | null = null;
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;
  let inputTimer: ReturnType<typeof setTimeout> | null = null;

  const idOf = (el: HTMLElement): string => {
    let id = ids.get(el);
    if (!id) {
      id = `n${ctx.instance}-${++count}`;
      ids.set(el, id);
      byId.set(id, el);
    }
    return id;
  };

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
  const refind = (el: HTMLElement): Found | null => {
    if (!el.isConnected || el.closest("[data-ek-git-removed]")) return null;
    const leaf = ctx.leaf(el);
    if (leaf?.el === el) return leaf;
    const kind = structureKind(el);
    return kind && { el, kind, locked: describe(el, kind).locked };
  };

  const label = (el: HTMLElement, kind: string): string => {
    if (el instanceof HTMLImageElement) {
      const src = ctx.src(el);
      return clip(el.alt || (/^(data|blob):/i.test(src) ? "" : (src.split(/[?#]/)[0]!.split("/").pop() ?? "")), MAX_LABEL);
    }
    if (kind !== "item" && kind !== "section") return clip(ctx.text(el), MAX_LABEL);
    const heading = el.querySelector("h1,h2,h3,h4,h5,h6");
    const name = (heading && ctx.text(heading)) || el.getAttribute("aria-label") || (kind === "section" ? el.id : "");
    if (name || kind === "section") return clip(name, MAX_LABEL);
    return clip(ctx.text(el.querySelector(`[${ctx.locAttr}]`) ?? el), MAX_LABEL);
  };

  /** Link/Button, den ein Klick auf das Element auslösen würde. */
  const control = (el: Element) => el.closest<HTMLElement>(ctx.interactive);

  const toolsOf = ({ el, kind, locked }: Found, session: Session | null): string[] => {
    if (kind === "item" || kind === "section") return describe(el, kind).tools;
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
    kind === "item" || kind === "section" ? null : prop === "href" ? el.closest<HTMLElement>("a[href]") : el instanceof HTMLImageElement ? el : null;

  const directionOf = (el: HTMLElement): "row" | "column" => {
    const list = el.getAttribute("data-ek-list");
    const [a, b] = Array.from(el.parentElement?.children ?? []).filter((child) => child.getAttribute("data-ek-list") === list).map(rectOf);
    return a && b && Math.abs(b.x - a.x) > Math.abs(b.y - a.y) ? "row" : "column";
  };

  const node = (found: Found, full: boolean): EkGitCanvasNode => {
    const { el, kind, locked } = found;
    const leaf = kind !== "item" && kind !== "section";
    const link = carrier(found, "href");
    const text = full && leaf && kind !== "image" ? ctx.text(el) : null;
    const src = el instanceof HTMLImageElement ? ctx.src(el) : "";
    const loc = el.getAttribute(ctx.locAttr);
    return {
      id: idOf(el),
      kind,
      tag: clip(el.localName, 40),
      label: label(el, kind),
      rect: rectOf(el),
      ancestors: around(el.parentElement)
        .slice(0, MAX_ANCESTORS)
        .map((outer) => ({ id: idOf(outer.el), kind: outer.kind, label: label(outer.el, outer.kind) })),
      tools: toolsOf(found, ctx.session()),
      locked,
      ...(loc && loc.length <= MAX_LOC ? { loc } : {}),
      ...(kind === "item" ? { direction: directionOf(el) } : {}),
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
    if (hover) looks.set(hover.el, hover.locked ? "locked" : "hover");
    if (selected) looks.set(selected.el, session?.el === selected.el ? "editing" : "selected");
    document.querySelectorAll(`[${CANVAS_ATTR}]`).forEach((el) => {
      if (!looks.has(el)) el.removeAttribute(CANVAS_ATTR);
    });
    for (const [el, look] of looks) if (el.getAttribute(CANVAS_ATTR) !== look) el.setAttribute(CANVAS_ATTR, look);
  };

  const push = (message?: string) => {
    if (!on) return;
    hover = hover && refind(hover.el);
    selected = selected && refind(selected.el);
    const session = ctx.session();
    // Die Seite hat das Element entfernt: übernehmen, was getippt ist.
    if (session && !session.el.isConnected) return ctx.finish(true);
    if (!session) held = false;
    paint();
    const editing = session !== null && session.el === selected?.el;
    const next = createGitMessage("ek:git-selection", {
      // Liegt der Zeiger auf der Auswahl, genügt diese.
      hover: hover && hover.el !== selected?.el ? node(hover, false) : null,
      selected: selected && node(selected, true),
      editing,
      held,
      ...(ctx.previewed() ? { previewing: true } : {}),
      ...(editing && session.format ? { format: session.format } : {}),
      ...(message ? { message } : {}),
    });
    const json = JSON.stringify(next);
    // Ein Hinweis gilt dem letzten Befehl – auch derselbe noch einmal.
    if (json !== lastSelection || message) ctx.post(next);
    lastSelection = json;
    lastGeometry = JSON.stringify([next.hover?.rect ?? null, next.selected?.rect ?? null]);
    watch();
    // Andere Auswahl oder anderer Umbruch: Zeilen und Nachbarn neu melden.
    const shape = selected ? JSON.stringify([next.selected!.id, next.selected!.text, next.previewing]) : "";
    if (shape !== lastShape && selected && !moving) sendGeometry(true);
    lastShape = shape;
  };

  const layout = ({ el, kind }: Found) => {
    const leaf = kind !== "item" && kind !== "section";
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
    return { ...(leaf ? { lines: kind === "image" ? [rectOf(el)] : linesOf(range).slice(0, MAX_LINES) } : {}), nearby };
  };

  const sendGeometry = (force: boolean) => {
    const rects = {
      hover: hover && hover.el !== selected?.el ? rectOf(hover.el) : null,
      selected: selected && rectOf(selected.el),
    };
    const json = JSON.stringify([rects.hover, rects.selected]);
    if (!force && json === lastGeometry) return;
    lastGeometry = json;
    ctx.post(
      createGitMessage("ek:git-geometry", { moving, viewport: { w: window.innerWidth, h: window.innerHeight }, ...rects, ...(selected && !moving ? layout(selected) : {}) }),
    );
  };

  /** Solange etwas markiert ist: Verschiebungen ohne Scroll-Ereignis bemerken (Bild geladen, Akkordeon, Animation). */
  const watch = () => {
    if (frame !== null || (!hover && !selected)) return;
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
    if (!hover && !selected) return;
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

  const pick = (found: Found | null, message?: string) => {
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
      return section ? idOf(section.el) : null;
    };
    const editable = new Set<Element>(reveal ? leaves.filter((leaf) => !leaf.locked).map((leaf) => leaf.el) : []);
    document.querySelectorAll(`[${REVEAL_ATTR}]`).forEach((el) => {
      if (!editable.has(el)) el.removeAttribute(REVEAL_ATTR);
    });
    editable.forEach((el) => el.setAttribute(REVEAL_ATTR, ""));
    const message: Omit<EkGitOutlineMessage, "channel" | "v" | "type"> = {
      pathname: clip(window.location.pathname, MAX_URL),
      sections: sections.slice(0, MAX_SECTIONS).map((el) => {
        const { tools, locked } = describe(el, "section");
        return {
          id: idOf(el),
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
  const onLeave = (event: Event) => {
    if (event.target !== document.documentElement || !hover) return;
    hover = null;
    push();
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
    if (ctx.session()?.format) push();
  };

  const listen = (add: boolean) => {
    const toggle = (target: EventTarget, type: string, listener: (event: Event) => void) =>
      add ? target.addEventListener(type, listener, true) : target.removeEventListener(type, listener, true);
    toggle(document, "pointerdown", onPointerDown);
    toggle(document, "mouseleave", onLeave);
    toggle(document, "compositionstart", onComposition);
    toggle(document, "compositionend", onComposition);
    toggle(document, "focusin", onBack);
    toggle(document, "input", onInput);
    toggle(document, "selectionchange", onSelectionChange);
    toggle(window, "scroll", onMove);
    toggle(window, "resize", onMove);
  };

  const follow = (el: HTMLElement | null) => {
    opening = true;
    try {
      el?.click();
    } finally {
      opening = false;
    }
  };

  const shortcut = (name: string) => ctx.post(createGitMessage("ek:git-shortcut", { shortcut: name }));

  const runStructure = (el: HTMLElement, kind: StructureKind, action: string) => {
    if (!describe(el, kind).tools.includes(action)) return;
    const next = ctx.structure()?.run(el, kind, action) ?? null;
    pick(next && refind(next));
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
    listen(false);
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    for (const timer of [settleTimer, refreshTimer, inputTimer]) if (timer) clearTimeout(timer);
    settleTimer = refreshTimer = inputTimer = null;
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
    return el ? refind(el) : null;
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
      if (!on) {
        on = true;
        listen(true);
        style = document.createElement("style");
        style.setAttribute(ctx.uiAttr, "");
        document.head.appendChild(style);
      }
      const look = (name: keyof NonNullable<EkGitCanvasMessage["outline"]>, width: number, line: string, color = "#2563eb", offset = 2) => {
        const own = message.outline?.[name];
        const css = own ?? { width, style: line, color, offset };
        return `{outline:${css.width}px ${css.style} ${css.color}!important;outline-offset:${css.offset}px!important}`;
      };
      style!.textContent =
        // Bei Icon + Text ist nur ein innerer Wrapper editierbar – umrandet wird das ganze Element.
        `[${ctx.editingAttr}]{outline:none!important;cursor:text!important}` +
        `[${REVEAL_ATTR}]${look("reveal", 1, "dashed")}` +
        `[${CANVAS_ATTR}="hover"]${look("hover", 1, "solid")}` +
        `[${CANVAS_ATTR}="locked"]${look("locked", 1, "dashed", "#6b7280")}` +
        `[${CANVAS_ATTR}="selected"]${look("selected", 2, "solid")}` +
        `[${CANVAS_ATTR}="editing"]${look("editing", 2, "solid")}`;
      push();
      outline();
    },
    select({ id, scroll }) {
      if (!on) return;
      const found = id === null ? null : byKnownId(id);
      const session = ctx.session();
      if (session && session.el !== found?.el) ctx.finish(true);
      pick(found, id !== null && !found ? "gone" : undefined);
      if (found && scroll) {
        let smooth = false;
        try {
          smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        } catch {
          // ohne matchMedia springt die Ansicht
        }
        found.el.scrollIntoView({ block: found.kind === "section" ? "start" : "center", behavior: smooth ? "smooth" : "auto" });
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
      if (session && session.el !== el) ctx.finish(true);
      if (action === "done" || action === "cancel") return ctx.finish(action === "done");
      if (action === "hold") {
        held = true;
        return push();
      }
      selected = found;
      if (action === "edit") window.focus();
      if (action === "edit" || action === "replace") {
        ctx.begin(found as Leaf);
        return push();
      }
      if (action === "open") {
        follow(control(el));
        return push();
      }
      runStructure(el, kind as StructureKind, action);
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
    over(target) {
      // Nach einer Berührung schickt der Browser ein nachgeahmtes mouseover – das ist kein Hover.
      if (touch || ctx.session() || !(target instanceof Element)) return;
      const next = target.closest(`[${ctx.uiAttr}]`) ? null : find(target);
      if (next?.el === hover?.el) return;
      hover = next;
      push();
    },
    click(event) {
      const target = event.target;
      const inner = innermost(event);
      if (opening || !(target instanceof Element) || target.closest(`[${ctx.uiAttr}]`)) return;
      const swallow = () => {
        event.preventDefault();
        event.stopPropagation();
      };
      const session = ctx.session();
      const link = control(inner) ?? control(target);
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
        return;
      }
      swallow();
      hover = null;
      const found = leaf ?? find(target);
      const again = selected !== null && selected.el === found?.el;
      pick(found);
      const direct = editOn ? editOn === "click" : !touch;
      if (leaf && !leaf.locked && leaf.kind !== "image" && (again || event.altKey || direct)) {
        ctx.begin(leaf, { x: event.clientX, y: event.clientY });
        push();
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
      if (!session && (inner.matches(FIELD) || inner.localName.includes("-"))) return false;
      const name = shortcutOf(event, session);
      if (name) {
        // Das Studio nimmt gleich den Fokus (Linkfeld): die Sitzung bleibt offen.
        if (name === "link") held = true;
        push();
        shortcut(name);
        return used();
      }
      if (event.metaKey || event.ctrlKey ? event.key.toLowerCase() !== "d" : false) return false;
      if (!selected) return false;
      if (event.key === "Tab" && !event.shiftKey) {
        if (session) {
          held = true;
          push();
        }
        shortcut("tools");
        return used();
      }
      if (session) return false;
      const { el, kind } = selected;
      const structural = kind === "item" || kind === "section";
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
        found.el.scrollIntoView({ block: "nearest" });
        return used();
      };
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        const following = step < 0 ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
        const leaves = allLeaves().filter((leaf) => leaf.el !== el && el.compareDocumentPosition(leaf.el) & following);
        return go(step < 0 ? leaves.at(-1) : leaves[0]);
      }
      if (event.key !== "Enter" && event.key !== "F2") return false;
      // Enter auf einem anderen fokussierten Link gehört der Seite.
      if (target !== document.body && target !== document.documentElement && !(target instanceof Node && (el.contains(target) || target.contains(el)))) return false;
      if (event.shiftKey) {
        const outer = around(el.parentElement)[0];
        return go(outer && refind(outer.el));
      }
      if (structural) return go(allLeaves().find((leaf) => el.contains(leaf.el)));
      if (selected.locked || kind === "image") shortcut("tools");
      else {
        ctx.begin(selected as Leaf);
        push();
      }
      return used();
    },
    idOf,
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
