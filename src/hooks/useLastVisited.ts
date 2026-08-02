import { useCallback, useState } from "react";

/**
 * When each tracker was last opened, so the workspace can summarise what has
 * changed "since you last looked" — the inbox's unread mark, essentially.
 *
 * Keyed by workspace root as well as project name, because two workspaces can
 * easily hold folders of the same name.
 */
const STORAGE_KEY = "beads-ui:last-visited";

export function visitKey(root: string | null, project: string): string {
  return `${root ?? ""}/${project}`;
}

function load(): Record<string, string> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    return stored && typeof stored === "object" ? (stored as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function useLastVisited() {
  const [visits, setVisits] = useState<Record<string, string>>(load);

  const markVisited = useCallback((key: string) => {
    setVisits((previous) => {
      const next = { ...previous, [key]: new Date().toISOString() };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // A full or blocked store only costs us the "since you last looked"
        // window, so fall back to the in-memory value rather than failing.
      }
      return next;
    });
  }, []);

  return { visits, markVisited };
}
