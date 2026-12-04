import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, describe, it } from "node:test";
import express from "express";
import { Hono } from "hono";
import { createReview, createStore } from "../../src/server/index.js";
import { startApi, thread } from "../helpers/api.js";

const memory = () => createStore({ driver: "sqlite", path: ":memory:" });

describe("access key", () => {
  /** @type {Awaited<ReturnType<typeof startApi>>} */ let api;
  let store;
  before(async () => {
    store = await memory();
    api = await startApi(store, { accessKey: ["secret-one", "secret-two"] });
  });
  after(async () => {
    await api.close();
    await store.close();
  });

  it("requires the key on every API route", async () => {
    /** @type {[string, string, any][]} */
    const routes = [
      ["GET", "/p/comments?page=/", undefined],
      ["GET", "/p/comments?summary=1", undefined],
      ["POST", "/p/comments", thread()],
      ["PATCH", "/p/comments/abc", { resolved: true }],
      ["PUT", "/p/authors", { name: "a", color: "#000000" }],
    ];
    for (const [method, path, body] of routes) {
      const res = await api.call(method, path, body);
      assert.equal(res.status, 401, `${method} ${path}`);
      assert.equal(res.json.error, "unauthorized");
      assert.match(res.headers.get("www-authenticate") ?? "", /Bearer/);
    }
  });

  it("rejects wrong keys and malformed headers", async () => {
    for (const authorization of ["Bearer nope", "secret-one", "Basic secret-one", "Bearer ", "Bearer secret-onee"]) {
      assert.equal((await api.call("GET", "/p/comments?page=/", undefined, { authorization })).status, 401, authorization);
    }
  });

  it("accepts any configured key", async () => {
    for (const key of ["secret-one", "secret-two"]) {
      const res = await api.call("POST", "/p/comments", thread(), { authorization: `Bearer ${key}` });
      assert.equal(res.status, 201);
    }
  });
});

describe("no access key = open", () => {
  it("works without any header", async () => {
    const store = await memory();
    const api = await startApi(store);
    assert.equal((await api.call("POST", "/p/comments", thread())).status, 201);
    await api.close();
    await store.close();
  });
});

describe("routing", () => {
  /** @type {Awaited<ReturnType<typeof startApi>>} */ let api;
  let store;
  before(async () => {
    store = await memory();
    api = await startApi(store, { projects: ["site-a", "site.b"] });
  });
  after(async () => {
    await api.close();
    await store.close();
  });

  it("restricts projects to the allow-list when given", async () => {
    assert.equal((await api.call("GET", "/site-a/comments?page=/")).status, 200);
    assert.equal((await api.call("GET", "/site.b/comments?page=/")).status, 200);
    const unknown = await api.call("GET", "/other/comments?page=/");
    assert.deepEqual([unknown.status, unknown.json.error], [404, "unknown_project"]);
  });

  it("rejects malformed project ids", async () => {
    for (const id of ["-x", "a%20b", "%E0%A4%A", "a".repeat(65), "..%2F..", "a;b"]) {
      assert.equal((await api.call("GET", `/${id}/comments?page=/`)).status, 400, id);
    }
  });

  it("returns 404 for unknown routes and 405 for wrong methods", async () => {
    assert.equal((await api.call("GET", "/")).status, 404);
    assert.equal((await api.call("GET", "/site-a")).status, 404);
    assert.equal((await api.call("GET", "/site-a/nothing")).status, 404);
    assert.equal((await api.call("GET", "/site-a/authors")).status, 405);
    assert.equal((await api.call("DELETE", "/site-a/comments")).status, 405);
    assert.equal((await api.call("POST", "/site-a/comments/abc", {})).status, 405);
    assert.equal((await api.call("PUT", "/site-a/authors/extra", {})).status, 404);
  });

  it("tolerates trailing slashes (the original used /api/comments/)", async () => {
    assert.equal((await api.call("GET", "/site-a/comments/?page=/")).status, 200);
  });

  it("serves the toolbar script publicly", async () => {
    const res = await api.call("GET", "/toolbar.js");
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /javascript/);
    assert.match(res.text, /NaranjaReview/);
  });

  it("falls through for paths outside the base path", async () => {
    const res = await fetch(`${api.origin}/something-else`);
    assert.equal(res.status, 418); // the test server's own handler
    assert.equal((await fetch(`${api.origin}/api/reviewer/x`)).status, 418); // prefix is not a match
  });
});

describe("custom base path and errors", () => {
  it("honours basePath and reports store failures as 500 through onError", async () => {
    const store = await memory();
    const errors = [];
    const broken = { ...store, listPage: async () => { throw new Error("db down"); } };
    const review = createReview({ store: broken, basePath: "feedback/v1/", onError: (e) => errors.push(e) });
    const server = createServer((req, res) => review.node(req, res).then((h) => h || res.end("x")));
    await new Promise((r) => server.listen(0, "127.0.0.1", () => r(undefined)));
    const port = /** @type {any} */ (server.address()).port;
    const res = await fetch(`http://127.0.0.1:${port}/feedback/v1/p/comments?page=/`);
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: "server_error" }); // no internals leaked
    assert.equal(errors.length, 1);
    assert.equal(await (await fetch(`http://127.0.0.1:${port}/api/review/p/comments?page=/`)).text(), "x");
    await new Promise((r) => server.close(() => r(undefined)));
    await store.close();
  });

  it("honours maxCommentLength", async () => {
    const store = await memory();
    const api = await startApi(store, { maxCommentLength: 10 });
    assert.equal((await api.call("POST", "/p/comments", thread({ body: "x".repeat(10) }))).status, 201);
    assert.equal((await api.call("POST", "/p/comments", thread({ body: "x".repeat(11) }))).json.error, "body_too_long");
    await api.close();
    await store.close();
  });
});

