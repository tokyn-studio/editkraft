# @editkraft/react

## 0.15.0

### Minor Changes

- 13a869b: Git mode: findings from an end-to-end test on a client site.

  - **Text next to an icon is editable.** An annotated element counts as simple text when, apart from decorative children, it holds only text and `<br>`. Decorative: `<svg>`, `<img>`, anything with `aria-hidden="true"`, empty `<i>` / `<span>`. In `<a><svg/>Text</a>` only the text is edited — it is wrapped in a temporary `<span data-ek-git-wrap>` while editing, so the icon cannot be deleted, and commit, cancel and revert restore the original shape. In `<a><svg/><span>Text</span></a>` the annotated `<span>` is the target and the hover label attaches to it even when the pointer is on the icon or the link's padding. `oldText` / `newText` never include decorative children. A plain click on the link still navigates.
  - **`ek:git-rich-edit` has a new optional `formattingChanged: boolean`.** `false` when the canonical new HTML differs from the canonical old HTML only in wording (same tags in the same order, same `href`s, text in the same places), `true` otherwise.
  - **Scroll position across preview reloads.** New messages: Studio → site `ek:git-get-scroll {}`, answered with site → Studio `ek:git-scroll { x, y }`; Studio → site `ek:git-set-scroll { x, y }` (clamped to the document size, no smooth scrolling, repeated on the next two animation frames). `x` / `y` are finite numbers.
  - **The bridge's label and toolbar stay above cookie banners and other overlays.** They live in one 0×0, `pointer-events: none` container under `<html>` that is a `popover="manual"` element in the top layer where the Popover API exists (highest `z-index` otherwise) and is raised again each time the label or toolbar appears. Annotated text inside `[role="dialog"]`, `[aria-modal="true"]` and consent banners is editable like any other.
  - Docs: `docs/setup-pr/PR_BODY.vite.md` (setup pull-request description for Vite + React sites), `docs/GIT-MODE.md`.

- 18ee885: Git mode: a much smaller production footprint and several hardening fixes from an independent review.

  - **Bundle size.** `@editkraft/react/source` and `@editkraft/react/source/client` are now tiny entries (about 1 KB gzipped): they only check `window.parent !== window` and wait for an `ek:git-hello` from an allowed Studio origin. The editor (`dist/source-core.js`, about 10 KB gzipped) is loaded with a dynamic `import()` only inside that iframe, so webpack, Turbopack and Vite emit it as a separate chunk. Before, about 28 KB gzipped — including Zod and every message schema — sat in the client bundle of every page. The bridge validates `ek:git-*` messages with small hand-written guards; the Zod schemas in `@editkraft/schema` stay the canonical definition and a test keeps both in step. No API change.
  - `@editkraft/schema`: new Zod-free entry `@editkraft/schema/rich-html` (`sanitizeRichHtml`, `isSafeRichHref`, `RICH_HTML_ALLOWLIST`) — the same exports as from the package root.
  - `sanitizeRichHtml` is stricter: named character references are accepted only from a fixed list (`&amp;` `&lt;` `&gt;` `&quot;` `&apos;` `&nbsp;`) — unknown names such as `&notanentity;` were accepted, but browsers apply legacy prefix entities to them (`&not` → `¬`). Numeric references must point to a non-control code point (no C0/C1 controls, surrogates, non-characters or values above U+10FFFF). `isSafeRichHref` additionally rejects the bidi isolate controls U+2066–U+2069 and U+061C (U+202A–U+202E were already rejected).
  - Annotation: only known HTML elements that can hold text or images, custom elements (name contains `-`), `<Link>` and `<Image>` get `data-ek-loc`. Other lowercase tags are never annotated — react-three-fiber elements (`<mesh>`, `<group>`, `<primitive>` …, where a dashed prop is resolved as a property path), everything inside `<svg>` / `<math>`, form fields and table scaffolding. `annotateSource` builds its output in one pass (a 660 KB file with 20,000 elements: about 2.2 s → about 0.1 s).
  - `planViteSetupEdits`: the bridge is appended as a sibling only inside a fragment (`<>`, `Fragment`, `React.Fragment`) or `StrictMode`; every other root — providers, routers, `Suspense`, host elements — is wrapped in a fragment instead, because an extra child breaks function-as-children providers and `Children.only` consumers. A config bound with `let` / `var` is reported as `manual` (`unsupported-config-export`).
  - Bridge: Enter and Escape during an IME composition no longer commit or cancel the edit. Reverting several edits of one element restores the true original in any order (text, formatted text and images). `defaultParagraphSeparator` and `styleWithCSS` are restored to their previous values when formatted-text editing ends.

