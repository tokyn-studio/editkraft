---
"@editkraft/schema": minor
"@editkraft/react": minor
---

Git mode: the Studio draws the editing tools, and lists, sections, link targets and alt texts can be changed.

**Update order.** Lists and sections can be changed only with a Studio that supports the new selection model ("canvas"). With an older Studio, texts, formatted texts and images are edited as before, with the tools inside the page; lists and sections can't be changed then.

- **Selection model.** A bridge announces its abilities in `ek:git-ready { features, instance }`. After `ek:git-canvas { enabled: true }` the page draws only outlines, and the bridge reports what is under the pointer, what is selected, where it is and what can be done with it, or a code for the reason why not. The Studio answers with `ek:git-select`, `ek:git-action`, `ek:git-format`, `ek:git-set-text`, `ek:git-set-property`, `ek:git-preview-text`, `ek:git-reapply` and `ek:git-move`. Text edits carry the optional `target`.
- **List items.** Items rendered by a direct `items.map(…)` JSX child can be moved to any place, duplicated, removed or added. The build annotation marks them with `data-ek-list`, `data-ek-item` and `data-ek-list-src`; own components opt in with `data-ek-item`. With `ek:git-structure { enabled, checked: true }` the bridge asks the Studio which lists can be changed (`ek:git-lists`, `ek:git-list-tools`) and offers only that. Changes arrive as `ek:git-list-op`.
- **Sections.** Direct element children of `<main>` in a `page` file below `app/`, or of any host element marked with `data-ek-sections`, can be moved; host elements can also be hidden and shown again. Changes arrive as `ek:git-section-op`. Reverting an operation also reverts the later ones in the same list or section container.
- **Link targets and alt texts** can be changed like texts (`ek:git-property-edit`). Links without text of their own (cards, logos) get the build-time attribute `data-ek-href`.
- **Editing with the canvas on.** A click sets the caret, in linked texts too; nothing is preselected. Esc and leaving the text keep what was typed, an emptied text gets its wording back. Home, End and Cmd+arrows move the caret instead of scrolling the page. Arrow keys, Enter and Delete act on the selected element, which receives the focus.
- **Using the page while editing.** Alt-click hands one click to the page; `use: true` hands over all of them. Forms are not sent, links to another origin are not followed and downloads are not started; the Studio gets a code for it. The limits are listed under "Nothing leaves the editor" in `docs/GIT-MODE.md`.
- **Typed text is kept.** Reloading or leaving the page, a route change, a removed element and unmounting the bridge commit a running edit instead of discarding it, with the pathname it was typed on. `ek:git-restore` shows unsaved plain texts again after a reload.
- **Moved, added and removed items are kept.** With `stay: true` links to another page are not followed while such a change is unsaved. `ek:git-reapply` also repeats changes to lists and sections, and the nearest list item is reported for a selected text or image.
- **Fixed:** buttons can be edited in Safari's engine (WebKit), where they lost the focus at once.
- **Size, gzipped.** The bridge entry in the site's own bundle is about 1 KB. The editor, loaded only inside the Studio, is about 28 KB.
- Docs: "Lists and sections" and "Canvas: the Studio draws the tools" in `docs/GIT-MODE.md`.
