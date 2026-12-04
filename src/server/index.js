import { createReviewCore } from "./core.js";
import { createFetchHandler, createHonoMiddleware } from "./http/fetch.js";
import { createExpressMiddleware, createNodeHandler } from "./http/node.js";

export { createStore, createStoreFromExecutor } from "./store.js";
export { migrations } from "./migrations.js";

/**
 * @typedef {import("./store.js").Store} Store
 * @typedef {import("./store.js").StoreOptions} StoreOptions
 * @typedef {import("./store.js").Comment} Comment
 * @typedef {import("./core.js").ReviewOptions} ReviewOptions
 */

/**
 * Builds the review API once and exposes it for the framework you use.
 *
 *   const store = await createStore({ driver: "sqlite", path: "./data/review.db" });
 *   const review = createReview({ store, accessKey: process.env.REVIEW_KEY });
 *
 *   // node:http   — `await review.node(req, res)` resolves true when it answered
 *   // Express     — app.use(review.express())
 *   // Hono / Web  — app.use(review.hono())   or   review.fetch(request) → Response | null
 *
 * @param {import("./core.js").ReviewOptions} options
 */
export function createReview(options) {
  const core = createReviewCore(options);
  const node = createNodeHandler(core);
  const fetch = createFetchHandler(core);
  return {
    basePath: core.basePath,
    node,
    fetch,
    express: () => createExpressMiddleware(node),
    hono: () => createHonoMiddleware(fetch),
  };
}
