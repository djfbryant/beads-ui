import { describe, expect, it } from "vitest";
import { summarizeActivity } from "./activitySummary";
import type { Issue } from "./issues";

const NOW = new Date("2026-08-02T12:00:00.000Z").getTime();
const LAST_VISIT = "2026-07-30T12:00:00.000Z";

function issue(overrides: Partial<Issue> & { id: string }): Issue {
  return { title: `Title ${overrides.id}`, ...overrides };
}

describe("summarizeActivity", () => {
  it("ignores beads that predate the last visit", () => {
    const summary = summarizeActivity(
      [issue({ id: "a-1", updated_at: "2026-07-01T09:00:00.000Z" })],
      LAST_VISIT,
      NOW,
    );

    expect(summary.changes).toEqual([]);
    expect(summary.headline).toBe("Nothing has changed since you last opened this project.");
  });

  it("reports a closed bead as closed even when it was also created in the window", () => {
    const summary = summarizeActivity(
      [
        issue({
          id: "a-1",
          status: "closed",
          created_at: "2026-07-31T09:00:00.000Z",
          closed_at: "2026-08-01T09:00:00.000Z",
        }),
      ],
      LAST_VISIT,
      NOW,
    );

    expect(summary.changes.map((change) => change.kind)).toEqual(["closed"]);
    expect(summary.counts.created).toBe(0);
  });

  it("prefers 'started' over 'created' so in-flight work reads as in-flight", () => {
    const summary = summarizeActivity(
      [
        issue({
          id: "a-1",
          status: "in_progress",
          created_at: "2026-07-31T09:00:00.000Z",
          started_at: "2026-08-01T09:00:00.000Z",
        }),
      ],
      LAST_VISIT,
      NOW,
    );

    expect(summary.changes.map((change) => change.kind)).toEqual(["started"]);
  });

  it("orders by significance first, then recency", () => {
    const summary = summarizeActivity(
      [
        issue({ id: "a-1", updated_at: "2026-08-02T09:00:00.000Z" }),
        issue({ id: "a-2", created_at: "2026-07-31T09:00:00.000Z" }),
        issue({ id: "a-3", created_at: "2026-08-01T09:00:00.000Z" }),
        issue({ id: "a-4", status: "closed", closed_at: "2026-07-31T08:00:00.000Z" }),
      ],
      LAST_VISIT,
      NOW,
    );

    expect(summary.changes.map((change) => change.issue.id)).toEqual(["a-4", "a-3", "a-2", "a-1"]);
  });

  it("phrases the headline from the counts", () => {
    const summary = summarizeActivity(
      [
        issue({ id: "a-1", status: "closed", closed_at: "2026-08-01T09:00:00.000Z" }),
        issue({ id: "a-2", status: "closed", closed_at: "2026-08-01T10:00:00.000Z" }),
        issue({ id: "a-3", created_at: "2026-08-01T11:00:00.000Z" }),
      ],
      LAST_VISIT,
      NOW,
    );

    expect(summary.headline).toBe("You closed 2 beads and opened 1 new bead since you last opened it.");
  });

  it("falls back to a one-week window on a first visit", () => {
    const summary = summarizeActivity(
      [
        issue({ id: "a-1", created_at: "2026-07-29T09:00:00.000Z" }),
        issue({ id: "a-2", created_at: "2026-07-01T09:00:00.000Z" }),
      ],
      null,
      NOW,
    );

    expect(summary.sinceKnown).toBe(false);
    expect(summary.since).toBe("2026-07-26T12:00:00.000Z");
    expect(summary.changes.map((change) => change.issue.id)).toEqual(["a-1"]);
    expect(summary.headline).toBe("You opened 1 new bead in the last week.");
  });

  it("tolerates missing and unparseable timestamps", () => {
    const summary = summarizeActivity(
      [issue({ id: "a-1" }), issue({ id: "a-2", updated_at: "not a date" })],
      LAST_VISIT,
      NOW,
    );

    expect(summary.changes).toEqual([]);
  });
});
