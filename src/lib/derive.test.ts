import { describe, expect, it } from "vitest";
import {
  applySort,
  buildRelations,
  computeStats,
  filterIssues,
  isReady,
  type FilterState,
} from "./derive";
import type { Issue } from "./issues";

function issue(id: string, overrides: Partial<Issue> = {}): Issue {
  return { id, title: `Title ${id}`, status: "open", priority: 2, issue_type: "task", ...overrides };
}

function byId(issues: Issue[]): Map<string, Issue> {
  return new Map(issues.map((i) => [i.id, i]));
}

describe("buildRelations", () => {
  it("records blocking edges in both directions", () => {
    const issues = [
      issue("a"),
      issue("b", { dependencies: [{ issue_id: "b", depends_on_id: "a", type: "blocks" }] }),
    ];
    const rel = buildRelations(issues);
    expect(rel.get("b")?.blockedBy).toEqual([{ id: "a", type: "blocks" }]);
    expect(rel.get("a")?.blocks).toEqual([{ id: "b", type: "blocks" }]);
  });

  it("maps parent-child edges to parent and children", () => {
    const issues = [
      issue("epic"),
      issue("child", { dependencies: [{ issue_id: "child", depends_on_id: "epic", type: "parent-child" }] }),
    ];
    const rel = buildRelations(issues);
    expect(rel.get("child")?.parent).toBe("epic");
    expect(rel.get("epic")?.children).toEqual(["child"]);
  });

  it("treats related-style edges as bidirectional", () => {
    const issues = [
      issue("a"),
      issue("b", { dependencies: [{ issue_id: "b", depends_on_id: "a", type: "related" }] }),
    ];
    const rel = buildRelations(issues);
    expect(rel.get("a")?.related).toEqual([{ id: "b", type: "related" }]);
    expect(rel.get("b")?.related).toEqual([{ id: "a", type: "related" }]);
  });

  it("ignores self-referential edges", () => {
    const issues = [issue("a", { dependencies: [{ issue_id: "a", depends_on_id: "a", type: "blocks" }] })];
    const rel = buildRelations(issues);
    expect(rel.get("a")?.blockedBy).toEqual([]);
  });
});

describe("isReady", () => {
  it("is true for an open issue with no blockers", () => {
    const issues = [issue("a")];
    expect(isReady(issues[0], byId(issues), buildRelations(issues))).toBe(true);
  });

  it("is false when a blocking dependency is still open", () => {
    const issues = [
      issue("a", { status: "open" }),
      issue("b", { dependencies: [{ issue_id: "b", depends_on_id: "a", type: "blocks" }] }),
    ];
    expect(isReady(issues[1], byId(issues), buildRelations(issues))).toBe(false);
  });

  it("is true once every blocking dependency is closed", () => {
    const issues = [
      issue("a", { status: "closed" }),
      issue("b", { dependencies: [{ issue_id: "b", depends_on_id: "a", type: "blocks" }] }),
    ];
    expect(isReady(issues[1], byId(issues), buildRelations(issues))).toBe(true);
  });

  it("is false for non-open statuses", () => {
    const issues = [issue("a", { status: "in_progress" })];
    expect(isReady(issues[0], byId(issues), buildRelations(issues))).toBe(false);
  });
});

describe("computeStats", () => {
  it("counts statuses, priorities, and ready items", () => {
    const issues = [
      issue("a", { status: "open", priority: 0 }),
      issue("b", { status: "in_progress", priority: 1 }),
      issue("c", { status: "closed", priority: 1 }),
      issue("d", { status: "blocked", priority: 2 }),
    ];
    const stats = computeStats(issues, buildRelations(issues));
    expect(stats.total).toBe(4);
    expect(stats.open).toBe(1);
    expect(stats.inProgress).toBe(1);
    expect(stats.blocked).toBe(1);
    expect(stats.closed).toBe(1);
    expect(stats.ready).toBe(1);
    expect(stats.byPriority).toEqual([
      { key: 0, count: 1 },
      { key: 1, count: 2 },
      { key: 2, count: 1 },
    ]);
  });
});

const baseFilter: FilterState = {
  search: "",
  statuses: new Set(),
  types: new Set(),
  priorities: new Set(),
  readyOnly: false,
};

describe("filterIssues", () => {
  const issues = [
    issue("a", { title: "Fix login bug", issue_type: "bug", priority: 0, status: "open" }),
    issue("b", { title: "Add export", issue_type: "feature", priority: 1, status: "in_progress" }),
    issue("c", { title: "Refactor", issue_type: "chore", priority: 2, status: "closed" }),
  ];
  const map = byId(issues);
  const rel = buildRelations(issues);

  it("matches free-text search across id and title", () => {
    const result = filterIssues(issues, { ...baseFilter, search: "login" }, map, rel);
    expect(result.map((i) => i.id)).toEqual(["a"]);
  });

  it("filters by status set", () => {
    const result = filterIssues(issues, { ...baseFilter, statuses: new Set(["open", "in_progress"]) }, map, rel);
    expect(result.map((i) => i.id)).toEqual(["a", "b"]);
  });

  it("filters by type and priority together", () => {
    const result = filterIssues(
      issues,
      { ...baseFilter, types: new Set(["bug"]), priorities: new Set([0]) },
      map,
      rel,
    );
    expect(result.map((i) => i.id)).toEqual(["a"]);
  });

  it("readyOnly keeps only actionable open issues", () => {
    const result = filterIssues(issues, { ...baseFilter, readyOnly: true }, map, rel);
    expect(result.map((i) => i.id)).toEqual(["a"]);
  });
});

describe("applySort", () => {
  const issues = [
    issue("a", { priority: 2, updated_at: "2026-01-01T00:00:00Z", created_at: "2026-01-01T00:00:00Z" }),
    issue("b", { priority: 0, updated_at: "2026-03-01T00:00:00Z", created_at: "2026-02-01T00:00:00Z" }),
    issue("c", { priority: 1, updated_at: "2026-02-01T00:00:00Z", created_at: "2026-03-01T00:00:00Z" }),
  ];

  it("leaves order untouched for smart sort", () => {
    expect(applySort(issues, "smart").map((i) => i.id)).toEqual(["a", "b", "c"]);
  });

  it("orders by ascending priority", () => {
    expect(applySort(issues, "priority").map((i) => i.id)).toEqual(["b", "c", "a"]);
  });

  it("orders by most recently updated", () => {
    expect(applySort(issues, "updated").map((i) => i.id)).toEqual(["b", "c", "a"]);
  });

  it("orders by most recently created", () => {
    expect(applySort(issues, "created").map((i) => i.id)).toEqual(["c", "b", "a"]);
  });

  it("does not mutate the input array", () => {
    const input = [...issues];
    applySort(input, "priority");
    expect(input.map((i) => i.id)).toEqual(["a", "b", "c"]);
  });
});
