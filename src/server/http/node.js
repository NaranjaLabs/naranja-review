import { BodyError } from "../core.js";

/** Reads and parses a JSON body from a Node request stream, capped at `max` bytes. */
async function readStream(req, max) {
  // Body already parsed by the host app (e.g. `express.json()`): use it as is.
  if (req.body !== undefined && req.body !== null && typeof req.body === "object" && !Buffer.isBuffer(req.body)) return req.body;
  const declared = Number(req.headers["content-length"]);
  if (declared > max) throw new BodyError("too_large");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) throw new BodyError("too_large");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new BodyError("invalid_body");
  }
}

/**
 * node:http handler. Resolves `true` when the request belonged to the review API (and was answered),
 * `false` when it did not, so the caller can continue with its own routing.
 * @param {ReturnType<typeof import("../core.js").createReviewCore>} core
 */
export function createNodeHandler(core) {
  /** @param {import("node:http").IncomingMessage} req @param {import("node:http").ServerResponse} res */
  return async (req, res) => {
    const url = new URL(/** @type {any} */ (req).originalUrl ?? req.url ?? "/", "http://localhost");
    const result = await core.handle({
      method: (req.method ?? "GET").toUpperCase(),
      pathname: url.pathname,
      query: url.searchParams,
      header: (name) => {
        const value = req.headers[name.toLowerCase()];
        return Array.isArray(value) ? value[0] : value;
      },
      readJson: () => readStream(req, core.maxBodyBytes),
    });
    if (!result) return false;
    res.writeHead(result.status, result.headers);
    res.end(result.body);
    return true;
  };
}

/**
 * Express (4 or 5) middleware: mount it without a path, it checks `basePath` itself.
 * Works with or without a global `express.json()` before it.
 * @param {(req: any, res: any) => Promise<boolean>} nodeHandler
 */
export const createExpressMiddleware = (nodeHandler) => (req, res, next) => {
  nodeHandler(req, res).then(
    (handled) => (handled ? undefined : next()),
    (error) => next(error),
  );
};
