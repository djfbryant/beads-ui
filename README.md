# Beads UI

A read-only TypeScript front end for browsing a [Beads](https://gastownhall.github.io/beads/) issue tracker. It reads the tracker's `issues.jsonl` and presents it through the **Bento Quiet** design system (see `DESIGN.md`).

## Features

- **Overview bento** — total / ready / in-progress stats plus status and priority breakdowns.
- **Search, filter, and sort** — free-text search and status / type / priority filter chips, a "ready only" toggle, and dependency-order / priority / recency sorting.
- **Ready view** — surfaces Beads' core concept: open issues whose blocking dependencies are all closed.
- **Priority mission lanes** — a Kanban view that groups work by priority and carries each lane through ready, active, waiting, and done stages, keeping urgency and flow visible together.
- **Enriched list** — ID, priority, type, owner, status, and last-updated columns.
- **Dependency graph** — force-directed, draggable layout of blocking and related edges.
- **Rich detail view** — blockers, blocks, parent/children, related links, comments, close reason, due/estimate, labels, and timestamps.
- **Docs view** — `adr` / `prd` / `doc` items, plus a local-only classify override for ad-hoc tagging.
- **Workspace browser** — choose a top-level folder, see all immediate project folders, and open the ones with Beads initialized.
- **Activity summary** — the workspace reads like a mail inbox, and selecting a project shows what changed in its tracker since you last opened it: what you closed, picked up, opened, and revised. Derived from the tracker's own timestamps, so it needs no network and no model.

## Run Locally

```sh
BEADS_ROOT=/path/to/workspace npm run dev
```

`BEADS_ROOT` should point at the top-level folder containing your projects. For example, if your projects live under `/work/just-vibes`, use `BEADS_ROOT=/work/just-vibes`. The app scans each immediate subdirectory for `.beads/issues.jsonl` or `issues.jsonl`. Folders without either file are shown but cannot be opened.

If `BEADS_ROOT` is omitted, the app defaults to the parent of this repository. The older `BEADS_DIR` setting is still accepted as an alias.

## Run With Docker

Build and run the image directly:

```sh
docker build -t beads-ui .
docker run --rm -p 4173:4173 -e BEADS_ROOT=/data/workspace -v /path/to/workspace:/data/workspace:ro beads-ui
```

Or use Docker Compose:

```sh
docker compose up --build
```

The included `compose.yaml` mounts the parent folder into the container as `/data/workspace`. Change that volume path if your projects live somewhere else.
