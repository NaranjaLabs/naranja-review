import { createMigrationsTable, MIGRATIONS_TABLE, migrations } from "./migrations.js";
import { createMysqlExecutor } from "./storage/mysql.js";
import { createPostgresExecutor } from "./storage/postgres.js";
import { createSqliteExecutor } from "./storage/sqlite.js";

/**
 * Low-level driver. SQL is written with `?` placeholders; each driver adapts them.
 * @typedef {object} Executor
 * @property {import("./migrations.js").Dialect} dialect
 * @property {(sql: string, params?: any[]) => Promise<any[]>} query
 * @property {(sql: string, params?: any[]) => Promise<void>} run
 * @property {<T>(fn: () => Promise<T>) => Promise<T>} withLock  Cross-process lock used while migrating.
 * @property {() => Promise<void>} close
 */

/**
 * @typedef {object} Comment
 * @property {string} id
 * @property {string} page
 * @property {string | null} parent_id
 * @property {string} author
 * @property {string} body
 * @property {string | null} selector
 * @property {number | null} rx
 * @property {number | null} ry
 * @property {number | null} x
 * @property {number | null} y
 * @property {number | null} vw
 * @property {0 | 1} resolved
 * @property {string} created_at  ISO 8601 UTC.
 * @property {string | null} color  Author colour (`#rrggbb`) when one was set.
 */

/**
 * @typedef {object} Anchor
 * @property {string | null} selector
 * @property {number | null} rx
 * @property {number | null} ry
 * @property {number} x
 * @property {number} y
 * @property {number | null} vw
 */

/**
 * The storage contract the HTTP layer depends on. Every method is scoped by `project`.
 * @typedef {object} Store
 * @property {import("./migrations.js").Dialect} dialect
 * @property {() => Promise<string[]>} migrate  Applies pending migrations; returns the ids it applied.
 * @property {(project: string, page: string) => Promise<Comment[]>} listPage
 * @property {(project: string) => Promise<Comment[]>} listAll
 * @property {(project: string) => Promise<{ page: string, open: number, total: number }[]>} summary
 * @property {(project: string, id: string) => Promise<Comment | null>} getComment
 * @property {(project: string, name: string, color: string) => Promise<void>} setAuthorColor
 * @property {(project: string, input: { page: string, author: string, body: string, anchor: Anchor }) => Promise<Comment>} createThread
 * @property {(project: string, input: { parentId: string, author: string, body: string }) => Promise<Comment | null>} createReply  `null` when the thread does not exist.
 * @property {(project: string, id: string, resolved: boolean) => Promise<Comment | null>} setResolved  `null` when the thread does not exist.
 * @property {() => Promise<void>} close
 */

const COLUMNS =
  "c.id, c.page, c.parent_id, c.author, c.body, c.selector, c.rx, c.ry, c.x, c.y, c.vw, c.resolved, c.created_at, a.color";
const WITH_COLOR = `SELECT ${COLUMNS} FROM nrv_comments c LEFT JOIN nrv_authors a ON a.project = c.project AND a.name = c.author`;

const UPSERT_AUTHOR = {
  sqlite:
    "INSERT INTO nrv_authors (project, name, color) VALUES (?, ?, ?) ON CONFLICT (project, name) DO UPDATE SET color = excluded.color",
  postgres:
    "INSERT INTO nrv_authors (project, name, color) VALUES (?, ?, ?) ON CONFLICT (project, name) DO UPDATE SET color = excluded.color",
  mysql: "INSERT INTO nrv_authors (project, name, color) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE color = VALUES(color)",
};

// Idempotent on purpose: the DDL is IF NOT EXISTS, so two processes migrating at the same
// moment both succeed and only one row is kept.
const RECORD_MIGRATION = {
  sqlite: `INSERT OR IGNORE INTO ${MIGRATIONS_TABLE} (id, applied_at) VALUES (?, ?)`,
  postgres: `INSERT INTO ${MIGRATIONS_TABLE} (id, applied_at) VALUES (?, ?) ON CONFLICT (id) DO NOTHING`,
  mysql: `INSERT IGNORE INTO ${MIGRATIONS_TABLE} (id, applied_at) VALUES (?, ?)`,
};

/** Drivers hand back different types (bigint strings, nulls, 0/1): normalise to the API shape. */
const toNum = (v) => (v === null || v === undefined ? null : Number(v));
/** @returns {Comment} */
const toComment = (r) => ({
  id: r.id,
  page: r.page,
  parent_id: r.parent_id ?? null,
  author: r.author,
  body: r.body,
  selector: r.selector ?? null,
  rx: toNum(r.rx),
  ry: toNum(r.ry),
  x: toNum(r.x),
  y: toNum(r.y),
  vw: toNum(r.vw),
  resolved: Number(r.resolved) ? 1 : 0,
  created_at: r.created_at,
  color: r.color ?? null,
});

