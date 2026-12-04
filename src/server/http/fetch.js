import { BodyError } from "../core.js";

/**
 * Web-standard adapter: `(Request) => Response | null` (null = not a review API path).
 * @param {ReturnType<typeof import("../core.js").createReviewCore>} core
 */
export function createFetchHandler(core) {
  /** @param {Request} request @returns {Promise<Response | null>} */
  return async (request) => {
    const url = new URL(request.url);
    const result = await core.handle({
      method: request.method.toUpperCase(),
      pathname: url.pathname,
      query: url.searchParams,
      header: (name) => request.headers.get(name),
      readJson: async () => {
        if (Number(request.headers.get("content-length")) > core.maxBodyBytes) throw new BodyError("too_large");
        const raw = await request.text();
        if (new TextEncoder().encode(raw).length > core.maxBodyBytes) throw new BodyError("too_large");
        try {
          return JSON.parse(raw);
        } catch {
          throw new BodyError("invalid_body");
        }
      },
    });
    if (!result) return null;
    return new Response(result.status === 204 ? null : result.body, { status: result.status, headers: result.headers });
  };
}

/**
 * Hono middleware: `app.use(review.hono())`. Falls through to the next handler outside `basePath`.
 * @param {(request: Request) => Promise<Response | null>} fetchHandler
 */
export const createHonoMiddleware = (fetchHandler) => async (c, next) => {
  const response = await fetchHandler(c.req.raw);
  return response ?? next();
};
