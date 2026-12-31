import { parse } from "@babel/parser";
import { describe, expect, it } from "vitest";
import { planViteSetupEdits, type SetupFileResult } from "./setup";

const ORIGIN = "https://studio.editkraft.com";
const BRIDGE = `<EditkraftSourceBridge studioOrigins={["${ORIGIN}"]} />`;

const CONFIG = `import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
});
`;

const MAIN = `import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
`;

function parses(code: string, filePath: string) {
  const plugins = /\.tsx$/.test(filePath)
    ? (["jsx", "typescript"] as const)
    : /\.(ts|mts)$/.test(filePath)
      ? (["typescript"] as const)
      : (["jsx"] as const);
  expect(() => parse(code, { sourceType: "module", plugins: [...plugins] })).not.toThrow();
}

function edited(result: SetupFileResult): string {
  expect(result.status).toBe("edited");
  return (result as { content: string }).content;
}

const config = (source: string, path = "vite.config.ts") =>
  planViteSetupEdits({
    viteConfigSource: source,
    viteConfigPath: path,
    entrySource: MAIN,
    entryPath: "src/main.tsx",
    studioOrigin: ORIGIN,
  }).viteConfig;

const entry = (source: string, path = "src/main.tsx", studioOrigin = ORIGIN) =>
  planViteSetupEdits({
    viteConfigSource: CONFIG,
    viteConfigPath: "vite.config.ts",
    entrySource: source,
    entryPath: path,
    studioOrigin,
  }).entry;

