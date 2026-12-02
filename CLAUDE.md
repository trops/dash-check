# @trops/dash-check: notes for working in this repo

A small library (no dependencies, Node 18+) for deterministic checks: Jest-style
files, JSON recipes and described helpers. Dash (`@trops/dash-core`) uses it for its
bots' checks; it also runs in CI and on a laptop. The [README](README.md) is the
user's reference and ships to npm, so keep it true to the code.

## Layout

| Path | What |
|---|---|
| `index.js`, `lib/` | Layer 0: `check`/`describe` runner (`lib/runner.js`), `expect` and matchers (`lib/expect.js`), `ctx` (`lib/context.js`: fs, git, github, run, tool), `defineHelper` and the helper registry (`lib/helper.js`), discovery of `.dash/checks/` (`lib/discover.js`) |
| `helpers/` | Layer 1: one file per group (`handoff`, `plan`, `git`, `files`, `commands`, `node`, `github`, `tracker`); `helpers/index.js` registers them |
| `recipe/` | Layer 2: `validateRecipe`, `runRecipe`, `recipeToCode`, `explain`, `schema.json` |
| `cli/` | `dash-check` (`--list-helpers`, `--ci`, `new`, `repo`, …) |
| `lib/program.js`, `programs/` | Programs a model-free bot runs (DASH-221): `defineProgram` (refuses one without label, summary, does, needs, handsOn, stopsWhen and described settings), the registry, `runProgram`, `answerOf`; `programs/index.js` registers the built-ins (`repo-check`); `programs/catalog.json` is their metadata for apps that can't load code (regenerate with `node scripts/catalog.js` after changing a program; a test fails when it's stale) |
| `repo/` | The Repo Check (DASH-222): `profile.js` (what the repo has, its capability level), `map.js` (definitions, importers, sibling modules, health, a ticket's slice), `index.js` (`repoCheck`: fingerprint, cache, baseline, what changed). Reads through `ctx`; writes only its cache, outside the repo |
| `examples/` | The Code Factory's checks; each has a `.sample.json` that passes and a `.bad.json` that fails (`test/examples.test.js` runs both) |
| `test/` | `node:test` files, run by `npm test` |

Each layer is built only from the one below it. A helper uses `ctx` and `expect`,
never `fs`, `child_process` or `fetch` directly, so it works in a test with a fake
context.

## Rules

- **Deterministic.** No AI, no network beyond `ctx.github` and `ctx.tool`. Same input,
  same result. A failure says what to fix.
- **Repo CI lives in repo scripts.** `npm test` is this repo's CI (`.github/workflows/ci.yml`,
  Node 18, 20 and 22). Bots and people run that script; never copy its commands into a
  bot's check command.
- **New deterministic checks for the Dash factory go here,** as a helper, not as shell
  in a bot or as code in dash-core. Dash's UI has no code of its own for a helper: it
  reads the metadata.
- **No dependencies.** Don't add one.
- UI rules (reuse LeadWorkspace build-log components for job and activity views; theme
  tokens only, lint `dash/no-theme-key-classes`) apply in dash-core, which shows this
  library's results; nothing here renders UI.

## Adding a helper

1. Add it with `defineHelper` to its group's file in `helpers/` (or a new group, added to
   `helpers/index.js`): `id` (`group.name`), `label`, `description`, `sentence`, typed
   `params` with defaults (`text`, `number`, `boolean`, `select` with `options`, `path`,
   `glob`, `regex`, `list`), `reads`, and `run(ctx, params)`.
2. A helper that looks at the repo judges only what the work changed (`ctx.git.changedFiles`,
   `ctx.git.addedLines`), so existing debt doesn't fail it. Its `base` defaults to
   `{repo.baseBranch}`.
3. Tests in `test/helpers.test.js`: a pass, a fail with its exact reason, and the edge cases.
   An example in `examples/` with a passing and a failing sample when it's a factory check.
4. The README: a row in the [helper reference](README.md#helper-reference) (params from
   `node cli/bin.js --list-helpers --json`) and, for a factory or plan check, its row in
   that section. `index.d.ts` / `helpers/index.d.ts` when the exports change.
5. Release (below). Then in dash-core: bump `@trops/dash-check` in package.json, and to
   offer it in Bots › Checks add it to `FACTORY_HELPERS` in both
   `electron/checks/kinds/helper.js` and `src/Components/Bots/checksView.js` (the label
   shown), and to the helper list in `electron/mcp/botsGuide.js` and
   `electron/mcp/checksGuide.js` (with `skills/dash-check-authoring/SKILL.md`, which a
   test keeps the same as the checks guide).

## Release

The package publishes from a tag (`.github/workflows/publish.yml`: `npm test`, then the
tag must equal `v` + package.json's version, then `npm publish --provenance`).

1. On a branch, bump `version` in package.json (a patch for docs or fixes, a minor for new
   helpers), PR to `main`, wait for CI green, merge.
2. Tag the merge commit and push the tag:
   ```sh
   git fetch origin && git tag v<version> origin/main && git push origin v<version>
   ```
3. Confirm with `npm view @trops/dash-check version`. Never `npm publish` by hand, never
   rerun a failed publish workflow: report it.

Never force-push or push straight to `main`.