- 68c8112: Git mode (prototype): edit text and images of an existing Next.js site straight in its repository.

  - `@editkraft/schema`: new `ek:git-*` protocol messages (`ek:git-hello`, `ek:git-ready`, `ek:git-navigated`, `ek:git-text-edit`, `ek:git-rich-edit`, `ek:git-image-pick`, `ek:git-image-set`, `ek:git-revert`), part of `ekMessage` / `parseMessage`. `ek:git-text-edit` carries two optional disambiguation fields: `occurrence: { index, total }` (position among annotated simple-text elements with the same original text) and `context: { before, after }` (neighbouring texts, max. 80 chars, `null` at the page edges). Both describe the original page: elements with unsaved local edits count with their original text.
  - `@editkraft/schema`: `ek:git-rich-edit` `{ editId, loc, pathname, oldHtml, newHtml, oldText, newText, tag, occurrence?, context? }` for formatted text. `oldHtml` is the block's `innerHTML` before the edit (the server-delivered markup for the first edit of a block, the previous `newHtml` afterwards), `newHtml` the canonical serialisation. New `sanitizeRichHtml(html)` — a strict, DOM-free tokenizer returning `{ ok: true, html } | { ok: false, reason }` — plus `RICH_HTML_ALLOWLIST` and `isSafeRichHref(href)`. Allowed: `p`, `br`, `strong`, `b`, `em`, `i`, `u`, `a` (only `href`; `http(s)://`, `mailto:`, `tel:`, or a relative target starting with `/` or `#`), `ul`, `ol`, `li`, attribute-free `span`. Everything else is rejected, not repaired: other tags and attributes, entity- or whitespace-obfuscated schemes, comments, CDATA, misnested or unclosed tags, uppercase tags, unquoted attributes, control characters. The Studio must re-validate `newHtml` with the same function on the server.
  - `@editkraft/react/source/next`: `withEditkraftSource(nextConfig)` registers a build loader (Turbopack and webpack) that adds `data-ek-loc="<file>:<line>:<col>"` to JSX host elements with text/expression children, to `<Link>` (next/link) with such children and to `<img>` / `<Image>`. Host elements rendered with `dangerouslySetInnerHTML` additionally get `data-ek-rich="1"`; elements whose text is assembled from several parts (more than one expression child, or text mixed with an expression, e.g. `© {year} {name}`) get `data-ek-mixed="1"`. Active on Vercel preview deployments (`VERCEL_ENV=preview`, zero config) or with `EDITKRAFT_SOURCE=1`; `EDITKRAFT_SOURCE=0` opts out, and production (`VERCEL_ENV=production`) is never annotated unless `EDITKRAFT_SOURCE=1` is set explicitly. The `enabled` option overrides the environment. Production builds are unchanged. Also exports `isEditkraftSourceEnabled(env)` and the pure `annotateSource(code, relPath)`.
  - `@editkraft/react/source`: `<EditkraftSourceBridge studioOrigins={[...]} />`, the client bridge that makes annotated text and images editable inside the Studio iframe. Inert outside an iframe and without a handshake from an allowed origin. Starting an edit selects the whole text so typing replaces it. Formatted text (`data-ek-rich`) is editable when its current DOM consists only of allowlisted markup: click (or the hover label / Alt-click inside links) opens a contenteditable session with a floating toolbar (Bold, Italic, Link with an inline URL field, Bulleted list, Clear formatting, Done); Enter adds a paragraph or list item, `<br>` elsewhere; paste and drop are plain text; Escape restores, blur or Done commits a canonical serialisation as `ek:git-rich-edit`; `ek:git-revert` restores it. Blocks containing anything else (images, headings, classes, inline styles, comments …) stay locked with a "This formatted block uses elements that can't be edited here yet" hint and never post. Assembled text (`data-ek-mixed`) is outlined with a "This text is assembled from several parts and can't be edited here" hint and never posts an edit. `ek:git-ready` is sent exactly once per page load (per Studio origin and pathname) as the answer to the first `ek:git-hello`, however many hellos follow, also under React StrictMode or when the component is mounted twice; after a reload the bridge re-activates silently from `sessionStorage` and still answers the next hello once. A hello after a client-side route change is answered again. Text is read back without inventing spaces between adjacent inline elements.
  - `@editkraft/react/source/setup`: new pure `planSetupEdits({ nextConfigSource, nextConfigPath, layoutSource, layoutPath, studioOrigin })` that computes the two setup edits (wrap the Next config with `withEditkraftSource`, render `<EditkraftSourceBridge>` at the end of `<body>`) for the Studio's automatic setup pull request. Returns `edited`, `unchanged` (already set up) or `manual` (with a reason and instructions) per file; idempotent, and every result is re-parsed before it is returned.
  - Package metadata (`description`, `keywords`, `homepage`, `bugs`) and English READMEs that lead with git mode; classic mode is documented as legacy.

