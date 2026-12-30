import path from "node:path";
import MagicString from "magic-string";
import { isEditkraftSourceEnabled } from "./activation";
import { collectAnnotations } from "./annotate";

export { annotateSource, SOURCE_LOC_ATTR } from "./annotate";
export { isEditkraftSourceEnabled };

export interface EditkraftSourceViteOptions {
  /**
   * Verzeichnis, relativ zu dem `data-ek-loc`-Pfade geschrieben werden.
   * Default: der Vite-`root` (das Projektverzeichnis). In Monorepos, in denen die
   * App nicht im Repo-Root liegt, hier den Repo-Root angeben – dann passen die
   * Pfade zum Git-Tree. Relative Angaben beziehen sich auf den Vite-`root`.
   */
  root?: string;
  /** Überschreibt die ENV-Steuerung (siehe `isEditkraftSourceEnabled`). */
  enabled?: boolean;
}

/** Source-Map v3, wie sie Rollup/Vite aus `transform` annehmen. */
export interface EditkraftSourceMap {
  version: number;
  file?: string;
  sources: string[];
  sourcesContent?: (string | null)[];
  names: string[];
  mappings: string;
  toString(): string;
}

/**
 * Der Ausschnitt der Vite-/Rollup-Plugin-Schnittstelle, den wir bedienen. Bewusst
 * ohne Typ-Import aus `vite`: das Paket hat Vite nicht als Dependency, und das
 * Objekt ist strukturell einem `Plugin` zuweisbar.
 */
export interface EditkraftSourceVitePlugin {
  name: "editkraft:source";
  /** Vor dem React-Plugin, also auf dem Original-Quelltext. */
  enforce: "pre";
  configResolved(config: { root: string }): void;
  transform(code: string, id: string): { code: string; map: EditkraftSourceMap } | null;
}

/**
 * Vite-Plugin für den Git-Modus: annotiert `.tsx/.jsx` des Projekts mit
 * `data-ek-loc` (Dev-Server und Build). Aktiv auf Preview-Deployments von Vercel
 * und Netlify oder mit `EDITKRAFT_SOURCE=1`; `EDITKRAFT_SOURCE=0` schaltet ab.
 * Inaktiv fasst das Plugin keine Datei an – die Ausgabe bleibt exakt wie ohne.
 *
 * Die Entscheidung fällt einmal beim Aufruf (aus `process.env`, nicht aus
 * `.env`-Dateien: die lädt Vite erst später und nur für `import.meta.env`).
 */
export function editkraftSource(options: EditkraftSourceViteOptions = {}): EditkraftSourceVitePlugin {
  const enabled = options.enabled ?? isEditkraftSourceEnabled();
  let root = path.resolve(options.root ?? process.cwd());

  return {
    name: "editkraft:source",
    enforce: "pre",

    configResolved(config) {
      root = path.resolve(config.root, options.root ?? ".");
    },

    transform(code, id) {
      if (!enabled) return null;
      // Virtuelle Module (\0…) und Abfragen wie `?raw`/`?url` liefern keinen JSX-Quelltext.
      if (id.includes("\0")) return null;
      const queryAt = id.indexOf("?");
      const file = queryAt === -1 ? id : id.slice(0, queryAt);
      if (queryAt !== -1 && /[?&](raw|url|worker|sharedworker|inline)\b/.test(id.slice(queryAt))) return null;
      if (!/\.(tsx|jsx)$/.test(file)) return null;
      if (/[\\/]node_modules[\\/]/.test(file)) return null;

      const rel = path.relative(root, file).split(path.sep).join("/");
      if (rel === "" || rel.startsWith("../") || path.isAbsolute(rel)) return null;

      const inserts = collectAnnotations(code, rel);
      if (inserts.length === 0) return null;

      // Die Attribute stehen in derselben Zeile wie ihr Tag: Zeilennummern bleiben,
      // aber alle Spalten dahinter verschieben sich – deshalb eine echte Map statt
      // `map: null` (das hieße für Rollup „Positionen unverändert“).
      const out = new MagicString(code);
      for (const { pos, text } of inserts) out.appendLeft(pos, text);
      return {
        code: out.toString(),
        map: out.generateMap({ source: id, includeContent: false, hires: "boundary" }),
      };
    },
  };
}
