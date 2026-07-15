import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDownUp,
  CalendarClock,
  CircleDot,
  Clock,
  FileText,
  FolderOpen,
  GitBranch,
  Layers,
  LoaderCircle,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Timer,
  User,
  X,
} from "lucide-react";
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
  useReactFlow,
  type Edge as FlowEdge,
  type EdgeProps,
  type InternalNode,
  type Node as FlowNode,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useIssues } from "./hooks/useIssues";
import { useTypeOverrides } from "./hooks/useTypeOverrides";
import { buildDependencyGraph, chooseCenterId, type GraphNode } from "./lib/dependencyGraph";
import {
  applySort,
  buildRelations,
  computeStats,
  filterIssues,
  isReady,
  type FilterState,
  type RelatedRef,
  type RelationIndex,
  type SortKey,
} from "./lib/derive";
import type { Issue } from "./lib/issues";

function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}

function formatDate(value?: string): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "2-digit" }).format(date);
}

function formatRelative(value?: string): string {
  if (!value) return "—";
  const then = new Date(value).getTime();
  if (Number.isNaN(then)) return value;
  const diff = Date.now() - then;
  const mins = Math.round(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.round(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.round(months / 12)}y ago`;
}

function issueType(issue: Issue): string {
  const candidate = issue.issue_type ?? (issue as Issue & { type?: string }).type;
  return candidate ?? "task";
}

function statusLabel(status?: string): string {
  return (status ?? "open").replace(/_/g, " ");
}

/** Each status gets its own colour for at-a-glance scanning. */
function statusColor(status?: string): string {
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

function statusTextColor(status?: string): string {
  switch (status) {
    case "in_progress":
    case "hooked":
      return "text-grass";
    case "blocked":
      return "text-rose";
    case "closed":
      return "text-muted";
    case "deferred":
      return "text-amber";
    case "pinned":
      return "text-violet";
    default:
      return "text-accent";
  }
}

function StatusBadge({ status }: { status?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-1.5 text-sm font-medium", statusTextColor(status))}>
      <span className={cx("h-2 w-2 shrink-0 rounded-full", statusColor(status))} />
      <span className="capitalize">{statusLabel(status)}</span>
    </span>
  );
}

function priorityClass(priority?: number): string {
  if (priority === 0) return "border-rose bg-rose text-surface";
  if (priority === 1) return "border-amber bg-amber/15 text-amber";
  if (priority === 2) return "border-accent bg-accent/10 text-accent";
  return "border-hairline text-muted";
}

function PriorityBadge({ priority }: { priority?: number }) {
  return (
    <span
      className={cx(
        "inline-flex h-5 min-w-[1.75rem] items-center justify-center rounded-md border px-1 font-mono text-xs font-medium",
        priorityClass(priority),
      )}
    >
      {priority === undefined ? "P–" : `P${priority}`}
    </span>
  );
}

/** Type → colour map so bugs, features, epics etc. read differently. */
function typeColor(type: string): string {
  switch (type) {
    case "bug":
      return "border-rose/40 bg-rose/10 text-rose";
    case "feature":
    case "story":
      return "border-violet/40 bg-violet/10 text-violet";
    case "epic":
    case "milestone":
      return "border-amber/40 bg-amber/15 text-amber";
    case "spike":
    case "decision":
      return "border-teal/40 bg-teal/10 text-teal";
    case "chore":
      return "border-hairline bg-ink/[0.04] text-muted";
    default:
      return "border-accent/40 bg-accent/10 text-accent";
  }
}

function TypeBadge({ type }: { type: string }) {
  return (
    <span className={cx("inline-flex items-center rounded-md border px-1.5 py-0.5 font-mono text-[0.6875rem] uppercase tracking-wider", typeColor(type))}>
      {type}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Bento grid primitives
// ---------------------------------------------------------------------------

const SPAN: Record<number, string> = {
  3: "sm:col-span-3",
  4: "sm:col-span-4",
  6: "sm:col-span-6",
  8: "sm:col-span-8",
  12: "sm:col-span-12",
};

function Cell({
  span = 4,
  className,
  children,
}: {
  span?: 3 | 4 | 6 | 8 | 12;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <article
      className={cx(
        "col-span-12 rounded-bento border border-hairline bg-surface p-4 shadow-[0_1px_2px_rgba(26,29,36,0.04),0_2px_8px_rgba(26,29,36,0.05)]",
        SPAN[span],
        className,
      )}
    >
      {children}
    </article>
  );
}

function Stat({ label, value, color = "text-ink" }: { label: string; value: number; color?: string }) {
  return (
    <div className="flex items-baseline gap-2">
      <span className={cx("font-mono text-2xl font-semibold leading-none", color)}>{value}</span>
      <span className="eyebrow">{label}</span>
    </div>
  );
}

function MiniBar({ status, count, total }: { status: string; count: number; total: number }) {
  const pct = total > 0 ? Math.round((count / total) * 100) : 0;
  const label = statusLabel(status);
  return (
    <span className="flex items-center gap-1.5" title={`${label}: ${count}`}>
      <span className={cx("text-xs capitalize", statusTextColor(status))}>{label}</span>
      <span className="h-1 w-10 overflow-hidden rounded-full bg-hairline">
        <span className={cx("block h-full rounded-full", statusColor(status))} style={{ width: `${pct}%` }} />
      </span>
      <span className="font-mono text-[0.6875rem] text-muted">{count}</span>
    </span>
  );
}

function OverviewBento({ issues, relations }: { issues: Issue[]; relations: RelationIndex }) {
  const stats = useMemo(() => computeStats(issues, relations), [issues, relations]);
  return (
    <Cell span={12} className="flex flex-wrap items-center gap-x-6 gap-y-3">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <Stat label="Total" value={stats.total} />
        <Stat label="Ready" value={stats.ready} color="text-grass" />
        <Stat label="Active" value={stats.inProgress} color="text-teal" />
        <Stat label="Blocked" value={stats.blocked} color="text-rose" />
        <Stat label="Closed" value={stats.closed} color="text-muted" />
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1.5 border-l border-hairline pl-6 max-sm:ml-0 max-sm:border-l-0 max-sm:pl-0">
        {stats.byStatus.map(({ key, count }) => (
          <MiniBar key={key} status={key} count={count} total={stats.total} />
        ))}
      </div>
    </Cell>
  );
}

// ---------------------------------------------------------------------------
// Toolbar: search + filter chips + sort
// ---------------------------------------------------------------------------

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        "rounded-full border px-2.5 py-1 text-xs transition-colors duration-150",
        active
          ? "border-accent bg-accent/10 text-accent"
          : "border-hairline text-muted hover:border-muted hover:text-ink",
      )}
    >
      {children}
    </button>
  );
}

function Toolbar({
  filter,
  setFilter,
  sort,
  setSort,
  availableStatuses,
  availableTypes,
  availablePriorities,
}: {
  filter: FilterState;
  setFilter: React.Dispatch<React.SetStateAction<FilterState>>;
  sort: SortKey;
  setSort: (key: SortKey) => void;
  availableStatuses: string[];
  availableTypes: string[];
  availablePriorities: number[];
}) {
  const toggle = <T,>(set: Set<T>, value: T): Set<T> => {
    const next = new Set(set);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    return next;
  };

  return (
    <Cell span={12} className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <div className="flex min-w-[12rem] flex-1 items-center gap-2 rounded-full border border-hairline px-3 py-1.5">
        <Search size={14} className="shrink-0 text-muted" />
        <input
          type="search"
          value={filter.search}
          onChange={(e) => setFilter((f) => ({ ...f, search: e.target.value }))}
          placeholder="Search id, title, owner, label…"
          className="w-full bg-transparent text-sm text-ink placeholder:text-muted focus:outline-none"
        />
      </div>

      {availableStatuses.map((s) => (
        <Chip key={s} active={filter.statuses.has(s)} onClick={() => setFilter((f) => ({ ...f, statuses: toggle(f.statuses, s) }))}>
          <span className="capitalize">{statusLabel(s)}</span>
        </Chip>
      ))}
      {availableTypes.map((t) => (
        <Chip key={t} active={filter.types.has(t)} onClick={() => setFilter((f) => ({ ...f, types: toggle(f.types, t) }))}>
          {t}
        </Chip>
      ))}
      {availablePriorities.map((p) => (
        <Chip key={p} active={filter.priorities.has(p)} onClick={() => setFilter((f) => ({ ...f, priorities: toggle(f.priorities, p) }))}>
          P{p}
        </Chip>
      ))}

      <label className="flex cursor-pointer select-none items-center gap-1.5 text-xs text-muted">
        <input
          type="checkbox"
          checked={filter.readyOnly}
          onChange={(e) => setFilter((f) => ({ ...f, readyOnly: e.target.checked }))}
          className="h-3.5 w-3.5 cursor-pointer rounded border-hairline accent-accent"
        />
        Ready
      </label>
      <label className="flex items-center gap-1 text-xs text-muted">
        <ArrowDownUp size={13} />
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as SortKey)}
          className="cursor-pointer rounded-full border border-hairline bg-transparent py-1 pl-2 pr-6 text-xs text-ink focus:outline-none"
        >
          <option value="smart">Dep order</option>
          <option value="priority">Priority</option>
          <option value="updated">Updated</option>
          <option value="created">Created</option>
          <option value="id">ID</option>
        </select>
      </label>
    </Cell>
  );
}

// ---------------------------------------------------------------------------
// Graph view (retoned to the system palette)
// ---------------------------------------------------------------------------

const graphNodeWidth = 300;
const graphNodeHeight = 108;
const idCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

type IssueNodeData = {
  graphNode: GraphNode;
  isCenter: boolean;
  onIssueSelect: (issue: Issue) => void;
};

type IssueFlowNode = FlowNode<IssueNodeData, "issue">;

function graphNodeTone(status?: string): string {
  if (status === "closed") return "border-hairline bg-surface text-muted";
  return "border-accent/40 bg-accent/[0.06] text-ink";
}

const IssueGraphNode = memo(function IssueGraphNode({ data }: NodeProps<IssueFlowNode>) {
  const { graphNode, isCenter, onIssueSelect } = data;
  const isClickable = Boolean(graphNode.issue);

  return (
    <button
      type="button"
      disabled={!isClickable}
      onClick={() => {
        if (graphNode.issue) onIssueSelect(graphNode.issue);
      }}
      className={cx(
        "relative block min-h-[108px] w-[300px] rounded-bento px-4 py-3 text-left",
        isCenter ? "border-2 border-accent bg-accent/[0.08] text-ink ring-4 ring-accent/15" : cx("border", graphNodeTone(graphNode.status)),
        isClickable ? "cursor-pointer hover:border-accent" : "cursor-default opacity-70",
      )}
    >
      <Handle type="target" position={Position.Top} className="opacity-0" />
      <div className="flex items-center gap-1.5">
        {isCenter ? <span className="eyebrow">Root</span> : null}
        <span className="truncate font-mono text-xs font-medium text-muted">{graphNode.id}</span>
      </div>
      <div className="mt-2 line-clamp-3 text-sm font-semibold leading-5">{graphNode.title}</div>
      <Handle type="source" position={Position.Bottom} className="opacity-0" />
    </button>
  );
});

const nodeTypes = { issue: IssueGraphNode };

function borderPoint(node: InternalNode, other: InternalNode): { x: number; y: number } {
  const w = (node.measured.width ?? graphNodeWidth) / 2;
  const h = (node.measured.height ?? graphNodeHeight) / 2;
  const cx2 = node.internals.positionAbsolute.x + w;
  const cy2 = node.internals.positionAbsolute.y + h;
  const cx1 = other.internals.positionAbsolute.x + (other.measured.width ?? graphNodeWidth) / 2;
  const cy1 = other.internals.positionAbsolute.y + (other.measured.height ?? graphNodeHeight) / 2;

  const dx = cx1 - cx2;
  const dy = cy1 - cy2;
  if (dx === 0 && dy === 0) return { x: cx2, y: cy2 };

  const scale = 1 / Math.max(Math.abs(dx) / w, Math.abs(dy) / h);
  return { x: cx2 + dx * scale, y: cy2 + dy * scale };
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

function layoutFlowGraph(
  graphNodes: GraphNode[],
  graphEdges: ReturnType<typeof buildDependencyGraph>["edges"],
  centerId: string | undefined,
  onIssueSelect: (issue: Issue) => void,
) {
  const sortedNodes = [...graphNodes].sort((a, b) => idCollator.compare(a.id, b.id));
  const selectedCenterId = centerId && graphNodes.some((node) => node.id === centerId) ? centerId : sortedNodes[0]?.id;
  const outgoing = new Map<string, string[]>();
  for (const node of graphNodes) outgoing.set(node.id, []);
  for (const edge of graphEdges) outgoing.get(edge.from)?.push(edge.to);
  for (const targets of outgoing.values()) targets.sort(idCollator.compare);

  const distance = new Map<string, number>();
  if (selectedCenterId) {
    distance.set(selectedCenterId, 0);
    const queue = [selectedCenterId];
    while (queue.length > 0) {
      const nodeId = queue.shift();
      if (!nodeId) break;
      const nextDistance = (distance.get(nodeId) ?? 0) + 1;
      for (const targetId of outgoing.get(nodeId) ?? []) {
        if (distance.has(targetId)) continue;
        distance.set(targetId, nextDistance);
        queue.push(targetId);
      }
    }
  }

  const rings = new Map<number, GraphNode[]>();
  const unreached = sortedNodes.filter((node) => !distance.has(node.id));
  for (const node of sortedNodes) {
    const ring = distance.get(node.id);
    if (ring === undefined) continue;
    rings.set(ring, [...(rings.get(ring) ?? []), node]);
  }
  if (unreached.length > 0) {
    const outerRing = Math.max(1, ...rings.keys()) + 1;
    rings.set(outerRing, unreached);
  }

  const ringGap = 390;
  const center = { x: 0, y: 0 };
  const positionById = new Map<string, { x: number; y: number }>();
  for (const [ring, ringNodes] of [...rings.entries()].sort(([a], [b]) => a - b)) {
    ringNodes.sort((a, b) => idCollator.compare(a.id, b.id));
    if (ring === 0) {
      for (const node of ringNodes) positionById.set(node.id, center);
      continue;
    }

    const radius = ring * ringGap;
    const angleStep = (Math.PI * 2) / ringNodes.length;
    const startAngle = -Math.PI / 2;
    ringNodes.forEach((node, index) => {
      const angle = startAngle + index * angleStep;
      positionById.set(node.id, { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius });
    });
  }

  const nodes: IssueFlowNode[] = graphNodes.map((graphNode) => {
    const position = positionById.get(graphNode.id) ?? center;
    return {
      id: graphNode.id,
      type: "issue",
      data: { graphNode, isCenter: graphNode.id === selectedCenterId, onIssueSelect },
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
      width: 26,
      height: 26,
    },
    style: {
      stroke: edge.blocking ? "#3552d4" : "#6b6f78",
      strokeWidth: edge.blocking ? 2 : 1.5,
      strokeOpacity: edge.blocking ? 0.65 : 0.4,
    },
  }));

  return { nodes, edges };
}

function FlowGraph({ nodes, edges, centerNodeId }: { nodes: IssueFlowNode[]; edges: FlowEdge[]; centerNodeId?: string }) {
  const { fitView } = useReactFlow();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [hostSize, setHostSize] = useState({ width: 0, height: 0 });
  const fittedKeyRef = useRef<string | null>(null);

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
    if (hostSize.width === 0 || hostSize.height === 0) return undefined;
    const fitKey = `${centerNodeId ?? ""}@${hostSize.width}x${hostSize.height}`;
    if (fittedKeyRef.current === fitKey) return undefined;
    const frame = window.requestAnimationFrame(() => {
      void fitView({ padding: 0.12, duration: 0, minZoom: 0.05, maxZoom: 1 });
      fittedKeyRef.current = fitKey;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [centerNodeId, fitView, hostSize]);

  return (
    <div ref={hostRef} className="min-h-0 flex-1">
      {hostSize.width > 0 && hostSize.height > 0 ? (
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          fitView
          fitViewOptions={{ padding: 0.12, minZoom: 0.05, maxZoom: 1 }}
          minZoom={0.05}
          maxZoom={2.5}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          proOptions={{ hideAttribution: true }}
          style={{ width: hostSize.width, height: hostSize.height, background: "transparent" }}
        >
          <Background color="#dcdad4" gap={24} />
          <Controls showInteractive={false} position="bottom-left" />
          <MiniMap pannable zoomable position="bottom-right" nodeColor="#dcdad4" maskColor="rgba(244, 243, 239, 0.72)" className="hidden sm:block" />
        </ReactFlow>
      ) : null}
    </div>
  );
}

function GraphView({ issues, onIssueSelect }: { issues: Issue[]; onIssueSelect: (issue: Issue) => void }) {
  const graph = useMemo(() => buildDependencyGraph(issues), [issues]);
  const centerId = useMemo(() => chooseCenterId(graph), [graph]);
  const layout = useMemo(() => layoutFlowGraph(graph.nodes, graph.edges, centerId, onIssueSelect), [graph, centerId, onIssueSelect]);
  const issueCountWithRelation = graph.nodes.filter((node) =>
    graph.edges.some((edge) => edge.from === node.id || edge.to === node.id),
  ).length;

  if (graph.edges.length === 0) {
    return <Cell span={12} className="text-sm text-muted">No dependency edges are present in this tracker export yet.</Cell>;
  }

  return (
    <section className="flex h-[calc(100dvh-300px)] min-h-[420px] max-h-[760px] flex-1 flex-col overflow-hidden rounded-bento border border-hairline">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline px-5 py-3 text-sm">
        <div className="text-muted">
          {graph.edges.length} relationships across {issueCountWithRelation} items
        </div>
        <div className="flex flex-wrap items-center gap-4 text-xs text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full border-2 border-accent" /> root
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-5 bg-accent" /> blocks
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-5 bg-muted" /> related
          </span>
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        <ReactFlowProvider>
          <FlowGraph nodes={layout.nodes} edges={layout.edges} centerNodeId={centerId} />
        </ReactFlowProvider>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Detail modal
// ---------------------------------------------------------------------------

function DetailSection({ title, children }: { title: string; children?: string }) {
  if (!children?.trim()) return null;
  return (
    <section className="space-y-2">
      <h3 className="eyebrow">{title}</h3>
      <p className="max-w-[68ch] whitespace-pre-wrap text-sm leading-6 text-ink/90">{children}</p>
    </section>
  );
}

function RefList({
  title,
  refs,
  byId,
  onSelectId,
}: {
  title: string;
  refs: RelatedRef[];
  byId: Map<string, Issue>;
  onSelectId: (id: string) => void;
}) {
  if (refs.length === 0) return null;
  return (
    <section className="space-y-2">
      <h3 className="eyebrow">{title}</h3>
      <ul className="flex flex-col gap-1.5">
        {refs.map((ref) => {
          const target = byId.get(ref.id);
          return (
            <li key={`${ref.id}:${ref.type}`}>
              <button
                type="button"
                disabled={!target}
                onClick={() => target && onSelectId(ref.id)}
                className={cx(
                  "flex w-full items-center gap-2.5 rounded-md border border-hairline px-3 py-2 text-left text-sm",
                  target ? "hover:border-accent" : "cursor-default opacity-70",
                )}
              >
                <span className={cx("h-2 w-2 shrink-0 rounded-full", statusColor(target?.status))} />
                <span className="font-mono text-xs text-muted">{ref.id}</span>
                <span className="min-w-0 flex-1 truncate text-ink">{target?.title ?? "(not in this view)"}</span>
                {ref.type !== "blocks" && ref.type !== "parent-child" ? <TypeBadge type={ref.type} /> : null}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function MetaItem({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-center gap-2 text-sm text-ink/90">
      <span className="text-muted">{icon}</span>
      <span className="text-muted">{label}:</span>
      <span className="truncate">{value}</span>
    </div>
  );
}

const DOC_TYPES = new Set(["adr", "prd", "doc", "rfc", "other"]);
const CLASSIFY_OPTIONS = ["adr", "prd", "other"] as const;

function IssueModal({
  issue,
  relations,
  byId,
  localOverride,
  onSelectId,
  onClassify,
  onRemoveClassification,
  onClose,
}: {
  issue: Issue;
  relations: RelationIndex;
  byId: Map<string, Issue>;
  localOverride: string | undefined;
  onSelectId: (id: string) => void;
  onClassify: (type: string) => void;
  onRemoveClassification: () => void;
  onClose: () => void;
}) {
  const rel = relations.get(issue.id);
  const parent = rel?.parent;
  const nativeDocType = DOC_TYPES.has((issue.issue_type ?? "").toLowerCase()) ? issue.issue_type : undefined;
  const estimate = issue.estimated_minutes;

  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-ink/35 p-4" onClick={onClose}>
      <article
        className="max-h-[90vh] w-full max-w-3xl overflow-hidden rounded-bento border border-hairline bg-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-start justify-between gap-4 border-b border-hairline p-6">
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="eyebrow">{issueType(issue)}</span>
              <span className="font-mono text-xs text-muted">{issue.id}</span>
            </div>
            <h2 className="text-xl font-semibold leading-7 text-ink">{issue.title}</h2>
            <div className="flex flex-wrap items-center gap-3">
              <StatusBadge status={issue.status} />
              <PriorityBadge priority={issue.priority} />
              {isReady(issue, byId, relations) ? <span className="eyebrow">Ready</span> : null}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-md border border-hairline text-muted hover:text-ink"
            aria-label="Close issue details"
          >
            <X size={18} />
          </button>
        </header>

        <div className="max-h-[calc(90vh-132px)] space-y-6 overflow-y-auto p-6">
          <div className="grid gap-2.5 sm:grid-cols-2">
            <MetaItem icon={<User size={15} />} label="Owner" value={issue.owner ?? issue.assignee ?? "Unassigned"} />
            <MetaItem icon={<GitBranch size={15} />} label="Deps" value={`${issue.dependency_count ?? rel?.blockedBy.length ?? 0} blocking · ${issue.dependent_count ?? rel?.blocks.length ?? 0} dependents`} />
            <MetaItem icon={<Clock size={15} />} label="Updated" value={`${formatDate(issue.updated_at)} (${formatRelative(issue.updated_at)})`} />
            <MetaItem icon={<CalendarClock size={15} />} label="Created" value={formatDate(issue.created_at)} />
            {issue.started_at ? <MetaItem icon={<Clock size={15} />} label="Started" value={formatDate(issue.started_at)} /> : null}
            {issue.closed_at ? <MetaItem icon={<Clock size={15} />} label="Closed" value={formatDate(issue.closed_at)} /> : null}
            {issue.due_at ? <MetaItem icon={<CalendarClock size={15} />} label="Due" value={formatDate(issue.due_at)} /> : null}
            {typeof estimate === "number" ? <MetaItem icon={<Timer size={15} />} label="Estimate" value={`${estimate} min`} /> : null}
          </div>

          {parent ? (
            <RefList title="Parent" refs={[{ id: parent, type: "parent-child" }]} byId={byId} onSelectId={onSelectId} />
          ) : null}
          <RefList title="Blocked by" refs={rel?.blockedBy ?? []} byId={byId} onSelectId={onSelectId} />
          <RefList title="Blocks" refs={rel?.blocks ?? []} byId={byId} onSelectId={onSelectId} />
          <RefList
            title="Children"
            refs={(rel?.children ?? []).map((id) => ({ id, type: "parent-child" }))}
            byId={byId}
            onSelectId={onSelectId}
          />
          <RefList title="Related" refs={rel?.related ?? []} byId={byId} onSelectId={onSelectId} />

          <DetailSection title="Description">{issue.description}</DetailSection>
          <DetailSection title="Design">{issue.design}</DetailSection>
          <DetailSection title="Acceptance Criteria">{issue.acceptance_criteria}</DetailSection>
          <DetailSection title="Notes">{issue.notes}</DetailSection>
          {issue.status === "closed" ? <DetailSection title="Close Reason">{issue.close_reason}</DetailSection> : null}

          {issue.comments && issue.comments.length > 0 ? (
            <section className="space-y-2">
              <h3 className="eyebrow">Comments ({issue.comments.length})</h3>
              <ul className="flex flex-col gap-3">
                {issue.comments.map((comment, i) => (
                  <li key={comment.id ?? i} className="rounded-md border border-hairline p-3">
                    <div className="mb-1 flex items-center gap-2 text-xs text-muted">
                      <span className="font-medium text-ink">{comment.author ?? "unknown"}</span>
                      <span>{formatRelative(comment.created_at)}</span>
                    </div>
                    <p className="whitespace-pre-wrap text-sm leading-6 text-ink/90">{comment.text}</p>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {issue.labels && issue.labels.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {issue.labels.map((label) => (
                <span key={label} className="rounded-md border border-hairline px-2 py-1 text-xs text-muted">
                  {label}
                </span>
              ))}
            </div>
          ) : null}

          {!nativeDocType ? (
            <div className="border-t border-hairline pt-5">
              <p className="eyebrow mb-2">Classify as document</p>
              {localOverride ? (
                <div className="flex items-center gap-3">
                  <span className="rounded-md border border-accent px-2 py-1 text-xs font-medium uppercase text-accent">{localOverride}</span>
                  <button type="button" onClick={onRemoveClassification} className="text-xs text-muted underline hover:text-ink">
                    Remove
                  </button>
                </div>
              ) : (
                <div className="flex gap-2">
                  {CLASSIFY_OPTIONS.map((type) => (
                    <button
                      key={type}
                      type="button"
                      onClick={() => onClassify(type)}
                      className="rounded-md border border-hairline px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted hover:border-accent hover:text-accent"
                    >
                      {type}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : null}
        </div>
      </article>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Issue list
// ---------------------------------------------------------------------------

function IssueTable({
  issues,
  byId,
  relations,
  onSelect,
}: {
  issues: Issue[];
  byId: Map<string, Issue>;
  relations: RelationIndex;
  onSelect: (issue: Issue) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-bento border border-hairline bg-surface shadow-[0_1px_2px_rgba(26,29,36,0.04),0_2px_8px_rgba(26,29,36,0.05)]">
      <table className="w-full min-w-[1100px] table-fixed text-left text-sm">
        <thead className="border-b border-hairline text-xs">
          <tr className="[&>th]:px-4 [&>th]:py-3 [&>th]:font-mono [&>th]:font-medium [&>th]:uppercase [&>th]:tracking-wider [&>th]:text-muted">
            <th scope="col" className="w-32">ID</th>
            <th scope="col" className="w-14">Pri</th>
            <th scope="col" className="w-24">Type</th>
            <th scope="col">Summary</th>
            <th scope="col" className="w-40">Owner</th>
            <th scope="col" className="w-36">Status</th>
            <th scope="col" className="w-28">Updated</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-hairline">
          {issues.map((issue) => (
            <tr
              key={issue.id}
              onClick={() => onSelect(issue)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelect(issue);
                }
              }}
              tabIndex={0}
              className="cursor-pointer transition-colors duration-150 hover:bg-ink/[0.03] focus:bg-ink/[0.03] focus:outline-none"
              aria-label={`Open details for ${issue.id}`}
            >
              <td className="px-4 py-3 align-top font-mono text-xs text-muted">{issue.id}</td>
              <td className="px-4 py-3 align-top"><PriorityBadge priority={issue.priority} /></td>
              <td className="px-4 py-3 align-top"><TypeBadge type={issueType(issue)} /></td>
              <td className="min-w-0 px-4 py-3 align-top">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="min-w-0 truncate font-medium text-ink">{issue.title}</span>
                  {isReady(issue, byId, relations) ? <span className="eyebrow shrink-0">Ready</span> : null}
                </div>
              </td>
              <td className="px-4 py-3 align-top text-muted">
                <span className="block truncate">{issue.owner ?? issue.assignee ?? "—"}</span>
              </td>
              <td className="px-4 py-3 align-top"><StatusBadge status={issue.status} /></td>
              <td className="px-4 py-3 align-top text-muted">{formatRelative(issue.updated_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

type Page = "list" | "graph" | "docs";

function isDoc(issue: Issue, overrides: Record<string, string>): boolean {
  const type = overrides[issue.id] ?? issue.issue_type ?? "";
  return DOC_TYPES.has(type.toLowerCase());
}

const emptyFilter: FilterState = {
  search: "",
  statuses: new Set(),
  types: new Set(),
  priorities: new Set(),
  readyOnly: false,
};

export default function App() {
  const { issues, dir, path, error, loading, live, source, canSelectLocalFolder, usesNativeDirectoryPicker, selectLocalFolder, selectLocalFiles, useServerFolder, refresh } = useIssues();
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const { overrides, setOverride, clearOverride } = useTypeOverrides();
  const [selected, setSelected] = useState<Issue | null>(null);
  const [page, setPage] = useState<Page>("list");
  const [showClosed, setShowClosed] = useState(false);
  const [filter, setFilter] = useState<FilterState>(emptyFilter);
  const [sort, setSort] = useState<SortKey>("smart");

  const byId = useMemo(() => new Map(issues.map((i) => [i.id, i])), [issues]);
  const relations = useMemo(() => buildRelations(issues), [issues]);

  const regularIssues = useMemo(() => issues.filter((i) => !isDoc(i, overrides)), [issues, overrides]);
  const docIssues = useMemo(() => issues.filter((i) => isDoc(i, overrides)), [issues, overrides]);

  const availableStatuses = useMemo(() => {
    const set = new Set<string>();
    for (const i of regularIssues) set.add(i.status ?? "open");
    return [...set].sort();
  }, [regularIssues]);
  const availableTypes = useMemo(() => {
    const set = new Set<string>();
    for (const i of regularIssues) set.add(issueType(i));
    return [...set].sort();
  }, [regularIssues]);
  const availablePriorities = useMemo(() => {
    const set = new Set<number>();
    for (const i of regularIssues) if (typeof i.priority === "number") set.add(i.priority);
    return [...set].sort((a, b) => a - b);
  }, [regularIssues]);

  const visibleIssues = useMemo(() => {
    const base = showClosed ? regularIssues : regularIssues.filter((i) => i.status !== "closed");
    const filtered = filterIssues(base, filter, byId, relations);
    return applySort(filtered, sort);
  }, [regularIssues, showClosed, filter, byId, relations, sort]);

  const closedCount = useMemo(() => regularIssues.filter((i) => i.status === "closed").length, [regularIssues]);

  return (
    <main className="min-h-dvh">
      <div className="mx-auto flex min-h-dvh w-full max-w-[1280px] flex-col gap-6 px-5 py-10 sm:px-8 lg:px-20">
        <header className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <p className="eyebrow mb-2 flex items-center gap-1.5">
              <CircleDot size={13} /> Beads Tracker
            </p>
            <h1 className="text-[clamp(2rem,3.5vw,2.875rem)] font-semibold leading-[1.08] tracking-[-0.025em] text-ink">Issues</h1>
            <p className="mt-1 truncate font-mono text-xs text-muted">{path ?? dir ?? "No tracker selected"}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={cx(
                "inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs",
                live ? "border-accent/40 text-accent" : "border-hairline text-muted",
              )}
            >
              <Radio size={13} />
              {live ? "Live" : "Connecting"}
            </span>
            <span className="rounded-full border border-hairline px-3 py-1.5 text-xs text-muted">{issues.length} items</span>
            <button
              type="button"
              onClick={() => void refresh()}
              className="grid h-8 w-8 place-items-center rounded-full border border-hairline text-muted hover:text-ink"
              aria-label="Refresh issues"
              title="Refresh issues"
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : undefined} />
            </button>
            {source === "local" ? (
              <button
                type="button"
                onClick={useServerFolder}
                className="inline-flex items-center gap-2 rounded-full border border-hairline px-3 py-1.5 text-xs text-muted hover:text-ink"
                title="Stop using the selected local folder and switch back to the configured tracker"
              >
                <RotateCcw size={13} />
                Use configured folder
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => {
                if (usesNativeDirectoryPicker) void selectLocalFolder();
                else folderInputRef.current?.click();
              }}
              disabled={!canSelectLocalFolder}
              className="inline-flex items-center gap-2 rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-surface transition-opacity duration-150 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <FolderOpen size={15} />
              Choose folder
            </button>
            <input
              ref={folderInputRef}
              type="file"
              multiple
              className="hidden"
              aria-hidden="true"
              {...({ webkitdirectory: "" } as React.InputHTMLAttributes<HTMLInputElement>)}
              onChange={(event) => {
                if (event.target.files) void selectLocalFiles(event.target.files);
                event.target.value = "";
              }}
            />
          </div>
        </header>

        {error ? (
          <div className="flex items-start gap-3 rounded-bento border border-hairline p-5 text-sm text-ink">
            <AlertCircle size={18} className="mt-0.5 shrink-0 text-accent" />
            <div>
              <div className="font-medium">{source === "local" ? "Selected folder is not a Beads tracker" : "Unable to read tracker"}</div>
              <div className="mt-1 text-muted">{error}</div>
            </div>
          </div>
        ) : null}

        {page !== "docs" && regularIssues.length > 0 ? <OverviewBento issues={regularIssues} relations={relations} /> : null}

        <nav className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline" aria-label="Views">
          <div className="flex gap-1">
            {(
              [
                ["list", "List"],
                ["graph", "Graph"],
                ["docs", `Docs${docIssues.length > 0 ? ` (${docIssues.length})` : ""}`],
              ] as Array<[Page, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setPage(key)}
                className={cx(
                  "-mb-px border-b-2 px-3 py-2.5 text-sm font-medium transition-colors duration-150",
                  page === key ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink",
                )}
              >
                {label}
              </button>
            ))}
          </div>
          {page === "list" ? (
            <label className="flex cursor-pointer select-none items-center gap-2 pb-1 text-sm text-muted">
              <input
                type="checkbox"
                checked={showClosed}
                onChange={(event) => setShowClosed(event.target.checked)}
                className="h-4 w-4 cursor-pointer rounded border-hairline accent-accent"
              />
              Show closed{closedCount > 0 ? ` (${closedCount})` : ""}
            </label>
          ) : null}
        </nav>

        {page === "list" ? (
          <>
            <Toolbar
              filter={filter}
              setFilter={setFilter}
              sort={sort}
              setSort={setSort}
              availableStatuses={availableStatuses}
              availableTypes={availableTypes}
              availablePriorities={availablePriorities}
            />
            {loading ? (
              <div className="flex items-center gap-2 rounded-bento border border-hairline p-6 text-sm text-muted">
                <LoaderCircle size={18} className="animate-spin" />
                Loading issues
              </div>
            ) : visibleIssues.length === 0 ? (
              <div className="rounded-bento border border-hairline p-6 text-sm text-muted">
                {regularIssues.length > 0 ? "No issues match the current filters." : "No issues found."}
              </div>
            ) : (
              <IssueTable issues={visibleIssues} byId={byId} relations={relations} onSelect={setSelected} />
            )}
          </>
        ) : page === "graph" ? (
          !loading && regularIssues.length > 0 ? (
            <GraphView issues={regularIssues} onIssueSelect={setSelected} />
          ) : (
            <div className="rounded-bento border border-hairline p-6 text-sm text-muted">No issues to graph.</div>
          )
        ) : (
          <div className="overflow-x-auto rounded-bento border border-hairline bg-surface shadow-[0_1px_2px_rgba(26,29,36,0.04),0_2px_8px_rgba(26,29,36,0.05)]">
            {loading ? (
              <div className="flex items-center gap-2 p-6 text-sm text-muted">
                <LoaderCircle size={18} className="animate-spin" />
                Loading
              </div>
            ) : docIssues.length === 0 ? (
              <div className="flex items-center gap-3 p-6 text-sm text-muted">
                <Layers size={18} className="shrink-0 text-muted" />
                <span>
                  No documents found. Create items with <code className="rounded bg-ink/5 px-1 py-0.5 font-mono text-xs">issue_type: adr</code> or{" "}
                  <code className="rounded bg-ink/5 px-1 py-0.5 font-mono text-xs">prd</code>, or classify any issue from its detail view.
                </span>
              </div>
            ) : (
              <table className="w-full min-w-[760px] table-fixed text-left text-sm">
                <thead className="border-b border-hairline text-xs">
                  <tr className="[&>th]:px-4 [&>th]:py-3 [&>th]:font-mono [&>th]:font-medium [&>th]:uppercase [&>th]:tracking-wider [&>th]:text-muted">
                    <th scope="col" className="w-32">ID</th>
                    <th scope="col">Title</th>
                    <th scope="col" className="w-24">Type</th>
                    <th scope="col" className="w-28">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {docIssues.map((issue) => (
                    <tr
                      key={issue.id}
                      onClick={() => setSelected(issue)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          setSelected(issue);
                        }
                      }}
                      tabIndex={0}
                      className="cursor-pointer transition-colors duration-150 hover:bg-ink/[0.03] focus:bg-ink/[0.03] focus:outline-none"
                      aria-label={`Open details for ${issue.id}`}
                    >
                      <td className="px-4 py-3 align-top font-mono text-xs text-muted">{issue.id}</td>
                      <td className="min-w-0 px-4 py-3 align-top"><div className="truncate font-medium text-ink">{issue.title}</div></td>
                      <td className="px-4 py-3 align-top"><TypeBadge type={overrides[issue.id] ?? issueType(issue)} /></td>
                      <td className="px-4 py-3 align-top text-muted">{formatDate(issue.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        <footer className="mt-auto flex items-center gap-2 pt-4 text-xs text-muted">
          <FileText size={13} />
          <span>Read-only view · sourced from {source === "local" ? "a local folder" : "the configured tracker"}.</span>
        </footer>
      </div>

      {selected ? (
        <IssueModal
          issue={selected}
          relations={relations}
          byId={byId}
          localOverride={overrides[selected.id]}
          onSelectId={(id) => {
            const next = byId.get(id);
            if (next) setSelected(next);
          }}
          onClassify={(type) => {
            setOverride(selected.id, type);
            setSelected(null);
            setPage("docs");
          }}
          onRemoveClassification={() => {
            clearOverride(selected.id);
            setSelected(null);
            setPage("list");
          }}
          onClose={() => setSelected(null)}
        />
      ) : null}
    </main>
  );
}
