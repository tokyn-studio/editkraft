<!--
Template for the setup pull request the editkraft Studio opens on the
repository of a Vite + React site. The Next.js variant is PR_BODY.md.
Placeholders in {{double braces}} are filled in by the Studio:
  {{STUDIO_ORIGIN}}      e.g. https://studio.editkraft.com
  {{VITE_CONFIG_PATH}}   e.g. vite.config.ts
  {{ENTRY_PATH}}         e.g. src/main.tsx (or src/App.tsx)
  {{PACKAGE_VERSION}}    version of @editkraft/react added to package.json
  {{MANUAL_STEPS}}       empty, or the `instructions` of every "manual" result of planViteSetupEdits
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
| `{{VITE_CONFIG_PATH}}` | adds `editkraftSource()` as the first entry of `plugins` |
| `{{ENTRY_PATH}}` | renders `<EditkraftSourceBridge studioOrigins={["{{STUDIO_ORIGIN}}"]} />` next to the root component |

{{MANUAL_STEPS}}

### What the two lines do

**`editkraftSource()`** (build time, a Vite plugin) adds a
`data-ek-loc="file:line:col"` attribute to JSX elements that contain text or
images, so the editor knows which line of which file a clicked element comes
from.

- Active on **Vercel and Netlify preview deployments** (`VERCEL_ENV=preview`;
  Netlify deploy previews and branch deploys) or when `EDITKRAFT_SOURCE=1` is
  set in the build environment. `EDITKRAFT_SOURCE=0` switches it off. On other
  hosts (for example Cloudflare Pages) set `EDITKRAFT_SOURCE=1` for the
  preview build.
- **Not active in production.** The plugin is then a no-op: the build output
  is identical to a build without it.
- It works in `vite build` and in the dev server (including HMR) and returns
  source maps, so breakpoints and stack traces stay exact.
- The variable is read from the build environment, not from a `.env` file.

**`EditkraftSourceBridge`** (browser) makes annotated elements clickable
inside the editor.

- For regular visitors it does nothing: outside an iframe it returns
  immediately. It adds about 1 KB to the bundle; the editor code is a separate
  chunk that is only loaded inside the editkraft Studio.
- It only activates when the page is embedded by `{{STUDIO_ORIGIN}}` and that
  origin has sent a handshake. Messages from any other origin are ignored.
- It makes no network requests and sets no cookies. Edits are reported with
  `postMessage` to `{{STUDIO_ORIGIN}}` only.
- It needs no router. After the handshake it follows route changes through
  the History API; for regular visitors the History API is not touched.

If the root component in `{{ENTRY_PATH}}` was not already inside a fragment or
`<StrictMode>`, it is now wrapped in a fragment (`<>…</>`) together with the
bridge, so that providers and routers keep exactly the children they had.

Good to know before merging:

- Annotated preview builds expose **source file paths and line numbers** in
  their HTML. If your preview deployments are public and that is a concern,
  protect them or set `EDITKRAFT_SOURCE=0` for the preview environment and
  `EDITKRAFT_SOURCE=1` only for the editkraft draft branch.
- The editor shows your preview in an iframe. If the site sends
  `X-Frame-Options` or a `frame-ancestors` CSP, allow `{{STUDIO_ORIGIN}}` on
  preview deployments.
- A single-page app needs the usual rewrite of all paths to `index.html` on
  the preview host, so that the editor can open every route.
- Monorepo with the app in a subfolder? Pass the repository root:
  `editkraftSource({ root: "../.." })`.
- Routing with `HashRouter` is not followed by the editor: the pathname never
  changes.

Everything is open source and documented:
[source](https://github.com/tokyn-studio/editkraft/tree/main/packages/react/src/source) ·
[developer reference](https://github.com/tokyn-studio/editkraft/blob/main/docs/GIT-MODE.md#vite--react)

### How to verify

1. Open the **preview deployment** of this pull request and inspect the page
   (DevTools → Elements): elements carry `data-ek-loc="…"` attributes.
2. Open your **production** site (or run `vite build && vite preview` locally
   without `EDITKRAFT_SOURCE`): no `data-ek-loc` anywhere.
3. Browse the preview as a normal visitor: it looks and behaves as before —
   no outlines, no editor UI.
4. After merging, open the site in the editkraft Studio: hovering a text shows
   "Edit text".

### How to remove

Revert this pull request, or by hand:

1. Remove `editkraftSource()` from `plugins` in `{{VITE_CONFIG_PATH}}`, and
   delete its import.
2. Delete `<EditkraftSourceBridge … />` and its import from `{{ENTRY_PATH}}`
   (and the fragment around the root component, if this pull request added
   one).
3. `npm uninstall @editkraft/react`

Nothing else was added: no database, no API routes, no environment variables,
no generated files.

Questions? [hi@editkraft.com](mailto:hi@editkraft.com)
