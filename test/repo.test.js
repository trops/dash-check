"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { makeRepo, tmpdir, cleanup } = require("./_util");
const { createContext } = require("..");
const repo = require("../repo");
const { main } = require("../cli");

test.after(cleanup);

const ctxIn = (dir) => createContext({}, { cwd: dir });
const pkg = (extra = {}) => JSON.stringify({ name: "x", version: "1.0.0", ...extra }, null, 2);

test("a repo with no tests is level 0 and says why", async () => {
  const r = makeRepo({ "package.json": pkg({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }), "src/a.js": "module.exports = { a: 1 };\n" });
  const out = await repo.repoCheck(ctxIn(r.dir));
  const c = out.profile.capability;
  assert.equal(c.level, 0);
  assert.equal(c.tests, false);
  assert.ok(c.why.includes("the repo has no test files"));
  assert.equal(out.profile.scripts.testScriptReal, false);
});

test("Jest alone is level 1, with how to run one test file", async () => {
  const r = makeRepo({
    "package.json": pkg({ scripts: { test: "jest" }, devDependencies: { jest: "^29.0.0" } }),
    "src/sum.js": "export function sum(a, b) { return a + b; }\n",
    "src/sum.test.js": 'import { sum } from "./sum";\ntest("sum", () => expect(sum(1, 2)).toBe(3));\n',
  });
  const p = (await repo.repoCheck(ctxIn(r.dir))).profile;
  assert.equal(p.capability.level, 1);
  assert.deepEqual(p.runners.map((x) => x.id), ["jest"]);
  assert.equal(repo.runOneFor(p, "src/sum.test.js"), "npx jest --watchAll=false src/sum.test.js");
  assert.equal(p.tests.count, 1);
  assert.equal(p.tests.colocated, 1);
  assert.equal(p.scripts.testScriptReal, true);
  assert.ok(p.capability.why.includes("it has no ESLint setup"));
});

test("Jest and ESLint are level 2; node:test files run with node --test", async () => {
  const r = makeRepo({
    "package.json": pkg({ scripts: { test: "jest", lint: "eslint ." }, devDependencies: { jest: "^29.0.0", eslint: "^9.0.0" } }),
    "eslint.config.mjs": "export default [];\n",
    "src/a.js": "module.exports = { a: 1 };\n",
    "src/a.test.js": "test('a', () => {});\n",
    "electron/b.test.js": 'const test = require("node:test");\ntest("b", () => {});\n',
  });
  const p = (await repo.repoCheck(ctxIn(r.dir))).profile;
  assert.equal(p.capability.level, 2);
  assert.deepEqual(p.runners.map((x) => x.id).sort(), ["jest", "node:test"]);
  assert.equal(repo.runOneFor(p, "electron/b.test.js", 'require("node:test")'), "node --test electron/b.test.js");
  assert.equal(repo.runOneFor(p, "src/a.test.js", "test()"), "npx jest --watchAll=false src/a.test.js");
  assert.equal(p.lint.config, "eslint.config.mjs");
});

test("Storybook with a screenshot runner is level 3 (visual checks)", async () => {
  const r = makeRepo({
    "package.json": pkg({ scripts: { test: "vitest run" }, dependencies: { react: "^18.0.0" }, devDependencies: { vitest: "^1.0.0", eslint: "^9.0.0", "@storybook/react": "^8.0.0", "@storybook/test-runner": "^0.19.0" } }),
    ".storybook/main.js": "module.exports = {};\n",
    "src/Button.js": "export const Button = () => null;\n",
    "src/Button.stories.js": "export default {};\n",
    "src/Button.test.js": "test('b', () => {});\n",
  });
  const p = (await repo.repoCheck(ctxIn(r.dir))).profile;
  assert.equal(p.capability.level, 3);
  assert.equal(p.capability.visual, true);
  assert.equal(p.ui.stories, 1);
  assert.deepEqual(p.runners.map((x) => x.id), ["vitest"]);
});

test("a test script that only pretends (exit 0) is called out", async () => {
  assert.equal(repo.profileRepo && require("../repo/profile").fakeScript("exit 0"), true);
  assert.equal(require("../repo/profile").fakeScript("echo ok"), true);
  assert.equal(require("../repo/profile").fakeScript("jest --ci"), false);
});

