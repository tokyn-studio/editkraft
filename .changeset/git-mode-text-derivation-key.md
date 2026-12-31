---
"@editkraft/schema": minor
"@editkraft/react": minor
---

Git mode: plain text edits can no longer arrive garbled, and the Studio hears <kbd>Esc</kbd>.

- **Old and new text come from the DOM structure only.** `oldText` and `newText` of `ek:git-text-edit` are derived by one function from text nodes and `<br>` (never `innerText`), with whitespace collapsed. Inline elements (`<span>`, `<b>`, `<font>`) never separate words, whatever their `display`; block tags do unless they flow inline.
- **Single-line elements stay single-line.** In an element without a `<br>`, <kbd>Shift</kbd>+<kbd>Enter</kbd>, `insertParagraph` / `insertLineBreak` input and line breaks in pasted, dropped or inserted text are blocked or turned into spaces. Elements left behind by the browser (`<div>` lines) are replaced by the reported text.
- **Sanity check before sending.** More than two consecutive line breaks, an exploding whitespace share or one-character-per-element leftovers that the old text did not have: the edit is not sent, the element is restored and a notice appears ("Couldn't read this text. Please try again.").
- **Split text is editable.** Text that a library wrapped per character or word at runtime (`<h1><span>H</span><span>i</span></h1>`: inline `<span>` / `<div>` wrappers without `data-ek-loc`, up to three levels) is edited through a temporary flat text node; cancel and `ek:git-revert` restore the original wrappers.
- **New message `ek:git-key { key: "Escape" }`** (site → Studio): sent when <kbd>Esc</kbd> is pressed inside the page while no edit is in progress. During an edit <kbd>Esc</kbd> cancels the edit and is not forwarded.
