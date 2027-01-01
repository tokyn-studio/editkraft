---
"@editkraft/schema": minor
"@editkraft/react": minor
---

Git mode: change lists and sections in the preview.

- **List items.** Items rendered by a direct `items.map(…)` JSX child get hover tools: move up / down, duplicate, remove, and add an item at the end. The build annotation marks them with `data-ek-list`, `data-ek-item` and `data-ek-list-src`; own components opt in with `data-ek-item`.
- **Sections.** Direct element children of `<main>` in `page.tsx` / `page.jsx` / `page.js` below `app/`, or of any host element marked with `data-ek-sections`, can be moved; host elements can also be hidden and shown again.
- **Protocol.** New site → Studio messages `ek:git-list-op` and `ek:git-section-op`, new Studio → site message `ek:git-structure { enabled }`. The tools are off until the Studio enables them, so nothing changes with a Studio that does not know them. Reverting an operation also reverts the later ones in the same list or section container.
- **Only what works is offered.** With `ek:git-structure { enabled, checked: true }` the bridge asks which lists can be changed (`ek:git-lists`) and shows only the tools the Studio allows (`ek:git-list-tools`). Without `checked` it shows all list tools, as an older Studio expects.
- **Identical items.** An item that is refused because another one in the list looks the same says so where its tools would be: change its text and save first.
- **Direction of a move.** `ek:git-section-op` carries the optional `index` (position before the operation), so the Studio can say whether a section moved up or down.
- The always-loaded bridge entry is unchanged; the lazily loaded editor core grows to about 18.5 KB gzipped.
- Docs: "Lists and sections" in `docs/GIT-MODE.md`.
