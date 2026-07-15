import { describe, it, expect } from "vitest";
import { parseIssuesJsonl, sortIssues } from "./issues";
import type { Issue } from "./issues";

describe("parseIssuesJsonl", () => {
  it("parses a single JSONL line into one issue", () => {
    const line = JSON.stringify({
      id: "bd-main-idj",
      title: "Pattern-collapse pass",
      status: "in_progress",
      priority: 2,
    });

    const issues = parseIssuesJsonl(line);

    expect(issues).toHaveLength(1);
    expect(issues[0].id).toBe("bd-main-idj");
    expect(issues[0].title).toBe("Pattern-collapse pass");
  });

  it("ignores blank lines and trailing newline", () => {
    const a = JSON.stringify({ id: "a", title: "A" });
    const b = JSON.stringify({ id: "b", title: "B" });

    const issues = parseIssuesJsonl(`${a}\n\n${b}\n`);

    expect(issues.map((i) => i.id)).toEqual(["a", "b"]);
  });

  it("skips malformed lines instead of throwing", () => {
    const good = JSON.stringify({ id: "good", title: "Good" });

    const issues = parseIssuesJsonl(`${good}\n{not valid json`);

    expect(issues).toHaveLength(1);
    expect(issues[0].id).toBe("good");
  });

  it("skips metadata header records that are not issues", () => {
    const header = JSON.stringify({ _schema: "beads-jsonl/1", _sort: "stable-v1" });
    const issue = JSON.stringify({ id: "bd-123", title: "Real issue" });

    const issues = parseIssuesJsonl(`${header}\n${issue}`);

    expect(issues.map((i) => i.id)).toEqual(["bd-123"]);
  });
});

describe("sortIssues", () => {
  const make = (over: Partial<Issue>): Issue => ({ id: "x", title: "x", ...over });

  it("orders blockers before the issues they block", () => {
    const sorted = sortIssues([
      make({ id: "bd-3", dependencies: [{ depends_on_id: "bd-2", type: "blocks" }] }),
      make({ id: "bd-1" }),
      make({ id: "bd-2", dependencies: [{ depends_on_id: "bd-1", type: "blocks" }] }),
    ]);

    expect(sorted.map((i) => i.id)).toEqual(["bd-1", "bd-2", "bd-3"]);
  });

  it("uses natural id order when issues do not block each other", () => {
    const sorted = sortIssues([
      make({ id: "slug-invoicing-10" }),
      make({ id: "slug-invoicing-2" }),
      make({ id: "slug-invoicing-1" }),
    ]);

    expect(sorted.map((i) => i.id)).toEqual(["slug-invoicing-1", "slug-invoicing-2", "slug-invoicing-10"]);
  });

  it("ignores non-blocking dependency types for list order", () => {
    const sorted = sortIssues([
      make({ id: "bd-2", dependencies: [{ depends_on_id: "bd-1", type: "related" }] }),
      make({ id: "bd-1" }),
    ]);

    expect(sorted.map((i) => i.id)).toEqual(["bd-1", "bd-2"]);
  });

  it("does not mutate the input array", () => {
    const input = [make({ id: "b" }), make({ id: "a" })];
    const before = input.map((i) => i.id);

    sortIssues(input);

    expect(input.map((i) => i.id)).toEqual(before);
  });
});
