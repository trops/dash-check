import type { Context } from "../index";

export interface Runner { id: "jest" | "vitest" | "mocha" | "node:test"; label: string; runOne: string; why: string }
export interface Capability { tests: boolean; lint: boolean; visual: boolean; level: 0 | 1 | 2 | 3; says: string; why: string[] }
export interface Profile {
  languages: string[];
  packageManager: string | null;
  scripts: { test: string | null; testScriptReal: boolean; lint: string | null; format: string | null; typecheck: string | null; build: string | null; ci: string | null };
  tests: { count: number; folders: { folder: string; count: number }[]; colocated: number; nodeTestFiles: number };
  runners: Runner[];
  lint: { eslint: boolean; config: string | null; prettier: boolean; script: string | null; suppressions: string | null };
  ui: { react: boolean; storybook: boolean; screenshots: boolean; stories: number };
  docs: string[];
  ci: string[];
  capability: Capability;
}
export interface FileInfo { lines: number; exports: string[]; imports: string[]; test: boolean; skipped?: string }
export interface Group { folder: string; role: string; files: string[]; current: string | null }
export interface Health {
  sourceFiles: number;
  testFiles: number;
  maxLines: number;
  oversized: { count: number; top: { file: string; lines: number }[] };
  suppressed: { files: number; problems: number } | null;
  overlapping: { count: number; top: { folder: string; role: string; files: number; current: string | null }[] };
}
export interface RepoMap { files: Record<string, FileInfo>; importers: Record<string, string[]>; groups: Group[]; activity: Record<string, { commits: number; last: number }>; health: Health }
export interface SliceFile {
  file: string;
  lines: number;
  exports: string[];
  imports: string[];
  importedBy: string[];
  importedByCount: number;
  tests: string[];
  siblings: { role: string; folder: string; current: string | null; others: { file: string; exports: string[]; importedBy: number; commits: number }[] } | null;
}
export interface Slice { files: SliceFile[]; definedBy: Record<string, string[]> }
export interface Baseline { ran: boolean; why?: string; missing?: string; install?: string; installed?: string; tail?: string; command?: string; passed?: boolean; flaky?: boolean; first?: object; second?: object | null }
export interface Changes { first: boolean; dropped: string[]; rose: string[] }
export interface RepoCheck { fingerprint: string; profile: Profile; map: RepoMap; baseline: Baseline | null; cached: boolean; changes: Changes }

export function repoCheck(ctx: Context, opts?: { cacheDir?: string | null; baseline?: boolean; twice?: boolean; baselineCommand?: string; maxLines?: number; sinceDays?: number }): Promise<RepoCheck>;
export function profileRepo(ctx: Context, opts?: { files?: string[] }): Promise<Profile>;
export function mapRepo(ctx: Context, opts?: { files?: string[]; activity?: RepoMap["activity"]; maxLines?: number }): Promise<RepoMap>;
export function sliceFor(map: RepoMap, opts?: { files?: string[]; names?: string[]; maxImporters?: number; maxSiblings?: number }): Slice;
export function renderSlice(slice: Slice): string;
export function runOneFor(profile: Profile, file: string, text?: string): string | null;
export function fingerprintOf(ctx: Context, files: string[]): Promise<string>;
export function baselineReusable(baseline: Baseline | null | undefined): boolean;
export function baselineOf(ctx: Context, profile: Profile, opts?: { command?: string; timeoutSec?: number; twice?: boolean }): Promise<Baseline>;
export function compare(prev: object | null, profile: Profile, baseline: Baseline | null): Changes;
export function exportsOf(text: string): string[];
export function roleOf(file: string): string | null;
