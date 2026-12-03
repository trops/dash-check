/**
 * Tracker helpers: the work item in its tracker, through ctx.tool (so they
 * run only in Dash, which supplies the provider). Built only from Layer 0.
 * The defaults are Jira's; for another tracker set provider, tool and idArg.
 */
"use strict";

const { defineHelper, expect, fail, note } = require("..");
const { needHandoff } = require("./handoff");
const { judges } = require("./plan");

const TRACKER = {
  provider: { type: "text", label: "Provider", default: "jira" },
  tool: { type: "text", label: "Tool", default: "getJiraIssue" },
  idArg: { type: "text", label: "Id argument", default: "issueIdOrKey" },
  id: { type: "text", label: "Item id", default: "{item.id}" },
};

async function fetchTicket(ctx, { provider, tool, idArg, id }) {
  if (!id) {
    fail("The job has no work item id: run it on a job with an item, or set the item id");
    return null;
  }
  const t = await ctx.tool(provider, tool, { [idArg]: id });
  if (!t || (typeof t === "object" && !Object.keys(t).length)) {
    fail(`${id} isn't in ${provider}: check the id`);
    return null;
  }
  return t;
}

const ticketExists = defineHelper({
  id: "tracker.ticketExists",
  group: "Tracker",
  label: "The ticket exists",
  description: "The work item is in the tracker",
  sentence: "{id} exists in {provider}",
  params: TRACKER,
  reads: ["tool", "item"],
  async run(ctx, p) {
    if (await fetchTicket(ctx, p)) note(`${p.id} is in ${p.provider}`);
  },
});

const ticketHasLabel = defineHelper({
  id: "tracker.ticketHasLabel",
  group: "Tracker",
  label: "The ticket has a label",
  description: "The work item carries a label",
  sentence: "{id} has the label {label}",
  params: { label: { type: "text", label: "Label", required: true }, ...TRACKER },
  reads: ["tool", "item"],
  async run(ctx, p) {
    if (!p.id) {
      fail("The job has no work item id: run it on a job with an item, or set the item id");
      return;
    }
    const labelsOf = (a) => {
      const f = fieldsOf(issueOf(a, p.id));
      return isObj(f) ? f.labels : undefined;
    };
    const t = await withFields(ctx, p.provider, p.tool, { [p.idArg]: p.id, fields: ["labels"] }, (a) => labelsOf(a) !== undefined);
    if (!t || (typeof t === "object" && !Object.keys(t).length)) {
      fail(`${p.id} isn't in ${p.provider}: check the id`);
      return;
    }
    const raw = labelsOf(t) || t.labels || [];
    const labels = raw.map((l) => (l && typeof l === "object" ? l.name : l));
    expect(labels, `${p.id}'s labels`).toContain(p.label, `${p.id} has no label "${p.label}": add it`);
  },
});

const KEY_RE = /^[A-Z][A-Z0-9_]*-\d+$/;
const MAX_FOUND = 100;
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);

/** The issues in a tracker answer: objects with a ticket key, wherever they are. */
function issuesIn(answer) {
  const out = [];
  const seen = new Set();
  const walk = (v, depth) => {
    if (depth > 6 || out.length >= MAX_FOUND) return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    if (!isObj(v)) return;
    if (typeof v.key === "string" && KEY_RE.test(v.key)) {
      if (!seen.has(v.key)) {
        seen.add(v.key);
        out.push(v);
      }
      return;
    }
    Object.values(v).forEach((x) => walk(x, depth + 1));
  };
  walk(answer, 0);
  return out;
}

/** The one issue a get answers with (the first with a key), else the answer itself. */
const issueOf = (answer, id) => issuesIn(answer).find((i) => i.key === id) || issuesIn(answer)[0] || answer;
const fieldsOf = (issue) => (isObj(issue) && isObj(issue.fields) ? issue.fields : issue || {});

/**
 * A tracker call whose answer has what we need. Atlassian's MCP leaves out
 * fields its default view doesn't show (created, parent, resolutiondate):
 * when they're missing, ask again for its "evidence" view. A tracker that
 * doesn't know `view` keeps its first answer.
 */
async function withFields(ctx, provider, tool, args, has) {
  const first = await ctx.tool(provider, tool, args);
  if (has(first)) return first;
  let again;
  try {
    again = await ctx.tool(provider, tool, { ...args, view: "evidence" });
  } catch (_e) {
    return first;
  }
  return has(again) ? again : first;
}

/** Ticket keys linked to an issue (Jira's issuelinks, either direction). */
function linkedKeys(fields) {
  const links = Array.isArray(fields.issuelinks) ? fields.issuelinks : [];
  const out = [];
  for (const l of links) {
    for (const side of [l && l.inwardIssue, l && l.outwardIssue]) {
      if (side && typeof side.key === "string" && !out.includes(side.key)) out.push(side.key);
    }
  }
  return out;
}

const time = (v) => {
  const t = Date.parse(String(v || ""));
  return Number.isFinite(t) ? t : null;
};

