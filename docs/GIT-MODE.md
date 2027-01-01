# Git mode — developer reference

Git mode makes the text and images of an existing Next.js site editable while
the site's GitHub repository stays the single source of truth. Vite + React
sites are supported at an early stage — see [Vite + React](#vite--react). For the pitch
and the security summary see the [root README](../README.md); this page is the
reference.

> **Status: early access.** It needs `@editkraft/react` 0.16.0 or later and is
> tested on one real Next.js site so far. Formatted text is editable within a
> small, strict set of tags (see [Formatted text](#formatted-text)), lists and
> sections where the source allows it (see [Lists and sections](#lists-and-sections)).

- [Setup](#setup)
- [When annotation is active](#when-annotation-is-active)
- [`withEditkraftSource` options](#witheditkraftsource-options)
- [Monorepos: the `root` option](#monorepos-the-root-option)
- [Vite + React](#vite--react)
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
| `@editkraft/react/source/setup` | anywhere (pure) | `planSetupEdits`, `planViteSetupEdits` |
| `@editkraft/react/source/vite` | build (Node) | `editkraftSource` (Vite plugin), `isEditkraftSourceEnabled`, `annotateSource`, `SOURCE_LOC_ATTR` — see [Vite + React](#vite--react) |
| `@editkraft/react/source/client` | browser | `EditkraftSourceBridge` without any `next/*` import, `watchHistoryNavigation` |

## When annotation is active

`withEditkraftSource` (and the Vite plugin) decide once, when the config is
loaded. The first matching row wins:

| # | Condition | Annotation |
| --- | --- | --- |
| 1 | `enabled` option set | whatever it says |
| 2 | `EDITKRAFT_SOURCE=1` | **on** — explicit opt-in, also on a production build |
| 3 | `EDITKRAFT_SOURCE=0` | **off** — explicit opt-out, also on previews |
| 4 | Vercel preview: `VERCEL_ENV=preview` | **on** |
| 5 | Netlify preview: `NETLIFY=true` and `CONTEXT=deploy-preview` or `CONTEXT=branch-deploy` | **on** |
| 6 | anything else — production, local, other hosts | **off** |

`EDITKRAFT_SOURCE` unset, empty or any other value than `1`/`0` falls through
to rows 4–6.

Per host:

| Host | Preview builds | Production | What you do |
| --- | --- | --- | --- |
| Vercel | on (`VERCEL_ENV=preview`) | off | nothing |
| Netlify | on for deploy previews and branch deploys | off (`CONTEXT=production`) | nothing |
| Cloudflare Pages | **off** | off | set `EDITKRAFT_SOURCE=1` in the *Preview* environment variables |
| Any other host, local | off | off | set `EDITKRAFT_SOURCE=1` for the build or dev server the Studio embeds |

- **Vercel:** zero config. Vercel sets `VERCEL_ENV=preview` on every preview
  deployment, including the one for the Studio's draft branch.
- **Netlify:** zero config. Netlify sets `NETLIFY=true` and a `CONTEXT` for
  every build. `CONTEXT` alone is not trusted, because other tools use that
  name too.
- **Cloudflare Pages:** not detected on purpose. `CF_PAGES=1` and
  `CF_PAGES_BRANCH` say which branch is being built, but not which branch is
  your production branch, so a build cannot tell a preview from production.
  Pages has separate *Production* and *Preview* variables — add
  `EDITKRAFT_SOURCE=1` to *Preview* only.
- **Other hosts / local:** set `EDITKRAFT_SOURCE=1` for the build or dev
  server the Studio should embed (`EDITKRAFT_SOURCE=1 next dev`,
  `EDITKRAFT_SOURCE=1 vite`).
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

## Vite + React

> **Early.** Tested with the fixture app in
> [`apps/example-vite`](../apps/example-vite) only (Vite 8, React 19,
> react-router 7) — build output, dev server with HMR, and the editing
> protocol in a real browser. Not yet tested on a production site.

For single-page React apps built with Vite, which is what tools such as
Lovable generate. The annotation rules, the bridge behaviour and the message
protocol are the same as for Next.js; only the two integration points differ.

```bash
npm i @editkraft/react
```

```ts
// vite.config.ts
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { editkraftSource } from "@editkraft/react/source/vite";

export default defineConfig({
  plugins: [editkraftSource(), react()],
});
```

```tsx
// src/main.tsx
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { EditkraftSourceBridge } from "@editkraft/react/source/client";
import App from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
    <EditkraftSourceBridge studioOrigins={["https://studio.editkraft.com"]} />
  </StrictMode>,
);
```

Import the bridge from `@editkraft/react/source/client`, not from
`@editkraft/react/source`: the latter imports `next/navigation` and does not
bundle in a Vite app. `next` is an optional peer dependency — a Vite site does
not install it.

**The plugin** — `editkraftSource(options?)`

- runs with `enforce: "pre"`, so it sees your original `.tsx`/`.jsx` before the
  React plugin (its position in the `plugins` array does not matter);
- works in `vite build` and in the dev server, including HMR;
- skips `node_modules`, files outside `root`, virtual modules and `?raw` /
  `?url` imports;
- returns a real source map for every file it changes. Line numbers never
  change, but the inserted attributes shift the columns behind them, so
  breakpoints and stack traces stay exact;
- is a no-op when annotation is off (see
  [When annotation is active](#when-annotation-is-active)) — the build output
  is identical to a build without the plugin.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `root` | `string` | Vite's `root` | Directory that `data-ek-loc` paths are relative to; a relative value is resolved against Vite's `root`. In a monorepo point it at the repository root: `editkraftSource({ root: "../.." })`. |
| `enabled` | `boolean` | env decision | Force annotation on or off regardless of the environment. |

The decision is read from `process.env` when the config is loaded.
`EDITKRAFT_SOURCE` in a `.env` file has no effect, because Vite loads those
files later and only into `import.meta.env`.

**The bridge** — `<EditkraftSourceBridge studioOrigins={…} unwrapImageSrc? />`

- has no router dependency. After the handshake it tracks route changes
  through the History API: it listens for `popstate` and wraps
  `history.pushState` / `history.replaceState`. Before the handshake — that is
  for every regular visitor — the History API is not touched. On unmount the
  wrappers are removed again; if another script wrapped the methods in the
  meantime, its chain is left intact and editkraft's part goes silent.
- reports `ek:git-navigated` one task after the URL changed, so that the new
  route has usually rendered. Lazy-loaded routes may still be loading at that
  moment.
- Hash-only routing (`HashRouter`) is not tracked: the pathname never changes.
- `unwrapImageSrc(src, img)` is optional. If your site rewrites image URLs
  (an image CDN or optimizer), return the URL as written in the source so the
  Studio can find it; return `null` to keep the attribute value. The Next
  entry point does this for `/_next/image` on its own.

`<Link>` from react-router forwards unknown props to its `<a>`, so link labels
are annotated just like with `next/link`.

**Hosting.** A single-page app needs the usual rewrite of all paths to
`index.html` on the preview host, and the preview must allow being framed by
the Studio (see [Troubleshooting](#troubleshooting)).

**Automatic setup** — `planViteSetupEdits` computes both edits, see
[below](#vite-planvitesetupedits).

## Annotation rules

The loader parses each `.tsx`/`.jsx` file with `@babel/parser` and splices
attributes into the opening tag. Nothing else in the file changes, so line
numbers stay identical. Files that do not parse are passed through untouched.

`data-ek-loc="<path>:<line>:<col>"` — path relative to `root` with forward
slashes, line 1-based, column 0-based, both of the opening tag's `<`.

| JSX | Result |
| --- | --- |
| Known HTML element that can hold text (`h1`–`h6`, `p`, `span`, `a`, `li`, `td`, `button`, `div`, `section` … — a fixed list) or a custom element (name contains `-`), with a non-empty text child or an expression child — `<h1>Hello</h1>`, `<p>{t("intro")}</p>` | `data-ek-loc` |
| Any other lowercase tag: react-three-fiber elements (`<mesh>`, `<group>`, `<primitive>` …), everything inside `<svg>` / `<math>` (including `<a>`, `<title>`, `<text>` there), form fields (`input`, `select`, `option`, `textarea`), table scaffolding (`table`, `tbody`, `tr`), document and metadata tags | nothing — never annotated |
| `<img>` and `<Image>` (by name) | `data-ek-loc`, always |
| `<Link>` (by name) with text/expression children | `data-ek-loc` (`next/link` and react-router's `Link` forward it to their `<a>`) |
| `<a>` and `<Link>` with an `href` attribute but no text of their own — a linked card or logo | `data-ek-href` (same format): the link target can be edited, the element is not a text |
| Host element with `dangerouslySetInnerHTML` | `data-ek-loc` + `data-ek-rich="1"` |
| Text assembled from parts: more than one expression child, or text mixed with an expression — `<p>© {year} {name}</p>` | `data-ek-loc` + `data-ek-mixed="1"` |
| Any other component — `<Button>`, `<motion.div>`, `<Trans>` | not annotated |
| Member or namespaced tags — `<a.b>`, `<svg:rect>` | not annotated |
| `html`, `head`, `body`, `title`, `meta`, `link`, `base`, `script`, `style`, `noscript`, `template` | never annotated |
| Elements with only element children — `<div><p>…</p></div>` | not annotated (the children are) |
| Elements that already carry `data-ek-loc` | left alone |
| The one element returned by an `items.map(…)` callback, when the call is a direct JSX child: host element or `<Link>` — or any component you marked with `data-ek-item` | `data-ek-list` (position of `map`), `data-ek-item`, and `data-ek-list-src` when the mapped expression is a plain name or property path |
| Direct element children of `<main>` in a `page.tsx`/`page.jsx`/`page.js` below `app/`, or of a host element you marked with `data-ek-sections` | `data-ek-section` on host children; `data-ek-section-list` on the container |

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
   label ("Edit text" / "Change image") that sits above the element (below it
   when the element is at the top edge of the viewport; see
   [Overlays and cookie banners](#overlays-and-cookie-banners) for how it stays
   on top), answers `ek:git-ready`, and remembers
   the Studio origin in `sessionStorage` (`editkraft:git-studio-origin`). After
   a full reload inside the iframe the bridge re-activates from there right
   away (editing works immediately) but stays silent: on a new page
   `ek:git-ready` is only ever sent as the answer to a hello.
4. `ek:git-ready` goes out **exactly once per page load** (per Studio origin
   and pathname), no matter how many hellos arrive — the Studio may repeat its
   hello until it sees the answer. A hello after a client-side route change is
   answered again, once, with the new pathname. One exception: a bridge that
   replaces another one **in the same page** (Fast Refresh, a remounted layout)
   announces itself without a hello, because the Studio has stopped sending any.
   `instance` tells them apart: with a new value, settings (`ek:git-structure`,
   `ek:git-canvas`) have to be sent again and element ids are void. Edits of the
   previous bridge can still be reverted.
5. All outbound messages go to `window.parent` with that one origin as
   `targetOrigin`.

Editing behaviour:

- **Text** is editable when the annotated element contains only text and
  `<br>` in the DOM, ignoring decorative children (next item). In
  `<p>Plain <strong>bold</strong> part</p>` the
  `<strong>` is editable, the `<p>` is not (that is formatted text). Editing
  uses `contenteditable="plaintext-only"`; the whole text is selected on start,
  <kbd>Enter</kbd> or blur commits, <kbd>Esc</kbd> cancels, paste is reduced to
  plain text on one line.
- **Text derivation.** `oldText` and `newText` come from the same function,
  which reads the DOM structure only — text nodes and `<br>`, never
  `innerText` (that depends on layout: per-character block or flex children
  would yield one line per character). Whitespace, including line breaks and
  `&nbsp;`, is collapsed to single spaces, so neither text ever contains a
  newline. An element separates words only when its tag is a block (`<div>`,
  `<p>`, … — how browsers wrap lines) and it does not flow inline per CSS;
  `<span>`, `<b>`, `<font>` never separate, whatever their `display`.
  - **Single-line elements stay single-line.** In an element without a `<br>`,
    <kbd>Shift</kbd>+<kbd>Enter</kbd> does nothing, `insertParagraph` /
    `insertLineBreak` input (virtual keyboards, IME, automation) is rejected,
    and pasted, dropped or inserted text has its line breaks and tabs turned
    into spaces. Elements that already contain a `<br>` keep
    <kbd>Shift</kbd>+<kbd>Enter</kbd>.
  - **Leftovers are cleaned up.** If the browser left elements in the edited
    text (`<div>` lines), the element shows exactly the reported `newText` as
    one text node after the commit.
  - **Sanity check before sending.** If the new text has more than two
    consecutive line breaks in the DOM, a whitespace share that exploded
    (`H e l l o w o r l d`), or every character on its own while foreign
    elements sit in the edited text — and the old text did not — the DOM was
    taken apart during the edit (animation library, re-render). Nothing is
    sent, the element is restored, and a short notice appears next to it:
    "Couldn't read this text. Please try again." The thresholds are the ones
    the Studio applies to `newText` on its side.
- **Split text.** Libraries such as GSAP SplitText or "stagger letters"
  components wrap characters or words in elements at runtime
  (`<h1><span>H</span><span>i</span></h1>`). Such an element is editable when
  every non-decorative element child is a bare wrapper: a `<span>` or `<div>`
  that flows inline, has no `data-ek-loc` of its own (spans written in the
  source with literal text are annotated; these are not) and contains only
  text or further such wrappers (three levels: lines are excluded because
  they are block-level and depend on layout). Its text is the concatenation
  of the wrappers' text. While editing, the wrappers are replaced by one text
  node holding that text; cancel and `ek:git-revert` put the original
  wrapper nodes back, a commit keeps the flat text until the preview reloads.
  The Studio still has to find `oldText` in the source — if the wrappers did
  not come from one literal, it answers with `ek:git-mark-unresolvable`.
  Everything else with element children (formatting such as `<strong>`,
  block-level line wrappers, wrappers that are flex or grid items, annotated
  children) is not editable as plain text.
- **Text next to an icon.** Decorative children do not make an element
  "complex": `<svg>`, `<img>`, anything with `aria-hidden="true"`, and empty
  `<i>` / `<span>` elements (icon fonts, CSS icons). They may stand before
  and/or after the text, not in the middle of it.
  - `<a><svg/>+49 123</a>` — the link is the editable element. While editing,
    only its text is wrapped in a temporary
    `<span data-ek-git-wrap contenteditable>`; the link itself never becomes
    `contenteditable`, so the icon cannot be deleted. Commit, cancel and
    `ek:git-revert` remove the wrapper and leave the original shape (icon +
    text node).
  - `<a><svg/><span>+49 123</span></a>` — the annotated `<span>` is the
    editable element. The hover label attaches to it even when the pointer is
    on the icon or on the link's padding, as long as that `<span>` is the
    link's or button's only non-decorative content.
  - `oldText` / `newText`, `occurrence` and `context` never include decorative
    children — not an `<svg><title>`, not an `aria-hidden` arrow.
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
- **Content managed elsewhere.** Text that is fetched at runtime (API, CMS,
  database) has no literal in the repository. The bridge cannot know that, so
  such an element looks editable at first. When the Studio fails to resolve an
  edit it answers with `ek:git-mark-unresolvable`: the bridge restores the
  element and from then on shows "This text is managed elsewhere and can't be
  changed here" (for images: "This image is managed elsewhere …") instead of
  the editor. The mark lasts until the page is reloaded and also covers
  elements with the same `data-ek-loc` and the same content, so it survives a
  client-side route change and back.

### Overlays and cookie banners

The bridge's own controls (hover label, formatting toolbar) live in one
container that is 0×0 pixels with `pointer-events: none`, appended to
`<html>`. Only the controls themselves react to the pointer, so the container
never intercepts a click on the site.

- Where the [Popover API](https://developer.mozilla.org/docs/Web/API/Popover_API)
  exists, the container is a `popover="manual"` element in the browser's **top
  layer**: above every `z-index`, including a cookie banner at
  `z-index: 2147483647`. Each time the label or the toolbar appears, the
  container is moved to the top of the top layer again, so a popover the site
  opened later does not cover it. A manual popover does not close the site's
  own popovers and is not closed by <kbd>Esc</kbd> or outside clicks.
- Without the Popover API the container uses the highest `z-index` in its own
  stacking context. An overlay of the site with the same `z-index` that comes
  later in the document can then still cover the label.
- The outline is drawn on the site's element itself and can be covered like
  that element.
- Dialogs and consent banners are not special: annotated text inside
  `[role="dialog"]`, `[aria-modal="true"]` or a cookie banner is editable like
  any other, and counts in `annotated`. The number in `ek:git-ready` is taken
  once, at the handshake — it differs before and after a banner is dismissed
  because the banner's own texts are annotated elements.
- Limit: while the site shows a **modal** `<dialog>` (`showModal()`),
  the browser makes everything outside that dialog inert, including the
  bridge's label. Text inside the dialog is then edited with
  <kbd>Alt</kbd>-click.

### Scroll position

The Studio reloads the preview after a commit. To keep the editor's place it
asks for the scroll position before (`ek:git-get-scroll` → `ek:git-scroll`)
and sets it after the reload (`ek:git-set-scroll`). The bridge clamps the
values to the document size, scrolls without animation (also when the site
sets `scroll-behavior: smooth`) and repeats the call on the next two animation
frames, because the document is often not laid out at full height yet. Both
messages are ignored before the handshake.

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

## Lists and sections

Editors can also change the structure of a page, but only where the source
proves what the change means. Everything else is refused with a reason; the
Studio never guesses.

The tools are **off by default**. The bridge offers them once the Studio sends
`ek:git-structure { enabled: true }` and draws its own tools (see "Canvas" below), which it does for owners and admins, and
for invited editors only if "Change lists and sections" is switched on for the
site.

### List items

An item of a list can be moved, duplicated, removed or added when the list is
rendered with `.map(…)` from an array **literal**:

```tsx
// content/team.ts
export const team = [
  { id: "anna", name: "Anna", role: "Design" },
  { id: "ben", name: "Ben", role: "Code" },
];

// components/Team.tsx
import { team } from "@/content/team";

export function Team() {
  return <ul>{team.map((m) => <li key={m.id}>{m.name}</li>)}</ul>;
}
```

| Works | Refused |
| --- | --- |
| `const` array in the same file | the array arrives as a function parameter, or as a prop that does not meet the conditions below |
| import from a `.ts`/`.js` module or a `.json` file (also through an `index.ts`) | function calls, `fetch`, `useState` |
| property path into an object literal: `content.faq` | chains: `.filter()`, `.sort()`, `.slice()`, `??` fallbacks |
| `as const`, `satisfies`, simple destructuring | arrays with `...spread`, `let`, arrays changed later (`push`, assignment) |
| | a list inside an item of another list |
| the array is only read elsewhere: `.map`, `.filter`, `.length`, `JSON.stringify` | the array is handed on: `<Slider items={team} />`, `sortByName(team)`, returned from a hook |
| | single entries are addressed: `team[0]`, `team[active]`, `const [first] = team`, `other.map((o, i) => team[i])`, `typeof team` |

An array passed as a prop (`<Team items={team} />`) is followed to the place that
passes it when all of this holds:

- The component is only ever used as static JSX: no `{...props}` spread, no
  component registry (`SECTIONS[type]`), not passed around as a value.
- The prop has no default value and the component only reads it.
- Every array passed to it meets the rules above. With several callers, the item
  needs a text that occurs in only one of their arrays.

The Studio checks every file that imports the array, and refuses when it cannot
rule out another use, for example an `import()` with a computed path. Some lists allow only part
of the actions:

- **Duplicate / add** are refused when a changed value has to exist elsewhere:
  `ICONS[m.id]`, an `id` typed as `"web" | "seo"`, `getIcon(m.id)`. A value passed
  to a component (`<Icon id={m.id} />`) counts as such a lookup unless the
  component's own code only displays it.
- Items written as tuples (`["Title", "Text"]`) can be duplicated or added when
  their elements are plain strings.
- **Add** is refused for lists of image paths and when the code reads a fixed
  entry of a nested list (`m.images[0]`).
- **Remove** is refused when an entry is looked up with `team.find(…)`.
- An array declared `as const` can only be reordered.
- An item is only changed when a text or image of it occurs in no other item.

How to write a list that can be edited:

- Keep the data in a content file and call `.map` on it directly in the
  component that renders it. Do not sort or filter at render time.
- Return exactly one element per item. If that element is your own component,
  add `data-ek-item` to it and pass unknown props on to its root element.
- Look things up by a separate field (`ICONS[m.icon]`), not by `id`.
- Give items a stable `id`, `key` or `slug`. Copies get a new one (`-2`, or the
  next number).
- Use a key that stays unique when an item is duplicated: `key={m.id}`, not
  `key={m.name}`.

What is written: a move swaps the source text of the items; a copy repeats the
item's source; **a new item has the shape of the last one**. Visible texts
become "New item" and nested lists are empty. Numbers, images, links, icons,
categories and contact details keep the values of the last item, because a
placeholder there would break links or types. Comments directly above an item
or at the end of its line move with it. The last remaining item cannot be
removed. The file that holds the array must be inside the site's editable paths.

### Sections

Sections are the direct element children of `<main>` in a `page.tsx`, `page.jsx`
or `page.js` below `app/`. For any
other container, opt in with `data-ek-sections`:

```tsx
export function Home() {
  return (
    <div data-ek-sections>
      <Hero />
      <section>…</section>
    </div>
  );
}
```

- **Move** works when there are only elements between the old and the new
  position. A condition (`{show && <Promo />}`), a comment, text or a fragment in
  between blocks it. A component can be moved when its file is recognised in the
  rendered page.
- **Hide / show** works for host elements (`<section>`, `<div>` …) only: it adds
  or removes `hidden data-ek-hidden="true"`. Components cannot be hidden, because
  they may not pass the attribute on; wrap them in a `<section>` if editors
  should be able to hide them. Elements with a `hidden` attribute of your own are
  left alone.
- A class that sets `display` (Tailwind v3 `flex`, `grid` …) overrides `hidden`
  on the live site. Add this rule once if your sections use such classes:

  ```css
  [data-ek-hidden="true"] { display: none !important; }
  ```

  In the Studio preview, hidden sections stay visible but dimmed.

- After any saved list or section change, an undo or a restore, further section
  changes have to wait for the preview to rebuild. The Studio compares the source
  of all sections with the one the preview was built from and refuses if anything
  but texts edited in the Studio differs.

## Canvas: the Studio draws the tools

By default the bridge shows its own small tools for texts and images inside the
page (edit pill, formatting toolbar). A Studio can take over instead: the page then
only draws **outlines**, and the Studio draws every tool outside the iframe from
what the bridge reports. Lists and sections can only be changed this way; the bridge
has no bars of its own for them.

- **Negotiation.** A bridge that can do this answers with
  `ek:git-ready { features: ["canvas", …] }`. Further entries name abilities that can
  be missing in a newer or older bridge: `move`, `use`, `keys`, `marked`, `restore`. It
  changes nothing until the Studio
  sends `ek:git-canvas { enabled: true }`; `enabled: false` restores the in-page
  tools. Each `ek:git-canvas` message is complete: omitted fields fall back to
  their default.
- **Selecting and editing.** A mouse click on a text puts the caret there, in a
  linked text too; on touch the first tap selects and the second edits.
  `editOn: "click"` or `"second"` fixes one of the two. <kbd>Cmd</kbd>/<kbd>Ctrl</kbd>-click
  (or the action `open`) follows a link. Controls without editable text – menus,
  accordions, forms, cookie banners – keep working. A click on free space selects
  the surrounding list item or section.
- **The caret.** A click puts it where the click was. The action `edit` puts it at the
  last tap on that text, <kbd>Enter</kbd> at the end; nothing is ever preselected, so the
  first letter can't replace the text. <kbd>Home</kbd>, <kbd>End</kbd> and
  <kbd>Cmd</kbd>+arrows move the caret and never scroll the page. `dirty` in
  `ek:git-selection` is `true` only while the text really differs.
- **Using the page.** <kbd>Alt</kbd>-click hands that one click to the page (cookie
  banner, accordion, tab, menu) after keeping what was typed. With `use: true` in
  `ek:git-canvas` all clicks and keys belong to the page until it is switched off;
  `using: true` confirms it.
- **Nothing leaves the editor.** While the canvas is on, in both ways of using the page:
  forms are not sent, and the page's own submit handlers don't run
  (`message: "form_blocked"`; `method="dialog"` still works). Links to another origin,
  including new tabs, `mailto:` and `tel:`, are not opened (`leaves_site`), downloads not
  started (`download_blocked`). In browsers with the Navigation API this also covers
  changes made by the page's code, such as `location.href = …`. Not covered: requests a
  script sends on an ordinary button, redirects by the server, embedded frames, and
  such code in browsers without that API.
- **Moving.** Items and sections carry `index`, `count` and `direction`, and
  `ek:git-geometry` carries `list` with the area and every slot. `ek:git-move { id,
  toIndex }` moves over any distance as one operation with one undo; `preview: true`
  only draws the insertion line, which scrolls with the page, and `toIndex: null`
  removes it. Offered when the element's `tools` contain `move`.
- **Showing unsaved texts again.** After a reload `ek:git-restore` shows plain texts
  again, each only where exactly one element at its `loc` still has the old text. The
  `editId` stays valid and no new edit is reported; `ek:git-restored` names the
  elements. Repeating it is harmless, e.g. whenever `ek:git-outline` arrives.
- **Keeping text.** <kbd>Esc</kbd> and leaving the text keep what was typed; an
  emptied text gets its previous wording back (`message: "empty_text"`). Only the
  action `cancel` discards. <kbd>Esc</kbd> goes one step back at a time: editing,
  then the selection, and only then to the Studio as `ek:git-key`.
- **Never lost.** When the page is left or reloaded, the route changes, the element
  is removed or the bridge is unmounted, a running edit is committed first – with
  the pathname on which it was typed, and with the typed text even if the page has
  already overwritten it. That needs the frame to stay in place: before the Studio
  *removes or replaces the iframe element*, it must end the edit itself
  (`ek:git-select { id: null }`) and wait for `editing: false`.
- **Undo and redo.** `ek:git-revert` takes an edit back, `ek:git-reapply` shows it
  again under the same `editId`, without a new edit message. It works for texts,
  formatted texts, link targets, alt texts and images. With the ability `redo` also
  for lists and sections: the bridge repeats the change and sends the original
  `ek:git-list-op` or `ek:git-section-op` once more, as long as nothing else was
  changed in between. If the element is gone or shows something else by now, nothing changes and the
  bridge reports `gone`.
- **Unsaved lists and sections exist only in this document.** While there are any, send
  `stay: true` in `ek:git-canvas`: links to another page and reloads started by the page
  are not carried out (`message: "save_first"`). Jumps within the page still work. A route
  change by the page's own code can't be stopped; the Studio is told with `ek:git-navigated`.
- **Showing a suggestion.** `ek:git-preview-text` displays a text without making it
  a change: nothing is reported, `text` in `ek:git-selection` stays the real one,
  and any other action ends the preview. Send `ek:git-set-text` to adopt it.
- **Link target and alt text.** `link` and `image` in `ek:git-selection` carry their
  own lock (`link.locked`, `image.altLocked`), independent of the text, and for the
  selected element `source`, its place in the code. When it is
  `null`, `ek:git-set-property` changes `href` or `alt` and the bridge reports
  `ek:git-property-edit`; undo with `ek:git-revert`. Targets start with
  `https://`, `http://`, `mailto:`, `tel:`, `/` or `#` (else `link_unsafe`). An empty alt text
  marks a decorative image. An image without the attribute reports `oldValue: ""`; the
  Studio then adds `alt` to the element. Following a link uses the page's own router, so a changed
  target takes effect there only after the preview was rebuilt.
- **Keyboard**, while the page has the focus. Without a selection
  <kbd>↑</kbd>/<kbd>↓</kbd> selects the first visible part that can be edited, and
  <kbd>Enter</kbd> on a link only selects it. With a selection, every key acts on the
  selection, whatever link the focus is on. The selected element gets the focus, so a
  screen reader reads it; the Studio announces kind, position and lock reason in its
  own live region. After a choice made with the keyboard in the Studio, focus the frame
  and send `ek:git-select { id, focus: true }`. With a selection:
  <kbd>↑</kbd>/<kbd>↓</kbd> previous/next text or image, <kbd>Enter</kbd> edit or go
  into, <kbd>Shift</kbd>+<kbd>Enter</kbd> parent, <kbd>Alt</kbd>+arrows move,
  <kbd>Cmd</kbd>/<kbd>Ctrl</kbd>+<kbd>D</kbd> duplicate, <kbd>Delete</kbd> remove a
  list item. Keys that belong to the Studio arrive as `ek:git-shortcut`; `keys` in
  `ek:git-canvas` adds combinations such as `mod+shift+k`, reported as
  `shortcut: "key"` with `key`. While typing only combinations with `mod` count. The page
  can forge those: never save or publish on one.
- **Placing tools.** With `moving: false`, `ek:git-geometry` carries `lines` (the
  text lines of the selection) and `nearby` (visible text lines, controls and
  images around it), so that tools can avoid covering them. During an edit `caret`
  follows; a message without `lines`, `nearby` and `list` leaves the last ones valid.
  `marked` in `ek:git-canvas` names elements whose position is reported all the time,
  for comment pins for example.
- **Outlines** are a CSS `outline` on the element, so they never lag behind while
  scrolling. Color, width, offset and line style per state come from the Studio;
  nothing else is accepted, and never CSS text. States: `hover`, `selected`, `editing`,
  `locked` (hovered), `selectedLocked`, `reveal`, `revealLocked`, `marked`, `moving` and
  the insertion line `drop`. The focus ring of the site is suppressed on the selected
  element while it has the focus, so that there is one line, not two.
- **Focus.** A Studio button must call `preventDefault()` on `mousedown`, or the
  edit loses focus and is committed. A Studio *field* (link address) needs the
  focus: send the action `hold` first and focus the field once
  `ek:git-selection { held: true }` arrives. `resume`, a format command, `done` or
  `cancel` ends the hold, and so does the focus, a click or typing back in the text.
  While an edit is held, the bridge can't see that the Studio's field lost the focus:
  if it moves anywhere but back into the page, send `done`. Before a command that continues the edit, focus the
  frame (`iframe.contentWindow.focus()`).

`kind`, `tools`, `locked` and `message` are open sets of codes. Treat an unknown
tool as absent and an unknown lock as a general "can't be edited here".

| `locked` | Meaning |
| --- | --- |
| `assembled` | Text put together from several sources. |
| `unsupported_markup` | Contains elements the editor can't edit. |
| `managed_elsewhere` | Not in the source (API, CMS); reported by the Studio. |
| `managed_by_developer` | This list or section can't be changed safely. |
| `not_annotated` | No source position, e.g. a component from a package. |
| `unsaved_item` | Part of a new or duplicated item: save first. |
| `save_first` | The same list has an unsaved change elsewhere on the page. |
| `twin` | Another item looks the same: change its text first. |
| `checking` | The Studio has not answered `ek:git-lists` yet. |
| `not_enabled` | List and section tools are switched off. |
| `not_supported` | This bridge can't change the property yet (link target, alt text in older versions). |

`message` reports why the last command did nothing: `gone`, `not_available`,
`composing`, `empty_text`, `unreadable`, `link_unsafe`, `link_needs_selection`,
`last_item`, `page_changed`, `managed_by_developer`, `unsaved_item`, `leaves_site`,
`download_blocked`, `form_blocked`.

## Message protocol

Defined in [`packages/schema/src/protocol.ts`](../packages/schema/src/protocol.ts)
as Zod schemas (`ekMessage`, `parseMessage`, `createMessage`). Every message
carries `channel: "editkraft"` and `v: 1`.

| Message | Direction | Payload | Meaning |
| --- | --- | --- | --- |
| `ek:git-hello` | Studio → site | — | Handshake. |
| `ek:git-ready` | site → Studio | `pathname`, `annotated`, `features?`, `instance?` | Bridge active; `annotated` = number of `[data-ek-loc]` elements. Sent exactly once per page load as the answer to the first hello; again after the pathname changed, and when a new bridge (`instance`) takes over in the same page. |
| `ek:git-navigated` | site → Studio | `pathname` | Client-side route change inside the iframe. |
| `ek:git-text-edit` | site → Studio | `editId`, `loc`, `pathname`, `oldText`, `newText`, `tag`, `occurrence?`, `context?`, `target?` | A text was changed inline. `target` = element id, with the canvas on. |
| `ek:git-rich-edit` | site → Studio | `editId`, `loc`, `pathname`, `oldHtml`, `newHtml`, `oldText`, `newText`, `tag`, `occurrence?`, `context?`, `formattingChanged?`, `target?` | A formatted block was changed. |
| `ek:git-property-edit` | site → Studio | `editId`, `target`, `prop`, `loc`, `pathname`, `tag`, `oldValue`, `newValue`, `near` | A link target (`prop: "href"`) or alt text (`"alt"`) was changed. `loc` and `tag` belong to the link or image, `target` is the selected element. `near` = text of the link or address of the image, to tell data entries apart. |
| `ek:git-image-pick` | site → Studio | `editId`, `loc`, `pathname`, `src`, `alt` | An image was clicked; the Studio opens its picker. |
| `ek:git-image-set` | Studio → site | `editId`, `src` | Swap the displayed image locally. |
| `ek:git-revert` | Studio → site | `editId` | Undo that edit locally (old text / old formatted text / old image). |
| `ek:git-reapply` | Studio → site | `editId` | Show a reverted edit again, see "Undo and redo". |
| `ek:git-mark-unresolvable` | Studio → site | `editIds`, `reason` | These edits have no literal in the source. Undo them locally and show a "managed elsewhere" notice on their elements for the rest of the session. |
| `ek:git-get-scroll` | Studio → site | — | Ask for the scroll position. Answered with `ek:git-scroll`. |
| `ek:git-scroll` | site → Studio | `x`, `y` | `window.scrollX` / `window.scrollY` in CSS pixels. |
| `ek:git-set-scroll` | Studio → site | `x`, `y` | Scroll there: clamped to the document size, no animation, repeated on the next two animation frames. |
| `ek:git-key` | site → Studio | `key` | <kbd>Esc</kbd> was pressed inside the page while no edit was in progress. |
| `ek:git-structure` | Studio → site | `enabled`, `checked?` | Switch the list and section tools on or off. Off until this arrives; no effect until the canvas is on. `checked: true`: the Studio answers `ek:git-lists`, and list tools stay hidden until it does. |
| `ek:git-lists` | site → Studio | `lists: [{ id, listLoc, listSrc?, items }]` | The lists on the page, asking what may be changed. Sent after `checked: true`, after a navigation and when new lists appear. `items` = fingerprints of all items; at most 30 lists and 200 items per message. |
| `ek:git-list-tools` | Studio → site | `lists: [{ id, add, items }]` | The answer: `add` per list, and per item the allowed `move` / `duplicate` / `remove`. Only these are offered; an item without tools that looks the same as another one in an otherwise changeable list is `locked: "twin"`. Carries no reasons, paths or source; saving is checked again. |
| `ek:git-list-op` | site → Studio | `editId`, `listLoc`, `listSrc?`, `route`, `op`, `index`, `toIndex?`, `itemFingerprint`, `count`, `label?` | A list item was moved, duplicated, removed or added. |
| `ek:git-section-op` | site → Studio | `editId`, `sectionLoc`, `route`, `op`, `index?`, `toIndex?`, `count`, `sectionsKey?`, `files?`, `label?` | A section was moved, hidden or shown. |
| `ek:git-canvas` | Studio → site | `enabled`, `editOn?`, `reveal?`, `use?`, `stay?`, `keys?`, `marked?`, `outline?` | Switch the canvas on or off and configure it. `reveal: true` outlines everything that can be edited, and what is locked with its own look. |
| `ek:git-select` | Studio → site | `id` or `null`, `scroll?`, `focus?` | Select an element, or clear the selection. `focus: true` also moves the keyboard focus to it. |
| `ek:git-move` | Studio → site | `id`, `toIndex` or `null`, `preview?` | Move an item or section to this place, or only show where it would land. |
| `ek:git-restore` | Studio → site | `edits: [{ editId, loc, oldText, newText }]` | Show unsaved plain texts again after a reload. |
| `ek:git-restored` | site → Studio | `edits: [{ editId, target }]` | Which of them the page shows now. |
| `ek:git-action` | Studio → site | `id`, `action` | `edit`, `done`, `cancel`, `hold`, `resume`, `replace`, `open`, `up`, `down`, `duplicate`, `remove`, `add`, `hide`, `show`. Anything not in the element's `tools` is ignored. |
| `ek:git-format` | Studio → site | `command`, `value?` | `bold`, `italic`, `link`, `list`, `clear` in the running formatted edit. |
| `ek:git-set-text` | Studio → site | `id`, `text` | Replace a plain text. Outside an edit the bridge answers with `ek:git-text-edit` (undo: `ek:git-revert`); inside one it is part of the browser's undo history. |
| `ek:git-set-property` | Studio → site | `id`, `prop`, `value` | Replace the target of the link around the element, or the alt text of the image. |
| `ek:git-preview-text` | Studio → site | `id`, `text` or `null` | Show a text without changing it; `null` shows the real one again. |
| `ek:git-get-outline` | Studio → site | — | Ask for `ek:git-outline`. |
| `ek:git-selection` | site → Studio | `hover`, `selected`, `item?`, `editing`, `dirty?`, `held`, `previewing?`, `using?`, `format?`, `message?` | What is under the pointer and what is selected. Replaces the previous one. Elements carry `id` (valid for this bridge `instance`, never reused), `kind`, `tag`, `label`, `rect`, `ancestors`, `tools`, `locked`, `loc?`, `unsaved?` (a new or duplicated item, or part of one), for items and sections `index?`, `count?`, `direction?`, `colors?` (selection only: text and background as rendered), and for texts and images `text?` (selection only), `link?`, `image?`. If a text or image is selected, `item` is the nearest list item around it that can be changed. |
| `ek:git-geometry` | site → Studio | `moving`, `viewport`, `hover`, `selected`, `item?`, `lines?`, `nearby?`, `list?`, `caret?`, `marked?` | Where they are, in CSS pixels of the page's viewport. `moving: true` once when scrolling or resizing starts, `moving: false` with the final rectangles 120 ms after it stopped. |
| `ek:git-shortcut` | site → Studio | `shortcut`, `key?` | `save`, `undo`, `redo`, `menu`, `reveal`, `link`, `tools` (<kbd>Tab</kbd>), `key` (one of `keys`). For `link` and `tools` a running edit is already held. |
| `ek:git-outline` | site → Studio | `pathname`, `sections`, `headings`, `elements`, `truncated` | The page's structure: after the canvas was switched on, after navigations and structure changes, and on request. |

Field notes:

- `loc` is the `data-ek-loc` value, or `null` when the element has none.
- `oldText` / `newText` are the element's text read from the DOM structure
  (text nodes and `<br>`, see "Text derivation") with whitespace collapsed,
  without decorative children (icons, `aria-hidden` content). They never
  contain line breaks. An edit whose new text fails the bridge's sanity check
  is not sent at all.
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
- `formattingChanged` (boolean, optional — bridges before this field do not
  send it) compares the canonical new HTML with the canonical HTML before the
  edit. `false`: only the wording differs — the same tags in the same order,
  the same `href`s, text in the same places. `true`: a tag was added, removed
  or changed, a link target changed, or text moved relative to the tags (for
  example out of a `<strong>`). Use it to tell wording-only edits from
  formatting edits without diffing the markup — for instance when the site
  stores a plain string and wraps it in `<p>` itself before
  `dangerouslySetInnerHTML`: with `formattingChanged: false` the new plain
  text can be written back, with `true` the source cannot hold the result.

`ek:git-scroll` / `ek:git-set-scroll`:

- `x`, `y` are finite numbers (no `NaN`, no `Infinity`); anything else is
  dropped. Negative or too large values are clamped by the bridge.

`ek:git-key`:

- `key` is always `"Escape"`; other values are rejected by the schema. Focus
  is inside the iframe while someone works in the preview, so the Studio would
  never see the key otherwise — use it to close a panel or dialog.
- Sent once per key press (no auto-repeat, not during an IME composition) and
  only after the handshake. While a text or formatted edit is open — including
  focus in the formatting toolbar — <kbd>Esc</kbd> cancels that edit and is
  **not** forwarded. The bridge does not call `preventDefault()`: the page's
  own <kbd>Esc</kbd> handling (closing a menu) keeps working.

`ek:git-mark-unresolvable`:

- `editIds` — 1 to 200 ids of edits the site reported (`ek:git-text-edit`,
  `ek:git-rich-edit`, `ek:git-image-pick`). Unknown ids are ignored, so it is
  safe to send after a reload.
- `reason` — a short machine-readable string (max. 200 characters), for
  example `"no-source-literal"`. It is not shown to the editor; the bridge
  stores it on the element as `data-ek-git-unresolvable="<reason>"`.
- Every listed edit is reverted, together with any other open edit of the same
  element. The Studio should drop those edits from its own pending list.
- The mark applies to the element and to every element with the same
  `data-ek-loc`, tag and original content (two list rows that render the same
  value from the same JSX are indistinguishable and equally unresolvable). It
  is kept in memory only: a reload clears it.

The site never sends file contents, cookies, form values or anything outside
these fields.

`ek:git-list-op` / `ek:git-section-op`:

- `op` is `move`, `duplicate`, `remove` or `add` for lists and `move`, `hide` or
  `show` for sections. `toIndex` (final position) is sent for `move` only.
- `index` and `count` describe the list **before this operation**, including
  earlier operations that are not saved yet. For `add`, `index` is the last item,
  which serves as the template. Apply operations of one list in order.
  For sections, `index` is the position before the operation. It is optional
  (older bridges omit it) and meant for display only.
- `itemFingerprint: { texts, images }` holds up to 12 original texts and image
  sources of the item. Texts assembled from parts are only included when the item
  has no other text. Check them against the array element at `index`.
- `sectionsKey` is a checksum of the tags, positions and source of all sections at
  build time. If it differs from the current source, the preview is out of date.
- `files` lists the source files of the section's visible content. A component
  carries no position in the DOM; use this to verify that the DOM element belongs
  to the component at `sectionLoc`.
- `ek:git-revert` of an operation also reverts all later ones in the same list
  or section container. `ek:git-mark-unresolvable` additionally locks that list or
  section for the rest of the session.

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

### Vite: `planViteSetupEdits`

Same contract (pure, idempotent, byte-preserving, re-parsed before it is
returned), for the two [Vite + React](#vite--react) edits:

```ts
import { planViteSetupEdits } from "@editkraft/react/source/setup";

const plan = planViteSetupEdits({
  viteConfigSource, viteConfigPath: "vite.config.ts",
  entrySource, entryPath: "src/main.tsx", // or src/App.tsx
  studioOrigin: "https://studio.editkraft.com",
});
// plan.viteConfig / plan.entry: edited | unchanged | manual, as above
// plan.manual: true if any file needs a manual step
```

| File | Handled automatically | Falls back to `manual` |
| --- | --- | --- |
| Vite config (`.ts`, `.mts`, `.js`, `.mjs`) | `export default defineConfig({ plugins: [react()] })`; the function form `defineConfig(({ mode }) => ({ … }))`, also `async` and with a block body that has exactly one `return { … }`; a bare `export default { … }`; `… satisfies UserConfig` / `as`; a top-level constant (`const config = defineConfig({ … }); export default config`); `plugins: [ … ].filter(Boolean)`. `editkraftSource()` becomes the first entry of the `plugins` array. | no default export, CommonJS (`module.exports`, `.cjs`), `mergeConfig(…)`, several `return`s or a returned local variable, no `plugins` key, `plugins` that is not an array literal, syntax errors, the name `editkraftSource` already in use |
| Entry (`.tsx`, `.jsx`, `.js`) | the JSX passed to `createRoot(…).render(…)`, `ReactDOM.render(…)` or `hydrateRoot(…)`; otherwise the single JSX `return` of the default-exported function component (`return null` branches are ignored). The bridge becomes the last child of the outermost wrapper only when that is a fragment (`<>`, `Fragment`, `React.Fragment`) or `StrictMode`. Any other root (`<App />`, `<Routes>…`, providers, routers, `Suspense`, host elements, unknown wrappers) is wrapped in a fragment together with the bridge, because it may not accept an extra child — a provider with a function as its child or a `Children.only` consumer would break at runtime. A config bound with `let` or `var` is not followed (it may be reassigned). | several `render` calls, several JSX `return`s, a conditional or computed return value, class components, no default export and no `render` call, `.ts` files, syntax errors, `EditkraftSourceBridge` already imported or rendered in an unexpected way |

Pass **one** entry file. `src/main.tsx` is the better choice when both exist:
the bridge needs no router context and ends up outside your app component.

## Removing editkraft

1. Unwrap the config: `export default nextConfig;` and delete the import
   (Vite: remove `editkraftSource()` from `plugins`).
2. Delete `<EditkraftSourceBridge … />` and its import from the root layout
   (Vite: from `src/main.tsx`).
3. `npm uninstall @editkraft/react`.

There is nothing else: no database, no routes, no environment variables, no
generated files. Commits the Studio made are ordinary commits in your history.

## Troubleshooting

**The Studio says "0 editable elements" / nothing is clickable.**
The preview was built without annotation. View source and search for
`data-ek-loc`. If it is missing: is the deployment a Vercel *preview* (not
production)? Is `EDITKRAFT_SOURCE=0` set somewhere? Is the config actually
exported through `withEditkraftSource` (Vite: is `editkraftSource()` in
`plugins`)? Vercel and Netlify previews are detected; on Cloudflare Pages and
other hosts set `EDITKRAFT_SOURCE=1` for the preview build.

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
a component)? Does the element contain other elements besides icons (then edit
the inner ones)? Is an icon placed in the middle of the text? Is it marked `data-ek-mixed` (assembled)? Is it `data-ek-rich`
(formatted) with markup outside the [allowlist](#formatted-text)?
Does it come from a CMS/API at runtime? Then it has no literal in the
repository; after the first attempt it is labelled "This text is managed
elsewhere and can't be changed here".

**`Cannot find module 'next/navigation'` in a Vite app.**
Import the bridge from `@editkraft/react/source/client`, not from
`@editkraft/react/source`.

**Vite: `EDITKRAFT_SOURCE=1` in `.env` does nothing.**
The plugin reads `process.env` when the config loads. Set the variable in the
host's build environment or on the command line.

**Paths in `data-ek-loc` do not match the repository.**
Monorepo: set [`root`](#monorepos-the-root-option) to the repository root.

**`Module not found: @editkraft/react/source/loader`.**
The loader is resolved from your project. Install `@editkraft/react` as a
dependency of the Next app itself (not only at the workspace root).

**I do not want file paths in public previews.**
Protect the preview deployments, or set `EDITKRAFT_SOURCE=0` for Preview and
`EDITKRAFT_SOURCE=1` for the draft branch only.

Still stuck? [hi@editkraft.com](mailto:hi@editkraft.com) or open an issue.
