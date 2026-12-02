/**
 * Plan helpers: the plan a planning bot hands on. Built only from Layer 0.
 */
"use strict";

const { defineHelper, expect, fail, note } = require("..");
const { needHandoff } = require("./handoff");

const hasSections = defineHelper({
  id: "plan.hasSections",
  group: "Handoff",
  label: "The plan has sections",
  description: "The handoff's plan has each section, not empty",
  sentence: "handoff.{key} has {sections}",
  params: {
    key: { type: "text", label: "Plan key", default: "plan" },
    sections: { type: "list", label: "Sections", default: ["cause", "fix", "test"] },
  },
  reads: ["handoff"],
  run(ctx, { key, sections }) {
    if (!needHandoff(ctx)) return;
    for (const s of sections) {
      expect(ctx.get(`handoff.${key}.${s}`), `handoff.${key}.${s}`).not.toBeEmpty(`The ${key} has no ${s}`);
    }
    note(`The ${key} has ${sections.join(", ")}`);
  },
});

const acceptanceEachHasTest = defineHelper({
  id: "plan.acceptanceEachHasTest",
  group: "Handoff",
  label: "Each acceptance item has a test",
  description: "Plan: every item is tested",
  sentence: "every item in handoff.{acceptance} has a {field} in handoff.{tests}",
  params: {
    acceptance: { type: "text", label: "Acceptance key", default: "acceptance" },
    tests: { type: "text", label: "Tests key", default: "tests" },
    field: {
      type: "text",
      label: "Entry field",
      default: "test",
      description: "The field each entry must fill (a test, or how the fix meets it: how)",
    },
    when: { type: "list", label: "Only when status is", default: [], description: "Other statuses pass; empty judges every handoff" },
  },
  reads: ["handoff"],
  run(ctx, { acceptance, tests, field = "test", when = [] }) {
    if (!needHandoff(ctx)) return;
    if (!judges(ctx, when)) return;
    const items = ctx.get(`handoff.${acceptance}`);
    if (!expect(items, `handoff.${acceptance}`).toBeArray(`The handoff has no ${acceptance} list`)) return;
    if (!expect(items, `handoff.${acceptance}`).not.toBeEmpty(`The handoff's ${acceptance} is empty`)) return;
    const entries = ctx.get(`handoff.${tests}`);
    const all = Array.isArray(entries) ? entries : [];
    const what = field === "test" ? "test" : `"${field}" in ${tests}`;
    for (const a of items) {
      const t = all.find((x) => x && typeof x === "object" && x.acceptance === a);
      expect(t && t[field], `the ${field} for "${a}"`).toBeNonEmptyString(`No ${what} for: ${a}`);
    }
    note(`${items.length} acceptance item${items.length === 1 ? "" : "s"}, each with a ${field === "test" ? "test" : field}`);
  },
});

/**
 * Whether to judge this handoff: only when its status is one of `when`
 * (empty: always). Otherwise it notes "No plan (<status>)" and passes.
 */
function judges(ctx, when) {
  if (!when.length) return true;
  const s = ctx.handoff && ctx.handoff.status;
  if (when.includes(s)) return true;
  note(`No plan (${s === undefined ? "no status" : s})`);
  return false;
}

// Whole words only ("unreadable" and "not ready" aren't admissions), and only in
// what the plan says it read and why: the acceptance text is the ticket's words.
const NOT_READ = /\b(?:not read|didn.t read|wasn.t read|unread)\b/i;
const admitsNotRead = (nd) =>
  [nd.searchedDone, ...(Array.isArray(nd.missing) ? nd.missing : []).flatMap((m) => (m ? [m.read, m.why] : []))].some((t) =>
    NOT_READ.test(String(t || ""))
  );

const evidenceForAcceptance = defineHelper({
  id: "plan.evidenceForAcceptance",
  group: "Handoff",
  label: "It checked the work isn't already done",
  description: "Plan: it searched for finished work, and for each acceptance item says what it read and why it's still missing",
  sentence: "handoff.{key} has a search and, for every item in handoff.{acceptanceKey}, what was read and why it's missing",
  params: {
    key: { type: "text", label: "Evidence key", default: "notYetDone", description: "Holds searchedDone and missing: [{ acceptance, read, why }]" },
    acceptanceKey: { type: "text", label: "Acceptance key", default: "acceptance" },
    requireSearch: { type: "boolean", label: "Needs a search", default: true, description: "The evidence must say what it searched for done work (searchedDone)" },
    when: { type: "list", label: "Only when status is", default: ["ok"], description: "Other statuses pass; empty judges every handoff" },
  },
  reads: ["handoff"],
  run(ctx, { key, acceptanceKey, requireSearch, when }) {
    if (!needHandoff(ctx)) return;
    if (!judges(ctx, when)) return;
    const nd = ctx.get(`handoff.${key}`);
    if (!nd || typeof nd !== "object" || Array.isArray(nd)) {
      fail(
        `No ${key}: before planning, ${requireSearch ? "search for done work like this (searchedDone) and, " : ""}for each ${acceptanceKey} item, read the code that would do it and say why it is still missing (missing)`
      );
      return;
    }
    if (requireSearch && !String(nd.searchedDone || "").trim()) {
      fail(`${key}.searchedDone is empty: search for done tickets like this one and say what you searched and found`);
    }
    const acc = ctx.get(`handoff.${acceptanceKey}`);
    const items = Array.isArray(acc) ? acc : [];
    const miss = Array.isArray(nd.missing) ? nd.missing : [];
    const lacking = items.filter(
      (a) => !miss.some((m) => m && m.acceptance === a && String(m.read || "").trim() && String(m.why || "").trim())
    );
    if (lacking.length) {
      fail(
        `No evidence it is still missing for: ${lacking.join("; ")}. For each, name the file and function you read (read) and why it does not already do it (why).`
      );
    }
    if (admitsNotRead(nd)) fail(`${key} says some code was not read: read it before planning`);
    note(`${requireSearch ? "Searched for done work, and evidence" : "Evidence"} for ${items.length} ${acceptanceKey} item${items.length === 1 ? "" : "s"}`);
  },
});

