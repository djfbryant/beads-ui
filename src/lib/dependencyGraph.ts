import type { Dependency, Issue } from "./issues";

export interface GraphNode {
  id: string;
  title: string;
  status?: string;
  issue?: Issue;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  type: string;
  blocking: boolean;
}

export interface DependencyGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export function isBlockingDependencyType(type?: string): boolean {
  return type === "blocks" || type === "conditional-blocks" || type === "waits-for";
}

function dependencyTargetId(dep: Dependency): string | null {
  return dep.depends_on_id ?? dep.depends_on ?? dep.id ?? null;
}

function dependencyType(dep: Dependency): string {
  return dep.dependency_type ?? dep.type ?? "blocks";
}

export function buildDependencyGraph(issues: Issue[]): DependencyGraph {
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();

  for (const issue of issues) {
    nodes.set(issue.id, {
      id: issue.id,
      title: issue.title,
      status: issue.status,
      issue,
    });
  }

  for (const issue of issues) {
    for (const dep of issue.dependencies ?? []) {
      const blockedId = dep.issue_id ?? issue.id;
      const blockerId = dependencyTargetId(dep);
      if (!blockerId || blockerId === blockedId) continue;

      const type = dependencyType(dep);
      const edgeId = `${blockerId}->${blockedId}:${type}`;
      if (edges.has(edgeId)) continue;

      if (!nodes.has(blockerId)) {
        nodes.set(blockerId, {
          id: blockerId,
          title: dep.title ?? blockerId,
        });
      }

      edges.set(edgeId, {
        id: edgeId,
        from: blockerId,
        to: blockedId,
        type,
        blocking: isBlockingDependencyType(type),
      });
    }
  }

  return {
    nodes: [...nodes.values()].sort((a, b) => a.id.localeCompare(b.id)),
    edges: [...edges.values()].sort((a, b) => a.id.localeCompare(b.id)),
  };
}

/**
 * Pick the "core starting issue" to place at the center of the orbit graph.
 *
 * Edges point from blocker (`from`) to the thing it blocks (`to`), so the
 * foundational issue is a blocker that nothing else blocks. We score every node
 * by how many other nodes it can reach by following outgoing (blocker→blocked)
 * edges and pick the widest-reaching one, preferring true roots (no incoming
 * edges) and finally a stable id order for ties.
 */
export function chooseCenterId(graph: DependencyGraph): string | undefined {
  if (graph.nodes.length === 0) return undefined;

  const outgoing = new Map<string, string[]>();
  const inDegree = new Map<string, number>();
  for (const node of graph.nodes) {
    outgoing.set(node.id, []);
    inDegree.set(node.id, 0);
  }
  for (const edge of graph.edges) {
    outgoing.get(edge.from)?.push(edge.to);
    inDegree.set(edge.to, (inDegree.get(edge.to) ?? 0) + 1);
  }

  const reachCount = (start: string): number => {
    const seen = new Set<string>([start]);
    const queue = [start];
    while (queue.length > 0) {
      const current = queue.shift();
      if (current === undefined) break;
      for (const next of outgoing.get(current) ?? []) {
        if (seen.has(next)) continue;
        seen.add(next);
        queue.push(next);
      }
    }
    return seen.size - 1;
  };

  let best: string | undefined;
  let bestReach = -1;
  let bestIsRoot = false;
  for (const node of graph.nodes) {
    const reach = reachCount(node.id);
    const isRoot = (inDegree.get(node.id) ?? 0) === 0;
    const better =
      reach > bestReach ||
      (reach === bestReach && isRoot && !bestIsRoot) ||
      (reach === bestReach && isRoot === bestIsRoot && (best === undefined || node.id.localeCompare(best) < 0));
    if (better) {
      best = node.id;
      bestReach = reach;
      bestIsRoot = isRoot;
    }
  }

  return best;
}
