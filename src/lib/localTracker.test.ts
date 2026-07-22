import { describe, expect, it } from "vitest";
import { readIssuesFromDirectoryHandle } from "./localTracker";

class FakeFile {
  constructor(private readonly content: string) {}

  async text(): Promise<string> {
    return this.content;
  }
}

class FakeFileHandle {
  constructor(private readonly content: string) {}

  async getFile(): Promise<FakeFile> {
    return new FakeFile(this.content);
  }
}

class FakeDirectoryHandle {
  readonly kind = "directory";

  constructor(
    readonly name: string,
    private readonly entries: Record<string, FakeDirectoryHandle | FakeFileHandle>,
  ) {}

  async getDirectoryHandle(name: string): Promise<FakeDirectoryHandle> {
    const entry = this.entries[name];
    if (entry instanceof FakeDirectoryHandle) return entry;
    throw new DOMException("Not found", "NotFoundError");
  }

  async getFileHandle(name: string): Promise<FakeFileHandle> {
    const entry = this.entries[name];
    if (entry instanceof FakeFileHandle) return entry;
    throw new DOMException("Not found", "NotFoundError");
  }
}

function issue(id: string, title = id): string {
  return JSON.stringify({ id, title });
}

describe("readIssuesFromDirectoryHandle", () => {
  it("prefers .beads/issues.jsonl when present", async () => {
    const root = new FakeDirectoryHandle("project", {
      ".beads": new FakeDirectoryHandle(".beads", {
        "issues.jsonl": new FakeFileHandle(`${issue("nested")}\n`),
      }),
      "issues.jsonl": new FakeFileHandle(`${issue("root")}\n`),
    });

    const result = await readIssuesFromDirectoryHandle(root);

    expect(result.path).toBe("project/.beads/issues.jsonl");
    expect(result.issues.map((item) => item.id)).toEqual(["nested"]);
  });

  it("falls back to issues.jsonl in the selected folder", async () => {
    const root = new FakeDirectoryHandle("project", {
      "issues.jsonl": new FakeFileHandle(`${issue("root")}\n`),
    });

    const result = await readIssuesFromDirectoryHandle(root);

    expect(result.path).toBe("project/issues.jsonl");
    expect(result.issues.map((item) => item.id)).toEqual(["root"]);
  });

  it("throws a clear error when the selected folder is not a Beads tracker", async () => {
    const root = new FakeDirectoryHandle("empty", {});

    await expect(readIssuesFromDirectoryHandle(root)).rejects.toThrow(
      'No Beads issues found in "empty". Expected .beads/issues.jsonl or issues.jsonl.',
    );
  });

  it("reuses the parsed issue snapshot when the file has not changed", async () => {
    const root = new FakeDirectoryHandle("project", {
      "issues.jsonl": new FakeFileHandle(`${issue("root")}\n`),
    });

    const first = await readIssuesFromDirectoryHandle(root);
    const second = await readIssuesFromDirectoryHandle(root);

    expect(second.issues).toBe(first.issues);
  });
});
