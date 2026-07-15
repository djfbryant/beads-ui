import { describe, expect, it } from "vitest";
import { buildDependencyGraph, isBlockingDependencyType } from "./dependencyGraph";
import type { Issue } from "./issues";

function issue(overrides: Partial<Issue>): Issue {
  return { id: "bd-x", title: "Issue", ...overrides };
}

describe("buildDependencyGraph", () => {
  it("draws dependency edges from blocker to blocked issue", () => {
    const graph = buildDependencyGraph([
      issue({ id: "bd-a", title: "Foundation" }),
      issue({
        id: "bd-b",
        title: "Feature",
        dependencies: [{ depends_on_id: "bd-a", type: "blocks" }],
      }),
    ]);

    expect(graph.edges).toEqual([
      {
        id: "bd-a->bd-b:blocks",
        from: "bd-a",
        to: "bd-b",
        type: "blocks",
        blocking: true,
      },
    ]);
  });

  it("accepts bd show --json style embedded dependency issues", () => {
    const graph = buildDependencyGraph([
      issue({
        id: "bd-child",
        title: "Child",
        dependencies: [{ id: "bd-parent", title: "Parent", dependency_type: "parent-child" }],
      }),
    ]);

    expect(graph.nodes.map((node) => node.id)).toEqual(["bd-child", "bd-parent"]);
    expect(graph.edges.map((edge) => [edge.from, edge.to, edge.type])).toEqual([
      ["bd-parent", "bd-child", "parent-child"],
    ]);
  });

  it("deduplicates edges emitted by multiple records", () => {
    const graph = buildDependencyGraph([
      issue({
        id: "bd-b",
        title: "Feature",
        dependencies: [
          { depends_on_id: "bd-a", type: "blocks" },
          { issue_id: "bd-b", depends_on_id: "bd-a", type: "blocks" },
        ],
      }),
    ]);

    expect(graph.edges).toHaveLength(1);
  });
});

describe("isBlockingDependencyType", () => {
  it("matches Beads hard blocking relationship types", () => {
    expect(isBlockingDependencyType("blocks")).toBe(true);
    expect(isBlockingDependencyType("conditional-blocks")).toBe(true);
    expect(isBlockingDependencyType("waits-for")).toBe(true);
    expect(isBlockingDependencyType("parent-child")).toBe(false);
    expect(isBlockingDependencyType("related")).toBe(false);
  });
});
