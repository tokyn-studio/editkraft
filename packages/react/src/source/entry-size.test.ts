// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { build, type Metafile } from "esbuild";
import { describe, expect, it } from "vitest";

/**
 * Größenbudget der Bridge-Einstiege. `<EditkraftSourceBridge>` steht im
 * Root-Layout und landet damit im statischen Bundle JEDER Seite der Kundenseite –
 * auch für normale Besucher, für die die Bridge nichts tut. Dort darf nur der
 * winzige Einstieg liegen (iframe-Check + Handshake); der Kern (Editor, Toolbar,
 * Sanitizer) wird per `import()` erst im Studio-iframe nachgeladen, und Zod
 * (`@editkraft/schema`) gehört in keinen der beiden Teile.
 *
 * Gebündelt wird hier wie beim Kunden: alles außer React/Next wird aufgelöst,
 * auch `@editkraft/schema` – ein versehentlicher statischer Import fiele auf.
 */

const ENTRY_BUDGET_GZIP = 2048;
const here = __dirname;

async function bundle(entry: string) {
  const result = await build({
    entryPoints: [path.join(here, entry)],
    bundle: true,
    splitting: true,
    format: "esm",
    minify: true,
    write: false,
    metafile: true,
    outdir: "out",
    platform: "browser",
    target: "es2020",
    jsx: "automatic",
    external: ["react", "react-dom", "react/jsx-runtime", "next", "next/*"],
    logLevel: "silent",
  });
  const meta = result.metafile as Metafile;
  const texts = new Map(result.outputFiles.map((file) => [path.relative(process.cwd(), file.path), file.text]));
  const entryKey = Object.keys(meta.outputs).find((key) => meta.outputs[key]!.entryPoint !== undefined)!;

  // Statischer Graph des Einstiegs: der Einstiegs-Chunk plus alles, was er per
  // `import-statement` (nicht `dynamic-import`) nachzieht.
  const staticKeys = new Set<string>();
  const visit = (key: string) => {
    if (staticKeys.has(key)) return;
    staticKeys.add(key);
    for (const imported of meta.outputs[key]!.imports) {
      if (imported.kind === "import-statement" && !imported.external) visit(imported.path);
    }
  };
  visit(entryKey);
  const dynamicKeys = Object.keys(meta.outputs).filter((key) => !staticKeys.has(key));

  const inputsOf = (keys: Iterable<string>) => [...keys].flatMap((key) => Object.keys(meta.outputs[key]!.inputs));
  const textOf = (keys: Iterable<string>) => [...keys].map((key) => texts.get(key) ?? "").join("\n");
  return {
    staticInputs: inputsOf(staticKeys),
    staticCode: textOf(staticKeys),
    staticGzip: gzipSync(Buffer.from(textOf(staticKeys))).length,
    dynamicInputs: inputsOf(dynamicKeys),
    dynamicGzip: gzipSync(Buffer.from(textOf(dynamicKeys))).length,
    dynamicImports: meta.outputs[entryKey]!.imports.filter((imported) => imported.kind === "dynamic-import"),
  };
}

const isZod = (input: string) => /(^|\/)node_modules\/(\.pnpm\/[^/]+\/node_modules\/)?zod\//.test(input);
const isSchema = (input: string) => /(^|\/)packages\/schema\//.test(input) || /@editkraft\/schema/.test(input);

