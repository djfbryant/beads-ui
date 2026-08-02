/**
 * Builds the reading-pane summary: "what changed in this project since I last
 * looked at it".
 *
 * Deliberately deterministic. Everything here is derived from the timestamps
 * `bd` already writes into `.beads/issues.jsonl`, so the summary costs nothing,
 * needs no network, and is identical for the same input. A generated summary
 * can later sit on top of this — the classified changes below are exactly the
 * context a model would need — but the pane never depends on one being present.
 */
import type { Issue } from "./issues";

/** How a bead moved during the window, in order of how much it tells you. */
export type ChangeKind = "closed" | "started" | "created" | "updated";

export interface ActivityChange {
  kind: ChangeKind;
  issue: Issue;
  /** The timestamp that placed this bead in the window. */
  at: string;
}

export interface ActivitySummary {
  /** Start of the window, or null when the project has no timestamps at all. */
  since: string | null;
  /** Whether `since` came from a recorded visit or the first-run fallback. */
  sinceKnown: boolean;
  counts: Record<ChangeKind, number>;
  /** One sentence, ready to render. */
  headline: string;
  /** Most significant first, then most recent. Not truncated — callers slice. */
  changes: ActivityChange[];
}

/** First-run window, for a project you have not opened in this UI before. */
export const FIRST_VISIT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** Most-informative-first: a bead you closed outranks one you merely touched. */
const KIND_ORDER: ChangeKind[] = ["closed", "started", "created", "updated"];

function time(value: string | undefined): number | null {
  if (!value) return null;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? null : parsed;
}

function after(value: string | undefined, boundary: number): boolean {
  const parsed = time(value);
  return parsed !== null && parsed > boundary;
}

/**
 * Classify one bead against the window. Returns null when it did not move.
 *
 * Precedence answers "what was I working on?", so an in-flight bead reports as
 * started even if it was also created in the window — the fact that you picked
 * it up is the more useful memory than the fact that it is new.
 */
function classify(issue: Issue, boundary: number): ActivityChange | null {
  if (issue.status === "closed" && after(issue.closed_at, boundary)) {
    return { kind: "closed", issue, at: issue.closed_at! };
  }
  if (after(issue.started_at, boundary)) {
    return { kind: "started", issue, at: issue.started_at! };
  }
  if (after(issue.created_at, boundary)) {
    return { kind: "created", issue, at: issue.created_at! };
  }
  if (after(issue.updated_at, boundary)) {
    return { kind: "updated", issue, at: issue.updated_at! };
  }
  return null;
}

/** "a, b and c" — the Oxford comma is not the house style here. */
function joinClauses(clauses: string[]): string {
  if (clauses.length === 0) return "";
  if (clauses.length === 1) return clauses[0];
  return `${clauses.slice(0, -1).join(", ")} and ${clauses[clauses.length - 1]}`;
}

function plural(count: number, singular: string): string {
  return `${count} ${singular}${count === 1 ? "" : "s"}`;
}

function buildHeadline(counts: Record<ChangeKind, number>, sinceKnown: boolean): string {
  const tail = sinceKnown ? "since you last opened it" : "in the last week";
  const clauses: string[] = [];
  if (counts.closed > 0) clauses.push(`closed ${plural(counts.closed, "bead")}`);
  if (counts.started > 0) clauses.push(`picked up ${plural(counts.started, "bead")}`);
  if (counts.created > 0) clauses.push(`opened ${plural(counts.created, "new bead")}`);
  if (counts.updated > 0) clauses.push(`revised ${plural(counts.updated, "bead")}`);

  if (clauses.length === 0) {
    return sinceKnown
      ? "Nothing has changed since you last opened this project."
      : "Nothing has changed here in the last week.";
  }
  return `You ${joinClauses(clauses)} ${tail}.`;
}

/**
 * Summarise a project's movement since `lastVisited`.
 *
 * @param lastVisited ISO timestamp of the last time the tracker was opened, or
 *   null on first visit — in which case the window falls back to a week.
 */
export function summarizeActivity(
  issues: Issue[],
  lastVisited: string | null,
  now: number = Date.now(),
): ActivitySummary {
  const visited = lastVisited ? time(lastVisited) : null;
  const sinceKnown = visited !== null;
  const boundary = visited ?? now - FIRST_VISIT_WINDOW_MS;

  const changes: ActivityChange[] = [];
  for (const issue of issues) {
    const change = classify(issue, boundary);
    if (change) changes.push(change);
  }

  changes.sort((left, right) => {
    const byKind = KIND_ORDER.indexOf(left.kind) - KIND_ORDER.indexOf(right.kind);
    return byKind !== 0 ? byKind : (time(right.at) ?? 0) - (time(left.at) ?? 0);
  });

  const counts: Record<ChangeKind, number> = { closed: 0, started: 0, created: 0, updated: 0 };
  for (const change of changes) counts[change.kind] += 1;

  return {
    since: new Date(boundary).toISOString(),
    sinceKnown,
    counts,
    headline: buildHeadline(counts, sinceKnown),
    changes,
  };
}
