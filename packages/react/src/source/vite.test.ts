import { afterEach, describe, expect, it, vi } from "vitest";
import { annotateSource } from "./annotate";
import { editkraftSource } from "./vite";

afterEach(() => vi.unstubAllEnvs());

const CODE = `export const A = () => (
  <main>
    <h1>Hello</h1> <p>© {year} {name}</p>
    <img src="/a.png" alt="" />
  </main>
);
`;

function plugin(options: Parameters<typeof editkraftSource>[0] = {}, viteRoot = "/repo") {
  const instance = editkraftSource(options);
  instance.configResolved({ root: viteRoot });
  return instance;
}

/** Minimaler VLQ-Decoder: liefert pro generierter Zeile [genCol, srcLine, srcCol]. */
function decode(mappings: string): [number, number, number][][] {
  const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let srcLine = 0;
  let srcCol = 0;
  return mappings.split(";").map((line) => {
    let genCol = 0;
    const segments: [number, number, number][] = [];
    for (const segment of line.split(",").filter(Boolean)) {
      const values: number[] = [];
      let shift = 0;
      let value = 0;
      for (const char of segment) {
        const digit = B64.indexOf(char);
        value += (digit & 31) << shift;
        if (digit & 32) shift += 5;
        else {
          values.push(value & 1 ? -(value >> 1) : value >> 1);
          shift = 0;
          value = 0;
        }
      }
      genCol += values[0]!;
      srcLine += values[2] ?? 0;
      srcCol += values[3] ?? 0;
      segments.push([genCol, srcLine, srcCol]);
    }
    return segments;
  });
}

