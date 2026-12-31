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

/**
 * Setup-Planer für Vite + React: berechnet die zwei Änderungen, die eine Site
 * braucht (`editkraftSource()` ins `plugins`-Array der Vite-Config,
 * `<EditkraftSourceBridge>` in den Wurzel-JSX-Baum), als reine Funktion über
 * Quelltext-Strings. Gleiche Garantien wie `planSetupEdits`: idempotent, nie
 * unparsebare Ausgabe (jedes Ergebnis wird erneut geparst), minimal-invasiv –
 * und im Zweifel ein strukturiertes "manual" statt einer geratenen Änderung.
 */

export const SETUP_VITE_CONFIG_MODULE = "@editkraft/react/source/vite";
export const SETUP_VITE_BRIDGE_MODULE = "@editkraft/react/source/client";
const PLUGIN_FACTORY = "editkraftSource";
const BRIDGE_COMPONENT = "EditkraftSourceBridge";

export interface PlanViteSetupEditsInput {
  /** Inhalt der Vite-Config. */
  viteConfigSource: string;
  /** Repo-Pfad der Vite-Config (`vite.config.ts|mts|js|mjs`) – bestimmt die Parser-Plugins. */
  viteConfigPath: string;
  /** Inhalt der Datei mit dem Wurzel-JSX-Baum. */
  entrySource: string;
  /** Repo-Pfad dieser Datei (`src/main.tsx` oder `src/App.tsx`, auch `.jsx`/`.js`). */
  entryPath: string;
  /** Exakte Studio-Origin, z. B. `"https://studio.editkraft.com"`. */
  studioOrigin: string;
}

export interface ViteSetupPlan {
  viteConfig: SetupFileResult;
  entry: SetupFileResult;
  /** `true`, wenn mindestens eine Datei von Hand angepasst werden muss. */
  manual: boolean;
}

type State =
  | { kind: "done" }
  | { kind: "manual"; reason: SetupManualReason }
  | { kind: "edit"; inserts: Insert[] };

const CONFIG_SNIPPET = [
  `import { ${PLUGIN_FACTORY} } from "${SETUP_VITE_CONFIG_MODULE}";`,
  "",
  `// in the config object of vite.config:`,
  `plugins: [${PLUGIN_FACTORY}(), react()],`,
].join("\n");

function entrySnippet(studioOrigin: string): string {
  return [
    `import { ${BRIDGE_COMPONENT} } from "${SETUP_VITE_BRIDGE_MODULE}";`,
    "",
    `// once, next to your root component (e.g. beside <App /> in src/main.tsx):`,
    `<${BRIDGE_COMPONENT} studioOrigins={[${JSON.stringify(studioOrigin)}]} />`,
  ].join("\n");
}

/** `x as T`, `x satisfies T`, `x!` → `x`. */
function unwrapTs(node: Node): Node {
  let current = node;
  while (
    current.type === "TSAsExpression" ||
    current.type === "TSSatisfiesExpression" ||
    current.type === "TSNonNullExpression"
  ) {
    current = current.expression as Node;
  }
  return current;
}

const FUNCTION_TYPES = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
  "ObjectMethod",
  "ClassMethod",
  "ClassPrivateMethod",
]);

/** `return`-Anweisungen der Funktion selbst (nicht die verschachtelter Funktionen). */
function ownReturns(fn: Node): Node[] {
  const found: Node[] = [];
  const visit = (node: Node) => {
    if (node.type === "ReturnStatement") found.push(node);
    for (const key in node) {
      if (key === "loc" || key.endsWith("Comments")) continue;
      const value = node[key];
      const children = Array.isArray(value) ? value : [value];
      for (const child of children) {
        if (typeof child !== "object" || child === null) continue;
        const inner = child as Node;
        if (typeof inner.type !== "string" || FUNCTION_TYPES.has(inner.type)) continue;
        visit(inner);
      }
    }
  };
  visit(fn.body as Node);
  return found;
}

/** Top-Level-Bindung `const name = <init>` bzw. `function name() {}` (auch exportiert).
 *  `let`/`var` zählen nicht: sie können später neu zugewiesen werden. */