describe("planViteSetupEdits – Vite-Config", () => {
  it("Standardform: defineConfig({ plugins: [react()] })", () => {
    const out = edited(config(CONFIG));
    expect(out).toBe(`import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { editkraftSource } from "@editkraft/react/source/vite";

export default defineConfig({
  plugins: [editkraftSource(), react()],
});
`);
    parses(out, "vite.config.ts");
  });

  it("Lovable-Form: Funktions-Config, mehrzeiliges Array mit bedingtem Plugin", () => {
    const src = `import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
  },
  plugins: [
    react(),
    mode === 'development' &&
    componentTagger(),
  ].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
}));
`;
    const out = edited(config(src));
    expect(out).toContain(`  plugins: [\n    editkraftSource(),\n    react(),\n    mode === 'development' &&\n    componentTagger(),\n  ].filter(Boolean),`);
    expect(out).toContain(`import { componentTagger } from "lovable-tagger";\nimport { editkraftSource } from "@editkraft/react/source/vite";\n`);
    parses(out, "vite.config.ts");
  });

  it("Funktionsform mit Block und genau einem return", () => {
    const src = `import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(async ({ mode }) => {
  const env = loadEnv(mode, process.cwd())
  return {
    plugins: [react()],
    define: { __API__: JSON.stringify(env.VITE_API) },
  }
})
`;
    const out = edited(config(src));
    // Stil der Datei: einfache Anführungszeichen, keine Semikolons.
    expect(out).toContain(`import { editkraftSource } from '@editkraft/react/source/vite'\n`);
    expect(out).toContain(`    plugins: [editkraftSource(), react()],`);
    parses(out, "vite.config.ts");
  });

  it("nacktes Objekt (.js), `satisfies`, Top-Level-Konstante, leeres Array (.mjs)", () => {
    const bare = edited(config(`import react from "@vitejs/plugin-react";\n\nexport default {\n  plugins: [react()],\n};\n`, "vite.config.js"));
    expect(bare).toContain(`plugins: [editkraftSource(), react()],`);
    parses(bare, "vite.config.js");

    const sat = edited(
      config(`import type { UserConfig } from "vite";\nimport react from "@vitejs/plugin-react";\n\nexport default {\n  plugins: [react()],\n} satisfies UserConfig;\n`),
    );
    expect(sat).toContain(`plugins: [editkraftSource(), react()],\n} satisfies UserConfig;`);
    parses(sat, "vite.config.ts");

    const constant = edited(
      config(`import { defineConfig } from "vite";\nimport react from "@vitejs/plugin-react";\n\nconst config = defineConfig({ plugins: [react()] });\n\nexport default config;\n`),
    );
    expect(constant).toContain(`const config = defineConfig({ plugins: [editkraftSource(), react()] });`);
    parses(constant, "vite.config.ts");

    const empty = edited(config(`export default { plugins: [] };\n`, "vite.config.mjs"));
    expect(empty).toBe(`import { editkraftSource } from "@editkraft/react/source/vite";\n\nexport default { plugins: [editkraftSource()] };\n`);
    parses(empty, "vite.config.mjs");
  });

  it("behält CRLF und Tabs bei", () => {
    const src = `import react from "@vitejs/plugin-react";\r\nexport default {\r\n\tplugins: [\r\n\t\treact(),\r\n\t],\r\n};\r\n`;
    const out = edited(config(src, "vite.config.mts"));
    expect(out).toBe(
      `import react from "@vitejs/plugin-react";\r\nimport { editkraftSource } from "@editkraft/react/source/vite";\r\nexport default {\r\n\tplugins: [\r\n\t\teditkraftSource(),\r\n\t\treact(),\r\n\t],\r\n};\r\n`,
    );
  });

  it("ist idempotent", () => {
    const once = edited(config(CONFIG));
    expect(config(once)).toEqual({ status: "unchanged", path: "vite.config.ts", content: once });
  });

  it.each([
    ["Syntaxfehler", `export default {`, "vite.config.ts", "parse-error"],
    ["kein Default-Export", `export const config = {};\n`, "vite.config.ts", "no-config-export"],
    ["CommonJS", `module.exports = { plugins: [] };\n`, "vite.config.js", "no-config-export"],
    [".cjs", `module.exports = { plugins: [] };\n`, "vite.config.cjs", "unsupported-file-type"],
    ["let mit späterer Neuzuweisung", `import { defineConfig } from "vite";\nlet c = { plugins: [a()] };\nc = { plugins: [] };\nexport default defineConfig(c);\n`, "vite.config.ts", "unsupported-config-export"],
    ["let ohne Neuzuweisung (nicht beweisbar konstant)", `import { defineConfig } from "vite";\nlet c = { plugins: [] };\nexport default c;\n`, "vite.config.ts", "unsupported-config-export"],
    ["var", `import { defineConfig } from "vite";\nvar c = defineConfig({ plugins: [] });\nexport default c;\n`, "vite.config.ts", "unsupported-config-export"],
    ["mergeConfig", `import { mergeConfig } from "vite";\nimport base from "./base";\nexport default mergeConfig(base, { plugins: [] });\n`, "vite.config.ts", "unsupported-config-export"],
    ["mehrere returns", `import { defineConfig } from "vite";\nexport default defineConfig(({ mode }) => {\n  if (mode === "x") return { plugins: [] };\n  return { plugins: [] };\n});\n`, "vite.config.ts", "unsupported-config-export"],
    ["return einer lokalen Variable", `import { defineConfig } from "vite";\nexport default defineConfig(() => {\n  const c = { plugins: [] };\n  return c;\n});\n`, "vite.config.ts", "unsupported-config-export"],
    ["kein plugins-Key", `export default { server: { port: 3000 } };\n`, "vite.config.ts", "no-plugins-array"],
    ["plugins ist kein Array-Literal", `import plugins from "./plugins";\nexport default { plugins };\n`, "vite.config.ts", "no-plugins-array"],
    ["plugins aus einem Funktionsaufruf", `export default { plugins: makePlugins().filter(Boolean) };\n`, "vite.config.ts", "no-plugins-array"],
    ["Name schon belegt", `const editkraftSource = () => null;\nexport default { plugins: [] };\n`, "vite.config.ts", "name-conflict"],
    ["Import ohne Aufruf", `import { editkraftSource } from "@editkraft/react/source/vite";\nexport default { plugins: [] };\n`, "vite.config.ts", "name-conflict"],
  ])("gibt bei %s ein manual-Ergebnis zurück", (_label, src, path, reason) => {
    const result = config(src, path);
    expect(result).toMatchObject({ status: "manual", path, reason });
    expect(result.status === "manual" && result.instructions).toContain("editkraftSource()");
    expect(result.status === "manual" && result.instructions).toContain("@editkraft/react/source/vite");
  });
});

