---
"@editkraft/schema": minor
"@editkraft/react": minor
---

Git mode: findings from an end-to-end test on a client site.

- **Text next to an icon is editable.** An annotated element counts as simple text when, apart from decorative children, it holds only text and `<br>`. Decorative: `<svg>`, `<img>`, anything with `aria-hidden="true"`, empty `<i>` / `<span>`. In `<a><svg/>Text</a>` only the text is edited — it is wrapped in a temporary `<span data-ek-git-wrap>` while editing, so the icon cannot be deleted, and commit, cancel and revert restore the original shape. In `<a><svg/><span>Text</span></a>` the annotated `<span>` is the target and the hover label attaches to it even when the pointer is on the icon or the link's padding. `oldText` / `newText` never include decorative children. A plain click on the link still navigates.
- **`ek:git-rich-edit` has a new optional `formattingChanged: boolean`.** `false` when the canonical new HTML differs from the canonical old HTML only in wording (same tags in the same order, same `href`s, text in the same places), `true` otherwise.
- **Scroll position across preview reloads.** New messages: Studio → site `ek:git-get-scroll {}`, answered with site → Studio `ek:git-scroll { x, y }`; Studio → site `ek:git-set-scroll { x, y }` (clamped to the document size, no smooth scrolling, repeated on the next two animation frames). `x` / `y` are finite numbers.
- **The bridge's label and toolbar stay above cookie banners and other overlays.** They live in one 0×0, `pointer-events: none` container under `<html>` that is a `popover="manual"` element in the top layer where the Popover API exists (highest `z-index` otherwise) and is raised again each time the label or toolbar appears. Annotated text inside `[role="dialog"]`, `[aria-modal="true"]` and consent banners is editable like any other.
- Docs: `docs/setup-pr/PR_BODY.vite.md` (setup pull-request description for Vite + React sites), `docs/GIT-MODE.md`.
