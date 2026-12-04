/** Postgres `?` → `$n` (the SQL written in store.js never has a literal `?`). */
const numbered = (sql) => {
  let n = 0;
  return sql.replace(/\?/g, () => `$${++n}`);
};

const MIGRATION_LOCK = 7_265_021; // arbitrary app-wide advisory lock id

/**
 * @param {{ url?: string, pool?: any, [key: string]: any }} options Pass `pool` (a `pg.Pool`, not closed by us),
 * or `url` / any `pg.PoolConfig`.
 * @returns {Promise<import("../store.js").Executor>}
 */
export async function createPostgresExecutor(options = {}) {
  const { pool: given, url, ...config } = options;
  let pool = given;
  if (!pool) {
    let pg;
    try {
      pg = (await import("pg")).default;
    } catch {
      throw new Error('naranja-review: the "postgres" driver needs the "pg" package (npm install pg)');
    }
    pool = new pg.Pool({ ...(url ? { connectionString: url } : {}), ...config });
  }
  return {
    dialect: "postgres",
    async query(sql, params = []) {
      return (await pool.query(numbered(sql), params)).rows;
    },
    async run(sql, params = []) {
      await pool.query(numbered(sql), params);
    },
    async withLock(fn) {
      const client = await pool.connect();
      try {
        await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK]);
        return await fn();
      } finally {
        await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK]).catch(() => {});
        client.release();
      }
    },
    async close() {
      if (!given) await pool.end();
    },
  };
}
