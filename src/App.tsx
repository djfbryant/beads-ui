import { lazy, Suspense, useCallback, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDownUp,
  CalendarClock,
  CircleDot,
  Clock,
  FileText,
  FolderOpen,
  GitBranch,
  Layers,
  LoaderCircle,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Timer,
  User,
  X,
} from "lucide-react";
import { useIssues } from "./hooks/useIssues";
import { useTypeOverrides } from "./hooks/useTypeOverrides";
import {
  applySort,
  buildRelations,
  computeStats,
  filterIssues,
  isReady,
  type FilterState,
  type RelatedRef,
  type RelationIndex,
  type SortKey,
} from "./lib/derive";
import type { Issue } from "./lib/issues";

const GraphView = lazy(() => import("./components/GraphView"));
const KanbanView = lazy(() => import("./components/KanbanView"));
const MarkdownContent = lazy(() => import("./components/MarkdownContent"));

function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}

function formatDate(value?: string): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "2-digit" }).format(date);
}

function formatRelative(value?: string): string {
  if (!value) return "—";
  const then = new Date(value).getTime();
  if (Number.isNaN(then)) return value;
  const diff = Date.now() - then;
  const mins = Math.round(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.round(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.round(months / 12)}y ago`;
}

/**
 * Last meaningful path segment, skipping the `.beads` directory and the JSONL
 * file itself so `/work/acme-api/.beads/issues.jsonl` reads as `acme-api`.
 */
function folderName(value: string | null): string | null {
  if (!value) return null;
  const segments = value.split(/[\\/]/).filter((part) => part && part !== ".");
  while (segments.length > 0) {
    const last = segments[segments.length - 1];
    if (last === ".beads" || /\.(jsonl|json|db|sqlite3?)$/i.test(last)) segments.pop();
    else break;
  }
  return segments.at(-1) ?? null;
}

function issueType(issue: Issue): string {
  const candidate = issue.issue_type ?? (issue as Issue & { type?: string }).type;
  return candidate ?? "task";
}

function statusLabel(status?: string): string {
  return (status ?? "open").replace(/_/g, " ");
}

/** Each status gets its own colour for at-a-glance scanning. */
function statusColor(status?: string): string {
  switch (status) {
    case "in_progress":
    case "hooked":
      return "bg-grass";
    case "blocked":
      return "bg-rose";
    case "closed":
      return "bg-muted/50";
    case "deferred":
      return "bg-amber";
    case "pinned":
      return "bg-violet";
    default:
      return "bg-accent";
  }
}

function statusTextColor(status?: string): string {
  switch (status) {
    case "in_progress":
    case "hooked":
      return "text-grass";
    case "blocked":
      return "text-rose";
    case "closed":
      return "text-muted";
    case "deferred":
      return "text-amber";
    case "pinned":
      return "text-violet";
    default:
      return "text-accent";
  }
}

function StatusBadge({ status }: { status?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-1.5 text-sm font-medium", statusTextColor(status))}>
      <span className={cx("h-2 w-2 shrink-0 rounded-full", statusColor(status))} />
      <span className="capitalize">{statusLabel(status)}</span>
    </span>
  );
}

/**
 * Priority reads as signal-strength bars rather than a pill: three ticks that
 * fill from the left, so urgency is a shape you can scan down a column without
 * reading any text.
 */
function priorityTone(priority?: number): { filled: number; bar: string; text: string; label: string } {
  if (priority === 0) return { filled: 3, bar: "bg-rose", text: "text-rose", label: "P0" };
  if (priority === 1) return { filled: 2, bar: "bg-amber", text: "text-amber", label: "P1" };
  if (priority === 2) return { filled: 1, bar: "bg-accent", text: "text-accent", label: "P2" };
  if (priority === undefined) return { filled: 0, bar: "bg-muted", text: "text-muted", label: "P–" };
  return { filled: 0, bar: "bg-muted", text: "text-muted", label: `P${priority}` };
}

const TICK_HEIGHTS = ["h-1.5", "h-2.5", "h-3.5"];

/** The row's left edge repeats priority as a colour so the whole list scans vertically. */
function priorityEdge(priority?: number, closed = false): string {
  if (closed) return "bg-muted/30";
  const tone = priorityTone(priority);
  return tone.filled === 0 ? "bg-hairline" : tone.bar;
}

function PriorityMark({ priority, dimmed = false }: { priority?: number; dimmed?: boolean }) {
  const tone = priorityTone(priority);
  return (
    <span className="inline-flex items-center gap-1.5" title={`Priority ${tone.label}`}>
      <span className="flex items-end gap-[2px]" aria-hidden="true">
        {TICK_HEIGHTS.map((height, i) => (
          <span
            key={height}
            className={cx(
              "w-[3px] rounded-[1px]",
              height,
              i < tone.filled ? (dimmed ? "bg-muted/45" : tone.bar) : "bg-hairline",
            )}
          />
        ))}
      </span>
      <span className={cx("font-mono text-xs", dimmed ? "text-muted" : tone.text)}>{tone.label}</span>
    </span>
  );
}

/** Type → colour map so bugs, features, epics etc. read differently. */
function typeColor(type: string): string {
  switch (type) {
    case "bug":
      return "text-rose";
    case "feature":
    case "story":
      return "text-violet";
    case "epic":
    case "milestone":
      return "text-amber";
    case "spike":
    case "decision":
      return "text-teal";
    case "chore":
      return "text-muted";
    default:
      return "text-accent";
  }
}

/** Type is set in coloured mono caps — same information, no container. */
function TypeLabel({ type, dimmed = false }: { type: string; dimmed?: boolean }) {
  return (
    <span
      className={cx(
        "font-mono text-[0.6875rem] font-semibold uppercase tracking-wider",
        dimmed ? "text-muted" : typeColor(type),
      )}
    >
      {type}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Bento grid primitives
// ---------------------------------------------------------------------------

const SPAN: Record<number, string> = {
  3: "sm:col-span-3",
  4: "sm:col-span-4",
  6: "sm:col-span-6",
  8: "sm:col-span-8",
  12: "sm:col-span-12",
};

function Cell({
  span = 4,
  className,
  children,
}: {
  span?: 3 | 4 | 6 | 8 | 12;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <article
      className={cx(
        "col-span-12 rounded-bento border border-hairline bg-surface p-4 shadow-[0_1px_2px_rgba(26,29,36,0.04),0_2px_8px_rgba(26,29,36,0.05)]",
        SPAN[span],
        className,
      )}
    >
      {children}
    </article>
  );
}

function Stat({ label, value, color = "text-ink" }: { label: string; value: number; color?: string }) {
  return (
    <div className="flex items-baseline gap-2">
      <span className={cx("font-mono text-2xl font-semibold leading-none", color)}>{value}</span>
      <span className="eyebrow">{label}</span>
    </div>
  );
}

function MiniBar({ status, count, total }: { status: string; count: number; total: number }) {
  const pct = total > 0 ? Math.round((count / total) * 100) : 0;
  const label = statusLabel(status);
  return (
    <span className="flex items-center gap-1.5" title={`${label}: ${count}`}>
      <span className={cx("text-xs capitalize", statusTextColor(status))}>{label}</span>
      <span className="h-1 w-10 overflow-hidden rounded-full bg-hairline">
        <span className={cx("block h-full rounded-full", statusColor(status))} style={{ width: `${pct}%` }} />
      </span>
      <span className="font-mono text-[0.6875rem] text-muted">{count}</span>
    </span>
  );
}

function OverviewBento({ issues, relations }: { issues: Issue[]; relations: RelationIndex }) {
  const stats = useMemo(() => computeStats(issues, relations), [issues, relations]);
  return (
    <Cell span={12} className="flex flex-wrap items-center gap-x-6 gap-y-3">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <Stat label="Total" value={stats.total} />
        <Stat label="Ready" value={stats.ready} color="text-grass" />
        <Stat label="Active" value={stats.inProgress} color="text-teal" />
        <Stat label="Blocked" value={stats.blocked} color="text-rose" />
        <Stat label="Closed" value={stats.closed} color="text-muted" />
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1.5 border-l border-hairline pl-6 max-sm:ml-0 max-sm:border-l-0 max-sm:pl-0">
        {stats.byStatus.map(({ key, count }) => (
          <MiniBar key={key} status={key} count={count} total={stats.total} />
        ))}
      </div>
    </Cell>
  );
}

// ---------------------------------------------------------------------------
// Toolbar: search + filter chips + sort
// ---------------------------------------------------------------------------

/**
 * Filters are underlined words, not pills — an active filter is the one with a
 * rule beneath it, the way a selected tab reads.
 */
function FilterToggle({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cx(
        "border-b-2 pb-0.5 text-xs transition-colors duration-150",
        active ? "border-accent font-medium text-accent" : "border-transparent text-muted hover:text-ink",
      )}
    >
      {children}
    </button>
  );
}

function FilterGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <span className="font-mono text-[0.625rem] uppercase tracking-wider text-muted/70">{label}</span>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">{children}</div>
    </div>
  );
}

function Toolbar({
  filter,
  setFilter,
  sort,
  setSort,
  availableStatuses,
  availableTypes,
  availablePriorities,
}: {
  filter: FilterState;
  setFilter: React.Dispatch<React.SetStateAction<FilterState>>;
  sort: SortKey;
  setSort: (key: SortKey) => void;
  availableStatuses: string[];
  availableTypes: string[];
  availablePriorities: number[];
}) {
  const toggle = <T,>(set: Set<T>, value: T): Set<T> => {
    const next = new Set(set);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    return next;
  };

  return (
    <Cell span={12} className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <div className="flex min-w-[14rem] flex-1 items-center gap-2 border-b border-hairline pb-1.5 focus-within:border-accent">
          <Search size={14} className="shrink-0 text-muted" />
          <input
            type="search"
            value={filter.search}
            onChange={(e) => setFilter((f) => ({ ...f, search: e.target.value }))}
            placeholder="Search id, title, owner, label…"
            className="w-full bg-transparent text-sm text-ink placeholder:text-muted focus:outline-none"
          />
        </div>
        <label className="flex cursor-pointer select-none items-center gap-1.5 text-xs text-muted">
          <input
            type="checkbox"
            checked={filter.readyOnly}
            onChange={(e) => setFilter((f) => ({ ...f, readyOnly: e.target.checked }))}
            className="h-3.5 w-3.5 cursor-pointer rounded border-hairline accent-accent"
          />
          Ready only
        </label>
        <label className="flex items-center gap-1.5 text-xs text-muted">
          <ArrowDownUp size={13} />
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortKey)}
            className="cursor-pointer border-b border-hairline bg-transparent py-0.5 pr-5 text-xs text-ink focus:outline-none"
          >
            <option value="smart">Dep order</option>
            <option value="priority">Priority</option>
            <option value="updated">Updated</option>
            <option value="created">Created</option>
            <option value="id">ID</option>
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <FilterGroup label="Status">
          {availableStatuses.map((s) => (
            <FilterToggle key={s} active={filter.statuses.has(s)} onClick={() => setFilter((f) => ({ ...f, statuses: toggle(f.statuses, s) }))}>
              <span className="capitalize">{statusLabel(s)}</span>
            </FilterToggle>
          ))}
        </FilterGroup>
        <FilterGroup label="Type">
          {availableTypes.map((t) => (
            <FilterToggle key={t} active={filter.types.has(t)} onClick={() => setFilter((f) => ({ ...f, types: toggle(f.types, t) }))}>
              {t}
            </FilterToggle>
          ))}
        </FilterGroup>
        <FilterGroup label="Priority">
          {availablePriorities.map((p) => (
            <FilterToggle key={p} active={filter.priorities.has(p)} onClick={() => setFilter((f) => ({ ...f, priorities: toggle(f.priorities, p) }))}>
              P{p}
            </FilterToggle>
          ))}
        </FilterGroup>
      </div>
    </Cell>
  );
}

// ---------------------------------------------------------------------------
// Detail modal
// ---------------------------------------------------------------------------

function DetailSection({ title, children }: { title: string; children?: string }) {
  if (!children?.trim()) return null;
  return (
    <section className="space-y-3 rounded-xl border border-hairline/80 bg-white/25 p-4 sm:p-5">
      <h3 className="eyebrow">{title}</h3>
      <Suspense fallback={<p className="whitespace-pre-wrap text-sm leading-6 text-ink/90">{children}</p>}>
        <MarkdownContent>{children}</MarkdownContent>
      </Suspense>
    </section>
  );
}

function RefList({
  title,
  refs,
  byId,
  onSelectId,
}: {
  title: string;
  refs: RelatedRef[];
  byId: Map<string, Issue>;
  onSelectId: (id: string) => void;
}) {
  if (refs.length === 0) return null;
  return (
    <section className="space-y-2">
      <h3 className="eyebrow">{title}</h3>
      <ul className="flex flex-col gap-1.5">
        {refs.map((ref) => {
          const target = byId.get(ref.id);
          return (
            <li key={`${ref.id}:${ref.type}`}>
              <button
                type="button"
                disabled={!target}
                onClick={() => target && onSelectId(ref.id)}
                className={cx(
                  "flex w-full items-center gap-2.5 rounded-md border border-hairline px-3 py-2 text-left text-sm",
                  target ? "hover:border-accent" : "cursor-default opacity-70",
                )}
              >
                <span className={cx("h-2 w-2 shrink-0 rounded-full", statusColor(target?.status))} />
                <span className="font-mono text-xs text-muted">{ref.id}</span>
                <span className="min-w-0 flex-1 truncate text-ink">{target?.title ?? "(not in this view)"}</span>
                {ref.type !== "blocks" && ref.type !== "parent-child" ? <TypeLabel type={ref.type} /> : null}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function MetaItem({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-center gap-2 text-sm text-ink/90">
      <span className="text-muted">{icon}</span>
      <span className="text-muted">{label}:</span>
      <span className="truncate">{value}</span>
    </div>
  );
}

const DOC_TYPES = new Set(["adr", "prd", "doc", "rfc", "other"]);
const CLASSIFY_OPTIONS = ["adr", "prd", "other"] as const;

function IssueModal({
  issue,
  relations,
  byId,
  localOverride,
  onSelectId,
  onClassify,
  onRemoveClassification,
  onClose,
}: {
  issue: Issue;
  relations: RelationIndex;
  byId: Map<string, Issue>;
  localOverride: string | undefined;
  onSelectId: (id: string) => void;
  onClassify: (type: string) => void;
  onRemoveClassification: () => void;
  onClose: () => void;
}) {
  const rel = relations.get(issue.id);
  const parent = rel?.parent;
  const nativeDocType = DOC_TYPES.has((issue.issue_type ?? "").toLowerCase()) ? issue.issue_type : undefined;
  const estimate = issue.estimated_minutes;
  const isClosed = issue.status === "closed";

  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-ink/35 p-4" onClick={onClose}>
      <article
        className="max-h-[90vh] w-full max-w-4xl overflow-hidden rounded-bento border border-hairline bg-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header
          className={cx(
            "flex items-start justify-between gap-4 border-b border-hairline p-6",
            isClosed ? "border-l-4 border-l-muted/45 bg-ink/[0.045]" : null,
          )}
        >
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <TypeLabel type={issueType(issue)} dimmed={isClosed} />
              <span className="font-mono text-xs text-muted">{issue.id}</span>
            </div>
            <h2 className={cx("text-xl font-semibold leading-7", isClosed ? "text-muted line-through decoration-muted/50" : "text-ink")}>
              {issue.title}
            </h2>
            <div className="flex flex-wrap items-center gap-3">
              <StatusBadge status={issue.status} />
              <PriorityMark priority={issue.priority} />
              {isReady(issue, byId, relations) ? <span className="eyebrow">Ready</span> : null}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-md border border-hairline text-muted hover:text-ink"
            aria-label="Close issue details"
          >
            <X size={18} />
          </button>
        </header>

        <div className="max-h-[calc(90vh-132px)] space-y-6 overflow-y-auto p-6">
          <div className="grid gap-2.5 sm:grid-cols-2">
            <MetaItem icon={<User size={15} />} label="Owner" value={issue.owner ?? issue.assignee ?? "Unassigned"} />
            <MetaItem icon={<GitBranch size={15} />} label="Deps" value={`${issue.dependency_count ?? rel?.blockedBy.length ?? 0} blocking · ${issue.dependent_count ?? rel?.blocks.length ?? 0} dependents`} />
            <MetaItem icon={<Clock size={15} />} label="Updated" value={`${formatDate(issue.updated_at)} (${formatRelative(issue.updated_at)})`} />
            <MetaItem icon={<CalendarClock size={15} />} label="Created" value={formatDate(issue.created_at)} />
            {issue.started_at ? <MetaItem icon={<Clock size={15} />} label="Started" value={formatDate(issue.started_at)} /> : null}
            {issue.closed_at ? <MetaItem icon={<Clock size={15} />} label="Closed" value={formatDate(issue.closed_at)} /> : null}
            {issue.due_at ? <MetaItem icon={<CalendarClock size={15} />} label="Due" value={formatDate(issue.due_at)} /> : null}
            {typeof estimate === "number" ? <MetaItem icon={<Timer size={15} />} label="Estimate" value={`${estimate} min`} /> : null}
          </div>

          {parent ? (
            <RefList title="Parent" refs={[{ id: parent, type: "parent-child" }]} byId={byId} onSelectId={onSelectId} />
          ) : null}
          <RefList title="Blocked by" refs={rel?.blockedBy ?? []} byId={byId} onSelectId={onSelectId} />
          <RefList title="Blocks" refs={rel?.blocks ?? []} byId={byId} onSelectId={onSelectId} />
          <RefList
            title="Children"
            refs={(rel?.children ?? []).map((id) => ({ id, type: "parent-child" }))}
            byId={byId}
            onSelectId={onSelectId}
          />
          <RefList title="Related" refs={rel?.related ?? []} byId={byId} onSelectId={onSelectId} />

          <DetailSection title="Description">{issue.description}</DetailSection>
          <DetailSection title="Design">{issue.design}</DetailSection>
          <DetailSection title="Acceptance Criteria">{issue.acceptance_criteria}</DetailSection>
          <DetailSection title="Notes">{issue.notes}</DetailSection>
          {issue.status === "closed" ? <DetailSection title="Close Reason">{issue.close_reason}</DetailSection> : null}

          {issue.comments && issue.comments.length > 0 ? (
            <section className="space-y-2">
              <h3 className="eyebrow">Comments ({issue.comments.length})</h3>
              <ul className="flex flex-col gap-3">
                {issue.comments.map((comment, i) => (
                  <li key={comment.id ?? i} className="rounded-md border border-hairline p-3">
                    <div className="mb-1 flex items-center gap-2 text-xs text-muted">
                      <span className="font-medium text-ink">{comment.author ?? "unknown"}</span>
                      <span>{formatRelative(comment.created_at)}</span>
                    </div>
                    {comment.text ? (
                      <Suspense fallback={<p className="whitespace-pre-wrap text-sm leading-6 text-ink/90">{comment.text}</p>}>
                        <MarkdownContent compact>{comment.text}</MarkdownContent>
                      </Suspense>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {issue.labels && issue.labels.length > 0 ? (
            <section className="space-y-2">
              <h3 className="eyebrow">Labels</h3>
              <p className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-xs text-muted">
                {issue.labels.map((label) => (
                  <span key={label}>#{label}</span>
                ))}
              </p>
            </section>
          ) : null}

          {!nativeDocType ? (
            <div className="border-t border-hairline pt-5">
              <p className="eyebrow mb-2">Classify as document</p>
              {localOverride ? (
                <div className="flex items-center gap-3">
                  <span className="rounded-md border border-accent px-2 py-1 text-xs font-medium uppercase text-accent">{localOverride}</span>
                  <button type="button" onClick={onRemoveClassification} className="text-xs text-muted underline hover:text-ink">
                    Remove
                  </button>
                </div>
              ) : (
                <div className="flex gap-2">
                  {CLASSIFY_OPTIONS.map((type) => (
                    <button
                      key={type}
                      type="button"
                      onClick={() => onClassify(type)}
                      className="rounded-md border border-hairline px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted hover:border-accent hover:text-accent"
                    >
                      {type}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : null}
        </div>
      </article>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Issue list
// ---------------------------------------------------------------------------

function IssueTable({
  issues,
  byId,
  relations,
  onSelect,
}: {
  issues: Issue[];
  byId: Map<string, Issue>;
  relations: RelationIndex;
  onSelect: (issue: Issue) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-bento border border-hairline bg-surface shadow-[0_1px_2px_rgba(26,29,36,0.04),0_2px_8px_rgba(26,29,36,0.05)]">
      <table className="w-full min-w-[1100px] table-fixed text-left text-sm">
        <thead className="border-b border-hairline text-xs">
          <tr className="[&>th]:px-4 [&>th]:py-3 [&>th]:font-mono [&>th]:font-medium [&>th]:uppercase [&>th]:tracking-wider [&>th]:text-muted">
            <th scope="col" className="w-32">ID</th>
            <th scope="col" className="w-14">Pri</th>
            <th scope="col" className="w-24">Type</th>
            <th scope="col">Summary</th>
            <th scope="col" className="w-40">Owner</th>
            <th scope="col" className="w-36">Status</th>
            <th scope="col" className="w-28">Updated</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-hairline">
          {issues.map((issue) => {
            const closed = issue.status === "closed";
            return (
              <tr
                key={issue.id}
                onClick={() => onSelect(issue)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onSelect(issue);
                  }
                }}
                tabIndex={0}
                className={cx(
                  "cursor-pointer transition-colors duration-150 focus:outline-none",
                  // Closed work is settled: sunk into the surface, everything desaturated.
                  closed
                    ? "bg-ink/[0.045] text-muted hover:bg-ink/[0.07] focus:bg-ink/[0.07]"
                    : "hover:bg-ink/[0.03] focus:bg-ink/[0.03]",
                )}
                aria-label={`Open details for ${issue.id}${closed ? " (closed)" : ""}`}
              >
                <td className="relative px-4 py-3 align-top font-mono text-xs text-muted">
                  <span aria-hidden="true" className={cx("absolute inset-y-0 left-0 w-[3px]", priorityEdge(issue.priority, closed))} />
                  {issue.id}
                </td>
                <td className="px-4 py-3 align-top"><PriorityMark priority={issue.priority} dimmed={closed} /></td>
                <td className="px-4 py-3 align-top"><TypeLabel type={issueType(issue)} dimmed={closed} /></td>
                <td className="min-w-0 px-4 py-3 align-top">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={cx(
                        "min-w-0 truncate font-medium",
                        closed ? "text-muted line-through decoration-muted/50" : "text-ink",
                      )}
                    >
                      {issue.title}
                    </span>
                    {!closed && isReady(issue, byId, relations) ? <span className="eyebrow shrink-0">Ready</span> : null}
                  </div>
                </td>
                <td className="px-4 py-3 align-top text-muted">
                  <span className="block truncate">{issue.owner ?? issue.assignee ?? "—"}</span>
                </td>
                <td className="px-4 py-3 align-top"><StatusBadge status={issue.status} /></td>
                <td className="px-4 py-3 align-top text-muted">{formatRelative(issue.updated_at)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

type Page = "list" | "kanban" | "graph" | "docs";

function initialPage(): Page {
  const page = new URLSearchParams(window.location.search).get("page");
  return page === "kanban" ? "kanban" : "list";
}

function isDoc(issue: Issue, overrides: Record<string, string>): boolean {
  const type = overrides[issue.id] ?? issue.issue_type ?? "";
  return DOC_TYPES.has(type.toLowerCase());
}

const emptyFilter: FilterState = {
  search: "",
  statuses: new Set(),
  types: new Set(),
  priorities: new Set(),
  readyOnly: false,
};

export default function App() {
  const {
    issues,
    dir,
    path,
    error,
    loading,
    refreshing,
    live,
    source,
    canSelectLocalFolder,
    usesNativeDirectoryPicker,
    selectLocalFolder,
    selectLocalFiles,
    useServerFolder,
    refresh,
  } = useIssues();
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const { overrides, setOverride, clearOverride } = useTypeOverrides();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [page, setPage] = useState<Page>(initialPage);
  const [showClosed, setShowClosed] = useState(false);
  const [filter, setFilter] = useState<FilterState>(emptyFilter);
  const [sort, setSort] = useState<SortKey>("smart");
  const selectIssue = useCallback((issue: Issue) => setSelectedId(issue.id), []);

  // The folder name is the clearest answer to "which project am I looking at?",
  // so it becomes the page title and the full path drops to a subtitle.
  const projectName = useMemo(() => folderName(dir ?? path), [dir, path]);

  const byId = useMemo(() => new Map(issues.map((i) => [i.id, i])), [issues]);
  const selected = selectedId ? byId.get(selectedId) ?? null : null;
  const relations = useMemo(() => buildRelations(issues), [issues]);

  const regularIssues = useMemo(() => issues.filter((i) => !isDoc(i, overrides)), [issues, overrides]);
  const docIssues = useMemo(() => issues.filter((i) => isDoc(i, overrides)), [issues, overrides]);

  const availableStatuses = useMemo(() => {
    const set = new Set<string>();
    for (const i of regularIssues) set.add(i.status ?? "open");
    return [...set].sort();
  }, [regularIssues]);
  const availableTypes = useMemo(() => {
    const set = new Set<string>();
    for (const i of regularIssues) set.add(issueType(i));
    return [...set].sort();
  }, [regularIssues]);
  const availablePriorities = useMemo(() => {
    const set = new Set<number>();
    for (const i of regularIssues) if (typeof i.priority === "number") set.add(i.priority);
    return [...set].sort((a, b) => a - b);
  }, [regularIssues]);

  const visibleIssues = useMemo(() => {
    const base = showClosed ? regularIssues : regularIssues.filter((i) => i.status !== "closed");
    const filtered = filterIssues(base, filter, byId, relations);
    return applySort(filtered, sort);
  }, [regularIssues, showClosed, filter, byId, relations, sort]);

  const closedCount = useMemo(() => regularIssues.filter((i) => i.status === "closed").length, [regularIssues]);

  const navigatePage = (nextPage: Page) => {
    setPage(nextPage);
    const url = new URL(window.location.href);
    if (nextPage === "kanban") {
      url.searchParams.set("page", "kanban");
      url.searchParams.delete("variant");
    } else {
      url.searchParams.delete("page");
      url.searchParams.delete("variant");
    }
    window.history.replaceState({}, "", url);
  };

  return (
    <main className="min-h-dvh">
      <div className="mx-auto flex min-h-dvh w-full max-w-[1280px] flex-col gap-6 px-5 py-10 sm:px-8 lg:px-20">
        <header className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <p className="eyebrow mb-2 flex items-center gap-1.5">
              <CircleDot size={13} /> Beads Tracker · {source === "local" ? "Local folder" : "Configured folder"}
            </p>
            <h1 className="flex min-w-0 items-center gap-3 text-[clamp(1.75rem,3.2vw,2.5rem)] font-semibold leading-[1.08] tracking-[-0.025em] text-ink">
              <FolderOpen size={26} className="shrink-0 text-accent" />
              <span className="truncate">{projectName ?? "No tracker selected"}</span>
            </h1>
            <p className="mt-2 truncate font-mono text-xs text-muted" title={path ?? dir ?? undefined}>
              {path ?? dir ?? "Choose a folder to get started"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className={cx("inline-flex items-center gap-1.5 text-xs", live ? "text-accent" : "text-muted")}>
              <Radio size={13} />
              {live ? "Live" : "Connecting"}
            </span>
            <span className="font-mono text-xs text-muted">{issues.length} items</span>
            <button
              type="button"
              onClick={() => void refresh()}
              disabled={loading || refreshing}
              className="grid h-8 w-8 place-items-center rounded-md border border-hairline text-muted hover:text-ink disabled:cursor-wait disabled:opacity-60"
              aria-label={refreshing ? "Refreshing issues" : "Refresh issues"}
              title={refreshing ? "Refreshing issues" : "Refresh issues"}
            >
              <RefreshCw size={14} className={loading || refreshing ? "animate-spin" : undefined} />
            </button>
            {source === "local" ? (
              <button
                type="button"
                onClick={useServerFolder}
                className="inline-flex items-center gap-1.5 text-xs text-muted underline decoration-hairline underline-offset-4 hover:text-ink"
                title="Stop using the selected local folder and switch back to the configured tracker"
              >
                <RotateCcw size={13} />
                Use configured folder
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => {
                if (usesNativeDirectoryPicker) void selectLocalFolder();
                else folderInputRef.current?.click();
              }}
              disabled={!canSelectLocalFolder}
              className="inline-flex items-center gap-2 rounded-md bg-accent px-4 py-2.5 text-sm font-semibold text-surface transition-opacity duration-150 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <FolderOpen size={15} />
              Change folder
            </button>
            <input
              ref={folderInputRef}
              type="file"
              multiple
              className="hidden"
              aria-hidden="true"
              {...({ webkitdirectory: "" } as React.InputHTMLAttributes<HTMLInputElement>)}
              onChange={(event) => {
                if (event.target.files) void selectLocalFiles(event.target.files);
                event.target.value = "";
              }}
            />
          </div>
        </header>

        {error ? (
          <div className="flex items-start gap-3 rounded-bento border border-hairline p-5 text-sm text-ink">
            <AlertCircle size={18} className="mt-0.5 shrink-0 text-accent" />
            <div>
              <div className="font-medium">{source === "local" ? "Selected folder is not a Beads tracker" : "Unable to read tracker"}</div>
              <div className="mt-1 text-muted">{error}</div>
            </div>
          </div>
        ) : null}

        {page !== "docs" && page !== "kanban" && regularIssues.length > 0 ? <OverviewBento issues={regularIssues} relations={relations} /> : null}

        <nav className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline" aria-label="Views">
          <div className="flex gap-1">
            {(
              [
                ["list", "List"],
                ["kanban", "Kanban"],
                ["graph", "Graph"],
                ["docs", `Docs${docIssues.length > 0 ? ` (${docIssues.length})` : ""}`],
              ] as Array<[Page, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => navigatePage(key)}
                className={cx(
                  "-mb-px border-b-2 px-3 py-2.5 text-sm font-medium transition-colors duration-150",
                  page === key ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink",
                )}
              >
                {label}
              </button>
            ))}
          </div>
          {page === "list" ? (
            <label className="flex cursor-pointer select-none items-center gap-2 pb-1 text-sm text-muted">
              <input
                type="checkbox"
                checked={showClosed}
                onChange={(event) => setShowClosed(event.target.checked)}
                className="h-4 w-4 cursor-pointer rounded border-hairline accent-accent"
              />
              Show closed{closedCount > 0 ? ` (${closedCount})` : ""}
            </label>
          ) : null}
        </nav>

        {page === "list" ? (
          <>
            <Toolbar
              filter={filter}
              setFilter={setFilter}
              sort={sort}
              setSort={setSort}
              availableStatuses={availableStatuses}
              availableTypes={availableTypes}
              availablePriorities={availablePriorities}
            />
            {loading ? (
              <div className="flex items-center gap-2 rounded-bento border border-hairline p-6 text-sm text-muted">
                <LoaderCircle size={18} className="animate-spin" />
                Loading issues
              </div>
            ) : visibleIssues.length === 0 ? (
              <div className="rounded-bento border border-hairline p-6 text-sm text-muted">
                {regularIssues.length > 0 ? "No issues match the current filters." : "No issues found."}
              </div>
            ) : (
              <IssueTable issues={visibleIssues} byId={byId} relations={relations} onSelect={selectIssue} />
            )}
          </>
        ) : page === "kanban" ? (
          loading ? (
            <div className="flex items-center gap-2 rounded-bento border border-hairline p-6 text-sm text-muted">
              <LoaderCircle size={18} className="animate-spin" />
              Loading Kanban board
            </div>
          ) : regularIssues.length === 0 ? (
            <div className="rounded-bento border border-hairline p-6 text-sm text-muted">No issues to arrange.</div>
          ) : (
            <Suspense
              fallback={
                <div className="flex items-center gap-2 rounded-bento border border-hairline p-6 text-sm text-muted">
                  <LoaderCircle size={18} className="animate-spin" />
                  Loading Kanban board
                </div>
              }
            >
              <KanbanView
                issues={regularIssues}
                byId={byId}
                relations={relations}
                onIssueSelect={selectIssue}
              />
            </Suspense>
          )
        ) : page === "graph" ? (
          !loading && regularIssues.length > 0 ? (
            <Suspense
              fallback={
                <div className="flex items-center gap-2 rounded-bento border border-hairline p-6 text-sm text-muted">
                  <LoaderCircle size={18} className="animate-spin" />
                  Loading graph
                </div>
              }
            >
              <GraphView issues={regularIssues} onIssueSelect={selectIssue} />
            </Suspense>
          ) : (
            <div className="rounded-bento border border-hairline p-6 text-sm text-muted">No issues to graph.</div>
          )
        ) : (
          <div className="overflow-x-auto rounded-bento border border-hairline bg-surface shadow-[0_1px_2px_rgba(26,29,36,0.04),0_2px_8px_rgba(26,29,36,0.05)]">
            {loading ? (
              <div className="flex items-center gap-2 p-6 text-sm text-muted">
                <LoaderCircle size={18} className="animate-spin" />
                Loading
              </div>
            ) : docIssues.length === 0 ? (
              <div className="flex items-center gap-3 p-6 text-sm text-muted">
                <Layers size={18} className="shrink-0 text-muted" />
                <span>
                  No documents found. Create items with <code className="rounded bg-ink/5 px-1 py-0.5 font-mono text-xs">issue_type: adr</code> or{" "}
                  <code className="rounded bg-ink/5 px-1 py-0.5 font-mono text-xs">prd</code>, or classify any issue from its detail view.
                </span>
              </div>
            ) : (
              <table className="w-full min-w-[760px] table-fixed text-left text-sm">
                <thead className="border-b border-hairline text-xs">
                  <tr className="[&>th]:px-4 [&>th]:py-3 [&>th]:font-mono [&>th]:font-medium [&>th]:uppercase [&>th]:tracking-wider [&>th]:text-muted">
                    <th scope="col" className="w-32">ID</th>
                    <th scope="col">Title</th>
                    <th scope="col" className="w-24">Type</th>
                    <th scope="col" className="w-28">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {docIssues.map((issue) => (
                    <tr
                      key={issue.id}
                      onClick={() => setSelectedId(issue.id)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          setSelectedId(issue.id);
                        }
                      }}
                      tabIndex={0}
                      className="cursor-pointer transition-colors duration-150 hover:bg-ink/[0.03] focus:bg-ink/[0.03] focus:outline-none"
                      aria-label={`Open details for ${issue.id}`}
                    >
                      <td className="px-4 py-3 align-top font-mono text-xs text-muted">{issue.id}</td>
                      <td className="min-w-0 px-4 py-3 align-top"><div className="truncate font-medium text-ink">{issue.title}</div></td>
                      <td className="px-4 py-3 align-top"><TypeLabel type={overrides[issue.id] ?? issueType(issue)} /></td>
                      <td className="px-4 py-3 align-top text-muted">{formatDate(issue.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        <footer className="mt-auto flex items-center gap-2 pt-4 text-xs text-muted">
          <FileText size={13} />
          <span>Read-only view · sourced from {source === "local" ? "a local folder" : "the configured tracker"}.</span>
        </footer>
      </div>

      {selected ? (
        <IssueModal
          issue={selected}
          relations={relations}
          byId={byId}
          localOverride={overrides[selected.id]}
          onSelectId={(id) => {
            if (byId.has(id)) setSelectedId(id);
          }}
          onClassify={(type) => {
            setOverride(selected.id, type);
            setSelectedId(null);
            navigatePage("docs");
          }}
          onRemoveClassification={() => {
            clearOverride(selected.id);
            setSelectedId(null);
            navigatePage("list");
          }}
          onClose={() => setSelectedId(null)}
        />
      ) : null}
    </main>
  );
}