const noOpenDecisions = defineHelper({
  id: "plan.noOpenDecisions",
  group: "Handoff",
  label: "Nothing is left for the user to decide",
  description: "Plan: it lists the decisions still open, and there are none",
  sentence: "handoff.{key} is an empty list",
  params: {
    key: { type: "text", label: "Decisions key", default: "openDecisions" },
    when: { type: "list", label: "Only when status is", default: ["ok"], description: "Other statuses pass; empty judges every handoff" },
  },
  reads: ["handoff"],
  run(ctx, { key, when }) {
    if (!needHandoff(ctx)) return;
    if (!judges(ctx, when)) return;
    const list = ctx.get(`handoff.${key}`);
    if (!Array.isArray(list)) {
      fail(`No ${key}: list every choice the ticket or your plan leaves open (approach, design, scope, work outside the repos), or [] if there are none`);
      return;
    }
    if (list.length) {
      const text = list.map((d) => (typeof d === "string" ? d : JSON.stringify(d))).join("; ");
      fail(`The plan leaves decisions open: ${text}. Don't plan: answer status ask with the question for the user.`);
      return;
    }
    note("No open decisions");
  },
});

const SOURCE = /\.(js|jsx|ts|tsx|mjs|cjs)$/;
const NOT_SOURCE = /(\.(test|spec|stories)\.[^/]+$)|(^|\/)__tests__\//;

/**
 * The tests a source file already has next to it: <dir>/<name>.test.* or
 * .spec.*, and <dir>/__tests__/<name>.*. The same pairing git.sourceHasTests
 * uses, so the plan check and the code check agree.
 */
async function testsBeside(ctx, src) {
  const slash = src.lastIndexOf("/");
  const dir = slash < 0 ? "" : src.slice(0, slash + 1);
  const file = src.slice(slash + 1);
  const name = file.replace(/\.[^.]+$/, "");
  const found = await ctx.fs.list([`${dir}${name}.{test,spec}.*`, `${dir}__tests__/${name}.*`]);
  return (found || []).filter((f) => f !== src);
}

const testsBesideSources = defineHelper({
  id: "plan.testsBesideSources",
  group: "Handoff",
  label: "The plan includes the tests next to its files",
  description:
    "Plan: every source file it changes that already has a test next to it lists that test too, so the Coder may update it",
  sentence: "for every source file in handoff.{planKeys}, its existing test is in the plan",
  params: {
    planKeys: { type: "list", label: "Plan keys", default: ["files", "newFiles", "tests"], description: "Handoff keys that list files" },
    when: { type: "list", label: "Only when status is", default: ["ok"], description: "Other statuses pass; empty judges every handoff" },
  },
  reads: ["handoff", "fs"],
  async run(ctx, { planKeys, when }) {
    if (!needHandoff(ctx)) return;
    if (!judges(ctx, when)) return;
    const { planFiles, inPlan } = require("./git");
    const plan = planFiles(ctx, planKeys);
    const sources = plan.filter((f) => SOURCE.test(f) && !NOT_SOURCE.test(f));
    const missing = [];
    for (const src of sources) {
      if (!(await ctx.fs.exists(src))) continue; // a new file has no test yet
      for (const t of await testsBeside(ctx, src)) {
        if (!inPlan(plan, t) && !missing.includes(t)) missing.push(t);
      }
    }
    if (missing.length) {
      fail(
        `The plan changes files whose tests aren't in it: add ${missing.join(", ")} to files. The Coder may only change planned files, so it couldn't update these tests.`,
        { received: missing },
      );
      return;
    }
    note(`${sources.length} planned source file${sources.length === 1 ? "" : "s"}; every existing test next to them is in the plan`);
  },
});

module.exports = { hasSections, acceptanceEachHasTest, evidenceForAcceptance, noOpenDecisions, testsBesideSources, judges };
