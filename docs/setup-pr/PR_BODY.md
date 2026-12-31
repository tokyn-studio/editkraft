<!--
Template for the setup pull request the editkraft Studio opens on the
repository of a Next.js site. The Vite + React variant is PR_BODY.vite.md.
Placeholders in {{double braces}} are filled in by the Studio:
  {{STUDIO_ORIGIN}}      e.g. https://studio.editkraft.com
  {{NEXT_CONFIG_PATH}}   e.g. next.config.ts
  {{LAYOUT_PATH}}        e.g. app/layout.tsx
  {{PACKAGE_VERSION}}    version of @editkraft/react added to package.json
  {{MANUAL_STEPS}}       empty, or the `instructions` of every "manual" result of planSetupEdits
Suggested PR title: "Enable editkraft editing (2 lines)"
-->

## Enable editkraft editing

Someone on your team connected this repository to [editkraft](https://editkraft.com)
so that texts and images of the site can be edited in the browser. Each edit
becomes a normal commit on a draft branch of this repo; publishing merges it.
Your repository stays the single source of truth — there is no content
database.

This pull request adds the only integration the site needs.

### What changes

| File | Change |
| --- | --- |
| `package.json` | adds the open-source package [`@editkraft/react`](https://www.npmjs.com/package/@editkraft/react) `{{PACKAGE_VERSION}}` (MIT) |
| `{{NEXT_CONFIG_PATH}}` | wraps the exported config with `withEditkraftSource(…)` |
| `{{LAYOUT_PATH}}` | renders `<EditkraftSourceBridge studioOrigins={["{{STUDIO_ORIGIN}}"]} />` at the end of `<body>` |

{{MANUAL_STEPS}}

### What the two lines do

**`withEditkraftSource`** (build time) adds a `data-ek-loc="file:line:col"`
attribute to JSX elements that contain text or images, so the editor knows
which line of which file a clicked element comes from.

- Active on **Vercel preview deployments** (`VERCEL_ENV=preview`) or when
  `EDITKRAFT_SOURCE=1` is set. `EDITKRAFT_SOURCE=0` switches it off.
- **Not active in production.** The wrapper returns your config object
  untouched, so production HTML is exactly what it is today.

**`EditkraftSourceBridge`** (browser) makes annotated elements clickable
inside the editor.

- For regular visitors it does nothing: outside an iframe it returns
  immediately.
- It only activates when the page is embedded by `{{STUDIO_ORIGIN}}` and that
  origin has sent a handshake. Messages from any other origin are ignored.
- It makes no network requests and sets no cookies. Edits are reported with
  `postMessage` to `{{STUDIO_ORIGIN}}` only.

Good to know before merging:

- Annotated preview builds expose **source file paths and line numbers** in
  their HTML. If your preview deployments are public and that is a concern,
  protect them or set `EDITKRAFT_SOURCE=0` for the Preview environment and
  `EDITKRAFT_SOURCE=1` only for the editkraft draft branch.
- The editor shows your preview in an iframe. If the site sends
  `X-Frame-Options` or a `frame-ancestors` CSP, allow `{{STUDIO_ORIGIN}}` on
  preview deployments.
- Monorepo with the app in a subfolder? Pass the repository root:
  `withEditkraftSource(nextConfig, { root: "../.." })`.

Everything is open source and documented:
[source](https://github.com/tokyn-studio/editkraft/tree/main/packages/react/src/source) ·
[developer reference](https://github.com/tokyn-studio/editkraft/blob/main/docs/GIT-MODE.md)

### How to verify

1. Open the **preview deployment** of this pull request and view the page
   source: elements carry `data-ek-loc="…"` attributes.
2. Open your **production** site (or run `next build && next start` locally
   without `EDITKRAFT_SOURCE`): no `data-ek-loc` anywhere.
3. Browse the preview as a normal visitor: it looks and behaves as before —
   no outlines, no editor UI.
4. After merging, open the site in the editkraft Studio: hovering a text shows
   "Edit text".

### How to remove

Revert this pull request, or by hand:

1. `export default nextConfig;` again in `{{NEXT_CONFIG_PATH}}`, and delete
   the `withEditkraftSource` import.
2. Delete `<EditkraftSourceBridge … />` and its import from `{{LAYOUT_PATH}}`.
3. `npm uninstall @editkraft/react`

Nothing else was added: no database, no API routes, no environment variables,
no generated files.

Questions? [hi@editkraft.com](mailto:hi@editkraft.com)