- d4f6de2: Git mode: plain text edits can no longer arrive garbled, and the Studio hears <kbd>Esc</kbd>.

  - **Old and new text come from the DOM structure only.** `oldText` and `newText` of `ek:git-text-edit` are derived by one function from text nodes and `<br>` (never `innerText`), with whitespace collapsed. Inline elements (`<span>`, `<b>`, `<font>`) never separate words, whatever their `display`; block tags do unless they flow inline.
  - **Single-line elements stay single-line.** In an element without a `<br>`, <kbd>Shift</kbd>+<kbd>Enter</kbd>, `insertParagraph` / `insertLineBreak` input and line breaks in pasted, dropped or inserted text are blocked or turned into spaces. Elements left behind by the browser (`<div>` lines) are replaced by the reported text.
  - **Sanity check before sending.** More than two consecutive line breaks, an exploding whitespace share or one-character-per-element leftovers that the old text did not have: the edit is not sent, the element is restored and a notice appears ("Couldn't read this text. Please try again.").
  - **Split text is editable.** Text that a library wrapped per character or word at runtime (`<h1><span>H</span><span>i</span></h1>`: inline `<span>` / `<div>` wrappers without `data-ek-loc`, up to three levels) is edited through a temporary flat text node; cancel and `ek:git-revert` restore the original wrappers.
  - **New message `ek:git-key { key: "Escape" }`** (site → Studio): sent when <kbd>Esc</kbd> is pressed inside the page while no edit is in progress. During an edit <kbd>Esc</kbd> cancels the edit and is not forwarded.

- b800acf: Git mode beyond Next.js: early support for Vite + React sites, Netlify preview detection, and a way for the Studio to mark content that has no literal in the source.

  - `@editkraft/react/source/vite` (new): `editkraftSource(options?)`, a Vite plugin (`enforce: "pre"`, build and dev server with HMR) that annotates the project's `.tsx`/`.jsx` files like the Next loader. Paths are relative to Vite's `root`; the `root` option points at the repository root in monorepos. Returns a real source map for every changed file (line numbers never change, columns behind an inserted attribute do). Also exports `isEditkraftSourceEnabled`, `annotateSource`, `SOURCE_LOC_ATTR`. No dependency on `vite`.
  - `@editkraft/react/source/client` (new): `EditkraftSourceBridge` without any `next/*` import, for React apps without Next. Same props as the Next entry plus optional `unwrapImageSrc(src, img)`. It follows route changes through the History API (`popstate` plus wrapped `history.pushState` / `replaceState`), only after the Studio handshake, and removes the wrappers on unmount. Also exports `watchHistoryNavigation`.
  - `@editkraft/react/source`: unchanged export name and props. The bridge is now a framework-neutral core with two thin entries; this one keeps `usePathname` and the `/_next/image` unwrapping.
  - Activation: Netlify previews are detected next to Vercel — `NETLIFY=true` with `CONTEXT=deploy-preview` or `CONTEXT=branch-deploy` switches annotation on, in `withEditkraftSource` as well as in the Vite plugin. Cloudflare Pages is deliberately not detected (a build cannot tell its preview from production); set `EDITKRAFT_SOURCE=1` in the Preview environment. `EDITKRAFT_SOURCE=1` / `0` and the `enabled` option still win.
  - `@editkraft/schema`: new message `ek:git-mark-unresolvable { editIds: string[], reason: string }` (Studio → site), part of `ekMessage` / `parseMessage`; 1–200 ids, `reason` up to 200 characters.
  - Bridge: on `ek:git-mark-unresolvable` the listed edits (and any other open edit of the same elements) are reverted and those elements show "This text is managed elsewhere and can't be changed here" (images: "This image is managed elsewhere …") instead of the editor until the page is reloaded. The mark also covers elements with the same `data-ek-loc`, tag and content, so it survives a client-side route change. The reason is stored as `data-ek-git-unresolvable`.
  - Bridge: notice labels no longer intercept clicks on what they cover, and the hover label is placed below an element that sits at the top edge of the viewport instead of on top of it (a navigation link in the first 24px could not be clicked).
  - `@editkraft/react/source/setup`: new pure `planViteSetupEdits({ viteConfigSource, viteConfigPath, entrySource, entryPath, studioOrigin })`. Adds `editkraftSource()` to the `plugins` array (`defineConfig({…})`, function form, bare object, `satisfies`, top-level constant, `[…].filter(Boolean)`; `.ts`/`.mts`/`.js`/`.mjs`) and renders the bridge in the root JSX tree of `src/main.tsx` or `src/App.tsx` — as the last child of the outermost fragment or `StrictMode`, otherwise (providers, routers, host elements, `<App />` …) by wrapping the root in a fragment. Same guarantees as `planSetupEdits`: idempotent, byte-preserving, re-parsed, `manual` with instructions when unsure. New manual reasons: `no-plugins-array`, `no-render-root`, `multiple-render-roots`.
  - `next` and `@supabase/supabase-js` are now optional peer dependencies of `@editkraft/react`: git mode on Vite needs neither.

