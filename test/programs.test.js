"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const fs = require("fs");
const { tmpdir, cleanup, git, write } = require("./_util");
const { createContext } = require("..");
const programs = require("../programs");

test.after(cleanup);

const FULL = {
  id: "say-hi",
  label: "Say hi",
  summary: "Says hi.",
  does: "Says hi to the next bot.",
  needs: "Nothing.",
  handsOn: "A greeting.",
  stopsWhen: "Never.",
  run: async (ctx, params, io) => {
    io.say("hi");
    return { handoff: { greeting: "hi" } };
  },
};

test("every registered program explains itself in plain words", () => {
  const list = programs.listPrograms();
  assert.ok(list.length >= 1);
  for (const m of list) {
    for (const k of Object.keys(programs.PROGRAM_TEXTS)) {
      const min = k === "label" ? 3 : 15;
      assert.ok(typeof m[k] === "string" && m[k].trim().length >= min, `${m.id} has a real ${k}`);
    }
    for (const [name, p] of Object.entries(m.params)) {
      assert.ok(p.label && p.description, `${m.id}'s setting ${name} has a label and a description`);
    }
  }
});

test("programs/catalog.json is every built-in program's metadata, up to date", () => {
  const fresh = require("child_process").spawnSync(process.execPath, [require("path").join(__dirname, "..", "scripts", "catalog.js"), "--check"], { encoding: "utf8" });
  assert.equal(fresh.status, 0, fresh.stderr);
  const catalog = require("../programs/catalog.json");
  assert.ok(catalog.some((m) => m.id === "repo-check" && m.label === "Repo Check"));
});

test("defineProgram refuses a program missing any of its explanation", () => {
  for (const k of Object.keys(programs.PROGRAM_TEXTS)) {
    const def = { ...FULL, [k]: " " };
    assert.throws(() => programs.defineProgram(def), new RegExp(`give it ${k}:`));
  }
  assert.throws(() => programs.defineProgram({ ...FULL, id: "Say_Hi" }), /kebab-case/);
  assert.throws(
    () => programs.defineProgram({ ...FULL, params: { who: { type: "text", label: "Who" } } }),
    /its setting "who" needs a label and a description/,
  );
});

test("checkProgramSettings says what's wrong in plain words", () => {
  const unknown = programs.checkProgramSettings("nope");
  assert.equal(unknown.ok, false);
  assert.match(unknown.error, /There's no program "nope"\. The programs are: .*Repo Check \(repo-check\)/);
  const bad = programs.checkProgramSettings("repo-check", { baseline: "sometimes" });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /^Repo Check: .*baseline/);
  const extra = programs.checkProgramSettings("repo-check", { color: "red" });
  assert.equal(extra.error, 'Repo Check has no setting "color" (it has root, baseline, minLevel, stopOnDrop)');
  assert.deepEqual(programs.checkProgramSettings("repo-check", { minLevel: 2 }).params.minLevel, 2);
});

