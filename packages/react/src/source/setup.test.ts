import { parse } from "@babel/parser";
import { describe, expect, it } from "vitest";
import { planSetupEdits, type SetupFileResult } from "./setup";

const ORIGIN = "https://studio.editkraft.com";

const LAYOUT = `import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "Site" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="antialiased">
        {children}
      </body>
    </html>
  );
}
`;

const CONFIG = `import type { NextConfig } from "next";

const nextConfig: NextConfig = {};

export default nextConfig;
`;

function plan(overrides: Partial<Parameters<typeof planSetupEdits>[0]> = {}) {
  return planSetupEdits({
    nextConfigSource: CONFIG,
    nextConfigPath: "next.config.ts",
    layoutSource: LAYOUT,
    layoutPath: "app/layout.tsx",
    studioOrigin: ORIGIN,
    ...overrides,
  });
}

function config(source: string, path = "next.config.ts"): SetupFileResult {
  return plan({ nextConfigSource: source, nextConfigPath: path }).nextConfig;
}

function layout(source: string, path = "app/layout.tsx"): SetupFileResult {
  return plan({ layoutSource: source, layoutPath: path }).layout;
}

function edited(result: SetupFileResult): string {
  if (result.status !== "edited") throw new Error(`expected edited, got ${JSON.stringify(result)}`);
  return result.content;
}

function parses(code: string, path: string): void {
  const typescript = /\.(ts|tsx|mts)$/.test(path);
  const jsx = !/\.(ts|mts)$/.test(path);
  parse(code, {
    sourceType: "module",
    plugins: [...(jsx ? (["jsx"] as const) : []), ...(typescript ? (["typescript"] as const) : [])],
  });
}