### Patch Changes

- f20f404: Security (classic mode): unpublished collection-item edits were readable with the public anon key.

  `ek_collection_items` had a table-level `select` grant for `anon` / `authenticated` and only a row policy (`published_data is not null`). Row-level security filters rows, not columns, so for every item that was already published a visitor could also read `draft_data` — the not-yet-published edits — through the Supabase REST API. Never-published items were not affected.

  - `@editkraft/schema`: new migration `editkraft_collection_item_draft_privacy` (`collectionItemDraftPrivacyMigration()`, last entry of `ekMigrations()`), mirroring `ek_globals`: it revokes the table-level privileges from `anon` / `authenticated` and grants `select` only on the published columns (`COLLECTION_ITEM_PUBLIC_COLUMNS`: `id`, `collection_id`, `slug`, `locale`, `translation_group_id`, `published_data`, `published_at`, `sort_order`, `created_at`, `updated_at`, `meta`). `draft_data` is readable by `service_role` only. Idempotent, changes no data, skips columns or tables that do not exist. Already-shipped migrations are unchanged.
  - `@editkraft/react`: `getCollection` / `getCollectionItem` already select only granted columns and keep working with the anon key. If `meta` exists but is not granted yet (the new migration ran before `editkraft_collection_item_history`), they fall back to the select without `meta` instead of failing, and log a one-time warning that names the fix. `editkraft_collection_item_history` now grants `select (meta)` to `anon` / `authenticated` itself, so the two migrations work in either order. Draft reads (`/editkraft/preview`) use the service-role client and are unaffected.
  - `editkraft` (CLI): `init` writes the new migration file (derived from `ekMigrations()`); re-running `init` in an existing project keeps every existing file and adds only the missing migration.

  **Action required for existing sites that use collections:** apply the new migration to the site's Supabase database — re-run `npx editkraft init` to get the file and push it (`supabase db push`), run the SQL of `collectionItemDraftPrivacyMigration()` in the SQL editor, or let the Studio apply pending migrations. Until then drafts of published items stay readable. After the migration, custom queries against `ek_collection_items` with the anon key must name their columns: `select("*")` and any reference to `draft_data` (select, filter or order) now fail with `permission denied` (42501).