describe("editkraftSource (Vite-Plugin)", () => {
  it("läuft vor dem React-Plugin und trägt einen stabilen Namen", () => {
    const instance = plugin({ enabled: true });
    expect(instance.enforce).toBe("pre");
    expect(instance.name).toBe("editkraft:source");
  });

  it("annotiert Projektdateien identisch zu annotateSource, Pfade relativ zum Vite-root", () => {
    const result = plugin({ enabled: true }).transform(CODE, "/repo/src/App.tsx");
    expect(result?.code).toBe(annotateSource(CODE, "src/App.tsx"));
    expect(result?.code).toContain(`<h1 data-ek-loc="src/App.tsx:3:4">Hello</h1>`);
    expect(result?.code).toContain(`data-ek-mixed="1"`);
    // Zeilennummern bleiben erhalten.
    expect(result!.code.split("\n").length).toBe(CODE.split("\n").length);
  });

  it("entfernt HMR-/Versions-Queries, überspringt ?raw/?url und virtuelle Module", () => {
    const instance = plugin({ enabled: true });
    expect(instance.transform(CODE, "/repo/src/App.tsx?t=1700000000000")?.code).toContain(
      `data-ek-loc="src/App.tsx:3:4"`,
    );
    expect(instance.transform(CODE, "/repo/src/App.tsx?v=abc123")?.code).toContain("data-ek-loc");
    expect(instance.transform(CODE, "/repo/src/App.tsx?raw")).toBeNull();
    expect(instance.transform(CODE, "/repo/src/App.tsx?url")).toBeNull();
    expect(instance.transform(CODE, "\0virtual:thing.tsx")).toBeNull();
  });

  it("fasst node_modules, Dateien außerhalb des Roots und Nicht-JSX-Dateien nicht an", () => {
    const instance = plugin({ enabled: true });
    expect(instance.transform(CODE, "/repo/node_modules/pkg/a.jsx")).toBeNull();
    expect(instance.transform(CODE, "/other/src/App.tsx")).toBeNull();
    expect(instance.transform(CODE, "/repo/src/util.ts")).toBeNull();
    expect(instance.transform(`export const x = 1;`, "/repo/src/x.tsx")).toBeNull();
    expect(instance.transform(`export const A = () => <p>{`, "/repo/src/broken.tsx")).toBeNull();
  });

  it("Monorepo: `root` (absolut oder relativ zum Vite-root) bestimmt die Pfade", () => {
    const absolute = plugin({ enabled: true, root: "/repo" }, "/repo/apps/web");
    expect(absolute.transform(CODE, "/repo/apps/web/src/App.tsx")?.code).toContain(
      `data-ek-loc="apps/web/src/App.tsx:3:4"`,
    );
    expect(absolute.transform(CODE, "/repo/packages/ui/src/hero.tsx")?.code).toContain(
      `data-ek-loc="packages/ui/src/hero.tsx:3:4"`,
    );
    const relative = plugin({ enabled: true, root: "../.." }, "/repo/apps/web");
    expect(relative.transform(CODE, "/repo/apps/web/src/App.tsx")?.code).toContain(
      `data-ek-loc="apps/web/src/App.tsx:3:4"`,
    );
  });

  it("liefert eine Source-Map: jede Stelle hinter einem eingefügten Attribut zeigt auf ihre Originalspalte", () => {
    const id = "/repo/src/App.tsx";
    const result = plugin({ enabled: true }).transform(CODE, id)!;
    expect(result.map.version).toBe(3);
    expect(result.map.sources).toEqual([id]);

    const lines = decode(result.map.mappings);
    const genLines = result.code.split("\n");
    const srcLines = CODE.split("\n");
    expect(lines.length).toBe(genLines.length);
    let checked = 0;
    lines.forEach((segments, lineIndex) => {
      for (const [genCol, srcLine, srcCol] of segments) {
        // Zeilen bleiben identisch …
        expect(srcLine).toBe(lineIndex);
        // … und an der gemappten Stelle steht in beiden Texten dasselbe Zeichen.
        expect(genLines[lineIndex]![genCol]).toBe(srcLines[srcLine]![srcCol]);
        checked++;
      }
    });
    expect(checked).toBeGreaterThan(20);

    // Konkret: `>Hello` hinter dem Attribut von <h1> (Zeile 3) zeigt auf Spalte 7.
    const gen = genLines[2]!.indexOf(">Hello");
    const before = lines[2]!.filter(([genCol]) => genCol <= gen).at(-1)!;
    expect(before[2] + (gen - before[0])).toBe(srcLines[2]!.indexOf(">Hello"));
    // Das zweite Element derselben Zeile liegt hinter ZWEI Einfügungen.
    const second = genLines[2]!.indexOf("<p ");
    const segment = lines[2]!.filter(([genCol]) => genCol <= second).at(-1)!;
    expect(segment[2] + (second - segment[0])).toBe(srcLines[2]!.indexOf("<p>"));
  });

  it("Aktivierung: options.enabled > EDITKRAFT_SOURCE > Preview-Erkennung", () => {
    const run = (options = {}) => editkraftSource(options).transform(CODE, `${process.cwd()}/src/App.tsx`);
    for (const name of ["EDITKRAFT_SOURCE", "VERCEL_ENV", "NETLIFY", "CONTEXT", "CF_PAGES"]) vi.stubEnv(name, "");
    expect(run()).toBeNull(); // lokal: aus

    vi.stubEnv("VERCEL_ENV", "preview");
    expect(run()).not.toBeNull();
    vi.stubEnv("VERCEL_ENV", "production");
    expect(run()).toBeNull();
    vi.stubEnv("VERCEL_ENV", "");

    vi.stubEnv("NETLIFY", "true");
    vi.stubEnv("CONTEXT", "deploy-preview");
    expect(run()).not.toBeNull();
    vi.stubEnv("CONTEXT", "production");
    expect(run()).toBeNull();
    vi.stubEnv("NETLIFY", "");

    vi.stubEnv("CF_PAGES", "1"); // Cloudflare Pages: nur explizit
    expect(run()).toBeNull();
    vi.stubEnv("EDITKRAFT_SOURCE", "1");
    expect(run()).not.toBeNull();

    expect(run({ enabled: false })).toBeNull();
    vi.stubEnv("EDITKRAFT_SOURCE", "0");
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(run()).toBeNull();
    expect(run({ enabled: true })).not.toBeNull();
  });
});
