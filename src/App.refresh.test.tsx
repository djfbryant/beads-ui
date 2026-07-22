// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IssuesState } from "./hooks/useIssues";
import type { Issue } from "./lib/issues";

const hookState = vi.hoisted(() => ({ current: null as IssuesState | null }));

vi.mock("./hooks/useIssues", () => ({
  useIssues: () => hookState.current,
}));

vi.mock("./hooks/useTypeOverrides", () => ({
  useTypeOverrides: () => ({ overrides: {}, setOverride: vi.fn(), clearOverride: vi.fn() }),
}));

import App from "./App";

function stateFor(issue: Issue): IssuesState {
  return {
    issues: [issue],
    dir: "/tracker",
    path: "/tracker/issues.jsonl",
    error: null,
    loading: false,
    refreshing: false,
    live: true,
    source: "server",
    canSelectLocalFolder: false,
    usesNativeDirectoryPicker: false,
    selectLocalFolder: vi.fn(),
    selectLocalFiles: vi.fn(),
    useServerFolder: vi.fn(),
    refresh: vi.fn(),
  };
}

describe("open issue details", () => {
  afterEach(cleanup);

  beforeEach(() => {
    hookState.current = stateFor({ id: "bd-1", title: "Before change", status: "open" });
  });

  it("shows refreshed issue content without closing and reopening the pop-out", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<App />);

    await user.click(screen.getByRole("row", { name: /Open details for bd-1/i }));
    const details = screen.getByRole("button", { name: "Close issue details" }).closest("article");
    expect(details).not.toBeNull();
    expect(within(details!).getByRole("heading", { level: 2 }).textContent).toBe("Before change");

    hookState.current = stateFor({ id: "bd-1", title: "After change", status: "open" });
    rerender(<App />);

    expect(within(details!).getByRole("heading", { level: 2 }).textContent).toBe("After change");
  });

  it("renders Markdown fields as readable rich content", async () => {
    hookState.current = stateFor({
      id: "bd-1",
      title: "Markdown issue",
      status: "open",
      description: [
        "# Implementation plan",
        "",
        "- [x] Parse **Markdown**",
        "- [ ] Verify tables",
        "",
        "| Field | Value |",
        "| --- | --- |",
        "| Status | ready |",
        "",
        "[Reference](https://example.com)",
        "",
        "<script>alert('unsafe')</script>",
      ].join("\n"),
    });
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("row", { name: /Open details for bd-1/i }));
    const details = screen.getByRole("button", { name: "Close issue details" }).closest("article");
    expect(details).not.toBeNull();
    const content = within(details!);

    expect(await content.findByRole("heading", { name: "Implementation plan", level: 1 })).toBeTruthy();
    expect(content.getAllByRole("checkbox").some((checkbox) => (checkbox as HTMLInputElement).checked)).toBe(true);
    expect(content.getByRole("table")).toBeTruthy();
    expect(content.getByRole("link", { name: "Reference" }).getAttribute("rel")).toBe("noreferrer noopener");
    expect(document.querySelector("script")).toBeNull();
  });
});
