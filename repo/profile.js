/**
 * profile.js: what a repo has, read from its files (no AI, no network):
 * stack, test runners and how to run one test file, where its tests live,
 * its scripts, lint, UI tooling, docs and CI, and from those a capability
 * level that says what the factory may do in it.
 */
"use strict";

const TEST_FILE = /(^|\/)(__tests__\/.*|[^/]*\.(test|spec)\.[cm]?[jt]sx?)$/;
const SOURCE_FILE = /\.[cm]?[jt]sx?$/;
const SKIP = /(^|\/)(node_modules|dist|build|coverage|\.next|out|vendor)\//;

const LOCKFILES = [
  ["package-lock.json", "npm"],
  ["npm-shrinkwrap.json", "npm"],
  ["yarn.lock", "yarn"],
  ["pnpm-lock.yaml", "pnpm"],
  ["bun.lockb", "bun"],
];

// How each runner runs one test file ({file} is filled in).
const RUNNERS = {
  jest: { label: "Jest", runOne: "npx jest --watchAll=false {file}", configs: /^jest\.config\.[cm]?[jt]s$/ },
  vitest: { label: "Vitest", runOne: "npx vitest run {file}", configs: /^vitest\.config\.[cm]?[jt]s$/ },
  mocha: { label: "Mocha", runOne: "npx mocha {file}", configs: /^\.mocharc(\.[a-z]+)?$/ },
  "node:test": { label: "node --test", runOne: "node --test {file}", configs: null },
};

const isTestFile = (f) => TEST_FILE.test(f) && !SKIP.test(f);
const isSourceFile = (f) => SOURCE_FILE.test(f) && !SKIP.test(f) && !/\.d\.ts$/.test(f) && !/\.min\.js$/.test(f);

/** A package.json script that only pretends to test ("exit 0", "echo …"). */
function fakeScript(cmd) {
  const c = String(cmd || "").trim();
  return !c || /^(exit\s+0|true|echo\b[^&|;]*)$/.test(c) || /no test specified/.test(c);
}

function topFolders(files, n = 5) {
  const counts = {};
  for (const f of files) {
    const top = f.includes("/") ? f.split("/")[0] : ".";
    counts[top] = (counts[top] || 0) + 1;
  }
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([folder, count]) => ({ folder, count }));
}

