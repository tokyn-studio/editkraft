---
"@editkraft/schema": minor
"@editkraft/react": minor
---

Git mode (prototype): edit text and images of an existing Next.js site straight in its repository.

- `@editkraft/schema`: new `ek:git-*` protocol messages (`ek:git-hello`, `ek:git-ready`, `ek:git-navigated`, `ek:git-text-edit`, `ek:git-image-pick`, `ek:git-image-set`, `ek:git-revert`), part of `ekMessage` / `parseMessage`.
- `@editkraft/react/source/next`: `withEditkraftSource(nextConfig)` registers a build loader (Turbopack and webpack) that adds `data-ek-loc="<file>:<line>:<col>"` to JSX host elements with text/expression children and to `<img>` / `<Image>`. Only active with `EDITKRAFT_SOURCE=1`; production builds are unchanged. Also exports the pure `annotateSource(code, relPath)`.
- `@editkraft/react/source`: `<EditkraftSourceBridge studioOrigins={[...]} />`, the client bridge that makes annotated text and images editable inside the Studio iframe. Inert outside an iframe and without a handshake from an allowed origin.
