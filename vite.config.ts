import { defineConfig, type Plugin, type PreviewServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { existsSync, watchFile, unwatchFile } from "node:fs";
import { resolve } from "node:path";
import type { ServerResponse } from "node:http";
import {
  listTrackerDirectories,
  readIssuesFromDir,
  resolveJsonlPath,
  resolveTrackerDirectory,
} from "./src/server/beadsReader";

/**
 * The top-level folder whose immediate children may contain Beads trackers.
 * For example: BEADS_ROOT=/work/just-vibes npm run dev. BEADS_DIR remains an
 * alias for existing installations.
 */
const BEADS_ROOT = process.env.BEADS_ROOT
  ? resolve(process.env.BEADS_ROOT)
  : process.env.BEADS_DIR
    ? resolve(process.env.BEADS_DIR)
    : resolve(__dirname, "..");

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

/**
 * Dev-server plugin exposing the tracker over HTTP:
 *   GET /api/projects          -> { root, projects }
 *   GET /api/issues?project=x  -> { root, dir, path, issues }
 *   GET /api/stream?project=x  -> SSE updates for the selected tracker
 */
function configureBeadsApi(server: ViteDevServer | PreviewServer): void {
  server.middlewares.use("/api/projects", (_req, res) => {
    try {
      sendJson(res, 200, { root: BEADS_ROOT, projects: listTrackerDirectories(BEADS_ROOT) });
    } catch (err) {
      sendJson(res, 200, { root: BEADS_ROOT, projects: [], error: (err as Error).message });
    }
  });

  server.middlewares.use("/api/issues", (req, res) => {
    try {
      const project = new URL(req.url ?? "", "http://localhost").searchParams.get("project") ?? "";
      const projectDir = resolveTrackerDirectory(BEADS_ROOT, project);
      if (!projectDir) {
        sendJson(res, 400, { root: BEADS_ROOT, error: `Unknown or unavailable Beads project: ${project}` });
        return;
      }
      const { path, issues, revision } = readIssuesFromDir(projectDir);
      const etag = `"${revision}"`;
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("ETag", etag);
      if (req.headers["if-none-match"] === etag) {
        res.statusCode = 304;
        res.end();
        return;
      }
      sendJson(res, 200, { root: BEADS_ROOT, dir: projectDir, project, path, issues });
    } catch (err) {
      sendJson(res, 200, { root: BEADS_ROOT, error: (err as Error).message });
    }
  });

  server.middlewares.use("/api/stream", (req, res) => {
    const project = new URL(req.url ?? "", "http://localhost").searchParams.get("project") ?? "";
    const projectDir = resolveTrackerDirectory(BEADS_ROOT, project);
    if (!projectDir) {
      sendJson(res, 400, { error: `Unknown or unavailable Beads project: ${project}` });
      return;
    }
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    res.write(`event: connected\ndata: {"dir":${JSON.stringify(projectDir)}}\n\n`);

    const path = resolveJsonlPath(projectDir, existsSync);
    const onChange = () => res.write(`event: update\ndata: {}\n\n`);
    if (path) watchFile(path, { interval: 500 }, onChange);

    const keepAlive = setInterval(() => res.write(`: ping\n\n`), 30000);
    res.on("close", () => {
      clearInterval(keepAlive);
      if (path) unwatchFile(path, onChange);
    });
  });
}

function beadsApi(): Plugin {
  return {
    name: "beads-api",
    configureServer(server: ViteDevServer) {
      configureBeadsApi(server);
    },
    configurePreviewServer(server: PreviewServer) {
      configureBeadsApi(server);
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), beadsApi()],
});
