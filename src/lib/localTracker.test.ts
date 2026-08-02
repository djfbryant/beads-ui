import { describe, expect, it } from "vitest";
import {
  listDirectoryHandleProjects,
  listSelectedFileProjects,
  readIssuesFromDirectoryHandle,
  readIssuesFromSelectedFiles,
} from "./localTracker";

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

  async *values(): AsyncIterableIterator<{ kind: "directory" | "file"; name: string }> {
    for (const [name, entry] of Object.entries(this.entries)) {
      yield { kind: entry instanceof FakeDirectoryHandle ? "directory" : "file", name };
    }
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

describe("workspace discovery", () => {
  it("shows every child directory and identifies Beads trackers", async () => {
    const root = new FakeDirectoryHandle("workspace", {
      project: new FakeDirectoryHandle("project", {
        ".beads": new FakeDirectoryHandle(".beads", {
          "issues.jsonl": new FakeFileHandle(""),
        }),
      }),
      notes: new FakeDirectoryHandle("notes", { "README.md": new FakeFileHandle("") }),
      ".hidden": new FakeDirectoryHandle(".hidden", {}),
    });

    await expect(listDirectoryHandleProjects(root)).resolves.toEqual([
      { name: "notes", hasBeads: false },
      { name: "project", hasBeads: true },
    ]);
  });

  it("discovers projects from a fallback folder upload", () => {
    const files = [
      { name: "README.md", webkitRelativePath: "workspace/notes/README.md", text: async () => "" },
      { name: "issues.jsonl", webkitRelativePath: "workspace/project/.beads/issues.jsonl", text: async () => "" },
    ];

    expect(listSelectedFileProjects(files)).toEqual([
      { name: "notes", hasBeads: false },
      { name: "project", hasBeads: true },
    ]);
  });
});

describe("readIssuesFromSelectedFiles", () => {
  it("reads a nested Beads tracker from a browser folder selection", async () => {
    const files = [
      { name: "README.md", webkitRelativePath: "project/README.md", text: async () => "" },
      {
        name: "issues.jsonl",
        webkitRelativePath: "project/.beads/issues.jsonl",
        text: async () => `${issue("selected")}\n`,
      },
    ];

    const result = await readIssuesFromSelectedFiles(files);

    expect(result.dir).toBe("project");
    expect(result.path).toBe("project/.beads/issues.jsonl");
    expect(result.issues.map((item) => item.id)).toEqual(["selected"]);
  });

  it("reads a selected child project from a workspace folder", async () => {
    const files = [
      {
        name: "issues.jsonl",
        webkitRelativePath: "workspace/alpha/.beads/issues.jsonl",
        text: async () => `${issue("alpha")}\n`,
      },
      {
        name: "issues.jsonl",
        webkitRelativePath: "workspace/beta/.beads/issues.jsonl",
        text: async () => `${issue("beta")}\n`,
      },
    ];

    const result = await readIssuesFromSelectedFiles(files, "beta");

    expect(result.dir).toBe("workspace/beta");
    expect(result.issues.map((item) => item.id)).toEqual(["beta"]);
  });

  it("rejects a folder without a Beads tracker", async () => {
    const files = [{ name: "README.md", webkitRelativePath: "project/README.md", text: async () => "" }];

    await expect(readIssuesFromSelectedFiles(files)).rejects.toThrow(
      "No Beads issues found in the selected folder",
    );
  });
});
