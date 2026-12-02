/**
 * repo/: the Repo Check (DASH-222). One call reads a repo's profile, its map
 * and health, a fingerprint of what they depend on, and (optionally) a test
 * baseline, cached by that fingerprint so an unchanged repo isn't re-run.
 *
 * The engine for the factory's model-free Repo Check bot (DASH-221) and for
 * the factory dry run. Everything is read from the repo through ctx; only the
 * cache is written, to a folder Dash owns (never into the repo).
 */
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { profileRepo, runOneFor, isTestFile, isSourceFile } = require("./profile");
const { mapRepo, sliceFor, renderSlice, exportsOf, roleOf } = require("./map");

const CONFIGS = /^(package\.json|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|tsconfig\.json|(jest|vitest|babel|playwright)\.config\.[cm]?[jt]s|\.mocharc.*|eslint\.config\.[cm]?[jt]s|\.eslintrc.*)$/;

/**
 * What the profile, map and baseline depend on: HEAD, the config files'
 * contents and the list of source and test files. Same fingerprint, same
 * results.
 */
async function fingerprintOf(ctx, files) {
  const h = crypto.createHash("sha256");
  h.update(await ctx.git.head());
  for (const f of files.filter((x) => !x.includes("/") && CONFIGS.test(x)).sort()) {
    h.update(`\0${f}\0`);
    h.update(await ctx.fs.read(f).catch(() => ""));
  }
  h.update(`\0files\0${files.filter((f) => isSourceFile(f) || isTestFile(f)).sort().join("\n")}`);
  return h.digest("hex").slice(0, 16);
}

/** Run the repo's tests once (twice with `twice`) to see where it stands. */
async function baselineOf(ctx, profile, { command, timeoutSec = 1800, twice = false } = {}) {
  const cmd = command || (profile.scripts.testScriptReal ? "npm test" : profile.scripts.ci ? "npm run ci" : null);
  if (!cmd) return { ran: false, why: "the repo has no test script Dash can run" };
  const once = async () => {
    const t = Date.now();
    const r = await ctx.run(cmd, { timeoutSec, env: { CI: "1" } });
    const out = `${r.stdout}\n${r.stderr}`.split("\n");
    return { passed: r.code === 0, code: r.code, timedOut: r.timedOut, seconds: Math.round((Date.now() - t) / 1000), tail: out.filter((l) => l.trim()).slice(-15).join("\n") };
  };
  const first = await once();
  const second = twice ? await once() : null;
  return {
    ran: true,
    command: cmd,
    passed: first.passed && (!second || second.passed),
    flaky: !!second && first.passed !== second.passed,
    first,
    second,
  };
}

function readCache(dir, fp) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, `${fp}.json`), "utf8"));
  } catch (_e) {
    return null;
  }
}

function writeCache(dir, fp, data) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${fp}.json`), JSON.stringify(data));
    fs.writeFileSync(path.join(dir, "last.json"), JSON.stringify({ fingerprint: fp, profile: data.profile, health: data.map && data.map.health }));
  } catch (_e) {
    // A cache that can't be written only costs a rerun.
  }
}

/**
 * What changed since the last check that matters to the factory: a capability
 * that dropped (tests gone, test script gone, base suite now failing) stops
 * the job; one that rose is noted.
 */
function compare(prev, profile, baseline) {
  if (!prev || !prev.profile) return { first: true, dropped: [], rose: [] };
  const a = prev.profile.capability || {};
  const b = profile.capability;
  const dropped = [];
  const rose = [];
  if (a.tests && !b.tests) dropped.push(`its tests are gone (it had ${prev.profile.tests.count} test files, now ${profile.tests.count})`);
  if (a.lint && !b.lint) dropped.push("its ESLint setup is gone");
  if (a.visual && !b.visual) dropped.push("its screenshot checks are gone");
  if (prev.profile.scripts && prev.profile.scripts.testScriptReal && !profile.scripts.testScriptReal) dropped.push("its test script no longer runs tests");
  if (prev.baseline && prev.baseline.passed && baseline && baseline.ran && !baseline.passed) dropped.push("its tests now fail on the base branch");
  if (!a.tests && b.tests) rose.push("it has tests now");
  if (!a.lint && b.lint) rose.push("it has ESLint now");
  if (!a.visual && b.visual) rose.push("it has screenshot checks now");
  return { first: false, dropped, rose };
}

/**
 * The Repo Check for the repo ctx is in. `cacheDir` (outside the repo) keeps
 * results by fingerprint; `baseline` runs the tests (cached).
 */
async function repoCheck(ctx, { cacheDir = null, baseline = false, twice = false, baselineCommand, maxLines = 800, sinceDays = 180 } = {}) {
  const files = await ctx.git.trackedFiles();
  const fingerprint = await fingerprintOf(ctx, files);
  const prev = cacheDir ? readCache(cacheDir, "last") : null;
  const cached = cacheDir ? readCache(cacheDir, fingerprint) : null;
  if (cached && (!baseline || cached.baseline)) {
    return { ...cached, fingerprint, cached: true, changes: { first: false, dropped: [], rose: [] } };
  }
  const profile = await profileRepo(ctx, { files });
  const activity = await ctx.git.activity({ sinceDays });
  const map = await mapRepo(ctx, { files, activity, maxLines });
  const base = baseline ? await baselineOf(ctx, profile, { command: baselineCommand, twice }) : null;
  const prevFull = prev && prev.fingerprint ? readCache(cacheDir, prev.fingerprint) || prev : prev;
  const changes = compare(prevFull, profile, base);
  const result = { fingerprint, profile, map, baseline: base };
  if (cacheDir) writeCache(cacheDir, fingerprint, result);
  return { ...result, cached: false, changes };
}

module.exports = {
  repoCheck,
  profileRepo,
  mapRepo,
  sliceFor,
  renderSlice,
  runOneFor,
  fingerprintOf,
  baselineOf,
  compare,
  exportsOf,
  roleOf,
};
