# example-vite

Private fixture for editkraft git mode on Vite + React + react-router. Not
published. It covers what the Next fixture covers: two routes, a list with
repeated values, an image, a formatted block (`dangerouslySetInnerHTML`) and
an assembled string.

```bash
pnpm --filter @editkraft/react build      # the fixture consumes the built package
pnpm --filter example-vite build          # no annotation: output has no data-ek-loc
EDITKRAFT_SOURCE=1 pnpm --filter example-vite build   # annotated
EDITKRAFT_SOURCE=1 pnpm --filter example-vite dev     # annotated dev server with HMR
```

The bridge accepts `https://studio.editkraft.com`. To embed the fixture from
another origin (a local Studio or a test page), set
`VITE_EDITKRAFT_STUDIO_ORIGIN=http://localhost:3000` for the build or dev
server.

Reference: [docs/GIT-MODE.md → Vite + React](../../docs/GIT-MODE.md#vite--react).
