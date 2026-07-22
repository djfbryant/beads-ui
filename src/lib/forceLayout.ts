import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import type { GraphEdge, GraphNode } from "./dependencyGraph";

export interface ForcePosition {
  x: number;
  y: number;
}

interface ForceNode extends SimulationNodeDatum {
  id: string;
}

interface ForceLink extends SimulationLinkDatum<ForceNode> {
  source: string | ForceNode;
  target: string | ForceNode;
}

export interface ForceLayoutOptions {
  nodeWidth: number;
  nodeHeight: number;
}

/**
 * Resolve a stable force-directed layout up-front so the graph opens settled,
 * while React Flow can still let people drag individual nodes afterwards.
 */
export function layoutForceGraph(
  graphNodes: GraphNode[],
  graphEdges: GraphEdge[],
  { nodeWidth, nodeHeight }: ForceLayoutOptions,
): Map<string, ForcePosition> {
  if (graphNodes.length === 0) return new Map();

  const nodes: ForceNode[] = graphNodes.map((node) => ({ id: node.id }));
  const links: ForceLink[] = graphEdges.map((edge) => ({ source: edge.from, target: edge.to }));
  const collisionRadius = Math.hypot(nodeWidth, nodeHeight) / 2 + 18;
  const linkDistance = Math.max(nodeWidth * 1.15, 260);

  const simulation = forceSimulation(nodes)
    .force(
      "link",
      forceLink<ForceNode, ForceLink>(links)
        .id((node) => node.id)
        .distance(linkDistance)
        .strength(0.42),
    )
    .force("charge", forceManyBody<ForceNode>().strength(-850).distanceMax(linkDistance * 4))
    .force("collision", forceCollide<ForceNode>(collisionRadius).strength(1).iterations(3))
    .force("center", forceCenter(0, 0))
    .force("x", forceX<ForceNode>(0).strength(0.025))
    .force("y", forceY<ForceNode>(0).strength(0.025))
    .stop();

  // D3's default seeded random source makes this deterministic for a stable
  // node/edge order, avoiding a graph that jumps around on every refresh.
  for (let tick = 0; tick < 360; tick += 1) simulation.tick();
  simulation.stop();

  const minX = Math.min(...nodes.map((node) => node.x ?? 0));
  const maxX = Math.max(...nodes.map((node) => node.x ?? 0));
  const minY = Math.min(...nodes.map((node) => node.y ?? 0));
  const maxY = Math.max(...nodes.map((node) => node.y ?? 0));
  const offsetX = (minX + maxX) / 2;
  const offsetY = (minY + maxY) / 2;

  return new Map(
    nodes.map((node) => [
      node.id,
      {
        x: (node.x ?? 0) - offsetX,
        y: (node.y ?? 0) - offsetY,
      },
    ]),
  );
}
