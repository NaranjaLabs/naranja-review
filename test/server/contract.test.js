// The same API contract, run against every database. SQLite always; Postgres and MySQL
// when NRV_TEST_POSTGRES_URL / NRV_TEST_MYSQL_URL are set (see test/helpers/databases.js).
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { startApi, thread } from "../helpers/api.js";
import { databases } from "../helpers/databases.js";

for (const db of databases()) {
  describe(`API contract — ${db.name}`, { skip: db.skip }, () => {
    /** @type {Awaited<ReturnType<typeof startApi>>} */
    let api;
    /** @type {import("../../src/server/store.js").Store} */
    let store;
    before(async () => {
      store = await db.open();
      api = await startApi(store);
    });
    after(async () => {
      await api?.close();
      await store?.close();
    });

    const comments = (project) => `/${project}/comments`;

    it("migrations are idempotent", async () => {
      assert.deepEqual(await store.migrate(), []); // already applied by createStore
    });

    it("creates a thread and lists it by normalised page", async () => {
      const created = await api.call("POST", comments("t-basic"), thread({ page: "/about/index.html?utm=1#x" }));
      assert.equal(created.status, 201);
      const c = created.json.comment;
      assert.equal(c.page, "/about/");
      assert.equal(c.parent_id, null);
      assert.equal(c.resolved, 0);
      assert.equal(c.selector, "main > h1");
      assert.equal(c.rx, 0.5);
      assert.equal(c.vw, 1440);
      assert.match(c.created_at, /^\d{4}-\d\d-\d\dT[\d:.]+Z$/);

      const list = await api.call("GET", `${comments("t-basic")}?page=${encodeURIComponent("/about")}`);
      assert.equal(list.status, 200);
      assert.deepEqual(list.json.comments.map((x) => x.id), [c.id]);
      assert.deepEqual((await api.call("GET", `${comments("t-basic")}?page=/other/`)).json.comments, []);
    });

    it("keeps emoji and accents (utf8mb4) and strips NUL characters", async () => {
      const body = "💬 olá, ação — 日本語";
      const { json } = await api.call("POST", comments("t-utf8"), thread({ body: `${body}\u0000`, author: "José 🍊" }));
      assert.equal(json.comment.body, body);
      assert.equal(json.comment.author, "José 🍊");
    });

    it("stores replies on the thread's page and rejects bad parents", async () => {
      const { json } = await api.call("POST", comments("t-reply"), thread({ page: "/p/" }));
      const parentId = json.comment.id;
      const reply = await api.call("POST", comments("t-reply"), { parentId, author: "Bo", body: "Agreed" });
      assert.equal(reply.status, 201);
      assert.equal(reply.json.comment.parent_id, parentId);
      assert.equal(reply.json.comment.page, "/p/");

      const all = (await api.call("GET", `${comments("t-reply")}?page=/p/`)).json.comments;
      assert.deepEqual(all.map((c) => c.id), [parentId, reply.json.comment.id]);

      const toReply = await api.call("POST", comments("t-reply"), { parentId: reply.json.comment.id, author: "Cy", body: "nested" });
      assert.equal(toReply.status, 404); // replies attach to threads only
      assert.equal((await api.call("POST", comments("t-reply"), { parentId: "nope", author: "Cy", body: "x" })).json.error, "thread_not_found");
      assert.equal((await api.call("POST", comments("t-reply"), { parentId: "bad id!", author: "Cy", body: "x" })).status, 422);
    });

    it("keeps creation order for rapid writes", async () => {
      const ids = [];
      for (let i = 0; i < 6; i++) ids.push((await api.call("POST", comments("t-order"), thread({ body: `n${i}` }))).json.comment.id);
      const list = (await api.call("GET", `${comments("t-order")}?page=/`)).json.comments;
      assert.deepEqual(list.map((c) => c.id), ids);
    });

    it("resolves and reopens, also when the value does not change", async () => {
      const { json } = await api.call("POST", comments("t-resolve"), thread());
      const id = json.comment.id;
      for (const [value, expected] of [[true, 1], [true, 1], [false, 0], [false, 0]]) {
        const res = await api.call("PATCH", `${comments("t-resolve")}/${id}`, { resolved: value });
        assert.equal(res.status, 200);
        assert.equal(res.json.comment.resolved, expected);
      }
      assert.equal((await api.call("PATCH", `${comments("t-resolve")}/${id}`, { resolved: "yes" })).status, 422);
      assert.equal((await api.call("PATCH", `${comments("t-resolve")}/does-not-exist`, { resolved: true })).status, 404);
    });

    it("summarises open/total threads per page as numbers", async () => {
      const p = "t-summary";
      const a = await api.call("POST", comments(p), thread({ page: "/a/" }));
      await api.call("POST", comments(p), thread({ page: "/a/" }));
      await api.call("POST", comments(p), thread({ page: "/b/" }));
      await api.call("POST", comments(p), { parentId: a.json.comment.id, author: "Bo", body: "replies do not count" });
      await api.call("PATCH", `${comments(p)}/${a.json.comment.id}`, { resolved: true });
      const { json } = await api.call("GET", `${comments(p)}?summary=1`);
      assert.deepEqual(json.pages, [
        { page: "/a/", open: 1, total: 2 },
        { page: "/b/", open: 1, total: 1 },
      ]);
      assert.equal((await api.call("GET", `${comments(p)}?all=1`)).json.comments.length, 4); // 3 threads + 1 reply
    });

    it("author colours: validated, per project, case-sensitive names", async () => {
      const p = "t-colors";
      assert.equal((await api.call("PUT", `/${p}/authors`, { name: "Ana", color: "#FF0000" })).json.author.color, "#ff0000");
      assert.equal((await api.call("PUT", `/${p}/authors`, { name: "ana", color: "#00ff00" })).status, 200);
      assert.equal((await api.call("PUT", `/${p}/authors`, { name: "Ana", color: "red" })).status, 422);
      assert.equal((await api.call("PUT", `/${p}/authors`, { name: "", color: "#000000" })).status, 422);
      const upper = await api.call("POST", comments(p), thread({ author: "Ana" }));
      const lower = await api.call("POST", comments(p), thread({ author: "ana" }));
      assert.equal(upper.json.comment.color, "#ff0000");
      assert.equal(lower.json.comment.color, "#00ff00"); // MySQL must not merge "Ana" and "ana"
      // the colour sent along with a comment updates the author
      await api.call("POST", comments(p), thread({ author: "Bo", color: "#123456" }));
      const list = (await api.call("GET", `${comments(p)}?page=/`)).json.comments;
      assert.equal(list.find((c) => c.author === "Bo").color, "#123456");
      const other = await api.call("POST", comments("t-colors-2"), thread({ author: "Ana" }));
      assert.equal(other.json.comment.color, null);
    });

    it("isolates projects", async () => {
      const mine = await api.call("POST", comments("t-iso-a"), thread({ page: "/same/" }));
      assert.deepEqual((await api.call("GET", `${comments("t-iso-b")}?page=/same/`)).json.comments, []);
      assert.equal((await api.call("PATCH", `${comments("t-iso-b")}/${mine.json.comment.id}`, { resolved: true })).status, 404);
      assert.equal((await api.call("POST", comments("t-iso-b"), { parentId: mine.json.comment.id, author: "x", body: "y" })).status, 404);
      assert.equal((await api.call("GET", `${comments("t-iso-b")}?all=1`)).json.comments.length, 0);
    });

    it("validates input and enforces limits", async () => {
      const p = comments("t-limits");
      const post = (over) => api.call("POST", p, thread(over));
      assert.equal((await post({ body: "x".repeat(8000) })).status, 201);
      const long = await post({ body: "x".repeat(8001) });
      assert.deepEqual([long.status, long.json.error], [422, "body_too_long"]);
      assert.equal((await post({ author: "n".repeat(81) })).json.error, "author_too_long");
      assert.equal((await post({ body: "   " })).json.error, "missing_field");
      assert.equal((await post({ author: 42 })).json.error, "missing_field");
      assert.equal((await post({ page: "no-slash" })).json.error, "invalid_anchor");
      assert.equal((await post({ page: `/${"a".repeat(300)}` })).json.error, "invalid_anchor");
      assert.equal((await post({ anchor: { x: "1", y: 2 } })).json.error, "invalid_anchor");
      assert.equal((await post({ anchor: { x: 1, y: Number.MAX_VALUE } })).json.error, "invalid_anchor");
      assert.equal((await post({ anchor: undefined })).json.error, "invalid_anchor");

      const odd = await post({ anchor: { x: 1, y: 2, vw: 1440.7, selector: "a".repeat(1001), rx: "no" } });
      assert.equal(odd.status, 201);
      assert.equal(odd.json.comment.vw, 1441);
      assert.equal(odd.json.comment.selector, null); // too long: dropped, x/y remain
      assert.equal(odd.json.comment.rx, null);

      assert.equal((await api.call("POST", p, "{not json")).json.error, "invalid_body");
      assert.equal((await api.call("POST", p, "[1,2]")).json.error, "invalid_body");
      assert.equal((await api.call("GET", `${p}?page=nope`)).json.error, "invalid_page");
      assert.equal((await api.call("GET", p)).json.error, "invalid_page");
    });

    it("rejects oversized request bodies with 413", async () => {
      const res = await api.call("POST", comments("t-big"), JSON.stringify(thread({ body: "x".repeat(70_000) })));
      assert.deepEqual([res.status, res.json.error], [413, "too_large"]);
    });

    it("handles concurrent writes", async () => {
      const results = await Promise.all(Array.from({ length: 25 }, (_, i) => api.call("POST", comments("t-conc"), thread({ body: `c${i}`, author: `u${i % 3}` }))));
      assert.ok(results.every((r) => r.status === 201));
      assert.equal(new Set(results.map((r) => r.json.comment.id)).size, 25);
      assert.equal((await api.call("GET", `${comments("t-conc")}?page=/`)).json.comments.length, 25);
    });
  });
}
