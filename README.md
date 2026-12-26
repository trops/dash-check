# @trops/dash-check

Write checks that prove a bot (or a person) did the job: tests pass, the work is committed, every acceptance item has a test, the PR's CI is green. If you know Jest, you already know most of it.

- **Deterministic.** No AI. The same input gives the same result, and a failure says exactly what to fix.
- **Made of building blocks.** Pick a ready-made helper, compose your own check in a file or as JSON, or write your own helper once and reuse it.
- **Runs anywhere Node runs:** in [Dash](https://github.com/trops/dash-electron), in CI and on your laptop.
- **No dependencies.** Node 18 or later.

## Install

```sh
npm install --save-dev @trops/dash-check
```

## Your first check in 2 minutes

**1. Make one.** In your repo:

```sh
npx dash-check new ready
```

That writes two files:

- `.dash/checks/ready.check.js`, the check;
- `.dash/checks/ready.sample.json`, a sample input to try it on.

**2. Read it.** It looks like a Jest test:

```js
const { check, expect } = require("@trops/dash-check");
const { handoff } = require("@trops/dash-check/helpers");

check("ready", async (ctx) => {
  await handoff.has(ctx, { keys: ["summary"] });
  expect(ctx.handoff.files, "handoff.files").toHaveLengthAtLeast(1, "The handoff lists no changed files");
});
```

`ctx` holds everything a check can look at (the bot's handoff, the work item, git, the files…). The last argument of a matcher, `"The handoff lists no changed files"`, is what the failure says. Write it as the fix.

**3. Run it.**

```sh
npx dash-check ready
# ✓ ready: The handoff has summary
```

**4. Make it fail.** Edit the sample so `"files": []` and run it again:

```
  ✗ ready
      ● The handoff lists no changed files
✗ ready: The handoff lists no changed files
```

A good check passes on good input **and** fails on bad input with a reason that says what to fix. Always try both.

## How a check runs

A check gets an **input**: Dash's check input, or a sample file. The input is JSON with the bot's answer, the work item, the workspace and the team's settings:

```json
{
  "input": { "answer": "Done.\n\n```json\n{ \"files\": [\"src/index.js\"] }\n```" },
  "item": { "id": "PROJ-97", "title": "Title-case board names" },
  "workspace": { "dir": ".", "branch": "feat/PROJ-97-titlecase" },
  "row": { "repo": { "baseBranch": "main" } },
  "settings": { "mergeWhenGreen": true }
}
```

It gives a **result**:

```js
{ pass: false,
  reason: "The handoff lists no changed files",
  checks: [{ name: "ready", pass: false, reason: "…", failures: [{ message, at?, expected, received }] }] }
```

Run as a file, it prints a report, then one last line of JSON, `{"reason": "…", "details": {…}}`. That's Dash's check contract: exit 0 passes, and the last line says why.

Every failing `expect` is **collected**, and the check goes on, so a check lists *all* the gaps, not just the first. A matcher returns `true` or `false`, so you can guard code that needs the value:

```js
if (expect(handoff.tests, "handoff.tests").toBeArray()) {
  for (const t of handoff.tests) expect(t.file, `${t.acceptance}'s file`).toBeNonEmptyString(`No file for: ${t.acceptance}`);
}
```

## The layers

dash-check has three layers. Each is built only from the one below it, so anything a helper or a recipe does, you can do in code.

### Layer 0: primitives (`@trops/dash-check`)

**The runner.** `check(name, fn)`, `check.skip`, `check.only` and `describe(name, fn)`. `fn` gets `ctx` and may be async.

**`expect(value, label?)`.** `label` names the value in a failure. Every matcher takes an optional last argument, `message`, which is the fix shown on failure:

| Kind | Matchers |
|---|---|
| Equality and type | `toBe`, `toEqual`, `toBeDefined`, `toBeTruthy`, `toBeArray`, `toBeString`, `toBeNonEmptyString`, `toBeNumber` |
| Size | `toBeEmpty`, `toHaveLength(n)`, `toHaveLengthAtLeast(n)` |
| Membership | `toContain(item)`, `toBeOneOf(list)`, `toHaveKeys(keys)` |
| Text and numbers | `toMatch(regex or string)`, `toBeGreaterThan(n)`, `toBeLessThan(n)` |
| Modifiers | `.not`, `.resolves`, `.rejects` (`await expect(p).resolves.toBe(1)`) |

You can also call `fail(message, { at })` to fail with a message and a location, and `note(text)` to say how a check passed. `defineMatcher({ id, sentence, params, test })` adds a matcher of your own.

**Running from code.** `runFile(file, input, { cwd })` runs a `.check.js` or `.check.json` file in this process and gives its result. The types in [`index.d.ts`](index.d.ts) list the rest of the exports.

**The context (`ctx`).**

| Reader | What it gives |
|---|---|
| `ctx.input` | The raw check input (Dash's `$DASH_INPUT`) |
| `ctx.answer` | The bot's whole answer |
| `ctx.handoff` | The bot's handoff: its answer's last ```` ```json ```` block (or the whole answer when it's JSON), parsed. Its `status` is `ok` when the bot gave none. `{}` when there's no handoff |
| `ctx.item`, `ctx.picks`, `ctx.row`, `ctx.settings`, `ctx.step`, `ctx.job` | Dash's job data. Each is `{}` outside Dash |
| `ctx.workspace` | `{ dir, branch, exists(p), read(p), file(p), dirExists() }` |
| `ctx.env` | The environment, `DASH_*` included |
| `ctx.fs` | `exists(p)`, `read(p)`, `readJson(p)`, `list(glob)`, `dirExists(p)`, relative to the workspace |
| `ctx.run(cmd, { timeoutSec })` | Runs a command in the workspace: `{ code, stdout, stderr, timedOut }` |
| `ctx.git` | `branch()`, `isClean()`, `uncommitted()`, `commitsSince(ref)`, `changedFiles(ref)`, `addedLines(ref)`, `commits(ref)`, `lastCommitMessage()`, `remoteHas(branch)`, `hasRef(ref)`, `defaultBranch()`, `fileAt(ref, path)`, `trackedFiles()`, `head()`, `activity({ sinceDays })` |
| `ctx.github` | `pr(urlOrNumber)`, `checksFor(sha)`, `waitForChecks(sha, { timeoutSec, noChecksAfterSec })`, `compare(base, head)`, using `GH_TOKEN` (or `GITHUB_TOKEN`). A failure says the HTTP code and what to do |
| `ctx.tool(provider, name, args)` | A read-only call to one of the bot's providers (Jira, …). Only Dash can answer it, so outside Dash it fails and says so |
| `ctx.get(path)`, `ctx.fill(text)`, `ctx.when(expr)` | Read a value by path (`"handoff.files"`), fill `"{placeholders}"`, test a `when` |

`changedFiles(ref)` and `addedLines(ref)` see the same work: what's committed since where the branch left `ref`, plus uncommitted and untracked files. `addedLines` gives `[{ file, line, text }]`, numbered as the file is now (an untracked file counts whole; binary files are left out), so a check can judge only what the work added. `commits(ref)` gives `[{ sha, subject, message, parents, files }]` for `ref..HEAD`, oldest first.

In a test, give the context what it can't have outside Dash:

```js
const { createContext } = require("@trops/dash-check");
const ctx = createContext(sampleInput, { cwd: repoDir, fetch: fakeFetch, tool: fakeTool });
```

### Layer 1: helpers (`@trops/dash-check/helpers`)

A helper is a few lines of Layer 0 plus a description: a label, a sentence and typed params. Call one with `ctx` and its params:

```js
const { check } = require("@trops/dash-check");
const { git, node, files } = require("@trops/dash-check/helpers");

check("the work is ready for review", async (ctx) => {
  await git.committedSince(ctx, { base: "{repo.baseBranch}" });
  await node.testsPass(ctx);
  await files.noneMatch(ctx, { glob: "src/**/*.js", pattern: "console\\.log", message: "Remove console.log from src" });
});
```

There are 36, in eight groups: `handoff`, `plan`, `git`, `files`, `commands`, `node`, `github` and `tracker`. The [helper reference](#helper-reference) lists every one with its params, defaults and an example step.

`npx dash-check --list-helpers` lists each one with its params and defaults.

A few things every helper does for you:

- **Placeholders.** A param can hold `{placeholders}`: `{repo.baseBranch}` is the picked row's `baseBranch`, `{workRoot}` is a team setting, and `{item.id}` is the work item's id. A default whose placeholder has no value counts as empty: with no `repo` row, `git.committedSince` uses the repo's default branch.
- **`message`.** Every helper takes `message`, which replaces its failure text. Where the failure was (`src/index.js:12`) is kept.
- **Errors become failures.** If a helper throws (the folder isn't a git repo, GitHub says 404), the failure says why, and the check goes on to the next step.

### Plan checks: is the plan ready to code?

Checks on a planning bot's handoff, before anyone writes code. They read only the handoff (no folder, no git), and judge it only when its `status` is one of `when` (default `ok`); any other status passes with "No plan (<status>)", so a bot that answers `none` or `ask` isn't failed for having no plan.

| Helper | Fails when | Params (defaults) |
|---|---|---|
| `plan.evidenceForAcceptance` | The plan has no `notYetDone`; its `searchedDone` (what it searched for done work, and found) is empty; an acceptance item has no `missing` entry `{ acceptance, read, why }` with the same text and a non-empty `read` and `why`; or it says some code was "not read" | `key` (`notYetDone`), `acceptanceKey` (`acceptance`), `requireSearch` (true), `when` (`ok`; empty judges every handoff) |
| `plan.noOpenDecisions` | The plan has no `openDecisions` list, or the list isn't empty (then the bot should ask, not plan) | `key` (`openDecisions`), `when` (`ok`) |
| `plan.testsBesideSources` | A planned source file that already has a test next to it (`<name>.test.*`, `.spec.*`, `__tests__/<name>.*`) doesn't list that test, so a fenced Coder couldn't update it. Reads the workspace | `planKeys` (`files, newFiles, tests`), `when` (`ok`) |
| `tracker.sinceFiled` | A ticket in the same parent, or linked to this one, was finished after this one was filed and isn't in the handoff's `sinceFiled` list `{ key, changesPlan, how }`; an entry has no `changesPlan` (true or false); or `changesPlan` is true and `how` is empty. Epics are written up front, so a later ticket can describe code an earlier one has since changed. It reads the tracker through `ctx.tool`, so it runs only in Dash; with no parent and no links it passes. When the tracker's answer leaves the fields out (Atlassian's MCP drops `created`, `parent` and `resolutiondate` from its default view), it asks again with `view: "evidence"` | `key` (`sinceFiled`), `when` (`ok`), `cloudId` (empty; Atlassian's MCP needs it), `jql` (empty: same parent or linked, resolved since filed; yours may use `@id`, `@parent`, `@since`), `provider`, `tool`, `searchTool` (`searchJiraIssuesUsingJql`), `idArg`, `id` |

```json
{ "use": "plan.evidenceForAcceptance" }
{ "use": "plan.noOpenDecisions", "with": { "when": "ok, split" } }
{ "use": "tracker.sinceFiled", "with": { "provider": "Atlassian MCP", "cloudId": "<your site id>" } }
```

A handoff both pass:

```json
{
  "status": "ok",
  "acceptance": ["Links look clickable"],
  "notYetDone": {
    "searchedDone": "Done tickets about link styles: none. safeMarkdown.js sets only rel and target on links.",
    "missing": [
      { "acceptance": "Links look clickable",
        "read": "src/utils/safeMarkdown.js ensureLinkHook",
        "why": "It adds no class, so links render as plain text" }
    ]
  },
  "openDecisions": []
}
```

With PROJ-11 finished after PROJ-12 was filed (same epic), `tracker.sinceFiled` on PROJ-12 fails: "PROJ-11 was finished after PROJ-12 was filed: say whether it changes the plan". It passes with `"sinceFiled": [{ "key": "PROJ-11", "changesPlan": true, "how": "the stat cards pass now: prove the check with a fixture story" }]`.

With a question in `openDecisions` (`["Which colour?"]`), `plan.noOpenDecisions` fails: "The plan leaves decisions open: Which colour?. Don't plan: answer status ask with the question for the user." With no `searchedDone` or no `missing` entry for an item, `plan.evidenceForAcceptance` fails saying what to add.

### Factory checks: did the bot do only what it planned?

Checks for a code factory, where a planning bot names the files and a coding bot changes them. Each works on any repo: all it needs is git and, for the plan checks, a handoff that lists files. Every one compares with `base` (default `{repo.baseBranch}`; empty means the repo's default branch, through `origin/` when the remote has it), and every one judges only **what the work changed**, so existing debt in the repo doesn't fail it.

| Helper | Fails when | Params (defaults) |
|---|---|---|
| `git.changesMatchPlan` | A changed file isn't in the plan. A lockfile outside the plan passes only when `node.lockfileExplained` would. A Planner's `tests` entries count by the path their `test` text starts with (`"src/a.test.js: what it asserts"`) | `planKeys` (`files, newFiles, tests`), `alsoAllow`, `lockfiles` (`package-lock.json, npm-shrinkwrap.json, yarn.lock, pnpm-lock.yaml`), `pairedTests` (false: when on, a test named for a planned file may change too), `newBeside` (false: when on, a new file in a folder with a planned file may be added), `base` |
| `git.commitsScoped` | A commit (not just the total diff) touches files outside the plan, or its message doesn't mention the item. Merge commits are skipped | the same (with `pairedTests` and `newBeside`), plus `mentions` (`{item.id}`). `planKeys: ""` or `mentions: ""` turns that half off |
| `node.lockfileExplained` | The lockfile changed, but no dependency section (`dependencies`, `devDependencies`, `optionalDependencies`, `peerDependencies`) of `package.json` did. Changing only the root `version` fields (a release) is fine. `yarn.lock` and `pnpm-lock.yaml` need a dependency change for any change | `lockfile` (`package-lock.json`), `manifest` (the `package.json` next to it, plus any changed `package.json` below it, for workspaces), `base` |
| `git.sourceHasTests` | A changed source file has no changed test: its own (`paired`), or any (`any`). A pass names the changed files `exempt` left out | `sources` (`src/**` and `lib/**` JS/TS, not tests, stories or `.d.ts`), `tests`, `testPattern` (`<dir>/<name>.{test,spec}.*`, `<dir>/__tests__/<name>.*`, `{test,tests}/**/<name>.{test,spec}.*`, `{test,tests}/**/<name>.*`), `mode` (`paired`), `exempt` |
| `git.noNewMatches` | An **added** line matches a pattern. The diff-aware `files.noneMatch`: the 600 `console.log`s already there don't count, a new one does | `glob` (a list; `!glob` leaves out), `pattern`, `base` |
| `files.maxGrowth` | A changed file is new and over `maxLines`, crosses `maxLines`, or was already over it and grew by more than `maxAdded` | `glob` (JS/TS), `maxLines` (800), `maxAdded` (50), `exempt`, `base` |
| `git.validateLeavesTreeClean` | The tree isn't clean before validating, the command fails, or it leaves files changed (a formatter's `--write`, `npm install --save`) | `command` (`npm test`), `timeoutSec` (1800), `allowDirtyBefore` (false) |
| `node.testScriptIsReal` | The `test` script is missing, empty, a no-op (`exit 0`, `true`, `echo …`, npm's placeholder) or hides its failures (`… \|\| true`). With `run`, also when it reports fewer than `minTests` tests | `script` (`test`), `run` (false), `minTests` (1), `timeoutSec` (900) |
| `node.newTestsAreRun` | A **new** test file isn't named in a runner file, isn't matched by a glob written in one (`node --test 'test/*.test.js'`, brace globs such as `src/**/*.{test,spec}.js` included), and isn't in `autoGlobs` | `tests` (`**/*.{test,spec}.{js,cjs,mjs,jsx,ts,tsx}`), `runnerFiles` (`package.json`), `autoGlobs` (what the runner finds by itself, e.g. `src/**/*.test.js` for jest), `base` |

A coding bot's step might run them in this order:

```json
{
  "name": "The Coder did only what it planned",
  "steps": [
    { "use": "git.validateLeavesTreeClean", "with": { "command": "npm run ci" } },
    { "use": "git.changesMatchPlan", "with": { "alsoAllow": "CHANGELOG.md" } },
    { "use": "git.commitsScoped" },
    { "use": "git.noChangesTo", "with": { "globs": ".github/workflows/**, .dash/checks/**" }, "label": "Gates unchanged" },
    { "use": "git.sourceHasTests", "with": { "exempt": "**/index.js" } },
    { "use": "node.newTestsAreRun", "with": { "runnerFiles": "package.json, scripts/ci.sh" } },
    { "use": "git.noNewMatches", "with": { "glob": "src/**, !**/*.test.*", "pattern": "console\\.log\\(|\\b(TODO|FIXME)\\b" },
      "message": "Remove the console.log or TODO you added" },
    { "use": "files.maxGrowth" }
  ]
}
```

### Writing your own helper

Put a file in `.dash/checks/helpers/` in your repo. Build it only from `ctx` and `expect`, never from `fs`, `child_process` or `fetch` directly:

```js
// .dash/checks/helpers/changelog.js
const { defineHelper, expect, note } = require("@trops/dash-check");

module.exports = defineHelper({
  id: "team.changelogUpdated",        // "group.name"
  group: "Your helpers",
  label: "Changelog updated",
  description: "CHANGELOG.md changed on this branch",
  sentence: "{file} changed since {base}",
  params: {
    file: { type: "path", label: "Changelog", default: "CHANGELOG.md" },
    base: { type: "text", label: "Base branch", default: "{repo.baseBranch}" },
  },
  reads: ["git"],
  async run(ctx, { file, base }) {
    const ref = `origin/${base || (await ctx.git.defaultBranch()) || "main"}`;
    const changed = await ctx.git.changedFiles(ref);
    expect(changed, `files changed since ${ref}`).toContain(file, `${file} isn't updated: add a line for ${ctx.item.id || "this change"}`);
    note(`${file} is updated`);
  },
});
```

Param types are `text`, `number`, `boolean`, `select` (with `options`), `path`, `glob`, `regex` and `list`. Values are converted to the type before `run` gets them: a `list` given as `"a, b"` arrives as `["a", "b"]` (a glob's `{a,b}` stays whole: `"**/*.{js,ts}, !dist/**"` is two globs), and a `regex` arrives as a `RegExp`.

Then use it from code with `helper("team.changelogUpdated")(ctx, { … })`, or from a recipe with `{ "use": "team.changelogUpdated" }`. It also shows in `dash-check --list-helpers`.

**Sharing helpers in a package:** list them in its `package.json`:

```json
{ "name": "@acme/dash-checks", "dashCheck": { "helpers": ["./helpers/changelog.js"] } }
```

Any repo that has the package in `dependencies` or `devDependencies` picks them up. If a helper file won't load, `--list-helpers` reports its error, and the other helpers still load.

### Layer 2: recipes (`@trops/dash-check/recipe`)

A recipe is a check as JSON. It holds no code, so it's safe to store on a bot, share and edit in a UI. Save it as `.dash/checks/<name>.check.json`:

```json
{
  "name": "The work is ready for review",
  "steps": [
    { "use": "git.committedSince", "with": { "base": "{repo.baseBranch}", "min": 1 } },
    { "use": "node.testsPass", "with": { "command": "npm test" } },
    { "use": "files.noneMatch", "with": { "glob": "src/**/*.js", "pattern": "console\\.log" },
      "message": "Remove console.log from src" },
    { "expect": "handoff.files", "matcher": "toHaveLengthAtLeast", "args": [1],
      "message": "The handoff lists no changed files" }
  ]
}
```

- `use` names a helper, and `with` holds its params.
- `expect` names a value by path (`handoff.files`, `item.id`, `env.DASH_BRANCH`, `repo.baseBranch`). Add a `matcher`, its `args`, and `"not": true` to expect the opposite.
- `when` skips the step unless a value is truthy: a path (`"handoff.prUrl"`) or a placeholder (`"{mergeWhenGreen}"`). A `!` in front turns it around.
- `message` replaces the step's failure text.
- `label` renames the row.

A recipe can also have a `description`, `"version": 1` and a `$schema`. Its JSON Schema is `@trops/dash-check/recipe/schema.json`.

```js
const { validateRecipe, runRecipe, recipeToCode, explain, schema } = require("@trops/dash-check/recipe");

validateRecipe(recipe);           // { valid, errors: [{ path: "steps[1].with.min", message }] }
await runRecipe(recipe, input, { cwd, only: [0, 2] });
                                  // { pass, reason, checks, steps: [{ index, label, sentence, pass, reason, failures }] }
recipeToCode(recipe);             // the same check as a .check.js file
explain(recipe);                  // ["Work is committed: at least 1 commit(s) past {repo.baseBranch}, …", …]
```

`recipeToCode` gives a file that produces the same result as the recipe. The tests check this.

## Helper reference

Every helper in `@trops/dash-check/helpers`, from `dash-check --list-helpers --json`. In a recipe, a step is `{ "use": "<id>", "with": { …params } }`; in code, `await <group>.<name>(ctx, { …params })`. Every helper also takes `message`, which replaces its failure text.

- A param with no default is optional unless it says *required*.
- A `list` takes `"a, b"` or `["a", "b"]`. A glob's `{a,b}` stays whole.
- `{placeholders}` are filled from the job: `{repo.baseBranch}` from the picked row, `{item.id}` from the work item, `{workRoot}` (any name) from the team's settings, `{workspace.branch}` from the job's workspace. A placeholder with no value counts as empty, so `base` falls back to the repo's default branch.
- `tracker.*` call `ctx.tool`, which only Dash answers.

### handoff

| Helper | Checks | Params (default) | Example step |
|---|---|---|---|
| `handoff.has` | The bot's handoff includes these, not empty | `keys` list (required) | `{"use":"handoff.has","with":{"keys":"prUrl, plan.cause"}}` |
| `handoff.status` | The handoff's status (ok, none, ask or split) | `is` select (`ok`): `ok` or `none` or `ask` or `split` | `{"use":"handoff.status","with":{"is":"ok"}}` |
| `handoff.eachHas` | Every entry of a handoff list has these, not empty | `list` text (required); `keys` list (required) | `{"use":"handoff.eachHas","with":{"list":"tests","keys":"acceptance, file"}}` |

### plan

| Helper | Checks | Params (default) | Example step |
|---|---|---|---|
| `plan.hasSections` | The handoff's plan has each section, not empty | `key` text (`plan`); `sections` list (`cause, fix, test`) | `{"use":"plan.hasSections","with":{"sections":"cause, fix, test"}}` |
| `plan.acceptanceEachHasTest` | Plan: every item is tested | `acceptance` text (`acceptance`); `tests` text (`tests`); `field` text (`test`); `when` list | `{"use":"plan.acceptanceEachHasTest"}` |
| `plan.evidenceForAcceptance` | Plan: it searched for finished work, and for each acceptance item says what it read and why it's still missing | `key` text (`notYetDone`); `acceptanceKey` text (`acceptance`); `requireSearch` boolean (`true`); `when` list (`ok`) | `{"use":"plan.evidenceForAcceptance"}` |
| `plan.noOpenDecisions` | Plan: it lists the decisions still open, and there are none | `key` text (`openDecisions`); `when` list (`ok`) | `{"use":"plan.noOpenDecisions","with":{"when":"ok, split"}}` |
| `plan.testsBesideSources` | Plan: every source file it changes that already has a test next to it lists that test too, so the Coder may update it | `planKeys` list (`files, newFiles, tests`); `when` list (`ok`) | `{"use":"plan.testsBesideSources"}` |

### git

| Helper | Checks | Params (default) | Example step |
|---|---|---|---|
| `git.onBranch` | The workspace is on workspace.branch | `branch` text (`{workspace.branch}`) | `{"use":"git.onBranch"}` |
| `git.committedSince` | Commits past the base, nothing uncommitted | `base` text (`{repo.baseBranch}`); `min` number (`1`) | `{"use":"git.committedSince","with":{"base":"{repo.baseBranch}","min":1}}` |
| `git.clean` | No staged, unstaged or untracked changes | none | `{"use":"git.clean"}` |
| `git.changedOnly` | Changed files match globs | `globs` list (required); `base` text (`{repo.baseBranch}`) | `{"use":"git.changedOnly","with":{"globs":"src/**, test/**"}}` |
| `git.noChangesTo` | No changed file matches the globs | `globs` list (required); `base` text (`{repo.baseBranch}`) | `{"use":"git.noChangesTo","with":{"globs":".github/workflows/**, .dash/checks/**"}}` |
| `git.changesMatchPlan` | Every changed file is named in the handoff's plan | `base` text (`{repo.baseBranch}`); `planKeys` list (`files, newFiles, tests`); `alsoAllow` list; `lockfiles` list (`package-lock.json, npm-shrinkwrap.json, yarn.lock, pnpm-lock.yaml`); `pairedTests` boolean (`false`); `newBeside` boolean (`false`) | `{"use":"git.changesMatchPlan","with":{"alsoAllow":"CHANGELOG.md"}}` |
| `git.commitsScoped` | Every commit touches only planned files and names the item | `base` text (`{repo.baseBranch}`); `planKeys` list (`files, newFiles, tests`); `alsoAllow` list; `lockfiles` list (`package-lock.json, npm-shrinkwrap.json, yarn.lock, pnpm-lock.yaml`); `pairedTests` boolean (`false`); `newBeside` boolean (`false`); `mentions` text (`{item.id}`) | `{"use":"git.commitsScoped","with":{"mentions":"{item.id}"}}` |
| `git.sourceHasTests` | Each changed source file has a changed test (paired by name, or any) | `sources` list (`src/**/*.{js,jsx,ts,tsx,mjs,cjs}, lib/**/*.{js,jsx,ts,tsx,mjs,cjs}, !**/*.{test,spec}.*, !**/__tests__/**, !**/*.stories.*, !**/*.d.ts`); `tests` list (`**/*.{test,spec}.*, **/__tests__/**, test/**, tests/**`); `testPattern` list (`<dir>/<name>.{test,spec}.*, <dir>/__tests__/<name>.*, {test,tests}/**/<name>.{test,spec}.*, {test,tests}/**/<name>.*`); `mode` select (`paired`): `paired` or `any`; `exempt` list; `base` text (`{repo.baseBranch}`) | `{"use":"git.sourceHasTests","with":{"mode":"paired","exempt":"**/index.js"}}` |
| `git.noNewMatches` | e.g. no new TODO or console.log; lines already there don't count | `glob` list (required); `pattern` regex (required); `base` text (`{repo.baseBranch}`) | `{"use":"git.noNewMatches","with":{"glob":"src/**, !**/*.test.*","pattern":"console\\.log\\("}}` |
| `git.validateLeavesTreeClean` | Running the validate command leaves no file changed (no formatter --write, no npm install --save) | `command` text (`npm test`); `timeoutSec` number (`1800`); `allowDirtyBefore` boolean (`false`) | `{"use":"git.validateLeavesTreeClean","with":{"command":"npm run ci"}}` |

### files

| Helper | Checks | Params (default) | Example step |
|---|---|---|---|
| `files.exist` | Paths in the workspace | `paths` list (required) | `{"use":"files.exist","with":{"paths":"README.md, src/index.js"}}` |
| `files.contain` | A file has some text in it | `path` path (required); `text` text (required) | `{"use":"files.contain","with":{"path":"CHANGELOG.md","text":"{item.id}"}}` |
| `files.noneMatch` | e.g. no console.log in src | `glob` glob (required); `pattern` regex (required) | `{"use":"files.noneMatch","with":{"glob":"src/**/*.js","pattern":"debugger"}}` |
| `files.maxGrowth` | A changed file stays under a size, and a big file doesn't grow much | `glob` list (`**/*.{js,jsx,ts,tsx,mjs,cjs}`); `maxLines` number (`800`); `maxAdded` number (`50`); `exempt` list; `base` text (`{repo.baseBranch}`) | `{"use":"files.maxGrowth","with":{"maxLines":800,"maxAdded":50}}` |

### commands

| Helper | Checks | Params (default) | Example step |
|---|---|---|---|
| `commands.passes` | Exit 0 | `command` text (required); `timeoutSec` number (`120`) | `{"use":"commands.passes","with":{"command":"npm run build","timeoutSec":300}}` |
| `commands.outputMatches` | Its output matches a pattern | `command` text (required); `pattern` regex (required); `timeoutSec` number (`120`) | `{"use":"commands.outputMatches","with":{"command":"node --version","pattern":"^v(18\|20\|22)\\."}}` |

### node

| Helper | Checks | Params (default) | Example step |
|---|---|---|---|
| `node.testsPass` | npm test, or a command | `command` text (`npm test`); `timeoutSec` number (`900`) | `{"use":"node.testsPass","with":{"command":"npm test"}}` |
| `node.lintPasses` | npm run lint, or a command | `command` text (`npm run lint`); `timeoutSec` number (`300`) | `{"use":"node.lintPasses"}` |
| `node.noNewDependencies` | package.json adds none since the base | `base` text (`{repo.baseBranch}`); `allow` list | `{"use":"node.noNewDependencies","with":{"allow":"@trops/dash-check"}}` |
| `node.lockfileExplained` | The lockfile changed only with a dependency (or only its version) | `base` text (`{repo.baseBranch}`); `lockfile` path (`package-lock.json`); `manifest` path | `{"use":"node.lockfileExplained"}` |
| `node.testScriptIsReal` | package.json's test script isn't a no-op, and can run tests | `script` text (`test`); `run` boolean (`false`); `minTests` number (`1`); `timeoutSec` number (`900`) | `{"use":"node.testScriptIsReal","with":{"run":true,"minTests":1}}` |
| `node.newTestsAreRun` | Every new test file is picked up by a test runner | `base` text (`{repo.baseBranch}`); `tests` list (`**/*.{test,spec}.{js,cjs,mjs,jsx,ts,tsx}`); `runnerFiles` list (`package.json`); `autoGlobs` list | `{"use":"node.newTestsAreRun","with":{"runnerFiles":"package.json, scripts/ci.sh","autoGlobs":"src/**/*.test.js"}}` |

### github

| Helper | Checks | Params (default) | Example step |
|---|---|---|---|
| `github.prOpen` | The handoff's PR is open on GitHub | `prKey` text (`prUrl`) | `{"use":"github.prOpen"}` |
| `github.upToDate` | Its branch has every commit of the base branch (put it before merging). A PR that fell behind fails with how far, so the bot updates the branch | `prKey` text (`prUrl`) | `{"use":"github.upToDate"}` |
| `github.ciPassed` | Waits, with a deadline | `prKey` text (`prUrl`); `timeoutSec` number (`1200`); `noChecksAfterSec` number (`180`); `ifNoChecks` select (`fail`): `fail` or `pass` | `{"use":"github.ciPassed","with":{"timeoutSec":1200,"ifNoChecks":"fail"}}` |

### tracker

| Helper | Checks | Params (default) | Example step |
|---|---|---|---|
| `tracker.ticketExists` | The work item is in the tracker | `provider` text (`jira`); `tool` text (`getJiraIssue`); `idArg` text (`issueIdOrKey`); `id` text (`{item.id}`) | `{"use":"tracker.ticketExists"}` |
| `tracker.ticketHasLabel` | The work item carries a label | `label` text (required); `provider` text (`jira`); `tool` text (`getJiraIssue`); `idArg` text (`issueIdOrKey`); `id` text (`{item.id}`) | `{"use":"tracker.ticketHasLabel","with":{"label":"factory"}}` |
| `tracker.sinceFiled` | Plan: every related ticket (same parent, or linked) finished after this one was filed is in the handoff, saying whether it changes the plan | `key` text (`sinceFiled`); `when` list (`ok`); `provider` text (`jira`); `tool` text (`getJiraIssue`); `idArg` text (`issueIdOrKey`); `id` text (`{item.id}`); `searchTool` text (`searchJiraIssuesUsingJql`); `cloudId` text; `jql` text | `{"use":"tracker.sinceFiled","with":{"cloudId":"<site id>"}}` |

## The CLI

| Command | What it does |
|---|---|
| `dash-check` | Runs every `.check.js` and `.check.json` in `.dash/checks/`, plus plain executables and check folders (a `check.json` naming the file to `run`), the way Dash does |
| `dash-check <name> --input sample.json` | Runs one check. With no `--input`, `<name>.sample.json` next to it is used |
| `dash-check --watch` | Reruns on every change |
| `dash-check --ci [a,b]` | Prints a Jest-like report of every check, or of these. A missing check counts as a failure |
| `dash-check --json` | Gives the results as JSON |
| `dash-check --list` | Lists the checks |
| `dash-check --list-programs [--json]` | What a model-free bot can run, each with its plain-language explanation |
| `dash-check --list-helpers [--json] [--input f]` | Every helper and matcher with its metadata. With `--input`, it also lists the value paths in that sample |
| `dash-check --explain <file>` | Prints a recipe as sentences, or a code file's check names |
| `dash-check new <name> [--recipe]` | Scaffolds a check and its sample input |
| `dash-check repo [--baseline] [--slice a.js,b.js] [--names fn] [--cache dir] [--json]` | The [Repo Check](#the-repo-check): what the repo has, what the factory may do in it, its health, and the map around some files. Exit 1 when a capability dropped since the last check (with `--cache`) |

Options: `--cwd <dir>`, `--timeout <sec>` (for each `.check.js` or executable; 2 minutes by default), and `--no-color`.

**Exit codes:** 0 when everything passed (or there are no checks to run), 1 when a check failed, and 2 for bad arguments or a missing check. With `--ci` or `--json`, a missing check is a failure (1).

A check gets the same contract as in Dash:

- `cwd` is the repo;
- the input is JSON in `$DASH_INPUT` and on stdin;
- the environment has `DASH_ITEM_*`, `DASH_WORKSPACE`, `DASH_BRANCH` and `DASH_STEP`.

A `.check.js` file runs in its own `node`. A `.check.json` recipe runs in the CLI. Any other file in `.dash/checks/` runs by its `#!` line, or else by its extension: `.js` with node, `.sh` with bash, `.py` with python3, and anything else with sh.

A `.check.js` file also runs by itself, `node .dash/checks/validate.check.js`, the way Dash runs a repo check.

**In CI**, add a step:

```yaml
- run: npx dash-check --ci
```

## The Repo Check

`require("@trops/dash-check/repo")` reads a repo from its files, with no AI and no network. Dash's factory runs it before every job; it also runs with `dash-check repo`.

| Part | What it gives |
|---|---|
| **Profile** (`profileRepo`) | Language and package manager. Test runners (Jest, Vitest, Mocha, `node --test`) and **how to run one test file** (`runOneFor`). Where tests live. Lint, format, typecheck, build and CI scripts, and whether the `test` script really runs tests. UI tooling (React, Storybook, screenshot runners). CLAUDE.md, AGENTS.md and CI workflows |
| **Capability** | A level the factory acts on. 0: no tests. 1: tests, no ESLint. 2: tests and ESLint. 3: those plus Storybook with a screenshot runner. Each comes with the plain reasons |
| **Map** (`mapRepo`) | For JS/TS: what each file defines (its exports) and imports, who imports it, **sibling modules** that do the same kind of thing (same folder, same name ending: every `*View.js`), and which of them the repo has changed most lately (git activity in the 180 days before HEAD) |
| **Slice** (`sliceFor`, `renderSlice`) | The part of the map a ticket needs, from the files and names it cites: each file's exports, imports, importers, tests and siblings, plus where each name is defined. `renderSlice` gives it as plain text for a bot |
| **Health** | Source files over the line limit (800 by default), lint problems switched off in `eslint-suppressions.json`, and groups of three or more sibling modules |
| **Baseline** (`baseline: true`) | Runs the repo's tests once (`npm test`, or `npm run ci` when `test` only pretends) and records whether they pass. A fresh copy's dependencies are installed first from its lockfile (`npm ci`, `yarn`/`pnpm`/`bun install --frozen-lockfile`). A tool the shell can't find (exit 127) or an install that fails is `ran: false` with why, never "the tests fail"; such a result isn't reused from the cache. `twice: true` also finds flaky runs |
| **Fingerprint and cache** (`cacheDir`) | Everything above depends only on HEAD, the config and lock files and the list of source and test files. With `cacheDir` (a folder outside the repo), an unchanged fingerprint reuses the last result, so the tests aren't rerun. Each new result is compared with the last: a capability that **dropped** (tests deleted, test script emptied, base suite now failing) is listed in `changes.dropped`, one that rose in `changes.rose` |

```js
const { createContext } = require("@trops/dash-check");
const { repoCheck, sliceFor, renderSlice } = require("@trops/dash-check/repo");

const r = await repoCheck(createContext({}, { cwd: "/path/to/repo" }), { cacheDir: "/path/outside/the/repo", baseline: true });
r.profile.capability; // { level, says, why, tests, lint, visual }
console.log(renderSlice(sliceFor(r.map, { files: ["src/Jobs/JobsPanel.js"], names: ["liveChecks"] })));
```

Nothing is written to the repo. Languages other than JS/TS are detected but not mapped yet: their map is empty rather than wrong.

## Programs: bots that run code instead of an AI

A Dash bot set to **"None — run a program instead of an AI"** runs one of these instead of a model. It gets the job it was handed: the item, the workspace, the picked rows, and the bot before's handoff, through `ctx`. It says what it's doing as it goes, and ends with a handoff for the next bot, or stops the job with one plain sentence.

| Program | What it's for |
|---|---|
| **Repo Check** (`repo-check`) | Makes sure each repo can still be tested before any work starts. It runs the [Repo Check](#the-repo-check) on each of the team's repo copies (`{workRoot}/_repos/<repo>`). For the ticket's repo it also runs the tests (cached). It hands on everything it was handed, plus `repoCheck: { picked, repos }`. It stops the job when the ticket's repo is below the team's level, got worse since the last check (its tests are gone, say), already fails its tests on the main branch, or has tests that can't run here (a missing tool, a failed install) |

Every program explains itself, because a user picks it from a list. `defineProgram` refuses one that is missing any of these:
- `label`;
- `summary`: one sentence;
- `does`;
- `needs`;
- `handsOn`;
- `stopsWhen`;
- a label and a description for each setting.

`dash-check --list-programs --json` gives them all.

```js
const { defineProgram, registerProgram, runProgram, answerOf } = require("@trops/dash-check/programs");

const r = await runProgram("repo-check", ctx, { root: "/path/to/_repos" }, { say: console.log });
// { status: "ok", text, summary, handoff } or { status: "stopped", text, reason }
answerOf(r); // its lines, then the handoff as a ```json block: a bot's answer
```

## Use in Dash

- **A repo check.** Commit `.dash/checks/<name>.check.js` (or `.check.json`) in a PR. A bot step `{ "kind": "repo", "name": "<name>" }` runs it from the repo's **base branch**, so a bot working on a branch can't change the check that judges it.
- **One helper on a bot.** A step `{ "kind": "helper", "use": "git.changesMatchPlan", "with": { … }, "handoffFrom": "handed" }` runs one helper with no file. `handoffFrom: "handed"` reads the handoff the bot was handed (a Coder's check reads the Planner's plan). Dash's check editor offers the factory checks, a few plan and tracker checks, and `github.upToDate`; any other built-in helper works too. A repo's own helpers need a repo check. Several helpers on a bot: `{ "kind": "recipe", "recipe": { … } }`.
- **What the check sees.** Dash passes the job's item, workspace, picked rows and settings in the input. Those are `ctx.item`, `ctx.workspace`, `ctx.picks`, `ctx.row` and `ctx.settings`.
- **The job's ledger.** `ctx.job` is everything the job's bots did so far, one entry per bot (`entries`: `botId`, `botName`, `status`, `summary`, its whole `handoff`). `ctx.job.from("Triage")` is one bot's entry, by name or id; `ctx.job.latest("plan")` is the newest `plan` in the job, whichever bot wrote it, so a check or program keeps working when a team renames or swaps a bot.
- **`ctx.tool`.** Dash answers `ctx.tool` through `DASH_TOOL_SOCKET`, a local socket that takes one JSON line `{ "id", "provider", "tool", "args" }` and answers `{ "id", "result" }` or `{ "id", "error" }`.
- **Listing helpers.** Dash's `list_check_helpers` tool gives its bots every helper and matcher with the same metadata as `--list-helpers --json`. Given a repo's folder, it adds that repo's own helpers, read from its base branch.
- **By hand, Dash's way.** `npx -p @trops/dash-core dash-check <name> --base` runs the base branch's copy of a check, as Dash does. Its other commands are this CLI's.

## Examples

[`examples/`](examples) holds the Code Factory's checks, written with dash-check. Each has a `.sample.json` that passes and a `.bad.json` that fails. The ones that look at a repo say in `_about` what the repo looks like (the tests build it):

| Example | Proves | Reads |
|---|---|---|
| `ticket-has-acceptance` | The ticket has acceptance items | handoff |
| `plan-complete` | The plan has a cause, fix and test, and picks a known repo | handoff, picks, settings |
| `on-branch` | The workspace is on the job's branch, fresh from the base | git, workspace, row |
| `setup` | `npm ci` passes | run |
| `every-acceptance-has-a-test` | Every acceptance item has a test; the plan names real files | handoff, workspace |
| `validate` | Lint and tests pass, reported apart | run |
| `work-committed` | The work is committed, and the commit names the item | git, item |
| `changes-match-plan` | Only the planned files changed; a lockfile only with `node.lockfileExplained` | git, fs, handoff, row |
| `pr-ci` | The PR's CI passed (no CI is a failure) | github |
| `merge-outcome` | The PR was merged only when allowed | github, settings |
| `workspace-cleaned` | The job's folder is gone | workspace |
| `jira-comment-from-job` | The ticket got this job's comment | tool, job |
| `ready-for-review.check.json` | A recipe that mixes helpers and `expect`: committed, tests pass, no console.log, files listed | git, run, fs, handoff |
| `plan-scope.check.json` | `git.changesMatchPlan` | git, fs, handoff |
| `commits-scoped.check.json` | `git.commitsScoped` | git, handoff, item |
| `lockfile-explained.check.json` | `node.lockfileExplained` | git, fs |
| `source-has-tests.check.json` | `git.sourceHasTests`, its mode a team setting | git, fs, settings |
| `no-new-debt.check.json` | `git.noNewMatches`: no new console.log, TODO or eslint-disable | git |
| `max-growth.check.json` | `files.maxGrowth` | git, fs |
| `validate-leaves-tree-clean.check.json` | `git.validateLeavesTreeClean` | git, run |
| `test-script-is-real.check.json` | `node.testScriptIsReal` | fs, run |
| `new-tests-are-run.check.json` | `node.newTestsAreRun` | git, fs, settings |
| `helpers/changelog.js` | A team's own helper | git |

## Contributing and releases

`npm test` runs the whole suite (`node --test`), and CI runs it on Node 18, 20 and 22. [CLAUDE.md](CLAUDE.md) covers the layout, how to add a helper and the rules.

A release is a tag. Bump `version` in `package.json` in a PR to `main`, merge it, then push the tag `v<version>` on the merge commit. The publish workflow runs the tests, checks that the tag matches `package.json`, and publishes to npm.

## License

MIT © trops
