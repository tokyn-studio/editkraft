import { parse, type ParserPlugin } from "@babel/parser";

/** Attributname, über den Bridge und Studio ein Element seiner Quelltext-Stelle zuordnen. */
export const SOURCE_LOC_ATTR = "data-ek-loc";
/** Stelle eines Links OHNE eigenen Text (Karte, Logo): sein Ziel lässt sich ändern, sein
 *  Inhalt nicht. Eigenes Attribut, damit der Link nicht als Text gilt. */
export const SOURCE_HREF_ATTR = "data-ek-href";
/** Markiert Container, deren Inhalt per `dangerouslySetInnerHTML` gerendert wird
 *  (formatierter Text). Die Bridge zeigt sie an, macht sie aber noch nicht editierbar. */
export const SOURCE_RICH_ATTR = "data-ek-rich";
/** Markiert Elemente, deren Text aus mehreren Quellen zusammengesetzt ist
 *  (`© {year} {name}`): kein einzelnes Literal im Quelltext, daher nicht inline editierbar. */
export const SOURCE_MIXED_ATTR = "data-ek-mixed";
/** Listeneintrag aus `<ausdruck>.map(…)`: Position des `.map`-Aufrufs (`<pfad>:<zeile>:<spalte>` des Bezeichners `map`). */
export const SOURCE_LIST_ATTR = "data-ek-list";
/** Markiert das Element, das der `.map`-Callback je Eintrag liefert. Der Index steht
 *  bewusst NICHT im Attribut – er ergibt sich zur Laufzeit aus der DOM-Reihenfolge.
 *  Von Hand an eine KOMPONENTE geschrieben, ist es das Opt-in „diese Komponente
 *  reicht `data-*`-Props an ihr Wurzelelement durch". */
export const SOURCE_ITEM_ATTR = "data-ek-item";
/** Text des gemappten Ausdrucks (`items`, `content.faq`) – nur Bezeichner, Punkte, Klammern. */
export const SOURCE_LIST_SRC_ATTR = "data-ek-list-src";
/** Sektion der Seite: Position des Elements (nur an Host-Elementen im DOM sichtbar). */
export const SOURCE_SECTION_ATTR = "data-ek-section";
/** Von Hand gesetztes Opt-in: die direkten Kinder DIESES Elements sind die Sektionen. */
export const SOURCE_SECTIONS_ATTR = "data-ek-sections";
/** Am Sektions-Container: `<prüfsumme>;<pfad>;<zeile>:<spalte>,<zeile>:<spalte>,…` – alle
 *  JSX-Element-Kinder in Quelltext-Reihenfolge (auch Komponenten, die selbst kein
 *  Attribut ins DOM tragen). */
export const SOURCE_SECTION_LIST_ATTR = "data-ek-section-list";

const LIST_SRC_MAX = 80;
// `items`, `data.team`, `content["faq"]`, `groups[0].items`
const LIST_SRC_RE = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*|\[(?:\d+|"[^"\\\]]*"|'[^'\\\]]*')\])*$/;

/**
 * Prüfsumme über die Sektionen eines Containers (je Sektion Tag, Position und
 * Prüfsumme des Quelltexts, mit `|` verbunden): FNV-1a (32 Bit) als 8 Hex-Zeichen.
 * Das Studio berechnet denselben Wert aus dem aktuellen Quelltext – weicht er ab,
 * ist die Vorschau veraltet. Der INHALT gehört dazu: zwei gleich hohe `<section>`s
 * zu vertauschen ändert weder Tags noch Positionen.
 */
export function sectionsKey(sections: readonly { tag: string; line: number; column: number; source: string }[]): string {
  return fnv1a(sections.map((s) => `${s.tag}@${s.line}:${s.column}#${fnv1a(s.source.replace(/\s+/g, " "))}`).join("|"));
}

function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

