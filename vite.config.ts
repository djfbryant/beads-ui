import { defineConfig, type Plugin, type PreviewServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { existsSync, watchFile, unwatchFile } from "node:fs";
import { resolve } from "node:path";
import type { ServerResponse } from "node:http";
import { readIssuesFromDir, resolveJsonlPath } from "./src/server/beadsReader";

/**
 * The Beads tracker folder to read. Point the UI at any folder containing a
 * Beads tracker:  BEADS_DIR=/path/to/project npm run dev
 * Defaults to the sibling `beads` repo so the POC runs out of the box.
 */
const BEADS_DIR = process.env.BEADS_DIR
  ? resolve(process.env.BEADS_DIR)
  : resolve(__dirname, "..", "beads");

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

/**
 * Dev-server plugin exposing the tracker over HTTP:
 *   GET /api/issues  -> { dir, path, issues } | { dir, error }
 *   GET /api/stream  -> Server-Sent Events; emits "update" when the file changes
 */
function configureBeadsApi(server: ViteDevServer | PreviewServer): void {
  server.middlewares.use("/api/issues", (req, res) => {
    try {
      const { path, issues, revision } = readIssuesFromDir(BEADS_DIR);
      const etag = `"${revision}"`;
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("ETag", etag);
      if (req.headers["if-none-match"] === etag) {
        res.statusCode = 304;
        res.end();
        return;
      }
      sendJson(res, 200, { dir: BEADS_DIR, path, issues });
    } catch (err) {
      sendJson(res, 200, { dir: BEADS_DIR, error: (err as Error).message });
    }
  });

  server.middlewares.use("/api/stream", (_req, res) => {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    res.write(`event: connected\ndata: {"dir":${JSON.stringify(BEADS_DIR)}}\n\n`);

    const path = resolveJsonlPath(BEADS_DIR, existsSync);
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
