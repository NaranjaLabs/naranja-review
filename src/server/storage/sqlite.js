import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

/**
 * SQLite through the built-in `node:sqlite` module (Node >= 22.13, no native build).
 * @param {{ path?: string }} options `path` of the database file, or ":memory:".
 * @returns {Promise<import("../store.js").Executor>}
 */
export async function createSqliteExecutor({ path = "./data/review.db" } = {}) {
  const { DatabaseSync } = await import("node:sqlite");
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  if (path !== ":memory:") db.exec("PRAGMA journal_mode = WAL;");
  return {
    dialect: "sqlite",
    async query(sql, params = []) {
      return /** @type {any[]} */ (db.prepare(sql).all(...params)).map((row) => ({ ...row }));
    },
    async run(sql, params = []) {
      db.prepare(sql).run(...params);
    },
    async withLock(fn) {
      return fn(); // single-process driver: nothing to coordinate
    },
    async close() {
      db.close();
    },
  };
}
