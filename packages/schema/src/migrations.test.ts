import { describe, expect, it } from "vitest";
import {
  EK_MIGRATIONS,
  COLLECTION_ITEM_PUBLIC_COLUMNS,
  collectionItemDraftPrivacyMigration,
  collectionItemHistoryMigration,
  collectionsMigration,
  globalsMigration,
  ekMigrations,
  i18nMigration,
  initMigration,
} from "./migrations";

describe("ekMigrations", () => {
  it("liefert die sieben Migrationen in fester Reihenfolge mit CLI-Suffixen", () => {
    expect(ekMigrations().map((m) => m.name)).toEqual([
      "editkraft_init",
      "editkraft_i18n",
      "editkraft_globals",
      "editkraft_symbols",
      "editkraft_collections",
      "editkraft_collection_item_history",
      "editkraft_collection_item_draft_privacy",
    ]);
  });

  it("jede SQL enthält die Marker ihrer ek_-Tabellen", () => {
    const byName = Object.fromEntries(ekMigrations().map((m) => [m.name, m.sql]));
    expect(byName["editkraft_init"]).toContain("create table if not exists public.ek_pages");
    expect(byName["editkraft_init"]).toContain("public.ek_page_versions");
    expect(byName["editkraft_i18n"]).toContain("alter table public.ek_pages");
    expect(byName["editkraft_globals"]).toContain("public.ek_globals");
    expect(byName["editkraft_symbols"]).toContain("public.ek_symbols");
    expect(byName["editkraft_collections"]).toContain("public.ek_collections");
    expect(byName["editkraft_collections"]).toContain("public.ek_collection_items");
    expect(byName["editkraft_collection_item_history"]).toContain(
      "alter table public.ek_collection_items",
    );
    expect(byName["editkraft_collection_item_history"]).toContain(
      "public.ek_collection_item_versions",
    );
  });

  it("interpoliert die übergebene defaultLocale in i18n- und Collections-SQL", () => {
    const byName = Object.fromEntries(
      ekMigrations({ defaultLocale: "en-US" }).map((m) => [m.name, m.sql]),
    );
    expect(byName["editkraft_i18n"]).toContain("default 'en-US'");
    expect(byName["editkraft_collections"]).toContain("locale text not null default 'en-US'");
  });

  it("nutzt ohne Optionen denselben Default wie das CLI ('de')", () => {
    expect(ekMigrations()).toEqual(ekMigrations({ defaultLocale: "de" }));
  });

  it("ist pur: wiederholte Aufrufe liefern identische Ergebnisse", () => {
    expect(ekMigrations()).toEqual(ekMigrations());
    expect(EK_MIGRATIONS).toEqual(ekMigrations());
    // Neue Arrays pro Aufruf — Konsumenten können nichts Geteiltes mutieren.
    expect(ekMigrations()).not.toBe(ekMigrations());
  });
});

describe("locale validation", () => {
  it("wirft bei einer defaultLocale, die kein reines BCP-47-Token ist", () => {
    // Der Wert wird in DDL interpoliert — ein Quote muss werfen, nicht shippen.
    expect(() => i18nMigration('de"; drop table ek_pages; --')).toThrow(/Invalid defaultLocale/);
    expect(() => collectionsMigration("de'--")).toThrow(/Invalid defaultLocale/);
    expect(() => ekMigrations({ defaultLocale: "de'--" })).toThrow(/Invalid defaultLocale/);
  });
});

describe("initMigration", () => {
  it("enthält die published-only-RLS-Policies", () => {
    const sql = initMigration();
    expect(sql).toContain('create policy "ek public reads published pages"');
    expect(sql).toContain("enable row level security");
    expect(sql).not.toMatch(/grant (insert|update|delete).*anon/i);
  });
});

describe("collectionItemHistoryMigration", () => {
  it("fügt die meta-Spalte additiv hinzu (idempotent)", () => {
    const sql = collectionItemHistoryMigration();
    expect(sql).toContain(
      "alter table public.ek_collection_items\n  add column if not exists meta jsonb not null default '{}'::jsonb;",
    );
  });

  it("legt ek_collection_item_versions ohne anon/authenticated-Zugriff an (Studio-intern)", () => {
    const sql = collectionItemHistoryMigration();
    expect(sql).toContain("create table if not exists public.ek_collection_item_versions");
    expect(sql).toContain(
      "references public.ek_collection_items (id) on delete cascade",
    );
    expect(sql).toContain("enable row level security");
    expect(sql).toContain("grant all on public.ek_collection_item_versions to service_role");
    expect(sql).not.toMatch(/grant .*ek_collection_item_versions.*to anon/i);
    expect(sql).not.toMatch(/grant .*ek_collection_item_versions.*to authenticated/i);
  });

  it("gibt meta selbst für anon/authenticated frei (Reihenfolge zur Privacy-Migration egal)", () => {
    const sql = collectionItemHistoryMigration();
    const grant = "grant select (meta) on public.ek_collection_items to anon, authenticated;";
    expect(sql).toContain(grant);
    // Erst die Spalte anlegen, dann freigeben.
    expect(sql.indexOf("add column if not exists meta")).toBeLessThan(sql.indexOf(grant));
    // Nur diese eine Spalte – kein Tabellen-Grant, nie draft_data.
    expect(sql).not.toMatch(/grant\s+(select|all)\s+on\s+public\.ek_collection_items\s+to\s+(anon|authenticated)/i);
    expect(sql).not.toContain("draft_data");
    expect(COLLECTION_ITEM_PUBLIC_COLUMNS).toContain("meta");
  });

  it("ist Teil der ekMigrations-Liste, direkt nach den Collections", () => {
    const migrations = ekMigrations();
    expect(migrations[5]).toEqual({
      name: "editkraft_collection_item_history",
      sql: collectionItemHistoryMigration(),
    });
  });
});

