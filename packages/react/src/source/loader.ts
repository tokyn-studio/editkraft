import path from "node:path";
import { annotateSource } from "./annotate";

/** Der Ausschnitt des webpack-/Turbopack-Loader-Kontexts, den wir nutzen. */
interface LoaderContext {
  resourcePath?: string;
  rootContext?: string;
  getOptions?: () => { root?: string } | undefined;
  callback?: (error: Error | null, code?: string, map?: unknown) => void;
}

/**
 * webpack-kompatibler Loader (läuft auch unter Turbopack via `turbopack.rules`):
 * annotiert `.tsx/.jsx` des Projekts mit `data-ek-loc`. Dateien in node_modules
 * oder außerhalb des Projekt-Roots bleiben unverändert.
 */
export default function editkraftSourceLoader(
  this: LoaderContext,
  code: string,
  map?: unknown,
): string | void {
  const done = (result: string): string | void => {
    if (this.callback) {
      this.callback(null, result, map);
      return;
    }
    return result;
  };

  const file = this.resourcePath;
  if (!file || /[\\/]node_modules[\\/]/.test(file)) return done(code);

  const root = this.getOptions?.()?.root ?? this.rootContext ?? process.cwd();
  const rel = path.relative(root, file).split(path.sep).join("/");
  if (rel === "" || rel.startsWith("../") || path.isAbsolute(rel)) return done(code);

  return done(annotateSource(code, rel));
}
