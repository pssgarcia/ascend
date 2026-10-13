import type { SqlDriver } from "@ascend/storage";

/** Web/default: SQLite is not used (the web preview uses IndexedDB). The native file replaces this one. */
export async function openSqliteDriver(_name: string): Promise<SqlDriver> {
  throw new Error("SQLite is only available on native platforms");
}
