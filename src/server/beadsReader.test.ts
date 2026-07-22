import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it, expect } from "vitest";
import { readIssuesFromDir, resolveJsonlPath } from "./beadsReader";

const temporaryDirs: string[] = [];

afterEach(() => {
  for (const dir of temporaryDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("resolveJsonlPath", () => {
  it("prefers .beads/issues.jsonl when present", () => {
    const existing = new Set(["/repo/.beads/issues.jsonl", "/repo/issues.jsonl"]);

    const path = resolveJsonlPath("/repo", (p) => existing.has(p));

    expect(path).toBe("/repo/.beads/issues.jsonl");
  });

  it("falls back to issues.jsonl in the folder root", () => {
    const existing = new Set(["/repo/issues.jsonl"]);

    const path = resolveJsonlPath("/repo", (p) => existing.has(p));

    expect(path).toBe("/repo/issues.jsonl");
  });

  it("returns null when no JSONL file exists", () => {
    const path = resolveJsonlPath("/repo", () => false);

    expect(path).toBeNull();
  });

  it("reuses the parsed snapshot until the issue file revision changes", () => {
    const dir = mkdtempSync(join(tmpdir(), "beads-ui-reader-"));
    temporaryDirs.push(dir);
    const path = join(dir, "issues.jsonl");
    writeFileSync(path, '{"id":"bd-1","title":"First"}\n');

    const first = readIssuesFromDir(dir);
    const unchanged = readIssuesFromDir(dir);
    expect(unchanged).toBe(first);

    writeFileSync(path, '{"id":"bd-1","title":"First updated"}\n{"id":"bd-2","title":"Second"}\n');
    const changed = readIssuesFromDir(dir);
    expect(changed).not.toBe(first);
    expect(changed.issues.map((issue) => issue.id)).toEqual(["bd-1", "bd-2"]);
  });
});
