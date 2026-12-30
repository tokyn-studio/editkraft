---
"@editkraft/react": patch
---

Collections: SEO meta, cache tags and Next.js 16 compatible revalidation.

- `getCollection` / `getCollectionItem` now return `meta` (the item's SEO meta: `title`, `description`, `ogImage`, `noindex`). Additive; `{}` when nothing is set. Sites without the `editkraft_collection_item_history` migration keep working: the loaders fall back to the previous query and return `meta: {}`.
- `getCollection` / `getCollectionItem` are now cached with `unstable_cache` and bound to the new `collectionTag(slug)`, like pages and globals. Before, statically rendered blog routes were not refreshed by the revalidate webhook. Pass `cache: false` to read fresh on every call.
- `createRevalidateHandler` also invalidates `collectionTag(<first path segment of the slug>)`, so the item publish the Studio already sends (`blog/<item>` and `blog`) refreshes list and detail routes. Response shape and webhook payload are unchanged.
- `revalidateTag` is called with `{ expire: 0 }` as second argument. Next.js 16 deprecates the single-argument form and logged a warning on every publish; Next.js 14/15 ignore the argument. Behaviour is unchanged: tags expire immediately.
- New export: `collectionTag(slug)`.