/**
 * @param {Executor} db
 * @param {{ autoMigrate?: boolean, randomId?: () => string }} [options]
 * @returns {Promise<Store>}
 */
export async function createStoreFromExecutor(db, { autoMigrate = true, randomId = () => crypto.randomUUID() } = {}) {
  // Strictly increasing timestamps, so ORDER BY created_at is stable within a process.
  let last = 0;
  const now = () => {
    last = Math.max(Date.now(), last + 1);
    return new Date(last).toISOString();
  };

  /** @param {string} project @param {string} id */
  const get = async (project, id) => {
    const [row] = await db.query(`${WITH_COLOR} WHERE c.project = ? AND c.id = ?`, [project, id]);
    return row ? toComment(row) : null;
  };
  /** @param {string} project @param {string} id */
  const threadRow = async (project, id) => {
    const [row] = await db.query("SELECT id, page FROM nrv_comments WHERE project = ? AND id = ? AND parent_id IS NULL", [project, id]);
    return row ?? null;
  };

  /** @type {Store} */
  const store = {
    dialect: db.dialect,

    async migrate() {
      return db.withLock(async () => {
        await db.run(createMigrationsTable[db.dialect]);
        const done = new Set((await db.query(`SELECT id FROM ${MIGRATIONS_TABLE}`)).map((r) => r.id));
        const applied = [];
        for (const m of migrations) {
          if (done.has(m.id)) continue;
          for (const statement of m.statements[db.dialect]) await db.run(statement);
          await db.run(RECORD_MIGRATION[db.dialect], [m.id, now()]);
          applied.push(m.id);
        }
        return applied;
      });
    },

    async listPage(project, page) {
      const rows = await db.query(`${WITH_COLOR} WHERE c.project = ? AND c.page = ? ORDER BY c.created_at, c.id`, [project, page]);
      return rows.map(toComment);
    },

    async listAll(project) {
      return (await db.query(`${WITH_COLOR} WHERE c.project = ? ORDER BY c.created_at, c.id`, [project])).map(toComment);
    },

    async summary(project) {
      const rows = await db.query(
        `SELECT page, SUM(CASE WHEN resolved = 0 THEN 1 ELSE 0 END) AS open_count, COUNT(*) AS total
         FROM nrv_comments WHERE project = ? AND parent_id IS NULL GROUP BY page ORDER BY page`,
        [project],
      );
      return rows.map((r) => ({ page: r.page, open: Number(r.open_count), total: Number(r.total) }));
    },

    getComment: get,

    async setAuthorColor(project, name, color) {
      await db.run(UPSERT_AUTHOR[db.dialect], [project, name, color]);
    },

    async createThread(project, { page, author, body, anchor }) {
      const id = randomId();
      await db.run(
        "INSERT INTO nrv_comments (id, project, page, author, body, selector, rx, ry, x, y, vw, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [id, project, page, author, body, anchor.selector, anchor.rx, anchor.ry, anchor.x, anchor.y, anchor.vw, now()],
      );
      return /** @type {Comment} */ (await get(project, id));
    },

    async createReply(project, { parentId, author, body }) {
      const thread = await threadRow(project, parentId);
      if (!thread) return null;
      const id = randomId();
      await db.run("INSERT INTO nrv_comments (id, project, page, parent_id, author, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", [
        id,
        project,
        thread.page,
        parentId,
        author,
        body,
        now(),
      ]);
      return /** @type {Comment} */ (await get(project, id));
    },

    async setResolved(project, id, resolved) {
      if (!(await threadRow(project, id))) return null;
      await db.run("UPDATE nrv_comments SET resolved = ? WHERE project = ? AND id = ? AND parent_id IS NULL", [resolved ? 1 : 0, project, id]);
      return get(project, id);
    },

    close: () => db.close(),
  };

  if (autoMigrate) await store.migrate();
  return store;
}

/**
 * @typedef {{ driver: "sqlite", path?: string }
 *   | { driver: "postgres", url?: string, pool?: any, [key: string]: any }
 *   | { driver: "mysql", url?: string, pool?: any, [key: string]: any }} StoreOptions
 */

/**
 * Opens the database, runs pending migrations and returns the store.
 * @param {StoreOptions & { autoMigrate?: boolean }} options
 * @returns {Promise<Store>}
 */
export async function createStore(options) {
  const { driver, autoMigrate, ...rest } = /** @type {any} */ (options ?? {});
  /** @type {Executor} */
  let executor;
  if (driver === "sqlite") executor = await createSqliteExecutor(rest);
  else if (driver === "postgres") executor = await createPostgresExecutor(rest);
  else if (driver === "mysql") executor = await createMysqlExecutor(rest);
  else throw new Error(`naranja-review: unknown driver "${driver}" (expected "sqlite", "postgres" or "mysql")`);
  try {
    return await createStoreFromExecutor(executor, { autoMigrate });
  } catch (error) {
    await executor.close().catch(() => {});
    throw error;
  }
}
