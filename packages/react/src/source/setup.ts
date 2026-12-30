import { parse, type ParserPlugin } from "@babel/parser";

/**
 * Setup-Planer für den Git-Modus: berechnet die zwei Änderungen, die eine Site
 * braucht (Next-Config mit `withEditkraftSource` wrappen, `<EditkraftSourceBridge>`
 * ins Root-Layout), als reine Funktion über Quelltext-Strings. Kein Dateisystem,
 * kein Netzwerk – das Studio nutzt sie, um den Setup-Pull-Request zu erzeugen.
 *
 * Garantien:
 *  - idempotent: bereits eingerichtete Dateien kommen als "unchanged" zurück;
 *  - nie syntaktisch kaputte Ausgabe: jedes Ergebnis wird mit demselben Parser
 *    geprüft, den auch der Loader nutzt (@babel/parser); schlägt das fehl oder
 *    ist die Dateiform unbekannt, gibt es ein strukturiertes "manual"-Ergebnis;
 *  - minimal-invasiv: String-Splice, der restliche Quelltext bleibt byte-identisch.
 */

export const SETUP_CONFIG_MODULE = "@editkraft/react/source/next";
export const SETUP_BRIDGE_MODULE = "@editkraft/react/source";
const CONFIG_WRAPPER = "withEditkraftSource";
const BRIDGE_COMPONENT = "EditkraftSourceBridge";

export interface PlanSetupEditsInput {
  /** Inhalt der Next-Config. */
  nextConfigSource: string;
  /** Repo-Pfad der Next-Config (`next.config.ts|mjs|js|cjs|mts`) – bestimmt die Parser-Plugins. */
  nextConfigPath: string;
  /** Inhalt des Root-Layouts. */
  layoutSource: string;
  /** Repo-Pfad des Root-Layouts (`app/layout.tsx|jsx|js`). */
  layoutPath: string;
  /** Exakte Studio-Origin, z. B. `"https://studio.editkraft.com"`. */
  studioOrigin: string;
}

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

export interface SetupPlan {
  nextConfig: SetupFileResult;
  layout: SetupFileResult;
  /** `true`, wenn mindestens eine Datei von Hand angepasst werden muss. */
  manual: boolean;
}

type Node = {
  type: string;
  start: number;
  end: number;
  [key: string]: unknown;
};

type Insert = { pos: number; text: string };

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && typeof (value as Node).type === "string";
}

