import { createHash, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { hex, ID_RE, pageKey, parseAnchor, PROJECT_RE, strictText } from "./validate.js";

/**
 * Framework-agnostic request handling. The adapters in ./http turn node:http, Express,
 * Hono / Fetch requests into a `CoreRequest` and a `CoreResponse` back into their own type.
 *
 * Routes (all under `basePath`, default `/api/review`):
 *   GET   /toolbar.js                       the browser script (public)
 *   GET   /:project/comments?page=/x/       threads and replies of one page
 *   GET   /:project/comments?summary=1      open/total thread counts per page
 *   GET   /:project/comments?all=1          every comment of the project
 *   POST  /:project/comments                new thread (page + anchor) or reply (parentId)
 *   PATCH /:project/comments/:id            { resolved: boolean }
 *   PUT   /:project/authors                 { name, color }
 *
 * @typedef {object} CoreRequest
 * @property {string} method
 * @property {string} pathname  Already percent-encoded path, query string excluded.
 * @property {URLSearchParams} query
 * @property {(name: string) => string | null | undefined} header
 * @property {() => Promise<unknown>} readJson  Rejects with a `BodyError`.
 *
 * @typedef {{ status: number, headers: Record<string, string>, body: string }} CoreResponse
 *
 * @typedef {object} ReviewOptions
 * @property {import("./store.js").Store} store
 * @property {string} [basePath]            Default "/api/review".
 * @property {string | string[]} [accessKey] When set, every API call needs `Authorization: Bearer <key>`.
 * @property {string[]} [projects]          Allowed project ids. Default: any valid id is accepted.
 * @property {boolean | string | string[]} [cors]  `true` = any origin, or one/several allowed origins.
 * @property {number} [maxBodyBytes]        Default 64000.
 * @property {number} [maxCommentLength]    Default 8000 characters.
 * @property {boolean} [serveToolbar]       Serve GET {basePath}/toolbar.js. Default true.
 * @property {(error: unknown) => void} [onError]
 */

export class BodyError extends Error {
  /** @param {"too_large" | "invalid_body"} code */
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const sha = (value) => createHash("sha256").update(value).digest();

/** Resolves once; null when the file cannot be read (e.g. bundled somewhere without it). */
let toolbarSource;
const loadToolbar = () =>
  (toolbarSource ??= readFile(new URL("../toolbar/naranja-review.js", import.meta.url), "utf8").catch(() => null));

/** @param {ReviewOptions} options */
export function createReviewCore(options) {
  const {
    store,
    accessKey,
    projects,
    cors = false,
    maxBodyBytes = 64_000,
    maxCommentLength = 8000,
    serveToolbar = true,
    onError = (error) => console.error("[naranja-review]", error),
  } = options;
  if (!store) throw new Error("naranja-review: `store` is required");
  const base = `/${(options.basePath ?? "/api/review").replace(/^\/+|\/+$/g, "")}`.replace(/^\/$/, "");
  const keys = [accessKey ?? []].flat().filter(Boolean).map(sha);
  const allowedOrigins = cors === true ? "*" : cors ? [cors].flat() : null;

  /** @param {number} status @param {unknown} body @param {Record<string, string>} [extra] @returns {CoreResponse} */
  const json = (status, body, extra = {}) => ({
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extra,
    },
    body: JSON.stringify(body),
  });
  const fail = (status, error, extra) => json(status, { error }, extra);

  /** @param {string | null | undefined} origin @returns {Record<string, string>} */
  const corsHeaders = (origin) => {
    if (!allowedOrigins) return {};
    if (allowedOrigins === "*") return { "Access-Control-Allow-Origin": "*" };
    return origin && allowedOrigins.includes(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : { Vary: "Origin" };
  };

  /** @param {string | null | undefined} header */
  const authorized = (header) => {
    if (!keys.length) return true;
    const match = /^Bearer\s+(.+)$/i.exec(header ?? "");
    if (!match) return false;
    const given = sha(match[1].trim());
    return keys.some((key) => timingSafeEqual(key, given)); // fixed-length digests: timing-safe
  };

  /** @param {string} project @param {CoreRequest} req */
  async function comments(project, req) {
    if (req.method === "GET") {
      if (req.query.get("summary")) return json(200, { pages: await store.summary(project) });
      if (req.query.get("all")) return json(200, { comments: await store.listAll(project) });
      const page = pageKey(req.query.get("page"));
      if (!page) return fail(400, "invalid_page");
      return json(200, { comments: await store.listPage(project, page) });
    }
    if (req.method !== "POST") return fail(405, "method_not_allowed", { Allow: "GET, POST" });

    const data = await readObject(req);
    if (!data) return fail(400, "invalid_body");
    const author = strictText(data.author, 80);
    if ("error" in author) return fail(422, author.error === "too_long" ? "author_too_long" : "missing_field");
    const body = strictText(data.body, maxCommentLength);
    if ("error" in body) return fail(422, body.error === "too_long" ? "body_too_long" : "missing_field");
    const color = hex(data.color);
    if (color) await store.setAuthorColor(project, author.value, color);

    if (data.parentId !== undefined && data.parentId !== null && data.parentId !== "") {
      if (typeof data.parentId !== "string" || !ID_RE.test(data.parentId)) return fail(422, "invalid_parent");
      const reply = await store.createReply(project, { parentId: data.parentId, author: author.value, body: body.value });
      return reply ? json(201, { comment: reply }) : fail(404, "thread_not_found");
    }
    const page = pageKey(data.page);
    const anchor = parseAnchor(data.anchor);
    if (!page || !anchor) return fail(422, "invalid_anchor");
    return json(201, { comment: await store.createThread(project, { page, author: author.value, body: body.value, anchor }) });
  }

  /** @param {string} project @param {string} id @param {CoreRequest} req */
  async function thread(project, id, req) {
    if (req.method !== "PATCH") return fail(405, "method_not_allowed", { Allow: "PATCH" });
    if (!ID_RE.test(id)) return fail(404, "thread_not_found");
    const data = await readObject(req);
    if (!data) return fail(400, "invalid_body");
    if (typeof data.resolved !== "boolean") return fail(422, "invalid_resolved");
    const comment = await store.setResolved(project, id, data.resolved);
    return comment ? json(200, { comment }) : fail(404, "thread_not_found");
  }

  /** @param {string} project @param {CoreRequest} req */
  async function authors(project, req) {
    if (req.method !== "PUT") return fail(405, "method_not_allowed", { Allow: "PUT" });
    const data = await readObject(req);
    if (!data) return fail(400, "invalid_body");
    const name = strictText(data.name, 80);
    const color = hex(data.color);
    if ("error" in name || !color) return fail(422, "invalid_author");
    await store.setAuthorColor(project, name.value, color);
    return json(200, { author: { name: name.value, color } });
  }

  /** @param {CoreRequest} req @returns {Promise<Record<string, any> | null>} */
  async function readObject(req) {
    const data = await req.readJson();
    return data && typeof data === "object" && !Array.isArray(data) ? /** @type {any} */ (data) : null;
  }

  /**
   * @param {CoreRequest} req
   * @returns {Promise<CoreResponse | null>} `null` when the path is not under `basePath`.
   */
  async function handle(req) {
    if (req.pathname !== base && !req.pathname.startsWith(`${base}/`)) return null;
    const rest = req.pathname.slice(base.length).replace(/\/+$/, "");
    const cross = corsHeaders(req.header("origin"));
    /** @param {CoreResponse} res */
    const withCors = (res) => ({ ...res, headers: { ...res.headers, ...cross } });

    try {
      if (req.method === "OPTIONS") {
        return {
          status: 204,
          headers: {
            ...cross,
            "Access-Control-Allow-Methods": "GET, POST, PATCH, PUT, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type, Authorization",
            "Access-Control-Max-Age": "600",
          },
          body: "",
        };
      }
      if (rest === "/toolbar.js" && serveToolbar && req.method === "GET") {
        const source = await loadToolbar();
        if (source === null) return withCors(fail(404, "not_found"));
        return withCors({
          status: 200,
          headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" },
          body: source,
        });
      }

      if (!authorized(req.header("authorization"))) {
        return withCors(fail(401, "unauthorized", { "WWW-Authenticate": 'Bearer realm="naranja-review"' }));
      }

      const parts = rest.split("/").slice(1); // "/p/comments/id" → ["p", "comments", "id"]
      const route = parts[1];
      if (parts.length < 2 || parts.length > 3 || (route !== "comments" && route !== "authors") || (route === "authors" && parts.length !== 2)) {
        return withCors(fail(404, "not_found"));
      }
      let project;
      try {
        project = decodeURIComponent(parts[0]);
      } catch {
        return withCors(fail(400, "invalid_project"));
      }
      if (!PROJECT_RE.test(project)) return withCors(fail(400, "invalid_project"));
      if (projects && !projects.includes(project)) return withCors(fail(404, "unknown_project"));

      if (route === "authors") return withCors(await authors(project, req));
      return withCors(parts.length === 3 ? await thread(project, parts[2], req) : await comments(project, req));
    } catch (error) {
      if (error instanceof BodyError) return withCors(fail(error.code === "too_large" ? 413 : 400, error.code));
      onError(error);
      return withCors(fail(500, "server_error"));
    }
  }

  return { handle, maxBodyBytes, basePath: base };
}
