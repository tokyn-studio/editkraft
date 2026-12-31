"use client";

import type { UnwrapImageSrc, WatchNavigation } from "./bridge-core";
import { useEditkraftSourceBridge } from "./bridge-entry";

/**
 * Routerunabhängiger Einstieg der Preview-Bridge (`@editkraft/react/source/client`)
 * für React-Sites ohne Next – z. B. Vite + react-router. Importiert nichts aus
 * `next/*`. Routenwechsel erkennt er über die History-API statt über einen Router.
 */

export type { UnwrapImageSrc } from "./bridge-core";

export interface EditkraftSourceBridgeProps {
  /** Erlaubte Studio-Origins (exakt, z. B. "https://studio.editkraft.com"). */
  studioOrigins: string | string[];
  /**
   * Optional: führt ein gerendertes Bild-`src` auf den Wert im Quelltext zurück,
   * falls die Site Bild-URLs umschreibt (Image-CDN, Optimizer). `null` = unverändert.
   */
  unwrapImageSrc?: UnwrapImageSrc;
}

type HistoryMethod = History["pushState"];

/**
 * Beobachtet Pfadänderungen ohne Router: `popstate` (Zurück/Vor) plus gepatchtes
 * `history.pushState`/`replaceState` (jede SPA-Navigation läuft darüber). Der
 * Patch wird beim Aufräumen zurückgenommen. Hat inzwischen jemand anderes die
 * Methoden überschrieben, lassen wir dessen Kette intakt und schalten nur
 * unseren Teil stumm.
 */
export const watchHistoryNavigation: WatchNavigation = (notify) => {
  let active = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  // Einen Task später melden (und mehrere Aufrufe zusammenfassen): Router rufen
  // pushState VOR dem Rendern der neuen Route auf. So ist das DOM in aller Regel
  // schon umgestellt, wenn das Studio auf die Meldung reagiert – analog zum
  // Next-Einstieg, der den Pfad erst nach dem Commit meldet.
  const safeNotify = () => {
    if (!active || timer !== null) return;
    timer = setTimeout(() => {
      timer = null;
      if (!active) return;
      try {
        notify();
      } catch {
        // die Navigation der Seite darf an der Bridge nie scheitern
      }
    }, 0);
  };

  const history = window.history;
  const patched: { name: "pushState" | "replaceState"; original: HistoryMethod; own: boolean; wrapper: HistoryMethod }[] = [];
  for (const name of ["pushState", "replaceState"] as const) {
    const original = history[name];
    // Eigenes Property (bereits von jemandem gepatcht) oder geerbt vom Prototyp?
    const own = Object.prototype.hasOwnProperty.call(history, name);
    const wrapper: HistoryMethod = function (this: History, ...args) {
      const result = original.apply(this, args);
      safeNotify();
      return result;
    };
    try {
      history[name] = wrapper;
      patched.push({ name, original, own, wrapper });
    } catch {
      // eingefrorenes history-Objekt: dann eben nur popstate
    }
  }
  window.addEventListener("popstate", safeNotify);

  return () => {
    active = false;
    if (timer !== null) clearTimeout(timer);
    timer = null;
    window.removeEventListener("popstate", safeNotify);
    for (const { name, original, own, wrapper } of patched) {
      if (history[name] !== wrapper) continue; // später von anderen gewrappt: Kette behalten
      try {
        if (own) history[name] = original;
        else delete (history as unknown as Record<string, unknown>)[name];
      } catch {
        // nicht zurücksetzbar: der stumme Wrapper bleibt, verhält sich wie das Original
      }
    }
  };
};

/**
 * Einmal im Wurzel-Komponentenbaum einbinden (z. B. neben `<App />` in
 * `src/main.tsx`). Rendert nichts und hängt nichts an, solange die Seite nicht in
 * einem iframe läuft UND eine erlaubte Studio-Origin den Handshake
 * (`ek:git-hello`) geschickt hat – erst dann wird auch die History-API gepatcht.
 */
export function EditkraftSourceBridge({
  studioOrigins,
  unwrapImageSrc,
}: EditkraftSourceBridgeProps): null {
  useEditkraftSourceBridge(studioOrigins, { unwrapImageSrc, watchNavigation: watchHistoryNavigation });
  return null;
}