// Annotiert werden nur BEKANNTE HTML-Elemente, die sichtbaren Text oder Bilder
// tragen können – eine feste Liste statt "jedes kleingeschriebene Tag". Denn
// kleingeschrieben sind auch die Elemente fremder Renderer: react-three-fiber
// (`<mesh>`, `<group>`, `<primitive>` …) löst ein Prop mit Bindestrich als
// Eigenschaftspfad auf (`data-ek-loc` → `object.data.ek.loc`) und stürzt ab.
// Bewusst NICHT dabei: Dokument-Gerüst und Metadaten (`html`, `head`, `body`,
// `title`, `meta`, `link`, `script`, `style` …), Formularfelder ohne editierbaren
// Text (`input`, `select`, `option`, `textarea`), Tabellen-/Medien-Gerüst
// (`table`, `tr`, `video`, `canvas` …) und alles aus SVG/MathML.
const HTML_TEXT_TAGS = new Set([
  "a", "abbr", "address", "article", "aside", "b", "bdi", "bdo", "big", "blockquote", "button",
  "caption", "center", "cite", "code", "data", "dd", "del", "details", "dfn", "dialog", "div", "dl",
  "dt", "em", "fieldset", "figcaption", "figure", "font", "footer", "form", "h1", "h2", "h3", "h4",
  "h5", "h6", "header", "hgroup", "i", "img", "ins", "kbd", "label", "legend", "li", "main", "mark",
  "menu", "nav", "ol", "output", "p", "pre", "q", "rp", "rt", "ruby", "s", "samp", "search", "section",
  "small", "span", "strike", "strong", "sub", "summary", "sup", "td", "th", "time", "tt", "u", "ul",
  "var",
]);

// Fremde Namensräume: ihr gesamter Teilbaum bleibt unberührt – `<a>`, `<title>`
// oder `<text>` IN einem `<svg>` sind SVG-Elemente, keine HTML-Texte.
const FOREIGN_ROOTS = new Set(["svg", "math"]);

/** Bekanntes HTML-Text-/Bild-Element oder Custom Element (Name mit Bindestrich)? */
function isAnnotatableHost(tag: string): boolean {
  return HTML_TEXT_TAGS.has(tag) || (/^[a-z]/.test(tag) && tag.includes("-"));
}

type Node = {
  type: string;
  start: number;
  end: number;
  loc: { start: { line: number; column: number } };
  [key: string]: unknown;
};

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && typeof (value as Node).type === "string";
}

/** Minimaler AST-Walk (spart @babel/traverse): ruft `visit` für jeden Knoten
 *  (mit seinem Elternknoten). Gibt `visit` `false` zurück, wird der Teilbaum des
 *  Knotens übersprungen. */
function walk(node: Node, visit: (node: Node, parent: Node | null) => boolean | void, parent: Node | null = null): void {
  if (visit(node, parent) === false) return;
  for (const key in node) {
    if (key === "loc" || key === "leadingComments" || key === "trailingComments" || key === "innerComments") {
      continue;
    }
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) if (isNode(item)) walk(item, visit, node);
    } else if (isNode(value)) {
      walk(value, visit, node);
    }
  }
}

function hasEditableChild(children: Node[]): boolean {
  return children.some(
    (child) =>
      (child.type === "JSXText" && String(child.value).trim() !== "") ||
      (child.type === "JSXExpressionContainer" &&
        (child.expression as Node | undefined)?.type !== "JSXEmptyExpression"),
  );
}

/** Text aus mehreren Teilen: mehr als eine Expression oder Text gemischt mit
 *  einer Expression. Reine Abstands-Expressions (`{" "}`) zählen nicht. */
function hasMixedChildren(children: Node[]): boolean {
  let texts = 0;
  let expressions = 0;
  for (const child of children) {
    if (child.type === "JSXText") {
      if (String(child.value).trim() !== "") texts++;
    } else if (child.type === "JSXExpressionContainer") {
      const expression = child.expression as Node | undefined;
      if (!expression || expression.type === "JSXEmptyExpression") continue;
      if (expression.type === "StringLiteral" && String(expression.value).trim() === "") continue;
      expressions++;
    }
  }
  return expressions > 1 || (expressions === 1 && texts > 0);
}

const FUNCTION_TYPES = new Set([
  "ArrowFunctionExpression", "FunctionExpression", "FunctionDeclaration", "ObjectMethod", "ClassMethod",
  "ClassPrivateMethod",
]);

/** Alle `return`-Anweisungen einer Funktion – ohne die verschachtelter Funktionen. */
function ownReturns(body: Node): Node[] {
  const found: Node[] = [];
  walk(body, (node) => {
    if (node !== body && FUNCTION_TYPES.has(node.type)) return false;
    if (node.type === "ReturnStatement") found.push(node);
  });
  return found;
}

/**
 * Das JSX-Element, das ein `.map`-Callback für JEDEN Eintrag liefert – oder null.
 * Nur zwei Formen gelten: Pfeilfunktion mit einem JSX-Element als Ausdruck, oder
 * ein Block, dessen EINZIGES `return` die letzte Anweisung ist und ein JSX-Element
 * liefert. Bedingte Rückgaben (`cond ? <a/> : null`, `cond && <a/>`, frühes
 * `return null`) und Fragmente fallen heraus: dort entspräche die DOM-Reihenfolge
 * nicht mehr sicher der Reihenfolge im Array.
 */
