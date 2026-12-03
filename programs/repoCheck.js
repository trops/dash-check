/**
 * repo-check: the factory's Repo Check bot (DASH-222). Before Triage, it
 * reads each of the team's repo copies with the Repo Check (repo/) and
 * hands on what each supports. It stops the job when the ticket's repo can't
 * be checked any more (tests gone, base suite failing) or never could.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { defineProgram } = require("../lib/program");
const { createContext } = require("../lib/context");
const { repoCheck } = require("../repo");

const LEVEL_WORDS = ["no tests", "tests, no lint", "tests and lint", "tests, lint and screenshots"];

/** The repo folders under root: each directory with a .git, by name. */
function reposIn(root) {
  let entries = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch (_e) {
    return [];
  }
  return entries
    .filter((e) => e.isDirectory() && !e.name.startsWith(".") && fs.existsSync(path.join(root, e.name, ".git")))
    .map((e) => e.name)
    .sort();
}

/** What the next bots need from one repo's check. */
function summaryOf(r) {
  const p = r.profile;
  return {
    level: p.capability.level,
    says: p.capability.says,
    why: p.capability.why,
    runOne: p.runners.map((x) => ({ runner: x.label, command: x.runOne })),
    testScript: p.scripts.test,
    ci: p.scripts.ci,
    lint: p.lint.eslint ? p.lint.config || "eslint" : null,
    ui: p.ui,
    docs: p.docs,
    health: {
      oversized: r.map.health.oversized.count,
      suppressed: r.map.health.suppressed ? r.map.health.suppressed.problems : 0,
      overlapping: r.map.health.overlapping.count,
    },
    baseline: r.baseline ? (r.baseline.ran ? { ran: true, passed: r.baseline.passed, flaky: r.baseline.flaky, command: r.baseline.command } : { ran: false, why: r.baseline.why, ...(r.baseline.missing ? { missing: r.baseline.missing } : {}), ...(r.baseline.install ? { install: r.baseline.install } : {}) }) : null,
    fingerprint: r.fingerprint,
  };
}

module.exports = defineProgram({
  id: "repo-check",
  label: "Repo Check",
  summary: "Makes sure each repo can still be tested before any work starts.",
  does:
    "Looks at each of the team's repos: which test tool it uses and how to run one test file, its lint and build scripts, and its UI tooling. It runs the ticket's repo's tests once on the main branch and reuses that result until the repo changes. It compares everything with the last check.",
  needs: "Dash's copies of the team's repos (one folder each, under the repos folder). The ticket's repo when the bot before names one.",
  handsOn:
    "Everything it was handed, plus what each repo supports: its level (no tests, tests, tests and lint, screenshots), how to run its tests and one test file, and its health. The Coder writes tests the repo's way from this.",
  stopsWhen:
    "The ticket's repo has no tests, its tests were removed since the last check, they already fail on the main branch, or they can't run here (a tool Dash can't find, or its dependencies won't install). The job stops before any AI runs, and says which repo, what changed, and that Dash can open a PR adding tests.",
  params: {
    root: { type: "path", label: "Repos folder", default: "{workRoot}/_repos", description: "The folder holding Dash's copy of each repo, one folder per repo" },
    baseline: {
      type: "select",
      label: "Run the tests",
      options: ["picked", "all", "none"],
      default: "picked",
      description: "Run the tests of the ticket's repo only (picked), of every repo (all), or none. Results are reused until a repo changes",
    },
    minLevel: {
      type: "number",
      label: "Lowest level to work on",
      default: 1,
      description: "Stop the job when the ticket's repo is below this level (0 no tests, 1 tests, 2 tests and lint, 3 plus screenshots)",
    },
    stopOnDrop: {
      type: "boolean",
      label: "Stop when a repo got worse",
      default: true,
      description: "Stop the job when the ticket's repo lost its tests, its test script, or its passing base suite since the last check",
    },
  },
  async run(ctx, { root, baseline, minLevel, stopOnDrop }, io) {
    const handed = ctx.handoff && typeof ctx.handoff === "object" ? ctx.handoff : {};
    const picked = typeof handed.repo === "string" && handed.repo.trim() ? handed.repo.trim() : (ctx.picks && ctx.picks.repo) || null;
    const names = reposIn(root);
    if (!names.length) return { stop: `There are no repos in ${root}. Add the team's repos (and turn on "Keep a copy of each repo") so Dash can check them.` };
    if (picked && !names.includes(picked)) return { stop: `The ticket names the repo "${picked}", but Dash has no copy of it in ${root}. The repos there: ${names.join(", ")}.` };

    const repos = {};
    for (const name of names) {
      const dir = path.join(root, name);
      const runTests = baseline === "all" || (baseline === "picked" && name === picked);
      io.say(`Checking ${name}${runTests ? " (and running its tests)" : ""}…`);
      const rctx = createContext({}, { cwd: dir, env: ctx.env });
      const r = await repoCheck(rctx, { cacheDir: path.join(root, ".dash", name), baseline: runTests });
      repos[name] = { ...summaryOf(r), changes: r.changes };
      const s = repos[name];
      io.say(
        `${name}: level ${s.level} (${LEVEL_WORDS[s.level]})${s.baseline ? (s.baseline.ran ? `; its tests ${s.baseline.passed ? "pass" : "FAIL"} on the main branch` : `; ${s.baseline.why}`) : ""}${r.cached ? "; unchanged since the last check" : ""}.`,
      );
      for (const d of r.changes.dropped) io.say(`  Since the last check, ${d}.`);
      for (const u of r.changes.rose) io.say(`  Since the last check, ${u}.`);
    }

    if (picked) {
      const s = repos[picked];
      const why = s.why.length ? ` (${s.why.join("; ")})` : "";
      if (stopOnDrop && s.changes.dropped.length) {
        return { stop: `${picked} can't be checked the way it could before: ${s.changes.dropped.join("; ")}. Fix that in the repo, or let Dash open a PR that adds tests, then run the job again.` };
      }
      if (s.baseline && !s.baseline.ran && (s.baseline.missing || s.baseline.install)) {
        return { stop: `${picked}'s tests couldn't run: ${s.baseline.why}. Fix that on this computer, then run the job again.` };
      }
      if (s.baseline && s.baseline.ran && !s.baseline.passed) {
        return { stop: `${picked}'s tests already fail on the main branch (${s.baseline.command}), so a fix couldn't be judged. Fix the main branch first, then run the job again.` };
      }
      if (s.level < minLevel) {
        return { stop: `${picked} is level ${s.level} (${LEVEL_WORDS[s.level]})${why}, and this team works on level ${minLevel} or higher. Dash can open a PR that adds a test runner and a first test.` };
      }
    }
    for (const s of Object.values(repos)) delete s.changes;
    return {
      summary: picked ? `${picked} is level ${repos[picked].level} (${LEVEL_WORDS[repos[picked].level]})` : `Checked ${names.length} repos`,
      handoff: { ...handed, status: "ok", repoCheck: { picked, repos } },
    };
  },
});