describe("planSetupEdits – Next-Config", () => {
  it("wrappt `export default nextConfig` (.ts)", () => {
    const out = edited(config(CONFIG));
    expect(out).toBe(`import type { NextConfig } from "next";
import { withEditkraftSource } from "@editkraft/react/source/next";

const nextConfig: NextConfig = {};

export default withEditkraftSource(nextConfig);
`);
  });

  it("wrappt `export default {…}` ohne Imports (.mjs) und lässt @ts-check oben", () => {
    const src = `// @ts-check\n\n/** @type {import('next').NextConfig} */\nexport default {\n  reactStrictMode: true,\n};\n`;
    const out = edited(config(src, "next.config.mjs"));
    expect(out).toBe(
      `// @ts-check\n\nimport { withEditkraftSource } from '@editkraft/react/source/next';\n\n/** @type {import('next').NextConfig} */\nexport default withEditkraftSource({\n  reactStrictMode: true,\n});\n`,
    );
    parses(out, "next.config.mjs");
  });

  it("wrappt außen um andere withX(...)-Helper", () => {
    const src = `import createNextIntlPlugin from 'next-intl/plugin'\nimport bundleAnalyzer from '@next/bundle-analyzer'\n\nconst withNextIntl = createNextIntlPlugin()\nconst nextConfig = {}\n\nexport default bundleAnalyzer({ enabled: false })(withNextIntl(nextConfig))\n`;
    const out = edited(config(src, "next.config.mjs"));
    // Stil der Datei übernommen: einfache Anführungszeichen, keine Semikolons.
    expect(out).toContain(`import { withEditkraftSource } from '@editkraft/react/source/next'\n`);
    expect(out).toContain(
      `export default withEditkraftSource(bundleAnalyzer({ enabled: false })(withNextIntl(nextConfig)))\n`,
    );
    parses(out, "next.config.mjs");
  });

  it("wrappt `satisfies`-/`as`-Ausdrücke und Funktions-Configs", () => {
    const sat = edited(config(`const c = {};\nexport default c satisfies import("next").NextConfig;\n`));
    expect(sat).toContain(`export default withEditkraftSource(c satisfies import("next").NextConfig);`);
    parses(sat, "next.config.ts");

    const fn = edited(config(`export default async (phase) => ({ poweredByHeader: false });\n`, "next.config.mjs"));
    expect(fn).toContain(`export default withEditkraftSource(async (phase) => ({ poweredByHeader: false }));`);
    parses(fn, "next.config.mjs");
  });

  it("wrappt CommonJS `module.exports = …` (.js)", () => {
    const src = `const withMDX = require("@next/mdx")();\n\n/** @type {import('next').NextConfig} */\nconst nextConfig = { pageExtensions: ["tsx", "mdx"] };\n\nmodule.exports = withMDX(nextConfig);\n`;
    const out = edited(config(src, "next.config.js"));
    expect(out).toBe(
      `const withMDX = require("@next/mdx")();\nconst { withEditkraftSource } = require("@editkraft/react/source/next");\n\n/** @type {import('next').NextConfig} */\nconst nextConfig = { pageExtensions: ["tsx", "mdx"] };\n\nmodule.exports = withEditkraftSource(withMDX(nextConfig));\n`,
    );
    parses(out, "next.config.js");
  });

  it("wrappt ESM in .js und behält CRLF bei", () => {
    const src = `import a from "a";\r\nexport default { a };\r\n`;
    const out = edited(config(src, "next.config.js"));
    expect(out).toBe(
      `import a from "a";\r\nimport { withEditkraftSource } from "@editkraft/react/source/next";\r\nexport default withEditkraftSource({ a });\r\n`,
    );
  });

  it("ist idempotent", () => {
    const once = edited(config(CONFIG));
    const twice = config(once);
    expect(twice).toEqual({ status: "unchanged", path: "next.config.ts", content: once });
  });

  it.each([
    ["Syntaxfehler", `export default {`, "next.config.ts", "parse-error"],
    ["kein Default-Export", `export const config = {};\n`, "next.config.ts", "no-config-export"],
    ["`export { x as default }`", `const x = {};\nexport { x as default };\n`, "next.config.mjs", "no-config-export"],
    ["Funktionsdeklaration", `export default function config() { return {}; }\n`, "next.config.mjs", "unsupported-config-export"],
    ["zwei module.exports", `module.exports = {};\nmodule.exports = {};\n`, "next.config.js", "no-config-export"],
    ["Name schon belegt", `const withEditkraftSource = (c) => c;\nexport default withEditkraftSource({});\n`, "next.config.mjs", "name-conflict"],
    ["Import ohne Aufruf", `import { withEditkraftSource } from "@editkraft/react/source/next";\nexport default {};\n`, "next.config.mjs", "name-conflict"],
    ["unbekannte Endung", `export default {};\n`, "next.config.json", "unsupported-file-type"],
  ])("gibt bei %s ein manual-Ergebnis zurück", (_label, src, path, reason) => {
    const result = config(src, path);
    expect(result).toMatchObject({ status: "manual", path, reason });
    expect(result.status === "manual" && result.instructions).toContain("withEditkraftSource(nextConfig)");
  });
});