- cbdcd8a: Collections: SEO meta, cache tags and Next.js 16 compatible revalidation.

  - `getCollection` / `getCollectionItem` now return `meta` (the item's SEO meta: `title`, `description`, `ogImage`, `noindex`). Additive; `{}` when nothing is set. Sites without the `editkraft_collection_item_history` migration keep working: the loaders fall back to the previous query and return `meta: {}`.
  - `getCollection` / `getCollectionItem` are now cached with `unstable_cache` and bound to the new `collectionTag(slug)`, like pages and globals. Before, statically rendered blog routes were not refreshed by the revalidate webhook. Pass `cache: false` to read fresh on every call.
  - `createRevalidateHandler` also invalidates `collectionTag(<first path segment of the slug>)`, so the item publish the Studio already sends (`blog/<item>` and `blog`) refreshes list and detail routes. Response shape and webhook payload are unchanged.
  - `revalidateTag` is called with `{ expire: 0 }` as second argument. Next.js 16 deprecates the single-argument form and logged a warning on every publish; Next.js 14/15 ignore the argument. Behaviour is unchanged: tags expire immediately.
  - New export: `collectionTag(slug)`.

- Updated dependencies [f20f404]
- Updated dependencies [13a869b]
- Updated dependencies [18ee885]
- Updated dependencies [68c8112]
- Updated dependencies [d4f6de2]
- Updated dependencies [b800acf]
  - @editkraft/schema@0.12.0

## 0.14.2

### Patch Changes

- Updated dependencies
  - @editkraft/schema@0.11.0

## 0.14.1

### Patch Changes

- 24f2af5: Maintenance patch release; no functional changes. The preview reports its build-time runtime version (`0.14.1`) to the Studio unchanged.

## 0.14.0

### Minor Changes

- 0961e5f: The preview now reports its own runtime version to the Studio (a raw `ek:runtime-info` message with the `@editkraft/react` version, injected at build time). The Studio uses this to hint when a site runs an older runtime and to suggest `npx editkraft update`. Additive and backward compatible.

## 0.13.0

### Minor Changes

- 178ec3e: Textausrichtung im Rich-Text-Editor: links / mittig / rechts. Der Sanitizer (`@editkraft/schema`) erlaubt jetzt `text-align` (nur die validierten Werte left/center/right/justify, nur auf Block-Tags p/h2/h3/li/blockquote; als frisch gebautes `style="text-align:…"`, nie roh durchgereicht). Die Format-Toolbar (`@editkraft/react`) bekommt drei Ausrichtungs-Buttons, die den aktuellen Stand spiegeln und `text-align` per CSS (styleWithCSS) setzen.

### Patch Changes

- Updated dependencies [178ec3e]
  - @editkraft/schema@0.10.0

## 0.12.0

### Minor Changes

- 0fe4cfe: Preview-Bridge: Bild-Drag&Drop-Austausch auf koordinatenbasiertes Hit-Testing umgestellt. Native HTML5-Drop-Events überqueren die cross-origin-iframe-Grenze nicht zuverlässig (Chrome liefert `drop` im fremd-origin iframe gar nicht), weshalb der Austausch bisher nicht funktionierte. Das Studio managt den Drag jetzt per Pointer-Capture und schickt Cursor-Koordinaten (`ek:media-drag-move` / `ek:media-drop-at`); die Preview trifft das Bild-Feld per `elementFromPoint`, hebt es hervor und meldet den Drop via `ek:media-drop` zurück. Rückwärtskompatibel (reine Roh-Nachrichten).

## 0.11.0

### Minor Changes

- fe30199: Preview-Bridge: Bilder lassen sich per Drag & Drop aus der Studio-Medienbibliothek auf ein Bild-Feld ziehen, um es auszutauschen. Während des Ziehens (Studio sendet `ek:media-drag-start`/`ek:media-drag-end`) werden Bild-Felder als Drop-Ziele hervorgehoben; beim Ablegen meldet die Preview `ek:media-drop` mit `blockId`/`fieldKey` zurück, das Studio setzt das Asset ein. Additiv und rückwärtskompatibel – ältere Studios senden diese Nachrichten nicht.

## 0.10.1

### Patch Changes

- b30395e: Fix: published pages and globals now bind their read to the ISR cache tag
  (`pageTag(slug)` / `globalsTag()`) via `unstable_cache`, so the revalidate
  handler's `revalidateTag` actually invalidates them on publish. Previously the
  read path never applied the tag, so `revalidateTag(pageTag(slug))` was a no-op
  and published changes did not appear on the live site until the next redeploy.

## 0.10.0

### Minor Changes

- 3d94b91: Medienfeld: Neue Renderkomponente `EkMedia`, die den Wert eines `ekImage`-Feldes
  als Bild oder (bei `kind: "video"`) als stummes, loopendes Autoplay-Video rendert
  – mit denselben Frame-Styles. Das Bild-Popover im Editor wird zum Medien-Popover
  mit Bild/Video-Umschalter: Video-Upload (mp4/webm, bis 25 MB) oder URL, Poster-URL
  und Steuerelemente-Schalter.

### Patch Changes

- Updated dependencies [3d94b91]
  - @editkraft/schema@0.9.0

## 0.9.1

### Patch Changes

- 5340192: Editor: Die Bearbeiten-Popovers (Link/Button, Bild, Select) und der Bild-Crop
  schließen jetzt bei einem Klick daneben und bei Escape – vorher blieben sie bis
  zum Cancel-Klick offen. Ein Klick INS Popover (Felder/Buttons) lässt es offen.
  Außenklick übernimmt den eingegebenen Wert (wie das Verlassen einer
  Tabellenzelle), Escape verwirft ihn; der modale Crop-Modus bricht bei Außenklick
  ab, damit ein Streifklick keinen Rahmen festschreibt.

## 0.9.0

### Minor Changes

- d28d431: Editor: Ein Klick auf einen Button/Link im Canvas navigiert nicht mehr, sondern
  öffnet die Bearbeitung für Label + URL. Das gilt auch, wenn das ekLink-Feld auf
  einem Wrapper um den `<a>` sitzt (statt auf dem `<a>` selbst) oder wenn auf ein
  Icon/`<span>` innerhalb des Links geklickt wird. Ein `<a>` in einem richText-Feld
  öffnet weiterhin das Inline-Link-Popover; Links ohne editierbares Feld schlucken
  nur die Navigation und selektieren den Block.

## 0.8.2

### Patch Changes

- Updated dependencies [987bae5]
  - @editkraft/schema@0.8.0

## 0.8.1

### Patch Changes

- bebe296: The preview now applies incoming `ek:tree` messages: structural edits from
  the Studio (insert / delete / reorder blocks in the layers panel) update the
  canvas live, without saving or reloading. The message was already part of the
  protocol; older previews ignored it silently.

## 0.8.0

### Minor Changes

- be50169: Collections & blog (structured, repeatable content) — plus the reserved
  Symbols table:

  - **`defineCollection`**: structured fields (same ek-primitives as blocks) +
    richText body; items travel the preview protocol as synthetic
    `$collection:<slug>` blocks, so the entire inline-editing bridge works for
    articles unchanged. New helpers: `validateItemData`, `itemToBlock`,
    `isCollectionBlockType`, `collectionSlugOfBlockType`.
  - **Renderer**: `getCollection()` / `getCollectionItem()` (published-only,
    locale fallback) for list and detail routes; the registry accepts
    `{ collection, template }` entries.
  - **CLI**: `ek_collections`/`ek_collection_items` migration (snapshot
    publish, published-only RLS), the read-only **`editkraft scan`** command
    (detects frontmatter folders and uniform object arrays, suggests a field
    schema, `--json` for agents), preview-route template gains the item mode
    (`?collection=&item=`), and MIGRATE.md documents the collections playbook.
  - **CLI**: reserved `ek_symbols` migration (Roadmap 2.4 contract prep,
    unused in v1).

### Patch Changes

- Updated dependencies [be50169]
  - @editkraft/schema@0.7.0

## 0.7.0

### Minor Changes

- b72d0a5: Site globals — site-wide content (contact data, claim, …) defined in code,
  stored in the customer's Supabase, edited inline in the Studio:

  - **`defineGlobals`** (`@editkraft/schema`): declare globals with the existing
    field primitives; derives serializable `GlobalsFieldDescriptor[]` exactly
    like `defineBlock`. New row schema `ekGlobalsRowSchema`; two additive bridge
    messages `ek:globals` (descriptors + draft values, preview → studio) and
    `ek:global-update` (value patch, bidirectional). The tree format is
    unchanged — `SCHEMA_VERSION` stays 0.1.0; old counterparts parse the new
    messages to `null` and ignore them.
  - **Loaders & rendering** (`@editkraft/react`): `loadGlobals` /
    `loadDraftGlobals` (never throw — missing table or invalid values fall back
    to `null` so code defaults keep the site rendering), `globalsTag()` for ISR,
    and a `globals` option on `renderBlocks`/`EditkraftPage` that passes the
    values to every block as a `globals` prop.
  - **Inline editing** (`@editkraft/react` preview): elements marked
    `data-ek-global="<key>"` become contenteditable (kind `text`/`richText`),
    with the proven debounce + echo-guard mechanics; edits update every
    occurrence in the canvas and the server-rendered site chrome.
  - **Revalidate handler**: payload `{ globals: true }` invalidates the
    site-wide globals tag.
  - **CLI**: third scaffolded migration `*_editkraft_globals.sql` — single-row
    `ek_globals` table (`id = 1`), draft protected by a column GRANT
    (anon/authenticated can only select `id, published, updated_at`).

### Patch Changes

- Updated dependencies [b72d0a5]
  - @editkraft/schema@0.6.0

## 0.6.0

### Minor Changes

- 3a25858: Content editing complete — validated by two real customer onboardings:

  - **Rich text**: the sanitizer allowlist now covers `ul`/`ol`/`li`,
    `blockquote`, `code`, and the void tags `br`/`hr`; links may carry
    `target="_blank"` (then `rel="noopener noreferrer"` is enforced — attributes
    are still rebuilt, never passed through). The tree format is unchanged:
    `SCHEMA_VERSION` stays 0.1.0, older renderers strip the new tags gracefully.
  - **`ekSelect`** — new field primitive for strict choices (icon keys, layout
    variants): `ekSelect({ options: [{ value, label? }], label? })`. Validation
    is a strict enum; the field metadata (`kind: "select"` with options) travels
    through block descriptors and the preview protocol.
  - **Preview editing UI** (`@editkraft/react`): toolbar buttons for bullet/
    numbered lists and blockquote; select fields open an options popover and
    write immediately via `ek:update` (no contenteditable on select fields).
  - **CLI template**: the preview client documents how to render the site
    chrome (header/footer from a route-group layout) around the preview in a
    `pointer-events-none` wrapper.

### Patch Changes

- Updated dependencies [3a25858]
  - @editkraft/schema@0.5.0

## 0.5.3

### Patch Changes

- 2aa0aa6: Customer-ready scaffold — learnings from the first real end-to-end onboarding:

  - `init` now scaffolds the public render route (`app/[...slug]/page.tsx`) serving
    published pages incl. `generateMetadata`; existing static routes always win.
  - The example Hero block carries `data-ek-field` on every editable element and
    documents the inline-editing contract (blocks without the attribute render but
    cannot be edited in the Studio).
  - Preview client template documents the provider requirement for apps whose
    components need React context (next-intl, themes).
  - "Next steps" now covers installing `@supabase/supabase-js`, the i18n route
    placement, and the middleware-matcher exclusion for the Studio preview.
  - `.env.editkraft.example` points to the real Studio origin.
  - `@editkraft/react`: README documents the `data-ek-field` inline-editing
    contract and the slots-over-lists modelling rule.

## 0.5.2

### Patch Changes

- 55d1a25: Fixes two multi-locale bugs found while verifying Roadmap 1.4 against a real
  PostgREST: both broke as soon as a slug had 2+ locale rows, which is the
  normal state right after using the translation feature.

  - **`loadDraftContent` had no locale filter at all.** `.eq("slug",
slug).maybeSingle()` threw PostgREST's `PGRST116` ("multiple ... rows
    returned") once any two locales shared a slug, and the error was silently
    swallowed — the customer's live-preview route 404'd for _every_ locale of
    that slug, not just the newly created translation. `loadDraftContent` now
    accepts the same `locale`/`defaultLocale` options as `loadPublishedPage`,
    and a real query error is thrown instead of swallowed.
  - **`loadPublishedPage` without `options.locale` also threw on multi-row.**
    Legacy callers (every pre-0.5 customer route, and the CLI's scaffolded
    `[slug]/page.tsx`) call it with no `locale` — once two published locales
    exist for one slug, the unfiltered query now hits the same PGRST116 and the
    route 500s.

  **Decided no-locale semantics (applies to both `loadPublishedPage` and
  `loadDraftContent`, and to `getAlternateLocales`'s identify query, which had
  the same hazard):** without `options.locale`, rows are ordered by `locale`
  ascending and the first is taken deterministically (`.order("locale", {
ascending: true }).limit(1)`), instead of throwing or silently guessing
  `defaultLocale` — the function has no way to know a `defaultLocale`
  preference without the option. **Multi-locale sites should pass
  `options.locale` explicitly** rather than relying on this fallback.

  If you're on a multi-locale site (2+ rows sharing a slug), upgrade the
  customer route to pass `locale` — see the updated `[slug]/page.tsx` and
  `editkraft/preview/[[...slug]]/page.tsx` in `apps/example` for the pattern.

## 0.5.1

### Patch Changes

- f1e4cbf: The image popover can open the studio's asset library via a raw `ek:library-open` message, sitting alongside the existing crop and AI-editor actions and following the same origin discipline as `ek:ai-edit-open`.

## 0.5.0

### Minor Changes

- 9492038: Locale-aware rendering for the Roadmap 1.4 contract, plus English-first messages:

  - `loadPublishedPage` accepts `locale` and `defaultLocale` in its options. With
    `locale` set, the lookup is narrowed to that locale; if no published page exists
    for it and `defaultLocale` differs, it falls back to `defaultLocale`. Without
    either option, behavior is unchanged. The returned `PublishedPage` now includes
    `locale`.
  - New `getAlternateLocales(supabase, slug, locale?)` returns every published
    translation of a page (siblings sharing `translation_group_id`) for building
    `hreflang` alternates.
  - New `getSitemapEntries(supabase)` returns every published page's slug, locale,
    and last-updated timestamp across all locales, for building a sitemap.
  - `EditkraftPageProps` gains `locale` and `defaultLocale`, forwarded to
    `loadPublishedPage`. `EditkraftConfig` gains optional `locales` and
    `defaultLocale` fields.
  - All thrown/logged error messages in the data loader and `EditkraftPage` are now
    in English (previously German).
  - Restored two side effects the inline-editing refactor had silently dropped from
    image-field selection: the `ek:focus-field` postMessage after an image-field
    `ek:select`, and the `data-editkraft-selected` DOM attribute mirroring the
    current selection. Both use the same imperative, non-re-rendering mechanism the
    refactor introduced, so contentEditable fields still don't lose their cursor on
    selection change.

  > **Upgrade note:** `loadPublishedPage` now selects the `locale` and
  > `translation_group_id` columns unconditionally. Apply the i18n migration
  > (`*_editkraft_i18n.sql`, scaffolded by `npx editkraft init`) BEFORE
  > upgrading this package, or every page load fails with a self-describing
  > `CONTENT_INVALID` error (`column ek_pages.locale does not exist`).

- 103a10f: Rich-text formatting, link editing and image tools in the live preview:

  - Schema: rich-text allowlist extended by p/h2/h3/u/s; `ekImageValue.frame`
    (non-destructive 1:1 framing) plus `imageFrameStyles()` as a shared render
    helper for preview and published pages
  - React: floating formatting toolbar (B/I/U/S, paragraph/H2/H3, links),
    link popover (URL/mail/tel, button and inline links), image popover
    (replace, crop/frame, AI-edit hook), all wired through the existing
    postMessage bridge

### Patch Changes

- Updated dependencies [9492038]
- Updated dependencies [103a10f]
  - @editkraft/schema@0.4.0

## 0.4.0

### Minor Changes

- d86168c: Direct Manipulation im Preview: neue `ek:focus-field`-Nachricht, `ek:update` als
  bidirektionales Protokoll dokumentiert, dependency-freier `sanitizeRichText` +
  `RICH_TEXT_ALLOWLIST` (RichText-Speicherformat = sanitisiertes HTML-Subset).
  Renderer/Preview-Bridge macht `data-ek-field`-Elemente inline editierbar
  (contentEditable, Mini-Toolbar für RichText, Bild-Klick → `ek:focus-field`).
  Der Renderer (`renderBlocks`/`EditkraftPage`) sanitisiert `richText`-Props jetzt
  zentral vor der Übergabe an die Block-Komponente – secure-by-default, unabhängig
  davon, ob der Block-Autor selbst `sanitizeRichText` aufruft.

### Patch Changes

- Updated dependencies [d86168c]
  - @editkraft/schema@0.3.0

## 0.3.0

### Minor Changes

- Editor-Fundament: neue postMessage-Nachricht `ek:schema` (Preview liefert die
  Block-Feld-Deskriptoren ans Studio), `Registry.descriptors()`, `EditkraftPreview`
  sendet das Schema beim Mount. Neues signiertes Draft-Token (`createDraftToken`/
  `verifyDraftToken`, HMAC via Web Crypto) für cookie-freie Preview; `editkraft init`
  generiert die Preview-Route jetzt token-gegated (ENV `EDITKRAFT_PREVIEW_SECRET`).

### Patch Changes

- Updated dependencies
  - @editkraft/schema@0.2.0

## 0.2.1

### Patch Changes

- Preview-Fixes aus dem End-to-End-Test:
  - `createRevalidateHandler` importiert `next/cache` jetzt lazy zur Laufzeit, damit
    der statische Modulgraph von `@editkraft/react` in Client-nahen Bäumen sauber
    bleibt (sonst „revalidateTag only works in a Server Component").
  - `editkraft init` generiert die Preview jetzt als Server-Route + separaten
    Client-Wrapper (`preview-client.tsx`); die Registry wird client-seitig
    importiert und nicht mehr über die Server→Client-Grenze gereicht.

## 0.2.0

### Minor Changes

- Preview-Bridge: `EditkraftPreview` (Client-Komponente, Import über
  `@editkraft/react/preview`) rendert Draft-Content mit Klick-Overlays und spricht
  das postMessage-Protokoll mit dem Studio (`ek:ready`/`ek:tree` senden,
  `ek:update`/`ek:select` empfangen, Origin-Check). Neu: `loadDraftContent`
  (Draft-Loader für den Draft Mode) sowie die Tree-Utilities `updateBlockProps`
  und `findBlock`.

## 0.1.0

### Minor Changes

- Initial release des Renderers: `createRegistry` (Vollständigkeitsprüfung),
  `renderBlocks` (Props-Validierung, unbekannte Typen im Dev als Platzhalter, in
  Production übersprungen + `console.warn`, Slots/children), `EditkraftPage` und
  `loadPublishedPage` (lädt published Content aus der Kunden-Supabase, prüft die
  `schemaVersion` und wirft bei Inkompatibilität `EditkraftSchemaError`),
  `createRevalidateHandler` (Shared-Secret-geschützte, tag-basierte ISR-Revalidation).
