import { parse, type ParserPlugin } from "@babel/parser";

/** Attributname, über den Bridge und Studio ein Element seiner Quelltext-Stelle zuordnen. */
export const SOURCE_LOC_ATTR = "data-ek-loc";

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

function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}

/**
 * Ergänzt JSX-Host-Elemente um `data-ek-loc="<relPath>:<zeile>:<spalte>"`
 * (Zeile 1-basiert, Spalte 0-basiert, jeweils des öffnenden Tags).
 *
 * Annotiert werden Host-Elemente (kleingeschriebene Tags) mit mindestens einem
 * nicht-leeren JSXText- oder einem JSXExpressionContainer-Kind sowie `<img>` und
 * `<Image>`. Andere Komponenten bleiben unberührt. Das Attribut wird per
 * String-Splice direkt hinter dem Tag-Namen eingefügt – der restliche Quelltext
 * und alle Zeilennummern bleiben identisch. Nicht parsebarer Code und Dateien
 * ohne JSX kommen unverändert zurück.
 */
export function annotateSource(code: string, relPath: string): string {
  // Schneller Ausstieg: ohne "<" kann kein JSX enthalten sein.
  if (!code.includes("<")) return code;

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
    return code;
  }

  const file = escapeAttr(relPath.replace(/\\/g, "/"));
  const inserts: { pos: number; text: string }[] = [];

  walk(ast, (node) => {
    if (node.type !== "JSXElement") return;
    const opening = node.openingElement as Node;
    const name = opening.name as Node;
    if (name.type !== "JSXIdentifier") return; // <a.b>, <a:b> nie annotieren
    const tag = String(name.name);
    const isImage = tag === "img" || tag === "Image";
    const isHost = /^[a-z]/.test(tag);
    if (!isImage && !isHost) return;
    if (SKIPPED_TAGS.has(tag)) return;
    if (!isImage && !hasEditableChild(node.children as Node[])) return;

    const attributes = opening.attributes as Node[];
    const already = attributes.some(
      (attr) =>
        attr.type === "JSXAttribute" &&
        (attr.name as Node).type === "JSXIdentifier" &&
        (attr.name as Node).name === SOURCE_LOC_ATTR,
    );
    if (already) return;

    // Hinter dem Tag-Namen einfügen; bei <Image<T>> hinter den Typargumenten.
    const typeArgs = (opening.typeArguments ?? opening.typeParameters) as Node | null | undefined;
    const pos = typeArgs ? typeArgs.end : name.end;
    const { line, column } = opening.loc.start;
    inserts.push({ pos, text: ` ${SOURCE_LOC_ATTR}="${file}:${line}:${column}"` });
  });

  if (inserts.length === 0) return code;

  // Von hinten nach vorn spleißen, damit frühere Offsets gültig bleiben.
  inserts.sort((a, b) => b.pos - a.pos);
  let out = code;
  for (const { pos, text } of inserts) out = out.slice(0, pos) + text + out.slice(pos);
  return out;
}
