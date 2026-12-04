/**
 * @param {{ url?: string, pool?: any, [key: string]: any }} options Pass `pool` (a `mysql2/promise` pool, not
 * closed by us), or `url` / any `mysql2` pool options.
 * @returns {Promise<import("../store.js").Executor>}
 */
export async function createMysqlExecutor(options = {}) {
  const { pool: given, url, ...config } = options;
  let pool = given;
  if (!pool) {
    let mysql;
    try {
      mysql = await import("mysql2/promise");
    } catch {
      throw new Error('naranja-review: the "mysql" driver needs the "mysql2" package (npm install mysql2)');
    }
    pool = mysql.createPool({ charset: "utf8mb4", ...(url ? { uri: url } : {}), ...config });
  }
  return {
    dialect: "mysql",
    async query(sql, params = []) {
      const [rows] = await pool.query(sql, params);
      return /** @type {any[]} */ (rows).map((row) => ({ ...row }));
    },
    async run(sql, params = []) {
      await pool.query(sql, params);
    },
    async withLock(fn) {
      const conn = await pool.getConnection();
      try {
        await conn.query("SELECT GET_LOCK('naranja_review_migrate', 30)");
        return await fn();
      } finally {
        await conn.query("SELECT RELEASE_LOCK('naranja_review_migrate')").catch(() => {});
        conn.release();
      }
    },
    async close() {
      if (!given) await pool.end();
    },
  };
}