function topLevelBinding(body: Node[], name: string): Node | null {
  const matches: Node[] = [];
  for (const statement of body) {
    const node =
      statement.type === "ExportNamedDeclaration" && statement.declaration
        ? (statement.declaration as Node)
        : statement;
    if (node.type === "FunctionDeclaration" && (node.id as Node | null)?.name === name) matches.push(node);
    // Nur `const`: bei `let c = {…}; c = {…}` wäre der Initialisierer nicht der
    // Wert, der am Ende exportiert wird.
    if (node.type === "VariableDeclaration" && node.kind === "const") {
      for (const decl of node.declarations as Node[]) {
        const id = decl.id as Node;
        if (id.type === "Identifier" && id.name === name && decl.init) matches.push(decl.init as Node);
      }
    }
  }
  return matches.length === 1 ? matches[0]! : null;
}

// --- Vite-Config --------------------------------------------------------------

/** Das Config-Objektliteral hinter einem Default-Export – oder `null`, wenn unklar. */
function configObject(body: Node[], expression: Node, depth = 0): Node | null {
  if (depth > 4) return null;
  const node = unwrapTs(expression);
  if (node.type === "ObjectExpression") return node;
  if (node.type === "Identifier") {
    const bound = topLevelBinding(body, String(node.name));
    return bound && bound.type !== "FunctionDeclaration" ? configObject(body, bound, depth + 1) : null;
  }
  if (node.type === "CallExpression") {
    // Nur `defineConfig(<arg>)`; `mergeConfig(a, b)` u. Ä. fassen wir nicht an.
    const callee = node.callee as Node;
    const args = node.arguments as Node[];
    if (callee.type !== "Identifier" || callee.name !== "defineConfig" || args.length !== 1) return null;
    return configObject(body, args[0]!, depth + 1);
  }
  if (node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression") {
    // async-Form ist erlaubt (defineConfig(async () => ({…}))), Generatoren nicht.
    if (node.generator) return null;
    const fnBody = node.body as Node;
    if (fnBody.type !== "BlockStatement") return configObject(body, fnBody, depth + 1);
    const returns = ownReturns(node);
    if (returns.length !== 1 || !returns[0]!.argument) return null;
    // Lokale Variablen der Funktion lösen wir nicht auf – nur ein direktes Literal.
    const argument = unwrapTs(returns[0]!.argument as Node);
    return argument.type === "ObjectExpression" ? argument : null;
  }
  return null;
}

function inspectViteConfig(code: string, program: Node): State {
  const body = program.body as Node[];

  if (importsFrom(body, SETUP_VITE_CONFIG_MODULE)) {
    let called = false;
    walk(program, (node) => {
      if (node.type !== "CallExpression") return;
      const callee = node.callee as Node;
      if (callee.type === "Identifier" && callee.name === PLUGIN_FACTORY) called = true;
    });
    return called ? { kind: "done" } : { kind: "manual", reason: "name-conflict" };
  }
  if (mentions(program, PLUGIN_FACTORY)) return { kind: "manual", reason: "name-conflict" };

  const esmExport = body.find((node) => node.type === "ExportDefaultDeclaration");
  if (!esmExport) return { kind: "manual", reason: "no-config-export" };
  const config = configObject(body, esmExport.declaration as Node);
  if (!config) return { kind: "manual", reason: "unsupported-config-export" };

  const properties = config.properties as Node[];
  const pluginProps = properties.filter((prop) => {
    if (prop.type !== "ObjectProperty" || prop.computed) return false;
    const key = prop.key as Node;
    return (
      (key.type === "Identifier" && key.name === "plugins") ||
      (key.type === "StringLiteral" && key.value === "plugins")
    );
  });
  if (pluginProps.length !== 1) return { kind: "manual", reason: "no-plugins-array" };
  let array = unwrapTs(pluginProps[0]!.value as Node);
  // `[react(), cond && tagger()].filter(Boolean)` (Lovable-Vorlage): das Literal davor zählt.
  if (array.type === "CallExpression") {
    const callee = array.callee as Node;
    if (
      callee.type === "MemberExpression" &&
      !callee.computed &&
      (callee.property as Node).type === "Identifier" &&
      (callee.property as Node).name === "filter"
    ) {
      array = unwrapTs(callee.object as Node);
    }
  }
  if (array.type !== "ArrayExpression") return { kind: "manual", reason: "no-plugins-array" };

  const eol = eolOf(code);
  const { quote, semi } = styleOf(code, body);
  const lastImport = body.filter((node) => node.type === "ImportDeclaration").at(-1);
  const statement = `import { ${PLUGIN_FACTORY} } from ${quote}${SETUP_VITE_CONFIG_MODULE}${quote}${semi}`;
  const call = `${PLUGIN_FACTORY}()`;

  // Reihenfolge ist egal (`enforce: "pre"`), wir stellen das Plugin trotzdem nach vorn.
  const elements = array.elements as (Node | null)[];
  const first = elements[0];
  let pluginInsert: Insert;
  if (elements.length === 0) {
    // `[]` bzw. `[ /* … */ ]`: direkt hinter die öffnende Klammer.
    pluginInsert = { pos: array.start + 1, text: call };
  } else if (!first) {
    return { kind: "manual", reason: "no-plugins-array" }; // Array mit Lücke: `[, x]`
  } else {
    const lineStart = code.lastIndexOf("\n", first.start - 1) + 1;
    const leading = code.slice(lineStart, first.start);
    pluginInsert =
      lineStart > array.start && /^[ \t]*$/.test(leading)
        ? { pos: lineStart, text: `${leading}${call},${eol}` }
        : { pos: first.start, text: `${call}, ` };
  }

  return { kind: "edit", inserts: [headInsert(code, program, statement, lastImport), pluginInsert] };
}