test("tests deleted after a good check: the next check says the capability dropped", async () => {
  const cache = tmpdir("dash-check-cache-");
  const r = makeRepo({
    "package.json": pkg({ scripts: { test: "jest" }, devDependencies: { jest: "^29.0.0" } }),
    "src/a.js": "module.exports = { a: 1 };\n",
    "src/a.test.js": "test('a', () => {});\n",
  });
  const first = await repo.repoCheck(ctxIn(r.dir), { cacheDir: cache });
  assert.equal(first.changes.first, true);
  r.git("rm", "-q", "src/a.test.js");
  r.git("commit", "-q", "-m", "remove tests");
  const second = await repo.repoCheck(ctxIn(r.dir), { cacheDir: cache });
  assert.equal(second.cached, false);
  assert.equal(second.changes.dropped.length, 1);
  assert.match(second.changes.dropped[0], /its tests are gone \(it had 1 test files, now 0\)/);
});

test("the baseline runs once per fingerprint, and a newly failing base suite is a drop", async () => {
  const cache = tmpdir("dash-check-cache-");
  const counter = path.join(tmpdir("dash-check-count-"), "runs");
  const r = makeRepo({
    "package.json": pkg({ scripts: { test: `node -e "require('fs').appendFileSync('${counter}','x'); process.exit(require('fs').existsSync('FAIL') ? 1 : 0)"` } }),
    "src/a.js": "module.exports = { a: 1 };\n",
    "src/a.test.js": 'require("node:test")("a", () => {});\n',
  });
  const one = await repo.repoCheck(ctxIn(r.dir), { cacheDir: cache, baseline: true });
  assert.equal(one.baseline.passed, true);
  const again = await repo.repoCheck(ctxIn(r.dir), { cacheDir: cache, baseline: true });
  assert.equal(again.cached, true);
  assert.equal(fs.readFileSync(counter, "utf8"), "x", "an unchanged fingerprint doesn't rerun the tests");
  r.commit({ FAIL: "1\n", "src/b.js": "module.exports = {};\n" }, "break it");
  const broken = await repo.repoCheck(ctxIn(r.dir), { cacheDir: cache, baseline: true });
  assert.equal(broken.baseline.passed, false);
  assert.ok(broken.changes.dropped.includes("its tests now fail on the base branch"));
  const notAsked = await repo.repoCheck(ctxIn(r.dir), { cacheDir: cache });
  assert.equal(notAsked.cached, true);
  assert.equal(notAsked.baseline, null, "tests not asked for: the cached run isn't reported");
});

test("a repo with no runnable test script gets no baseline, and says why", async () => {
  const r = makeRepo({ "package.json": pkg({ scripts: { test: "exit 0" } }), "src/a.js": "x\n" });
  const out = await repo.repoCheck(ctxIn(r.dir), { baseline: true });
  assert.deepEqual(out.baseline, { ran: false, why: "the repo has no test script Dash can run" });
});

test("exportsOf and roleOf read names from the code and the file name", () => {
  const text = [
    "export function a() {}",
    "export const b = 1;",
    "export default class C {}",
    "export { d, e as f };",
    "module.exports = { g, h: i };",
    "exports.j = 1;",
  ].join("\n");
  assert.deepEqual(repo.exportsOf(text), ["C", "a", "b", "d", "f", "g", "h", "j"]);
  assert.equal(repo.roleOf("src/Jobs/failureView.js"), "View");
  assert.equal(repo.roleOf("src/Jobs/JobsSidePanel.js"), "Panel");
  assert.equal(repo.roleOf("src/Jobs/job-row.test.js"), "Row");
  assert.equal(repo.roleOf("src/index.js"), null);
});

