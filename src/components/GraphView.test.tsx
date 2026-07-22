// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Issue } from "../lib/issues";
import GraphView from "./GraphView";

class ResizeObserverStub implements ResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
});

function issue(id: string, dependencies?: Issue["dependencies"]): Issue {
  return { id, title: `Issue ${id}`, dependencies };
}

describe("GraphView", () => {
  it("counts only beads that participate in dependency relationships", () => {
    render(
      <GraphView
        issues={[
          issue("bd-a"),
          issue("bd-b", [{ depends_on_id: "bd-a", type: "blocks" }]),
          issue("bd-c", [{ depends_on_id: "bd-b", type: "blocks" }]),
          issue("bd-isolated"),
        ]}
        onIssueSelect={vi.fn()}
      />,
    );

    expect(screen.getByText("2 relationships across 3 items")).toBeTruthy();
    expect(screen.getByRole("button", { name: /re-layout/i })).toBeTruthy();
    expect(screen.getByText(/hover to trace direct relationships/i)).toBeTruthy();
  });

  it("keeps the empty state when there are no dependency edges", () => {
    render(<GraphView issues={[issue("bd-a")]} onIssueSelect={vi.fn()} />);

    expect(screen.getByText(/no dependency edges are present/i)).toBeTruthy();
  });
});
