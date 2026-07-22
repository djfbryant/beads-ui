import { describe, expect, it } from "vitest";
import type { GraphEdge, GraphNode } from "./dependencyGraph";
import { layoutForceGraph } from "./forceLayout";

const nodeSize = { nodeWidth: 240, nodeHeight: 84 };

function nodes(...ids: string[]): GraphNode[] {
  return ids.map((id) => ({ id, title: id }));
}

function edge(from: string, to: string): GraphEdge {
  return { id: `${from}->${to}:blocks`, from, to, type: "blocks", blocking: true };
}

describe("layoutForceGraph", () => {
  it("produces a stable position for every graph node", () => {
    const graphNodes = nodes("bd-a", "bd-b", "bd-c", "bd-d");
    const graphEdges = [edge("bd-a", "bd-b"), edge("bd-a", "bd-c"), edge("bd-c", "bd-d")];

    const first = layoutForceGraph(graphNodes, graphEdges, nodeSize);
    const second = layoutForceGraph(graphNodes, graphEdges, nodeSize);

    expect([...first.keys()]).toEqual(graphNodes.map((node) => node.id));
    expect([...first.entries()]).toEqual([...second.entries()]);
  });

  it("keeps dense, connected cards from overlapping", () => {
    const graphNodes = nodes("bd-a", "bd-b", "bd-c", "bd-d", "bd-e", "bd-f", "bd-g", "bd-h");
    const graphEdges = graphNodes.slice(1).map((node) => edge("bd-a", node.id));
    const positions = layoutForceGraph(graphNodes, graphEdges, nodeSize);

    for (let left = 0; left < graphNodes.length; left += 1) {
      for (let right = left + 1; right < graphNodes.length; right += 1) {
        const a = positions.get(graphNodes[left].id);
        const b = positions.get(graphNodes[right].id);
        expect(a).toBeDefined();
        expect(b).toBeDefined();
        const overlaps =
          Math.abs((a?.x ?? 0) - (b?.x ?? 0)) < nodeSize.nodeWidth &&
          Math.abs((a?.y ?? 0) - (b?.y ?? 0)) < nodeSize.nodeHeight;
        expect(overlaps).toBe(false);
      }
    }
  });
});
