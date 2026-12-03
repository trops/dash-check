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

/**
 * The tool a run couldn't find ("npm"), or null. Only the shell's own exit
 * 127 ("command not found", or "env: node: No such file or directory")
 * counts: a test run's output can say "not found" for its own reasons.
 */
function missingToolOf(r, cmd) {
  if (r.code !== 127) return null;
  const m = /env: '?([\w.+-]+)'?: No such file or directory/.exec(`${r.stderr || ""}`);
  return m ? m[1] : String(cmd).trim().split(/\s+/)[0];
}

// How each package manager installs exactly what its lockfile says, writing
// nothing the repo tracks.
const INSTALL = [
  ["package-lock.json", "npm ci"],
  ["npm-shrinkwrap.json", "npm ci"],
  ["yarn.lock", "yarn install --frozen-lockfile"],
  ["pnpm-lock.yaml", "pnpm install --frozen-lockfile"],
  ["bun.lockb", "bun install --frozen-lockfile"],
];

/**
 * The command that installs the repo's dependencies when it has some, they
 * aren't installed (a fresh copy has no node_modules) and a lockfile says
 * exactly which; else null. Without a lockfile an install would write one.
 */
async function installCommand(ctx) {
  let pkg = null;
  try {
    pkg = JSON.parse(await ctx.fs.read("package.json"));
  } catch (_e) {
    return null;
  }
  const deps = Object.keys({ ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) });
  if (!deps.length || (await ctx.fs.exists("node_modules"))) return null;
  for (const [lock, cmd] of INSTALL) if (await ctx.fs.exists(lock)) return cmd;
  return null;
}

const tailOf = (r) =>
  `${r.stdout}\n${r.stderr}`
    .split("\n")
    .filter((l) => l.trim())
    .slice(-15)
    .join("\n");

/**
 * Run the repo's tests once (twice with `twice`) to see where it stands.
 * It installs the dependencies first (from the lockfile) when they aren't
 * there. A tool it
 * can't find, or an install that fails, is "couldn't run" (ran: false, with
 * why), never "the tests fail".
 */
async function baselineOf(ctx, profile, { command, timeoutSec = 1800, twice = false } = {}) {
  const cmd = command || (profile.scripts.testScriptReal ? "npm test" : profile.scripts.ci ? "npm run ci" : null);
  if (!cmd) return { ran: false, why: "the repo has no test script Dash can run" };
  const install = await installCommand(ctx);
  if (install) {
    const r = await ctx.run(install, { timeoutSec, env: { CI: "1" } });
    const tool = missingToolOf(r, install);
    if (tool) return { ran: false, why: `\`${tool}\` isn't installed where Dash can find it, so its tests couldn't run`, missing: tool };
    if (r.code !== 0) return { ran: false, why: `installing its dependencies (${install}) failed, so its tests couldn't run`, install, tail: tailOf(r) };
  }
  const once = async () => {
    const t = Date.now();
    const r = await ctx.run(cmd, { timeoutSec, env: { CI: "1" } });
    return { passed: r.code === 0, code: r.code, timedOut: r.timedOut, seconds: Math.round((Date.now() - t) / 1000), tail: tailOf(r), missing: missingToolOf(r, cmd) };
  };
  const first = await once();
  if (first.missing) return { ran: false, why: `\`${first.missing}\` isn't installed where Dash can find it, so its tests couldn't run`, missing: first.missing };
  const second = twice ? await once() : null;
  return {
    ran: true,
    command: cmd,
    ...(install ? { installed: install } : {}),
    passed: first.passed && (!second || second.passed),
    flaky: !!second && first.passed !== second.passed,
    first,
    second,
  };
}

/**
 * Whether a cached baseline can be reused: one that ran, or that had no test
 * script. One that couldn't run (a missing tool, a failed install, or an
 * old result whose shell couldn't find npm) runs again.
 */
function baselineReusable(b) {
  if (!b) return false;
  if (!b.ran) return b.why === "the repo has no test script Dash can run";
  return !(b.first && (b.first.code === 127 || b.first.missing));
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
  if (cached && (!baseline || baselineReusable(cached.baseline))) {
    // Tests not asked for: none reported, even when the cache has a run.
    return { ...cached, ...(baseline ? {} : { baseline: null }), fingerprint, cached: true, changes: { first: false, dropped: [], rose: [] } };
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
  baselineReusable,
  compare,
  exportsOf,
  roleOf,
};
