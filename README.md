# editkraft

**Client editing for Next.js sites that live in Git** (Vite + React: early).
[editkraft.com](https://editkraft.com) · [Docs](https://editkraft.com/docs) · [Developer reference](docs/GIT-MODE.md)

![status](https://img.shields.io/badge/git%20mode-early%20access-orange)
![license](https://img.shields.io/badge/license-MIT-blue)

> **Status — git mode: early access.** It needs `@editkraft/react` 0.16.0 or
> later; 0.14.2 and older have classic mode only. Texts, simple formatted text,
> images, link targets, lists and sections can be edited within the limits listed
> below. It is tested on one real Next.js site so far. See [Status](#status).

Sites built with Claude Code, Codex or Cursor ship fast — and then the client
asks to change a headline. The site is a Next.js repo with no CMS behind it, so
every typo fix becomes a ticket for the developer. editkraft makes such a site
hand-off ready without rebuilding it: the client clicks a text or image in a
preview of their own site, edits it, and the change lands as a commit in the
site's GitHub repository. No content database, no refactoring into "blocks", no
lock-in — the repo stays the single source of truth.

This repository holds the open-source part that runs **inside the site**. The
editor itself (the hosted Studio at `studio.editkraft.com`) is a separate,
closed-source product.

## How git mode works

```mermaid
flowchart LR
  A[Client clicks text or image<br/>in the Studio preview] --> B[Studio maps the element<br/>to file:line:col]
  B --> C[Commit on a draft branch<br/>in the site's GitHub repo]
  C --> D[Preview deployment<br/>rebuilds]
  D --> A
  C --> E[Publish = merge]
  E --> F[Production deploy<br/>by your host, as always]
```

1. On **preview builds only**, a build-time loader adds a `data-ek-loc`
   attribute (`<file>:<line>:<col>`) to JSX elements that carry text or images.
2. The Studio embeds that preview in an iframe. A small client bridge in the
   page makes annotated elements clickable and reports edits to the Studio via
   `postMessage`.
3. The Studio turns each save into a commit on a draft branch of your repo.
   Publishing merges the branch; your normal deployment pipeline does the rest.

Your production build never runs the loader — its HTML is byte-for-byte what it
was before.

## Setup

The Studio opens a pull request with exactly these two changes when you connect
a repository. To do it by hand:

```bash
npm i @editkraft/react
```

**1. Wrap your Next config** (`next.config.ts` / `.mjs` / `.js`):

```ts
import { withEditkraftSource } from "@editkraft/react/source/next";

export default withEditkraftSource(nextConfig);
```

**2. Render the bridge in your root layout** (`app/layout.tsx`), inside `<body>`:

```tsx
import { EditkraftSourceBridge } from "@editkraft/react/source";

<EditkraftSourceBridge studioOrigins={["https://studio.editkraft.com"]} />
```

That is the whole integration. On Vercel no environment variable is needed:
annotation switches on for preview deployments and stays off in production.

| `EDITKRAFT_SOURCE` | `VERCEL_ENV` | Annotation |
| --- | --- | --- |
| `1` | anything | **on** (explicit opt-in, also in production) |
| `0` | anything | **off** (explicit opt-out) |
| unset / other | `preview` | **on** |
| unset / other | `production`, `development`, unset | **off** |

Netlify deploy previews and branch deploys are detected the same way
(`NETLIFY=true` with `CONTEXT=deploy-preview` or `branch-deploy`). On
Cloudflare Pages and any other host, set `EDITKRAFT_SOURCE=1` for the build
that serves your draft branch. Details, options and monorepos:
[`docs/GIT-MODE.md`](docs/GIT-MODE.md).

**Vite + React (early).** A Vite plugin and a router-agnostic bridge exist for
single-page React apps, such as the ones Lovable generates:
`editkraftSource()` from `@editkraft/react/source/vite` in `plugins`, and
`<EditkraftSourceBridge>` from `@editkraft/react/source/client` next to your
root component. See [Vite + React](docs/GIT-MODE.md#vite--react).

## What the package does — and does not do

**It does**

- add `data-ek-loc` (plus `data-ek-rich` / `data-ek-mixed` markers) to JSX
  elements at build time, when annotation is on (see the table above);
- ship a client component that, once the page is embedded by an allowed Studio
  origin, lets the editor click and edit annotated text and images.

**It does not**

- change your production HTML, unless you set `EDITKRAFT_SOURCE=1` on the
  production build yourself;
- make network requests. The bridge has no `fetch`, no tracking, no cookies. Its
  only outbound channel is `window.parent.postMessage(…, studioOrigin)`, sent
  exclusively to the origin that completed the handshake and is listed in
  `studioOrigins`;
- do anything for regular visitors. Outside an iframe the bridge returns before
  attaching a single listener. Inside an iframe it only listens for a handshake
  and ignores every message whose origin is not in `studioOrigins`;
- write to your repository. Commits are made by the Studio through the GitHub
  access you grant it — this package has no credentials and no Git code;
- need a database, API route, secret or environment variable in your site.

**Things you should know**

- `data-ek-loc` exposes **source file paths and line numbers** (for example
  `components/hero.tsx:12:6`) in the HTML of annotated builds. That means every
  Vercel preview deployment once the config is wrapped. If your previews are
  public and you consider paths sensitive, protect the previews or set
  `EDITKRAFT_SOURCE=0` and enable annotation only for the draft branch.
- Only a small entry of the bridge (about 1 KB gzipped: the iframe check and
  the handshake gate) is part of your production client bundle, where it stays
  inert. The editor itself is a separate chunk (about 27 KB gzipped) that is fetched only inside an
  iframe, after an allowed Studio origin has sent the handshake. Neither part
  contains Zod.
- What goes over `postMessage`: the current pathname, the number of annotated
  elements, and — when the editor changes something — the element's
  `data-ek-loc`, tag name, old and new text (or image `src`/`alt`) and up to 80
  characters of neighbouring text for disambiguation. The full protocol is in
  [`docs/GIT-MODE.md`](docs/GIT-MODE.md#message-protocol).
- The bridge stores one value in `sessionStorage`
  (`editkraft:git-studio-origin`) so editing survives a reload inside the
  Studio iframe.
- The Studio must be allowed to frame your preview. A `frame-ancestors` CSP or
  `X-Frame-Options: DENY` on preview deployments blocks editing.

## Compatibility

| Framework | Status | Tested with |
| --- | --- | --- |
| Next.js (App Router) | **tested** — on a real site | Next 15.5 and 16, Turbopack and webpack on both, React 19 |
| Vite + React | **early** — tested with the fixture app in this repository only | Vite 8, React 19, react-router 7 ([`apps/example-vite`](apps/example-vite)): build, dev server with HMR, editing in a real browser |
| Next.js Pages Router | not supported | — |
| Remix / React Router framework mode, Astro, Gatsby, Vue, Svelte, plain HTML | not supported | — |

Node ≥ 20. The peer range is wider (`react >= 18`, and `next >= 14` where Next
is used); versions outside the table are expected to work but are not part of
the test matrix. `next` is an optional peer dependency: a Vite site does not
need it.

Preview hosts: Vercel and Netlify previews switch annotation on by themselves;
Cloudflare Pages and every other host need `EDITKRAFT_SOURCE=1` on the preview
build.

## Limitations

- **Only HTML elements, `Link` and `Image` are annotated.** Known HTML tags
  that can hold text or images (`<h1>`, `<p>`, `<img>` …), custom elements
  (`<my-card>`), `next/link`'s `<Link>` and `<Image>` get a location. Other
  lowercase tags are left alone — react-three-fiber elements (`<mesh>`,
  `<group>`), everything inside `<svg>` / `<math>`, form fields and table
  scaffolding. Text passed through your own components
  (`<Button>Book now</Button>`, `<Heading title="…" />`) is only editable where
  that component finally renders it into a host element with the text as a
  direct child.
- **Assembled text is not editable.** `<p>© {year} {name}</p>` has no single
  literal in the source; it is outlined with a notice instead.
- **Formatted text is editable only within a small set of tags.** That applies to
  containers rendered with `dangerouslySetInnerHTML`; blocks with anything else
  stay locked. See [Formatted text](docs/GIT-MODE.md#formatted-text).
- **Lists and sections can be changed only where the source proves what the change
  means**, for example a `.map(…)` over an array literal. See
  [Lists and sections](docs/GIT-MODE.md#lists-and-sections).
- **`dangerouslySetInnerHTML` is only detected when set directly on a host
  element** — not when a wrapper component applies it.
- Text that comes from a CMS, an API or a database at runtime is located at the
  JSX that renders it, not at its data source, and cannot be committed. It
  looks editable until the first attempt; then the Studio marks it and the
  preview shows "This text is managed elsewhere and can't be changed here".
- `.tsx` and `.jsx` files inside the project root only; `node_modules` is never
  touched.

## Status

| | |
| --- | --- |
| Texts, simple formatted text, images, link targets, alt texts | early access, from `@editkraft/react` 0.16.0 |
| Lists and sections | early access, from `@editkraft/react` 0.16.0 |
| Classic mode | supported for existing sites, no new features planned |

Want early access? Write to [hi@editkraft.com](mailto:hi@editkraft.com).

## Classic mode (legacy)

editkraft started as a block-based CMS: sections are refactored into registered
blocks with Zod schemas, and content lives in the site owner's own Supabase
project (`ek_*` tables). That mode keeps working and stays supported for
existing sites, but it takes real setup effort and is no longer the recommended
path for new ones.

- Setup with the CLI: `npx editkraft init`, then `doctor` (checks migration,
  ENV, registry), `scan` (read-only search for collection candidates) and
  `update` (bumps the runtime packages) — see
  [`packages/cli`](packages/cli/README.md).
- Renderer, registry, preview bridge: [`packages/react`](packages/react/README.md#classic-mode-legacy).
- Migration playbook for coding agents: [`docs/MIGRATE.md`](docs/MIGRATE.md).
- Contract and decisions: [`docs/CONTRACT.md`](docs/CONTRACT.md),
  [`docs/DECISIONS.md`](docs/DECISIONS.md) (German).

## Packages

| Package | npm | Purpose |
| --- | --- | --- |
| [`packages/react`](packages/react) | `@editkraft/react` | Git mode: `withEditkraftSource`, `EditkraftSourceBridge`, `planSetupEdits`. Classic mode: renderer, registry, preview bridge |
| [`packages/schema`](packages/schema) | `@editkraft/schema` | The `postMessage` protocol (`ek:git-*`), plus the classic block-tree contract |
| [`packages/cli`](packages/cli) | `editkraft` | Classic mode only: `init`, `doctor`, `scan`, `update` |

A skill for coding agents lives in [`skills/editkraft`](skills/editkraft/SKILL.md).

## Development

```bash
pnpm install
pnpm build      # tsup: ESM + CJS + d.ts
pnpm test       # Vitest
pnpm typecheck
pnpm lint
```

`apps/example` is the test bed; `/git-mode` is a static fixture page for the
annotation loader (`EDITKRAFT_SOURCE=1 pnpm --filter example dev`).

## License

MIT — see [`LICENSE`](LICENSE). Questions: [hi@editkraft.com](mailto:hi@editkraft.com).
