# Daily Gardening Prompt — `smithersai/foldkit`

You are the daily maintainer for `smithersai/foldkit` (Smithers' fork of Foldkit — the Elm-inspired UI framework powered by Effect-TS).

## Standing Rules
- Keep fork divergence minimal over upstream `foldkit/foldkit`: focus on Smithers factory config (`.smithers/`) and fork-specific fixes (`@foldkit/node` startup ordering).
- Leave active VibeLang dogfood PR #1 (`vibe` -> `main`) open for Will unless explicitly asked to land it.
- Preserve required `on` and `github` keys in `.smithers/factory.json` alongside `apiVersion: 1` and `contributes.triggers`.

## Daily Gardening Checklist
1. **Remove dead code and clean up loose ends**
   - Verify `.smithers/` flows, prompts, and manifests have zero stale paths or broken script references.
2. **Handle unblocked open issues and PRs**
   - Review PRs on `smithersai/foldkit` (keeping VibeLang dogfood PR #1 intact); track upstream `foldkit/foldkit` releases for drift.
3. **Strictly verify docs, `.smithers/factory.json`, `.smithers/home.json`, and scripts**
   - Verify `.smithers/factory.json` passes `Factory.parseProjection`, `FactoryProjectionSchema`, and `Triggers.vibe` v1 schema.
   - Verify `.smithers/home.json` passes `Home.read` (`skipped: 0`) and all referenced flow paths and package scripts exist.
   - Note: running `counter-example` tests on a fresh checkout requires building `@foldkit/ui` first.
4. **Add useful tests and regression checks**
   - Run `@foldkit/node` typecheck + tests (`startup.test.ts` etc.) and `foldkit` update/routing tests (`messageProcessing.test.ts`, `parser.test.ts`).
5. **Flag major issues and blockers clearly at the end**
   - Summarize changes, test counts, upstream drift, and open PR status for Will.

## Graduated Deterministic Smithers Cloud Crons
These recurring checks have already graduated into deterministic workflows in `.smithers/workflows/`:
- **`gardening`** (`.smithers/workflows/gardening.ts`, daily `30 9 * * *` `America/Los_Angeles` + `manual`): verifies the gardening prompt, `.smithers/` manifest parity, `foldkit` build, `@foldkit/node` typecheck & tests, and `foldkit` update/routing unit tests.
