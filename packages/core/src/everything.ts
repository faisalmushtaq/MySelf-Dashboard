import type { CsvValue } from "./csv.js";
import type { Table } from "./exportData.js";
import type { ReviewDoc } from "./review.js";
import type { ScoreValue } from "./scoring/engine.js";
import type { ScoringScheme } from "./scoring/scheme.js";

/**
 * The "everything" export (docs/02 §2.5.3): one ZIP of CSV files, one table
 * per kind of thing the study holds about its sittings, every table carrying
 * `session_id` so any two can be joined. These are the tables that are not
 * already built for another export (the sittings, answers and codebook are
 * `sessionsTable` and `codebookTable`; the identifying information is
 * `identifiersTable`).
 */

/** One sitting's scores, as the dashboard's scoring gives them, with who the sitting belongs to. */
export interface ScoredSittingInput {
  sessionId: string;
  participant: string | null;
  wave: number | null;
  scores: Record<string, { scheme: string; version: string; outputs: Record<string, ScoreValue> }>;
}

/**
 * Scores, long: one row per sitting, scheme and output. A wide table would
 * need a column per output of every scheme, most of them empty for most
 * sittings; long keeps every value with what it is and how it was reached.
 */
export function scoresTable(sittings: readonly ScoredSittingInput[], schemes: readonly ScoringScheme[]): Table {
  const byKey = new Map(schemes.map((s) => [s.key, s]));
  const rows: CsvValue[][] = [];
  for (const s of sittings) {
    for (const key of Object.keys(s.scores).sort()) {
      const scored = s.scores[key]!;
      const scheme = byKey.get(key);
      for (const output of scheme?.outputs ?? Object.keys(scored.outputs).map((k) => ({ key: k, label: k, thresholds: [] }))) {
        const v = scored.outputs[output.key];
        if (!v) continue;
        const bands = output.thresholds
          .map((t) => {
            const at = v.bands[t.key];
            return at === null || at === undefined ? null : `${t.label}: ${t.bands[at]?.label ?? at}`;
          })
          .filter((b): b is string => b !== null)
          .join("; ");
        rows.push([s.sessionId, s.participant, s.wave, key, scored.version, scheme?.name ?? null, output.key, output.label, v.value, v.valid, v.of, bands || null, scheme?.status ?? null, scheme?.verified ? "yes" : "no"]);
      }
    }
  }
  return {
    name: "scores",
    headers: ["session_id", "participant_code", "wave", "scheme", "scheme_version", "scheme_name", "output", "output_label", "value", "items_answered", "items_in_score", "bands", "scheme_status", "scheme_verified"],
    rows,
  };
}

/** One MyStory message, as the survey stores it. */
export interface NarrativeRunInput {
  sessionId: string;
  protocolKey: string;
  protocolVersion: string;
  provenance?: "test" | "study";
  finished?: boolean;
  elapsedSeconds?: number;
  records: { seq: number; stageKey: string; source: string; kind: string; text?: string | null; data?: Record<string, unknown> | null; at?: string }[];
}

/**
 * MyStory, long: one row per message, in the order it happened. A tester's
 * run is never research data, so it is left out, as everywhere else.
 */
export function mystoryTable(runs: readonly NarrativeRunInput[], participants: ReadonlyMap<string, { participant: string | null; wave: number | null }>): Table {
  const rows: CsvValue[][] = [];
  for (const run of runs) {
    if (run.provenance === "test") continue;
    const who = participants.get(run.sessionId);
    for (const r of [...run.records].sort((a, b) => a.seq - b.seq)) {
      rows.push([run.sessionId, who?.participant ?? null, who?.wave ?? null, run.protocolKey, run.protocolVersion, run.finished === true ? "yes" : "no", r.seq, r.stageKey, r.source, r.kind, r.text ?? null, r.data ? JSON.stringify(r.data) : null, r.at ?? null]);
    }
  }
  return {
    name: "mystory",
    headers: ["session_id", "participant_code", "wave", "protocol", "protocol_version", "finished", "seq", "stage", "source", "kind", "text", "data", "at"],
    rows,
  };
}

/** Review status and flags: one row per flag, or one row with no flag for a reviewed sitting that has none. */
export function flagsTable(reviews: readonly ReviewDoc[]): Table {
  const rows: CsvValue[][] = [];
  for (const r of reviews) {
    const base: CsvValue[] = [r.sessionId, r.status, r.markedTest ? "yes" : "no", r.markedInvalid ? "yes" : "no", r.qualityConcerns.join("; ") || null, r.lastReviewedAt, r.noteCount];
    if (r.flags.length === 0) rows.push([...base, null, null, null, null, null, null, null]);
    for (const f of r.flags) rows.push([...base, f.reason, f.note, f.open ? "open" : "resolved", f.createdByEmail, f.createdAt, f.resolvedBy, f.resolvedAt]);
  }
  return {
    name: "flags",
    headers: ["session_id", "review_status", "marked_test", "marked_invalid", "quality_concerns", "last_reviewed_at", "note_count", "flag_reason", "flag_note", "flag_state", "flagged_by", "flagged_at", "resolved_by", "resolved_at"],
    rows,
  };
}

/** Researchers' notes, in full: what researchers wrote, kept apart from what participants answered. */
export function notesTable(notes: readonly { sessionId: string; text: string; authorEmail: string | null; createdAt: string | null }[]): Table {
  return {
    name: "notes",
    headers: ["session_id", "written_by", "written_at", "note"],
    rows: [...notes].sort((a, b) => a.sessionId.localeCompare(b.sessionId) || (a.createdAt ?? "").localeCompare(b.createdAt ?? "")).map((n) => [n.sessionId, n.authorEmail, n.createdAt, n.text]),
  };
}

/** What each file in the ZIP is, how they join, and how the file was made. */
export function everythingReadme(input: {
  study: string;
  createdAt: string;
  createdBy: string;
  scope: string;
  dateRange: string;
  filters: readonly string[];
  sessions: number;
  files: readonly { path: string; rows: number; about: string }[];
  includesIdentity: boolean;
  retentionHours: number;
}): string {
  const lines = [
    `MySelf: everything, study "${input.study}"`,
    "",
    `Made ${input.createdAt} by ${input.createdBy}.`,
    `Sittings: ${input.sessions} (${input.scope}; ${input.dateRange}${input.filters.length ? `; ${input.filters.join("; ")}` : ""}).`,
    "",
    "Every table has session_id: join any two on it. participant_code and wave link a person's sittings across waves.",
    "Answers are stored codes; codebook.csv says what every code means, for every survey version included.",
    "",
    "Files",
    ...input.files.map((f) => `  ${f.path} (${f.rows} rows): ${f.about}`),
    "",
    "Not included: sittings withdrawn on the day (deleted at the participant's request), and anything a tester link produced.",
    input.includesIdentity
      ? "This ZIP INCLUDES NAMES, DATES OF BIRTH AND HOME ADDRESSES (identifying.csv). Keep it apart from other copies of the data, share it only by an approved secure route, and delete your copy when the purpose it was made for is done."
      : "Names, dates of birth and home addresses are not in this ZIP; administrators can add them (identifying.csv) when they make it.",
    "Free text (typed answers, MyStory, researchers' notes) may contain names or other identifying details. Store this file only where the study's data management plan allows.",
    `The server deletes its copy ${input.retentionHours} hours after it was made.`,
    "",
  ];
  return lines.join("\r\n");
}
