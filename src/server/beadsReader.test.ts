import { describe, it, expect } from "vitest";
import { resolveJsonlPath } from "./beadsReader";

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
});
