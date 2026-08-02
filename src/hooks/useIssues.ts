import { useCallback, useEffect, useRef, useState } from "react";
import type { Issue } from "../lib/issues";
import {
  clearDirectoryHandle,
  ensureReadPermission,
  listDirectoryHandleProjects,
  listSelectedFileProjects,
  loadDirectoryHandle,
  readIssuesFromDirectoryHandle,
  readIssuesFromSelectedFiles,
  saveDirectoryHandle,
  type DirectoryHandleLike,
  type SelectedFileLike,
  type WorkspaceDirectory,
} from "../lib/localTracker";
import { LOCAL_ISSUES_REFRESH_MS, SERVER_ISSUES_FALLBACK_REFRESH_MS } from "./refreshPolicy";

interface IssuesResponse {
  root?: string;
  dir?: string;
  project?: string;
  path?: string;
  issues?: Issue[];
  error?: string;
}

interface ProjectsResponse {
  root: string;
  projects?: WorkspaceDirectory[];
  error?: string;
}

export interface IssuesState {
  issues: Issue[];
  /** The selected top-level workspace folder. */
  root: string | null;
  /** Immediate child folders, including those without Beads. */
  projects: WorkspaceDirectory[];
  /** The child project currently open, or null while browsing the workspace. */
  selectedProject: string | null;
  dir: string | null;
  path: string | null;
  error: string | null;
  loading: boolean;
  refreshing: boolean;
  live: boolean;
  source: "server" | "local";
  canSelectLocalFolder: boolean;
  usesNativeDirectoryPicker: boolean;
  selectLocalFolder: () => Promise<void>;
  selectLocalFiles: (files: Iterable<SelectedFileLike>) => Promise<void>;
  selectProject: (name: string) => Promise<void>;
  /**
   * Read one project's issues without opening it, for the workspace preview.
   * Leaves the current selection alone — it is a peek, not a navigation.
   */
  previewProject: (name: string) => Promise<Issue[]>;
  browseRoot: () => Promise<void>;
  useServerFolder: () => void;
  refresh: () => Promise<void>;
}

declare global {
  interface Window {
    showDirectoryPicker?: () => Promise<DirectoryHandleLike>;
  }
}

interface ServerSource {
  kind: "server";
}

interface RestoringSource {
  kind: "restoring";
}

interface LocalSource {
  kind: "local";
  root: DirectoryHandleLike;
  project?: DirectoryHandleLike;
}

interface LocalUnavailableSource {
  kind: "local-unavailable";
}

interface LocalSnapshotSource {
  kind: "local-snapshot";
  files: SelectedFileLike[];
}

type IssueSource = RestoringSource | ServerSource | LocalSource | LocalUnavailableSource | LocalSnapshotSource;

interface PendingServerRefresh {
  queued: boolean;
  promise: Promise<void>;
}

const initialState: IssuesState = {
  issues: [],
  root: null,
  projects: [],
  selectedProject: null,
  dir: null,
  path: null,
  error: null,
  loading: true,
  refreshing: false,
  live: false,
  source: "server",
  canSelectLocalFolder: true,
  usesNativeDirectoryPicker: typeof window.showDirectoryPicker === "function",
  selectLocalFolder: async () => undefined,
  selectLocalFiles: async () => undefined,
  selectProject: async () => undefined,
  previewProject: async () => [],
  browseRoot: async () => undefined,
  useServerFolder: () => undefined,
  refresh: async () => undefined,
};

function selectionRoot(files: SelectedFileLike[]): string {
  const first = files.find((file) => file.webkitRelativePath)?.webkitRelativePath;
  return first?.split("/")[0] || "Selected workspace";
}

