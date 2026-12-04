// Standalone example: serves a static site plus the review API, with SQLite.
// Same shape as the original review server this project comes from: one process, one folder
// of HTML, comments stored in a local SQLite file.
//
//   node examples/standalone/server.js
//   PORT=4390 SITE_DIR=./my-site DB_PATH=./data/review.db REVIEW_KEY=secret node examples/standalone/server.js
//
// Environment:
//   PORT        listen port (default 4390)
//   HOST        listen address (default 127.0.0.1; use 0.0.0.0 to expose it on your network)
//   SITE_DIR    folder with the static site (default: ./site next to this file)
//   DB_PATH     SQLite file (default: ./data/review.db next to this file)
//   REVIEW_KEY  optional access key; when set, add data-key="<same value>" to the <script> tag
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { dirname, extname, join, relative, resolve, isAbsolute } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createReview, createStore } from "naranja-review/server";

const HERE = dirname(fileURLToPath(import.meta.url));

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".json": "application/json",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
};

const isFile = (file) => stat(file).then((s) => s.isFile(), () => false);

/** Resolves a URL path to a file inside `siteDir`, or null (never outside it). */
async function resolveFile(siteDir, pathname) {
  let path;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (path.includes("\0")) return null;
  if (path.endsWith("/")) path += "index.html";
  const file = resolve(siteDir, `.${path}`);
  const rel = relative(siteDir, file);
  if (rel.startsWith("..") || isAbsolute(rel)) return null; // path traversal
  if (!extname(file) && (await isFile(`${file}.html`))) return `${file}.html`; // /about → about.html
  return (await isFile(file)) ? file : null;
}

/**
 * @param {{ siteDir?: string, dbPath?: string, accessKey?: string }} [options]
 * @returns {Promise<import("node:http").Server & { store: import("naranja-review/server").Store }>}
 */
export async function createExampleServer({ siteDir = join(HERE, "site"), dbPath = join(HERE, "data/review.db"), accessKey } = {}) {
  const root = resolve(siteDir);
  const store = await createStore({ driver: "sqlite", path: dbPath });
  const review = createReview({ store, accessKey: accessKey || undefined });

  const server = createServer(async (req, res) => {
    try {
      if (await review.node(req, res)) return; // /api/review/* — comments API and toolbar.js
      const url = new URL(req.url ?? "/", "http://localhost");
      const file = req.method === "GET" || req.method === "HEAD" ? await resolveFile(root, url.pathname) : null;
      if (!file) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
        res.end("Not found");
        return;
      }
      res.writeHead(200, { "Content-Type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream", "Cache-Control": "no-cache" });
      res.end(req.method === "HEAD" ? undefined : await readFile(file));
    } catch (error) {
      console.error(error);
      if (!res.headersSent) res.writeHead(500, { "Content-Type": "text/plain" });
      res.end("Server error");
    }
  });
  server.on("close", () => store.close().catch(() => {}));
  return Object.assign(server, { store });
}

// Run directly: `node examples/standalone/server.js`
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT ?? 4390);
  const host = process.env.HOST ?? "127.0.0.1";
  const server = await createExampleServer({
    siteDir: process.env.SITE_DIR ? resolve(process.env.SITE_DIR) : undefined,
    dbPath: process.env.DB_PATH ? resolve(process.env.DB_PATH) : undefined,
    accessKey: process.env.REVIEW_KEY,
  });
  server.listen(port, host, () => console.log(`naranja-review example on http://${host}:${port}`));
}
