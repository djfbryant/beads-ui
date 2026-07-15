/**
 * Read-only derivations over a set of Beads issues: overview stats, the
 * cross-issue relationship index (blocked-by / blocks / parent / children /
 * related), the "ready" computation, and filtering + sorting helpers.
 *
 * All functions are pure and operate on the canonical `Issue` shape parsed from
 * the tracker's JSONL — nothing here mutates the tracker.
 */
import type { Dependency, Issue } from "./issues";

const BLOCKING_TYPES = new Set(["blocks", "conditional-blocks", "waits-for"]);
const PARENT_CHILD = "parent-child";
const RELATED_TYPES = new Set([
  "related",
  "relates-to",
  "discovered-from",
  "duplicates",
  "supersedes",
]);

function depType(dep: Dependency): string {
  return dep.dependency_type ?? dep.type ?? "blocks";
}

/** The issue this dependency points *at* (the parent / blocker / target). */
function depTarget(dep: Dependency): string | null {
  return dep.depends_on_id ?? dep.depends_on ?? dep.id ?? null;
}

export interface RelatedRef {
  id: string;
  type: string;
}

export interface Relations {
  /** Issues that must close before this one can proceed. */
  blockedBy: RelatedRef[];
  /** Issues this one is blocking. */
  blocks: RelatedRef[];
  /** Parent issue id (from a parent-child edge), if any. */
  parent?: string;
  /** Child issue ids (epic / sub-task breakdown). */
  children: string[];
  /** Loose knowledge-graph edges (related, duplicates, supersedes…). */
  related: RelatedRef[];
}

export type RelationIndex = Map<string, Relations>;

function emptyRelations(): Relations {
  return { blockedBy: [], blocks: [], children: [], related: [] };
}

/**
 * Build a per-issue relationship index by walking every dependency edge in both
 * directions. An edge `{issue_id: X, depends_on_id: Y, type}` means "X depends
 * on Y": for `blocks`, Y blocks X; for `parent-child`, Y is the parent of X.
 */
export function buildRelations(issues: Issue[]): RelationIndex {
  const index: RelationIndex = new Map();
  const ensure = (id: string): Relations => {
    let rel = index.get(id);
    if (!rel) {
      rel = emptyRelations();
      index.set(id, rel);
    }
    return rel;
  };

  for (const issue of issues) {
    ensure(issue.id);
    for (const dep of issue.dependencies ?? []) {
      const child = dep.issue_id ?? issue.id;
      const target = depTarget(dep);
      if (!target || target === child) continue;
      const type = depType(dep);

      if (BLOCKING_TYPES.has(type)) {
        ensure(child).blockedBy.push({ id: target, type });
        ensure(target).blocks.push({ id: child, type });
      } else if (type === PARENT_CHILD) {
        ensure(child).parent = target;
        ensure(target).children.push(child);
      } else if (RELATED_TYPES.has(type)) {
        ensure(child).related.push({ id: target, type });
        ensure(target).related.push({ id: child, type });
      }
    }
  }

  return index;
}

/**
 * An issue is "ready" (Beads' signature concept) when it is actionable now:
 * open, not deferred, and every blocking dependency is already closed.
 */
export function isReady(issue: Issue, byId: Map<string, Issue>, relations: RelationIndex): boolean {
  if (issue.status !== "open") return false;
  const rel = relations.get(issue.id);
  if (!rel) return true;
  return rel.blockedBy.every((ref) => byId.get(ref.id)?.status === "closed" || !byId.has(ref.id));
}

export interface Stats {
  total: number;
  open: number;
  inProgress: number;
  blocked: number;
  closed: number;
  ready: number;
  byStatus: Array<{ key: string; count: number }>;
  byType: Array<{ key: string; count: number }>;
  byPriority: Array<{ key: number; count: number }>;
}

const STATUS_ORDER = ["open", "in_progress", "blocked", "deferred", "hooked", "pinned", "closed"];

