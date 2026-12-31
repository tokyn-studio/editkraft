---
"editkraft": patch
---

The scaffolded public route (`app/[...slug]/page.tsx`) now builds complete, locale-safe metadata. `generateMetadata` used an unfiltered single-row query on `ek_pages`, which fails as soon as a slug is published in more than one locale and left the metadata empty. It now resolves the page through `loadPublishedPage` with the same locale options as the page itself, and maps the Studio's SEO fields: `meta.title` (falls back to the page name), `meta.description`, `meta.ogImage` (Open Graph image) and `meta.noindex` (robots). Existing projects are not touched by `editkraft init`; copy the new `generateMetadata` from a fresh scaffold to adopt it.
