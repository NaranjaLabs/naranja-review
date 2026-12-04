# naranja-review

A floating review toolbar for **any website**, plus a small **Node.js server** you mount in your own app.
Reviewers click anywhere on a page to pin a comment to that element, reply, resolve and reopen threads —
and the comments live in **SQLite, PostgreSQL or MySQL**.

- **Toolbar:** one plain JavaScript file, no build step, no dependencies. Lives in a shadow root, so it never touches your page's styles.
- **Server:** an API handler for `node:http`, Express, Hono (or anything that speaks `fetch`), with the same schema and migrations on all three databases.
- **Many sites, one server:** comments are scoped by *project*.
- **Optional access key.** No key = open, key = required.

> Status: `0.x`, not published on npm yet. The API may still change.

## Contents

- [Quick start](#quick-start)
- [Install](#install)
- [Toolbar](#toolbar)
- [Server](#server)
- [HTTP API](#http-api)
- [Databases](#databases)
- [Security notes](#security-notes)
- [Example](#example)
- [Development and tests](#development-and-tests)
- [Credits](#credits)
- [License](#license)

## Quick start

```js
// server.js
import { createServer } from "node:http";
import { createReview, createStore } from "naranja-review/server";

const store = await createStore({ driver: "sqlite", path: "./data/review.db" });
const review = createReview({ store });

createServer(async (req, res) => {
  if (await review.node(req, res)) return; // /api/review/* was ours
  res.writeHead(404).end("Not found");     // ...your own routes go here
}).listen(3000);
```

```html
<!-- on every page you want to review -->
<script src="/api/review/toolbar.js" data-api="/api/review" data-project="my-site"></script>
```

Open the page, press <kbd>C</kbd>, click somewhere, write a comment. That's it.
A complete runnable version (static site + API) is in [`examples/standalone`](examples/standalone).

## Install

Requires **Node.js 22.13 or newer** (the SQLite driver is the built-in `node:sqlite`; nothing to compile).

```sh
npm install github:NaranjaLabs/naranja-review
# only if you use them:
npm install pg       # PostgreSQL
npm install mysql2   # MySQL
```

`pg` and `mysql2` are optional peer dependencies, loaded only for the driver you choose.

## Toolbar

### Add it to a page

The server serves the script itself (`GET {basePath}/toolbar.js`), or copy
[`src/toolbar/naranja-review.js`](src/toolbar/naranja-review.js) to wherever you host static files.

```html
<script
  src="/api/review/toolbar.js"
  data-api="/api/review"
  data-project="my-site"
  data-locale="en"
></script>
```

Or mount it yourself (for example inside a single-page app, after login):

```html
<script src="/api/review/toolbar.js" data-manual></script>
<script>
  const review = NaranjaReview.init({ api: "/api/review", project: "my-site", key: "…" });
  // review.reload()  — fetch comments now
  // review.destroy() — remove the toolbar and all its listeners
</script>
```

Calling `init` twice returns the toolbar that is already mounted.

### Configuration

Each option works as a `data-*` attribute on the script tag **and** as a property of `NaranjaReview.init({...})`.

| `data-*` attribute | `init` option | Default | Meaning |
| --- | --- | --- | --- |
| `data-api` | `api` | `/api/review` | Base URL of the review API. Can be another origin (see [CORS](#cors)). |
| `data-project` | `project` | `default` | Project (site) id. Letters, digits, `.`, `_`, `-`; up to 64 chars. |
| `data-key` | `key` | — | Access key, sent as `Authorization: Bearer <key>`. |
| `data-locale` | `locale` | `en` | `en` or `pt-BR` (the language of the original toolbar). |
| `data-color` | `color` | `#fc7021` | Default pin color for people who have not picked one. |
| `data-poll` | `poll` | `0` (off) | Refresh every N seconds (minimum 5) **while the tab is visible**. |
| `data-manual` | — | — | Do not auto-start; call `NaranjaReview.init()` yourself. |
| — | `page` | URL path | A string or function returning the page key. Useful for SPAs. |
| — | `navigate` | `location.assign` | Used by “Other pages” in the panel. |
| — | `fetch` | `fetch` | Custom `fetch` implementation. |

### Using it

| Action | How |
| --- | --- |
| Start / stop commenting | **💬 Comment** button, or <kbd>C</kbd> (ignored while you type in a field) |
| Cancel | <kbd>Esc</kbd> |
| New comment | Click anywhere on the page, write, **Comment** (or <kbd>Ctrl/⌘</kbd>+<kbd>Enter</kbd>) |
| Open a thread | Click its pin |
| Reply / resolve / reopen | Inside the thread popover |
| See all threads | **Comments** panel: this page's threads (toggle *Resolved*) and other pages with open threads |
| Your color | **Color** button; it is saved on the server under your name and changes all your pins |

Reviewers type their name once; it is remembered in `localStorage`.

Comments are anchored to the element under the click (a short CSS path plus the position inside it).
If that element is gone or hidden, the pin falls back to the recorded page coordinates, scaled by viewport width.

### What the toolbar never does

- It never renders user text as HTML: everything goes through text nodes / `textContent`.
- Colors from the server are only used when they are `#rrggbb`.
- “Other pages” only navigates to same-origin paths (no `javascript:`, `//host`, `\host`).
- It never polls in a background tab, and an older response can't overwrite a newer one.
- Server errors become readable messages (`401` bad/missing key, `403`, `409`, `413`, `422`, `429`, network down).

## Server

### Create the store

```js
import { createStore } from "naranja-review/server";

await createStore({ driver: "sqlite", path: "./data/review.db" });           // or ":memory:"
await createStore({ driver: "postgres", url: process.env.DATABASE_URL });
await createStore({ driver: "mysql", url: process.env.DATABASE_URL });
```

`createStore` opens the database and **applies pending migrations** (pass `autoMigrate: false` to do it yourself with `store.migrate()`).
For Postgres and MySQL you can pass your own pool instead of a URL: `{ driver: "postgres", pool }` /
`{ driver: "mysql", pool }` (`pg.Pool` / `mysql2/promise` pool). Pools you pass in are not closed by `store.close()`.

### Mount the API

```js
import { createReview } from "naranja-review/server";

const review = createReview({
  store,
  basePath: "/api/review",          // default
  accessKey: process.env.REVIEW_KEY, // string or string[]; omit = open
  // projects: ["my-site"],          // only accept these project ids
  // cors: "https://www.example.com", // see CORS
});
```

`createReview` returns the same API for each framework:

```js
// node:http — resolves true when the request was the review API's
if (await review.node(req, res)) return;

// Express (4 or 5) — mount without a path; works with or without express.json() before it
app.use(review.express());

// Hono
app.use(review.hono());

// Any fetch-style runtime — returns a Response, or null when the path isn't ours
const response = await review.fetch(request);
```

### Options

| Option | Default | Meaning |
| --- | --- | --- |
| `store` | required | From `createStore`. |
| `basePath` | `/api/review` | Where the API lives. |
| `accessKey` | none | One key or a list. When set, every API call needs `Authorization: Bearer <key>` (the toolbar script itself stays public). |
| `projects` | any valid id | Allow-list of project ids; others get `404 unknown_project`. |
| `cors` | `false` | `true` (any origin) or an origin / list of origins. |
| `maxBodyBytes` | `64000` | Request body limit → `413`. |
| `maxCommentLength` | `8000` | Characters per comment → `422 body_too_long` (author names: 80). |
| `serveToolbar` | `true` | Serve `GET {basePath}/toolbar.js`. |
| `onError` | `console.error` | Called with unexpected errors (the client only sees `500 server_error`). |

### CORS

Same origin needs nothing. If the toolbar runs on `https://www.example.com` and the API elsewhere, set
`cors: "https://www.example.com"` (an array for several), and point `data-api` at the full URL.
Preflight requests are answered without the access key.

## HTTP API

All routes are under `basePath` and scoped by `:project`. JSON in, JSON out, `Cache-Control: no-store`.

| Method and path | Body | Result |
| --- | --- | --- |
| `GET /:project/comments?page=/about/` | — | `{ comments: [...] }` threads and replies of one page |
| `GET /:project/comments?summary=1` | — | `{ pages: [{ page, open, total }] }` |
| `GET /:project/comments?all=1` | — | `{ comments: [...] }` everything in the project |
| `POST /:project/comments` | `{ page, author, body, anchor, color? }` | `201 { comment }` — new thread |
| `POST /:project/comments` | `{ parentId, author, body, color? }` | `201 { comment }` — reply |
| `PATCH /:project/comments/:id` | `{ resolved: boolean }` | `{ comment }` |
| `PUT /:project/authors` | `{ name, color }` | `{ author }` |
| `GET /toolbar.js` | — | the browser script |

`anchor` is `{ selector?, rx?, ry?, x, y, vw? }` (`x`/`y` required). Page keys are normalised
(`/about/index.html?x=1` → `/about/`). A comment looks like:

```json
{ "id": "…", "page": "/about/", "parent_id": null, "author": "Ana", "body": "Make this bigger",
  "selector": "main > h1", "rx": 0.5, "ry": 0.25, "x": 100, "y": 200, "vw": 1440,
  "resolved": 0, "created_at": "2026-12-04T16:42:10.625Z", "color": "#fc7021" }
```

Errors are `{ "error": "<code>" }`: `400` `invalid_body` `invalid_page` `invalid_project`, `401` `unauthorized`,
`404` `thread_not_found` `unknown_project` `not_found`, `405` `method_not_allowed`, `413` `too_large`,
`422` `missing_field` `author_too_long` `body_too_long` `invalid_anchor` `invalid_parent` `invalid_resolved` `invalid_author`,
`500` `server_error`.

## Databases

| Driver | Package | Notes |
| --- | --- | --- |
| `sqlite` | built in (`node:sqlite`) | Node ≥ 22.13. File is created (with its folder) if missing; WAL mode. Prints Node's *ExperimentalWarning* on start. |
| `postgres` | `pg` | Uses `ON CONFLICT`, so 9.5 or newer. Tested against a current PostgreSQL. |
| `mysql` | `mysql2` | InnoDB and `utf8mb4`. Tested against MySQL 8.4. |

The same logical schema is created on all three (`nrv_comments`, `nrv_authors`, `nrv_migrations`; thread = row with
`parent_id IS NULL`, replies point at it). Migrations live in [`src/server/migrations.js`](src/server/migrations.js)
as one list of statements per dialect, are recorded in `nrv_migrations`, and are safe to run from several instances at once.
They are also exported as `migrations` if you prefer to run them from your own tooling.

MySQL tables use `utf8mb4_bin`, so author names are case-sensitive like on the other two (`Ana` ≠ `ana`).

## Security notes

- **The access key is not a login.** It goes into the page (`data-key`), so anyone who can load the page can read it. It keeps
  strangers who only know the API URL out; use your own auth in front of the server (or load the toolbar only for signed-in
  reviewers) when comments are sensitive.
- **Without a key the API is open:** anyone who can reach it can read and write comments. Keep it on a private network, behind
  your auth, or set a key. Use `projects` to stop people from creating arbitrary projects.
- There is no rate limiting built in; put one in front if the API is public. The toolbar understands `429`.
- If you use a Content-Security-Policy, the toolbar needs `style-src 'unsafe-inline'` (it injects one `<style>` into its shadow root)
  and `connect-src` for the API origin.

## Example

[`examples/standalone`](examples/standalone) is a one-process server: a static site plus the API over SQLite, the way the
original review server ran.

```sh
npm install
npm run start:example           # http://127.0.0.1:4390
# PORT=4390 SITE_DIR=./my-site DB_PATH=./data/review.db REVIEW_KEY=secret npm run start:example
```

## Development and tests

```sh
npm install
npm run lint        # eslint
npm run typecheck   # tsc --checkJs (JSDoc types, strict)
npm test            # toolbar (jsdom) + server + example; SQLite always, Postgres/MySQL when configured
npm run test:all    # same, with throw-away Postgres and MySQL containers (needs Docker)
```

Postgres and MySQL tests run when these variables are set (they **drop the `nrv_*` tables** in that database, so use a scratch one):

```sh
NRV_TEST_POSTGRES_URL=postgres://nrv:nrv@127.0.0.1:55432/nrv \
NRV_TEST_MYSQL_URL=mysql://nrv:nrv@127.0.0.1:53306/nrv \
npm test
```

Without them those suites are reported as skipped, with the reason. `npm run test:all` does the Docker part for you
([`docker-compose.test.yml`](docker-compose.test.yml), [`scripts/test-all.sh`](scripts/test-all.sh)).

## Credits

The toolbar and the server design come from the **review toolbar created by Vitor at Estúdio Vier**
(“Toolbar de revisão, estilo Vercel Toolbar”), first used for the review environment of the Axis website.
naranja-review keeps its look, its interaction model and its thread/anchor data model, and makes it configurable and
reusable. Thank you, Vitor and Estúdio Vier.

## License

MIT. See [LICENSE](LICENSE).
