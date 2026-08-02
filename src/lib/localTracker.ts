import { parseIssuesJsonl, sortIssues, type Issue } from "./issues";

interface FileLike {
  text(): Promise<string>;
  lastModified?: number;
  size?: number;
}

export interface SelectedFileLike extends FileLike {
  name: string;
  webkitRelativePath?: string;
}

interface FileHandleLike {
  getFile(): Promise<FileLike>;
}

export interface DirectoryHandleLike {
  name: string;
  kind?: "directory";
  getDirectoryHandle(name: string): Promise<DirectoryHandleLike>;
  getFileHandle(name: string): Promise<FileHandleLike>;
  values?: () => AsyncIterableIterator<{ kind: "directory" | "file"; name: string }>;
  queryPermission?: (descriptor?: { mode: "read" }) => Promise<PermissionState>;
  requestPermission?: (descriptor?: { mode: "read" }) => Promise<PermissionState>;
}

export interface LocalReadResult {
  dir: string;
  path: string;
  issues: Issue[];
  revision: string;
}

export interface WorkspaceDirectory {
  name: string;
  hasBeads: boolean;
  lastChanged?: string;
}

interface ReadOptions {
  force?: boolean;
}

const readCache = new WeakMap<object, LocalReadResult>();

function textRevision(text: string): string {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `text:${text.length}:${hash >>> 0}`;
}

function isNotFound(error: unknown): boolean {
  return error instanceof DOMException && error.name === "NotFoundError";
}

async function trackerMetadata(root: DirectoryHandleLike): Promise<Pick<WorkspaceDirectory, "hasBeads" | "lastChanged">> {
  try {
    const beads = await root.getDirectoryHandle(".beads");
    const handle = await beads.getFileHandle("issues.jsonl");
    const file = await handle.getFile();
    return {
      hasBeads: true,
      ...(typeof file.lastModified === "number"
        ? { lastChanged: new Date(file.lastModified).toISOString() }
        : {}),
    };
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }

  try {
    const handle = await root.getFileHandle("issues.jsonl");
    const file = await handle.getFile();
    return {
      hasBeads: true,
      ...(typeof file.lastModified === "number"
        ? { lastChanged: new Date(file.lastModified).toISOString() }
        : {}),
    };
  } catch (error) {
    if (isNotFound(error)) return { hasBeads: false };
    throw error;
  }
}

/** Discover immediate child folders from a native File System Access handle. */
export async function listDirectoryHandleProjects(root: DirectoryHandleLike): Promise<WorkspaceDirectory[]> {
  if (!root.values) {
    throw new Error("This browser cannot list folders from the selected workspace.");
  }

  const projects: WorkspaceDirectory[] = [];
  for await (const entry of root.values()) {
    if (entry.kind !== "directory" || entry.name.startsWith(".")) continue;
    const handle = await root.getDirectoryHandle(entry.name);
    projects.push({ name: entry.name, ...await trackerMetadata(handle) });
  }
  return projects.sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: "base" }));
}

async function tryReadIssuesFile(
  root: DirectoryHandleLike,
  segments: string[],
  options: ReadOptions,
): Promise<LocalReadResult | null> {
  try {
    let dir = root;
    for (const segment of segments.slice(0, -1)) {
      dir = await dir.getDirectoryHandle(segment);
    }

    const fileHandle = await dir.getFileHandle(segments[segments.length - 1]);
    const file = await fileHandle.getFile();
    const path = [root.name, ...segments].join("/");
    const metadataRevision =
      typeof file.lastModified === "number" && typeof file.size === "number"
        ? `file:${file.lastModified}:${file.size}`
        : null;
    const cached = readCache.get(root);
    if (!options.force && metadataRevision && cached?.path === path && cached.revision === metadataRevision) {
      return cached;
    }

    const text = await file.text();
    const revision = metadataRevision ?? textRevision(text);
    if (!options.force && cached?.path === path && cached.revision === revision) return cached;

    const result = {
      dir: root.name,
      path,
      issues: sortIssues(parseIssuesJsonl(text)),
      revision,
    };
    readCache.set(root, result);
    return result;
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

export async function readIssuesFromDirectoryHandle(
  root: DirectoryHandleLike,
  options: ReadOptions = {},
): Promise<LocalReadResult> {
  const candidates = [
    [".beads", "issues.jsonl"],
    ["issues.jsonl"],
  ];

  for (const candidate of candidates) {
    const result = await tryReadIssuesFile(root, candidate, options);
    if (result) return result;
  }

  throw new Error(`No Beads issues found in "${root.name}". Expected .beads/issues.jsonl or issues.jsonl.`);
}

export function listSelectedFileProjects(files: Iterable<SelectedFileLike>): WorkspaceDirectory[] {
  const selected = Array.from(files);
  const projects = new Map<string, boolean>();
  for (const file of selected) {
    const segments = (file.webkitRelativePath || file.name).split("/").filter(Boolean);
    if (segments.length < 3) continue;
    const project = segments[1];
    const isTracker =
      (segments.length === 4 && segments[2] === ".beads" && segments[3] === "issues.jsonl") ||
      (segments.length === 3 && segments[2] === "issues.jsonl");
    const current = projects.get(project);
    projects.set(project, (current ?? false) || isTracker);
  }
  return [...projects].map(([name, hasBeads]) => {
    const issuesFile = selected.find((file) => {
      const segments = (file.webkitRelativePath || file.name).split("/").filter(Boolean);
      return segments[1] === name && (
        (segments.length === 4 && segments[2] === ".beads" && segments[3] === "issues.jsonl") ||
        (segments.length === 3 && segments[2] === "issues.jsonl")
      );
    });
    return {
      name,
      hasBeads,
      ...(typeof issuesFile?.lastModified === "number"
        ? { lastChanged: new Date(issuesFile.lastModified).toISOString() }
        : {}),
    };
  })
    .sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: "base" }));
}