test("the map: who imports what, sibling modules, the current one, and a ticket's slice", async () => {
  const r = makeRepo({
    "package.json": pkg(),
    "src/Jobs/checksView.js": 'const { label } = require("./jobText");\nfunction liveChecks() {}\nmodule.exports = { liveChecks };\n',
    "src/Jobs/failureView.js": "export function failureTitle() {}\n",
    "src/Jobs/stepView.js": "export function stepRows() {}\n",
    "src/Jobs/jobText.js": "module.exports = { label: 1 };\n",
    "src/Jobs/Panel.js": 'import { liveChecks } from "./checksView";\nimport { failureTitle } from "./failureView.js";\n',
    "src/Jobs/checksView.test.js": 'const { liveChecks } = require("./checksView");\n',
  });
  // checksView is the one the repo keeps changing.
  r.commit({ "src/Jobs/checksView.js": 'const { label } = require("./jobText");\nfunction liveChecks() {}\nfunction stepTone() {}\nmodule.exports = { liveChecks, stepTone };\n' }, "more");
  r.commit({ "src/Jobs/checksView.js": 'const { label } = require("./jobText");\nfunction liveChecks() { return 1; }\nfunction stepTone() {}\nmodule.exports = { liveChecks, stepTone };\n' }, "more again");
  const out = await repo.repoCheck(ctxIn(r.dir));
  const m = out.map;
  assert.deepEqual(m.files["src/Jobs/Panel.js"].imports, ["src/Jobs/checksView.js", "src/Jobs/failureView.js"]);
  assert.deepEqual(m.importers["src/Jobs/jobText.js"], ["src/Jobs/checksView.js"]);
  const views = m.groups.find((g) => g.role === "View");
  assert.deepEqual(views.files, ["src/Jobs/checksView.js", "src/Jobs/failureView.js", "src/Jobs/stepView.js"]);
  assert.equal(views.current, "src/Jobs/checksView.js");
  assert.equal(m.health.overlapping.count, 1);

  const slice = repo.sliceFor(m, { files: ["src/Jobs/Panel.js"], names: ["stepTone"] });
  const cv = slice.files.find((s) => s.file === "src/Jobs/checksView.js");
  assert.deepEqual(cv.exports, ["liveChecks", "stepTone"]);
  assert.deepEqual(cv.tests, ["src/Jobs/checksView.test.js"]);
  assert.deepEqual(cv.importedBy, ["src/Jobs/Panel.js"]);
  assert.equal(cv.siblings.current, "src/Jobs/checksView.js");
  assert.deepEqual(slice.definedBy, { stepTone: ["src/Jobs/checksView.js"] });
  const text = repo.renderSlice(slice);
  assert.match(text, /src\/Jobs\/checksView\.js \(\d+ lines\)\n  defines: liveChecks, stepTone/);
  assert.match(text, /other View modules in src\/Jobs \(most changed lately: src\/Jobs\/checksView\.js\)/);
  assert.match(text, /stepTone: src\/Jobs\/checksView\.js/);
});

test("health counts oversized files and switched-off lint problems", async () => {
  const big = Array.from({ length: 12 }, (_, i) => `const x${i} = ${i};`).join("\n");
  const r = makeRepo({
    "package.json": pkg(),
    "src/big.js": big,
    "src/small.js": "x\n",
    "eslint-suppressions.json": JSON.stringify({ "src/big.js": { "no-unused-vars": { count: 3 } }, "src/small.js": { eqeqeq: { count: 1 } } }),
  });
  const h = (await repo.repoCheck(ctxIn(r.dir), { maxLines: 10 })).map.health;
  assert.deepEqual(h.oversized.top, [{ file: "src/big.js", lines: 12 }]);
  assert.deepEqual(h.suppressed, { files: 2, problems: 4 });
});

test("dash-check repo prints the level, and --json gives the profile and a slice", async () => {
  const r = makeRepo({
    "package.json": pkg({ scripts: { test: "jest" }, devDependencies: { jest: "^29.0.0" } }),
    "src/a.js": "export const a = 1;\n",
    "src/a.test.js": 'import { a } from "./a";\n',
  });
  const logs = [];
  const code = await main(["repo", "--cwd", r.dir], { log: (s) => logs.push(s), err: (s) => logs.push(s) });
  assert.equal(code, 0);
  assert.match(logs[0], /^Level 1: Tests, no lint/);
  assert.ok(logs.some((l) => l.includes("one file (Jest): npx jest --watchAll=false {file}")));
  const json = [];
  await main(["repo", "--cwd", r.dir, "--json", "--slice", "src/a.js"], { log: (s) => json.push(s), err: () => {} });
  const parsed = JSON.parse(json.join("\n"));
  assert.equal(parsed.profile.capability.level, 1);
  assert.deepEqual(parsed.slice.files[0].tests, ["src/a.test.js"]);
});

// A context whose commands are recorded and answered by `answer`, for the
// baseline's install and test runs.
function recordingCtx(dir, answer) {
  const ctx = ctxIn(dir);
  const ran = [];
  ctx.run = async (cmd) => {
    ran.push(cmd);
    return { stdout: "", stderr: "", timedOut: false, ...answer(cmd) };
  };
  return { ctx, ran };
}

