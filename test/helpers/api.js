import { createServer } from "node:http";
import { createReview } from "../../src/server/index.js";

/**
 * Starts a real node:http server with the review API mounted, returns a tiny client.
 * @param {import("../../src/server/store.js").Store} store
 * @param {Partial<import("../../src/server/core.js").ReviewOptions>} [options]
 */
export async function startApi(store, options = {}) {
  const review = createReview({ store, onError: () => {}, ...options });
  const server = createServer(async (req, res) => {
    if (!(await review.node(req, res))) {
      res.writeHead(418, { "Content-Type": "text/plain" });
      res.end("not the review api");
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
  const origin = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}`;
  const base = `${origin}${review.basePath}`;

  /**
   * @param {string} method @param {string} path path after the base path
   * @param {unknown} [body] object (JSON-encoded) or string (sent raw)
   * @param {Record<string, string>} [headers]
   */
  const call = async (method, path, body, headers = {}) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...headers },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    const text = await response.text();
    /** @type {any} */
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    return { status: response.status, headers: response.headers, json, text };
  };
  return {
    origin,
    base,
    call,
    close: () => new Promise((resolve) => server.close(() => resolve(undefined))),
  };
}

/** A valid "new thread" payload; override any field. */
export const thread = (over = {}) => ({
  page: "/",
  author: "Ana",
  body: "Make this bigger",
  anchor: { selector: "main > h1", rx: 0.5, ry: 0.25, x: 100, y: 200, vw: 1440 },
  ...over,
});
