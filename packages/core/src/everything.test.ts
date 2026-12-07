import { describe, expect, it } from "vitest";
import { authoriseExport, carriesIdentity, exportFileName, identityApprovalProblem, isSensitive, parseExportSpec, ExportSpecError } from "./exportSpec.js";
import { everythingReadme, flagsTable, mystoryTable, notesTable, scoresTable } from "./everything.js";
import { emptyReview } from "./review.js";
import { toCsv } from "./csv.js";

// Invented values only: never real participant data in tests.
describe("the everything export: rules", () => {
  const spec = parseExportSpec({ kind: "everything", format: "zip", scope: "all" });

  it("is a ZIP of every answer, in both layouts, with free text and participant codes", () => {
    expect(spec).toMatchObject({ includeAnswers: true, includeFreeText: true, deidentified: false, includeStudyCode: true, includeIdentity: false });
    expect(isSensitive(spec)).toBe(true);
    expect(() => parseExportSpec({ kind: "everything", format: "csv", scope: "all" })).toThrow(ExportSpecError);
    expect(() => parseExportSpec({ kind: "everything", format: "zip", scope: "all", deidentified: true })).toThrow(/not de-identified/);
    expect(exportFileName(spec, { fromDay: null, toDay: null }, new Date("2026-12-07T10:00:00Z"), { study: "ybm" })).toMatch(/^myself_ybm_everything_all-time_created-20261207-1000\.zip$/);
  });

  it("is for roles that may export session-level data and free text", () => {
    expect(authoriseExport("owner", spec)).toEqual({ ok: true });
    expect(authoriseExport("researcher", spec)).toEqual({ ok: true });
    expect(authoriseExport("analyst", spec).ok).toBe(false);
  });

  it("adds names, dates of birth and addresses only for an administrator, with a purpose and a confirmation", () => {
    const named = parseExportSpec({ kind: "everything", format: "zip", scope: "all", includeIdentity: true });
    expect(carriesIdentity(named)).toBe(true);
    expect(authoriseExport("researcher", named)).toMatchObject({ ok: false, reason: expect.stringContaining("only administrators") });
    expect(authoriseExport("owner", named)).toEqual({ ok: true });
    expect(identityApprovalProblem(named)).toMatch(/needed for/);
    const approved = parseExportSpec({ kind: "everything", format: "zip", scope: "all", includeIdentity: true, identityPurpose: "Archive copy for the study's secure store", identityConfirmed: true });
    expect(identityApprovalProblem(approved)).toBeNull();
    // Without the tick, nothing to approve, and a purpose sent anyway is not kept.
    expect(identityApprovalProblem(spec)).toBeNull();
    expect(carriesIdentity(spec)).toBe(false);
    expect(parseExportSpec({ kind: "everything", format: "zip", scope: "all", identityPurpose: "something long enough", identityConfirmed: true }).identityConfirmed).toBe(false);
    // Only the everything export takes the tick.
    expect(() => parseExportSpec({ kind: "sessions", format: "csv", scope: "all", includeIdentity: true })).toThrow(/only to the everything export/);
  });
});

describe("the everything export: tables", () => {
  it("scores, one row per sitting and output, with the bands each threshold gives", () => {
    const scheme = {
      key: "made_up",
      version: "1.0.0",
      name: "An invented scale",
      status: "verified",
      verified: { by: "Tester", at: "2026-12-01" },
      outputs: [{ key: "total", label: "Total", thresholds: [{ key: "cut", label: "Cut-off", bands: [{ label: "Low" }, { label: "High" }] }] }],
    } as never;
    const table = scoresTable(
      [{ sessionId: "ses_a", participant: "AB123CD", wave: 1, scores: { made_up: { scheme: "made_up", version: "1.0.0", outputs: { total: { value: 7, valid: 4, of: 4, bands: { cut: 1 } } } } } }],
      [scheme],
    );
    expect(table.headers.slice(0, 3)).toEqual(["session_id", "participant_code", "wave"]);
    expect(table.rows).toEqual([["ses_a", "AB123CD", 1, "made_up", "1.0.0", "An invented scale", "total", "Total", 7, 4, 4, "Cut-off: High", "verified", "yes"]]);
  });

  it("MyStory, one row per message in order, leaving out a tester's run", () => {
    const who = new Map([["ses_a", { participant: "AB123CD", wave: 1 }]]);
    const table = mystoryTable(
      [
        { sessionId: "ses_a", protocolKey: "story", protocolVersion: "1.0", finished: true, records: [{ seq: 2, stageKey: "s2", source: "model", kind: "reply", text: "Second" }, { seq: 1, stageKey: "s1", source: "participant", kind: "participant_original", text: "First", data: { words: 1 } }] },
        { sessionId: "ses_t", protocolKey: "story", protocolVersion: "1.0", provenance: "test", records: [{ seq: 1, stageKey: "s1", source: "participant", kind: "x", text: "A test" }] },
      ],
      who,
    );
    expect(table.rows.map((r) => r[10])).toEqual(["First", "Second"]);
    expect(table.rows[0]!.slice(0, 3)).toEqual(["ses_a", "AB123CD", 1]);
    expect(table.rows[0]![11]).toBe('{"words":1}');
    expect(JSON.stringify(table.rows)).not.toContain("A test");
  });

  it("flags one row each, a reviewed sitting with none still listed; notes in full", () => {
    const flagged = { ...emptyReview("ses_a"), status: "needs_review", flags: [{ id: "f1", reason: "speeding", note: "very quick", open: true, createdBy: "u1", createdByEmail: "researcher@example.invalid", createdAt: "2026-12-01T10:00:00Z", resolvedBy: null, resolvedAt: null }] } as never;
    const flags = flagsTable([flagged, { ...emptyReview("ses_b"), status: "reviewed" } as never]);
    expect(flags.rows.map((r) => [r[0], r[1], r[7], r[9]])).toEqual([["ses_a", "needs_review", "speeding", "open"], ["ses_b", "reviewed", null, null]]);
    const notes = notesTable([{ sessionId: "ses_b", text: "Later", authorEmail: null, createdAt: "2026-12-02" }, { sessionId: "ses_a", text: "Spoke to the site lead", authorEmail: "researcher@example.invalid", createdAt: "2026-12-01" }]);
    expect(notes.rows.map((r) => r[0])).toEqual(["ses_a", "ses_b"]);
    // A note is written by a person and read in a spreadsheet: a formula in it is not run.
    expect(toCsv(notes.headers, [["ses_c", null, null, "=HYPERLINK(1)"]])).not.toMatch(/,=HYPERLINK/);
  });

  it("says in the README what is in the ZIP, and plainly when it names children", () => {
    const base = { study: "ybm", createdAt: "2026-12-07T10:00:00Z", createdBy: "admin@example.invalid", scope: "All permitted sessions", dateRange: "All time", filters: [], sessions: 2, files: [{ path: "scores.csv", rows: 3, about: "scores" }], retentionHours: 24 };
    expect(everythingReadme({ ...base, includesIdentity: false })).toContain("Names, dates of birth and home addresses are not in this ZIP");
    expect(everythingReadme({ ...base, includesIdentity: true })).toContain("INCLUDES NAMES, DATES OF BIRTH AND HOME ADDRESSES");
    expect(everythingReadme({ ...base, includesIdentity: false })).toContain("scores.csv (3 rows)");
  });
});