describe("collectionItemDraftPrivacyMigration", () => {
  const sql = collectionItemDraftPrivacyMigration();

  it("nimmt anon/authenticated den Tabellen-Grant und vergibt select nur spaltenweise", () => {
    expect(sql).toContain("revoke all on public.ek_collection_items from anon, authenticated;");
    expect(sql).toContain(
      "'grant select (%s) on public.ek_collection_items to anon, authenticated'",
    );
    // Kein Tabellen-Grant mehr für die öffentlichen Rollen …
    expect(sql).not.toMatch(/grant\s+(select|all)\s+on\s+public\.ek_collection_items\s+to\s+anon/i);
    expect(sql).not.toMatch(/grant\s+(select|all)\s+on\s+public\.ek_collection_items\s+to\s+authenticated/i);
    // … der Revoke steht VOR dem Spalten-Grant (sonst nähme er ihn wieder weg).
    expect(sql.indexOf("revoke all on public.ek_collection_items")).toBeLessThan(
      sql.indexOf("grant select (%s)"),
    );
  });

  it("gibt genau die veröffentlichten Spalten frei – nie draft_data", () => {
    expect([...COLLECTION_ITEM_PUBLIC_COLUMNS]).toEqual([
      "id",
      "collection_id",
      "slug",
      "locale",
      "translation_group_id",
      "published_data",
      "published_at",
      "sort_order",
      "created_at",
      "updated_at",
      "meta",
    ]);
    expect(COLLECTION_ITEM_PUBLIC_COLUMNS).not.toContain("draft_data");
    const list = /column_name in \(([^)]*)\)/.exec(sql)?.[1];
    expect(list).toBe(COLLECTION_ITEM_PUBLIC_COLUMNS.map((c) => `'${c}'`).join(", "));
    // draft_data kommt nur im erklärenden Kommentar vor, nie in einem Statement.
    const statements = sql
      .split("\n")
      .filter((line) => !line.trim().startsWith("--"))
      .join("\n");
    expect(statements).not.toContain("draft_data");
  });

  it("deckt jede Spalte der Tabelle ab: alles außer draft_data ist öffentlich", () => {
    // Spalten aus den CREATE/ALTER-Statements der früheren Migrationen ableiten,
    // damit eine neue Spalte nicht unbemerkt ohne Entscheidung bleibt.
    const create = /create table if not exists public\.ek_collection_items \(([\s\S]*?)\n\);/.exec(
      collectionsMigration("de"),
    )![1]!;
    const created = create
      .split("\n")
      .map((line) => /^\s+([a-z_]+)\s+(uuid|text|jsonb|timestamptz|integer)\b/.exec(line)?.[1])
      .filter((name): name is string => Boolean(name));
    const added = [...collectionItemHistoryMigration().matchAll(/add column if not exists ([a-z_]+)/g)].map(
      (m) => m[1]!,
    );
    const all = [...created, ...added];
    expect(all).toContain("draft_data");
    expect(all.filter((c) => c !== "draft_data").sort()).toEqual([...COLLECTION_ITEM_PUBLIC_COLUMNS].sort());
  });

  it("ist idempotent und sicher auf Bestandsdatenbanken", () => {
    // Fehlende Tabelle → No-op; fehlende Spalten (z. B. meta) werden übersprungen.
    expect(sql).toContain("if to_regclass('public.ek_collection_items') is null then");
    expect(sql).toContain("from information_schema.columns");
    expect(sql).toContain("if public_columns is not null then");
    // Alles in EINEM do-Block: kein Zwischenzustand ohne Leserechte.
    expect(sql.match(/do \$\$/g)).toHaveLength(1);
    expect(sql.trimEnd().endsWith("end $$;")).toBe(true);
    // Keine Daten- oder Schema-Änderung.
    expect(sql).not.toMatch(/\b(drop table|drop column|delete from|truncate|update public|insert into)\b/i);
    expect(sql).toContain('drop policy if exists "ek public reads published collection items"');
    expect(collectionItemDraftPrivacyMigration()).toBe(sql);
  });

  it("lässt service_role und die Zeilen-Policy unverändert", () => {
    expect(sql).toContain("grant all on public.ek_collection_items to service_role;");
    expect(sql).toContain("alter table public.ek_collection_items enable row level security;");
    expect(sql).toMatch(
      /create policy "ek public reads published collection items"\s+on public\.ek_collection_items for select\s+to anon, authenticated\s+using \(published_data is not null\);/,
    );
  });

  it("folgt dem Muster von ek_globals (Spalten-GRANT statt Zeilen-Policy allein)", () => {
    expect(globalsMigration()).toContain("revoke all on public.ek_globals from anon, authenticated;");
    expect(globalsMigration()).toContain(
      "grant select (id, published, updated_at) on public.ek_globals to anon, authenticated;",
    );
  });

  it("verändert bereits ausgelieferte Migrationen nicht", () => {
    // Bestandsinstallationen haben diese SQL schon ausgeführt – der Fix kommt
    // ausschließlich über die neue Migration.
    expect(collectionsMigration("de")).toContain(
      "grant select on public.ek_collection_items to anon, authenticated;",
    );
  });

  it("ist die letzte Migration der Liste", () => {
    const migrations = ekMigrations();
    expect(migrations[migrations.length - 1]).toEqual({
      name: "editkraft_collection_item_draft_privacy",
      sql,
    });
  });
});
