import type { Context } from "../index";

export interface ProgramMeta {
  id: string;
  label: string;
  summary: string;
  does: string;
  needs: string;
  handsOn: string;
  stopsWhen: string;
  params: Record<string, { type: string; label: string; description: string; default?: unknown; options?: unknown[] }>;
}
export interface Program { meta: ProgramMeta; run: (ctx: Context, params: Record<string, unknown>, io: { say(text: string): void }) => Promise<{ handoff?: object; summary?: string } | { stop: string }>; isDashCheckProgram: true }
export type ProgramResult = { status: "ok"; text: string; summary: string; handoff: Record<string, unknown> } | { status: "stopped"; text: string; reason: string };

export const PROGRAM_TEXTS: Record<"label" | "summary" | "does" | "needs" | "handsOn" | "stopsWhen", string>;
export function defineProgram(def: Omit<ProgramMeta, "params"> & { params?: object; run: Program["run"] }): Program;
export function registerProgram(p: Program): Program;
export function getProgram(id: string): Program | null;
export function listPrograms(): ProgramMeta[];
export function checkProgramSettings(id: string, given?: Record<string, unknown>): { ok: true; params: Record<string, unknown> } | { ok: false; error: string };
export function runProgram(id: string, ctx: Context, given?: Record<string, unknown>, io?: { say?(text: string): void }): Promise<ProgramResult>;
export function answerOf(result: Extract<ProgramResult, { status: "ok" }>): string;
