/**
 * Server-side helpers for locating and reading a Beads tracker folder.
 * The pure `resolveJsonlPath` is unit-tested; `readIssuesFromDir` wires it to
 * the filesystem for the Vite dev-server plugin.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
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
  revision: string;
}

interface CacheEntry {
  revision: string;
  result: ReadResult;
}

const cache = new Map<string, CacheEntry>();

export interface TrackerDirectory {
  name: string;
  hasBeads: boolean;
  lastChanged?: string;
}

/** List the visible, immediate child folders of a workspace root. */
export function listTrackerDirectories(root: string): TrackerDirectory[] {
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => {
      const path = resolveJsonlPath(join(root, entry.name), existsSync);
      return {
        name: entry.name,
        hasBeads: path !== null,
        ...(path ? { lastChanged: statSync(path).mtime.toISOString() } : {}),
      };
    })
    .sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: "base" }));
}

/** Resolve a user-selected immediate child without allowing path traversal. */
export function resolveTrackerDirectory(root: string, name: string): string | null {
  const entry = listTrackerDirectories(root).find((candidate) => candidate.name === name && candidate.hasBeads);
  return entry ? join(root, entry.name) : null;
}

/** Locate and read the tracker's issues, sorted for display. */
export function readIssuesFromDir(dir: string): ReadResult {
  const path = resolveJsonlPath(dir, existsSync);
  if (!path) {
    throw new Error(
      `No issues.jsonl found under "${dir}". Expected ${candidates(dir).join(" or ")}.`,
    );
  }

  const stats = statSync(path, { bigint: true });
  const revision = `${stats.mtimeNs}:${stats.size}`;
  const cached = cache.get(path);
  if (cached?.revision === revision) return cached.result;

  const issues = sortIssues(parseIssuesJsonl(readFileSync(path, "utf8")));
  const result = { path, issues, revision };
  cache.set(path, { revision, result });
  return result;
}