describe("CORS", () => {
  it("is off by default", async () => {
    const store = await memory();
    const api = await startApi(store);
    const res = await api.call("GET", "/p/comments?page=/", undefined, { origin: "https://site.test" });
    assert.equal(res.headers.get("access-control-allow-origin"), null);
    await api.close();
    await store.close();
  });

  it("answers preflight without a key and echoes only allowed origins", async () => {
    const store = await memory();
    const api = await startApi(store, { accessKey: "k", cors: ["https://site.test"] });
    const pre = await fetch(`${api.base}/p/comments`, { method: "OPTIONS", headers: { origin: "https://site.test" } });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get("access-control-allow-origin"), "https://site.test");
    assert.match(pre.headers.get("access-control-allow-headers") ?? "", /Authorization/);
    const bad = await api.call("GET", "/p/comments?page=/", undefined, { origin: "https://evil.test", authorization: "Bearer k" });
    assert.equal(bad.headers.get("access-control-allow-origin"), null);
    const unauthorized = await api.call("GET", "/p/comments?page=/", undefined, { origin: "https://site.test" });
    assert.equal(unauthorized.status, 401);
    assert.equal(unauthorized.headers.get("access-control-allow-origin"), "https://site.test"); // so the browser can read the 401
    await api.close();
    await store.close();
  });

  it("cors: true allows any origin", async () => {
    const store = await memory();
    const api = await startApi(store, { cors: true });
    const res = await api.call("GET", "/p/comments?page=/", undefined, { origin: "https://any.test" });
    assert.equal(res.headers.get("access-control-allow-origin"), "*");
    await api.close();
    await store.close();
  });
});

describe("framework adapters", () => {
  it("Express: mounted without a path, works after express.json() and falls through", async () => {
    const store = await memory();
    const review = createReview({ store, accessKey: "k" });
    const app = express();
    app.use(express.json()); // body already consumed by the host app
    app.use(review.express());
    app.get("/", (_req, res) => res.send("home"));
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", () => r(undefined)));
    const base = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}`;
    const headers = { "Content-Type": "application/json", Authorization: "Bearer k" };
    const created = await fetch(`${base}/api/review/site/comments`, { method: "POST", headers, body: JSON.stringify(thread()) });
    assert.equal(created.status, 201);
    const list = await fetch(`${base}/api/review/site/comments?page=/`, { headers });
    assert.equal((await list.json()).comments.length, 1);
    assert.equal(await (await fetch(`${base}/`)).text(), "home");
    await new Promise((r) => server.close(() => r(undefined)));
    await store.close();
  });

  it("Express: works when mounted under app.use(path)", async () => {
    const store = await memory();
    const review = createReview({ store, basePath: "/api/review" });
    const app = express();
    app.use("/api/review", review.express()); // req.url is stripped here; originalUrl is used
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", () => r(undefined)));
    const base = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}`;
    const res = await fetch(`${base}/api/review/site/comments`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(thread()) });
    assert.equal(res.status, 201);
    await new Promise((r) => server.close(() => r(undefined)));
    await store.close();
  });

  it("Hono: middleware answers the API and falls through", async () => {
    const store = await memory();
    const review = createReview({ store });
    const app = new Hono();
    app.use(review.hono());
    app.get("/", (c) => c.text("home"));
    const post = await app.request("/api/review/site/comments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(thread()) });
    assert.equal(post.status, 201);
    const list = await app.request("/api/review/site/comments?page=/");
    assert.equal((await list.json()).comments.length, 1);
    assert.equal(await (await app.request("/")).text(), "home");
    const big = await app.request("/api/review/site/comments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(thread({ body: "x".repeat(70_000) })) });
    assert.equal(big.status, 413);
    const options = await app.request("/api/review/site/comments", { method: "OPTIONS" });
    assert.equal(options.status, 204);
    await store.close();
  });

  it("fetch(): returns null outside the base path", async () => {
    const store = await memory();
    const review = createReview({ store });
    assert.equal(await review.fetch(new Request("http://x.test/elsewhere")), null);
    assert.equal((await review.fetch(new Request("http://x.test/api/review/p/comments?page=/")))?.status, 200);
    await store.close();
  });
});

describe("store options", () => {
  it("rejects unknown drivers and missing stores", async () => {
    await assert.rejects(() => createStore(/** @type {any} */ ({ driver: "oracle" })), /unknown driver/);
    assert.throws(() => createReview(/** @type {any} */ ({})), /store/);
  });

  it("autoMigrate: false leaves the schema alone until migrate() is called", async () => {
    const store = await createStore({ driver: "sqlite", path: ":memory:", autoMigrate: false });
    await assert.rejects(() => store.listAll("p"), /no such table/);
    assert.deepEqual(await store.migrate(), ["0001_init"]);
    assert.deepEqual(await store.listAll("p"), []);
    await store.close();
  });
});