function mapCallbackElement(callback: Node | undefined): Node | null {
  if (!callback) return null;
  if (callback.type !== "ArrowFunctionExpression" && callback.type !== "FunctionExpression") return null;
  if (callback.async === true || callback.generator === true) return null;
  const body = callback.body as Node;
  if (body.type === "JSXElement") return body;
  if (body.type !== "BlockStatement") return null;
  const statements = body.body as Node[];
  const last = statements[statements.length - 1];
  if (!last || last.type !== "ReturnStatement") return null;
  const returns = ownReturns(body);
  if (returns.length !== 1 || returns[0] !== last) return null;
  const argument = last.argument as Node | null | undefined;
  return argument?.type === "JSXElement" ? argument : null;
}

function jsxTagName(element: Node): string | null {
  const name = (element.openingElement as Node).name as Node;
  return name.type === "JSXIdentifier" ? String(name.name) : null;
}

function jsxHasAttr(element: Node, attrName: string): boolean {
  return ((element.openingElement as Node).attributes as Node[]).some(
    (attr) =>
      attr.type === "JSXAttribute" &&
      (attr.name as Node).type === "JSXIdentifier" &&
      (attr.name as Node).name === attrName,
  );
}

/** Voller Tag-Name für die Sektions-Prüfsumme (`Hero`, `motion.section`, `svg:rect`). */
function jsxFullName(code: string, element: Node): string {
  const name = (element.openingElement as Node).name as Node;
  return code.slice(name.start, name.end);
}

/** `page.tsx`/`.jsx`/`.js` unterhalb eines `app/`-Verzeichnisses – dieselbe Regel wie im Studio. */
function isPageFile(path: string): boolean {
  const segments = path.split("/");
  return /^page\.(tsx|jsx|js)$/.test(segments[segments.length - 1] ?? "") && segments.slice(0, -1).includes("app");
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}

/**
 * Ergänzt JSX-Host-Elemente um `data-ek-loc="<relPath>:<zeile>:<spalte>"`
 * (Zeile 1-basiert, Spalte 0-basiert, jeweils des öffnenden Tags).
 *
 * Annotiert werden bekannte HTML-Elemente (feste Liste, siehe `HTML_TEXT_TAGS`)
 * und Custom Elements (Name mit Bindestrich) mit mindestens einem nicht-leeren
 * JSXText- oder einem JSXExpressionContainer-Kind sowie `<img>` und `<Image>`.
 * Unbekannte kleingeschriebene Tags (react-three-fiber: `<mesh>`, `<group>` …)
 * und alles innerhalb von `<svg>`/`<math>` bleiben unberührt. `<Link>` (next/link und react-router reichen unbekannte Props an ihr `<a>` durch) wird
 * wie ein Host-Element behandelt. Host-Elemente mit `dangerouslySetInnerHTML`
 * bekommen zusätzlich `data-ek-rich="1"`, Elemente mit zusammengesetztem Text
 * (mehrere Expressions oder Text + Expression) `data-ek-mixed="1"`. Andere Komponenten bleiben unberührt. Das Attribut wird
 * direkt hinter dem Tag-Namen eingefügt – der restliche Quelltext und alle
 * Zeilennummern bleiben identisch. Nicht parsebarer Code und Dateien
 * ohne JSX kommen unverändert zurück.
 *
 * `<a>`/`<Link>` mit `href`, aber ohne eigenen Text bekommen statt `data-ek-loc`
 * das Attribut `data-ek-href` mit derselben Stelle (Linkziel änderbar).
 *
 * Struktur (Listen und Sektionen):
 *  - `{<ausdruck>.map((item) => <El …/>)}`: das je Eintrag gelieferte Element
 *    bekommt `data-ek-list="<pfad>:<zeile>:<spalte>"` (Position des Bezeichners
 *    `map`) und `data-ek-item=""`, bei einfachen Ausdrücken (`items`,
 *    `content.faq`) zusätzlich `data-ek-list-src`. Nur Host-Elemente und `<Link>`;
 *    Komponenten nur mit von Hand geschriebenem `data-ek-item` (Opt-in). Nur
 *    Callbacks, die für JEDEN Eintrag genau ein JSX-Element liefern.
 *  - Direkte JSX-Element-Kinder von `<main>` in einer `page.tsx`/`.jsx`/`.js` unter `app/` – oder
 *    eines Elements mit `data-ek-sections` (beliebige Datei) – sind Sektionen:
 *    Host-Elemente bekommen `data-ek-section="<pfad>:<zeile>:<spalte>"`, der
 *    Container `data-ek-section-list` mit Prüfsumme und allen Positionen.
 */
