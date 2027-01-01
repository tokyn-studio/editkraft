---
"@editkraft/schema": minor
"@editkraft/react": minor
---

Git mode: a selection model for editors that draw their own tools ("canvas").

- **Protocol.** New messages `ek:git-canvas`, `ek:git-select`, `ek:git-action`, `ek:git-format`, `ek:git-set-text`, `ek:git-set-property`, `ek:git-preview-text`, `ek:git-reapply`, `ek:git-get-outline` (Studio → site) and `ek:git-selection`, `ek:git-geometry`, `ek:git-outline`, `ek:git-shortcut`, `ek:git-property-edit` (site → Studio). `ek:git-ready` carries the optional `features` and `instance`, text edits the optional `target`.
- **Opt-in.** Nothing changes until the Studio sends `ek:git-canvas { enabled: true }`, which it only does when the bridge announced the feature. Older Studios and older packages keep working together as before.
- **What the bridge reports.** Hover and selection with kind, position, ancestors, available tools and a stable code when something can't be edited; link targets and alt texts, each with its own lock and, for the selected element, its place in the source so that the Studio can ask beforehand whether it can be changed; the page's sections, headings and editable elements.
- **What the Studio can do.** Select, edit, format, replace a text without opening it, pick images, move/duplicate/remove/hide. The page itself then only draws outlines.
- **Link targets and alt texts** can be changed like texts. Links without text of their own (cards, logos) get the new build-time attribute `data-ek-href`.
- **Behaviour with the canvas on.** A click on a text – linked or not – sets the caret, Cmd/Ctrl-click follows the link; Esc keeps what was typed; an emptied text gets its wording back; a suggestion can be shown without becoming a change.
- **Typed text is never dropped:** reloading or leaving the page, a route change, a removed element and unmounting the bridge now commit a running edit instead of discarding it, with the pathname it was typed on. A remounted bridge announces itself to the Studio.
- **Lists and sections** report position, number of entries, direction and the rectangles of all slots. `ek:git-move` moves an entry to any place as one operation; with `preview` the page only draws the insertion line.
- **Using the page while editing.** Alt-click hands one click to the page; `use: true` hands over all of them. Links that leave the site are not followed inside the editor.
- **Caret.** Opening a text for editing no longer selects all of it: the caret is at the tapped place or at the end. Home, End and Cmd+arrows move the caret instead of scrolling the page. Buttons can be edited in Safari.
- **Keyboard and screen readers.** Arrow keys start at the first visible editable part, keys always act on the selected element, and it receives the focus.
- `dirty`, caret position, rendered colors, `marked` elements, own key combinations (`keys`), separate looks for locked parts, and `ek:git-restore` to show unsaved texts again after a reload.
- **Removed:** the bars for lists and sections inside the page. They are available only through the selection model, so the Studio that supports it has to be live before a site updates to this version.
- The always-loaded bridge entry stays below 2 KB gzipped (about 1 KB); the lazily loaded editor core is about 27 KB.
- Docs: "Canvas: the Studio draws the tools" in `docs/GIT-MODE.md`.
