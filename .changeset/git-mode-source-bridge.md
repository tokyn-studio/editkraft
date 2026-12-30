---
"@editkraft/schema": minor
"@editkraft/react": minor
---

Git mode (prototype): edit text and images of an existing Next.js site straight in its repository.

- `@editkraft/schema`: new `ek:git-*` protocol messages (`ek:git-hello`, `ek:git-ready`, `ek:git-navigated`, `ek:git-text-edit`, `ek:git-image-pick`, `ek:git-image-set`, `ek:git-revert`), part of `ekMessage` / `parseMessage`. `ek:git-text-edit` carries two optional disambiguation fields: `occurrence: { index, total }` (position among annotated simple-text elements with the same original text) and `context: { before, after }` (neighbouring texts, max. 80 chars, `null` at the page edges).
- `@editkraft/react/source/next`: `withEditkraftSource(nextConfig)` registers a build loader (Turbopack and webpack) that adds `data-ek-loc="<file>:<line>:<col>"` to JSX host elements with text/expression children, to `<Link>` (next/link) with such children and to `<img>` / `<Image>`. Host elements rendered with `dangerouslySetInnerHTML` additionally get `data-ek-rich="1"`. Only active with `EDITKRAFT_SOURCE=1`; production builds are unchanged. Also exports the pure `annotateSource(code, relPath)`.
- `@editkraft/react/source`: `<EditkraftSourceBridge studioOrigins={[...]} />`, the client bridge that makes annotated text and images editable inside the Studio iframe. Inert outside an iframe and without a handshake from an allowed origin. Starting an edit selects the whole text so typing replaces it. Formatted text (`data-ek-rich`) is outlined with a "Formatted text — edit coming soon" hint but not editable yet.
