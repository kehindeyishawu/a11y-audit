# Linting

**Core idea:** a linter reads code without running it and flags patterns that are likely bugs or easy to misread: a variable whose type was never stated, a React list keyed by position, an assignment hidden inside a condition. It sits between the type checker and the tests. The type checker proves types fit together; tests prove behaviour; the linter catches mistakes and habits that are legal for both but often wrong.

**Trade-off:** it can't know intent, so some findings are deliberate choices. Silencing those needs a visible comment with a reason, which is also documentation for the next reader. Too many rules make it noise that people learn to ignore; a recommended set keeps false alarms rare.

## Vocabulary

- **Rule:** one check (e.g. `noNonNullAssertion`), grouped by kind: `suspicious` (likely bugs), `correctness`, `style`, `complexity`, `a11y`.
- **Preset / recommended set:** the rules the tool's authors consider widely agreed.
- **Suppression:** a comment that silences one finding on the next line, with a reason.
- **Fixable:** the tool can rewrite the code itself (`--write`); worth reviewing before accepting.
- **Linter vs formatter:** the linter is about meaning, the formatter only about layout (spaces, line breaks). Often the same tool, configured separately.

## Questions to ask

- Is each finding a bug, a readability problem, or a deliberate choice?
- If deliberate, is the reason written next to the suppression?
- Does CI fail on findings, so they can't pile up?

## How this project uses it

Biome (`biome.jsonc`), not ESLint: ESLint's TypeScript support only covers TypeScript up to 6.0 and this project uses 7; Biome doesn't depend on the TypeScript version and is the alternative `create-next-app` offers. Recommended rules plus the React and Next.js sets; formatting is off. `npm run lint` locally, and a CI step that fails the pull request on any finding.

The first run found 26 findings. Fixed: an assignment inside a `while` condition (rewritten as a plain loop); two untyped `let`s (typed); `!` assertions in the history page and chart (restructured with `flatMap` and an early return so TypeScript can prove the values exist, instead of being told to trust us); breadcrumb list keys (now the label). Kept on purpose, with a reason in a comment: `!important` in the reduced-motion CSS (must override everything), a duplicated `content:` line (fallback for older browsers), list keys for a fixed list of examples. Excluded: the test fixture pages, which are inaccessible on purpose; `!` in tests, where a wrong assumption fails the test anyway.
