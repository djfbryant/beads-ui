import { AlertTriangle, ArrowRight, Check, CircleDot, Layers3, MoveRight } from "lucide-react";
import { isReady, type RelationIndex } from "../lib/derive";
import type { Issue } from "../lib/issues";

type FlowKey = "ready" | "active" | "waiting" | "done";

type PriorityLane = {
  key: string;
  label: string;
  name: string;
  directive: string;
  tone: string;
  edge: string;
  wash: string;
  matches: (issue: Issue) => boolean;
};

const PRIORITY_LANES: PriorityLane[] = [
  {
    key: "p0",
    label: "P0",
    name: "Critical",
    directive: "Stop the line",
    tone: "text-rose",
    edge: "border-rose",
    wash: "bg-rose/[0.035]",
    matches: (issue) => issue.priority === 0,
  },
  {
    key: "p1",
    label: "P1",
    name: "High",
    directive: "Protect momentum",
    tone: "text-amber",
    edge: "border-amber",
    wash: "bg-amber/[0.035]",
    matches: (issue) => issue.priority === 1,
  },
  {
    key: "p2",
    label: "P2",
    name: "Normal",
    directive: "The working queue",
    tone: "text-accent",
    edge: "border-accent",
    wash: "bg-accent/[0.025]",
    matches: (issue) => issue.priority === 2,
  },
  {
    key: "later",
    label: "P3+",
    name: "Later",
    directive: "Keep today clear",
    tone: "text-muted",
    edge: "border-muted/40",
    wash: "bg-ink/[0.018]",
    matches: (issue) => issue.priority === undefined || issue.priority >= 3,
  },
];

const FLOW_STAGES: Array<{
  key: FlowKey;
  label: string;
  verb: string;
  tone: string;
}> = [
  { key: "ready", label: "Ready", verb: "Pull", tone: "bg-accent" },
  { key: "active", label: "Active", verb: "Protect", tone: "bg-grass" },
  { key: "waiting", label: "Waiting", verb: "Unblock", tone: "bg-amber" },
  { key: "done", label: "Done", verb: "Learn", tone: "bg-muted/50" },
];

function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}

function issueType(issue: Issue): string {
  return issue.issue_type ?? (issue as Issue & { type?: string }).type ?? "task";
}

function owner(issue: Issue): string {
  return issue.owner ?? issue.assignee ?? "Unassigned";
}

function flowBucket(issue: Issue, byId: Map<string, Issue>, relations: RelationIndex): FlowKey {
  if (issue.status === "closed") return "done";
  if (issue.status === "in_progress" || issue.status === "hooked") return "active";
  if (issue.status === "blocked" || issue.status === "deferred") return "waiting";
  return isReady(issue, byId, relations) ? "ready" : "waiting";
}

function issuesFor(
  issues: Issue[],
  lane: PriorityLane,
  stage: FlowKey,
  byId: Map<string, Issue>,
  relations: RelationIndex,
): Issue[] {
  return issues.filter((issue) => lane.matches(issue) && flowBucket(issue, byId, relations) === stage);
}

function StateSignal({ state }: { state: FlowKey }) {
  const className = state === "active" ? "text-grass" : state === "waiting" ? "text-amber" : "text-muted";
  const icon =
    state === "active" ? <CircleDot size={11} /> :
    state === "waiting" ? <AlertTriangle size={11} /> :
    state === "done" ? <Check size={11} /> :
    <ArrowRight size={11} />;
  return (
    <span className={cx("inline-flex items-center gap-1 font-mono text-[0.5625rem] font-medium uppercase tracking-wider", className)}>
      {icon}
      {state}
    </span>
  );
}

function WorkCard({
  issue,
  state,
  onSelect,
}: {
  issue: Issue;
  state: FlowKey;
  onSelect: (issue: Issue) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onSelect(issue)}
      className={cx(
        "group relative w-full overflow-hidden rounded-xl border border-hairline bg-surface p-3 text-left text-ink shadow-[0_1px_2px_rgba(26,29,36,0.04)] transition-[border-color,transform,box-shadow] hover:-translate-y-0.5 hover:border-accent/50 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-accent/25",
        state === "done" && "opacity-65",
      )}
      aria-label={`Open details for ${issue.id}`}
    >
      <span className="flex items-center justify-between gap-3 font-mono text-[0.625rem] text-muted">
        <span>{issue.id}</span>
        <span className="uppercase tracking-wider">{issueType(issue)}</span>
      </span>
      <span className={cx("mt-2 block text-xs font-medium leading-snug", state === "done" && "line-through decoration-muted/50")}>
        {issue.title}
      </span>
      <span className="mt-3 flex items-center justify-between gap-3">
        <StateSignal state={state} />
        <span className="max-w-[8rem] truncate text-[0.625rem] text-muted">{owner(issue)}</span>
      </span>
    </button>
  );
}

