import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Move, RotateCcw } from "lucide-react";
import {
  Background,
  Controls,
  getStraightPath,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useInternalNode,
  useNodesState,
  useReactFlow,
  type Edge as FlowEdge,
  type EdgeProps,
  type InternalNode,
  type Node as FlowNode,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { buildDependencyGraph, chooseCenterId, type GraphNode } from "../lib/dependencyGraph";
import { layoutForceGraph } from "../lib/forceLayout";
import type { Issue } from "../lib/issues";

const graphNodeWidth = 240;
const graphNodeHeight = 84;

function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}

type IssueNodeData = {
  graphNode: GraphNode;
  isHub: boolean;
  onIssueSelect: (issue: Issue) => void;
};

type IssueFlowNode = FlowNode<IssueNodeData, "issue">;

function statusDotTone(status?: string): string {
  switch (status) {
    case "in_progress":
    case "hooked":
      return "bg-grass";
    case "blocked":
      return "bg-rose";
    case "closed":
      return "bg-muted/50";
    case "deferred":
      return "bg-amber";
    case "pinned":
      return "bg-violet";
    default:
      return "bg-accent";
  }
}

const IssueGraphNode = memo(function IssueGraphNode({ data }: NodeProps<IssueFlowNode>) {
  const { graphNode, isHub, onIssueSelect } = data;
  const isClickable = Boolean(graphNode.issue);

  return (
    <button
      type="button"
      disabled={!isClickable}
      onClick={() => {
        if (graphNode.issue) onIssueSelect(graphNode.issue);
      }}
      title={isClickable ? "Drag to reposition · click to open" : "Referenced dependency"}
      className={cx(
        "graph-node-card relative block min-h-[84px] w-[240px] rounded-bento border bg-surface px-3.5 py-3 text-left shadow-sm transition-[border-color,box-shadow]",
        isHub
          ? "border-accent ring-4 ring-accent/15"
          : graphNode.status === "closed"
            ? "border-hairline text-muted"
            : "border-hairline text-ink hover:border-accent/60",
        isClickable ? "cursor-grab active:cursor-grabbing" : "cursor-default opacity-75",
      )}
    >
      <Handle type="target" position={Position.Top} className="opacity-0" />
      <div className="flex items-center gap-2">
        <span className={cx("h-2 w-2 shrink-0 rounded-full", statusDotTone(graphNode.status))} />
        <span className="min-w-0 flex-1 truncate font-mono text-[0.6875rem] font-medium text-muted">{graphNode.id}</span>
        {isHub ? <span className="eyebrow shrink-0">Hub</span> : null}
      </div>
      <div className="mt-1.5 line-clamp-2 text-[0.8125rem] font-semibold leading-[1.15rem]">{graphNode.title}</div>
      <Handle type="source" position={Position.Bottom} className="opacity-0" />
    </button>
  );
});

const nodeTypes = { issue: IssueGraphNode };

function borderPoint(node: InternalNode, other: InternalNode): { x: number; y: number } {
  const halfWidth = (node.measured.width ?? graphNodeWidth) / 2;
  const halfHeight = (node.measured.height ?? graphNodeHeight) / 2;
  const centerX = node.internals.positionAbsolute.x + halfWidth;
  const centerY = node.internals.positionAbsolute.y + halfHeight;
  const otherX = other.internals.positionAbsolute.x + (other.measured.width ?? graphNodeWidth) / 2;
  const otherY = other.internals.positionAbsolute.y + (other.measured.height ?? graphNodeHeight) / 2;
  const deltaX = otherX - centerX;
  const deltaY = otherY - centerY;
  if (deltaX === 0 && deltaY === 0) return { x: centerX, y: centerY };

  const scale = 1 / Math.max(Math.abs(deltaX) / halfWidth, Math.abs(deltaY) / halfHeight);
  return { x: centerX + deltaX * scale, y: centerY + deltaY * scale };
}