/** Uses node:test? Read from the file's own imports. */
const usesNodeTest = (text) => /(?:require\(\s*|from\s+)["']node:test["']/.test(text);

/**
 * The repo's profile. `files` is the tracked file list (ctx.git.trackedFiles());
 * text is read with ctx.fs.
 */
async function profileRepo(ctx, { files } = {}) {
  const all = files || (await ctx.git.trackedFiles());
  const has = (p) => all.includes(p);
  const top = all.filter((f) => !f.includes("/"));
  const pkg = has("package.json") ? await ctx.fs.readJson("package.json").catch(() => null) : null;
  const deps = { ...((pkg && pkg.dependencies) || {}), ...((pkg && pkg.devDependencies) || {}) };
  const scripts = (pkg && pkg.scripts) || {};
  const dep = (name) => Object.prototype.hasOwnProperty.call(deps, name);

  // Stack.
  const languages = [];
  if (pkg) {
    const ts = all.filter((f) => /\.tsx?$/.test(f) && !/\.d\.ts$/.test(f) && !SKIP.test(f)).length;
    const js = all.filter((f) => /\.[cm]?jsx?$/.test(f) && !SKIP.test(f)).length;
    languages.push(ts > js ? "typescript" : "javascript");
  }
  if (has("pyproject.toml") || has("requirements.txt") || has("setup.py")) languages.push("python");
  if (has("go.mod")) languages.push("go");
  if (has("Cargo.toml")) languages.push("rust");
  const lock = LOCKFILES.find(([f]) => has(f));
  const packageManager = lock ? lock[1] : pkg ? "npm" : null;

  // Tests and runners.
  const testFiles = all.filter(isTestFile);
  const runners = [];
  const addRunner = (id, why) => {
    if (!runners.some((r) => r.id === id)) runners.push({ id, label: RUNNERS[id].label, runOne: RUNNERS[id].runOne, why });
  };
  for (const id of ["jest", "vitest", "mocha"]) {
    const cfg = top.find((f) => RUNNERS[id].configs.test(f));
    if (dep(id)) addRunner(id, `${id} is in package.json`);
    else if (cfg) addRunner(id, `${cfg} is there`);
    else if (id === "jest" && pkg && pkg.jest) addRunner(id, 'package.json has a "jest" section');
  }
  // node:test: in a script, or imported by the test files (sampled).
  let nodeTestFiles = 0;
  for (const f of testFiles.slice(0, 400)) {
    const text = await ctx.fs.read(f).catch(() => "");
    if (usesNodeTest(text)) nodeTestFiles++;
  }
  if (Object.values(scripts).some((s) => /node\s+(--[a-z-]+\s+)*--test\b/.test(String(s)))) addRunner("node:test", "a script runs node --test");
  else if (nodeTestFiles) addRunner("node:test", `${nodeTestFiles} test file(s) import node:test`);

  const testScript = scripts.test || null;
  const testScriptReal = !!testScript && !fakeScript(testScript);

  // Lint, format, typecheck, build.
  const eslintConfig = top.find((f) => /^(eslint\.config\.[cm]?[jt]s|\.eslintrc(\.[a-z]+)?)$/.test(f));
  const lint = {
    eslint: !!eslintConfig || dep("eslint"),
    config: eslintConfig || null,
    prettier: dep("prettier") || top.some((f) => /^\.prettierrc/.test(f)),
    script: scripts.lint || null,
    suppressions: has("eslint-suppressions.json") ? "eslint-suppressions.json" : null,
  };
  const pick = (re) => {
    const k = Object.keys(scripts).find((s) => re.test(s));
    return k ? { name: k, command: scripts[k] } : null;
  };

  // UI.
  const storybook = all.some((f) => f.startsWith(".storybook/")) || Object.keys(deps).some((d) => d.startsWith("@storybook/"));
  const screenshots =
    dep("@storybook/test-runner") ||
    dep("chromatic") ||
    dep("@playwright/test") ||
    Object.values(scripts).some((s) => /screenshot|chromatic|loki|backstop/i.test(String(s)));
  const ui = { react: dep("react"), storybook, screenshots, stories: all.filter((f) => /\.stories\.[cm]?[jt]sx?$/.test(f)).length };

  const docs = ["CLAUDE.md", "AGENTS.md", ".github/copilot-instructions.md"].filter(has);
  const ci = all.filter((f) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f));

  // Capability: what the factory may do here.
  const tests = testFiles.length > 0 && runners.length > 0;
  const lintable = lint.eslint;
  const visual = tests && ui.storybook && screenshots;
  const why = [];
  if (!testFiles.length) why.push("the repo has no test files");
  else if (!runners.length) why.push(`it has ${testFiles.length} test files but no test runner Dash knows (jest, vitest, mocha, node --test)`);
  if (tests && !testScriptReal) why.push(`package.json's test script ${testScript ? `("${testScript}") doesn't run tests` : "is missing"}; the CI script may still run them`);
  if (!lintable) why.push("it has no ESLint setup");
  if (ui.react && !visual) why.push("UI changes can't be checked by screenshots here, so they need a person to look");
  const level = !tests ? 0 : !lintable ? 1 : visual ? 3 : 2;
  const LEVELS = [
    "No tests: the factory won't take code tickets on its own; it can open a PR that adds a test runner and a first test",
    "Tests, no lint: behaviour tickets need a test that fails before the fix; style rules come from Dash's own lint on changed lines",
    "Tests and lint: full checks",
    "Tests, lint and screenshots: full checks, and visual changes get a screenshot check",
  ];

  return {
    languages,
    packageManager,
    scripts: {
      test: testScript,
      testScriptReal,
      lint: lint.script,
      format: (pick(/^(format|prettier)(:|$)/) || {}).command || null,
      typecheck: (pick(/^(typecheck|type-check|tsc|types)(:|$)/) || {}).command || null,
      build: scripts.build || null,
      ci: scripts.ci || null,
    },
    tests: {
      count: testFiles.length,
      folders: topFolders(testFiles),
      colocated: testFiles.filter((f) => {
        const dir = f.includes("/") ? f.slice(0, f.lastIndexOf("/") + 1) : "";
        const base = f.slice(dir.length).replace(/\.(test|spec)\.[cm]?[jt]sx?$/, "");
        return all.some((s) => s !== f && s.startsWith(dir) && new RegExp(`^${dir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.[cm]?[jt]sx?$`).test(s));
      }).length,
      nodeTestFiles,
    },
    runners,
    lint,
    ui,
    docs,
    ci,
    capability: { tests, lint: lintable, visual, level, says: LEVELS[level], why },
  };
}

/** The command to run one test file, picked by what the file imports. */
function runOneFor(profile, file, text = "") {
  const runners = (profile && profile.runners) || [];
  const node = runners.find((r) => r.id === "node:test");
  const other = runners.find((r) => r.id !== "node:test");
  const r = usesNodeTest(text) && node ? node : other || node;
  return r ? r.runOne.replace("{file}", file) : null;
}

module.exports = { profileRepo, runOneFor, isTestFile, isSourceFile, fakeScript, RUNNERS };