function planViteConfig(source: string, filePath: string): SetupFileResult {
  const plugins = /\.(ts|mts|js|mjs)$/.test(filePath) ? pluginsFor(filePath) : null;
  if (!plugins) return manual(filePath, "unsupported-file-type", CONFIG_SNIPPET);
  const program = parseProgram(source, plugins);
  if (!program) return manual(filePath, "parse-error", CONFIG_SNIPPET);

  const state = inspectViteConfig(source, program);
  if (state.kind === "done") return { status: "unchanged", path: filePath, content: source };
  if (state.kind === "manual") return manual(filePath, state.reason, CONFIG_SNIPPET);

  const content = applyInserts(source, state.inserts);
  const verified = parseProgram(content, plugins);
  if (!verified || inspectViteConfig(content, verified).kind !== "done") {
    return manual(filePath, "verification-failed", CONFIG_SNIPPET);
  }
  return { status: "edited", path: filePath, content };
}

// --- Wurzel-JSX-Baum ------------------------------------------------------------

function isJsx(node: Node | null | undefined): node is Node {
  return !!node && (node.type === "JSXElement" || node.type === "JSXFragment");
}

type RootSearch = { root: Node } | { reason: SetupManualReason };

/** JSX-Argumente von `createRoot(…).render(<…/>)`, `ReactDOM.render(<…/>, el)`, `hydrateRoot(el, <…/>)`. */
function renderCallRoots(program: Node): Node[] {
  const roots: Node[] = [];
  walk(program, (node) => {
    if (node.type !== "CallExpression") return;
    const callee = node.callee as Node;
    const name =
      callee.type === "Identifier"
        ? String(callee.name)
        : (callee.type === "MemberExpression" || callee.type === "OptionalMemberExpression") &&
            !callee.computed &&
            (callee.property as Node).type === "Identifier"
          ? String((callee.property as Node).name)
          : "";
    const args = node.arguments as Node[];
    const arg = name === "render" ? args[0] : name === "hydrateRoot" ? args[1] : undefined;
    if (arg && isJsx(unwrapTs(arg))) roots.push(unwrapTs(arg));
  });
  return roots;
}

