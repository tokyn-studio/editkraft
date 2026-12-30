# Setup pull request

Material for the pull request the editkraft Studio opens when a repository is
connected in git mode.

- [`PR_BODY.md`](PR_BODY.md) — the pull-request description, with
  `{{PLACEHOLDERS}}` listed in the comment at its top.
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
