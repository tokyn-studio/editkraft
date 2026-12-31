---
"@editkraft/schema": patch
"@editkraft/react": patch
"editkraft": patch
---

Security (classic mode): unpublished collection-item edits were readable with the public anon key.

`ek_collection_items` had a table-level `select` grant for `anon` / `authenticated` and only a row policy (`published_data is not null`). Row-level security filters rows, not columns, so for every item that was already published a visitor could also read `draft_data` — the not-yet-published edits — through the Supabase REST API. Never-published items were not affected.

- `@editkraft/schema`: new migration `editkraft_collection_item_draft_privacy` (`collectionItemDraftPrivacyMigration()`, last entry of `ekMigrations()`), mirroring `ek_globals`: it revokes the table-level privileges from `anon` / `authenticated` and grants `select` only on the published columns (`COLLECTION_ITEM_PUBLIC_COLUMNS`: `id`, `collection_id`, `slug`, `locale`, `translation_group_id`, `published_data`, `published_at`, `sort_order`, `created_at`, `updated_at`, `meta`). `draft_data` is readable by `service_role` only. Idempotent, changes no data, skips columns or tables that do not exist. Already-shipped migrations are unchanged.
- `@editkraft/react`: `getCollection` / `getCollectionItem` already select only granted columns and keep working with the anon key. If `meta` exists but is not granted yet (the new migration ran before `editkraft_collection_item_history`), they fall back to the select without `meta` instead of failing, and log a one-time warning that names the fix. `editkraft_collection_item_history` now grants `select (meta)` to `anon` / `authenticated` itself, so the two migrations work in either order. Draft reads (`/editkraft/preview`) use the service-role client and are unaffected.
- `editkraft` (CLI): `init` writes the new migration file (derived from `ekMigrations()`); re-running `init` in an existing project keeps every existing file and adds only the missing migration.

**Action required for existing sites that use collections:** apply the new migration to the site's Supabase database — re-run `npx editkraft init` to get the file and push it (`supabase db push`), run the SQL of `collectionItemDraftPrivacyMigration()` in the SQL editor, or let the Studio apply pending migrations. Until then drafts of published items stay readable. After the migration, custom queries against `ek_collection_items` with the anon key must name their columns: `select("*")` and any reference to `draft_data` (select, filter or order) now fail with `permission denied` (42501).