test("the baseline installs the dependencies first when a fresh copy has none", async () => {
  const r = makeRepo({
    "package.json": pkg({ scripts: { test: "node --test" }, devDependencies: { jest: "^29.0.0" } }),
    "package-lock.json": "{}\n",
    "src/a.js": "module.exports = { a: 1 };\n",
    "src/a.test.js": 'require("node:test")("a", () => {});\n',
  });
  const { ctx, ran } = recordingCtx(r.dir, () => ({ code: 0 }));
  const out = await repo.baselineOf(ctx, (await repo.repoCheck(ctxIn(r.dir))).profile);
  assert.deepEqual(ran, ["npm ci", "npm test"]);
  assert.equal(out.ran, true);
  assert.equal(out.installed, "npm ci");
  fs.mkdirSync(path.join(r.dir, "node_modules"));
  const again = recordingCtx(r.dir, () => ({ code: 0 }));
  await repo.baselineOf(again.ctx, (await repo.repoCheck(ctxIn(r.dir))).profile);
  assert.deepEqual(again.ran, ["npm test"], "installed already: no install");
  fs.rmdirSync(path.join(r.dir, "node_modules"));
  fs.rmSync(path.join(r.dir, "package-lock.json"));
  const noLock = recordingCtx(r.dir, () => ({ code: 0 }));
  await repo.baselineOf(noLock.ctx, (await repo.repoCheck(ctxIn(r.dir))).profile);
  assert.deepEqual(noLock.ran, ["npm test"], "no lockfile: an install would write one, so none");
});

test("a tool the shell can't find is 'couldn't run', never 'the tests fail'", async () => {
  const r = makeRepo({ "package.json": pkg({ scripts: { test: "node --test" } }), "src/a.test.js": "x\n" });
  const profile = (await repo.repoCheck(ctxIn(r.dir))).profile;
  const { ctx } = recordingCtx(r.dir, () => ({ code: 127, stderr: "/bin/sh: npm: command not found" }));
  const out = await repo.baselineOf(ctx, profile);
  assert.equal(out.ran, false);
  assert.equal(out.missing, "npm");
  assert.match(out.why, /`npm` isn't installed where Dash can find it/);
  const node = recordingCtx(r.dir, () => ({ code: 127, stderr: "env: node: No such file or directory" }));
  assert.equal((await repo.baselineOf(node.ctx, profile)).missing, "node");
  // A real run, really: a missing command exits 127.
  const real = await repo.baselineOf(ctxIn(r.dir), profile, { command: "dash-check-no-such-tool-xyz test" });
  assert.equal(real.ran, false);
  assert.equal(real.missing, "dash-check-no-such-tool-xyz");
});

test("an install that fails is 'couldn't run', with its output", async () => {
  const r = makeRepo({
    "package.json": pkg({ scripts: { test: "node --test" }, dependencies: { left: "1.0.0" } }),
    "yarn.lock": "\n",
    "src/a.test.js": "x\n",
  });
  const { ctx, ran } = recordingCtx(r.dir, (cmd) => (cmd.startsWith("yarn") ? { code: 1, stderr: "error 404 left" } : { code: 0 }));
  const out = await repo.baselineOf(ctx, (await repo.repoCheck(ctxIn(r.dir))).profile);
  assert.deepEqual(ran, ["yarn install --frozen-lockfile"]);
  assert.equal(out.ran, false);
  assert.equal(out.install, "yarn install --frozen-lockfile");
  assert.match(out.tail, /404 left/);
});

test("a cached baseline that couldn't run (an old 'npm: command not found') runs again", () => {
  assert.equal(repo.baselineReusable({ ran: true, passed: false, first: { code: 127, tail: "/bin/sh: npm: command not found" } }), false);
  assert.equal(repo.baselineReusable({ ran: false, why: "x", missing: "npm" }), false);
  assert.equal(repo.baselineReusable({ ran: true, passed: false, first: { code: 1 } }), true);
  assert.equal(repo.baselineReusable({ ran: true, passed: true, first: { code: 0 } }), true);
  assert.equal(repo.baselineReusable({ ran: false, why: "the repo has no test script Dash can run" }), true);
  assert.equal(repo.baselineReusable(null), false);
});
