/**
 * Server-side helpers for locating and reading a Beads tracker folder.
 * The pure `resolveJsonlPath` is unit-tested; `readIssuesFromDir` wires it to
 * the filesystem for the Vite dev-server plugin.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseIssuesJsonl, sortIssues, type Issue } from "../lib/issues";

/** Candidate JSONL locations within a tracker folder, in priority order. */
function candidates(dir: string): string[] {
  return [join(dir, ".beads", "issues.jsonl"), join(dir, "issues.jsonl")];
}

/**
 * Resolve the issues.jsonl path inside a tracker folder, or null if absent.
 * `exists` is injected so the resolution logic is testable without disk I/O.
 */
export function resolveJsonlPath(
  dir: string,
  exists: (path: string) => boolean,
): string | null {
  for (const path of candidates(dir)) {
    if (exists(path)) return path;
  }
  return null;
}

export interface ReadResult {
  path: string;
  issues: Issue[];
}

/** Locate and read the tracker's issues, sorted for display. */
export function readIssuesFromDir(dir: string): ReadResult {
  const path = resolveJsonlPath(dir, existsSync);
  if (!path) {
    throw new Error(
      `No issues.jsonl found under "${dir}". Expected ${candidates(dir).join(" or ")}.`,
    );
  }
  const issues = sortIssues(parseIssuesJsonl(readFileSync(path, "utf8")));
  return { path, issues };
}