const FloatingEdge = memo(function FloatingEdge({ source, target, markerEnd, style }: EdgeProps) {
  const sourceNode = useInternalNode(source);
  const targetNode = useInternalNode(target);
  if (!sourceNode || !targetNode) return null;

  const start = borderPoint(sourceNode, targetNode);
  const end = borderPoint(targetNode, sourceNode);
  const [path] = getStraightPath({ sourceX: start.x, sourceY: start.y, targetX: end.x, targetY: end.y });
  return <path d={path} fill="none" markerEnd={markerEnd} style={style} className="react-flow__edge-path" />;
});

const edgeTypes = { floating: FloatingEdge };

function makeFlowLayout(
  graphNodes: GraphNode[],
  graphEdges: ReturnType<typeof buildDependencyGraph>["edges"],
  hubId: string | undefined,
  onIssueSelect: (issue: Issue) => void,
) {
  const positionById = layoutForceGraph(graphNodes, graphEdges, {
    nodeWidth: graphNodeWidth,
    nodeHeight: graphNodeHeight,
  });
  const nodes: IssueFlowNode[] = graphNodes.map((graphNode) => {
    const position = positionById.get(graphNode.id) ?? { x: 0, y: 0 };
    return {
      id: graphNode.id,
      type: "issue",
      data: { graphNode, isHub: graphNode.id === hubId, onIssueSelect },
      position: { x: position.x - graphNodeWidth / 2, y: position.y - graphNodeHeight / 2 },
      sourcePosition: Position.Bottom,
      targetPosition: Position.Top,
    };
  });
  const edges: FlowEdge[] = graphEdges.map((edge) => ({
    id: edge.id,
    source: edge.from,
    target: edge.to,
    type: "floating",
    markerEnd: {
      type: MarkerType.ArrowClosed,
      color: edge.blocking ? "#3552d4" : "#6b6f78",
      width: 22,
      height: 22,
    },
    style: {
      stroke: edge.blocking ? "#3552d4" : "#6b6f78",
      strokeWidth: edge.blocking ? 2 : 1.5,
      strokeOpacity: edge.blocking ? 0.58 : 0.35,
    },
  }));
  return { nodes, edges };
}

