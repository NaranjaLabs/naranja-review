import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { createBackend, createWindow, PAGE, stubFetch, TOOLBAR_SRC, waitFor } from "../helpers/dom.js";

/** The source can be embedded in an inline <script> (its header comment mentions a closing tag). */
const INLINE_SRC = TOOLBAR_SRC.replaceAll("</script", "<\\/script");

/** @type {(() => unknown)[]} */
const cleanups = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()?.();
});
/** Registers a window/backend for cleanup and returns it. */
const track = (thing) => (cleanups.push(() => (thing.close ? thing.close() : undefined)), thing);

const anchor = { selector: "#app > h1", rx: 0.5, ry: 0.5, x: 300, y: 100, vw: 1000 };
const seed = (backend, over = {}) => backend.store.createThread("site", { page: "/about/", author: "Ana", body: "First note", anchor, ...over });

describe("mounting and configuration", () => {
  it("mounts a floating bar inside a shadow root with the original controls", async () => {
    const backend = track(await createBackend());
    const w = track(createWindow({ fetch: backend.fetch }));
    w.mount({ project: "site" });
    assert.ok(w.document.getElementById("nrv-review-host"));
    const labels = w.$$(".bar button").map((b) => b.textContent);
    assert.deepEqual(labels, ["💬 Comment", "Comments0"]);
    assert.equal(w.$(".bar .swatch").textContent, "Color");
    assert.equal(w.$(".bar button").getAttribute("title"), "Shortcut: C");
    assert.equal(w.document.querySelectorAll(".bar").length, 0); // nothing leaks into the page DOM
  });

  it("speaks pt-BR when asked (the original's wording)", async () => {
    const backend = track(await createBackend());
    const w = track(createWindow({ fetch: backend.fetch }));
    w.mount({ project: "site", locale: "pt-BR" });
    assert.deepEqual(w.$$(".bar button").map((b) => b.textContent), ["💬 Comentar", "Comentários0"]);
    assert.equal(w.$(".bar .swatch").textContent, "Cor");
  });

  it("talks to {api}/{project}/comments and sends the access key", async () => {
    const calls = [];
    const w = track(createWindow({ fetch: stubFetch((url, init) => (calls.push({ url, headers: init.headers }), { json: { comments: [], pages: [] } })) }));
    w.mount({ api: "https://reviews.example.com/v1/", project: "my.site", key: "s3cret" });
    await waitFor(() => calls.length === 2, "load requests");
    assert.deepEqual(calls.map((c) => c.url).sort(), [
      "https://reviews.example.com/v1/my.site/comments?page=%2Fabout%2F",
      "https://reviews.example.com/v1/my.site/comments?summary=1",
    ]);
    assert.ok(calls.every((c) => c.headers.Authorization === "Bearer s3cret"));
    assert.ok(calls.every((c) => !("ngrok-skip-browser-warning" in c.headers))); // no Axis/ngrok leftovers
  });

  it("sends no Authorization header without a key", async () => {
    const calls = [];
    const w = track(createWindow({ fetch: stubFetch((url, init) => (calls.push(init.headers), { json: { comments: [], pages: [] } })) }));
    w.mount({ project: "site" });
    await waitFor(() => calls.length === 2);
    assert.ok(calls.every((h) => !("Authorization" in h)));
  });

  it("refuses an invalid project id and logs why", () => {
    const w = track(createWindow({ fetch: stubFetch({}) }));
    assert.equal(w.mount({ project: "../etc" }), null);
    assert.equal(w.document.getElementById("nrv-review-host"), null);
    assert.match(w.errors[0], /invalid project/);
  });

  it("mounts once; destroy() removes everything and listeners stop reacting", async () => {
    const backend = track(await createBackend());
    const w = track(createWindow({ fetch: backend.fetch }));
    const first = w.mount({ project: "site" });
    assert.equal(w.window.NaranjaReview.init({ project: "site" }), first);
    assert.equal(w.document.querySelectorAll("#nrv-review-host").length, 1);
    first.destroy();
    assert.equal(w.document.getElementById("nrv-review-host"), null);
    w.key("c");
    assert.equal(w.document.getElementById("nrv-review-host"), null);
    assert.ok(w.intervals.every((i) => i.cleared));
    assert.ok(w.window.NaranjaReview.init({ project: "site" })); // can be mounted again
  });

  it("auto-initialises from data-* attributes on its own <script> tag", async () => {
    const calls = [];
    const html = `<!doctype html><body><main id="app"><h1>x</h1></main>
      <script data-api="/rv" data-project="from-tag" data-key="k1" data-locale="pt-BR">${INLINE_SRC}</script></body>`;
    const { JSDOM } = await import("jsdom");
    const dom = new JSDOM(html, {
      url: "http://site.test/",
      runScripts: "dangerously",
      pretendToBeVisual: true,
      beforeParse(window) {
        window.fetch = stubFetch((url, init) => (calls.push({ url, auth: init.headers.Authorization }), { json: { comments: [], pages: [] } }));
        window.scrollTo = () => {};
      },
    });
    cleanups.push(() => dom.window.close());
    await waitFor(() => calls.length === 2, "auto-init requests");
    assert.ok(calls.every((c) => c.url.startsWith("/rv/from-tag/comments") && c.auth === "Bearer k1"));
    assert.equal(dom.window.document.getElementById("nrv-review-host").shadowRoot.querySelector(".bar button").textContent, "💬 Comentar");
  });

  it("data-manual disables auto-init", async () => {
    const html = `<!doctype html><body><script data-manual>${INLINE_SRC}</script></body>`;
    const { JSDOM } = await import("jsdom");
    const dom = new JSDOM(html, { url: "http://site.test/", runScripts: "dangerously" });
    cleanups.push(() => dom.window.close());
    assert.ok(dom.window.NaranjaReview);
    assert.equal(dom.window.document.getElementById("nrv-review-host"), null);
  });

  it("contains nothing from the Axis site (names, hosts, author)", () => {
    for (const forbidden of [/axis/i, /ngrok/i, /naranjahub/i, /["']Claude["']/, /estudio-vier-website/i]) {
      assert.doesNotMatch(TOOLBAR_SRC, forbidden);
    }
  });
});

describe("rendering threads", () => {
  it("shows a pin per thread, numbered, with the open count badge", async () => {
    const backend = track(await createBackend());
    await seed(backend, { body: "one" });
    const resolved = await seed(backend, { body: "two" });
    await backend.store.setResolved("site", resolved.id, true);
    await seed(backend, { body: "three", page: "/other/" });
    const w = track(createWindow({ fetch: backend.fetch }));
    w.mount({ project: "site" });
    await waitFor(() => w.$$(".pin").length === 1, "pins");
    assert.equal(w.$(".pin").textContent, "1");
    assert.equal(w.$(".badge").textContent, "1");
    // resolved ones come back with the filter
    w.$$(".bar button")[1].click();
    w.$(".panel input[type=checkbox]").click();
    await waitFor(() => w.$$(".pin").length === 2, "resolved pins");
    assert.ok(w.$(".pin.resolved"));
  });

  it("panel lists this page's threads and pages with open threads", async () => {
    const backend = track(await createBackend());
    await seed(backend, { body: "here" });
    await seed(backend, { body: "there", page: "/pricing/" });
    const w = track(createWindow({ fetch: backend.fetch }));
    w.mount({ project: "site" });
    await waitFor(() => w.$$(".pin").length === 1);
    w.$$(".bar button")[1].click();
    const items = w.$$(".panel .item");
    assert.equal(items.length, 2);
    assert.match(items[0].textContent, /#1 · Ana/);
    assert.equal(items[1].textContent.trim(), "1 open/pricing/");
    items[1].click();
    assert.deepEqual(w.navigations, ["/pricing/"]);
  });

  it("shows the empty state", async () => {
    const backend = track(await createBackend());
    const w = track(createWindow({ fetch: backend.fetch }));
    w.mount({ project: "site" });
    w.$$(".bar button")[1].click();
    assert.match(w.$(".panel .empty").textContent, /No open comments/);
  });
});

describe("anchoring", () => {
  const pinAt = async (w) => {
    await waitFor(() => w.$(".pin"), "pin");
    return { left: w.$(".pin").style.left, top: w.$(".pin").style.top };
  };
  const rect = (r) => ({ left: 0, top: 0, width: 0, height: 0, ...r, right: 0, bottom: 0, x: 0, y: 0, toJSON() {} });

  it("follows the element it was pinned to", async () => {
    const backend = track(await createBackend());
    await seed(backend);
    const w = track(createWindow({ fetch: backend.fetch }));
    w.document.querySelector("#app > h1").getBoundingClientRect = () => rect({ left: 100, top: 50, width: 200, height: 40 });
    w.mount({ project: "site" });
    assert.deepEqual(await pinAt(w), { left: "200px", top: "70px" }); // 100 + .5*200, 50 + .5*40
  });

  it("falls back to scaled coordinates when the element is gone", async () => {
    const backend = track(await createBackend());
    await seed(backend, { anchor: { ...anchor, selector: "#nope > h1" } });
    const w = track(createWindow({ fetch: backend.fetch }));
    Object.defineProperty(w.document.documentElement, "clientWidth", { value: 500, configurable: true });
    w.mount({ project: "site" });
    assert.deepEqual(await pinAt(w), { left: "150px", top: "100px" }); // x 300 * (500/1000)
  });

  it("falls back when the element is hidden (zero size) or the selector is invalid", async () => {
    const backend = track(await createBackend());
    await seed(backend);
    await seed(backend, { anchor: { ...anchor, selector: ">>> not css" } });
    const w = track(createWindow({ fetch: backend.fetch }));
    Object.defineProperty(w.document.documentElement, "clientWidth", { value: 1000, configurable: true });
    w.mount({ project: "site" }); // jsdom reports zero-size rects for everything
    await waitFor(() => w.$$(".pin").length === 2);
    assert.deepEqual(w.$$(".pin").map((p) => [p.style.left, p.style.top]), [["300px", "100px"], ["300px", "100px"]]);
  });

  it("does not use an element position when the stored offsets are missing", async () => {
    const backend = track(await createBackend());
    await seed(backend, { anchor: { selector: "#app > h1", x: 40, y: 60, vw: null, rx: null, ry: null } });
    const w = track(createWindow({ fetch: backend.fetch }));
    w.document.querySelector("#app > h1").getBoundingClientRect = () => rect({ left: 900, top: 900, width: 10, height: 10 });
    w.mount({ project: "site" });
    assert.deepEqual(await pinAt(w), { left: "40px", top: "60px" });
  });
});

describe("commenting flow (against the real server)", () => {
  /** Starts comment mode via the C key and clicks the page at (x, y) over `target`. */
  const clickPage = (w, target, x, y) => {
    w.document.elementFromPoint = () => target;
    target.getBoundingClientRect = () => ({ left: 100, top: 100, width: 200, height: 50 });
    w.key("c");
    w.$(".capture").dispatchEvent(new w.window.MouseEvent("click", { clientX: x, clientY: y, bubbles: true }));
  };
  const fill = (w, form, author, body) => {
    form.querySelector("[name=author]").value = author;
    form.querySelector("[name=body]").value = body;
    form.requestSubmit();
  };

  it("C starts comment mode, a click pins a comment, it is saved with its anchor", async () => {
    const backend = track(await createBackend());
    const w = track(createWindow({ fetch: backend.fetch }));
    w.mount({ project: "site" });
    clickPage(w, w.document.querySelector("#app > h1"), 150, 125);
    assert.ok(!w.$(".capture")); // comment mode ended after the click
    fill(w, w.$(".pop form"), "Bia", "Needs more contrast");
    await waitFor(() => w.$$(".pin").length === 1, "new pin");
    const [saved] = await backend.store.listPage("site", "/about/");
    assert.equal(saved.author, "Bia");
    assert.equal(saved.body, "Needs more contrast");
    assert.equal(saved.selector, "#app > h1");
    assert.equal(saved.rx, 0.25);
    assert.equal(saved.ry, 0.5);
    assert.ok(w.$(".pop .msg")); // the thread opened right after saving
    assert.equal(w.$(".badge").textContent, "1");
  });

  it("remembers the name and colour; changing the colour saves it by author name", async () => {
    const backend = track(await createBackend());
    const w = track(createWindow({ fetch: backend.fetch }));
    w.mount({ project: "site" });
    clickPage(w, w.document.querySelector("#app > h1"), 150, 125);
    fill(w, w.$(".pop form"), "Bia", "hello");
    await waitFor(() => w.$(".pop .msg"));
    assert.equal(w.window.localStorage.getItem("nrv-review-name"), "Bia");
    const colour = w.$(".swatch input");
    colour.value = "#3366cc";
    colour.dispatchEvent(new w.window.Event("change"));
    await waitFor(() => w.$(".pin")?.style.background.includes("51, 102, 204") || w.$(".pin")?.style.background === "#3366cc", "pin colour");
    assert.equal(w.window.localStorage.getItem("nrv-review-color"), "#3366cc");
    assert.equal((await backend.store.listAll("site"))[0].color, "#3366cc");
  });

  it("replies, resolves and reopens from the popover", async () => {
    const backend = track(await createBackend());
    const t = await seed(backend);
    const w = track(createWindow({ fetch: backend.fetch }));
    w.window.localStorage.setItem("nrv-review-name", "Caio");
    w.mount({ project: "site" });
    (await waitFor(() => w.$(".pin"))).click();
    fill(w, w.$(".pop form"), "Caio", "On it");
    await waitFor(() => w.$$(".pop .msg").length === 2, "reply shown");
    assert.equal((await backend.store.listPage("site", "/about/")).length, 2);

    w.$(".pop header button").click(); // ✓ Resolve
    await waitFor(() => !w.$(".pin"), "resolved pin hidden");
    assert.equal((await backend.store.getComment("site", t.id)).resolved, 1);
    w.$$(".bar button")[1].click();
    w.$(".panel input[type=checkbox]").click();
    (await waitFor(() => w.$(".pin.resolved"))).click();
    assert.equal(w.$(".pop header button").textContent, "Reopen");
    w.$(".pop header button").click();
    await waitFor(() => w.$(".pin:not(.resolved)"), "reopened");
    assert.equal((await backend.store.getComment("site", t.id)).resolved, 0);
  });

  it("C is ignored while typing; Escape leaves comment mode and closes popovers", async () => {
    const backend = track(await createBackend());
    await seed(backend);
    const w = track(createWindow({ fetch: backend.fetch }));
    w.mount({ project: "site" });
    w.key("c", w.document.getElementById("field")); // typing in a page input
    assert.ok(!w.$(".capture"));
    w.key("c", w.document.body, { ctrlKey: true });
    assert.ok(!w.$(".capture"));
    w.key("c");
    assert.ok(w.$(".capture") && w.$(".hint"));
    w.key("Escape");
    assert.ok(!w.$(".capture") && !w.$(".hint"));
    (await waitFor(() => w.$(".pin"))).click();
    assert.ok(w.$(".pop"));
    w.key("Escape");
    assert.ok(!w.$(".pop"));
  });
});

describe("user text is never executed", () => {
  const evil = [
    `<img src=x onerror="window.__pwned=1">`,
    `<script>window.__pwned=1</script>`,
    `"><svg onload=window.__pwned=1>`,
    `<a href="javascript:window.__pwned=1">click</a>`,
    `</p><style>*{display:none}</style>`,
  ];

  const hostile = () =>
    stubFetch((url) =>
      url.includes("summary")
        ? { json: { pages: [{ page: "javascript:window.__pwned=1", open: 2, total: 2 }, { page: "/ok/", open: 1, total: 1 }] } }
        : {
            json: {
              comments: [
                ...evil.map((payload, i) => ({ id: `t${i}`, page: "/about/", parent_id: null, author: payload, body: payload, selector: payload, rx: 0.1, ry: 0.1, x: 1, y: 1, vw: 1, resolved: 0, created_at: payload, color: `red;background:url(//evil.test/${i})` })),
                { id: "r1", page: "/about/", parent_id: "t0", author: evil[0], body: evil[1], resolved: 0, created_at: "2026-01-01T00:00:00.000Z", color: null },
              ],
            },
          },
    );

  const assertInert = (w) => {
    assert.equal(w.window.__pwned, undefined);
    for (const tag of ["img", "script", "svg", "a", "style"]) {
      // our own <style> is the only one allowed
      const count = w.$$(tag).length;
      assert.equal(count, tag === "style" ? 1 : 0, `unexpected <${tag}> created from user text`);
    }
    assert.equal(w.$$("[onerror],[onload],[onclick][href]").length, 0);
  };

  it("pins, panel and popover show hostile text as plain text", async () => {
    const w = track(createWindow({ fetch: hostile() }));
    w.mount({ project: "site" });
    await waitFor(() => w.$$(".pin").length === evil.length, "pins");
    assertInert(w);
    assert.ok(w.$(".pin").getAttribute("title").includes(evil[0].slice(0, 20)));

    w.$$(".bar button")[1].click();
    assert.ok(w.$(".panel .item p").textContent.includes("<img"));
    assertInert(w);

    w.$(".pin").click(); // thread t0 with its reply
    assert.equal(w.$$(".pop .msg").length, 2);
    assert.equal(w.$(".pop .msg b").textContent, evil[0]); // literal text
    assert.equal(w.$$(".pop .msg p")[1].textContent, evil[1]);
    assertInert(w);
  });

  it("colours from the server are only used when they are #rrggbb", async () => {
    const w = track(createWindow({ fetch: hostile() }));
    w.mount({ project: "site" });
    await waitFor(() => w.$$(".pin").length === evil.length);
    for (const pin of w.$$(".pin")) {
      assert.ok(!pin.getAttribute("style").includes("evil.test"), pin.getAttribute("style"));
      assert.ok(!pin.style.background.includes("url"));
    }
  });

  it("'Other pages' only navigates to same-origin paths", async () => {
    const w = track(createWindow({ fetch: hostile() }));
    w.mount({ project: "site" });
    await waitFor(() => w.$$(".pin").length > 0);
    w.$$(".bar button")[1].click();
    const others = w.$$(".panel .item").filter((i) => i.querySelector(".meta")?.textContent.includes("open"));
    assert.equal(others.length, 2);
    for (const item of others) item.click();
    assert.deepEqual(w.navigations, ["/ok/"]); // the javascript: page was refused
    assert.equal(w.window.__pwned, undefined);
  });

  it("refuses protocol-relative, backslash and absolute URLs as destinations", async () => {
    const pages = ["//evil.test/x", "/\\evil.test", "https://evil.test/", "/%5Cevil", "data:text/html,x"];
    const w = track(createWindow({ fetch: stubFetch((url) => (url.includes("summary") ? { json: { pages: pages.map((page) => ({ page, open: 1, total: 1 })) } } : { json: { comments: [] } })) }));
    w.mount({ project: "site" });
    w.$$(".bar button")[1].click();
    await waitFor(() => w.$$(".panel .item").length === pages.length, "other pages");
    w.$$(".panel .item").forEach((i) => i.click());
    // "/%5Cevil" is a plain same-origin path (an encoded backslash), the rest must be refused
    assert.deepEqual(w.navigations, ["/%5Cevil"]);
  });

  it("the form sends hostile input as data and the server stores it verbatim", async () => {
    const backend = track(await createBackend());
    const w = track(createWindow({ fetch: backend.fetch }));
    w.mount({ project: "site" });
    w.document.elementFromPoint = () => w.document.querySelector("#app > h1");
    w.key("c");
    w.$(".capture").dispatchEvent(new w.window.MouseEvent("click", { clientX: 5, clientY: 5, bubbles: true }));
    const form = w.$(".pop form");
    form.querySelector("[name=author]").value = evil[0];
    form.querySelector("[name=body]").value = evil[1];
    form.requestSubmit();
    await waitFor(() => w.$(".pop .msg"));
    assertInert(w);
    const [saved] = await backend.store.listPage("site", "/about/");
    assert.equal(saved.body, evil[1]);
    assert.equal(w.$(".pop .msg p").textContent, evil[1]);
  });
});

describe("errors", () => {
  /** @type {[number, RegExp][]} */
  const cases = [
    [401, /Access key/],
    [403, /not allowed/],
    [409, /changed in the meantime/],
    [413, /too large/],
    [422, /rejected/],
    [429, /Too many requests/],
    [500, /Could not load/],
    [0, /Could not reach/],
  ];
  for (const [status, pattern] of cases) {
    it(`HTTP ${status || "network failure"} on load → readable message`, async () => {
      const fetch = status === 0 ? stubFetch(new Error("offline")) : stubFetch({ status, json: { error: "x" } });
      const w = track(createWindow({ fetch }));
      w.mount({ project: "site" });
      const toast = await waitFor(() => w.$(".toast"), "toast");
      assert.match(toast.textContent, pattern);
      assert.equal(toast.getAttribute("role"), "alert");
    });
  }

  it("a failed save keeps the form usable and says why", async () => {
    let post = 0;
    const fetch = stubFetch((url, init) => (init.method === "POST" ? (post++, { status: 413 }) : { json: { comments: [], pages: [] } }));
    const w = track(createWindow({ fetch }));
    w.mount({ project: "site" });
    w.document.elementFromPoint = () => w.document.body;
    w.key("c");
    w.$(".capture").dispatchEvent(new w.window.MouseEvent("click", { clientX: 1, clientY: 1, bubbles: true }));
    const form = w.$(".pop form");
    form.querySelector("[name=author]").value = "Ana";
    form.querySelector("[name=body]").value = "hi";
    form.requestSubmit();
    await waitFor(() => w.$(".toast"), "toast");
    assert.match(w.$(".toast").textContent, /too large/);
    assert.equal(post, 1);
    assert.equal(form.querySelector("button[type=submit]").hasAttribute("disabled"), false); // can retry
  });

  it("pt-BR error messages", async () => {
    const w = track(createWindow({ fetch: stubFetch({ status: 401 }) }));
    w.mount({ project: "site", locale: "pt-BR" });
    assert.match((await waitFor(() => w.$(".toast"))).textContent, /Chave de acesso/);
  });
});

describe("refreshing", () => {
  it("polls only while the tab is visible and never overlaps requests", async () => {
    let calls = 0;
    let release = () => {};
    const fetch = (url) => {
      calls++;
      return new Promise((resolve) => {
        const finish = () => resolve(new Response(JSON.stringify({ comments: [], pages: [] }), { status: 200 }));
        calls <= 2 ? finish() : (release = finish); // the first load answers at once, a later one hangs
        void url;
      });
    };
    const w = track(createWindow({ fetch }));
    w.mount({ project: "site", poll: 10 });
    await waitFor(() => calls === 2, "initial load");
    const poll = w.intervals.find((i) => i.ms === 10_000);
    assert.ok(poll, "a 10 s poll timer is registered");

    w.setVisibility("hidden");
    poll.fn();
    assert.equal(calls, 2); // hidden: no request

    w.setVisibility("visible");
    poll.fn();
    await waitFor(() => calls === 4, "poll request");
    poll.fn(); // previous one (the hanging one) still in flight
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(calls, 4, "no overlapping poll");
    release();
  });

  it("does not poll by default, and enforces a floor for silly intervals", async () => {
    const backend = track(await createBackend());
    const quiet = track(createWindow({ fetch: backend.fetch }));
    quiet.mount({ project: "site" });
    assert.ok(quiet.intervals.every((i) => i.ms === 1000)); // only the layout timer
    const eager = track(createWindow({ fetch: backend.fetch }));
    eager.mount({ project: "site", poll: 0.1 });
    assert.ok(eager.intervals.some((i) => i.ms === 5000));
  });

  it("reloads when the tab becomes visible again, not when it is hidden", async () => {
    const backend = track(await createBackend());
    const w = track(createWindow({ fetch: backend.fetch }));
    w.mount({ project: "site" });
    await waitFor(() => backend.requests.length === 2);
    w.setVisibility("hidden");
    w.document.dispatchEvent(new w.window.Event("visibilitychange"));
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(backend.requests.length, 2);
    await seed(backend, { body: "arrived meanwhile" });
    w.setVisibility("visible");
    w.document.dispatchEvent(new w.window.Event("visibilitychange"));
    await waitFor(() => w.$$(".pin").length === 1, "new thread after refocus");
  });

  it("an older response never overwrites a newer one", async () => {
    const order = [];
    const slow = { comments: [{ id: "old", page: "/about/", parent_id: null, author: "A", body: "old", resolved: 0, created_at: "2026-01-01T00:00:00.000Z" }], pages: [] };
    const fresh = { comments: [], pages: [] };
    let n = 0;
    const fetch = (url) => {
      const mine = String(url).includes("summary") ? null : ++n;
      return new Promise((resolve) => {
        const body = mine === 1 ? slow : fresh;
        const respond = () => resolve(new Response(JSON.stringify(body), { status: 200 }));
        order.push(mine);
        mine === 1 ? setTimeout(respond, 80) : respond();
      });
    };
    const w = track(createWindow({ fetch }));
    const ctl = w.mount({ project: "site" }); // load #1 is slow
    await ctl.reload(); // load #2 answers first
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(w.$$(".pin").length, 0, "stale response must be dropped");
  });
});

describe("page fixture sanity", () => {
  it("the test page has the expected structure", () => {
    assert.match(PAGE, /id="app"/);
  });
});
