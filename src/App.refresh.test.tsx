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
    root: "/workspace",
    projects: [{ name: "tracker", hasBeads: true }],
    selectedProject: "tracker",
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
    selectProject: vi.fn(),
    previewProject: vi.fn().mockResolvedValue([]),
    browseRoot: vi.fn(),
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

describe("workspace navigation", () => {
  afterEach(cleanup);

  it("opens Beads projects and leaves uninitialized folders unavailable", async () => {
    const selectProject = vi.fn();
    hookState.current = {
      ...stateFor({ id: "unused", title: "Unused" }),
      issues: [],
      root: "/workspace/just-vibes",
      projects: [
        { name: "beads-ui", hasBeads: true },
        { name: "notes", hasBeads: false },
      ],
      selectedProject: null,
      dir: "/workspace/just-vibes",
      path: null,
      live: false,
      selectProject,
    };
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: "Open beads-ui" }));

    expect(selectProject).toHaveBeenCalledWith("beads-ui");
    expect(screen.queryByRole("button", { name: /notes/i })).toBeNull();
    expect(screen.getByLabelText("notes does not have Beads initialized")).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Views" })).toBeNull();
  });

  it("orders trackers by recent activity and opens the focused project", async () => {
    const selectProject = vi.fn();
    hookState.current = {
      ...stateFor({ id: "unused", title: "Unused" }),
      issues: [],
      root: "/workspace/just-vibes",
      projects: [
        { name: "older", hasBeads: true, lastChanged: "2026-07-01T10:00:00.000Z" },
        { name: "recent", hasBeads: true, lastChanged: "2026-07-30T10:00:00.000Z" },
      ],
      selectedProject: null,
      dir: "/workspace/just-vibes",
      path: null,
      live: false,
      selectProject,
    };
    const user = userEvent.setup();
    render(<App />);

    const projectRows = screen.getAllByRole("button", { name: /Preview / });
    expect(projectRows.map((button) => button.getAttribute("aria-label"))).toEqual([
      "Preview recent",
      "Preview older",
    ]);
    expect(screen.getByRole("button", { name: "Open recent" })).toBeTruthy();
    const mailbox = screen.getByRole("region", { name: "Project mailbox" });
    expect(mailbox.className).toContain("flex-1");
    expect(mailbox.querySelector(".overflow-y-auto")).toBeTruthy();

    // Desktop windows narrower than the lg breakpoint must still get the split
    // mailbox, not the stacked phone shell.
    const panes = mailbox.firstElementChild as HTMLElement;
    expect(panes.className).toContain("md:grid-cols-[minmax(15rem,20rem)_minmax(0,1fr)]");
    expect(panes.className).toContain("lg:grid-cols-[11.5rem_minmax(16rem,19rem)_minmax(0,1fr)]");

    await user.click(screen.getByRole("button", { name: "Preview older" }));
    await user.click(screen.getByRole("button", { name: "Open older" }));

    expect(selectProject).toHaveBeenCalledWith("older");
  });

  it("returns from a tracker to the workspace", async () => {
    const browseRoot = vi.fn();
    hookState.current = {
      ...stateFor({ id: "bd-1", title: "Issue" }),
      browseRoot,
    };
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: "All projects" }));

    expect(browseRoot).toHaveBeenCalledOnce();
  });
});
