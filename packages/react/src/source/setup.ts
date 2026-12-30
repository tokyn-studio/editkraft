import {
  applyInserts,
  eolOf,
  headInsert,
  importsFrom,
  isExactOrigin,
  manual,
  mentions,
  parseProgram,
  pluginsFor,
  styleOf,
  walk,
  type Insert,
  type Node,
  type SetupFileResult,
  type SetupManualReason,
} from "./setup-shared";

export type { SetupFileResult, SetupManualReason } from "./setup-shared";
export {
  planViteSetupEdits,
  SETUP_VITE_BRIDGE_MODULE,
  SETUP_VITE_CONFIG_MODULE,
  type PlanViteSetupEditsInput,
  type ViteSetupPlan,
} from "./setup-vite";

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

export interface SetupPlan {
  nextConfig: SetupFileResult;
  layout: SetupFileResult;
  /** `true`, wenn mindestens eine Datei von Hand angepasst werden muss. */
  manual: boolean;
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
