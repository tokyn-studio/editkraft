# @editkraft/schema

The shared contract of [editkraft](https://editkraft.com) — client editing for
Next.js sites. Dependency-light (only Zod), no React or Next.js dependency;
used by `@editkraft/react`, the `editkraft` CLI and the hosted Studio.

[editkraft.com](https://editkraft.com) · [Docs](https://editkraft.com/docs) ·
[Repository README](https://github.com/tokyn-studio/editkraft#readme)

You rarely install this directly: for **git mode** (the recommended setup) a
site only needs [`@editkraft/react`](https://www.npmjs.com/package/@editkraft/react),
which depends on this package.

## Git mode protocol

The typed `postMessage` messages exchanged between a site's preview and the
Studio: `ek:git-hello`, `ek:git-ready`, `ek:git-navigated`, `ek:git-text-edit`,
`ek:git-rich-edit`, `ek:git-image-pick`, `ek:git-image-set`, `ek:git-revert`, `ek:git-mark-unresolvable`,
`ek:git-get-scroll`, `ek:git-scroll`, `ek:git-set-scroll`, `ek:git-key`. All are part of
`ekMessage`; use `parseMessage`, `createMessage` and `isAllowedOrigin` to
handle them. Reference:
[docs/GIT-MODE.md](https://github.com/tokyn-studio/editkraft/blob/main/docs/GIT-MODE.md#message-protocol).

> Git mode is in early access; the `ek:git-*` messages ship with the next
> release.

## Classic mode (legacy)

Everything below belongs to the original block-based setup, which stays
supported for existing sites.

### What's in here

- **Field primitives** (`ekText`, `ekRichText`, `ekImage`, `ekLink`, `ekSelect`,
  `ekColor`, `ekList`, `ekReference`) — the building blocks for a block's `props` schema.
  Each carries `EkFieldMeta` (kind, label, …) so tooling can render an editor
  for it without bespoke per-field code.
- **Block definitions** (`defineBlock`, `blockSchema`, `pageContentSchema`,
  `validateBlockProps`) — a `Block` is `{ id, type, props }`; a page's content
  is `{ schemaVersion, blocks }`.
- **Versioning** (`SCHEMA_VERSION`, `isCompatible`, `majorOf`, `migrateContent`,
  `registerMigration`) — content written with an older schema version can be
  migrated forward; compatibility is checked by SemVer range.
- **Row schemas** (`ekPageRowSchema`, `ekPageVersionRowSchema`,
  `ekAssetRowSchema`, `pageStatusSchema`, `pageMetaSchema`) — the shape of the
  `ek_pages` / `ek_page_versions` / `ek_assets` tables that `editkraft init`
  migrates into the customer's Supabase.
- **Draft tokens** (`createDraftToken`, `verifyDraftToken`) — signed,
  short-lived tokens used by the preview route instead of the Draft Mode
  cookie, so preview also works inside a cross-origin iframe.
- **Preview protocol** (`PROTOCOL_VERSION`, `ekSelectMessage`,
  `ekUpdateMessage`, `ekTreeMessage`, `ekFocusFieldMessage`, `parseMessage`,
  `isAllowedOrigin`, …) — the typed `postMessage` events exchanged between the
  Studio and the preview bridge.
- **Rich text** (`sanitizeRichText`, `RICH_TEXT_ALLOWLIST`) — the allowed tag
  set and sanitizer for rich-text field values, applied centrally by the
  renderer so every consumer is secure by default.

- **Formatted text in git mode** (`sanitizeRichHtml`, `RICH_HTML_ALLOWLIST`,
  `isSafeRichHref`) — a strict, DOM-free validator for the HTML carried by
  `ek:git-rich-edit`. Returns `{ ok: true, html }` or `{ ok: false, reason }`
  and never repairs; run it on the server before writing `newHtml` anywhere.

### Breaking-change rule

Any change that invalidates an existing block tree, or changes the behavior of
a field primitive, is a **major release**. The Studio declares
`supportedSchemaVersions` as a SemVer range — this discipline is the entire
sync mechanism between the renderer, the CLI, and the Studio. See
[`docs/CONTRACT.md`](https://github.com/tokyn-studio/editkraft/blob/main/docs/CONTRACT.md) and
[`docs/DECISIONS.md`](https://github.com/tokyn-studio/editkraft/blob/main/docs/DECISIONS.md) in the repo root for the full
contract and the reasoning behind each decision.

## License

MIT