function status(issue: Issue): string {
  return issue.status ?? "open";
}

export function computeStats(issues: Issue[], relations: RelationIndex): Stats {
  const byId = new Map(issues.map((i) => [i.id, i]));
  const statusCounts = new Map<string, number>();
  const typeCounts = new Map<string, number>();
  const priorityCounts = new Map<number, number>();
  let ready = 0;

  for (const issue of issues) {
    const s = status(issue);
    statusCounts.set(s, (statusCounts.get(s) ?? 0) + 1);
    const t = issue.issue_type ?? "task";
    typeCounts.set(t, (typeCounts.get(t) ?? 0) + 1);
    if (typeof issue.priority === "number") {
      priorityCounts.set(issue.priority, (priorityCounts.get(issue.priority) ?? 0) + 1);
    }
    if (isReady(issue, byId, relations)) ready += 1;
  }

  const byStatus = [...statusCounts.entries()]
    .sort((a, b) => STATUS_ORDER.indexOf(a[0]) - STATUS_ORDER.indexOf(b[0]))
    .map(([key, count]) => ({ key, count }));
  const byType = [...typeCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([key, count]) => ({ key, count }));
  const byPriority = [...priorityCounts.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([key, count]) => ({ key, count }));

  return {
    total: issues.length,
    open: statusCounts.get("open") ?? 0,
    inProgress: (statusCounts.get("in_progress") ?? 0) + (statusCounts.get("hooked") ?? 0),
    blocked: statusCounts.get("blocked") ?? 0,
    closed: statusCounts.get("closed") ?? 0,
    ready,
    byStatus,
    byType,
    byPriority,
  };
}

export type SortKey = "smart" | "priority" | "updated" | "created" | "id";

export interface FilterState {
  search: string;
  statuses: Set<string>;
  types: Set<string>;
  priorities: Set<number>;
  readyOnly: boolean;
}

function matchesSearch(issue: Issue, needle: string): boolean {
  if (!needle) return true;
  const hay = `${issue.id} ${issue.title} ${issue.description ?? ""} ${issue.assignee ?? ""} ${
    issue.owner ?? ""
  } ${(issue.labels ?? []).join(" ")}`.toLowerCase();
  return hay.includes(needle);
}

/** Apply the active filters. The input order is preserved (caller pre-sorts). */
export function filterIssues(
  issues: Issue[],
  filter: FilterState,
  byId: Map<string, Issue>,
  relations: RelationIndex,
): Issue[] {
  const needle = filter.search.trim().toLowerCase();
  return issues.filter((issue) => {
    if (!matchesSearch(issue, needle)) return false;
    if (filter.statuses.size > 0 && !filter.statuses.has(status(issue))) return false;
    if (filter.types.size > 0 && !filter.types.has(issue.issue_type ?? "task")) return false;
    if (filter.priorities.size > 0 && !filter.priorities.has(issue.priority ?? -1)) return false;
    if (filter.readyOnly && !isReady(issue, byId, relations)) return false;
    return true;
  });
}

const idCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function time(value?: string): number {
  if (!value) return 0;
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? 0 : t;
}

/**
 * Re-order issues for a chosen sort. `smart` keeps the caller's dependency-aware
 * order (from `sortIssues`); the rest are explicit user selections.
 */
export function applySort(issues: Issue[], key: SortKey): Issue[] {
  if (key === "smart") return issues;
  const copy = [...issues];
  switch (key) {
    case "priority":
      return copy.sort(
        (a, b) => (a.priority ?? 99) - (b.priority ?? 99) || idCollator.compare(a.id, b.id),
      );
    case "updated":
      return copy.sort((a, b) => time(b.updated_at) - time(a.updated_at));
    case "created":
      return copy.sort((a, b) => time(b.created_at) - time(a.created_at));
    case "id":
      return copy.sort((a, b) => idCollator.compare(a.id, b.id));
    default:
      return copy;
  }
}