/** Loads the workspace directory and the selected tracker, keeping tracker data fresh. */
export function useIssues(): IssuesState {
  const serverRefreshes = useRef(new Map<string, PendingServerRefresh>());
  const serverEtags = useRef(new Map<string, string>());
  const sourceGeneration = useRef(0);
  const [source, setSource] = useState<IssueSource>({ kind: "restoring" });
  const [state, setState] = useState<IssuesState>(initialState);

  const fetchServerProjects = useCallback(async () => {
    const generation = sourceGeneration.current;
    try {
      const res = await fetch("/api/projects", { cache: "no-store" });
      const data = (await res.json()) as ProjectsResponse;
      if (generation !== sourceGeneration.current) return;
      setState((current) => ({
        ...current,
        issues: [],
        root: data.root,
        projects: data.projects ?? [],
        selectedProject: null,
        dir: data.root,
        path: null,
        error: data.error ?? null,
        loading: false,
        live: false,
        source: "server",
      }));
    } catch (error) {
      if (generation !== sourceGeneration.current) return;
      setState((current) => ({ ...current, error: String(error), loading: false, live: false }));
    }
  }, []);

  const fetchServerSnapshot = useCallback(async (project: string) => {
    const generation = sourceGeneration.current;
    try {
      const etag = serverEtags.current.get(project);
      const headers = etag ? { "If-None-Match": etag } : undefined;
      const query = new URLSearchParams({ project });
      const res = await fetch(`/api/issues?${query}`, { cache: "no-store", headers });
      if (generation !== sourceGeneration.current) return;
      if (res.status === 304) return;
      const data = (await res.json()) as IssuesResponse;
      if (generation !== sourceGeneration.current) return;
      const nextEtag = res.headers.get("ETag");
      if (nextEtag) serverEtags.current.set(project, nextEtag);
      setState((current) => ({
        ...current,
        issues: data.issues ?? [],
        root: data.root ?? current.root,
        selectedProject: project,
        dir: data.dir ?? current.dir,
        path: data.path ?? null,
        error: data.error ?? null,
        loading: false,
        source: "server",
      }));
    } catch (error) {
      if (generation !== sourceGeneration.current) return;
      setState((current) => ({ ...current, error: String(error), loading: false }));
    }
  }, []);

  const refreshServer = useCallback((project: string, queueIfBusy = false) => {
    const existing = serverRefreshes.current.get(project);
    if (existing) {
      if (queueIfBusy) existing.queued = true;
      return existing.promise;
    }

    const pending: PendingServerRefresh = { queued: true, promise: Promise.resolve() };
    pending.promise = (async () => {
      try {
        while (pending.queued) {
          pending.queued = false;
          await fetchServerSnapshot(project);
        }
      } finally {
        if (serverRefreshes.current.get(project) === pending) serverRefreshes.current.delete(project);
      }
    })();
    serverRefreshes.current.set(project, pending);
    return pending.promise;
  }, [fetchServerSnapshot]);

  const loadLocalProjects = useCallback(async (root: DirectoryHandleLike) => {
    const generation = sourceGeneration.current;
    try {
      const projects = await listDirectoryHandleProjects(root);
      if (generation !== sourceGeneration.current) return;
      setState((current) => ({
        ...current,
        issues: [],
        root: root.name,
        projects,
        selectedProject: null,
        dir: root.name,
        path: null,
        error: null,
        loading: false,
        live: false,
        source: "local",
      }));
    } catch (error) {
      if (generation !== sourceGeneration.current) return;
      setState((current) => ({ ...current, error: (error as Error).message, loading: false, live: false }));
    }
  }, []);

  const refreshLocal = useCallback(async (
    handle: DirectoryHandleLike,
    displayDir: string,
    force = false,
  ) => {
    const generation = sourceGeneration.current;
    try {
      const data = await readIssuesFromDirectoryHandle(handle, { force });
      if (generation !== sourceGeneration.current) return;
      setState((current) => ({
        ...current,
        issues: data.issues,
        dir: displayDir,
        path: `${displayDir}/${data.path.split("/").slice(1).join("/")}`,
        error: null,
        loading: false,
        live: true,
        source: "local",
      }));
    } catch (error) {
      if (generation !== sourceGeneration.current) return;
      setState((current) => ({
        ...current,
        issues: [],
        dir: displayDir,
        path: null,
        error: (error as Error).message,
        loading: false,
        live: false,
        source: "local",
      }));
    }
  }, []);

  const selectLocalFolder = useCallback(async () => {
    if (!window.showDirectoryPicker) {
      setState((current) => ({
        ...current,
        error: "This browser cannot browse local folders. Use Chrome or Edge, or start the app with BEADS_ROOT.",
        loading: false,
      }));
      return;
    }

    try {
      const root = await window.showDirectoryPicker();
      await saveDirectoryHandle(root);
      sourceGeneration.current += 1;
      setState((current) => ({
        ...current,
        issues: [],
        root: root.name,
        projects: [],
        selectedProject: null,
        dir: root.name,
        path: null,
        error: null,
        loading: true,
        live: false,
        source: "local",
      }));
      setSource({ kind: "local", root });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setState((current) => ({ ...current, error: String(error), loading: false }));
    }
  }, []);

  const selectLocalFiles = useCallback(async (fileList: Iterable<SelectedFileLike>) => {
    const files = Array.from(fileList);
    try {
      const root = selectionRoot(files);
      const projects = listSelectedFileProjects(files);
      await clearDirectoryHandle();
      sourceGeneration.current += 1;
      setSource({ kind: "local-snapshot", files });
      setState((current) => ({
        ...current,
        issues: [],
        root,
        projects,
        selectedProject: null,
        dir: root,
        path: null,
        error: null,
        loading: false,
        live: false,
        source: "local",
      }));
    } catch (error) {
      setState((current) => ({ ...current, error: (error as Error).message, loading: false }));
    }
  }, []);

  const selectProject = useCallback(async (name: string) => {
    const project = state.projects.find((candidate) => candidate.name === name);
    if (!project?.hasBeads) return;

    sourceGeneration.current += 1;
    const generation = sourceGeneration.current;
    setState((current) => ({
      ...current,
      issues: [],
      selectedProject: name,
      dir: current.root ? `${current.root}/${name}` : name,
      path: null,
      error: null,
      loading: true,
      live: false,
    }));

    if (source.kind === "server") return;
    if (source.kind === "local") {
      const handle = await source.root.getDirectoryHandle(name);
      if (generation !== sourceGeneration.current) return;
      setSource({ ...source, project: handle });
      return;
    }
    if (source.kind === "local-snapshot") {
      try {
        const data = await readIssuesFromSelectedFiles(source.files, name);
        if (generation !== sourceGeneration.current) return;
        setState((current) => ({
          ...current,
          issues: data.issues,
          dir: data.dir,
          path: data.path,
          error: null,
          loading: false,
          live: false,
          source: "local",
        }));
      } catch (error) {
        if (generation !== sourceGeneration.current) return;
        setState((current) => ({ ...current, error: (error as Error).message, loading: false }));
      }
    }
  }, [source, state.projects]);

  const previewProject = useCallback(async (name: string): Promise<Issue[]> => {
    if (source.kind === "server") {
      const query = new URLSearchParams({ project: name });
      const res = await fetch(`/api/issues?${query}`, { cache: "no-store" });
      const data = (await res.json()) as IssuesResponse;
      if (data.error) throw new Error(data.error);
      return data.issues ?? [];
    }
    if (source.kind === "local") {
      const handle = await source.root.getDirectoryHandle(name);
      return (await readIssuesFromDirectoryHandle(handle)).issues;
    }
    if (source.kind === "local-snapshot") {
      return (await readIssuesFromSelectedFiles(source.files, name)).issues;
    }
    return [];
  }, [source]);

  const browseRoot = useCallback(async () => {
    sourceGeneration.current += 1;
    setState((current) => ({
      ...current,
      issues: [],
      selectedProject: null,
      dir: current.root,
      path: null,
      error: null,
      loading: source.kind !== "local-snapshot",
      live: false,
    }));
    if (source.kind === "server") return;
    if (source.kind === "local") {
      setSource({ kind: "local", root: source.root });
      return;
    }
  }, [source]);

  const refresh = useCallback(async () => {
    setState((current) => ({ ...current, refreshing: true }));
    try {
      if (source.kind === "server") {
        return state.selectedProject
          ? await refreshServer(state.selectedProject, true)
          : await fetchServerProjects();
      }
      if (source.kind === "local") {
        return source.project
          ? await refreshLocal(source.project, `${source.root.name}/${source.project.name}`, true)
          : await loadLocalProjects(source.root);
      }
    } finally {
      setState((current) => ({ ...current, refreshing: false }));
    }
  }, [fetchServerProjects, loadLocalProjects, refreshLocal, refreshServer, source, state.selectedProject]);

  const useServerFolder = useCallback(() => {
    void clearDirectoryHandle();
    sourceGeneration.current += 1;
    setState((current) => ({
      ...current,
      issues: [],
      root: null,
      projects: [],
      selectedProject: null,
      dir: null,
      path: null,
      loading: true,
      error: null,
      live: false,
      source: "server",
    }));
    setSource({ kind: "server" });
  }, []);

  useEffect(() => {
    if (source.kind !== "restoring") return;
    let cancelled = false;
    void (async () => {
      try {
        const root = await loadDirectoryHandle();
        if (cancelled) return;
        if (!root) {
          setSource({ kind: "server" });
          return;
        }
        const hasPermission = await ensureReadPermission(root);
        if (cancelled) return;
        if (!hasPermission) {
          sourceGeneration.current += 1;
          setState((current) => ({
            ...current,
            error: `Permission is needed to reopen "${root.name}". Choose the folder again to continue.`,
            loading: false,
            source: "local",
            root: root.name,
            dir: root.name,
            live: false,
          }));
          setSource({ kind: "local-unavailable" });
          return;
        }
        sourceGeneration.current += 1;
        setSource({ kind: "local", root });
      } catch {
        if (!cancelled) setSource({ kind: "server" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [source]);

  useEffect(() => {
    if (source.kind === "server" && state.selectedProject === null) void fetchServerProjects();
  }, [fetchServerProjects, source, state.selectedProject]);

  useEffect(() => {
    if (source.kind !== "server" || !state.selectedProject) return undefined;
    const project = state.selectedProject;
    void refreshServer(project, true);
    const query = new URLSearchParams({ project });
    const eventSource = new EventSource(`/api/stream?${query}`);
    eventSource.addEventListener("connected", () => setState((current) => ({ ...current, live: true })));
    eventSource.addEventListener("update", () => void refreshServer(project, true));
    eventSource.onerror = () => setState((current) => ({ ...current, live: false }));
    const interval = window.setInterval(() => void refreshServer(project), SERVER_ISSUES_FALLBACK_REFRESH_MS);
    const onFocus = () => void refreshServer(project, true);
    window.addEventListener("focus", onFocus);
    return () => {
      eventSource.close();
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
    };
  }, [refreshServer, source, state.selectedProject]);

  useEffect(() => {
    if (source.kind !== "local") return undefined;
    if (!source.project) {
      void loadLocalProjects(source.root);
      return undefined;
    }
    const displayDir = `${source.root.name}/${source.project.name}`;
    void refreshLocal(source.project, displayDir);
    const interval = window.setInterval(
      () => void refreshLocal(source.project!, displayDir),
      LOCAL_ISSUES_REFRESH_MS,
    );
    const onFocus = () => void refreshLocal(source.project!, displayDir);
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
    };
  }, [loadLocalProjects, refreshLocal, source]);

  return {
    ...state,
    source: source.kind === "local" || source.kind === "local-unavailable" || source.kind === "local-snapshot"
      ? "local"
      : "server",
    canSelectLocalFolder: true,
    usesNativeDirectoryPicker: typeof window.showDirectoryPicker === "function",
    selectLocalFolder,
    selectLocalFiles,
    selectProject,
    previewProject,
    browseRoot,
    useServerFolder,
    refresh,
  };
}