/** Wurzel-JSX der default-exportierten Komponente (genau ein JSX-`return`). */
function componentRoot(body: Node[]): RootSearch {
  const esmExport = body.find((node) => node.type === "ExportDefaultDeclaration");
  if (!esmExport) return { reason: "no-render-root" };
  let fn = unwrapTs(esmExport.declaration as Node);
  if (fn.type === "Identifier") {
    const bound = topLevelBinding(body, String(fn.name));
    if (!bound) return { reason: "no-render-root" };
    fn = unwrapTs(bound);
  }
  if (!FUNCTION_TYPES.has(fn.type)) return { reason: "no-render-root" };

  const fnBody = fn.body as Node;
  if (fnBody.type !== "BlockStatement") {
    const expression = unwrapTs(fnBody);
    return isJsx(expression) ? { root: expression } : { reason: "no-render-root" };
  }
  const jsxReturns: Node[] = [];
  for (const statement of ownReturns(fn)) {
    const argument = statement.argument ? unwrapTs(statement.argument as Node) : null;
    // `return;` / `return null;` (Ladezustand) sind kein zweiter Baum.
    if (!argument || argument.type === "NullLiteral") continue;
    // Bedingte oder berechnete Rückgaben: nicht eindeutig.
    if (!isJsx(argument)) return { reason: "no-render-root" };
    jsxReturns.push(argument);
  }
  if (jsxReturns.length === 0) return { reason: "no-render-root" };
  if (jsxReturns.length > 1) return { reason: "multiple-render-roots" };
  return { root: jsxReturns[0]! };
}

function jsxName(node: Node): string {
  if (node.type === "JSXIdentifier") return String(node.name);
  if (node.type === "JSXMemberExpression") {
    return `${jsxName(node.object as Node)}.${jsxName(node.property as Node)}`;
  }
  return "";
}

// Die einzigen Hüllen, die JEDES zusätzliche Kind garantiert unverändert
// mitrendern. Bewusst NICHT dabei: Provider, Router und Host-Elemente – ein
// `<AuthProvider>{(user) => …}</AuthProvider>` (Funktion als Kind), eine
// Komponente mit `Children.only` oder ein `<select>`/`<table>` als Wurzel würden
// an einem zweiten Kind zur Laufzeit scheitern. Solche Wurzeln werden in ein
// Fragment gepackt.
const SIBLING_SAFE_WRAPPERS = new Set(["Fragment", "React.Fragment", "StrictMode", "React.StrictMode"]);

/** Darf die Bridge letztes Kind dieser Wurzel werden (Fragment / StrictMode)? */
function acceptsSibling(root: Node): boolean {
  if (root.type === "JSXFragment") return true;
  if (!root.closingElement) return false; // selbstschließend: <App />
  return SIBLING_SAFE_WRAPPERS.has(jsxName((root.openingElement as Node).name as Node));
}

function inspectEntry(code: string, program: Node, studioOrigin: string): State {
  const body = program.body as Node[];
  let rendered = false;
  walk(program, (node) => {
    if (node.type !== "JSXElement") return;
    if (jsxName((node.openingElement as Node).name as Node) === BRIDGE_COMPONENT) rendered = true;
  });
  const imported = importsFrom(body, SETUP_VITE_BRIDGE_MODULE);
  if (imported && rendered) return { kind: "done" };
  if (imported || rendered || mentions(program, BRIDGE_COMPONENT)) {
    return { kind: "manual", reason: "name-conflict" };
  }

  // 1. render-Aufruf (src/main.tsx), 2. default-exportierte Komponente (src/App.tsx).
  const renderRoots = renderCallRoots(program);
  let root: Node;
  if (renderRoots.length > 1) return { kind: "manual", reason: "multiple-render-roots" };
  if (renderRoots.length === 1) root = renderRoots[0]!;
  else {
    const found = componentRoot(body);
    if ("reason" in found) return { kind: "manual", reason: found.reason };
    root = found.root;
  }

  const eol = eolOf(code);
  const { quote, semi } = styleOf(code, body);
  const lastImport = body.filter((node) => node.type === "ImportDeclaration").at(-1);
  const statement = `import { ${BRIDGE_COMPONENT} } from ${quote}${SETUP_VITE_BRIDGE_MODULE}${quote}${semi}`;
  const element = `<${BRIDGE_COMPONENT} studioOrigins={[${JSON.stringify(studioOrigin)}]} />`;
  const inserts: Insert[] = [headInsert(code, program, statement, lastImport)];

  const lineStartOf = (pos: number) => code.lastIndexOf("\n", pos - 1) + 1;
  const ownLine = (pos: number) => /^[ \t]*$/.test(code.slice(lineStartOf(pos), pos));

  if (acceptsSibling(root)) {
    // Als letztes Kind in die äußerste Hülle (Fragment / StrictMode).
    const closing = (root.type === "JSXFragment" ? root.closingFragment : root.closingElement) as Node;
    const lineStart = lineStartOf(closing.start);
    const leading = code.slice(lineStart, closing.start);
    if (ownLine(closing.start)) {
      const step = leading.includes("\t") ? "\t" : "  ";
      inserts.push({ pos: lineStart, text: `${leading}${step}${element}${eol}` });
    } else {
      inserts.push({ pos: closing.start, text: element });
    }
  } else {
    // Alles andere (<App />, <Routes>, Provider, Router, Host-Element …) in ein Fragment packen – an einer
    // Render-Wurzel immer gültig. Bestehende Zeilen bleiben unverändert (kein
    // Neu-Einrücken: das könnte Template-Literale verändern).
    const multiLine = code.slice(root.start, root.end).includes("\n");
    const tail = code.slice(root.end, code.indexOf("\n", root.end) === -1 ? code.length : code.indexOf("\n", root.end));
    if (multiLine && ownLine(root.start) && /^[ \t]*\r?$/.test(tail)) {
      const indent = code.slice(lineStartOf(root.start), root.start);
      inserts.push({ pos: lineStartOf(root.start), text: `${indent}<>${eol}` });
      inserts.push({ pos: root.end, text: `${eol}${indent}${element}${eol}${indent}</>` });
    } else {
      inserts.push({ pos: root.start, text: "<>" });
      inserts.push({ pos: root.end, text: `${element}</>` });
    }
  }

  return { kind: "edit", inserts };
}