function FlowGraph({
  initialNodes,
  edges,
  layoutRevision,
}: {
  initialNodes: IssueFlowNode[];
  edges: FlowEdge[];
  layoutRevision: number;
}) {
  const { fitView } = useReactFlow();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [hostSize, setHostSize] = useState({ width: 0, height: 0 });
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<IssueFlowNode>(initialNodes);
  const connectedIds = useMemo(() => {
    if (!hoveredNodeId) return null;
    const ids = new Set<string>([hoveredNodeId]);
    for (const edge of edges) {
      if (edge.source === hoveredNodeId) ids.add(edge.target);
      if (edge.target === hoveredNodeId) ids.add(edge.source);
    }
    return ids;
  }, [edges, hoveredNodeId]);
  const displayNodes = useMemo(
    () =>
      nodes.map((node) => ({
        ...node,
        className: cx("force-graph-node", connectedIds && !connectedIds.has(node.id) && "force-graph-node--dimmed"),
      })),
    [connectedIds, nodes],
  );
  const displayEdges = useMemo(
    () =>
      edges.map((edge) => {
        const isConnected = !hoveredNodeId || edge.source === hoveredNodeId || edge.target === hoveredNodeId;
        return {
          ...edge,
          className: cx("force-graph-edge", !isConnected && "force-graph-edge--dimmed"),
          style: {
            ...edge.style,
            strokeOpacity: hoveredNodeId ? (isConnected ? 0.9 : 0.06) : edge.style?.strokeOpacity,
            strokeWidth: hoveredNodeId && isConnected ? 2.5 : edge.style?.strokeWidth,
          },
        };
      }),
    [edges, hoveredNodeId],
  );

  useLayoutEffect(() => {
    if (!hostRef.current) return undefined;
    const updateSize = () => {
      const rect = hostRef.current?.getBoundingClientRect();
      setHostSize({ width: Math.round(rect?.width ?? 0), height: Math.round(rect?.height ?? 0) });
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(hostRef.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setNodes(initialNodes);
    if (hostSize.width === 0 || hostSize.height === 0) return undefined;
    const frame = window.requestAnimationFrame(() => {
      void fitView({ padding: 0.16, duration: layoutRevision > 0 ? 450 : 0, minZoom: 0.08, maxZoom: 1 });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [fitView, hostSize.height, hostSize.width, initialNodes, layoutRevision, setNodes]);

  return (
    <div ref={hostRef} className="min-h-0 flex-1">
      {hostSize.width > 0 && hostSize.height > 0 ? (
        <ReactFlow
          nodes={displayNodes}
          edges={displayEdges}
          onNodesChange={onNodesChange}
          onNodeMouseEnter={(_, node) => setHoveredNodeId(node.id)}
          onNodeMouseLeave={() => setHoveredNodeId(null)}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          fitView
          fitViewOptions={{ padding: 0.16, minZoom: 0.08, maxZoom: 1 }}
          minZoom={0.05}
          maxZoom={2.75}
          nodesDraggable
          nodesConnectable={false}
          elementsSelectable={false}
          panOnDrag={[1, 2]}
          selectionOnDrag={false}
          proOptions={{ hideAttribution: true }}
          style={{ width: hostSize.width, height: hostSize.height, background: "transparent" }}
        >
          <Background color="#dcdad4" gap={24} />
          <Controls showInteractive={false} position="bottom-left" />
          <MiniMap
            pannable
            zoomable
            position="bottom-right"
            nodeColor="#dcdad4"
            maskColor="rgba(244, 243, 239, 0.72)"
            className="hidden sm:block"
          />
        </ReactFlow>
      ) : null}
    </div>
  );
}

export default function GraphView({ issues, onIssueSelect }: { issues: Issue[]; onIssueSelect: (issue: Issue) => void }) {
  const graph = useMemo(() => buildDependencyGraph(issues), [issues]);
  const [layoutRevision, setLayoutRevision] = useState(0);
  const connectedIds = useMemo(
    () => new Set(graph.edges.flatMap((edge) => [edge.from, edge.to])),
    [graph.edges],
  );
  const connectedNodes = useMemo(
    () => graph.nodes.filter((node) => connectedIds.has(node.id)),
    [connectedIds, graph.nodes],
  );
  const hubId = useMemo(
    () => chooseCenterId({ nodes: connectedNodes, edges: graph.edges }),
    [connectedNodes, graph.edges],
  );
  const layout = useMemo(
    () => makeFlowLayout(connectedNodes, graph.edges, hubId, onIssueSelect),
    [connectedNodes, graph.edges, hubId, layoutRevision, onIssueSelect],
  );

  if (graph.edges.length === 0) {
    return (
      <div className="rounded-bento border border-hairline p-6 text-sm text-muted">
        No dependency edges are present in this tracker export yet.
      </div>
    );
  }

  return (
    <section className="flex h-[calc(100dvh-300px)] min-h-[460px] max-h-[800px] flex-1 flex-col overflow-hidden rounded-bento border border-hairline">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-hairline px-5 py-3 text-sm">
        <div>
          <div className="font-medium text-ink">{graph.edges.length} relationships across {connectedNodes.length} items</div>
          <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
            <Move size={12} /> Drag nodes to fine-tune · hover to trace direct relationships
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-xs text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full border-2 border-accent" /> hub
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-5 bg-accent" /> blocks
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-5 bg-muted" /> related
          </span>
          <button
            type="button"
            onClick={() => setLayoutRevision((revision) => revision + 1)}
            className="inline-flex items-center gap-1.5 rounded-full border border-hairline px-2.5 py-1 text-ink hover:border-accent hover:text-accent"
            title="Restore the force-directed layout"
          >
            <RotateCcw size={12} /> Re-layout
          </button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        <ReactFlowProvider>
          <FlowGraph initialNodes={layout.nodes} edges={layout.edges} layoutRevision={layoutRevision} />
        </ReactFlowProvider>
      </div>
    </section>
  );
}
