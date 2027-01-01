# @editkraft/react

**Client editing for Next.js sites that live in Git** (Vite + React: early). Your client clicks a
text or image in a preview of their site, edits it, and the change becomes a
commit in the site's GitHub repository — no content database, no rebuild of
the site into CMS blocks.

[editkraft.com](https://editkraft.com) · [Docs](https://editkraft.com/docs) ·
[Repository README](https://github.com/tokyn-studio/editkraft#readme) ·
[Developer reference](https://github.com/tokyn-studio/editkraft/blob/main/docs/GIT-MODE.md)

> **Status — git mode: early access.** It needs version 0.16.0 or later. If
> `@editkraft/react/source` cannot be resolved, your installed version is older.
> It is tested on one real Next.js site so far.

This package is the only thing a site needs for git mode. The editor (the
hosted Studio at `studio.editkraft.com`) is a separate, closed-source product.

## Git mode

```bash
npm i @editkraft/react
```

**1. Wrap your Next config:**

```ts
// next.config.ts
import { withEditkraftSource } from "@editkraft/react/source/next";

export default withEditkraftSource(nextConfig);
```

**2. Render the bridge in your root layout, inside `<body>`:**

```tsx
// app/layout.tsx
import { EditkraftSourceBridge } from "@editkraft/react/source";

<EditkraftSourceBridge studioOrigins={["https://studio.editkraft.com"]} />
```

The Studio can open a pull request with exactly these two changes for you.

### What it does

- **Build time, preview builds only:** a loader adds
  `data-ek-loc="<file>:<line>:<col>"` to HTML elements with text, to
  `<Link>` and to `<img>` / `<Image>`. Production HTML is unchanged.
- **In the browser:** the bridge is inert for regular visitors, and small:
  the component you import is about 1 KB gzipped. The editor (about 27 KB
  gzipped, no Zod) is a separate chunk, fetched only inside the Studio iframe. Only when the
  page is embedded in an iframe by an origin listed in `studioOrigins`, and
  that origin has sent a handshake, does it make annotated elements editable
  and report edits via `postMessage` — to that origin only. No network
  requests, no cookies, no tracking.

### When annotation is active

| `EDITKRAFT_SOURCE` | `VERCEL_ENV` | Annotation |
| --- | --- | --- |
| `1` | anything | on (explicit opt-in, also in production) |
| `0` | anything | off (explicit opt-out) |
| unset / other | `preview` | on |
| unset / other | `production`, `development`, unset | off |

On Vercel that means zero configuration. Netlify deploy previews and branch
deploys (`NETLIFY=true`, `CONTEXT=deploy-preview` / `branch-deploy`) are
detected as well. On Cloudflare Pages and elsewhere set `EDITKRAFT_SOURCE=1`
for the build your draft branch is served from. Note that `data-ek-loc`
exposes source file paths in the HTML of annotated builds.

### Options

```ts
withEditkraftSource(nextConfig, {
  root: "../..",   // monorepo: directory the paths are relative to (default: cwd)
  enabled: true,   // override the environment decision
});
```

### Vite + React (early)

```ts
// vite.config.ts
import { editkraftSource } from "@editkraft/react/source/vite";

export default defineConfig({ plugins: [editkraftSource(), react()] });
```

```tsx
// src/main.tsx — next to <App />
import { EditkraftSourceBridge } from "@editkraft/react/source/client";

<EditkraftSourceBridge studioOrigins={["https://studio.editkraft.com"]} />
```

Same activation rules as above. The bridge from `source/client` has no
`next/*` import and follows route changes through the History API, so it works
with react-router or any other client router. `next` is an optional peer
dependency.

### Compatibility and limits

| Framework | Status |
| --- | --- |
| Next.js 15.5 and 16 (App Router), Turbopack and webpack | tested, on a real site |
| Vite 8 + React 19 + react-router 7 | early — tested with the repository's fixture app only |
| Anything else (Pages Router, Remix, Astro, Vue, Svelte …) | not supported |

- Only known HTML elements, custom elements, `<Link>` and `<Image>` are
  annotated — text passed to your own components is editable where an HTML
  element finally renders it. react-three-fiber elements and SVG internals are
  never touched.
- List items and sections can be moved, duplicated, removed, added or hidden only
  where the source proves what the change means, for example a `.map(…)` over an
  array literal.
- Text assembled from several parts (`© {year} {name}`) is not editable.
- Formatted text (`dangerouslySetInnerHTML`) is editable with a small toolbar
  (bold, italic, link, bulleted list) as long as the block only uses `p`, `br`,
  `strong`/`b`, `em`/`i`, `u`, `a href`, `ul`/`ol`/`li` and attribute-free
  `span`. Blocks with anything else (images, headings, classes, styles) stay
  locked, so no markup is ever lost. The prop must sit directly on a host
  element.

Annotation rules, the `ek:git-*` message protocol, `planSetupEdits` /
`planViteSetupEdits` (`@editkraft/react/source/setup`) and troubleshooting:
[docs/GIT-MODE.md](https://github.com/tokyn-studio/editkraft/blob/main/docs/GIT-MODE.md).

## Classic mode (legacy)

The original block-based setup: sections are registered as blocks with Zod
schemas and content lives in the site owner's Supabase. It stays supported for
existing sites; new sites should use git mode. Everything below this line is
classic mode. It additionally needs `@editkraft/schema`, `zod` and
`@supabase/supabase-js` v2, and is set up with the
[`editkraft` CLI](https://www.npmjs.com/package/editkraft).

```bash
npm i @editkraft/react @editkraft/schema zod @supabase/supabase-js
```

### Registry

Pair each block definition with its React component:

```ts
import { createRegistry } from "@editkraft/react";
import { defineBlock, ekText, ekImage } from "@editkraft/schema";
import { z } from "zod";
import { Hero } from "./Hero";

export const registry = createRegistry([
  {
    definition: defineBlock({
      type: "Hero",
      label: "Hero section",
      schema: z.object({
        headline: ekText({ label: "Headline" }),
        image: ekImage({ label: "Image" }),
      }),
    }),
    component: Hero,
  },
]);
```

`createRegistry` validates that every block type has both a definition (with a
schema) and a component.

### Inline editing: `data-ek-field`

The Studio edits **exclusively inline** in the live preview — there is no
property panel. A block opts its elements into editing with
`data-ek-field="<propName>"`:

```tsx
export function Hero({ headline, cta }: { headline: string; cta?: EkLinkValue }) {
  return (
    <section>
      <h1 data-ek-field="headline">{headline}</h1>
      {cta ? <a data-ek-field="cta" href={cta.href}>{cta.label}</a> : null}
    </section>
  );
}
```

- `text`/`richText` fields become contenteditable (richText gets a formatting
  toolbar), `link` fields get a link popover, `image` fields open the asset
  picker, `select` fields open an options popover (see below).
- richText supports headings, bold/italic/underline/strikethrough, links and —
  via the toolbar — bullet/numbered lists and blockquotes. The sanitizer also
  keeps `code`, `br`, `hr` and `target="_blank"` on links (with enforced
  `rel="noopener noreferrer"`); everything else is stripped.
- A block **without** `data-ek-field` renders normally but cannot be edited —
  the most common mistake when writing new blocks.
- Repeating structures (card grids, rows) are modelled as a parent block with
  `slots` plus child blocks — not as object arrays (`ekList` accepts primitive
  lists only and is not inline-editable; prefer one `ekRichText` field for
  paragraph lists).

### Select fields: `ekSelect`

`ekSelect` models a strict choice from fixed values (icon keys, layout
variants, …). In the preview, clicking the element opens an options popover —
no free-text editing. Rendering the value stays in the block; always keep a
fallback for unknown values:

```tsx
import { defineBlock, ekSelect, ekText } from "@editkraft/schema";
import { z } from "zod";

const featureDefinition = defineBlock({
  type: "Feature",
  label: "Feature",
  schema: z.object({
    icon: ekSelect({
      label: "Icon",
      options: [
        { value: "bolt", label: "Lightning" },
        { value: "shield", label: "Shield" },
        { value: "star" }, // label optional — the popover shows the value
      ],
    }),
    title: ekText({ label: "Title" }),
  }),
});

const icons: Record<string, ReactNode> = { bolt: <BoltIcon />, shield: <ShieldIcon />, star: <StarIcon /> };

export function Feature({ icon, title }: { icon: string; title: string }) {
  return (
    <div>
      {/* Fallback rendering: unknown key → default icon instead of a crash */}
      <span data-ek-field="icon">{icons[icon] ?? <StarIcon />}</span>
      <h3 data-ek-field="title">{title}</h3>
    </div>
  );
}
```

Validation is a strict enum over the option values; selecting an option in the
preview writes the value immediately (no debounce).

### Rendering a page

```tsx
import { EditkraftPage } from "@editkraft/react";

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const supabase = createServerClient(/* ... */);
  return (
    <EditkraftPage
      supabase={supabase}
      slug={(await params).slug}
      registry={registry}
    />
  );
}
```

`EditkraftPage` loads the published page from the customer's Supabase and
renders its block tree through the registry. If no published page exists it
throws `EditkraftError` with code `PAGE_NOT_FOUND` — or pass `notFound` to
render a fallback instead of throwing. On an incompatible `schemaVersion` it
throws `EditkraftSchemaError` with a clear upgrade/migration message.

Read directly with `loadPublishedPage` / `loadDraftContent` when
you need more control than the `EditkraftPage` component provides.

### Revalidate handler

```ts
// app/api/editkraft/revalidate/route.ts
import { createRevalidateHandler } from "@editkraft/react";

export const POST = createRevalidateHandler({
  secret: process.env.EDITKRAFT_REVALIDATE_SECRET,
});
```

Call this endpoint from a Supabase webhook on publish; it's secured with a
shared secret and invalidates the ISR cache tag for the affected page
(`pageTag(slug)`), the tag of the collection the slug may belong to
(`collectionTag(<first path segment>)`, see Collections below) and, for a
`{ globals: true }` payload, `globalsTag()`. Works on Next.js 14, 15 and 16
(tags are expired immediately).

### Collections

Collections model structured item types like a blog: items with fixed fields
(ek primitives) plus a richText body, stored in `ek_collections` /
`ek_collection_items`. Define the collection in `@editkraft/schema` and
register it together with an item template:

```tsx
import { defineCollection, ekImage, ekRichText, ekText } from "@editkraft/schema";
import { createRegistry } from "@editkraft/react";
import { z } from "zod";

export const blog = defineCollection({
  slug: "blog",
  name: "Blog",
  schema: z.object({
    title: ekText({ label: "Title" }),
    cover: ekImage({ label: "Cover" }).optional(),
    body: ekRichText({ label: "Body" }),
  }),
});

// Template: receives { item } and marks fields with data-ek-field —
// exactly like a block component.
export function Article({ item }: { item: { title: string; body: string } }) {
  return (
    <article>
      <h1 data-ek-field="title">{item.title}</h1>
      <div data-ek-field="body" dangerouslySetInnerHTML={{ __html: item.body }} />
    </article>
  );
}

export const registry = createRegistry([
  // ...block entries...
  { collection: blog, template: Article },
]);
```

`createRegistry` validates collection entries (template present, unique slug,
no collision with block types) and exposes them via
`registry.getCollection(slug)`. Internally each collection is also registered
as a synthetic block type `"$collection:<slug>"`, which is how the preview
bridge edits items inline without a second code path.

Load published items in your routes:

```ts
import { getCollection, getCollectionItem } from "@editkraft/react";

// List: published items only, ordered sort_order (nulls last), then published_at desc.
const posts = await getCollection(supabase, "blog", {
  locale: "de",
  defaultLocale: "de",
  limit: 20,            // optional
  // order: { column: "published_at", ascending: false },  // optional override
});
// → { id, slug, locale, data, publishedAt, sortOrder, meta }[]

// Detail: one published item or null. Same locale fallback as loadPublishedPage.
const post = await getCollectionItem(supabase, "blog", params.slug, {
  locale: "de",
  defaultLocale: "de",
});
```

`meta` is the item's SEO meta from the Studio (`title`, `description`,
`ogImage`, `noindex`), the same shape as a page's `meta`. It is `{}` when
nothing is set, or when the site has not applied the
`editkraft_collection_item_history` migration yet. Use it in `generateMetadata`:

```ts
export async function generateMetadata({ params }): Promise<Metadata> {
  const { slug } = await params;
  const post = await getCollectionItem(supabase, "blog", slug, { locale: "de" });
  if (!post) return {};
  return {
    title: post.meta.title ?? String(post.data.title ?? ""),
    ...(post.meta.description ? { description: post.meta.description } : {}),
    ...(post.meta.ogImage ? { openGraph: { images: [post.meta.ogImage] } } : {}),
    ...(post.meta.noindex ? { robots: { index: false } } : {}),
  };
}
```

Both loaders are cached with `unstable_cache` and bound to
`collectionTag("blog")`, so statically rendered blog routes refresh when an
item is published (the default revalidate handler invalidates that tag). Pass
`cache: false` to always read fresh from Supabase.

For the Studio's item mode, the scaffolded preview route builds a synthetic
one-block tree with `itemToBlock(collectionSlug, itemId, draftData)` (from
`@editkraft/schema`) and passes it to `EditkraftPreview` as regular `content`
— inline editing, toolbar and popovers work unchanged.

### Preview bridge

`@editkraft/react/preview` exports `EditkraftPreview`, a client component used
by the draft preview route (scaffolded by `editkraft init`). It renders draft
content, overlays click targets over registered blocks, and exchanges
`postMessage` events with the Studio (selection, live prop updates, inline
rich-text editing, image cropping).

### Errors

All thrown errors are instances of `EditkraftError` with a stable `code`:
`REGISTRY_INVALID`, `SCHEMA_INCOMPATIBLE`, `PAGE_NOT_FOUND`, `CONTENT_INVALID`.
None of them are silent — each carries an actionable message.

## License

MIT
