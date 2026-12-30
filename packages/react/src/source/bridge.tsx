"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { createMessage, isAllowedOrigin, parseMessage, type EkMessage } from "@editkraft/schema";

/**
 * Preview-Bridge für den Git-Modus. Gegenstück zum Build-Loader
 * (`@editkraft/react/source/next`): macht `[data-ek-loc]`-Texte und Bilder im
 * Studio-iframe anklick- und editierbar und meldet Änderungen per postMessage.
 *
 * Bewusst getrennt von `preview.tsx` (Block-/Supabase-Modus) und ohne React-State:
 * die Bridge arbeitet rein auf dem gerenderten DOM der Kundenseite.
 */

const LOC_ATTR = "data-ek-loc";
// Container mit dangerouslySetInnerHTML (formatierter Text): sichtbar, aber noch nicht editierbar.
const RICH_ATTR = "data-ek-rich";
const CONTEXT_MAX = 80;
const HOVER_ATTR = "data-ek-git-hover";
const EDITING_ATTR = "data-ek-git-editing";
const UI_ATTR = "data-ek-git-ui";
const SESSION_KEY = "editkraft:git-studio-origin";
const ACCENT = "#2563eb";

// Elemente, in denen ein Klick eine eigene Aktion auslöst (Navigation, Submit …).
const INTERACTIVE = "a[href],button,summary,label,[role='button'],[role='link']";
// Nie als Text editierbar, auch wenn annotiert.
const NON_TEXT_TAGS = new Set(["OPTION", "TEXTAREA", "SELECT", "SCRIPT", "STYLE", "TITLE"]);

export interface EditkraftSourceBridgeProps {
  /** Erlaubte Studio-Origins (exakt, z. B. "https://studio.editkraft.com"). */
  studioOrigins: string | string[];
}

type Hit = { el: HTMLElement; kind: "text" | "image" | "rich" };

type SavedNode = { node: ChildNode; data: string | null };

type EditRecord =
  | { kind: "text"; el: HTMLElement; nodes: SavedNode[] }
  | {
      kind: "image";
      el: HTMLImageElement;
      src: string | null;
      srcset: string | null;
      sizes: string | null;
    };

/** Gerenderter Text eines Elements: `<br>` zählt als Leerraum, Whitespace wird
 *  zu einzelnen Leerzeichen zusammengezogen (innerText gibt es in jsdom nicht,
 *  und der Vergleich im Studio läuft ohnehin whitespace-normalisiert). */
function renderedText(el: Node): string {
  let out = "";
  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) out += (node as Text).data;
    else if (node.nodeType === Node.ELEMENT_NODE) {
      if ((node as Element).tagName === "BR") out += " ";
      else {
        out += " ";
        node.childNodes.forEach(visit);
        out += " ";
      }
    }
  };
  el.childNodes.forEach(visit);
  return out.replace(/\s+/g, " ").trim();
}

/** "Simple text": nur Textknoten und `<br>`, mit sichtbarem Text. */
function isSimpleText(el: HTMLElement): boolean {
  if (NON_TEXT_TAGS.has(el.tagName)) return false;
  let hasText = false;
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      if ((child as Text).data.trim() !== "") hasText = true;
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      if ((child as Element).tagName !== "BR") return false;
    }
  }
  return hasText;
}

/** Alle annotierten "simple text"-Elemente der Seite in Dokumentreihenfolge
 *  (ohne formatierte Container und ohne die Bridge-eigene UI). */
function simpleTextElements(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(`[${LOC_ATTR}]`)).filter(
    (el) => !el.hasAttribute(RICH_ATTR) && !el.closest(`[${UI_ATTR}]`) && isSimpleText(el),
  );
}

type Disambiguation = {
  occurrence: { index: number; total: number };
  context: { before: string | null; after: string | null };
};

/** Position des Elements unter gleichlautenden Texten plus Nachbartexte. Muss
 *  VOR der Textänderung laufen – danach passt der Originaltext nicht mehr. */