function planEntry(source: string, filePath: string, studioOrigin: string): SetupFileResult {
  const snippetOrigin = isExactOrigin(studioOrigin) ? studioOrigin : "https://studio.editkraft.com";
  const snippet = entrySnippet(snippetOrigin);
  if (!isExactOrigin(studioOrigin)) return manual(filePath, "invalid-studio-origin", snippet);
  const plugins = /\.(tsx|jsx|js)$/.test(filePath) ? pluginsFor(filePath) : null;
  if (!plugins) return manual(filePath, "unsupported-file-type", snippet);
  const program = parseProgram(source, plugins);
  if (!program) return manual(filePath, "parse-error", snippet);

  const state = inspectEntry(source, program, studioOrigin);
  if (state.kind === "done") return { status: "unchanged", path: filePath, content: source };
  if (state.kind === "manual") return manual(filePath, state.reason, snippet);

  const content = applyInserts(source, state.inserts);
  const verified = parseProgram(content, plugins);
  if (!verified || inspectEntry(content, verified, studioOrigin).kind !== "done") {
    return manual(filePath, "verification-failed", snippet);
  }
  return { status: "edited", path: filePath, content };
}

/**
 * Plant die zwei Setup-Änderungen des Git-Modus für eine Vite-+-React-Site. Reine
 * Funktion; wirft nie für unerwartete Dateiformen, sondern liefert pro Datei
 * `edited`, `unchanged` (bereits eingerichtet) oder `manual` (mit Grund und
 * englischer Anleitung).
 *
 * Config: `export default defineConfig({ plugins: [react()] })`, auch als
 * Funktionsform (`defineConfig(({ mode }) => ({ … }))`, Block mit genau einem
 * `return { … }`), als nacktes Objekt oder über eine Top-Level-Konstante.
 * Einstieg: der JSX-Baum eines `render(…)`/`hydrateRoot(…)`-Aufrufs, sonst der
 * der default-exportierten Komponente. Die Bridge wird letztes Kind der äußersten
 * Hülle, wenn diese ein Fragment oder `StrictMode` ist; jede andere Wurzel
 * (`<App />`, `<Routes>`, Provider, Router, Host-Element) wird dafür in ein
 * Fragment gepackt – ein zusätzliches Kind könnte sie zur Laufzeit brechen.
 */
export function planViteSetupEdits(input: PlanViteSetupEditsInput): ViteSetupPlan {
  const viteConfig = planViteConfig(input.viteConfigSource, input.viteConfigPath);
  const entry = planEntry(input.entrySource, input.entryPath, input.studioOrigin);
  return {
    viteConfig,
    entry,
    manual: viteConfig.status === "manual" || entry.status === "manual",
  };
}
