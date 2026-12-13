import path from 'node:path';
import type { DatabaseDialect } from '../../shared/types.ts';
import type { IPmsRepository } from './interface.ts';
import {
  createMysqlExecutor,
  createPostgresExecutor,
  createSqliteExecutor,
} from './sql-dialect.ts';
import { SqlPmsRepository } from './sql-repository.ts';

export interface DbConfig {
  dbType: DatabaseDialect;
  databaseUrl?: string;
  sqlitePath?: string;
}

export function resolveDbConfig(env: NodeJS.ProcessEnv = process.env): DbConfig {
  const rawType = (env.DB_TYPE ?? '').trim().toLowerCase();
  const databaseUrl = (env.DATABASE_URL ?? '').trim();

  if (rawType === 'postgres' || rawType === 'postgresql') {
    if (!databaseUrl) {
      throw new Error('DB_TYPE=postgres requires DATABASE_URL to be set');
    }
    return { dbType: 'postgres', databaseUrl };
  }

  if (rawType === 'mysql') {
    if (!databaseUrl) {
      throw new Error('DB_TYPE=mysql requires DATABASE_URL to be set');
    }
    return { dbType: 'mysql', databaseUrl };
  }

  if (!rawType && databaseUrl.startsWith('postgres')) {
    return { dbType: 'postgres', databaseUrl };
  }

  if (!rawType && databaseUrl.startsWith('mysql')) {
    return { dbType: 'mysql', databaseUrl };
  }

  // Automatic sqlite fallback for AI Studio preview or local zero-config dev
  const sqlitePath = path.resolve(process.cwd(), 'data', 'preview.db');
  return { dbType: 'sqlite', sqlitePath };
}

export async function createRepository(config?: DbConfig): Promise<IPmsRepository> {
  const resolved = config ?? resolveDbConfig();

  const executor =
    resolved.dbType === 'postgres'
      ? createPostgresExecutor(resolved.databaseUrl!)
      : resolved.dbType === 'mysql'
        ? createMysqlExecutor(resolved.databaseUrl!)
        : createSqliteExecutor(resolved.sqlitePath ?? path.resolve(process.cwd(), 'data', 'preview.db'));

  const repo = new SqlPmsRepository(executor);
  await repo.initSchema();
  return repo;
}
