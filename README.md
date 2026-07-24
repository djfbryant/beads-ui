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

## Run Locally

```sh
BEADS_DIR=/path/to/project npm run dev
```

`BEADS_DIR` should point at a folder containing either `.beads/issues.jsonl` or `issues.jsonl`.

## Run With Docker

Build and run the image directly:

```sh
docker build -t beads-ui .
docker run --rm -p 4173:4173 -v /path/to/project:/data/beads:ro beads-ui
```

Or use Docker Compose:

```sh
docker compose up --build
```

The included `compose.yaml` mounts `../beads` into the container as `/data/beads`. Change that volume path if your Beads tracker lives somewhere else.
