import { describe, expect, it } from "vitest";
import { annotateSource } from "./annotate";

const FILE = "app/page.tsx";

describe("annotateSource", () => {
  it("annotiert ein Element mit Text-Kind (Zeile 1-basiert, Spalte 0-basiert)", () => {
    const code = `export default function Page() {\n  return <h1 className="x">Hello</h1>;\n}\n`;
    expect(annotateSource(code, FILE)).toBe(
      `export default function Page() {\n  return <h1 data-ek-loc="app/page.tsx:2:9" className="x">Hello</h1>;\n}\n`,
    );
  });

  it("annotiert ein Element mit Expression-Kind", () => {
    const out = annotateSource(`const A = ({ t }) => <p>{t}</p>;`, "a.jsx");
    expect(out).toBe(`const A = ({ t }) => <p data-ek-loc="a.jsx:1:21">{t}</p>;`);
  });

  it("lässt reine Container, Whitespace-Kinder und JSX-Kommentare aus", () => {
    const code = [
      `const A = () => (`,
      `  <section>`,
      `    <div>`,
      `      {/* nur ein Kommentar */}`,
      `    </div>`,
      `    <p>Text <strong>fett</strong></p>`,
      `  </section>`,
      `);`,
    ].join("\n");
    const out = annotateSource(code, FILE);
    expect(out).not.toContain(`<section data-ek-loc`);
    expect(out).not.toContain(`<div data-ek-loc`);
    expect(out).toContain(`<p data-ek-loc="app/page.tsx:6:4">Text <strong data-ek-loc="app/page.tsx:6:12">fett</strong></p>`);
  });

  it("erhält alle Zeilennummern", () => {
    const code = `const A = () => (\n  <ul>\n    <li>\n      Eins\n    </li>\n    <li>{2}</li>\n  </ul>\n);\n`;
    const out = annotateSource(code, FILE);
    expect(out.split("\n").length).toBe(code.split("\n").length);
    expect(out.split("\n")[2]).toBe(`    <li data-ek-loc="app/page.tsx:3:4">`);
    expect(out.split("\n")[5]).toBe(`    <li data-ek-loc="app/page.tsx:6:4">{2}</li>`);
  });

  it("annotiert selbstschließende <img> und <Image>, aber keine anderen Komponenten", () => {
    const code = `import Image from "next/image";\nconst A = () => (\n  <>\n    <img src="/a.png" alt="" />\n    <Image src="/b.png" alt="" width={1} height={1} />\n    <Card title="x">Text</Card>\n    <motion.p>Text</motion.p>\n  </>\n);\n`;
    const out = annotateSource(code, FILE);
    expect(out).toContain(`<img data-ek-loc="app/page.tsx:4:4" src="/a.png" alt="" />`);
    expect(out).toContain(`<Image data-ek-loc="app/page.tsx:5:4" src="/b.png"`);
    expect(out).toContain(`<Card title="x">Text</Card>`);
    expect(out).toContain(`<motion.p>Text</motion.p>`);
  });

  it("kommt mit Fragmenten zurecht (Kurz- und Langform)", () => {
    const code = `import { Fragment } from "react";\nconst A = () => <><span>a</span><Fragment><em>b</em></Fragment></>;`;
    const out = annotateSource(code, FILE);
    expect(out).toContain(`<><span data-ek-loc="app/page.tsx:2:18">a</span><Fragment><em data-ek-loc=`);
  });

  it("parst TSX-Generics, Arrow-Functions mit Typparametern und Casts", () => {
    const code = [
      `"use client";`,
      `import { useState } from "react";`,
      `const identity = <T,>(value: T): T => value;`,
      `function List<T extends { id: string }>({ items }: { items: T[] }) {`,
      `  const [n] = useState<number>(0);`,
      `  const cmp = (a: number, b: number) => a < b && b > a;`,
      `  return <ul>{items.map((i) => <li key={i.id}>{String(n as number)}</li>)}</ul>;`,
      `}`,
      `export default List;`,
    ].join("\n");
    const out = annotateSource(code, "components/List.tsx");
    expect(out.startsWith(`"use client";\n`)).toBe(true);
    expect(out).toContain(`const identity = <T,>(value: T): T => value;`);
    expect(out).toContain(`<ul data-ek-loc="components/List.tsx:7:9">`);
    expect(out).toContain(`<li data-ek-loc="components/List.tsx:7:31" key={i.id}>`);
  });

  it("setzt das Attribut bei generischen Image-Komponenten hinter die Typargumente", () => {
    const out = annotateSource(`const A = () => <Image<string> src="/a.png" />;`, FILE);
    expect(out).toBe(`const A = () => <Image<string> data-ek-loc="app/page.tsx:1:16" src="/a.png" />;`);
  });

  it("überspringt Dokument-Gerüst (html/body/title/script/style)", () => {
    const code = `export default function L({ children }) {\n  return <html><head><title>T</title><style>{css}</style></head><body>{children}</body></html>;\n}`;
    expect(annotateSource(code, "app/layout.tsx")).toBe(code);
  });

  it("lässt Dateien ohne JSX und nicht parsebaren Code unverändert", () => {
    const plain = `export const add = (a: number, b: number): boolean => a < b;\n`;
    expect(annotateSource(plain, "lib/x.tsx")).toBe(plain);
    const broken = `const A = () => <p>oops</div>;`;
    expect(annotateSource(broken, FILE)).toBe(broken);
  });

  it("ist idempotent und respektiert vorhandene data-ek-loc", () => {
    const code = `const A = () => <div><p>Hi</p><img src="/a.png" /><span data-ek-loc="custom:1:0">x</span></div>;`;
    const once = annotateSource(code, FILE);
    expect(once).toContain(`<span data-ek-loc="custom:1:0">x</span>`);
    expect(annotateSource(once, FILE)).toBe(once);
  });

  it("normalisiert Windows-Pfade auf POSIX", () => {
    expect(annotateSource(`const A = () => <p>x</p>;`, "app\\page.tsx")).toContain(`data-ek-loc="app/page.tsx:1:16"`);
  });

  it("annotiert <Link> wie ein Host-Element (nur mit Text-/Expression-Kind)", () => {
    const code = [
      `import Link from "next/link";`,
      `const A = ({ label }) => (`,
      `  <nav>`,
      `    <Link href="/about">About us</Link>`,
      `    <Link href="/x" className="btn">{label}</Link>`,
      `    <Link href="/logo"><Logo /></Link>`,
      `    <Link href="/y"><span>Inner</span></Link>`,
      `  </nav>`,
      `);`,
    ].join("\n");
    const out = annotateSource(code, FILE);
    expect(out).toContain(`<Link data-ek-loc="app/page.tsx:4:4" href="/about">About us</Link>`);
    expect(out).toContain(`<Link data-ek-loc="app/page.tsx:5:4" href="/x" className="btn">{label}</Link>`);
    expect(out).toContain(`<Link href="/logo"><Logo /></Link>`);
    expect(out).toContain(`<Link href="/y"><span data-ek-loc="app/page.tsx:7:20">Inner</span></Link>`);
    expect(out.split("\n").length).toBe(code.split("\n").length);
  });

  it("markiert Host-Elemente mit dangerouslySetInnerHTML als data-ek-rich", () => {
    const code = [
      `const A = ({ html }) => (`,
      `  <section>`,
      `    <p className="intro" dangerouslySetInnerHTML={{ __html: html }} />`,
      `    <div dangerouslySetInnerHTML={{ __html: html }}></div>`,
      `    <Prose dangerouslySetInnerHTML={{ __html: html }} />`,
      `    <p>Plain</p>`,
      `  </section>`,
      `);`,
    ].join("\n");
    const out = annotateSource(code, FILE);
    expect(out).toContain(
      `<p data-ek-loc="app/page.tsx:3:4" data-ek-rich="1" className="intro" dangerouslySetInnerHTML={{ __html: html }} />`,
    );
    expect(out).toContain(`<div data-ek-loc="app/page.tsx:4:4" data-ek-rich="1" dangerouslySetInnerHTML`);
    expect(out).toContain(`<Prose dangerouslySetInnerHTML`); // Komponenten bleiben unberührt
    expect(out).toContain(`<p data-ek-loc="app/page.tsx:6:4">Plain</p>`);
    expect(annotateSource(out, FILE)).toBe(out); // idempotent
  });

  it("markiert zusammengesetzten Text als data-ek-mixed (mehrere Expressions oder Text + Expression)", () => {
    const code = [
      `const A = ({ year, name, city, title, t }) => (`,
      `  <footer>`,
      `    <p>© {year} {name} · {city}</p>`,
      `    <span>{name}{city}</span>`,
      `    <small>Copyright {year}</small>`,
      `    <h2>{title}</h2>`,
      `    <h3>{t("title")}</h3>`,
      `    <b>Plain text</b>`,
      `    <i>{/* note */}Only text</i>`,
      `    <em>{" "}{title}{" "}</em>`,
      `    <Link href="/x">Go to {name}</Link>`,
      `    <img alt={name + city} src="/a.png" />`,
      `    <div dangerouslySetInnerHTML={{ __html: title }} />`,
      `  </footer>`,
      `);`,
    ].join("\n");
    const out = annotateSource(code, FILE);
    expect(out).toContain(`<p data-ek-loc="app/page.tsx:3:4" data-ek-mixed="1">© {year}`);
    expect(out).toContain(`<span data-ek-loc="app/page.tsx:4:4" data-ek-mixed="1">{name}{city}</span>`);
    expect(out).toContain(`<small data-ek-loc="app/page.tsx:5:4" data-ek-mixed="1">Copyright {year}</small>`);
    // Einzelne Expression oder reiner Text bleiben editierbar.
    expect(out).toContain(`<h2 data-ek-loc="app/page.tsx:6:4">{title}</h2>`);
    expect(out).toContain(`<h3 data-ek-loc="app/page.tsx:7:4">{t("title")}</h3>`);
    expect(out).toContain(`<b data-ek-loc="app/page.tsx:8:4">Plain text</b>`);
    expect(out).toContain(`<i data-ek-loc="app/page.tsx:9:4">{/* note */}Only text</i>`);
    expect(out).toContain(`<em data-ek-loc="app/page.tsx:10:4">{" "}{title}{" "}</em>`);
    expect(out).toContain(`<Link data-ek-loc="app/page.tsx:11:4" data-ek-mixed="1" href="/x">Go to {name}</Link>`);
    expect(out).toContain(`<img data-ek-loc="app/page.tsx:12:4" alt={name + city}`);
    expect(out).toContain(`<div data-ek-loc="app/page.tsx:13:4" data-ek-rich="1" dangerouslySetInnerHTML`);
    expect(out.split("\n").length).toBe(code.split("\n").length);
    expect(annotateSource(out, FILE)).toBe(out); // idempotent
  });

  it("annotiert keine Elemente fremder Renderer (react-three-fiber): nur bekannte HTML-Tags", () => {
    // R3F löst `data-ek-loc` als Eigenschaftspfad auf dem three.js-Objekt auf → Absturz.
    for (const code of [
      "const x = <mesh position={[0, 0, 0]}>{children}</mesh>;",
      'const x = <group>{a}<meshStandardMaterial color="red" /></group>;',
      "const x = <primitive object={o}>{c}</primitive>;",
      "const x = <ambientLight>{x}</ambientLight>;",
      "const x = <unknowntag>text</unknowntag>;",
      "const x = <points><bufferGeometry>{attrs}</bufferGeometry></points>;",
    ]) {
      expect(annotateSource(code, "a.tsx"), code).toBe(code);
    }
    // HTML innerhalb einer R3F-Szene (drei: <Html>) bleibt normales HTML.
    expect(annotateSource("const x = <mesh><Html><p>Label</p></Html></mesh>;", "a.tsx")).toBe(
      'const x = <mesh><Html><p data-ek-loc="a.tsx:1:22">Label</p></Html></mesh>;',
    );
  });

  it("lässt SVG/MathML samt Teilbaum unberührt – auch gleichnamige Tags wie <a>, <title>, <text>", () => {
    for (const code of [
      "const x = <svg><title>t</title><text>hi</text></svg>;",
      'const x = <svg><a href="/x"><text>{label}</text></a><desc>d</desc></svg>;',
      "const x = <svg><g><tspan>{n}</tspan></g></svg>;",
      "const x = <math><mi>x</mi></math>;",
      // ohne <svg>-Vorfahren in dieser Datei: unbekannte Tags bleiben trotzdem unberührt
      "const x = <g><text>hi</text><tspan>{n}</tspan><circle>{c}</circle></g>;",
    ]) {
      expect(annotateSource(code, "a.tsx"), code).toBe(code);
    }
    // Davor und danach wird weiter annotiert.
    expect(annotateSource("const x = <div><p>a</p><svg><text>b</text></svg><p>c</p></div>;", "a.tsx")).toBe(
      'const x = <div><p data-ek-loc="a.tsx:1:15">a</p><svg><text>b</text></svg><p data-ek-loc="a.tsx:1:48">c</p></div>;',
    );
  });

  it("annotiert Custom Elements (Name mit Bindestrich), Link und Image weiterhin", () => {
    expect(annotateSource("const x = <my-el>{x}</my-el>;", "a.tsx")).toBe(
      'const x = <my-el data-ek-loc="a.tsx:1:10">{x}</my-el>;',
    );
    expect(annotateSource('const x = <Link href="/">Home</Link>;', "a.tsx")).toContain("<Link data-ek-loc=");
    expect(annotateSource('const x = <Image src={a} alt="" />;', "a.tsx")).toContain("<Image data-ek-loc=");
    expect(annotateSource('const x = <img src="/a.png" alt="" />;', "a.tsx")).toContain("<img data-ek-loc=");
  });

  it("annotiert Formularfelder und Tabellen-Gerüst nicht, Zellen und Überschriften schon", () => {
    for (const code of [
      "const x = <option>{x}</option>;",
      "const x = <textarea>{v}</textarea>;",
      "const x = <select>{opts}</select>;",
      "const x = <tbody>{rows}</tbody>;",
      "const x = <title>{t}</title>;",
    ]) {
      expect(annotateSource(code, "a.tsx"), code).toBe(code);
    }
    for (const tag of ["td", "th", "h1", "h6", "li", "button", "label", "figcaption", "blockquote", "summary"]) {
      expect(annotateSource(`const x = <${tag}>text</${tag}>;`, "a.tsx"), tag).toContain(`<${tag} data-ek-loc=`);
    }
  });

  it("skaliert linear: 20.000 Elemente in einer Datei", () => {
    const big = `export default function P(){return <div>${"<p className='x'>hello {name}</p>".repeat(20000)}</div>}`;
    const started = performance.now();
    const out = annotateSource(big, "a.tsx");
    const elapsed = performance.now() - started;
    expect(out.split("data-ek-loc=").length - 1).toBe(20000);
    // Stichprobe: Rest des Quelltexts unverändert.
    expect(out.replace(/ data-ek-(loc|mixed)="[^"]*"/g, "")).toBe(big);
    // Vorher (Spleißen pro Einfügung) > 2 s; großzügige Grenze gegen CI-Schwankungen.
    expect(elapsed).toBeLessThan(1500);
  });
});
