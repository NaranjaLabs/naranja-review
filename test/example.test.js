import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { createExampleServer } from "../examples/standalone/server.js";

describe("examples/standalone", () => {
  /** @type {Awaited<ReturnType<typeof createExampleServer>>} */
  let server;
  let base = "";
  before(async () => {
    server = await createExampleServer({ dbPath: join(mkdtempSync(join(tmpdir(), "nrv-ex-")), "review.db") });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
    base = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}`;
  });
  after(() => new Promise((resolve) => server.close(() => resolve(undefined))));

  it("serves the static site with clean URLs and directory index", async () => {
    const home = await fetch(`${base}/`);
    assert.equal(home.status, 200);
    assert.match(home.headers.get("content-type") ?? "", /text\/html/);
    assert.match(await home.text(), /data-project="standalone-demo"/);
    assert.equal((await fetch(`${base}/about`)).status, 200); // about.html
    assert.match((await fetch(`${base}/style.css`)).headers.get("content-type") ?? "", /text\/css/);
    assert.equal((await fetch(`${base}/nope`)).status, 404);
  });

  it("does not serve files outside the site folder", async () => {
    for (const path of ["/../package.json", "/%2e%2e/package.json", "/..%2fpackage.json", "/%00", "/%E0%A4%A"]) {
      const res = await fetch(`${base}${path}`);
      assert.equal(res.status, 404, path);
    }
    // raw (un-normalised) request path, bypassing fetch's URL cleanup
    const { request } = await import("node:http");
    const status = await new Promise((resolve) => {
      const req = request({ host: "127.0.0.1", port: /** @type {any} */ (server.address()).port, path: "/../package.json" }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.end();
    });
    assert.equal(status, 404);
  });

  it("serves the toolbar script from the API", async () => {
    const res = await fetch(`${base}/api/review/toolbar.js`);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /NaranjaReview/);
  });

  it("creates a comment and lists it back", async () => {
    const created = await fetch(`${base}/api/review/standalone-demo/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ page: "/", author: "Ana", body: "Looks good", anchor: { selector: "#title", rx: 0.1, ry: 0.5, x: 10, y: 20, vw: 1280 } }),
    });
    assert.equal(created.status, 201);
    const { comment } = await created.json();

    const listed = await fetch(`${base}/api/review/standalone-demo/comments?page=/`);
    const { comments } = await listed.json();
    assert.deepEqual(comments.map((c) => [c.id, c.author, c.body]), [[comment.id, "Ana", "Looks good"]]);
  });
});
