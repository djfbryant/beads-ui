// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildRelations } from "../lib/derive";
import type { Issue } from "../lib/issues";
import KanbanView from "./KanbanView";

const issues: Issue[] = [
  { id: "bd-ready", title: "Ready critical work", priority: 0, status: "open", issue_type: "task" },
  { id: "bd-active", title: "Active high-priority work", priority: 1, status: "in_progress", issue_type: "feature" },
  { id: "bd-blocked", title: "Blocked normal work", priority: 2, status: "blocked", issue_type: "bug" },
  { id: "bd-done", title: "Completed later work", priority: 3, status: "closed", issue_type: "chore" },
];

describe("KanbanView", () => {
  afterEach(cleanup);

  it("places issues into priority mission stages", () => {
    render(
      <KanbanView
        issues={issues}
        byId={new Map(issues.map((issue) => [issue.id, issue]))}
        relations={buildRelations(issues)}
        onIssueSelect={vi.fn()}
      />,
    );

    expect(screen.getByRole("region", { name: "P0 Ready: 1 items" }).textContent).toContain("Ready critical work");
    expect(screen.getByRole("region", { name: "P1 Active: 1 items" }).textContent).toContain("Active high-priority work");
    expect(screen.getByRole("region", { name: "P2 Waiting: 1 items" }).textContent).toContain("Blocked normal work");
    expect(screen.getByRole("region", { name: "P3+ Done: 1 items" }).textContent).toContain("Completed later work");
  });

  it("opens the existing issue detail flow from a card", async () => {
    const onIssueSelect = vi.fn();
    render(
      <KanbanView
        issues={issues}
        byId={new Map(issues.map((issue) => [issue.id, issue]))}
        relations={buildRelations(issues)}
        onIssueSelect={onIssueSelect}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Open details for bd-active" }));
    expect(onIssueSelect).toHaveBeenCalledWith(issues[1]);
  });
});
