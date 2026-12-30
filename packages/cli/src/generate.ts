import { ekMigrations } from "@editkraft/schema";
import {
  DEFAULT_LOCALE,
  editkraftConfig,
  registryTs,
  heroComponent,
  renderRoute,
  revalidateRoute,
  previewRoute,
  previewClient,
  envExample,
} from "./templates/project";

export interface FileSpec {
  /** Path relative to the project root. */
  path: string;
  content: string;
}

export interface GenerateOptions {
  /** Project uses a src/ directory (src/app instead of app). */
  srcDir: boolean;
  /** Timestamp for the migration filename (injectable for tests). */
  timestamp: string;
}

/**
 * Adds `offset` to a fixed-width `YYYYMMDDHHMMSS` timestamp.
 *
 * Every migration needs a version strictly greater than its predecessor's:
 * Supabase keys `schema_migrations` on the version prefix (same version =
 * collision) and applies files in filename-sort order — with an identical
 * timestamp, `_editkraft_i18n` would sort BEFORE `_editkraft_init` and run
 * against a table that does not exist yet. A plain +n on the numeric string
 * is sufficient here: the result only has to be unique and sort after the
 * original, not be a valid wall time.
 */
function offsetTimestamp(timestamp: string, offset: number): string {
  return String(BigInt(timestamp) + BigInt(offset)).padStart(timestamp.length, "0");
}

/**
 * Die ek_-Migrationen als Dateien. Einzige Quelle ist `ekMigrations()` aus
 * @editkraft/schema (Reihenfolge + Namens-Suffixe sind Teil des Contracts) —
 * das CLI führt bewusst KEINE eigene Liste, damit eine neue Migration im
 * Schema-Paket nie wieder vergessen werden kann. Jede Migration bekommt
 * init-Timestamp + Index, bleibt also eine eigene Datei, die bestehende
 * Installationen additiv nachziehen (ein erneutes `editkraft init` verwendet
 * den vorhandenen init-Timestamp wieder und ergänzt nur fehlende Dateien).
 */
function migrationFiles(timestamp: string): FileSpec[] {
  return ekMigrations({ defaultLocale: DEFAULT_LOCALE }).map((migration, index) => ({
    path: `supabase/migrations/${offsetTimestamp(timestamp, index)}_${migration.name}.sql`,
    content: migration.sql,
  }));
}

/**
 * Generates all the files that `editkraft init` writes — pure and free of
 * side effects, so they can be snapshot-tested.
 */
export function generateFiles(options: GenerateOptions): FileSpec[] {
  const base = options.srcDir ? "src/" : "";
  return [
    ...migrationFiles(options.timestamp),
    { path: "editkraft.config.ts", content: editkraftConfig() },
    { path: `${base}blocks/registry.ts`, content: registryTs() },
    { path: `${base}blocks/Hero.tsx`, content: heroComponent() },
    {
      path: `${base}app/api/editkraft/revalidate/route.ts`,
      content: revalidateRoute(),
    },
    {
      path: `${base}app/editkraft/preview/[[...slug]]/page.tsx`,
      content: previewRoute(),
    },
    {
      path: `${base}app/editkraft/preview/preview-client.tsx`,
      content: previewClient(),
    },
    {
      // Public render route for published pages (catch-all; existing static
      // routes win). i18n projects move it under their locale segment — the
      // template's header comment explains how.
      path: `${base}app/[...slug]/page.tsx`,
      content: renderRoute(),
    },
    { path: ".env.editkraft.example", content: envExample() },
  ];
}