describe.each([
  ["@editkraft/react/source (Next)", "bridge.tsx"],
  ["@editkraft/react/source/client (routerunabhängig)", "client.tsx"],
])("Bundle-Budget: %s", (_label, entry) => {
  it(`statischer Einstieg ≤ ${ENTRY_BUDGET_GZIP} B gzip, ohne Zod, ohne Schema, ohne Kern`, async () => {
    const result = await bundle(entry);
    expect(result.staticGzip).toBeLessThanOrEqual(ENTRY_BUDGET_GZIP);
    expect(result.staticInputs.filter(isZod)).toEqual([]);
    expect(result.staticInputs.filter(isSchema)).toEqual([]);
    expect(result.staticInputs.filter((input) => /bridge-core|rich\.ts|git-protocol/.test(input))).toEqual([]);
    expect(result.staticCode).not.toMatch(/zod|ZodError/i);
    // Nur diese Quellen dürfen im Einstieg stecken.
    expect(result.staticInputs.map((input) => path.basename(input)).sort()).toEqual(
      [entry, "bridge-entry.ts", "git-hello.ts"].sort(),
    );
  });

  it("der Kern ist ein eigener, dynamisch geladener Chunk – ebenfalls ohne Zod", async () => {
    const result = await bundle(entry);
    expect(result.dynamicImports).toHaveLength(1);
    expect(result.dynamicInputs.some((input) => input.endsWith("bridge-core.tsx"))).toBe(true);
    expect(result.dynamicInputs.filter(isZod)).toEqual([]);
    // Vom Schema nur der Zod-freie Validator.
    expect(result.dynamicInputs.filter(isSchema).every((input) => /rich-html/.test(input))).toBe(true);
    // Vorher lagen ~28 KB gzip (inkl. Zod) im statischen Bundle; der Kern allein bleibt deutlich darunter.
    // 18 → 18,5 KB: Auskunft des Studios, welche Listen-Werkzeuge erlaubt sind.
    // 18,5 → 19 KB: Hinweis bei gleich aussehenden Einträgen. Lädt nur im Studio-iframe, nie bei Besuchern;
    // dort gilt weiter ENTRY_BUDGET_GZIP.
    // 19 → 27 KB: Auswahl-Modell (`ek:git-canvas`) samt Textzeilen, Vorschau und Tastatur. Die Oberfläche in der Seite (Pill, Leisten) muss für ältere
    // Studios daneben bestehen bleiben; entfällt sie einmal, sinkt das Budget wieder.
    // 27 → 27,25 KB: die Auswahl nennt die Stelle von Linkziel und Alt-Text (Nachfrage des Studios vor der Eingabe).
    expect(result.dynamicGzip).toBeLessThan(27.25 * 1024);
  });
});

// Das gebaute Paket (falls vorhanden): der Einstieg verweist per import() auf die
// separate Kern-Datei und bindet weder sie noch das Schema statisch ein.
const dist = path.join(here, "../../dist");
describe.skipIf(!existsSync(path.join(dist, "source-core.js")))("dist: Einstiege laden den Kern dynamisch", () => {
  // Auch die CJS-Einstiege laden per nativem import() die ESM-Datei des Kerns.
  it.each([
    ["source.js", /import\(['"]\.\/source-core\.js['"]\)/],
    ["source-client.js", /import\(['"]\.\/source-core\.js['"]\)/],
    ["source.cjs", /import\(['"]\.\/source-core\.js['"]\)/],
    ["source-client.cjs", /import\(['"]\.\/source-core\.js['"]\)/],
  ])("%s", (file, lazy) => {
    const code = readFileSync(path.join(dist, file), "utf8");
    expect(code.startsWith('"use client"')).toBe(true);
    expect(code).toMatch(lazy);
    expect(code).not.toMatch(/@editkraft\/schema|zod/);
    // Kein statischer Import des Kerns.
    expect(code).not.toMatch(/^import .*source-core/m);
    expect(code).not.toMatch(/require\(['"]\.\/source-core/);
    expect(gzipSync(readFileSync(path.join(dist, file))).length).toBeLessThanOrEqual(ENTRY_BUDGET_GZIP);
  });

  it.each(["source-core.js", "source-core.cjs"])("%s: kein Zod, vom Schema nur /rich-html", (file) => {
    const code = readFileSync(path.join(dist, file), "utf8");
    expect(code).toMatch(/@editkraft\/schema\/rich-html/);
    expect(code).not.toMatch(/["']@editkraft\/schema["']/);
    expect(code).not.toMatch(/["']zod["']/);
    expect(code).not.toMatch(/["']react["']/);
  });
});
