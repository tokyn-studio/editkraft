import { useEffect, useRef } from "react";
import type { Bridge, BridgeOptions } from "./bridge-core";
import { GIT_REGISTRY_KEY, GIT_SESSION_KEY, isGitHello } from "./git-hello";

/**
 * Der winzige, statisch gebundene Teil der Preview-Bridge. Er läuft auf JEDER
 * Seite der Kundenseite und tut für normale Besucher nichts: außerhalb eines
 * iframes kehrt er sofort zurück. Im iframe wartet er nur auf den Handshake
 * (`ek:git-hello`) einer erlaubten Studio-Origin – erst dann lädt er den Kern
 * (`bridge-core.tsx`: Editor, Toolbar, Sanitizer) per dynamischem `import()` nach.
 *
 * Deshalb darf diese Datei zur Laufzeit NICHTS Schweres importieren – weder
 * `./bridge-core` (nur als Typ) noch `@editkraft/schema`. `entry-size.test.ts`
 * hält das Budget fest.
 */

type Core = typeof import("./bridge-core");

let core: Core | null = null;
let loading: Promise<Core> | null = null;

/** Lädt den Kern (einmal pro Seiten-Load). Nach einem Fehler ist ein neuer Versuch möglich. */
export function loadBridgeCore(): Promise<Core> {
  loading ??= import("./bridge-core").then(
    (loaded) => (core = loaded),
    (error: unknown) => {
      loading = null;
      throw error;
    },
  );
  return loading;
}

/**
 * Hook hinter allen Einstiegen. Hängt nichts an, solange die Seite nicht in einem
 * iframe läuft UND eine erlaubte Studio-Origin den Handshake (`ek:git-hello`)
 * geschickt hat – für normale Besucher ist er wirkungslos.
 *
 * `pathname`: vom Router gelieferter Pfad (Next: `usePathname`). Einstiege ohne
 * Router-Anbindung lassen ihn weg und übergeben stattdessen `watchNavigation`.
 * Die Optionen werden beim Mount gelesen; spätere Änderungen wirken nicht.
 */
export function useEditkraftSourceBridge(
  studioOrigins: string | string[],
  options: BridgeOptions & { pathname?: string | null | undefined } = {},
): void {
  const { pathname } = options;
  const bridgeRef = useRef<Bridge | null>(null);
  const optionsRef = useRef<BridgeOptions>(options);
  optionsRef.current = options;
  const originsKey = (Array.isArray(studioOrigins) ? studioOrigins : [studioOrigins])
    .filter(Boolean)
    .join("\n");

  useEffect(() => {
    if (typeof window === "undefined" || window.parent === window) return;
    const origins = originsKey ? originsKey.split("\n") : [];
    if (origins.length === 0) return;
    const parent = window.parent;
    let unmounted = false;
    let pending = false;
    let bridge: Bridge | null = null;

    /** `hello` = Origin eines bereits empfangenen Handshakes (der Kern beantwortet ihn). */
    const start = (hello?: string) => {
      if (pending || bridge) return;
      const create = (loaded: Core) => {
        pending = false;
        if (unmounted || bridge) return;
        window.removeEventListener("message", onMessage);
        bridge = loaded.createBridge(
          origins,
          {
            unwrapImageSrc: (src, img) => optionsRef.current.unwrapImageSrc?.(src, img),
            watchNavigation: optionsRef.current.watchNavigation,
          },
          hello,
        );
        bridgeRef.current = bridge;
      };
      if (core) return create(core);
      pending = true;
      loadBridgeCore().then(create, () => {
        // Kern nicht ladbar (offline, Deploy-Wechsel): das Studio wiederholt sein
        // Hello – der nächste Handshake versucht es erneut.
        pending = false;
      });
    };

    function onMessage(event: MessageEvent) {
      if (event.source !== parent || !origins.includes(event.origin)) return;
      if (isGitHello(event.data)) start(event.origin);
    }
    window.addEventListener("message", onMessage);

    try {
      // Nach einem Full-Page-Reload im iframe ohne erneutes Hello weiterarbeiten:
      // der Kern liest die Origin selbst noch einmal und aktiviert still.
      const stored = window.sessionStorage.getItem(GIT_SESSION_KEY);
      if (stored && origins.includes(stored)) start();
    } catch {
      // Storage im Third-Party-iframe ggf. gesperrt – dann eben neuer Handshake
    }
    // Wieder eingehängt: das Studio kennt diese Seite schon und schickt kein Hello mehr.
    if ((window as { [GIT_REGISTRY_KEY]?: { ready: unknown } })[GIT_REGISTRY_KEY]?.ready) start();

    return () => {
      unmounted = true;
      window.removeEventListener("message", onMessage);
      bridge?.destroy();
      bridge = null;
      bridgeRef.current = null;
    };
  }, [originsKey]);

  useEffect(() => {
    if (pathname === undefined) return;
    bridgeRef.current?.navigated(pathname ?? window.location.pathname);
  }, [pathname]);
}