function walk(node: Node, visit: (node: Node) => void): void {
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

function pluginsFor(filePath: string): ParserPlugin[] | null {
  if (/\.(tsx)$/.test(filePath)) return ["jsx", "typescript"];
  if (/\.(ts|mts|cts)$/.test(filePath)) return ["typescript"];
  if (/\.(js|jsx|mjs|cjs)$/.test(filePath)) return ["jsx"];
  return null;
}

/** Parst wie der Loader (`annotateSource`); `null` bei Syntaxfehler. */
function parseProgram(code: string, plugins: ParserPlugin[]): Node | null {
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

function applyInserts(code: string, inserts: Insert[]): string {
  // Von hinten nach vorn spleißen, damit frühere Offsets gültig bleiben.
  const sorted = [...inserts].sort((a, b) => b.pos - a.pos);
  let out = code;
  for (const { pos, text } of sorted) out = out.slice(0, pos) + text + out.slice(pos);
  return out;
}

function eolOf(code: string): string {
  return code.includes("\r\n") ? "\r\n" : "\n";
}

/** Zitat- und Semikolon-Stil der Datei übernehmen (Default: doppelt, mit Semikolon). */
function styleOf(code: string, body: Node[]): { quote: string; semi: string } {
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
function headInsert(code: string, program: Node, statement: string, after: Node | undefined): Insert {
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

function importsFrom(body: Node[], moduleName: string): boolean {
  return body.some(
    (node) => node.type === "ImportDeclaration" && (node.source as Node).value === moduleName,
  );
}

function isRequireOf(node: Node | undefined, moduleName?: string): boolean {
  if (!node || node.type !== "CallExpression") return false;
  const callee = node.callee as Node;
  if (callee.type !== "Identifier" || callee.name !== "require") return false;
  if (moduleName === undefined) return true;
  const [arg] = node.arguments as Node[];
  return arg?.type === "StringLiteral" && arg.value === moduleName;
}

function containsRequire(node: Node | undefined): boolean {
  if (!node) return false;
  let found = false;
  walk(node, (inner) => {
    if (isRequireOf(inner)) found = true;
  });
  return found;
}

function requiresFrom(program: Node, moduleName: string): boolean {
  let found = false;
  walk(program, (node) => {
    if (isRequireOf(node, moduleName)) found = true;
  });
  return found;
}

/** Kommt der Bezeichner irgendwo vor (Binding, Referenz oder JSX-Name)? */
function mentions(program: Node, name: string): boolean {
  let found = false;
  walk(program, (node) => {
    if ((node.type === "Identifier" || node.type === "JSXIdentifier") && node.name === name) found = true;
  });
  return found;
}

const CONFIG_SNIPPET = [
  `import { ${CONFIG_WRAPPER} } from "${SETUP_CONFIG_MODULE}";`,
  "",
  `export default ${CONFIG_WRAPPER}(nextConfig); // wrap whatever you export today`,
].join("\n");

function layoutSnippet(studioOrigin: string): string {
  return [
    `import { ${BRIDGE_COMPONENT} } from "${SETUP_BRIDGE_MODULE}";`,
    "",
    `// inside <body>, after {children}:`,
    `<${BRIDGE_COMPONENT} studioOrigins={[${JSON.stringify(studioOrigin)}]} />`,
  ].join("\n");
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
  "invalid-studio-origin": "the Studio origin is not an exact http(s) origin",
  "verification-failed": "the automatic edit did not produce a file that parses cleanly",
};

function manual(path: string, reason: SetupManualReason, snippet: string): SetupFileResult {
  return {
    status: "manual",
    path,
    reason,
    instructions: `Automatic setup skipped \`${path}\`: ${REASON_TEXT[reason]}. Please add this by hand:\n\n${snippet}`,
  };
}

// Ausdrücke, die wir als Default-Export sicher in einen Funktionsaufruf wrappen.
const WRAPPABLE = new Set([
  "ObjectExpression",
  "Identifier",
  "CallExpression",
  "AwaitExpression",
  "ArrowFunctionExpression",
  "FunctionExpression",
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "MemberExpression",
]);

type ConfigState =
  | { kind: "done" }
  | { kind: "manual"; reason: SetupManualReason }
  | { kind: "edit"; inserts: Insert[] };

function inspectConfig(code: string, program: Node): ConfigState {
  const body = program.body as Node[];
  const hasEsmImport = importsFrom(body, SETUP_CONFIG_MODULE);
  const hasRequire = requiresFrom(program, SETUP_CONFIG_MODULE);

  if (hasEsmImport || hasRequire) {
    // Import vorhanden: nur "fertig", wenn der Wrapper auch aufgerufen wird.
    let called = false;
    walk(program, (node) => {
      if (node.type !== "CallExpression") return;
      const callee = node.callee as Node;
      if (callee.type === "Identifier" && callee.name === CONFIG_WRAPPER) called = true;
    });
    return called ? { kind: "done" } : { kind: "manual", reason: "name-conflict" };
  }
  if (mentions(program, CONFIG_WRAPPER)) return { kind: "manual", reason: "name-conflict" };

  const { quote, semi } = styleOf(code, body);

  const esmExport = body.find((node) => node.type === "ExportDefaultDeclaration");
  if (esmExport) {
    const expr = esmExport.declaration as Node;
    if (!WRAPPABLE.has(expr.type)) return { kind: "manual", reason: "unsupported-config-export" };
    const lastImport = body.filter((node) => node.type === "ImportDeclaration").at(-1);
    const statement = `import { ${CONFIG_WRAPPER} } from ${quote}${SETUP_CONFIG_MODULE}${quote}${semi}`;
    return {
      kind: "edit",
      inserts: [
        headInsert(code, program, statement, lastImport),
        { pos: expr.start, text: `${CONFIG_WRAPPER}(` },
        { pos: expr.end, text: ")" },
      ],
    };
  }

  // CommonJS: genau ein Top-Level `module.exports = <expr>`.
  const cjsExports = body.filter((node) => {
    if (node.type !== "ExpressionStatement") return false;
    const expr = node.expression as Node;
    if (expr.type !== "AssignmentExpression" || expr.operator !== "=") return false;
    const left = expr.left as Node;
    return (
      left.type === "MemberExpression" &&
      !left.computed &&
      (left.object as Node).type === "Identifier" &&
      (left.object as Node).name === "module" &&
      (left.property as Node).type === "Identifier" &&
      (left.property as Node).name === "exports"
    );
  });
  if (cjsExports.length === 1) {
    const right = (cjsExports[0]!.expression as Node).right as Node;
    if (!WRAPPABLE.has(right.type)) return { kind: "manual", reason: "unsupported-config-export" };
    // Hinter dem letzten Top-Level-`const x = require(...)` einfügen.
    const lastRequire = body
      .filter(
        (node) =>
          node.type === "VariableDeclaration" &&
          // auch `require("x")()` / `require("x").y`
          (node.declarations as Node[]).some((decl) => containsRequire(decl.init as Node | undefined)),
      )
      .filter((node) => node.end <= cjsExports[0]!.start)
      .at(-1);
    const statement = `const { ${CONFIG_WRAPPER} } = require(${quote}${SETUP_CONFIG_MODULE}${quote})${semi}`;
    return {
      kind: "edit",
      inserts: [
        headInsert(code, program, statement, lastRequire),
        { pos: right.start, text: `${CONFIG_WRAPPER}(` },
        { pos: right.end, text: ")" },
      ],
    };
  }

  return { kind: "manual", reason: "no-config-export" };
}

function planConfig(source: string, filePath: string): SetupFileResult {
  const plugins = /\.(ts|mts|cts|js|mjs|cjs)$/.test(filePath) ? pluginsFor(filePath) : null;
  if (!plugins) return manual(filePath, "unsupported-file-type", CONFIG_SNIPPET);
  const program = parseProgram(source, plugins);
  if (!program) return manual(filePath, "parse-error", CONFIG_SNIPPET);

  const state = inspectConfig(source, program);
  if (state.kind === "done") return { status: "unchanged", path: filePath, content: source };
  if (state.kind === "manual") return manual(filePath, state.reason, CONFIG_SNIPPET);

  const content = applyInserts(source, state.inserts);
  const verified = parseProgram(content, plugins);
  if (!verified || inspectConfig(content, verified).kind !== "done") {
    return manual(filePath, "verification-failed", CONFIG_SNIPPET);
  }
  return { status: "edited", path: filePath, content };
}

type LayoutState = ConfigState;

function inspectLayout(code: string, program: Node, studioOrigin: string): LayoutState {
  const body = program.body as Node[];
  let rendered = false;
  const bodies: Node[] = [];
  walk(program, (node) => {
    if (node.type !== "JSXElement") return;
    const name = (node.openingElement as Node).name as Node;
    if (name.type !== "JSXIdentifier") return;
    if (name.name === BRIDGE_COMPONENT) rendered = true;
    if (name.name === "body") bodies.push(node);
  });

  const imported = importsFrom(body, SETUP_BRIDGE_MODULE);
  if (imported && rendered) return { kind: "done" };
  if (imported || rendered || mentions(program, BRIDGE_COMPONENT)) {
    return { kind: "manual", reason: "name-conflict" };
  }

  if (bodies.length === 0) return { kind: "manual", reason: "no-body-element" };
  if (bodies.length > 1) return { kind: "manual", reason: "multiple-body-elements" };
  const closing = bodies[0]!.closingElement as Node | null;
  if (!closing) return { kind: "manual", reason: "self-closing-body" };

  const eol = eolOf(code);
  const { quote, semi } = styleOf(code, body);
  const lastImport = body.filter((node) => node.type === "ImportDeclaration").at(-1);
  const statement = `import { ${BRIDGE_COMPONENT} } from ${quote}${SETUP_BRIDGE_MODULE}${quote}${semi}`;
  const element = `<${BRIDGE_COMPONENT} studioOrigins={[${JSON.stringify(studioOrigin)}]} />`;

  // Steht `</body>` allein auf seiner Zeile, kommt die Bridge als eigene Zeile
  // davor (eine Stufe tiefer eingerückt); sonst direkt inline vor das Tag.
  const lineStart = code.lastIndexOf("\n", closing.start - 1) + 1;
  const leading = code.slice(lineStart, closing.start);
  const ownLine = /^[ \t]*$/.test(leading);
  const step = leading.includes("\t") ? "\t" : "  ";
  const bridgeInsert: Insert = ownLine
    ? { pos: lineStart, text: `${leading}${step}${element}${eol}` }
    : { pos: closing.start, text: element };

  return { kind: "edit", inserts: [headInsert(code, program, statement, lastImport), bridgeInsert] };
}

function isExactOrigin(value: string): boolean {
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

function planLayout(source: string, filePath: string, studioOrigin: string): SetupFileResult {
  const snippetOrigin = isExactOrigin(studioOrigin) ? studioOrigin : "https://studio.editkraft.com";
  const snippet = layoutSnippet(snippetOrigin);
  if (!isExactOrigin(studioOrigin)) return manual(filePath, "invalid-studio-origin", snippet);
  const plugins = /\.(tsx|jsx|js)$/.test(filePath) ? pluginsFor(filePath) : null;
  if (!plugins) return manual(filePath, "unsupported-file-type", snippet);
  const program = parseProgram(source, plugins);
  if (!program) return manual(filePath, "parse-error", snippet);

  const state = inspectLayout(source, program, studioOrigin);
  if (state.kind === "done") return { status: "unchanged", path: filePath, content: source };
  if (state.kind === "manual") return manual(filePath, state.reason, snippet);

  const content = applyInserts(source, state.inserts);
  const verified = parseProgram(content, plugins);
  if (!verified || inspectLayout(content, verified, studioOrigin).kind !== "done") {
    return manual(filePath, "verification-failed", snippet);
  }
  return { status: "edited", path: filePath, content };
}

/**
 * Plant die zwei Setup-Änderungen des Git-Modus. Reine Funktion; wirft nie für
 * unerwartete Dateiformen, sondern liefert pro Datei `edited`, `unchanged`
 * (bereits eingerichtet) oder `manual` (mit Grund und englischer Anleitung).
 */
export function planSetupEdits(input: PlanSetupEditsInput): SetupPlan {
  const nextConfig = planConfig(input.nextConfigSource, input.nextConfigPath);
  const layout = planLayout(input.layoutSource, input.layoutPath, input.studioOrigin);
  return {
    nextConfig,
    layout,
    manual: nextConfig.status === "manual" || layout.status === "manual",
  };
}