test("runProgram reports lines as it goes and ends with a handoff answer", async () => {
  const p = programs.registerProgram(programs.defineProgram(FULL));
  const said = [];
  const r = await programs.runProgram(p.meta.id, createContext({}), {}, { say: (s) => said.push(s) });
  assert.deepEqual(said, ["hi"]);
  assert.equal(r.status, "ok");
  const answer = programs.answerOf(r);
  assert.match(answer, /^hi\n\n```json\n/);
  assert.deepEqual(JSON.parse(answer.split("```json\n")[1].split("\n```")[0]), { status: "ok", greeting: "hi", summary: "Say hi finished" });
});

test("a program that throws is stopped with its error, not crashed", async () => {
  programs.registerProgram(programs.defineProgram({ ...FULL, id: "boom", run: async () => { throw new Error("disk full"); } }));
  const r = await programs.runProgram("boom", createContext({}));
  assert.deepEqual(r, { status: "stopped", text: "", reason: "Say hi couldn't finish: disk full" });
});

// A folder of repo copies, as Dash keeps them ({workRoot}/_repos).
function reposRoot(spec) {
  const root = tmpdir("dash-check-repos-");
  for (const [name, files] of Object.entries(spec)) {
    const dir = path.join(root, name);
    fs.mkdirSync(dir, { recursive: true });
    git(dir, "init", "-q", "-b", "main");
    write(dir, files);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "initial");
  }
  return root;
}

const jestRepo = {
  "package.json": JSON.stringify({ name: "a", scripts: { test: "node -e \"process.exit(0)\"" }, devDependencies: { jest: "^29.0.0", eslint: "^9.0.0" } }),
  "eslint.config.mjs": "export default [];\n",
  "src/a.js": "export const a = 1;\n",
  "src/a.test.js": 'import { a } from "./a";\n',
};
const bareRepo = { "package.json": JSON.stringify({ name: "b" }), "src/b.js": "export const b = 1;\n" };

const handed = (repo) => createContext({ item: { id: "DASH-1" }, handoff: { status: "ok", repo, body: "Fix it", acceptance: ["It works"] } });

test("repo-check hands on what it was handed, plus each repo's level", async () => {
  const root = reposRoot({ "app-core": jestRepo, "app-ui": bareRepo });
  const said = [];
  const r = await programs.runProgram("repo-check", handed("app-core"), { root }, { say: (s) => said.push(s) });
  assert.equal(r.status, "ok", r.reason);
  assert.equal(r.handoff.body, "Fix it");
  assert.deepEqual(r.handoff.acceptance, ["It works"]);
  assert.equal(r.handoff.repoCheck.picked, "app-core");
  assert.equal(r.handoff.repoCheck.repos["app-core"].level, 2);
  assert.deepEqual(r.handoff.repoCheck.repos["app-core"].baseline.passed, true);
  assert.equal(r.handoff.repoCheck.repos["app-ui"].level, 0);
  assert.equal(r.handoff.repoCheck.repos["app-ui"].baseline, null, "only the picked repo's tests run");
  assert.equal(r.summary, "app-core is level 2 (tests and lint)");
  assert.ok(said.some((l) => /^app-core: level 2 \(tests and lint\); its tests pass on the main branch/.test(l)));
  assert.ok(fs.existsSync(path.join(root, ".dash", "app-core", "last.json")), "its cache is kept outside the repo");
  assert.equal(git(path.join(root, "app-core"), "status", "--porcelain"), "", "nothing is written into the repo");
});

test("repo-check stops the job when the ticket's repo has no tests", async () => {
  const root = reposRoot({ "app-ui": bareRepo });
  const r = await programs.runProgram("repo-check", handed("app-ui"), { root });
  assert.equal(r.status, "stopped");
  assert.match(r.reason, /^app-ui is level 0 \(no tests\) \(the repo has no test files.*\), and this team works on level 1 or higher\. Dash can open a PR that adds a test runner and a first test\.$/);
});

test("repo-check stops the job when the repo's tests were removed since the last check", async () => {
  const root = reposRoot({ "app-core": jestRepo });
  assert.equal((await programs.runProgram("repo-check", handed("app-core"), { root })).status, "ok");
  const dir = path.join(root, "app-core");
  git(dir, "rm", "-q", "src/a.test.js");
  git(dir, "commit", "-q", "-m", "drop tests");
  const r = await programs.runProgram("repo-check", handed("app-core"), { root, minLevel: 0 });
  assert.equal(r.status, "stopped");
  assert.match(r.reason, /^app-core can't be checked the way it could before: its tests are gone \(it had 1 test files, now 0\)/);
});

test("repo-check stops when the base suite already fails, and when the repo isn't there", async () => {
  const failing = { ...jestRepo, "package.json": JSON.stringify({ name: "a", scripts: { test: "node -e \"process.exit(1)\"" }, devDependencies: { jest: "^29.0.0" } }) };
  const root = reposRoot({ "app-core": failing });
  const r = await programs.runProgram("repo-check", handed("app-core"), { root });
  assert.equal(r.status, "stopped");
  assert.match(r.reason, /^app-core's tests already fail on the main branch \(npm test\)/);
  const missing = await programs.runProgram("repo-check", handed("app-api"), { root });
  assert.match(missing.reason, /^The ticket names the repo "app-api", but Dash has no copy of it in .*\. The repos there: app-core\.$/);
  const empty = await programs.runProgram("repo-check", handed(null), { root: tmpdir("dash-check-none-") });
  assert.match(empty.reason, /^There are no repos in /);
});

test("with no repo named, repo-check checks every repo and runs no tests", async () => {
  const root = reposRoot({ "app-core": jestRepo, "app-ui": bareRepo });
  const r = await programs.runProgram("repo-check", handed(null), { root });
  assert.equal(r.status, "ok");
  assert.equal(r.summary, "Checked 2 repos");
  assert.equal(r.handoff.repoCheck.repos["app-core"].baseline, null);
});
