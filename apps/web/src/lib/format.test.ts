import { describe, expect, it } from "vitest";
import { relative } from "./format";

describe("relative times", () => {
  const now = Date.parse("2026-12-08T09:00:00Z");
  it("says how long ago a past time was", () => {
    expect(relative("2026-12-07T20:00:00Z", now)).toBe("13 h ago");
    expect(relative("2026-12-08T08:50:00Z", now)).toBe("10 min ago");
    expect(relative("2026-12-04T09:00:00Z", now)).toBe("4 days ago");
  });
  it("says how long until a time still to come, never a negative number", () => {
    expect(relative("2026-12-08T20:09:00Z", now)).toBe("in 11 h");
    expect(relative("2026-12-08T09:20:00Z", now)).toBe("in 20 min");
    expect(relative("2026-12-08T09:00:20Z", now)).toBe("just now");
  });
});
