# Git mode — developer reference

Git mode makes the text and images of an existing Next.js site editable while
the site's GitHub repository stays the single source of truth. For the pitch
and the security summary see the [root README](../README.md); this page is the
reference.

> **Status: early access.** Text and image editing works and is tested on a
> real site. It is not published to npm yet. Formatted text is editable within
> a small, strict set of tags (see [Formatted text](#formatted-text)). Blog
> posts and the AI agent are planned.

- [Setup](#setup)
- [When annotation is active](#when-annotation-is-active)
- [`withEditkraftSource` options](#witheditkraftsource-options)
- [Monorepos: the `root` option](#monorepos-the-root-option)
- [Annotation rules](#annotation-rules)
- [The bridge](#the-bridge)
- [Message protocol](#message-protocol)
- [Automatic setup: `planSetupEdits`](#automatic-setup-plansetupedits)
- [Removing editkraft](#removing-editkraft)
- [Troubleshooting](#troubleshooting)

## Setup

```bash
npm i @editkraft/react
```

```ts
// next.config.ts
import type { NextConfig } from "next";
import { withEditkraftSource } from "@editkraft/react/source/next";

const nextConfig: NextConfig = {};

export default withEditkraftSource(nextConfig);
```

```tsx
// app/layout.tsx
import { EditkraftSourceBridge } from "@editkraft/react/source";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <EditkraftSourceBridge studioOrigins={["https://studio.editkraft.com"]} />
      </body>
    </html>
  );
}
```

`withEditkraftSource` goes **outermost** when you already use other config
helpers: `withEditkraftSource(withNextIntl(nextConfig))`. Function configs
(`(phase) => ({ … })`, also async) are supported.

Entry points of `@editkraft/react` used by git mode:

| Import | Runs | Contains |
| --- | --- | --- |
| `@editkraft/react/source/next` | build (Node) | `withEditkraftSource`, `isEditkraftSourceEnabled`, `annotateSource`, `SOURCE_LOC_ATTR` |
| `@editkraft/react/source` | browser (`"use client"`) | `EditkraftSourceBridge` |
| `@editkraft/react/source/loader` | build | the webpack/Turbopack loader (registered for you) |
| `@editkraft/react/source/setup` | anywhere (pure) | `planSetupEdits` |

## When annotation is active

`withEditkraftSource` decides once, when Next loads the config:

| `EDITKRAFT_SOURCE` | `VERCEL_ENV` | Annotation |
| --- | --- | --- |
| `1` | anything | **on** — explicit opt-in, also on a production build |
| `0` | anything | **off** — explicit opt-out, also on Vercel previews |
| unset, empty or any other value | `preview` | **on** |
| unset, empty or any other value | `production` | **off** |
| unset, empty or any other value | `development` or unset (local, other hosts) | **off** |

The `enabled` option overrides the whole table.

- **Vercel:** zero config. Vercel sets `VERCEL_ENV=preview` on every preview
  deployment, including the one for the Studio's draft branch.
- **Other hosts / local:** set `EDITKRAFT_SOURCE=1` for the build or dev
  server the Studio should embed (`EDITKRAFT_SOURCE=1 next dev`).
- **Keep annotation off most previews:** set `EDITKRAFT_SOURCE=0` for the
  Preview environment and `EDITKRAFT_SOURCE=1` only for the draft branch
  (Vercel supports per-branch preview variables).

When annotation is off, `withEditkraftSource(config)` returns the very same
`config` object — no loader, no rules, no difference in the build output.

`isEditkraftSourceEnabled(env = process.env)` exposes the env decision if you
want to branch on it yourself.

## `withEditkraftSource` options

```ts
withEditkraftSource(nextConfig, options?)
```

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `root` | `string` | `process.cwd()` | Directory that `data-ek-loc` paths are relative to. Files outside it are not annotated. |
| `enabled` | `boolean` | env decision above | Force annotation on or off regardless of the environment. |

What it registers when active:

- **Turbopack:** loader rules for `*.tsx` and `*.jsx` under `turbopack.rules`
  (`experimental.turbo.rules` on Next < 15.3). Existing rules for those globs
  are kept; the loader is appended.
- **webpack:** a `pre` rule (`/\.(tsx|jsx)$/`, `node_modules` excluded) so the
  loader sees your original source before SWC. Your own `webpack` function is
  still called.

## Monorepos: the `root` option

`data-ek-loc` paths must match the paths in the Git tree, because the Studio
commits to them. If the Next app is not at the repository root, point `root` at
the repository root:

```ts
// apps/web/next.config.ts
import path from "node:path";
import { withEditkraftSource } from "@editkraft/react/source/next";

export default withEditkraftSource(nextConfig, {
  root: path.resolve("../.."), // repo root, relative to the app directory Next runs in
});
```

Paths then read `apps/web/app/page.tsx:12:6`, and shared workspace packages
inside the root (`packages/ui/src/hero.tsx`) are annotated too — provided Next
compiles them from source (`transpilePackages`). Pre-built packages and
anything under `node_modules` are skipped.

## Annotation rules

The loader parses each `.tsx`/`.jsx` file with `@babel/parser` and splices
attributes into the opening tag. Nothing else in the file changes, so line
numbers stay identical. Files that do not parse are passed through untouched.

`data-ek-loc="<path>:<line>:<col>"` — path relative to `root` with forward
slashes, line 1-based, column 0-based, both of the opening tag's `<`.

| JSX | Result |
| --- | --- |
| Host element (lowercase tag) with a non-empty text child or an expression child — `<h1>Hello</h1>`, `<p>{t("intro")}</p>` | `data-ek-loc` |
| `<img>` and `<Image>` (by name) | `data-ek-loc`, always |
| `<Link>` (by name) with text/expression children | `data-ek-loc` (`next/link` forwards it to its `<a>`) |
| Host element with `dangerouslySetInnerHTML` | `data-ek-loc` + `data-ek-rich="1"` |
| Text assembled from parts: more than one expression child, or text mixed with an expression — `<p>© {year} {name}</p>` | `data-ek-loc` + `data-ek-mixed="1"` |
| Any other component — `<Button>`, `<motion.div>`, `<Trans>` | not annotated |
| Member or namespaced tags — `<a.b>`, `<svg:rect>` | not annotated |
| `html`, `head`, `body`, `title`, `meta`, `link`, `base`, `script`, `style`, `noscript`, `template` | never annotated |
| Elements with only element children — `<div><p>…</p></div>` | not annotated (the children are) |
| Elements that already carry `data-ek-loc` | left alone |

Notes:

- A whitespace-only expression (`{" "}`) does not count as a part, so
  `<p>Hello{" "}</p>` is plain text, not mixed.
- `<Image>` and `<Link>` are matched **by name**. A different component with
  that name simply receives an extra prop; if it does not forward it, nothing
  happens.
- Text inside your own components is editable at the point where a host
  element finally renders it as a direct child: `function Button({ children })
  { return <button>{children}</button> }` gives the `<button>` the location of
  the component file, not of the place where the text is written. Such edits
  cannot always be mapped back to one literal in the source.

## The bridge

`<EditkraftSourceBridge studioOrigins={…} />` renders nothing. It accepts one
origin or an array; origins are compared **exactly** (scheme + host + port, no
wildcards, no trailing slash).

Lifecycle:

1. Not in an iframe, or `studioOrigins` empty → returns immediately. No
   listeners, no DOM changes.
2. In an iframe → listens for `message` events. Messages are dropped unless
   they come from `window.parent`, from an allowed origin, and validate against
   the protocol schema.
3. On `ek:git-hello` → activates: injects its hover/outline styles and a small
   label ("Edit text" / "Change image"), answers `ek:git-ready`, and remembers
   the Studio origin in `sessionStorage` (`editkraft:git-studio-origin`). After
   a full reload inside the iframe the bridge re-activates from there right
   away (editing works immediately) but stays silent: `ek:git-ready` is only
   ever sent as the answer to a hello.
4. `ek:git-ready` goes out **exactly once per page load** (per Studio origin
   and pathname), no matter how many hellos arrive — the Studio may repeat its
   hello until it sees the answer. A hello after a client-side route change is
   answered again, once, with the new pathname.
5. All outbound messages go to `window.parent` with that one origin as
   `targetOrigin`.

Editing behaviour:

- **Text** is editable when the annotated element contains only text and
  `<br>` in the DOM. In `<p>Plain <strong>bold</strong> part</p>` the
  `<strong>` is editable, the `<p>` is not (that is formatted text). Editing
  uses `contenteditable="plaintext-only"`; the whole text is selected on start,
  <kbd>Enter</kbd> or blur commits, <kbd>Esc</kbd> cancels, paste is reduced to
  plain text.
- **Images**: clicking an `<img>` reports it; the Studio opens its picker and
  answers with the new `src`, which is swapped locally until the next build.
  For `next/image` the original URL is reported, not the `/_next/image` one.
- **Links and buttons** keep working. Their text is edited through the hover
  label or <kbd>Alt</kbd>-click.
- **Formatted text** (`data-ek-rich`) is editable when its content stays
  inside the allowlist — see [Formatted text](#formatted-text). Otherwise it
  gets an outline and an explanatory label and never sends an edit.
- `data-ek-mixed` elements get an outline and an explanatory label, and never
  send an edit.

### Formatted text

Elements rendered with `dangerouslySetInnerHTML` typically hold the most
important copy of a page (intro, body text, service lists) as an HTML string
in a content file. They are editable, conservatively:

- **Allowlist.** The only tags that may exist in an editable block are `p`,
  `br`, `strong`, `b`, `em`, `i`, `u`, `a`, `ul`, `ol`, `li` and `span`. The
  only attribute is `href` on `<a>`, and it must be `http://…`, `https://…`,
  `mailto:…`, `tel:…` or a relative target starting with `/` (not `//`) or
  `#`. No classes, no styles, no event handlers, no comments.
- **All or nothing.** The bridge walks the current DOM of the block. If it
  contains anything outside the allowlist (an image, a heading, a `class`, an
  inline style, an iframe …) the block stays locked with the label "This
  formatted block uses elements that can't be edited here yet" and nothing is
  ever posted. Markup is never dropped silently.
- **Editing.** Click the block (inside a link: use the hover label or
  <kbd>Alt</kbd>-click). A small toolbar offers Bold, Italic, Link, Bulleted
  list, Clear formatting and Done. The link target is typed into a field in
  the toolbar; unsafe targets such as `javascript:` are refused, an empty
  field removes the link. <kbd>Enter</kbd> starts a new paragraph in
  paragraph-based content and a new item in lists, and inserts `<br>`
  everywhere else. The list button is only available where block content is
  valid HTML (a `<div>`, not a `<p>`). Paste and drop are reduced to plain
  text. <kbd>Esc</kbd> cancels and restores, blur or Done commits.
- **Canonical output.** On commit the bridge replaces whatever the browser
  left behind (`<div>`, `<font>`, `style` attributes, placeholder `<br>`) with
  clean nodes and serialises them itself — not through `innerHTML`: lowercase
  allowlisted tags, `<a href="…">` as the only attribute, text escaped. New
  bold/italic becomes `<strong>`/`<em>` unless the block already uses
  `<b>`/`<i>`. Untouched parts keep their whitespace exactly.
- **One validator on both sides.** `sanitizeRichHtml(html)` from
  `@editkraft/schema` is a strict, DOM-free tokenizer that returns
  `{ ok: true, html }` or `{ ok: false, reason }`. It does not repair: any tag,
  attribute, entity-obfuscated scheme, comment, misnesting or non-canonical
  spelling (`<BR>`, `<br/>`, unquoted attributes) is rejected. The bridge only
  posts HTML that passes it, and the Studio runs the same function again on
  the server before it writes to the repository. `RICH_HTML_ALLOWLIST` and
  `isSafeRichHref` are exported alongside.

## Message protocol

Defined in [`packages/schema/src/protocol.ts`](../packages/schema/src/protocol.ts)
as Zod schemas (`ekMessage`, `parseMessage`, `createMessage`). Every message
carries `channel: "editkraft"` and `v: 1`.

| Message | Direction | Payload | Meaning |
| --- | --- | --- | --- |
| `ek:git-hello` | Studio → site | — | Handshake. |
| `ek:git-ready` | site → Studio | `pathname`, `annotated` | Bridge active; `annotated` = number of `[data-ek-loc]` elements. Sent exactly once per page load as the answer to the first hello; again only after the pathname changed. |
| `ek:git-navigated` | site → Studio | `pathname` | Client-side route change inside the iframe. |
| `ek:git-text-edit` | site → Studio | `editId`, `loc`, `pathname`, `oldText`, `newText`, `tag`, `occurrence?`, `context?` | A text was changed inline. |
| `ek:git-rich-edit` | site → Studio | `editId`, `loc`, `pathname`, `oldHtml`, `newHtml`, `oldText`, `newText`, `tag`, `occurrence?`, `context?` | A formatted block was changed. |
| `ek:git-image-pick` | site → Studio | `editId`, `loc`, `pathname`, `src`, `alt` | An image was clicked; the Studio opens its picker. |
| `ek:git-image-set` | Studio → site | `editId`, `src` | Swap the displayed image locally. |
| `ek:git-revert` | Studio → site | `editId` | Undo that edit locally (old text / old formatted text / old image). |

Field notes:

- `loc` is the `data-ek-loc` value, or `null` when the element has none.
- `oldText` / `newText` are the rendered text with whitespace collapsed.
- `occurrence: { index, total }` — zero-based position of the element among
  all annotated simple-text elements on the page with the same original text.
- `context: { before, after }` — original text (max. 80 characters) of the
  previous and next annotated simple-text element; `null` at the page edges.
- `occurrence` and `context` describe the **original** page: elements with
  unsaved local edits count with their original text; rich and mixed elements
  are not counted.

`ek:git-rich-edit`:

- `oldHtml` is the block's `innerHTML` as it stood before the edit. For the
  first edit of a block that is exactly the markup the server delivered
  (captured before any DOM change) — match it against the source string. For
  a further edit of the same block it is the `newHtml` of the previous edit.
- `newHtml` is the canonical serialisation and always passes
  `sanitizeRichHtml`. Validate it again on the server; never trust the client.
- `oldText` / `newText` are the rendered texts with whitespace collapsed.
- `occurrence: { index, total }` counts `data-ek-rich` blocks on the page with
  the same original `innerHTML`.
- `context: { before, after }` is the original text of the previous and next
  annotated simple-text element around the block.

The site never sends file contents, cookies, form values or anything outside
these fields.

## Automatic setup: `planSetupEdits`

The Studio adds the two setup lines through a pull request. The logic that
computes the edits is a pure, exported function, so you can run or audit it
yourself:

```ts
import { planSetupEdits } from "@editkraft/react/source/setup";

const plan = planSetupEdits({
  nextConfigSource, nextConfigPath: "next.config.ts",
  layoutSource, layoutPath: "app/layout.tsx",
  studioOrigin: "https://studio.editkraft.com",
});
// plan.nextConfig / plan.layout:
//   { status: "edited",    path, content }
//   { status: "unchanged", path, content }              – already set up
//   { status: "manual",    path, reason, instructions } – do it by hand
// plan.manual: true if any file needs a manual step
```

It is idempotent, keeps the rest of the file byte-identical (including quote
style, semicolons, indentation and line endings), and re-parses its own output
with the same parser the loader uses — if that fails it returns `manual`
instead of a broken file.

| File | Handled automatically | Falls back to `manual` |
| --- | --- | --- |
| Next config (`.ts`, `.mts`, `.mjs`, `.js`, `.cjs`) | `export default {…}`, `export default nextConfig`, `export default withX(…)(…)` (wrapped outermost), `… satisfies NextConfig` / `as`, arrow or function expressions, `module.exports = …` | no default export, `export { x as default }`, `export default function …() {}` declarations, several `module.exports`, syntax errors, the name `withEditkraftSource` already used differently |
| Root layout (`.tsx`, `.jsx`, `.js`) | exactly one `<body>…</body>` element; the bridge is inserted as its last child | no `<body>` in the file, more than one, self-closing `<body />`, syntax errors, `EditkraftSourceBridge` imported but not rendered (or the reverse) |

The pull-request text the Studio uses is in
[`docs/setup-pr/PR_BODY.md`](setup-pr/PR_BODY.md).

## Removing editkraft

1. Unwrap the config: `export default nextConfig;` and delete the import.
2. Delete `<EditkraftSourceBridge … />` and its import from the root layout.
3. `npm uninstall @editkraft/react`.

There is nothing else: no database, no routes, no environment variables, no
generated files. Commits the Studio made are ordinary commits in your history.

## Troubleshooting

**The Studio says "0 editable elements" / nothing is clickable.**
The preview was built without annotation. View source and search for
`data-ek-loc`. If it is missing: is the deployment a Vercel *preview* (not
production)? Is `EDITKRAFT_SOURCE=0` set somewhere? Is the config actually
exported through `withEditkraftSource`? On other hosts set `EDITKRAFT_SOURCE=1`.

**The preview stays blank in the Studio.**
Your site forbids framing. Allow the Studio for preview deployments:
`Content-Security-Policy: frame-ancestors 'self' https://studio.editkraft.com`
and no `X-Frame-Options: DENY/SAMEORIGIN`. Deployment protection (password or
login walls on previews) can block the iframe as well.

**Attributes are there, but the bridge never answers.**
`studioOrigins` must match the Studio origin exactly —
`https://studio.editkraft.com`, without a trailing slash. Check that the bridge
is rendered in the *root* layout, so it is present on every route.

**A text is not editable.**
Check, in this order: is it rendered by a host element (not passed as a prop to
a component)? Does the element contain other elements (then edit the inner
ones)? Is it marked `data-ek-mixed` (assembled)? Is it `data-ek-rich`
(formatted) with markup outside the [allowlist](#formatted-text)?
Does it come from a CMS/API at runtime?

**Paths in `data-ek-loc` do not match the repository.**
Monorepo: set [`root`](#monorepos-the-root-option) to the repository root.

**`Module not found: @editkraft/react/source/loader`.**
The loader is resolved from your project. Install `@editkraft/react` as a
dependency of the Next app itself (not only at the workspace root).

**I do not want file paths in public previews.**
Protect the preview deployments, or set `EDITKRAFT_SOURCE=0` for Preview and
`EDITKRAFT_SOURCE=1` for the draft branch only.

Still stuck? [hi@editkraft.com](mailto:hi@editkraft.com) or open an issue.
