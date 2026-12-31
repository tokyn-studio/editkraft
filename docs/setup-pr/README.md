# Setup pull request

Material for the pull request the editkraft Studio opens when a repository is
connected in git mode.

- [`PR_BODY.md`](PR_BODY.md) — the pull-request description for a Next.js
  site, with `{{PLACEHOLDERS}}` listed in the comment at its top.
- [`PR_BODY.vite.md`](PR_BODY.vite.md) — the same for a Vite + React site.
- The file edits are computed by `planSetupEdits` from
  `@editkraft/react/source/setup`
  ([source](../../packages/react/src/source/setup.ts),
  [tests](../../packages/react/src/source/setup.test.ts),
  [reference](../GIT-MODE.md#automatic-setup-plansetupedits)).

Suggested flow for the caller:

1. Read the Next config and the root layout from the default branch.
2. `planSetupEdits({ … })`.
3. Commit every result with `status: "edited"`; skip `"unchanged"`.
4. For every `"manual"` result put its `instructions` into
   `{{MANUAL_STEPS}}` (under a "Needs a manual step" heading) so the
   developer can finish the setup in the same pull request.
5. Add `@editkraft/react` to the `dependencies` of the Next app's
   `package.json` and update the lockfile — `planSetupEdits` does not touch
   either.

## Vite + React sites

Same flow with `planViteSetupEdits` from the same entry point
([source](../../packages/react/src/source/setup-vite.ts),
[tests](../../packages/react/src/source/setup-vite.test.ts),
[reference](../GIT-MODE.md#vite-planvitesetupedits)): read the Vite config
(`vite.config.ts|mts|js|mjs`) and one entry file (`src/main.tsx`, falling back
to `src/App.tsx`), commit `plan.viteConfig` and `plan.entry`. Use
[`PR_BODY.vite.md`](PR_BODY.vite.md) as the description: its placeholders are
`{{VITE_CONFIG_PATH}}` and `{{ENTRY_PATH}}` instead of `{{NEXT_CONFIG_PATH}}`
and `{{LAYOUT_PATH}}`; `{{MANUAL_STEPS}}` takes the `instructions` of
`plan.viteConfig` / `plan.entry` when their status is `"manual"`.
