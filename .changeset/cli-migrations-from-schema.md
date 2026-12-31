---
"editkraft": patch
---

`editkraft init` now writes every migration of the installed `@editkraft/schema`, including `editkraft_collection_item_history` (SEO meta and version history for collection items), which was missing. The list is derived from `ekMigrations()` instead of being maintained by hand, so the CLI can no longer fall behind the schema package. Existing projects: run `editkraft init` again; it reuses the existing init timestamp and only adds the missing file.