export async function readIssuesFromSelectedFiles(
  files: Iterable<SelectedFileLike>,
  project?: string,
): Promise<LocalReadResult> {
  const selected = Array.from(files);
  const issuesFile = selected.find((file) => {
    const path = file.webkitRelativePath || file.name;
    const segments = path.split("/");
    return project
      ? segments[1] === project && segments.slice(2).join("/") === ".beads/issues.jsonl"
      : path.endsWith("/.beads/issues.jsonl");
  }) ?? selected.find((file) => {
    const path = file.webkitRelativePath || file.name;
    const segments = path.split("/");
    return project
      ? segments[1] === project && segments.slice(2).join("/") === "issues.jsonl"
      : path === "issues.jsonl" || /^[^/]+\/issues\.jsonl$/.test(path);
  });

  if (!issuesFile) {
    throw new Error("No Beads issues found in the selected folder. Expected .beads/issues.jsonl or issues.jsonl.");
  }

  const relativePath = issuesFile.webkitRelativePath || issuesFile.name;
  const segments = relativePath.split("/");
  const dir = project ? segments.slice(0, 2).join("/") : (segments[0] || "Selected folder");
  const text = await issuesFile.text();
  return {
    dir,
    path: relativePath,
    issues: sortIssues(parseIssuesJsonl(text)),
    revision: textRevision(text),
  };
}

const dbName = "beads-ui";
const storeName = "settings";
const directoryHandleKey = "last-directory-handle";

function openSettingsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(dbName, 1);
    request.onerror = () => reject(request.error);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(storeName);
    };
    request.onsuccess = () => resolve(request.result);
  });
}

async function withSettingsStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openSettingsDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, mode);
    const request = run(transaction.objectStore(storeName));
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
    transaction.oncomplete = () => db.close();
    transaction.onerror = () => {
      db.close();
      reject(transaction.error);
    };
  });
}

export async function saveDirectoryHandle(handle: DirectoryHandleLike): Promise<void> {
  if (!("indexedDB" in globalThis)) return;
  await withSettingsStore("readwrite", (store) => store.put(handle, directoryHandleKey));
}

export async function loadDirectoryHandle(): Promise<DirectoryHandleLike | null> {
  if (!("indexedDB" in globalThis)) return null;
  const handle = await withSettingsStore<DirectoryHandleLike | undefined>("readonly", (store) =>
    store.get(directoryHandleKey),
  );
  return handle ?? null;
}

export async function clearDirectoryHandle(): Promise<void> {
  if (!("indexedDB" in globalThis)) return;
  await withSettingsStore("readwrite", (store) => store.delete(directoryHandleKey));
}

export async function ensureReadPermission(handle: DirectoryHandleLike): Promise<boolean> {
  const descriptor = { mode: "read" } as const;
  if (handle.queryPermission && (await handle.queryPermission(descriptor)) === "granted") {
    return true;
  }
  if (handle.requestPermission) {
    return (await handle.requestPermission(descriptor)) === "granted";
  }
  return true;
}