export function annotateSource(code: string, relPath: string): string {
  const inserts = collectAnnotations(code, relPath);
  if (inserts.length === 0) return code;

  // Ein Durchlauf (O(n)): Originalstücke und Einfügungen abwechselnd sammeln.
  // Wiederholtes Spleißen würde die Datei pro Einfügung einmal kopieren.
  const parts: string[] = [];
  let last = 0;
  for (const { pos, text } of inserts) {
    parts.push(code.slice(last, pos), text);
    last = pos;
  }
  parts.push(code.slice(last));
  return parts.join("");
}

/** Eine Einfügung von `annotateSource`: `text` an Offset `pos` des Originals. */
export interface SourceAnnotation {
  pos: number;
  text: string;
}

/**
 * Die Einfügungen hinter `annotateSource`, aufsteigend nach `pos` und ohne sie
 * anzuwenden – für Integrationen, die daraus eine Source-Map erzeugen (Vite).
 * Leeres Array = Datei bleibt unverändert.
 */
export function collectAnnotations(code: string, relPath: string): SourceAnnotation[] {
  // Schneller Ausstieg: ohne "<" kann kein JSX enthalten sein.
  if (!code.includes("<")) return [];

  const plugins: ParserPlugin[] = /\.jsx?$/.test(relPath) ? ["jsx"] : ["jsx", "typescript"];
  let ast: Node;
  try {
    ast = parse(code, {
      sourceType: "module",
      plugins,
      allowReturnOutsideFunction: true,
      allowAwaitOutsideFunction: true,
    }) as unknown as Node;
  } catch {
    // Syntaxfehler meldet der eigentliche Compiler – wir fassen die Datei nicht an.
    return [];
  }

  const file = escapeAttr(relPath.replace(/\\/g, "/"));
  const inserts: SourceAnnotation[] = [];

  // Zusätzliche Attribute je JSX-Element (Listeneintrag, Sektion, Sektions-Container).
  // Der Walk läuft von außen nach innen: der `.map`-Aufruf bzw. der Container wird
  // vor dem betroffenen Element besucht.
  const extra = new Map<Node, string>();
  const addExtra = (element: Node, text: string) => extra.set(element, (extra.get(element) ?? "") + text);
  const isPage = isPageFile(relPath.replace(/\\/g, "/"));

  /** `{<ausdruck>.map(callback)}` direkt als JSX-Kind → Listeneintrag markieren. */
  const noteList = (call: Node, parent: Node | null) => {
    // Nur als unmittelbares JSX-Kind: nach `.map(…).reverse()` o. Ä. wäre die
    // DOM-Reihenfolge nicht mehr die des Arrays.
    if (parent?.type !== "JSXExpressionContainer") return;
    const callee = call.callee as Node;
    if (callee.type !== "MemberExpression" && callee.type !== "OptionalMemberExpression") return;
    if (callee.computed === true) return;
    const property = callee.property as Node;
    if (property.type !== "Identifier" || property.name !== "map") return;
    const element = mapCallbackElement((call.arguments as Node[])[0]);
    if (!element) return;
    const tag = jsxTagName(element);
    if (!tag || FOREIGN_ROOTS.has(tag)) return;
    const optedIn = jsxHasAttr(element, SOURCE_ITEM_ATTR);
    // Komponenten reichen unbekannte Props meist nicht durch – nur mit Opt-in.
    if (!optedIn && !isAnnotatableHost(tag) && tag !== "Link") return;
    if (jsxHasAttr(element, SOURCE_LIST_ATTR)) return;
    const { line, column } = property.loc.start;
    let text = ` ${SOURCE_LIST_ATTR}="${file}:${line}:${column}"`;
    if (!optedIn) text += ` ${SOURCE_ITEM_ATTR}=""`;
    const object = callee.object as Node;
    const source = code.slice(object.start, object.end);
    if (
      (object.type === "Identifier" || object.type === "MemberExpression") &&
      source.length <= LIST_SRC_MAX &&
      LIST_SRC_RE.test(source) &&
      !jsxHasAttr(element, SOURCE_LIST_SRC_ATTR)
    ) {
      text += ` ${SOURCE_LIST_SRC_ATTR}="${escapeAttr(source)}"`;
    }
    addExtra(element, text);
  };

  /** `<main>` einer Seiten-Datei bzw. Element mit `data-ek-sections`: Kinder sind Sektionen. */
  const noteSections = (container: Node, tag: string) => {
    const optedIn = jsxHasAttr(container, SOURCE_SECTIONS_ATTR);
    if (!optedIn && !(isPage && tag === "main")) return;
    if (!isAnnotatableHost(tag) || jsxHasAttr(container, SOURCE_SECTION_LIST_ATTR)) return;
    const sections = (container.children as Node[]).filter((child) => child.type === "JSXElement");
    if (sections.length === 0) return;
    const shape = sections.map((child) => {
      const { line, column } = (child.openingElement as Node).loc.start;
      return { tag: jsxFullName(code, child), line, column, source: code.slice(child.start, child.end) };
    });
    addExtra(
      container,
      ` ${SOURCE_SECTION_LIST_ATTR}="${sectionsKey(shape)};${file};${shape.map((s) => `${s.line}:${s.column}`).join(",")}"`,
    );
    shape.forEach((s, index) => {
      const child = sections[index]!;
      const childTag = jsxTagName(child);
      // Nur Host-Elemente tragen das Attribut sicher bis ins DOM.
      if (!childTag || !isAnnotatableHost(childTag) || jsxHasAttr(child, SOURCE_SECTION_ATTR)) return;
      addExtra(child, ` ${SOURCE_SECTION_ATTR}="${file}:${s.line}:${s.column}"`);
    });
  };

  walk(ast, (node, parent) => {
    if (node.type === "CallExpression" || node.type === "OptionalCallExpression") {
      noteList(node, parent);
      return;
    }
    if (node.type !== "JSXElement") return;
    const opening = node.openingElement as Node;
    const name = opening.name as Node;
    if (name.type !== "JSXIdentifier") return; // <a.b>, <a:b> nie annotieren
    const tag = String(name.name);
    if (FOREIGN_ROOTS.has(tag)) return false; // SVG/MathML: ganzer Teilbaum unberührt
    noteSections(node, tag);

    const attributes = opening.attributes as Node[];
    const hasAttr = (attrName: string) =>
      attributes.some(
        (attr) =>
          attr.type === "JSXAttribute" &&
          (attr.name as Node).type === "JSXIdentifier" &&
          (attr.name as Node).name === attrName,
      );
    const isImage = tag === "img" || tag === "Image";
    const isHost = isAnnotatableHost(tag);
    // <Link> rein namensbasiert (wie <Image>): eine fremde Link-Komponente, die
    // Props nicht durchreicht, verwirft das Attribut einfach.
    const isLink = tag === "Link";
    // Formatierter Text: der Inhalt steht nicht als JSX-Kind im Quelltext.
    const isRich = isHost && hasAttr("dangerouslySetInnerHTML");

    let text = "";
    if (
      (isImage || isHost || isLink) &&
      (isImage || isRich || hasEditableChild(node.children as Node[])) &&
      !hasAttr(SOURCE_LOC_ATTR)
    ) {
      const { line, column } = opening.loc.start;
      const rich = isRich && !hasAttr(SOURCE_RICH_ATTR) ? ` ${SOURCE_RICH_ATTR}="1"` : "";
      const mixed =
        !isImage && !isRich && !hasAttr(SOURCE_MIXED_ATTR) && hasMixedChildren(node.children as Node[])
          ? ` ${SOURCE_MIXED_ATTR}="1"`
          : "";
      text = ` ${SOURCE_LOC_ATTR}="${file}:${line}:${column}"${rich}${mixed}`;
    } else if ((tag === "a" || isLink) && hasAttr("href") && !hasAttr(SOURCE_LOC_ATTR) && !hasAttr(SOURCE_HREF_ATTR)) {
      const { line, column } = opening.loc.start;
      text = ` ${SOURCE_HREF_ATTR}="${file}:${line}:${column}"`;
    }
    text += extra.get(node) ?? "";
    if (text === "") return;

    // Hinter dem Tag-Namen einfügen; bei <Image<T>> hinter den Typargumenten.
    const typeArgs = (opening.typeArguments ?? opening.typeParameters) as Node | null | undefined;
    inserts.push({ pos: typeArgs ? typeArgs.end : name.end, text });
  });

  return inserts.sort((a, b) => a.pos - b.pos);
}
