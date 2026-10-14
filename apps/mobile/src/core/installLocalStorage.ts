/**
 * The browser already has localStorage. A separate file (not a Platform check) keeps expo-sqlite's web worker and
 * its WASM out of the web bundle, which the dev server cannot resolve.
 */
export function installLocalStorage(): void {}
