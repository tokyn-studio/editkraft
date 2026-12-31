"use client";

import { usePathname } from "next/navigation";
import type { UnwrapImageSrc } from "./bridge-core";
import { useEditkraftSourceBridge } from "./bridge-entry";

/**
 * Next-Einstieg der Preview-Bridge (`@editkraft/react/source`). Der Kern liegt in
 * `bridge-core.tsx` und wird erst im Studio-iframe nachgeladen (`bridge-entry.ts`);
 * hier kommen nur die zwei Next-Spezifika dazu: der Pfad aus
 * `usePathname` und das Zurückführen von `next/image`-Optimizer-URLs.
 *
 * Für Sites ohne Next (Vite + React …) gibt es `@editkraft/react/source/client`.
 */

export interface EditkraftSourceBridgeProps {
  /** Erlaubte Studio-Origins (exakt, z. B. "https://studio.editkraft.com"). */
  studioOrigins: string | string[];
}

/** next/image-Optimizer-URLs (`/_next/image?url=…`) auf ihr `url`-Argument zurückführen. */
export const unwrapNextImageSrc: UnwrapImageSrc = (src) => {
  try {
    const url = new URL(src, window.location.href);
    if (url.pathname.endsWith("/_next/image")) return url.searchParams.get("url");
  } catch {
    // unparsebare URL: Attributwert unverändert melden
  }
  return null;
};

/**
 * Im Root-Layout der Kundenseite einbinden. Rendert nichts und hängt nichts an,
 * solange die Seite nicht in einem iframe läuft UND eine erlaubte Studio-Origin
 * den Handshake (`ek:git-hello`) geschickt hat – für normale Besucher ist die
 * Komponente wirkungslos.
 */
export function EditkraftSourceBridge({ studioOrigins }: EditkraftSourceBridgeProps): null {
  const pathname = usePathname();
  useEditkraftSourceBridge(studioOrigins, { pathname, unwrapImageSrc: unwrapNextImageSrc });
  return null;
}
