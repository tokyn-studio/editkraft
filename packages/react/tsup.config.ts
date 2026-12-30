import { readFileSync, writeFileSync } from "node:fs";
import { defineConfig } from "tsup";

const external = ["react", "react-dom", "next", "@supabase/supabase-js", "@editkraft/schema"];

// Eigene Paketversion zur Build-Zeit einspeisen — die Preview meldet sie ans
// Studio (ek:runtime-info), damit das Studio auf eine veraltete Runtime hinweisen
// kann. `define` ersetzt das Token im Bundle durch das String-Literal.
const RUNTIME_VERSION = (JSON.parse(readFileSync("package.json", "utf8")) as { version: string })
  .version;
const define = { __EK_RUNTIME_VERSION__: JSON.stringify(RUNTIME_VERSION) };

/** Stellt sicher, dass die Client-Bundles mit "use client" beginnen. */
function ensureUseClient(files = ["dist/preview.js", "dist/preview.cjs"]) {
  for (const file of files) {
    const code = readFileSync(file, "utf8");
    if (!code.startsWith('"use client"')) {
      writeFileSync(file, `"use client";\n${code}`);
    }
  }
}

// Zwei Configs: Server-Exports (index) ohne Direktive; Client-Komponente
// (preview) mit "use client" (per onSuccess prepended, da Treeshake das
// alleinstehende Direktiv-Statement sonst entfernt).
export default defineConfig([
  {
    entry: { index: "src/index.ts" },
    format: ["esm", "cjs"],
    dts: true,
    clean: true,
    sourcemap: true,
    treeshake: true,
    external,
  },
  {
    entry: { preview: "src/preview.tsx" },
    format: ["esm", "cjs"],
    dts: true,
    clean: false,
    sourcemap: true,
    treeshake: true,
    external,
    define,
    onSuccess: async () => ensureUseClient(),
  },
  // Git-Modus: Client-Bridge (`@editkraft/react/source`).
  {
    entry: { source: "src/source/bridge.tsx" },
    format: ["esm", "cjs"],
    dts: true,
    clean: false,
    sourcemap: true,
    treeshake: true,
    external,
    onSuccess: async () => ensureUseClient(["dist/source.js", "dist/source.cjs"]),
  },
  // Git-Modus: routerunabhängige Client-Bridge ohne next/* (`@editkraft/react/source/client`).
  {
    entry: { "source-client": "src/source/client.tsx" },
    format: ["esm", "cjs"],
    dts: true,
    clean: false,
    sourcemap: true,
    treeshake: true,
    external,
    onSuccess: async () => ensureUseClient(["dist/source-client.js", "dist/source-client.cjs"]),
  },
  // Git-Modus: Vite-Plugin (`@editkraft/react/source/vite`). magic-string (Source-Map)
  // wird eingebündelt, damit das Paket keine zusätzliche Laufzeit-Dependency bekommt.
  {
    entry: { "source-vite": "src/source/vite.ts" },
    format: ["esm", "cjs"],
    dts: true,
    clean: false,
    sourcemap: true,
    treeshake: true,
    platform: "node",
    external,
    noExternal: ["magic-string", "@jridgewell/sourcemap-codec"],
  },
  // Git-Modus: Build-seitiger Next-Config-Wrapper (`@editkraft/react/source/next`).
  {
    entry: { "source-next": "src/source/next.ts" },
    format: ["esm", "cjs"],
    dts: true,
    clean: false,
    sourcemap: true,
    treeshake: true,
    platform: "node",
    external,
  },
  // Git-Modus: reiner Setup-Planer fürs Studio (`@editkraft/react/source/setup`).
  {
    entry: { "source-setup": "src/source/setup.ts" },
    format: ["esm", "cjs"],
    dts: true,
    clean: false,
    sourcemap: true,
    treeshake: true,
    platform: "node",
    external,
  },
  // Git-Modus: der Loader selbst – nur CJS, damit webpack UND Turbopack ihn
  // ohne ESM-Sonderfälle per require laden können.
  {
    entry: { "source-loader": "src/source/loader.ts" },
    format: ["cjs"],
    dts: false,
    clean: false,
    sourcemap: false,
    platform: "node",
    // Loader-Runner erwarten die Funktion direkt als module.exports.
    footer: { js: "module.exports = module.exports.default;" },
    external,
  },
]);
