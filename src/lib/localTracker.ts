import { parseIssuesJsonl, sortIssues, type Issue } from "./issues";

interface FileLike {
  text(): Promise<string>;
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
  getDirectoryHandle(name: string): Promise<DirectoryHandleLike>;
  getFileHandle(name: string): Promise<FileHandleLike>;
  queryPermission?: (descriptor?: { mode: "read" }) => Promise<PermissionState>;
  requestPermission?: (descriptor?: { mode: "read" }) => Promise<PermissionState>;
}

export interface LocalReadResult {
  dir: string;
  path: string;
  issues: Issue[];
}

function isNotFound(error: unknown): boolean {
  return error instanceof DOMException && error.name === "NotFoundError";
}

async function tryReadIssuesFile(
  root: DirectoryHandleLike,
  segments: string[],
): Promise<LocalReadResult | null> {
  try {
    let dir = root;
    for (const segment of segments.slice(0, -1)) {
      dir = await dir.getDirectoryHandle(segment);
    }

    const fileHandle = await dir.getFileHandle(segments[segments.length - 1]);
    const text = await (await fileHandle.getFile()).text();
    return {
      dir: root.name,
      path: [root.name, ...segments].join("/"),
      issues: sortIssues(parseIssuesJsonl(text)),
    };
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

export async function readIssuesFromDirectoryHandle(root: DirectoryHandleLike): Promise<LocalReadResult> {
  const candidates = [
    [".beads", "issues.jsonl"],
    ["issues.jsonl"],
  ];

  for (const candidate of candidates) {
    const result = await tryReadIssuesFile(root, candidate);
    if (result) return result;
  }

  throw new Error(`No Beads issues found in "${root.name}". Expected .beads/issues.jsonl or issues.jsonl.`);
}

export async function readIssuesFromSelectedFiles(files: Iterable<SelectedFileLike>): Promise<LocalReadResult> {
  const selected = Array.from(files);
  const issuesFile = selected.find((file) => {
    const path = file.webkitRelativePath || file.name;
    return path.endsWith("/.beads/issues.jsonl");
  }) ?? selected.find((file) => {
    const path = file.webkitRelativePath || file.name;
    return path === "issues.jsonl" || /^[^/]+\/issues\.jsonl$/.test(path);
  });

  if (!issuesFile) {
    throw new Error("No Beads issues found in the selected folder. Expected .beads/issues.jsonl or issues.jsonl.");
  }

  const relativePath = issuesFile.webkitRelativePath || issuesFile.name;
  const dir = relativePath.includes("/") ? relativePath.split("/")[0] : "Selected folder";
  return {
    dir,
    path: relativePath,
    issues: sortIssues(parseIssuesJsonl(await issuesFile.text())),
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
