import { afterEach, describe, expect, it, vi } from "vitest";
import { isEditkraftSourceEnabled, withEditkraftSource } from "./next";
import loader from "./loader";

afterEach(() => vi.unstubAllEnvs());

describe("withEditkraftSource", () => {
  it("gibt die Config ohne EDITKRAFT_SOURCE=1 unverändert (identisch) zurück", () => {
    vi.stubEnv("EDITKRAFT_SOURCE", "");
    vi.stubEnv("VERCEL_ENV", "");
    const config = { reactStrictMode: true };
    expect(withEditkraftSource(config)).toBe(config);
  });

  it("registriert den Loader für Turbopack und webpack", () => {
    vi.stubEnv("EDITKRAFT_SOURCE", "1");
    const userWebpack = vi.fn((cfg: Record<string, unknown>) => cfg);
    const config = withEditkraftSource(
      {
        turbopack: { rules: { "*.svg": { loaders: ["@svgr/webpack"], as: "*.js" } } },
        webpack: userWebpack,
      },
      { root: "/repo" },
    ) as unknown as {
      turbopack: { rules: Record<string, { loaders: { loader: string; options: { root: string } }[] }> };
      webpack: (cfg: Record<string, unknown>, ctx: unknown) => { module: { rules: Record<string, unknown>[] } };
    };

    expect(Object.keys(config.turbopack.rules)).toEqual(["*.svg", "*.tsx", "*.jsx"]);
    expect(config.turbopack.rules["*.tsx"]!.loaders).toEqual([
      { loader: "@editkraft/react/source/loader", options: { root: "/repo" } },
    ]);

    const out = config.webpack({ module: { rules: [{ test: /x/ }] } }, {});
    expect(userWebpack).toHaveBeenCalledOnce();
    expect(out.module.rules).toHaveLength(2);
    expect(out.module.rules[1]).toMatchObject({ enforce: "pre", exclude: /node_modules/ });
  });
});

describe("Aktivierungsmatrix", () => {
  // [EDITKRAFT_SOURCE, VERCEL_ENV, erwartet aktiv]
  const matrix: [string | undefined, string | undefined, boolean][] = [
    [undefined, undefined, false],
    [undefined, "development", false],
    [undefined, "preview", true],
    [undefined, "production", false],
    ["", "preview", true],
    ["", "production", false],
    ["1", undefined, true],
    ["1", "development", true],
    ["1", "preview", true],
    ["1", "production", true],
    ["0", undefined, false],
    ["0", "preview", false],
    ["0", "production", false],
    // Unbekannte Werte sind weder Opt-in noch Opt-out: es entscheidet VERCEL_ENV.
    ["true", "production", false],
    ["true", "preview", true],
    ["false", undefined, false],
  ];

  it.each(matrix)("EDITKRAFT_SOURCE=%s, VERCEL_ENV=%s → %s", (flag, vercelEnv, expected) => {
    expect(isEditkraftSourceEnabled({ EDITKRAFT_SOURCE: flag, VERCEL_ENV: vercelEnv })).toBe(expected);

    // Dieselbe Entscheidung über process.env im Wrapper.
    vi.stubEnv("EDITKRAFT_SOURCE", flag);
    vi.stubEnv("VERCEL_ENV", vercelEnv);
    const config = { reactStrictMode: true };
    const result = withEditkraftSource(config, { root: "/repo" });
    expect(result !== config).toBe(expected);
  });

  it("options.enabled schlägt jede ENV-Kombination", () => {
    const config = {};
    vi.stubEnv("EDITKRAFT_SOURCE", "1");
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(withEditkraftSource(config, { enabled: false })).toBe(config);
    vi.stubEnv("EDITKRAFT_SOURCE", "0");
    vi.stubEnv("VERCEL_ENV", "production");
    expect(withEditkraftSource(config, { enabled: true })).not.toBe(config);
  });
});

describe("Loader", () => {
  const run = (resourcePath: string, code: string) =>
    loader.call({ resourcePath, getOptions: () => ({ root: "/repo" }) }, code);

  it("annotiert Projektdateien mit Pfad relativ zum Root", () => {
    expect(run("/repo/app/page.tsx", `const A = () => <p>x</p>;`)).toContain(`data-ek-loc="app/page.tsx:1:16"`);
  });

  it("fasst node_modules und Dateien außerhalb des Roots nicht an", () => {
    const code = `const A = () => <p>x</p>;`;
    expect(run("/repo/node_modules/pkg/a.jsx", code)).toBe(code);
    expect(run("/other/app/page.tsx", code)).toBe(code);
  });
});
