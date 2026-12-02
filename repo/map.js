/**
 * map.js: where things live in a repo, read from its code (no AI). What each
 * file defines and imports, who imports it, sibling modules that do the same
 * kind of thing, which of them the repo is moving toward (git activity), and
 * the repo's health. sliceFor() picks the part of the map a ticket needs.
 *
 * JS/TS only for now: other files are left out, so a repo in another language
 * gets an empty map rather than a wrong one.
 */
"use strict";

const { isTestFile, isSourceFile } = require("./profile");

const MAX_BYTES = 400 * 1024;
const SPEC = /(?:require\(\s*|import\(\s*|from\s+|import\s+)["']([^"']+)["']/g;
const EXTS = ["", ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", "/index.js", "/index.jsx", "/index.ts", "/index.tsx"];

function posixJoin(dir, rel) {
  const parts = (dir ? dir.split("/") : []).concat(rel.split("/"));
  const out = [];
  for (const p of parts) {
    if (!p || p === ".") continue;
    if (p === "..") out.pop();
    else out.push(p);
  }
  return out.join("/");
}

/** The names a JS/TS file exports. */
function exportsOf(text) {
  const names = new Set();
  const add = (n) => n && /^[A-Za-z_$][\w$]*$/.test(n) && names.add(n);
  for (const m of text.matchAll(/export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|var)\s+([A-Za-z_$][\w$]*)/g)) add(m[1]);
  for (const m of text.matchAll(/export\s+default\s+([A-Za-z_$][\w$]*)\s*;?\s*$/gm)) add(m[1]);
  for (const m of text.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(",")) add(part.trim().split(/\s+as\s+/).pop().trim());
  }
  for (const m of text.matchAll(/module\.exports\s*=\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(",")) add(part.trim().split(":")[0].trim());
  }
  for (const m of text.matchAll(/module\.exports\s*=\s*([A-Za-z_$][\w$]*)\s*;/g)) add(m[1]);
  for (const m of text.matchAll(/(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=/g)) add(m[1]);
  return [...names].sort();
}

/** The role a file's name gives it: "checksView" and "JobsView" are both View. */
function roleOf(file) {
  const base = file.slice(file.lastIndexOf("/") + 1).replace(/\.(test|spec|stories)?\.?[cm]?[jt]sx?$/, "").replace(/\.$/, "");
  const words = base.split(/(?<=[a-z0-9])(?=[A-Z])|[-_.]/).filter(Boolean);
  if (words.length < 2) return null;
  const last = words[words.length - 1];
  return last[0].toUpperCase() + last.slice(1).toLowerCase();
}

/**
 * The repo's map. `files` is the tracked file list; `activity` is
 * ctx.git.activity()'s result.
 */
async function mapRepo(ctx, { files, activity = {}, maxLines = 800 } = {}) {
  const all = files || (await ctx.git.trackedFiles());
  const sources = all.filter(isSourceFile);
  const known = new Set(sources);
  const resolve = (from, spec) => {
    if (!spec.startsWith(".")) return null;
    const dir = from.includes("/") ? from.slice(0, from.lastIndexOf("/")) : "";
    const b = posixJoin(dir, spec);
    for (const e of EXTS) if (known.has(b + e)) return b + e;
    return null;
  };

  const map = {};
  for (const f of sources) {
    let text = "";
    try {
      text = await ctx.fs.read(f);
    } catch (_e) {
      continue;
    }
    if (text.length > MAX_BYTES) {
      map[f] = { lines: text.split("\n").length, exports: [], imports: [], test: isTestFile(f), skipped: "too big to read" };
      continue;
    }
    const imports = new Set();
    for (const m of text.matchAll(SPEC)) {
      const r = resolve(f, m[1]);
      if (r && r !== f) imports.add(r);
    }
    map[f] = { lines: text.split("\n").length, exports: isTestFile(f) ? [] : exportsOf(text), imports: [...imports].sort(), test: isTestFile(f) };
  }
  const importers = {};
  for (const [f, info] of Object.entries(map)) {
    for (const i of info.imports) (importers[i] || (importers[i] = [])).push(f);
  }
  for (const k of Object.keys(importers)) importers[k].sort();

  // Sibling groups: same folder, same role, two or more source files.
  const groupsByKey = {};
  for (const f of Object.keys(map)) {
    if (map[f].test || /\.stories\./.test(f)) continue;
    const role = roleOf(f);
    if (!role) continue;
    const dir = f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : ".";
    const key = `${dir}::${role}`;
    (groupsByKey[key] || (groupsByKey[key] = { folder: dir, role, files: [] })).files.push(f);
  }
  const act = (f) => activity[f] || { commits: 0, last: 0 };
  const groups = Object.values(groupsByKey)
    .filter((g) => g.files.length >= 2)
    .map((g) => {
      const ranked = [...g.files].sort((a, b) => act(b).commits - act(a).commits || act(b).last - act(a).last || a.localeCompare(b));
      return { ...g, files: g.files.sort(), current: act(ranked[0]).commits > 0 ? ranked[0] : null };
    })
    .sort((a, b) => b.files.length - a.files.length || a.folder.localeCompare(b.folder));

  const sourceOnly = Object.keys(map).filter((f) => !map[f].test);
  const oversized = sourceOnly
    .filter((f) => map[f].lines > maxLines)
    .sort((a, b) => map[b].lines - map[a].lines)
    .map((f) => ({ file: f, lines: map[f].lines }));
  let suppressed = null;
  if (all.includes("eslint-suppressions.json")) {
    try {
      const s = await ctx.fs.readJson("eslint-suppressions.json");
      let n = 0;
      for (const f of Object.keys(s)) for (const r of Object.keys(s[f] || {})) n += Number((s[f][r] || {}).count) || 1;
      suppressed = { files: Object.keys(s).length, problems: n };
    } catch (_e) {
      suppressed = null;
    }
  }
  const overlapping = groups.filter((g) => g.files.length >= 3);

  return {
    files: map,
    importers,
    groups,
    activity,
    health: {
      sourceFiles: sourceOnly.length,
      testFiles: Object.keys(map).length - sourceOnly.length,
      maxLines,
      oversized: { count: oversized.length, top: oversized.slice(0, 10) },
      suppressed,
      overlapping: { count: overlapping.length, top: overlapping.slice(0, 10).map((g) => ({ folder: g.folder, role: g.role, files: g.files.length, current: g.current })) },
    },
  };
}

/**
 * The part of the map a ticket needs: for each file it names (and each file
 * defining a name it gives), what that file exports and imports, who imports
 * it, its sibling modules and which one is current, and its tests.
 */
function sliceFor(map, { files = [], names = [], maxImporters = 12, maxSiblings = 10 } = {}) {
  const act = (f) => (map.activity && map.activity[f]) || { commits: 0, last: 0 };
  const byActivity = (a, b) => act(b).commits - act(a).commits || a.localeCompare(b);
  const focus = new Set(files.filter((f) => map.files[f]));
  const definedBy = {};
  for (const n of names) {
    for (const [f, info] of Object.entries(map.files)) {
      if (info.exports.includes(n)) {
        focus.add(f);
        (definedBy[n] || (definedBy[n] = [])).push(f);
      }
    }
  }
  const out = [];
  for (const f of [...focus].sort()) {
    const info = map.files[f];
    if (info.test) continue;
    const imp = (map.importers[f] || []).filter((x) => !map.files[x].test);
    const tests = Object.keys(map.files).filter((t) => {
      if (!map.files[t].test) return false;
      if (map.files[t].imports.includes(f)) return true;
      const base = f.replace(/\.[cm]?[jt]sx?$/, "");
      return t.startsWith(`${base}.test.`) || t.startsWith(`${base}.spec.`);
    });
    const group = (map.groups || []).find((g) => g.files.includes(f));
    out.push({
      file: f,
      lines: info.lines,
      exports: info.exports,
      imports: info.imports.filter((x) => !map.files[x] || !map.files[x].test),
      importedBy: imp.sort(byActivity).slice(0, maxImporters),
      importedByCount: imp.length,
      tests: tests.sort(),
      siblings: group
        ? {
            role: group.role,
            folder: group.folder,
            current: group.current,
            others: group.files
              .filter((x) => x !== f)
              .sort(byActivity)
              .slice(0, maxSiblings)
              .map((x) => ({ file: x, exports: map.files[x].exports.slice(0, 8), importedBy: (map.importers[x] || []).length, commits: act(x).commits })),
          }
        : null,
    });
  }
  return { files: out, definedBy };
}

/** A slice as plain text, for a bot's prompt. */
function renderSlice(slice) {
  const lines = [];
  for (const s of slice.files) {
    lines.push(`${s.file} (${s.lines} lines)`);
    if (s.exports.length) lines.push(`  defines: ${s.exports.join(", ")}`);
    if (s.imports.length) lines.push(`  uses: ${s.imports.join(", ")}`);
    if (s.importedByCount) lines.push(`  used by (${s.importedByCount}): ${s.importedBy.join(", ")}${s.importedByCount > s.importedBy.length ? ", …" : ""}`);
    if (s.tests.length) lines.push(`  tests: ${s.tests.join(", ")}`);
    if (s.siblings) {
      lines.push(`  other ${s.siblings.role} modules in ${s.siblings.folder}${s.siblings.current ? ` (most changed lately: ${s.siblings.current})` : ""}:`);
      for (const o of s.siblings.others) lines.push(`    ${o.file}: ${o.exports.join(", ") || "(no named exports)"}; used by ${o.importedBy}`);
    }
  }
  const named = Object.entries(slice.definedBy || {});
  if (named.length) lines.push("", "Where the names are defined:", ...named.map(([n, fs]) => `  ${n}: ${fs.join(", ")}`));
  return lines.join("\n");
}

module.exports = { mapRepo, sliceFor, renderSlice, exportsOf, roleOf };
