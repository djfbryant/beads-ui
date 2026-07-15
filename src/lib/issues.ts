/**
 * Core Beads issue model + JSONL parsing.
 *
 * Mirrors the canonical `Issue` struct exported by `bd` to
 * `.beads/issues.jsonl` (see beads/internal/types/types.go). Only the
 * fields the UI cares about are typed; unknown fields are ignored.
 */

export type IssueStatus =
  | "open"
  | "in_progress"
  | "blocked"
  | "deferred"
  | "closed"
  | "pinned"
  | "hooked";

export interface Dependency {
  id?: string;
  title?: string;
  type?: string;
  dependency_type?: string;
  issue_id?: string;
  depends_on_id?: string;
  depends_on?: string;
}

export interface Comment {
  id?: string;
  issue_id?: string;
  author?: string;
  text?: string;
  created_at?: string;
}

export interface Issue {
  id: string;
  title: string;
  description?: string;
  design?: string;
  acceptance_criteria?: string;
  notes?: string;
  spec_id?: string;
  status?: IssueStatus | string;
  priority?: number;
  issue_type?: string;
  assignee?: string;
  owner?: string;
  estimated_minutes?: number;
  created_by?: string;
  created_at?: string;
  updated_at?: string;
  started_at?: string;
  closed_at?: string;
  close_reason?: string;
  due_at?: string;
  defer_until?: string;
  labels?: string[];
  dependencies?: Dependency[];
  comments?: Comment[];
  dependency_count?: number;
  dependent_count?: number;
  comment_count?: number;
}

const idCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function isBlockingDependencyType(type?: string): boolean {
  return type === "blocks" || type === "conditional-blocks" || type === "waits-for";
}

function dependencyTargetId(dep: Dependency): string | null {
  return dep.depends_on_id ?? dep.depends_on ?? dep.id ?? null;
}

function dependencyType(dep: Dependency): string {
  return dep.dependency_type ?? dep.type ?? "blocks";
}

function isIssue(value: unknown): value is Issue {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<Issue>;
  return typeof candidate.id === "string" && typeof candidate.title === "string";
}

function fallbackIssueOrder(originalIndex: Map<string, number>) {
  return (a: Issue, b: Issue): number => {
    const byId = idCollator.compare(a.id, b.id);
    if (byId !== 0) return byId;

    const byCreated = (a.created_at ?? "").localeCompare(b.created_at ?? "");
    if (byCreated !== 0) return byCreated;

    return (originalIndex.get(a.id) ?? 0) - (originalIndex.get(b.id) ?? 0);
  };
}

/**
 * Return a new array sorted for display in dependency execution order.
 * Hard blockers come before the issues they block; unrelated items use a
 * deterministic fallback order. Does not mutate input.
 */
export function sortIssues(issues: Issue[]): Issue[] {
  const originalIndex = new Map(issues.map((issue, index) => [issue.id, index]));
  const byFallback = fallbackIssueOrder(originalIndex);
  const issueById = new Map(issues.map((issue) => [issue.id, issue]));
  const outgoing = new Map<string, Set<string>>();
  const indegree = new Map<string, number>();

  for (const issue of issues) {
    outgoing.set(issue.id, new Set());
    indegree.set(issue.id, 0);
  }

  for (const issue of issues) {
    for (const dep of issue.dependencies ?? []) {
      const blockedId = dep.issue_id ?? issue.id;
      const blockerId = dependencyTargetId(dep);
      if (!blockerId || blockerId === blockedId) continue;
      if (!isBlockingDependencyType(dependencyType(dep))) continue;
      if (!issueById.has(blockerId) || !issueById.has(blockedId)) continue;

      const blockedIssues = outgoing.get(blockerId);
      if (!blockedIssues || blockedIssues.has(blockedId)) continue;

      blockedIssues.add(blockedId);
      indegree.set(blockedId, (indegree.get(blockedId) ?? 0) + 1);
    }
  }

  const ready = issues.filter((issue) => (indegree.get(issue.id) ?? 0) === 0).sort(byFallback);
  const sorted: Issue[] = [];

  while (ready.length > 0) {
    const issue = ready.shift();
    if (!issue) break;
    sorted.push(issue);

    const blockedIssues = [...(outgoing.get(issue.id) ?? [])]
      .map((id) => issueById.get(id))
      .filter((item): item is Issue => Boolean(item))
      .sort(byFallback);

    for (const blocked of blockedIssues) {
      const nextIndegree = (indegree.get(blocked.id) ?? 0) - 1;
      indegree.set(blocked.id, nextIndegree);
      if (nextIndegree === 0) {
        ready.push(blocked);
        ready.sort(byFallback);
      }
    }
  }

  if (sorted.length === issues.length) return sorted;

  const sortedIds = new Set(sorted.map((issue) => issue.id));
  const cyclicOrUnreachable = issues.filter((issue) => !sortedIds.has(issue.id)).sort(byFallback);
  return [...sorted, ...cyclicOrUnreachable];
}

/**
 * Parse Beads JSONL text (one JSON issue per line) into Issue objects.
 */
export function parseIssuesJsonl(text: string): Issue[] {
  const issues: Issue[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (isIssue(parsed)) issues.push(parsed);
    } catch {
      // Skip malformed lines so one bad record can't break the whole view.
    }
  }
  return issues;
}
