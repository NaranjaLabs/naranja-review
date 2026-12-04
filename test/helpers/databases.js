import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStore } from "../../src/server/index.js";

const TABLES = ["nrv_comments", "nrv_authors", "nrv_migrations"];

/**
 * The three databases the suite runs against. SQLite always runs (temp file);
 * Postgres and MySQL run when their URL is set:
 *   NRV_TEST_POSTGRES_URL=postgres://nrv:nrv@127.0.0.1:55432/nrv
 *   NRV_TEST_MYSQL_URL=mysql://nrv:nrv@127.0.0.1:53306/nrv
 * (`npm run test:all` starts both with Docker and sets them.)
 *
 * `reset()` wipes our tables, `options()` are the createStore options, `open()` = reset + createStore.
 * @typedef {import("../../src/server/store.js").StoreOptions} StoreOptions
 * @returns {{ name: "sqlite" | "postgres" | "mysql", skip: string | false, reset: () => Promise<void>, options: () => StoreOptions, open: () => Promise<import("../../src/server/store.js").Store> }[]}
 */
export function databases() {
  const pgUrl = process.env.NRV_TEST_POSTGRES_URL;
  const myUrl = process.env.NRV_TEST_MYSQL_URL;
  const dir = mkdtempSync(join(tmpdir(), "nrv-"));
  let n = 0;
  let sqlitePath = join(dir, "review-0.db");
  /** @type {any[]} */
  const list = [
    {
      name: "sqlite",
      skip: false,
      reset: async () => {
        sqlitePath = join(dir, `review-${++n}.db`);
      },
      options: () => ({ driver: "sqlite", path: sqlitePath }),
    },
    {
      name: "postgres",
      skip: pgUrl ? false : "NRV_TEST_POSTGRES_URL not set",
      reset: async () => {
        const pg = (await import("pg")).default;
        const pool = new pg.Pool({ connectionString: pgUrl });
        await pool.query(`DROP TABLE IF EXISTS ${TABLES.join(", ")} CASCADE`);
        await pool.end();
      },
      options: () => ({ driver: "postgres", url: pgUrl }),
    },
    {
      name: "mysql",
      skip: myUrl ? false : "NRV_TEST_MYSQL_URL not set",
      reset: async () => {
        const mysql = await import("mysql2/promise");
        const conn = await mysql.createConnection(/** @type {string} */ (myUrl));
        await conn.query("SET FOREIGN_KEY_CHECKS = 0");
        await conn.query(`DROP TABLE IF EXISTS ${TABLES.join(", ")}`);
        await conn.query("SET FOREIGN_KEY_CHECKS = 1");
        await conn.end();
      },
      options: () => ({ driver: "mysql", url: myUrl }),
    },
  ].map((db) => ({
    ...db,
    open: async () => {
      await db.reset();
      return createStore(/** @type {any} */ (db.options()));
    },
  }));
  return list;
}
