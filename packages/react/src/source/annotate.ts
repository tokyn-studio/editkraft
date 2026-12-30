import { parse, type ParserPlugin } from "@babel/parser";

/** Attributname, über den Bridge und Studio ein Element seiner Quelltext-Stelle zuordnen. */
export const SOURCE_LOC_ATTR = "data-ek-loc";
/** Markiert Container, deren Inhalt per `dangerouslySetInnerHTML` gerendert wird
 *  (formatierter Text). Die Bridge zeigt sie an, macht sie aber noch nicht editierbar. */
export const SOURCE_RICH_ATTR = "data-ek-rich";
/** Markiert Elemente, deren Text aus mehreren Quellen zusammengesetzt ist
 *  (`© {year} {name}`): kein einzelnes Literal im Quelltext, daher nicht inline editierbar. */
export const SOURCE_MIXED_ATTR = "data-ek-mixed";

// Host-Elemente, die nie sinnvoll editierbar sind (Dokument-Gerüst, Metadaten,
// Code). Sie bekommen kein Attribut, damit `annotated` nur echte Inhalte zählt.
const SKIPPED_TAGS = new Set([
  "html",
  "head",
  "body",
  "title",
  "meta",
  "link",
  "base",
  "script",
  "style",
  "noscript",
  "template",
]);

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

/** Minimaler AST-Walk (spart @babel/traverse): ruft `visit` für jeden Knoten. */
function walk(node: Node, visit: (node: Node) => void): void {
  visit(node);
  for (const key in node) {
    if (key === "loc" || key === "leadingComments" || key === "trailingComments" || key === "innerComments") {
      continue;
    }
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) if (isNode(item)) walk(item, visit);
    } else if (isNode(value)) {
      walk(value, visit);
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

function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}

/**
 * Ergänzt JSX-Host-Elemente um `data-ek-loc="<relPath>:<zeile>:<spalte>"`
 * (Zeile 1-basiert, Spalte 0-basiert, jeweils des öffnenden Tags).
 *
 * Annotiert werden Host-Elemente (kleingeschriebene Tags) mit mindestens einem
 * nicht-leeren JSXText- oder einem JSXExpressionContainer-Kind sowie `<img>` und
 * `<Image>`. `<Link>` (next/link und react-router reichen unbekannte Props an ihr `<a>` durch) wird
 * wie ein Host-Element behandelt. Host-Elemente mit `dangerouslySetInnerHTML`
 * bekommen zusätzlich `data-ek-rich="1"`, Elemente mit zusammengesetztem Text
 * (mehrere Expressions oder Text + Expression) `data-ek-mixed="1"`. Andere Komponenten bleiben unberührt. Das Attribut wird per
 * String-Splice direkt hinter dem Tag-Namen eingefügt – der restliche Quelltext
 * und alle Zeilennummern bleiben identisch. Nicht parsebarer Code und Dateien
 * ohne JSX kommen unverändert zurück.
 */
export function annotateSource(code: string, relPath: string): string {
  const inserts = collectAnnotations(code, relPath);
  if (inserts.length === 0) return code;

  // Von hinten nach vorn spleißen, damit frühere Offsets gültig bleiben.
  let out = code;
  for (let i = inserts.length - 1; i >= 0; i--) {
    const { pos, text } = inserts[i]!;
    out = out.slice(0, pos) + text + out.slice(pos);
  }
  return out;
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

  walk(ast, (node) => {
    if (node.type !== "JSXElement") return;
    const opening = node.openingElement as Node;
    const name = opening.name as Node;
    if (name.type !== "JSXIdentifier") return; // <a.b>, <a:b> nie annotieren
    const tag = String(name.name);
    const isImage = tag === "img" || tag === "Image";
    const isHost = /^[a-z]/.test(tag);
    // <Link> rein namensbasiert (wie <Image>): eine fremde Link-Komponente, die
    // Props nicht durchreicht, verwirft das Attribut einfach.
    const isLink = tag === "Link";
    if (!isImage && !isHost && !isLink) return;
    if (SKIPPED_TAGS.has(tag)) return;

    const attributes = opening.attributes as Node[];
    const hasAttr = (attrName: string) =>
      attributes.some(
        (attr) =>
          attr.type === "JSXAttribute" &&
          (attr.name as Node).type === "JSXIdentifier" &&
          (attr.name as Node).name === attrName,
      );
    // Formatierter Text: der Inhalt steht nicht als JSX-Kind im Quelltext.
    const isRich = isHost && hasAttr("dangerouslySetInnerHTML");
    if (!isImage && !isRich && !hasEditableChild(node.children as Node[])) return;
    if (hasAttr(SOURCE_LOC_ATTR)) return;

    // Hinter dem Tag-Namen einfügen; bei <Image<T>> hinter den Typargumenten.
    const typeArgs = (opening.typeArguments ?? opening.typeParameters) as Node | null | undefined;
    const pos = typeArgs ? typeArgs.end : name.end;
    const { line, column } = opening.loc.start;
    const rich = isRich && !hasAttr(SOURCE_RICH_ATTR) ? ` ${SOURCE_RICH_ATTR}="1"` : "";
    const mixed =
      !isImage && !isRich && !hasAttr(SOURCE_MIXED_ATTR) && hasMixedChildren(node.children as Node[])
        ? ` ${SOURCE_MIXED_ATTR}="1"`
        : "";
    inserts.push({ pos, text: ` ${SOURCE_LOC_ATTR}="${file}:${line}:${column}"${rich}${mixed}` });
  });

  return inserts.sort((a, b) => a.pos - b.pos);
}