function BoardHeading({ issues }: { issues: Issue[] }) {
  const urgent = issues.filter((issue) => issue.priority === 0 || issue.priority === 1).length;
  const active = issues.filter((issue) => issue.status === "in_progress" || issue.status === "hooked").length;
  const blocked = issues.filter((issue) => issue.status === "blocked").length;
  return (
    <header className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
      <div className="max-w-2xl">
        <p className="eyebrow mb-2 flex items-center gap-2"><Layers3 size={13} /> Kanban · Priority and flow</p>
        <h2 className="text-[clamp(1.9rem,3vw,2.6rem)] font-semibold leading-[1.06] tracking-[-0.03em] text-ink">Priority mission lanes</h2>
        <p className="mt-2 max-w-[62ch] text-sm leading-6 text-muted">
          Each priority follows a left-to-right path, keeping urgency and delivery state visible at the same time.
        </p>
      </div>
      <div className="flex flex-wrap items-stretch gap-2">
        {[
          ["Urgent", urgent, "text-rose"],
          ["In motion", active, "text-grass"],
          ["Blocked", blocked, "text-amber"],
          ["All work", issues.length, "text-ink"],
        ].map(([label, value, tone]) => (
          <div key={String(label)} className="min-w-[5.25rem] rounded-xl border border-hairline bg-surface px-3 py-2.5">
            <strong className={cx("block font-mono text-xl leading-none", String(tone))}>{value}</strong>
            <span className="mt-1.5 block text-[0.625rem] text-muted">{label}</span>
          </div>
        ))}
      </div>
      <p className="flex items-center gap-2 border-l-2 border-accent pl-3 font-mono text-[0.625rem] font-medium uppercase tracking-wider text-muted lg:hidden">
        <MoveRight size={13} className="text-accent" /> Swipe sideways to follow Ready → Active → Waiting → Done
      </p>
    </header>
  );
}

export default function KanbanView({
  issues,
  byId,
  relations,
  onIssueSelect,
}: {
  issues: Issue[];
  byId: Map<string, Issue>;
  relations: RelationIndex;
  onIssueSelect: (issue: Issue) => void;
}) {
  return (
    <div className="space-y-5">
      <BoardHeading issues={issues} />
      <div className="space-y-3">
        {PRIORITY_LANES.map((lane, laneIndex) => {
          const laneIssues = issues.filter(lane.matches);
          return (
            <section
              key={lane.key}
              className={cx("overflow-hidden rounded-bento border border-hairline bg-surface", laneIndex === 0 && laneIssues.length > 0 && "border-rose/40")}
              aria-label={`${lane.label} ${lane.name}: ${laneIssues.length} items`}
            >
              <div className="grid lg:grid-cols-[12rem_minmax(0,1fr)]">
                <header className={cx("flex flex-row items-center gap-4 border-b border-l-4 border-hairline p-4 lg:flex-col lg:items-start lg:border-b-0 lg:border-r", lane.edge, lane.wash)}>
                  <div>
                    <strong className={cx("font-mono text-[clamp(2.5rem,5vw,4.5rem)] font-semibold leading-none tracking-[-0.08em]", lane.tone)}>{lane.label}</strong>
                    <p className="mt-2 text-sm font-semibold text-ink">{lane.name}</p>
                  </div>
                  <div className="ml-auto lg:ml-0 lg:mt-auto">
                    <p className="font-mono text-[0.625rem] font-medium uppercase tracking-wider text-muted">{lane.directive}</p>
                    <p className="mt-1 text-xs text-muted">{laneIssues.length} items on this mission</p>
                  </div>
                </header>
                <div className="overflow-x-auto">
                  <div className="min-w-[820px] p-3">
                    <div className="relative grid grid-cols-4 gap-3 pb-2">
                      <div className="absolute left-[12.5%] right-[12.5%] top-3.5 border-t border-dashed border-hairline" aria-hidden="true" />
                      {FLOW_STAGES.map((stage, stageIndex) => {
                        const stageIssues = issuesFor(issues, lane, stage.key, byId, relations);
                        const hiddenCount = Math.max(0, stageIssues.length - 6);
                        return (
                          <div key={stage.key} className="relative z-[1]">
                            <header className="mb-3 flex items-start gap-2 bg-surface">
                              <span className={cx("mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full border-4 border-surface text-[0.625rem] font-semibold text-surface", stage.tone)}>
                                {stageIndex + 1}
                              </span>
                              <div>
                                <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">{stage.label}<MoveRight size={11} className="text-muted" /></div>
                                <div className="mt-0.5 text-[0.625rem] text-muted">{stage.verb} · {stageIssues.length}</div>
                              </div>
                            </header>
                            <section
                              className={cx("min-h-[8rem] space-y-2 rounded-xl border border-hairline p-2", stage.key === "active" ? "bg-grass/[0.035]" : lane.wash)}
                              aria-label={`${lane.label} ${stage.label}: ${stageIssues.length} items`}
                            >
                              {stageIssues.slice(0, 6).map((issue) => (
                                <WorkCard key={issue.id} issue={issue} state={stage.key} onSelect={onIssueSelect} />
                              ))}
                              {stageIssues.length === 0 ? (
                                <p className="flex h-16 items-center justify-center font-mono text-[0.625rem] uppercase tracking-wider text-muted/60">Station clear</p>
                              ) : null}
                              {hiddenCount > 0 ? <p className="py-1 text-center font-mono text-[0.625rem] text-muted">+ {hiddenCount} more</p> : null}
                            </section>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
