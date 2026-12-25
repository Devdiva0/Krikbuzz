import { StorageAdapter } from './types.js';
import { SqliteStorage } from './sqlite.js';
import { PostgresStorage } from './postgres.js';

export function createStorage(options: { databaseUrl?: string; sqlitePath: string }): StorageAdapter {
  if (options.databaseUrl) {
    return new PostgresStorage(options.databaseUrl);
  }
  return new SqliteStorage(options.sqlitePath);
}
