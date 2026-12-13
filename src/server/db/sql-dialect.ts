import Database from 'better-sqlite3';
import { Pool as PgPool, type PoolClient as PgPoolClient } from 'pg';
import mysql from 'mysql2/promise';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseDialect } from '../../shared/types.ts';

export type SqlPrimitive = string | number | boolean | null;

export interface SqlExecutor {
  readonly dialect: DatabaseDialect;
  query<T extends Record<string, unknown>>(sql: string, params?: SqlPrimitive[]): Promise<T[]>;
  execute(sql: string, params?: SqlPrimitive[]): Promise<{ changes: number }>;
  execBatch(statements: string[]): Promise<void>;
  withTransaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

function toPostgresPlaceholders(sql: string): string {
  let idx = 0;
  let inSingleQuote = false;
  let result = '';
  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    if (ch === "'" && sql[i - 1] !== '\\') {
      inSingleQuote = !inSingleQuote;
      result += ch;
    } else if (ch === '?' && !inSingleQuote) {
      idx += 1;
      result += `$${idx}`;
    } else {
      result += ch;
    }
  }
  return result;
}

export function createSqliteExecutor(dbPath: string): SqlExecutor {
  if (dbPath !== ':memory:') {
    const dir = path.dirname(path.resolve(dbPath));
    fs.mkdirSync(dir, { recursive: true });
  }
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  const executor: SqlExecutor = {
    dialect: 'sqlite',
    async query<T extends Record<string, unknown>>(
      sql: string,
      params: SqlPrimitive[] = []
    ): Promise<T[]> {
      const normalizedParams = params.map((p) => (typeof p === 'boolean' ? (p ? 1 : 0) : p));
      const stmt = db.prepare(sql);
      return stmt.all(...normalizedParams) as T[];
    },
    async execute(sql: string, params: SqlPrimitive[] = []): Promise<{ changes: number }> {
      const normalizedParams = params.map((p) => (typeof p === 'boolean' ? (p ? 1 : 0) : p));
      const stmt = db.prepare(sql);
      const info = stmt.run(...normalizedParams);
      return { changes: info.changes };
    },
    async execBatch(statements: string[]): Promise<void> {
      for (const stmt of statements) {
        db.exec(stmt);
      }
    },
    async withTransaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      db.exec('BEGIN IMMEDIATE');
      try {
        const res = await fn(executor);
        db.exec('COMMIT');
        return res;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    async close(): Promise<void> {
      db.close();
    },
  };

  return executor;
}

export function createPostgresExecutor(connectionString: string): SqlExecutor {
  const pool = new PgPool({ connectionString });

  const makeRunner = (client: PgPool | PgPoolClient): SqlExecutor => ({
    dialect: 'postgres',
    async query<T extends Record<string, unknown>>(
      sql: string,
      params: SqlPrimitive[] = []
    ): Promise<T[]> {
      const pgSql = toPostgresPlaceholders(sql);
      const res = await client.query<T>(pgSql, params);
      return res.rows;
    },
    async execute(sql: string, params: SqlPrimitive[] = []): Promise<{ changes: number }> {
      const pgSql = toPostgresPlaceholders(sql);
      const res = await client.query(pgSql, params);
      return { changes: res.rowCount ?? 0 };
    },
    async execBatch(statements: string[]): Promise<void> {
      for (const stmt of statements) {
        await client.query(stmt);
      }
    },
    async withTransaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      const txClient = await pool.connect();
      try {
        await txClient.query('BEGIN');
        const res = await fn(makeRunner(txClient));
        await txClient.query('COMMIT');
        return res;
      } catch (err) {
        await txClient.query('ROLLBACK');
        throw err;
      } finally {
        txClient.release();
      }
    },
    async close(): Promise<void> {
      await pool.end();
    },
  });

  return makeRunner(pool);
}

export function createMysqlExecutor(connectionString: string): SqlExecutor {
  const pool = mysql.createPool({
    uri: connectionString,
    waitForConnections: true,
    connectionLimit: 10,
  });

  const makeRunner = (conn: mysql.Pool | mysql.PoolConnection): SqlExecutor => ({
    dialect: 'mysql',
    async query<T extends Record<string, unknown>>(
      sql: string,
      params: SqlPrimitive[] = []
    ): Promise<T[]> {
      const [rows] = await conn.query(sql, params);
      return rows as T[];
    },
    async execute(sql: string, params: SqlPrimitive[] = []): Promise<{ changes: number }> {
      const [result] = await conn.query<mysql.ResultSetHeader>(sql, params);
      return { changes: result.affectedRows ?? 0 };
    },
    async execBatch(statements: string[]): Promise<void> {
      for (const stmt of statements) {
        await conn.query(stmt);
      }
    },
    async withTransaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      const txConn = await pool.getConnection();
      try {
        await txConn.beginTransaction();
        const res = await fn(makeRunner(txConn));
        await txConn.commit();
        return res;
      } catch (err) {
        await txConn.rollback();
        throw err;
      } finally {
        txConn.release();
      }
    },
    async close(): Promise<void> {
      await pool.end();
    },
  });

  return makeRunner(pool);
}
