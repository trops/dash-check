/**
 * program.js: a program is what a model-free bot runs instead of an AI
 * (DASH-221). It gets the job the bot was handed (item, workspace, picks,
 * the bot before's handoff) through ctx, says what it's doing as it goes,
 * and ends with a handoff for the next bot, or stops the job with one plain
 * sentence.
 *
 * Every program explains itself in plain words, because a user picks it
 * from a list: label, summary, does, needs, handsOn and stopsWhen are all
 * required, and so is each setting's label and description.
 */
"use strict";

const { normParams, resolveParams } = require("./helper");

const ID_RE = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const TEXTS = {
  label: 'its name in the list, e.g. "Repo Check"',
  summary: "one sentence saying what it's for",
  does: "what it does, step by step, in plain words",
  needs: "what it reads, and which settings it uses",
  handsOn: "what the next bot gets from it",
  stopsWhen: "when it stops the job, and what the user then sees",
};

const programs = new Map();

const text = (v) => typeof v === "string" && v.trim().length > 0;

/**
 * Define a program.
 * @param {{ id: string, label: string, summary: string, does: string,
 *           needs: string, handsOn: string, stopsWhen: string,
 *           params?: object,
 *           run: (ctx: object, params: object, io: { say(text: string): void }) =>
 *             Promise<{ handoff?: object, summary?: string } | { stop: string }> }} def
 */
function defineProgram(def) {
  if (!def || typeof def !== "object") throw new TypeError("defineProgram({ id, label, …, run }) needs a definition");
  if (typeof def.id !== "string" || !ID_RE.test(def.id)) throw new TypeError(`A program's id is kebab-case, e.g. "repo-check" (got ${JSON.stringify(def.id)})`);
  for (const [k, what] of Object.entries(TEXTS)) {
    if (!text(def[k])) throw new TypeError(`${def.id}: give it ${k}: ${what}`);
  }
  if (typeof def.run !== "function") throw new TypeError(`${def.id}: give it run(ctx, params, io)`);
  const params = normParams(def.id, def.params);
  for (const [name, p] of Object.entries(params)) {
    if (!text(p.label) || !text(p.description)) {
      throw new TypeError(`${def.id}: its setting "${name}" needs a label and a description a new user would understand`);
    }
  }
  const meta = Object.freeze({
    id: def.id,
    label: def.label.trim(),
    summary: def.summary.trim(),
    does: def.does.trim(),
    needs: def.needs.trim(),
    handsOn: def.handsOn.trim(),
    stopsWhen: def.stopsWhen.trim(),
    params,
  });
  return Object.freeze({ meta, run: def.run, isDashCheckProgram: true });
}

function registerProgram(p) {
  if (!p || !p.isDashCheckProgram) throw new TypeError("registerProgram(defineProgram({ … }))");
  programs.set(p.meta.id, p);
  return p;
}

const getProgram = (id) => programs.get(id) || null;

/** Every program's metadata (no run), for a picker. */
const listPrograms = () => [...programs.values()].map((p) => p.meta).sort((a, b) => a.label.localeCompare(b.label));

/**
 * The settings `given` would run with, or the plain reason they can't
 * (an unknown program, a setting it doesn't have, a wrong value).
 */
function checkProgramSettings(id, given = {}) {
  const p = getProgram(id);
  if (!p) {
    const known = listPrograms().map((m) => `${m.label} (${m.id})`);
    return { ok: false, error: `There's no program "${id}". The programs are: ${known.join(", ") || "none"}` };
  }
  const names = Object.keys(p.meta.params);
  const unknown = Object.keys(given || {}).filter((k) => !p.meta.params[k]);
  if (unknown.length) {
    return { ok: false, error: `${p.meta.label} has no setting "${unknown[0]}" (it has ${names.join(", ") || "none"})` };
  }
  try {
    return { ok: true, params: resolveParams(p.meta, null, given) };
  } catch (e) {
    return { ok: false, error: `${p.meta.label}: ${String(e.message).replace(`${p.meta.id}: `, "")}` };
  }
}

/**
 * Run a program. `io.say(text)` gets each line it reports as it goes.
 * Resolves { status: "ok", text, summary, handoff } or
 * { status: "stopped", text, reason }; a program that throws is stopped
 * with its error.
 */
async function runProgram(id, ctx, given = {}, io = {}) {
  const p = getProgram(id);
  const lines = [];
  const say = (t) => {
    const s = String(t);
    lines.push(s);
    if (typeof io.say === "function") io.say(s);
  };
  if (!p) return { status: "stopped", text: "", reason: checkProgramSettings(id).error };
  let params;
  try {
    params = resolveParams(p.meta, ctx, given);
  } catch (e) {
    return { status: "stopped", text: "", reason: `${p.meta.label}: ${String(e.message).replace(`${p.meta.id}: `, "")}` };
  }
  let out;
  try {
    out = (await p.run(ctx, params, { say })) || {};
  } catch (e) {
    return { status: "stopped", text: lines.join("\n"), reason: `${p.meta.label} couldn't finish: ${e.message}` };
  }
  if (typeof out.stop === "string" && out.stop.trim()) return { status: "stopped", text: lines.join("\n"), reason: out.stop.trim() };
  const handoff = out.handoff && typeof out.handoff === "object" ? out.handoff : {};
  return { status: "ok", text: lines.join("\n"), summary: out.summary || handoff.summary || `${p.meta.label} finished`, handoff };
}

/** A finished run as a bot's answer: its lines, then the ```json handoff. */
function answerOf(result) {
  const h = { status: "ok", ...result.handoff, summary: result.summary };
  return `${result.text ? `${result.text}\n\n` : ""}\`\`\`json\n${JSON.stringify(h, null, 2)}\n\`\`\``;
}

module.exports = { defineProgram, registerProgram, getProgram, listPrograms, checkProgramSettings, runProgram, answerOf, PROGRAM_TEXTS: TEXTS };
