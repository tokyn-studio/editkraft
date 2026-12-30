import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

export { annotateSource, SOURCE_LOC_ATTR } from "./annotate";

/** Loader-Specifier – wird vom Bundler aus dem Kundenprojekt heraus aufgelöst. */
const LOADER = "@editkraft/react/source/loader";

export interface EditkraftSourceOptions {
  /**
   * Verzeichnis, relativ zu dem `data-ek-loc`-Pfade geschrieben werden.
   * Default: `process.cwd()` (das Next-Projekt). In Monorepos, in denen die App
   * nicht im Repo-Root liegt, hier den Repo-Root angeben – dann passen die Pfade
   * zum Git-Tree und geteilte Workspace-Pakete werden mit annotiert.
   */
  root?: string;
  /** Überschreibt die ENV-Steuerung (siehe `isEditkraftSourceEnabled`). */
  enabled?: boolean;
}

/**
 * ENV-Steuerung der Annotation (ohne `options.enabled`):
 *  1. `EDITKRAFT_SOURCE=1` → an (explizit, auch auf Production);
 *  2. `EDITKRAFT_SOURCE=0` → aus (explizites Opt-out, auch auf Vercel-Previews);
 *  3. sonst: an genau dann, wenn `VERCEL_ENV === "preview"` (setzt Vercel auf
 *     Preview-Deployments) – nie auf `production`, nie lokal/`development`.
 */
export function isEditkraftSourceEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const flag = env.EDITKRAFT_SOURCE?.trim();
  if (flag === "1") return true;
  if (flag === "0") return false;
  return env.VERCEL_ENV === "preview";
}

type AnyRecord = Record<string, unknown>;
type RuleItem = { loader: string; options: AnyRecord };

function asRecord(value: unknown): AnyRecord {
  return typeof value === "object" && value !== null ? (value as AnyRecord) : {};
}

/** `turbopack` ist ab Next 15.3 ein Top-Level-Key; davor `experimental.turbo`. */
function usesLegacyTurboKey(projectDir: string): boolean {
  try {
    const require = createRequire(path.join(projectDir, "package.json"));
    const pkg = JSON.parse(readFileSync(require.resolve("next/package.json"), "utf8")) as {
      version: string;
    };
    const [major = 0, minor = 0] = pkg.version.split(".").map((part) => parseInt(part, 10));
    return major < 15 || (major === 15 && minor < 3);
  } catch {
    return false;
  }
}

function withRule(rules: unknown, glob: string, item: RuleItem): AnyRecord {
  const all = asRecord(rules);
  const existing = all[glob];
  // Bestehende Regel des Projekts nicht verdrängen: unseren Loader anhängen.
  if (Array.isArray(existing)) return { ...all, [glob]: [...existing, item] };
  if (existing && Array.isArray(asRecord(existing).loaders)) {
    const rule = asRecord(existing);
    return { ...all, [glob]: { ...rule, loaders: [...(rule.loaders as unknown[]), item] } };
  }
  return { ...all, [glob]: { loaders: [item] } };
}

function apply<T extends object>(nextConfig: T, root: string): T {
  const config = nextConfig as AnyRecord;
  const item: RuleItem = { loader: LOADER, options: { root } };

  const addRules = (turbo: unknown): AnyRecord => {
    const current = asRecord(turbo);
    let rules = withRule(current.rules, "*.tsx", item);
    rules = withRule(rules, "*.jsx", item);
    return { ...current, rules };
  };

  const result: AnyRecord = { ...config };
  if (usesLegacyTurboKey(process.cwd())) {
    const experimental = asRecord(config.experimental);
    result.experimental = { ...experimental, turbo: addRules(experimental.turbo) };
  } else {
    result.turbopack = addRules(config.turbopack);
  }

  const userWebpack = config.webpack as ((cfg: AnyRecord, ctx: unknown) => AnyRecord) | undefined;
  result.webpack = (webpackConfig: AnyRecord, context: unknown): AnyRecord => {
    const module = asRecord(webpackConfig.module);
    const rules = Array.isArray(module.rules) ? module.rules : [];
    webpackConfig.module = {
      ...module,
      rules: [
        ...rules,
        {
          test: /\.(tsx|jsx)$/,
          exclude: /node_modules/,
          // "pre": vor dem SWC-Loader, also auf dem Original-Quelltext.
          enforce: "pre",
          use: [item],
        },
      ],
    };
    return typeof userWebpack === "function" ? userWebpack(webpackConfig, context) : webpackConfig;
  };

  return result as T;
}

/**
 * Next-Config-Wrapper für den Git-Modus: registriert den Annotations-Loader für
 * Turbopack und webpack. Aktiv auf Vercel-Preview-Deployments
 * (`VERCEL_ENV=preview`) oder mit `EDITKRAFT_SOURCE=1`; `EDITKRAFT_SOURCE=0`
 * schaltet ab. Sonst kommt die Config unverändert zurück und das
 * Produktions-HTML bleibt exakt wie zuvor.
 */
export function withEditkraftSource<T extends object>(
  nextConfig: T = {} as T,
  options: EditkraftSourceOptions = {},
): T {
  const enabled = options.enabled ?? isEditkraftSourceEnabled();
  if (!enabled) return nextConfig;
  const root = path.resolve(options.root ?? process.cwd());

  if (typeof nextConfig === "function") {
    const factory = nextConfig as unknown as (...args: unknown[]) => unknown;
    const wrapped = async (...args: unknown[]) => apply((await factory(...args)) as object, root);
    return wrapped as unknown as T;
  }
  return apply(nextConfig, root);
}
