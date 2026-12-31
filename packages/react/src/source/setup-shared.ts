import { parse, type ParserPlugin } from "@babel/parser";

/**
 * Gemeinsame Bausteine der Setup-Planer (`setup.ts` für Next, `setup-vite.ts` für
 * Vite): Ergebnis-Typen, Parser-Zugang und String-Splice-Helfer. Kein eigener
 * Paket-Einstieg – öffentlich ist nur, was `setup.ts` re-exportiert.
 */

export type SetupManualReason =
  /** Datei ist (für diesen Parser) nicht parsebar. */
  | "parse-error"
  /** Dateiendung, mit der wir nicht umgehen. */
  | "unsupported-file-type"
  /** Kein `export default <expr>` / `module.exports = <expr>` gefunden. */
  | "no-config-export"
  /** Default-Export ist eine Form, die wir nicht sicher wrappen (z. B. Deklaration). */
  | "unsupported-config-export"
  /** Kein `<body>`-Element im Layout. */
  | "no-body-element"
  /** Mehrere `<body>`-Elemente (z. B. in Verzweigungen). */
  | "multiple-body-elements"
  /** `<body />` ohne schließendes Tag. */
  | "self-closing-body"
  /** Der Name ist in der Datei schon anders belegt bzw. teilweise eingerichtet. */
  | "name-conflict"
  /** Vite: kein `plugins: [...]`-Array in der Config gefunden. */
  | "no-plugins-array"
  /** Vite: kein eindeutiger Wurzel-JSX-Baum (render-Aufruf / Default-Komponente). */
  | "no-render-root"
  /** Vite: mehrere mögliche Wurzeln (mehrere render-Aufrufe / return-Zweige). */
  | "multiple-render-roots"
  /** `studioOrigin` ist keine exakte http(s)-Origin. */
  | "invalid-studio-origin"
  /** Das Ergebnis ließ sich nicht fehlerfrei parsen – Änderung verworfen. */
  | "verification-failed";

export type SetupFileResult =
  | { status: "edited"; path: string; content: string }
  /** Bereits eingerichtet – `content` ist die unveränderte Eingabe. */
  | { status: "unchanged"; path: string; content: string }
  | {
      status: "manual";
      path: string;
      reason: SetupManualReason;
      /** Englische Anleitung für den Entwickler (PR-Text / Kommentar). */
      instructions: string;
    };

export type Node = {
  type: string;
  start: number;
  end: number;
  [key: string]: unknown;
};

export type Insert = { pos: number; text: string };

export function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && typeof (value as Node).type === "string";
}

export function walk(node: Node, visit: (node: Node) => void): void {
  visit(node);
  for (const key in node) {
    if (key === "loc" || key.endsWith("Comments")) continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) if (isNode(item)) walk(item, visit);
    } else if (isNode(value)) {
      walk(value, visit);
    }
  }
}

export function pluginsFor(filePath: string): ParserPlugin[] | null {
  if (/\.(tsx)$/.test(filePath)) return ["jsx", "typescript"];
  if (/\.(ts|mts|cts)$/.test(filePath)) return ["typescript"];
  if (/\.(js|jsx|mjs|cjs)$/.test(filePath)) return ["jsx"];
  return null;
}

/** Parst wie der Loader (`annotateSource`); `null` bei Syntaxfehler. */
export function parseProgram(code: string, plugins: ParserPlugin[]): Node | null {
  try {
    const file = parse(code, {
      sourceType: "module",
      plugins,
      allowReturnOutsideFunction: true,
      allowAwaitOutsideFunction: true,
    }) as unknown as { program: Node };
    return file.program;
  } catch {
    return null;
  }
}

export function applyInserts(code: string, inserts: Insert[]): string {
  // Von hinten nach vorn spleißen, damit frühere Offsets gültig bleiben.
  const sorted = [...inserts].sort((a, b) => b.pos - a.pos);
  let out = code;
  for (const { pos, text } of sorted) out = out.slice(0, pos) + text + out.slice(pos);
  return out;
}

