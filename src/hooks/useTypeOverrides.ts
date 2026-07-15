import { useState } from "react";

const STORAGE_KEY = "beads-ui:type-overrides";

function load(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
  } catch {
    return {};
  }
}

function save(overrides: Record<string, string>) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(overrides));
}

export function useTypeOverrides() {
  const [overrides, setOverrides] = useState<Record<string, string>>(load);

  const setOverride = (id: string, type: string) => {
    setOverrides((prev) => {
      const next = { ...prev, [id]: type };
      save(next);
      return next;
    });
  };

  const clearOverride = (id: string) => {
    setOverrides((prev) => {
      const next = { ...prev };
      delete next[id];
      save(next);
      return next;
    });
  };

  return { overrides, setOverride, clearOverride };
}
