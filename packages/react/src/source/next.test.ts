import { afterEach, describe, expect, it, vi } from "vitest";
import { withEditkraftSource } from "./next";
import loader from "./loader";

afterEach(() => vi.unstubAllEnvs());

describe("withEditkraftSource", () => {
  it("gibt die Config ohne EDITKRAFT_SOURCE=1 unverändert (identisch) zurück", () => {
    vi.stubEnv("EDITKRAFT_SOURCE", "");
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