export function eolOf(code: string): string {
  return code.includes("\r\n") ? "\r\n" : "\n";
}

/** Zitat- und Semikolon-Stil der Datei übernehmen (Default: doppelt, mit Semikolon). */
export function styleOf(code: string, body: Node[]): { quote: string; semi: string } {
  const imports = body.filter((node) => node.type === "ImportDeclaration");
  const sample = imports.at(-1);
  if (!sample) return { quote: /'[^'\n]*'/.test(code) && !/"[^"\n]*"/.test(code) ? "'" : '"', semi: ";" };
  const text = code.slice(sample.start, sample.end);
  const source = sample.source as Node;
  return {
    quote: code[source.start] === "'" ? "'" : '"',
    semi: text.trimEnd().endsWith(";") ? ";" : "",
  };
}

/** Position für eine neue Kopfzeile: hinter dem letzten Import (bzw. require),
 *  sonst hinter Direktiven ("use client"), sonst am Dateianfang – aber hinter
 *  Shebang und `// @ts-check`-Zeilen, die ganz oben stehen müssen. */
export function headInsert(code: string, program: Node, statement: string, after: Node | undefined): Insert {
  const eol = eolOf(code);
  if (after) return { pos: after.end, text: eol + statement };
  const directives = (program.directives as Node[] | undefined) ?? [];
  const lastDirective = directives.at(-1);
  if (lastDirective) return { pos: lastDirective.end, text: eol + statement };
  let pos = 0;
  const pinned = /^(?:#![^\n]*\n|[ \t]*\/\/[ \t]*@ts-(?:check|nocheck)[^\n]*\n|[ \t]*\r?\n)/;
  for (;;) {
    const match = pinned.exec(code.slice(pos));
    if (!match) break;
    pos += match[0].length;
  }
  return { pos, text: statement + eol + eol };
}

export function importsFrom(body: Node[], moduleName: string): boolean {
  return body.some(
    (node) => node.type === "ImportDeclaration" && (node.source as Node).value === moduleName,
  );
}

/** Kommt der Bezeichner irgendwo vor (Binding, Referenz oder JSX-Name)? */
export function mentions(program: Node, name: string): boolean {
  let found = false;
  walk(program, (node) => {
    if ((node.type === "Identifier" || node.type === "JSXIdentifier") && node.name === name) found = true;
  });
  return found;
}

const REASON_TEXT: Record<SetupManualReason, string> = {
  "parse-error": "the file could not be parsed",
  "unsupported-file-type": "the file type is not supported by the automatic setup",
  "no-config-export": "no `export default …` or `module.exports = …` was found",
  "unsupported-config-export": "the default export has a shape the automatic setup does not rewrite",
  "no-body-element": "no `<body>` element was found in this file",
  "multiple-body-elements": "more than one `<body>` element was found",
  "self-closing-body": "the `<body />` element is self-closing",
  "name-conflict": "the editkraft identifier is already used in this file in an unexpected way",
  "no-plugins-array": "no `plugins: [...]` array was found in the config object",
  "no-render-root": "no single root JSX tree (a `render(...)` call or the default-exported component) was found",
  "multiple-render-roots": "more than one possible root JSX tree was found",
  "invalid-studio-origin": "the Studio origin is not an exact http(s) origin",
  "verification-failed": "the automatic edit did not produce a file that parses cleanly",
};

export function manual(path: string, reason: SetupManualReason, snippet: string): SetupFileResult {
  return {
    status: "manual",
    path,
    reason,
    instructions: `Automatic setup skipped \`${path}\`: ${REASON_TEXT[reason]}. Please add this by hand:\n\n${snippet}`,
  };
}

export function isExactOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      url.origin === value &&
      // Keine Wildcards o. Ä.: die Bridge vergleicht Origins exakt.
      /^[a-z0-9.-]+$/.test(url.hostname)
    );
  } catch {
    return false;
  }
}