describe("planViteSetupEdits – Wurzel-JSX-Baum", () => {
  it("src/main.tsx: letztes Kind von <StrictMode>", () => {
    const out = edited(entry(MAIN));
    expect(out).toBe(`import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";
import { EditkraftSourceBridge } from "@editkraft/react/source/client";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
    ${BRIDGE}
  </StrictMode>,
);
`);
    parses(out, "src/main.tsx");
  });

  it("src/main.tsx (Lovable): render(<App />) wird in ein Fragment gepackt", () => {
    const src = `import { createRoot } from "react-dom/client";\nimport App from "./App.tsx";\nimport "./index.css";\n\ncreateRoot(document.getElementById("root")!).render(<App />);\n`;
    const out = edited(entry(src));
    expect(out).toContain(`.render(<><App />${BRIDGE}</>);`);
    parses(out, "src/main.tsx");
  });

  it("React.StrictMode, ReactDOM.render und hydrateRoot", () => {
    const legacy = edited(
      entry(`import React from 'react'\nimport ReactDOM from 'react-dom'\nimport App from './App'\n\nReactDOM.render(\n  <React.StrictMode>\n    <App />\n  </React.StrictMode>,\n  document.getElementById('root')\n)\n`, "src/main.jsx"),
    );
    expect(legacy).toContain(`    <App />\n    ${BRIDGE}\n  </React.StrictMode>,`);
    expect(legacy).toContain(`import { EditkraftSourceBridge } from '@editkraft/react/source/client'\n`);
    parses(legacy, "src/main.jsx");

    const hydrate = edited(
      entry(`import { hydrateRoot } from "react-dom/client";\nimport App from "./App";\n\nhydrateRoot(document.getElementById("root")!, <App />);\n`),
    );
    expect(hydrate).toContain(`hydrateRoot(document.getElementById("root")!, <><App />${BRIDGE}</>);`);
    parses(hydrate, "src/main.tsx");
  });

  it("src/App.tsx (Lovable): der äußerste Provider wird umhüllt, nicht betreten", () => {
    const src = `import { Toaster } from "@/components/ui/toaster";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import Index from "./pages/Index";

const queryClient = new QueryClient();

const App = () => (
  <QueryClientProvider client={queryClient}>
    <Toaster />
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Index />} />
      </Routes>
    </BrowserRouter>
  </QueryClientProvider>
);

export default App;
`;
    const out = edited(entry(src, "src/App.tsx"));
    expect(out).toContain(
      `const App = () => (\n  <>\n  <QueryClientProvider client={queryClient}>\n    <Toaster />`,
    );
    expect(out).toContain(`    </BrowserRouter>\n  </QueryClientProvider>\n  ${BRIDGE}\n  </>\n);`);
    expect(out.split("EditkraftSourceBridge").length - 1).toBe(2); // Import + ein Element
    parses(out, "src/App.tsx");
  });

  it("Funktionskomponente: Fragment wird betreten; Host-Element und Context.Provider werden umhüllt", () => {
    const fragment = edited(
      entry(`export default function App() {\n  return (\n    <>\n      <Header />\n      <Main />\n    </>\n  );\n}\n`, "src/App.tsx"),
    );
    expect(fragment).toContain(`      <Main />\n      ${BRIDGE}\n    </>`);
    parses(fragment, "src/App.tsx");

    const host = edited(entry(`function App() {\n  return <div className="app"><Main /></div>;\n}\n\nexport default App;\n`, "src/App.jsx"));
    expect(host).toContain(`return <><div className="app"><Main /></div>${BRIDGE}</>;`);
    parses(host, "src/App.jsx");

    const member = edited(
      entry(`export default function App() {\n\treturn (\n\t\t<Theme.Provider value="dark">\n\t\t\t<Main />\n\t\t</Theme.Provider>\n\t);\n}\n`, "src/App.tsx"),
    );
    expect(member).toContain(
      `\t\t<>\n\t\t<Theme.Provider value="dark">\n\t\t\t<Main />\n\t\t</Theme.Provider>\n\t\t${BRIDGE}\n\t\t</>`,
    );

    const named = edited(
      entry(`import { Fragment } from "react";\nexport default function App() {\n  return (\n    <Fragment>\n      <Main />\n    </Fragment>\n  );\n}\n`, "src/App.tsx"),
    );
    expect(named).toContain(`      <Main />\n      ${BRIDGE}\n    </Fragment>`);
    parses(named, "src/App.tsx");
    const react = edited(
      entry(`import React from "react";\nexport default () => <React.Fragment><Main /></React.Fragment>;\n`, "src/App.tsx"),
    );
    expect(react).toContain(`<React.Fragment><Main />${BRIDGE}</React.Fragment>`);
    parses(member, "src/App.tsx");
  });

  it("<Routes> als Wurzel nimmt keine fremden Kinder: mehrzeilig in ein Fragment gepackt", () => {
    const src = `import { Routes, Route } from "react-router-dom";

export default function App() {
  if (!ready) return null;
  return (
    <Routes>
      <Route path="/" element={<Home />} />
    </Routes>
  );
}
`;
    const out = edited(entry(src, "src/App.tsx"));
    expect(out).toContain(`  return (
    <>
    <Routes>
      <Route path="/" element={<Home />} />
    </Routes>
    ${BRIDGE}
    </>
  );`);
    parses(out, "src/App.tsx");
  });

  it.each([
    // Funktion als Kind: ein zweites Kind macht aus `children` ein Array → Laufzeitfehler.
    ["render-prop provider", `createRoot(el).render(<AuthProvider>{(user) => <App user={user} />}</AuthProvider>);`],
    // Children.only-Konsumenten (react-redux < 6, Radix Slot, …).
    ["single-child provider", `ReactDOM.render(<Provider store={store}><App /></Provider>, el);`],
    ["context provider", `createRoot(el).render(<Ctx.Provider value={1}><App /></Ctx.Provider>);`],
    ["router", `createRoot(el).render(<BrowserRouter><App /></BrowserRouter>);`],
    ["suspense", `createRoot(el).render(<Suspense fallback={null}><App /></Suspense>);`],
    ["fremdes Fragment-Lookalike", `createRoot(el).render(<Foo.Fragment><App /></Foo.Fragment>);`],
    // Host-Elemente mit eingeschränkten Kindern.
    ["select", `export default function App() { return <select>{options}</select>; }`],
    ["table", `export default function App() { return <table><tbody>{rows}</tbody></table>; }`],
    ["textarea", `export default function App() { return <textarea>{value}</textarea>; }`],
  ])("fügt kein Kind in %s ein, sondern umhüllt die Wurzel", (_label, code) => {
    const src = code.startsWith("export default") ? `${code}\n` : `import App from "./App";\n${code}\n`;
    const out = edited(entry(src, "src/main.tsx"));
    const root = /<(?:AuthProvider|Provider|Ctx\.Provider|BrowserRouter|Suspense|Foo\.Fragment|select|table|textarea)[\s\S]*<\/(?:AuthProvider|Provider|Ctx\.Provider|BrowserRouter|Suspense|Foo\.Fragment|select|table|textarea)>/.exec(src)![0];
    // Die Wurzel steht unverändert im Ergebnis, die Bridge direkt dahinter im Fragment.
    expect(out).toContain(`<>${root}${BRIDGE}</>`);
    parses(out, "src/main.tsx");
  });

  it("unbekannte Wrapper-Komponente als Wurzel wird nicht betreten, sondern umhüllt", () => {
    const out = edited(entry(`export default () => <Layout><Main /></Layout>;\n`, "src/App.tsx"));
    expect(out).toContain(`export default () => <><Layout><Main /></Layout>${BRIDGE}</>;`);
    parses(out, "src/App.tsx");
  });

  it("ist idempotent", () => {
    const once = edited(entry(MAIN));
    expect(entry(once)).toEqual({ status: "unchanged", path: "src/main.tsx", content: once });
  });

  it.each([
    ["Syntaxfehler", `export default function App() { return <div>; }`, "src/App.tsx", ORIGIN, "parse-error"],
    [".ts-Datei", `export const x = 1;\n`, "src/main.ts", ORIGIN, "unsupported-file-type"],
    ["kein render, kein Default-Export", `export function App() { return <div />; }\n`, "src/App.tsx", ORIGIN, "no-render-root"],
    ["render mit Variable statt JSX", `import { createRoot } from "react-dom/client";\nconst tree = make();\ncreateRoot(el).render(tree);\n`, "src/main.tsx", ORIGIN, "no-render-root"],
    ["zwei render-Aufrufe", `createRoot(a).render(<A />);\ncreateRoot(b).render(<B />);\n`, "src/main.tsx", ORIGIN, "multiple-render-roots"],
    ["zwei JSX-returns", `export default function App() {\n  if (x) return <A />;\n  return <B />;\n}\n`, "src/App.tsx", ORIGIN, "multiple-render-roots"],
    ["bedingter Ausdruck als Rückgabe", `export default function App() {\n  return x ? <A /> : <B />;\n}\n`, "src/App.tsx", ORIGIN, "no-render-root"],
    ["Klassenkomponente", `export default class App extends React.Component {\n  render() { return <div />; }\n}\n`, "src/App.tsx", ORIGIN, "no-render-root"],
    ["Bridge importiert, aber nicht gerendert", `import { EditkraftSourceBridge } from "@editkraft/react/source/client";\ncreateRoot(el).render(<App />);\n`, "src/main.tsx", ORIGIN, "name-conflict"],
    ["Next-Einstieg der Bridge schon gerendert", `import { EditkraftSourceBridge } from "@editkraft/react/source";\ncreateRoot(el).render(<><App /><EditkraftSourceBridge studioOrigins={[]} /></>);\n`, "src/main.tsx", ORIGIN, "name-conflict"],
    ["Origin mit Pfad", MAIN, "src/main.tsx", "https://studio.editkraft.com/", "invalid-studio-origin"],
    ["Origin mit Wildcard", MAIN, "src/main.tsx", "https://*.editkraft.com", "invalid-studio-origin"],
  ])("gibt bei %s ein manual-Ergebnis zurück", (_label, src, path, origin, reason) => {
    const result = entry(src, path, origin);
    expect(result).toMatchObject({ status: "manual", path, reason });
    expect(result.status === "manual" && result.instructions).toContain("@editkraft/react/source/client");
    expect(result.status === "manual" && result.instructions).toContain("<EditkraftSourceBridge studioOrigins=");
  });

  it("`manual` im Plan, sobald eine Datei Handarbeit braucht", () => {
    const ok = planViteSetupEdits({
      viteConfigSource: CONFIG,
      viteConfigPath: "vite.config.ts",
      entrySource: MAIN,
      entryPath: "src/main.tsx",
      studioOrigin: ORIGIN,
    });
    expect(ok.manual).toBe(false);
    const bad = planViteSetupEdits({
      viteConfigSource: `export default {};\n`,
      viteConfigPath: "vite.config.ts",
      entrySource: MAIN,
      entryPath: "src/main.tsx",
      studioOrigin: ORIGIN,
    });
    expect(bad.manual).toBe(true);
    expect(bad.entry.status).toBe("edited");
  });

  it("Fuzz: jede Ausgabe parst – oder es ist ein manual-Ergebnis", () => {
    const roots = [
      `<App />`,
      `<StrictMode><App /></StrictMode>`,
      `<>\n    <App />\n  </>`,
      `<Suspense fallback={<p>…</p>}>\n    <App />\n  </Suspense>`,
      `<Routes><Route path="/" element={<A />} /></Routes>`,
      `<Foo.Bar>\n    {\`multi\nline\`}\n  </Foo.Bar>`,
      `<main>{children}</main>`,
    ];
    const shells = [
      (root: string) => `createRoot(el).render(${root});\n`,
      (root: string) => `createRoot(el).render(\n  ${root},\n);\n`,
      (root: string) => `export default function App() {\n  return (\n  ${root}\n  );\n}\n`,
      (root: string) => `const App = () => ${root};\nexport default App;\n`,
      (root: string) => `export default function App() { return ${root} }\n`,
    ];
    for (const root of roots) {
      for (const shell of shells) {
        const result = entry(shell(root), "src/x.tsx");
        if (result.status === "manual") continue;
        const out = edited(result);
        parses(out, "src/x.tsx");
        expect(out.split("<EditkraftSourceBridge").length - 1).toBe(1);
        expect(entry(out, "src/x.tsx").status).toBe("unchanged");
      }
    }
  });
});
