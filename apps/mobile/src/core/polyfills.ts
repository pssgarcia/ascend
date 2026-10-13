// The domain uses structuredClone on plain JSON-safe data. Provide it where the JS engine does not.
const g = globalThis as { structuredClone?: <T>(v: T) => T };
if (typeof g.structuredClone !== "function") {
  g.structuredClone = <T,>(value: T): T => (value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T));
}
export {};
