import { useCallback, useEffect, useRef, useState } from "react";
import type { Issue } from "../lib/issues";
import {
  clearDirectoryHandle,
  ensureReadPermission,
  loadDirectoryHandle,
  readIssuesFromDirectoryHandle,
  readIssuesFromSelectedFiles,
  saveDirectoryHandle,
  type DirectoryHandleLike,
  type SelectedFileLike,
} from "../lib/localTracker";
import { LOCAL_ISSUES_REFRESH_MS, SERVER_ISSUES_FALLBACK_REFRESH_MS } from "./refreshPolicy";

interface IssuesResponse {
  dir: string;
  path?: string;
  issues?: Issue[];
  error?: string;
}

export interface IssuesState {
  issues: Issue[];
  dir: string | null;
  path: string | null;
  error: string | null;
  loading: boolean;
  /** True while a user-requested refresh is fetching the latest snapshot. */
  refreshing: boolean;
  /** True once the SSE connection is live (realtime updates flowing). */
  live: boolean;
  source: "server" | "local";
  canSelectLocalFolder: boolean;
  usesNativeDirectoryPicker: boolean;
  selectLocalFolder: () => Promise<void>;
  selectLocalFiles: (files: Iterable<SelectedFileLike>) => Promise<void>;
  useServerFolder: () => void;
  /** Refetches issues from the current source without changing folders. */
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
  handle: DirectoryHandleLike;
}

interface LocalUnavailableSource {
  kind: "local-unavailable";
}

interface LocalSnapshotSource {
  kind: "local-snapshot";
}

type IssueSource = RestoringSource | ServerSource | LocalSource | LocalUnavailableSource | LocalSnapshotSource;

/**
 * Loads issues from the dev-server API and keeps them in sync in realtime:
 * an SSE stream signals when the tracker's JSONL file changes on disk, a
 * fallback poll keeps missed updates bounded, and window focus refetches too.
 */
