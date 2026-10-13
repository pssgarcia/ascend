import type { SqlDriver } from "@ascend/storage";
import * as SQLite from "expo-sqlite";

/** expo-sqlite -> the small SqlDriver the storage package expects. */
export async function openSqliteDriver(name: string): Promise<SqlDriver> {
  const db = await SQLite.openDatabaseAsync(name);
  await db.execAsync("PRAGMA journal_mode = WAL;");
  return {
    exec: (sql) => db.execAsync(sql),
    run: async (sql, params = []) => void (await db.runAsync(sql, params as never[])),
    all: <T,>(sql: string, params: unknown[] = []) => db.getAllAsync<T & Record<string, unknown>>(sql, params as never[]) as Promise<T[]>,
    transaction: async <T,>(fn: () => Promise<T>) => {
      let result!: T;
      await db.withTransactionAsync(async () => {
        result = await fn();
      });
      return result;
    },
  };
}
