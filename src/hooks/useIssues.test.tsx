// @vitest-environment jsdom

import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useIssues } from "./useIssues";

vi.mock("./refreshPolicy", () => ({
  LOCAL_ISSUES_REFRESH_MS: 60_000,
  SERVER_ISSUES_FALLBACK_REFRESH_MS: 60_000,
}));

class FakeEventSource {
  static instances: FakeEventSource[] = [];

  private readonly listeners = new Map<string, Set<() => void>>();
  onerror: (() => void) | null = null;

  constructor(_url: string) {
    FakeEventSource.instances.push(this);
  }

  addEventListener(name: string, listener: () => void): void {
    const listeners = this.listeners.get(name) ?? new Set();
    listeners.add(listener);
    this.listeners.set(name, listeners);
  }

  emit(name: string): void {
    for (const listener of this.listeners.get(name) ?? []) listener();
  }

  close(): void {}
}

function deferredResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function issuesResponse(title: string): Response {
  return {
    status: 200,
    headers: new Headers({ ETag: `"${title}"` }),
    json: async () => ({
      root: "/workspace",
      dir: "/tracker",
      project: "tracker",
      path: "/tracker/issues.jsonl",
      issues: [{ id: "bd-1", title }],
    }),
  } as Response;
}

function projectsResponse(): Response {
  return {
    status: 200,
    headers: new Headers(),
    json: async () => ({
      root: "/workspace",
      projects: [{ name: "tracker", hasBeads: true }],
    }),
  } as Response;
}

function notModifiedResponse(): Response {
  return {
    status: 304,
    headers: new Headers(),
    json: vi.fn(() => {
      throw new Error("A 304 response must not be parsed");
    }),
  } as unknown as Response;
}

function localDirectory(title: string) {
  const text = `${JSON.stringify({ id: "local-1", title })}\n`;
  return {
    name: "selected-project",
    async getDirectoryHandle() {
      throw new DOMException("Not found", "NotFoundError");
    },
    async getFileHandle() {
      return {
        async getFile() {
          return {
            size: text.length,
            lastModified: 1,
            async text() {
              return text;
            },
          };
        },
      };
    },
    async queryPermission() {
      return "granted" as PermissionState;
    },
  };
}

function localWorkspace(title: string) {
  const project = localDirectory(title);
  return {
    name: "workspace",
    async getDirectoryHandle(name: string) {
      if (name === "selected-project") return project;
      throw new DOMException("Not found", "NotFoundError");
    },
    async getFileHandle() {
      throw new DOMException("Not found", "NotFoundError");
    },
    async *values() {
      yield { kind: "directory" as const, name: "selected-project" };
    },
    async queryPermission() {
      return "granted" as PermissionState;
    },
  };
}

describe("useIssues refresh coordination", () => {
  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.stubGlobal("EventSource", FakeEventSource);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("runs a fresh request when manual refresh is clicked during an in-flight update", async () => {
    const projects = deferredResponse();
    const initial = deferredResponse();
    const staleUpdate = deferredResponse();
    const freshManual = deferredResponse();
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(projects.promise)
      .mockReturnValueOnce(initial.promise)
      .mockReturnValueOnce(staleUpdate.promise)
      .mockReturnValueOnce(freshManual.promise);
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useIssues());

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await act(async () => projects.resolve(projectsResponse()));
    await waitFor(() => expect(result.current.projects).toHaveLength(1));
    await act(async () => result.current.selectProject("tracker"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await act(async () => initial.resolve(issuesResponse("Before change")));
    await waitFor(() => expect(result.current.issues[0]?.title).toBe("Before change"));

    act(() => FakeEventSource.instances[0].emit("update"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));

    let manualRefresh!: Promise<void>;
    act(() => {
      manualRefresh = result.current.refresh();
    });
    await act(async () => staleUpdate.resolve(issuesResponse("Stale update")));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    await act(async () => freshManual.resolve(issuesResponse("Fresh manual refresh")));
    await act(async () => manualRefresh);

    expect(result.current.issues[0]?.title).toBe("Fresh manual refresh");
  });

  it("keeps the current issue snapshot untouched when the server reports no change", async () => {
    const projects = deferredResponse();
    const initial = deferredResponse();
    const unchanged = deferredResponse();
    const fetchMock = vi.fn()
      .mockReturnValueOnce(projects.promise)
      .mockReturnValueOnce(initial.promise)
      .mockReturnValueOnce(unchanged.promise);
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useIssues());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await act(async () => projects.resolve(projectsResponse()));
    await waitFor(() => expect(result.current.projects).toHaveLength(1));
    await act(async () => result.current.selectProject("tracker"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await act(async () => initial.resolve(issuesResponse("Unchanged")));
    await waitFor(() => expect(result.current.issues[0]?.title).toBe("Unchanged"));
    const originalIssues = result.current.issues;

    act(() => FakeEventSource.instances[0].emit("update"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    await act(async () => unchanged.resolve(notModifiedResponse()));

    await waitFor(() => expect(result.current.error).toBeNull());
    expect(result.current.issues).toBe(originalIssues);
  });

  it("keeps refresh bound to the selected folder when an older server request finishes later", async () => {
    const projects = deferredResponse();
    const initial = deferredResponse();
    const staleServerUpdate = deferredResponse();
    const fetchMock = vi.fn()
      .mockReturnValueOnce(projects.promise)
      .mockReturnValueOnce(initial.promise)
      .mockReturnValueOnce(staleServerUpdate.promise);
    vi.stubGlobal("fetch", fetchMock);
    const showDirectoryPicker = vi.fn(async () => localWorkspace("Selected folder issue"));
    vi.stubGlobal("showDirectoryPicker", showDirectoryPicker);
    Object.defineProperty(window, "showDirectoryPicker", {
      configurable: true,
      value: showDirectoryPicker,
    });

    const { result } = renderHook(() => useIssues());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await act(async () => projects.resolve(projectsResponse()));
    await waitFor(() => expect(result.current.projects).toHaveLength(1));
    await act(async () => result.current.selectProject("tracker"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await act(async () => initial.resolve(issuesResponse("Configured folder issue")));
    await waitFor(() => expect(result.current.issues[0]?.title).toBe("Configured folder issue"));

    act(() => FakeEventSource.instances[0].emit("update"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));

    await act(async () => result.current.selectLocalFolder());
    await waitFor(() => expect(result.current.projects[0]?.name).toBe("selected-project"));
    await act(async () => result.current.selectProject("selected-project"));
    await waitFor(() => expect(result.current.path).toBe("workspace/selected-project/issues.jsonl"));
    expect(result.current.issues[0]?.title).toBe("Selected folder issue");

    await act(async () => result.current.refresh());
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await act(async () => staleServerUpdate.resolve(issuesResponse("Configured folder issue")));

    expect(result.current.path).toBe("workspace/selected-project/issues.jsonl");
    expect(result.current.issues[0]?.title).toBe("Selected folder issue");
    expect(result.current.source).toBe("local");
  });
});