function disambiguate(el: HTMLElement, oldText: string): Disambiguation {
  const all = simpleTextElements();
  const same = all.filter((other) => other === el || renderedText(other) === oldText);
  // Vorfahren/Nachfahren des Elements zählen nicht als Nachbarn.
  const related = (other: HTMLElement) => other !== el && (other.contains(el) || el.contains(other));
  const neighbours = all.filter((other) => !related(other));
  const at = neighbours.indexOf(el);
  const text = (other: HTMLElement | undefined) =>
    other ? renderedText(other).slice(0, CONTEXT_MAX) : null;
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

/** `src`, wie es am ehesten im Quelltext steht: next/image-Optimizer-URLs werden
 *  auf ihr `url`-Argument zurückgeführt, sonst zählt das Attribut wie geschrieben. */
function sourceSrc(img: HTMLImageElement): string {
  const raw = img.getAttribute("src") ?? "";
  try {
    const url = new URL(raw, window.location.href);
    if (url.pathname.endsWith("/_next/image")) {
      const inner = url.searchParams.get("url");
      if (inner) return inner;
    }
  } catch {
    // unparsebare URL: Attributwert unverändert melden
  }
  return raw;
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

interface Bridge {
  navigated(pathname: string): void;
  destroy(): void;
}

function createBridge(origins: string[]): Bridge {
  const parent = window.parent;
  let studioOrigin: string | null = null;
  let lastPath = window.location.pathname;
  const edits = new Map<string, EditRecord>();
  let editing: ({ el: HTMLElement; nodes: SavedNode[]; oldText: string } & Disambiguation) | null = null;
  let hovered: HTMLElement | null = null;
  let styleEl: HTMLStyleElement | null = null;
  let pill: HTMLButtonElement | null = null;
  let pillTarget: Hit | null = null;
  let pillTimer: ReturnType<typeof setTimeout> | null = null;

  const post = (message: EkMessage) => {
    if (studioOrigin) parent.postMessage(message, studioOrigin);
  };

  // --- Treffer-Ermittlung ---------------------------------------------------

  const classify = (target: EventTarget | null): Hit | null => {
    if (!(target instanceof Element)) return null;
    if (target.closest(`[${UI_ATTR}]`)) return null;
    if (target instanceof HTMLImageElement) {
      return target.getAttribute("src") ? { el: target, kind: "image" } : null;
    }
    const el = target.closest(`[${LOC_ATTR}]`);
    if (!(el instanceof HTMLElement)) return null;
    // Formatierter Text: auffindbar machen, aber (noch) nicht inline editieren.
    if (el.hasAttribute(RICH_ATTR)) return { el, kind: "rich" };
    if (isSimpleText(el)) return { el, kind: "text" };
    return null;
  };

  const isInteractive = (el: Element) => el.closest(INTERACTIVE) !== null;

  // --- Hover + "Edit"-Pill ----------------------------------------------------

  const setHover = (hit: Hit | null) => {
    if (hovered && hovered !== hit?.el) hovered.removeAttribute(HOVER_ATTR);
    hovered = hit?.el ?? null;
    if (hit) {
      hit.el.setAttribute(HOVER_ATTR, hit.kind !== "rich" && isInteractive(hit.el) ? "link" : hit.kind);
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
    pillTarget = hit;
    const rect = hit.el.getBoundingClientRect();
    pill.textContent =
      hit.kind === "rich"
        ? "Formatted text — edit coming soon"
        : hit.kind === "text"
          ? "Edit text"
          : "Change image";
    // Der Hinweis für formatierten Text ist keine Aktion.
    pill.style.cursor = hit.kind === "rich" ? "default" : "pointer";
    pill.style.display = "block";
    pill.style.top = `${Math.max(0, rect.top - 24)}px`;
    pill.style.left = `${Math.max(0, rect.left)}px`;
  };

  const onMouseOver = (event: MouseEvent) => {
    if (editing) return;
    const target = event.target;
    if (pill && target instanceof Node && pill.contains(target)) {
      if (pillTimer) clearTimeout(pillTimer);
      pillTimer = null;
      return;
    }
    const hit = classify(target);
    setHover(hit);
    if (hit && (hit.kind === "rich" || isInteractive(hit.el))) showPill(hit);
    else if (pillTarget && !pillTimer) pillTimer = setTimeout(hidePill, 300);
  };

  const onScroll = () => hidePill();

  // --- Text-Edit -------------------------------------------------------------

  const finishEdit = (commit: boolean) => {
    const current = editing;
    if (!current) return;
    editing = null; // zuerst: blur() unten feuert sonst rekursiv
    const { el, nodes, oldText, occurrence, context } = current;
    el.removeEventListener("keydown", onEditKeyDown);
    el.removeEventListener("blur", onEditBlur);
    el.removeEventListener("paste", onEditPaste);
    el.removeAttribute("contenteditable");
    el.removeAttribute(EDITING_ATTR);
    const newText = renderedText(el);
    if (!commit || newText === oldText) {
      restore(el, nodes);
    } else {
      const editId = newEditId();
      edits.set(editId, { kind: "text", el, nodes });
      post(
        createMessage("ek:git-text-edit", {
          editId,
          loc: el.getAttribute(LOC_ATTR),
          pathname: window.location.pathname,
          oldText,
          newText,
          tag: el.tagName.toLowerCase(),
          occurrence,
          context,
        }),
      );
    }
    if (document.activeElement === el) el.blur();
  };

  function onEditKeyDown(event: KeyboardEvent) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      finishEdit(true);
    } else if (event.key === "Escape") {
      event.preventDefault();
      finishEdit(false);
    }
    // Tastatur-Shortcuts der Seite (z. B. "/" für Suche) nicht auslösen.
    event.stopPropagation();
  }

  function onEditBlur() {
    finishEdit(true);
  }

  // Fallback für Browser ohne contenteditable="plaintext-only": nur Text einfügen.
  function onEditPaste(event: ClipboardEvent) {
    const text = event.clipboardData?.getData("text/plain");
    if (text === undefined) return;
    event.preventDefault();
    document.execCommand?.("insertText", false, text.replace(/\s+/g, " "));
  }

  const startEdit = (el: HTMLElement) => {
    if (editing) finishEdit(true);
    setHover(null);
    hidePill();
    const oldText = renderedText(el);
    // Position/Nachbarn jetzt bestimmen – nach dem Tippen stimmt der Text nicht mehr.
    editing = { el, nodes: snapshot(el), oldText, ...disambiguate(el, oldText) };
    el.setAttribute("contenteditable", "plaintext-only");
    // Ältere Browser kennen "plaintext-only" nicht → normales contenteditable.
    if (el.isContentEditable === false) el.setAttribute("contenteditable", "true");
    el.setAttribute(EDITING_ATTR, "");
    el.addEventListener("keydown", onEditKeyDown);
    el.addEventListener("blur", onEditBlur);
    el.addEventListener("paste", onEditPaste);
    el.focus();

    // Gesamten Inhalt markieren: Tippen ersetzt den Text, statt ihn an der
    // Cursorposition einzufügen. Ein weiterer Klick setzt den Cursor wie gewohnt.
    try {
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(el);
        selection.removeAllRanges();
        selection.addRange(range);
      }
    } catch {
      // ohne Selection-API bleibt der Cursor am Anfang
    }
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
      createMessage("ek:git-image-pick", {
        editId,
        loc: img.getAttribute(LOC_ATTR),
        pathname: window.location.pathname,
        src: sourceSrc(img),
        alt: img.getAttribute("alt") ?? "",
      }),
    );
  };

  const begin = (hit: Hit) => {
    if (hit.kind === "text") startEdit(hit.el);
    else if (hit.kind === "image") pickImage(hit.el as HTMLImageElement);
    // "rich": bewusst keine Aktion und keine Nachricht
  };

  // --- Klick -----------------------------------------------------------------

  const onClick = (event: MouseEvent) => {
    const target = event.target;
    if (pill && pillTarget && target instanceof Node && pill.contains(target)) {
      event.preventDefault();
      event.stopPropagation();
      begin(pillTarget);
      return;
    }
    if (editing) {
      // Klick ins editierte Element (z. B. ein <a>): Cursor setzen, nicht navigieren.
      if (target instanceof Node && editing.el.contains(target)) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    const hit = classify(target);
    if (!hit) return;
    // Formatierter Text: nichts abfangen (Links darin funktionieren weiter), nichts melden.
    if (hit.kind === "rich") return;
    // Links/Buttons funktionieren normal weiter; bearbeiten per Pill oder Alt-Klick.
    if (isInteractive(hit.el) && !event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    begin(hit);
  };

  // --- Nachrichten vom Studio --------------------------------------------------

  const sendReady = () => {
    lastPath = window.location.pathname;
    post(
      createMessage("ek:git-ready", {
        pathname: lastPath,
        annotated: document.querySelectorAll(`[${LOC_ATTR}]`).length,
      }),
    );
  };

  const activate = (origin: string) => {
    const first = studioOrigin === null;
    studioOrigin = origin;
    if (first) {
      styleEl = document.createElement("style");
      styleEl.setAttribute(UI_ATTR, "");
      styleEl.textContent =
        `[${HOVER_ATTR}],[${EDITING_ATTR}]{outline:2px solid ${ACCENT}!important;outline-offset:2px!important}` +
        `[${HOVER_ATTR}="text"],[${EDITING_ATTR}]{cursor:text!important}` +
        `[${HOVER_ATTR}="image"]{cursor:pointer!important}`;
      document.head.appendChild(styleEl);

      pill = document.createElement("button");
      pill.type = "button";
      pill.setAttribute(UI_ATTR, "");
      pill.style.cssText =
        `display:none;position:fixed;z-index:2147483647;margin:0;padding:2px 8px;border:0;` +
        `border-radius:4px 4px 0 0;background:${ACCENT};color:#fff;font:500 12px/20px system-ui,sans-serif;` +
        `cursor:pointer;white-space:nowrap`;
      document.body.appendChild(pill);

      document.addEventListener("click", onClick, true);
      document.addEventListener("mouseover", onMouseOver, true);
      window.addEventListener("scroll", onScroll, true);
      try {
        // Nach einem Full-Page-Reload im iframe ohne erneutes Hello weiterarbeiten.
        window.sessionStorage.setItem(SESSION_KEY, origin);
      } catch {
        // Storage im Third-Party-iframe ggf. gesperrt – dann eben neuer Handshake
      }
    }
    sendReady();
  };

  const onMessage = (event: MessageEvent) => {
    if (event.source !== parent) return;
    if (!isAllowedOrigin(event.origin, origins)) return;
    const message = parseMessage(event.data);
    if (!message) return;

    if (message.type === "ek:git-hello") {
      activate(event.origin);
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
    } else if (message.type === "ek:git-revert") {
      const record = edits.get(message.editId);
      if (!record) return;
      edits.delete(message.editId);
      if (record.kind === "text") {
        if (editing?.el === record.el) finishEdit(false);
        restore(record.el, record.nodes);
      } else {
        setAttr(record.el, "srcset", record.srcset);
        setAttr(record.el, "sizes", record.sizes);
        setAttr(record.el, "src", record.src);
      }
    }
  };

  window.addEventListener("message", onMessage);

  try {
    const stored = window.sessionStorage.getItem(SESSION_KEY);
    if (stored && isAllowedOrigin(stored, origins)) activate(stored);
  } catch {
    // siehe oben
  }

  return {
    navigated(pathname) {
      if (!studioOrigin || pathname === lastPath) return;
      lastPath = pathname;
      hidePill();
      post(createMessage("ek:git-navigated", { pathname }));
    },
    destroy() {
      window.removeEventListener("message", onMessage);
      if (editing) finishEdit(false);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("mouseover", onMouseOver, true);
      window.removeEventListener("scroll", onScroll, true);
      if (pillTimer) clearTimeout(pillTimer);
      hovered?.removeAttribute(HOVER_ATTR);
      styleEl?.remove();
      pill?.remove();
      studioOrigin = null;
    },
  };
}

/**
 * Im Root-Layout der Kundenseite einbinden. Rendert nichts und hängt nichts an,
 * solange die Seite nicht in einem iframe läuft UND eine erlaubte Studio-Origin
 * den Handshake (`ek:git-hello`) geschickt hat – für normale Besucher ist die
 * Komponente wirkungslos.
 */
export function EditkraftSourceBridge({ studioOrigins }: EditkraftSourceBridgeProps): null {
  const pathname = usePathname();
  const bridgeRef = useRef<Bridge | null>(null);
  const originsKey = (Array.isArray(studioOrigins) ? studioOrigins : [studioOrigins])
    .filter(Boolean)
    .join("\n");

  useEffect(() => {
    if (typeof window === "undefined" || window.parent === window) return;
    const origins = originsKey ? originsKey.split("\n") : [];
    if (origins.length === 0) return;
    const bridge = createBridge(origins);
    bridgeRef.current = bridge;
    return () => {
      bridge.destroy();
      bridgeRef.current = null;
    };
  }, [originsKey]);

  useEffect(() => {
    bridgeRef.current?.navigated(pathname ?? window.location.pathname);
  }, [pathname]);

  return null;
}