/** A day before `ms`, as JQL's "yyyy-MM-dd" (the search is a day wide; the times are compared here). */
function dayBefore(ms) {
  const d = new Date(ms - 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

const jqlQuote = (s) => `"${String(s).replace(/(["\\])/g, "\\$1")}"`;

/**
 * The search: tickets in the same parent, or linked to this one, resolved
 * since it was filed. A custom `jql` may use @id, @parent and @since.
 */
function sinceJql(custom, { id, parent, since }) {
  if (custom) {
    return custom.replace(/@id\b/g, jqlQuote(id)).replace(/@parent\b/g, parent ? jqlQuote(parent) : "EMPTY").replace(/@since\b/g, jqlQuote(since));
  }
  const scope = [parent ? `parent = ${jqlQuote(parent)}` : null, `issue in linkedIssues(${jqlQuote(id)})`].filter(Boolean).join(" OR ");
  return `(${scope}) AND key != ${jqlQuote(id)} AND resolved >= ${jqlQuote(since)} ORDER BY resolved ASC`;
}

const sinceFiled = defineHelper({
  id: "tracker.sinceFiled",
  group: "Tracker",
  label: "It accounted for work finished since the ticket was filed",
  description:
    "Plan: every related ticket (same parent, or linked) finished after this one was filed is in the handoff, saying whether it changes the plan",
  sentence: "handoff.{key} covers every ticket related to {id} that was finished after {id} was filed",
  params: {
    key: { type: "text", label: "Handoff key", default: "sinceFiled", description: "A list of { key, changesPlan, how }" },
    when: { type: "list", label: "Only when status is", default: ["ok"], description: "Other statuses pass; empty judges every handoff" },
    ...TRACKER,
    searchTool: { type: "text", label: "Search tool", default: "searchJiraIssuesUsingJql" },
    cloudId: { type: "text", label: "Cloud id", default: "", description: "Sent with every tracker call when set (Atlassian's MCP needs it)" },
    jql: {
      type: "text",
      label: "Search (JQL)",
      default: "",
      description: "Empty: same parent or linked, resolved since filed. Yours may use @id, @parent and @since",
    },
  },
  reads: ["handoff", "tool", "item"],
  async run(ctx, p) {
    if (!needHandoff(ctx)) return;
    if (!judges(ctx, p.when)) return;
    const extra = p.cloudId ? { cloudId: p.cloudId } : {};
    if (!p.id) {
      fail("The job has no work item id: run it on a job with an item, or set the item id");
      return;
    }
    const createdOf = (a) => {
      const f = fieldsOf(issueOf(a, p.id));
      return isObj(f) ? time(f.created) : null;
    };
    const got = await withFields(
      ctx,
      p.provider,
      p.tool,
      { [p.idArg]: p.id, fields: ["created", "parent", "issuelinks"], ...extra },
      (a) => createdOf(a) !== null
    );
    const f = fieldsOf(issueOf(got, p.id));
    const foundIt = issuesIn(got).some((i) => i.key === p.id);
    if (!got || (!foundIt && (!isObj(f) || !Object.keys(f).length))) {
      fail(`${p.id} isn't in ${p.provider}: check the id`);
      return;
    }
    const created = createdOf(got);
    if (created === null) {
      // Found, but without its fields: never call a found ticket missing.
      fail(`${p.id} is in ${p.provider}, but its answer has no created date (even with view "evidence"): check the tool (${p.tool}) and its fields`);
      return;
    }
    const parent = f.parent && typeof f.parent.key === "string" ? f.parent.key : "";
    if (!parent && !linkedKeys(f).length && !p.jql) {
      note(`${p.id} has no parent and no links: nothing to account for`);
      return;
    }
    const jql = sinceJql(p.jql, { id: p.id, parent, since: dayBefore(created) });
    // Each ticket's resolution date is what tells "finished since" apart
    // from "finished before" (the search is a day wide).
    const found = await withFields(
      ctx,
      p.provider,
      p.searchTool,
      { jql, fields: ["summary", "resolutiondate"], maxResults: MAX_FOUND, ...extra },
      (a) => {
        const list = issuesIn(a).filter((i) => i.key !== p.id);
        return list.every((i) => isObj(fieldsOf(i)) && fieldsOf(i).resolutiondate !== undefined);
      }
    );
    // The search is a day wide (JQL dates are in the tracker user's time zone):
    // keep the tickets finished after this one was filed, or with no date given.
    const finished = issuesIn(found).filter((i) => {
      if (i.key === p.id) return false;
      const r = time(fieldsOf(i).resolutiondate);
      return r === null || r > created;
    });
    if (!finished.length) {
      note(`No related ticket was finished since ${p.id} was filed`);
      return;
    }
    const list = ctx.get(`handoff.${p.key}`);
    const entries = Array.isArray(list) ? list.filter(isObj) : [];
    const missing = finished.filter((i) => !entries.some((e) => e.key === i.key));
    for (const i of missing) {
      fail(`${i.key} was finished after ${p.id} was filed: say whether it changes the plan (handoff.${p.key}: { key: "${i.key}", changesPlan, how })`);
    }
    for (const e of entries) {
      if (typeof e.changesPlan !== "boolean") {
        fail(`handoff.${p.key} entry ${e.key || "(no key)"} has no changesPlan: say true or false`);
      } else if (e.changesPlan && !String(e.how || "").trim()) {
        fail(`${e.key} changes the plan, but handoff.${p.key} doesn't say how: fill in how`);
      }
    }
    const keys = finished.map((i) => i.key).join(", ");
    note(`${finished.length} ticket${finished.length === 1 ? "" : "s"} finished since ${p.id} was filed: ${keys}`);
  },
});

module.exports = { ticketExists, ticketHasLabel, sinceFiled };