describe("planSetupEdits – Root-Layout", () => {
  it("fügt Import und Bridge vor </body> ein", () => {
    const out = edited(layout(LAYOUT));
    expect(out).toBe(`import type { Metadata } from "next";
import "./globals.css";
import { EditkraftSourceBridge } from "@editkraft/react/source";

export const metadata: Metadata = { title: "Site" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="antialiased">
        {children}
        <EditkraftSourceBridge studioOrigins={["https://studio.editkraft.com"]} />
      </body>
    </html>
  );
}
`);
    parses(out, "app/layout.tsx");
  });

  it("fügt inline ein, wenn </body> nicht allein auf der Zeile steht (.jsx, ohne Imports)", () => {
    const src = `export default function Layout({ children }) {\n  return <html><body>{children}</body></html>;\n}\n`;
    const out = edited(layout(src, "app/layout.jsx"));
    expect(out).toBe(
      `import { EditkraftSourceBridge } from "@editkraft/react/source";\n\nexport default function Layout({ children }) {\n  return <html><body>{children}<EditkraftSourceBridge studioOrigins={["https://studio.editkraft.com"]} /></body></html>;\n}\n`,
    );
    parses(out, "app/layout.jsx");
  });

  it("setzt den Import hinter eine Direktive und übernimmt Tabs", () => {
    const src = `"use client";\n\nexport default function Layout({ children }) {\n\treturn (\n\t\t<html>\n\t\t\t<body>\n\t\t\t\t{children}\n\t\t\t</body>\n\t\t</html>\n\t);\n}\n`;
    const out = edited(layout(src, "src/app/layout.js"));
    expect(out.startsWith(`"use client";\nimport { EditkraftSourceBridge } from "@editkraft/react/source";\n`)).toBe(true);
    expect(out).toContain(`\t\t\t\t{children}\n\t\t\t\t<EditkraftSourceBridge studioOrigins={["https://studio.editkraft.com"]} />\n\t\t\t</body>`);
    parses(out, "src/app/layout.js");
  });

  it("escaped die Origin als String-Literal", () => {
    const out = edited(plan({ studioOrigin: "http://localhost:3000" }).layout);
    expect(out).toContain(`studioOrigins={["http://localhost:3000"]}`);
  });

  it("ist idempotent", () => {
    const once = edited(layout(LAYOUT));
    expect(layout(once)).toEqual({ status: "unchanged", path: "app/layout.tsx", content: once });
  });

  it.each([
    ["Syntaxfehler", `export default function L() { return <body>; }`, "app/layout.tsx", "parse-error"],
    ["kein <body>", `export default function L({ children }) { return <Shell>{children}</Shell>; }\n`, "app/layout.tsx", "no-body-element"],
    ["zwei <body>", `export default function L({ a, children }) { return a ? <body>{children}</body> : <body>x</body>; }\n`, "app/layout.tsx", "multiple-body-elements"],
    ["<body />", `export default function L() { return <html><body /></html>; }\n`, "app/layout.tsx", "self-closing-body"],
    ["Bridge importiert, aber nicht gerendert", `import { EditkraftSourceBridge } from "@editkraft/react/source";\nexport default function L({ children }) { return <html><body>{children}</body></html>; }\n`, "app/layout.tsx", "name-conflict"],
    ["unbekannte Endung", LAYOUT, "app/layout.vue", "unsupported-file-type"],
  ])("gibt bei %s ein manual-Ergebnis zurück", (_label, src, path, reason) => {
    const result = layout(src, path);
    expect(result).toMatchObject({ status: "manual", path, reason });
    expect(result.status === "manual" && result.instructions).toContain("<EditkraftSourceBridge studioOrigins=");
  });

  it.each(["https://studio.editkraft.com/", "studio.editkraft.com", "https://*.editkraft.com", `https://x.com"]} />`])(
    "lehnt die ungültige Origin %s ab",
    (studioOrigin) => {
      expect(plan({ studioOrigin }).layout).toMatchObject({ status: "manual", reason: "invalid-studio-origin" });
    },
  );
});

describe("planSetupEdits – Gesamtergebnis", () => {
  it("meldet manual=false, wenn beide Dateien automatisch gehen", () => {
    const result = plan();
    expect(result.manual).toBe(false);
    expect(result.nextConfig.status).toBe("edited");
    expect(result.layout.status).toBe("edited");
  });

  it("plant die Dateien unabhängig: eine edited, eine manual", () => {
    const result = plan({ layoutSource: `export default function L() { return null; }\n` });
    expect(result.manual).toBe(true);
    expect(result.nextConfig.status).toBe("edited");
    expect(result.layout.status).toBe("manual");
  });

  it("zweiter Lauf über das Ergebnis ändert nichts mehr", () => {
    const first = plan();
    const second = plan({
      nextConfigSource: edited(first.nextConfig),
      layoutSource: edited(first.layout),
    });
    expect(second.nextConfig.status).toBe("unchanged");
    expect(second.layout.status).toBe("unchanged");
    expect(second.manual).toBe(false);
  });
});
