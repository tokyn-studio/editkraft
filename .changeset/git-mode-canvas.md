---
"@editkraft/schema": minor
"@editkraft/react": minor
---

Git mode: a selection model for editors that draw their own tools ("canvas").

- **Protocol.** New messages `ek:git-canvas`, `ek:git-select`, `ek:git-action`, `ek:git-format`, `ek:git-set-text`, `ek:git-get-outline` (Studio → site) and `ek:git-selection`, `ek:git-geometry`, `ek:git-outline` (site → Studio). `ek:git-ready` carries the optional `features`, text edits the optional `target`.
- **Opt-in.** Nothing changes until the Studio sends `ek:git-canvas { enabled: true }`, which it only does when the bridge announced the feature. Older Studios and older packages keep working together as before.
