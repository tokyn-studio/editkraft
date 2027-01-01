---
"@editkraft/schema": minor
"@editkraft/react": minor
---

Git mode: a selection model for editors that draw their own tools ("canvas").

- **Protocol.** New messages `ek:git-canvas`, `ek:git-select`, `ek:git-action`, `ek:git-format`, `ek:git-set-text`, `ek:git-set-property`, `ek:git-preview-text`, `ek:git-get-outline` (Studio → site) and `ek:git-selection`, `ek:git-geometry`, `ek:git-outline`, `ek:git-shortcut`, `ek:git-property-edit` (site → Studio). `ek:git-ready` carries the optional `features`, text edits the optional `target`.
- **Opt-in.** Nothing changes until the Studio sends `ek:git-canvas { enabled: true }`, which it only does when the bridge announced the feature. Older Studios and older packages keep working together as before.
- **What the bridge reports.** Hover and selection with kind, position, ancestors, available tools and a stable code when something can't be edited; link targets and alt texts, each with its own lock; the page's sections, headings and editable elements.
- **What the Studio can do.** Select, edit, format, replace a text without opening it, pick images, move/duplicate/remove/hide. The page itself then only draws outlines.
- **Link targets and alt texts** can be changed like texts. Links without text of their own (cards, logos) get the new build-time attribute `data-ek-href`.
- **Behaviour with the canvas on.** A click on a text – linked or not – sets the caret, Cmd/Ctrl-click follows the link; Esc keeps what was typed; an emptied text gets its wording back; a suggestion can be shown without becoming a change.
- The always-loaded bridge entry is unchanged; the lazily loaded editor core grows to about 26 KB gzipped.
- Docs: "Canvas: the Studio draws the tools" in `docs/GIT-MODE.md`.
