/** Native has no localStorage; expo-sqlite provides a synchronous one backed by SQLite. */
export function installLocalStorage(): void {
  if (typeof localStorage === "undefined") require("expo-sqlite/localStorage/install");
}
