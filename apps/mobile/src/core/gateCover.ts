import { useSyncExternalStore } from "react";

let covering = false;
const listeners = new Set<() => void>();

/** Set by the account gate while it covers the app. */
export function setGateCovering(value: boolean): void {
  if (value === covering) return;
  covering = value;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const snapshot = () => covering;

/**
 * Whether the account gate covers the app. The /login and /signup screens draw nothing then, so a password manager or
 * a screen reader meets one form, the gate's.
 */
export function useGateCovering(): boolean {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
