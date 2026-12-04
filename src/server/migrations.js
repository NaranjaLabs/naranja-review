// Schema migrations, one list of statements per SQL dialect.
// All three dialects produce the same logical schema; only column types differ.
//
// Thread model (same as the original toolbar): a thread is a row with parent_id NULL
// plus an anchor (selector, rx, ry, x, y, vw); replies point at the thread.
// Everything is scoped by `project`, so several sites can share one database.

/**
 * @typedef {"sqlite" | "postgres" | "mysql"} Dialect
 * @typedef {{ id: string, statements: Record<Dialect, string[]> }} Migration
 */

/** @type {Migration[]} */
export const migrations = [
  {
    id: "0001_init",
    statements: {
      sqlite: [
        `CREATE TABLE IF NOT EXISTS nrv_comments (
          id TEXT PRIMARY KEY,
          project TEXT NOT NULL,
          page TEXT NOT NULL,
          parent_id TEXT REFERENCES nrv_comments(id),
          author TEXT NOT NULL,
          body TEXT NOT NULL,
          selector TEXT,
          rx REAL,
          ry REAL,
          x REAL,
          y REAL,
          vw INTEGER,
          resolved INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        )`,
        "CREATE INDEX IF NOT EXISTS nrv_comments_page ON nrv_comments (project, page, created_at)",
        "CREATE INDEX IF NOT EXISTS nrv_comments_parent ON nrv_comments (parent_id)",
        `CREATE TABLE IF NOT EXISTS nrv_authors (
          project TEXT NOT NULL,
          name TEXT NOT NULL,
          color TEXT NOT NULL,
          PRIMARY KEY (project, name)
        )`,
      ],
      postgres: [
        `CREATE TABLE IF NOT EXISTS nrv_comments (
          id TEXT PRIMARY KEY,
          project TEXT NOT NULL,
          page TEXT NOT NULL,
          parent_id TEXT REFERENCES nrv_comments(id),
          author TEXT NOT NULL,
          body TEXT NOT NULL,
          selector TEXT,
          rx DOUBLE PRECISION,
          ry DOUBLE PRECISION,
          x DOUBLE PRECISION,
          y DOUBLE PRECISION,
          vw INTEGER,
          resolved SMALLINT NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        )`,
        "CREATE INDEX IF NOT EXISTS nrv_comments_page ON nrv_comments (project, page, created_at)",
        "CREATE INDEX IF NOT EXISTS nrv_comments_parent ON nrv_comments (parent_id)",
        `CREATE TABLE IF NOT EXISTS nrv_authors (
          project TEXT NOT NULL,
          name TEXT NOT NULL,
          color TEXT NOT NULL,
          PRIMARY KEY (project, name)
        )`,
      ],
      // utf8mb4_bin: MySQL's default collations are case-insensitive, which would merge
      // the authors "Ana" and "ana" (SQLite and Postgres keep them apart).
      mysql: [
        `CREATE TABLE IF NOT EXISTS nrv_comments (
          id VARCHAR(36) NOT NULL,
          project VARCHAR(64) NOT NULL,
          page VARCHAR(300) NOT NULL,
          parent_id VARCHAR(36) NULL,
          author VARCHAR(80) NOT NULL,
          body MEDIUMTEXT NOT NULL,
          selector TEXT NULL,
          rx DOUBLE NULL,
          ry DOUBLE NULL,
          x DOUBLE NULL,
          y DOUBLE NULL,
          vw INT NULL,
          resolved SMALLINT NOT NULL DEFAULT 0,
          created_at VARCHAR(24) NOT NULL,
          PRIMARY KEY (id),
          KEY nrv_comments_page (project, page, created_at),
          KEY nrv_comments_parent (parent_id),
          CONSTRAINT nrv_comments_parent_fk FOREIGN KEY (parent_id) REFERENCES nrv_comments (id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
        `CREATE TABLE IF NOT EXISTS nrv_authors (
          project VARCHAR(64) NOT NULL,
          name VARCHAR(80) NOT NULL,
          color VARCHAR(7) NOT NULL,
          PRIMARY KEY (project, name)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
      ],
    },
  },
];

export const MIGRATIONS_TABLE = "nrv_migrations";

/** @type {Record<Dialect, string>} */
export const createMigrationsTable = {
  sqlite: `CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`,
  postgres: `CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`,
  mysql: `CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (id VARCHAR(64) NOT NULL PRIMARY KEY, applied_at VARCHAR(24) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
};