export function useIssues(): IssuesState {
  const serverRefreshInFlight = useRef<Promise<void> | null>(null);
  const serverRefreshQueued = useRef(false);
  const serverEtag = useRef<string | null>(null);
  const sourceGeneration = useRef(0);
  const [source, setSource] = useState<IssueSource>({ kind: "restoring" });
  const [state, setState] = useState<IssuesState>({
    issues: [],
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
    useServerFolder: () => undefined,
    refresh: async () => undefined,
  });

  const fetchServerSnapshot = useCallback(async () => {
    const generation = sourceGeneration.current;
    try {
      const headers = serverEtag.current ? { "If-None-Match": serverEtag.current } : undefined;
      const res = await fetch("/api/issues", { cache: "no-store", headers });
      if (generation !== sourceGeneration.current) return;
      if (res.status === 304) return;
      const data = (await res.json()) as IssuesResponse;
      if (generation !== sourceGeneration.current) return;
      const nextEtag = res.headers.get("ETag");
      if (nextEtag) serverEtag.current = nextEtag;
      setState((s) => ({
        ...s,
        issues: data.issues ?? [],
        dir: data.dir,
        path: data.path ?? null,
        error: data.error ?? null,
        loading: false,
        source: "server",
      }));
    } catch (err) {
      if (generation !== sourceGeneration.current) return;
      setState((s) => ({ ...s, error: String(err), loading: false }));
    }
  }, []);

  const refreshServer = useCallback((queueIfBusy = false) => {
    if (serverRefreshInFlight.current && !queueIfBusy) return serverRefreshInFlight.current;
    serverRefreshQueued.current = true;
    if (serverRefreshInFlight.current) return serverRefreshInFlight.current;

    const request = (async () => {
      try {
        while (serverRefreshQueued.current) {
          serverRefreshQueued.current = false;
          await fetchServerSnapshot();
        }
      } finally {
        serverRefreshInFlight.current = null;
      }
    })();

    serverRefreshInFlight.current = request;
    return request;
  }, [fetchServerSnapshot]);

  const refreshLocal = useCallback(async (handle: DirectoryHandleLike, force = false) => {
    const generation = sourceGeneration.current;
    try {
      const data = await readIssuesFromDirectoryHandle(handle, { force });
      if (generation !== sourceGeneration.current) return;
      setState((s) => {
        if (
          s.issues === data.issues &&
          s.dir === data.dir &&
          s.path === data.path &&
          s.error === null &&
          !s.loading &&
          s.live &&
          s.source === "local"
        ) {
          return s;
        }
        return {
          ...s,
          issues: data.issues,
          dir: data.dir,
          path: data.path,
          error: null,
          loading: false,
          live: true,
          source: "local",
        };
      });
    } catch (err) {
      if (generation !== sourceGeneration.current) return;
      setState((s) => ({
        ...s,
        issues: [],
        dir: handle.name,
        path: null,
        error: (err as Error).message,
        loading: false,
        live: false,
        source: "local",
      }));
    }
  }, []);

  const selectLocalFolder = useCallback(async () => {
    if (!window.showDirectoryPicker) {
      setState((s) => ({
        ...s,
        error: "This browser cannot browse local folders. Use Chrome or Edge, or start the app with BEADS_DIR.",
        loading: false,
      }));
      return;
    }

    try {
      const handle = await window.showDirectoryPicker();
      await saveDirectoryHandle(handle);
      sourceGeneration.current += 1;
      setState((s) => ({
        ...s,
        loading: true,
        error: null,
        dir: handle.name,
        path: null,
        source: "local",
        live: false,
      }));
      setSource({ kind: "local", handle });
      await refreshLocal(handle);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setState((s) => ({ ...s, error: String(err), loading: false }));
    }
  }, [refreshLocal]);

  const selectLocalFiles = useCallback(async (files: Iterable<SelectedFileLike>) => {
    try {
      const data = await readIssuesFromSelectedFiles(files);
      await clearDirectoryHandle();
      setSource({ kind: "local-snapshot" });
      setState((s) => ({
        ...s,
        issues: data.issues,
        dir: data.dir,
        path: data.path,
        error: null,
        loading: false,
        live: false,
        source: "local",
      }));
    } catch (err) {
      setState((s) => ({ ...s, error: (err as Error).message, loading: false }));
    }
  }, []);

  const refresh = useCallback(async () => {
    setState((s) => ({ ...s, refreshing: true }));
    try {
      if (source.kind === "local") return await refreshLocal(source.handle, true);
      if (source.kind === "server") return await refreshServer(true);
    } finally {
      setState((s) => ({ ...s, refreshing: false }));
    }
  }, [source, refreshLocal, refreshServer]);

  const useServerFolder = useCallback(() => {
    void clearDirectoryHandle();
    sourceGeneration.current += 1;
    setState((s) => ({ ...s, loading: true, error: null, source: "server", live: false }));
    setSource({ kind: "server" });
  }, []);

  useEffect(() => {
    if (source.kind !== "restoring") return;

    let cancelled = false;
    void (async () => {
      try {
        const handle = await loadDirectoryHandle();
        if (cancelled) return;

        if (!handle) {
          setSource({ kind: "server" });
          return;
        }

        const hasPermission = await ensureReadPermission(handle);
        if (cancelled) return;

        if (!hasPermission) {
          sourceGeneration.current += 1;
          setState((s) => ({
            ...s,
            error: `Permission is needed to reopen "${handle.name}". Choose the folder again to continue.`,
            loading: false,
            source: "local",
            dir: handle.name,
            path: null,
            live: false,
          }));
          setSource({ kind: "local-unavailable" });
          return;
        }

        sourceGeneration.current += 1;
        setSource({ kind: "local", handle });
      } catch {
        if (!cancelled) setSource({ kind: "server" });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [source]);

  useEffect(() => {
    if (source.kind !== "server") return undefined;

    void refreshServer(true);
    const eventSource = new EventSource("/api/stream");
    eventSource.addEventListener("connected", () => setState((s) => ({ ...s, live: true })));
    eventSource.addEventListener("update", () => void refreshServer(true));
    eventSource.onerror = () => setState((s) => ({ ...s, live: false }));
    const interval = window.setInterval(() => void refreshServer(), SERVER_ISSUES_FALLBACK_REFRESH_MS);

    const onFocus = () => void refreshServer(true);
    window.addEventListener("focus", onFocus);

    return () => {
      eventSource.close();
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
    };
  }, [refreshServer, source]);

  useEffect(() => {
    if (source.kind !== "local") return undefined;

    void refreshLocal(source.handle);
    const interval = window.setInterval(() => void refreshLocal(source.handle), LOCAL_ISSUES_REFRESH_MS);
    const onFocus = () => void refreshLocal(source.handle);
    window.addEventListener("focus", onFocus);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
    };
  }, [refreshLocal, source]);

  return {
    ...state,
    source: source.kind === "local" || source.kind === "local-unavailable" || source.kind === "local-snapshot" ? "local" : "server",
    canSelectLocalFolder: true,
    usesNativeDirectoryPicker: typeof window.showDirectoryPicker === "function",
    selectLocalFolder,
    selectLocalFiles,
    useServerFolder,
    refresh,
  };
}
