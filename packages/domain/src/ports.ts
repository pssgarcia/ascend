import type { EpochMs } from "./types";

export interface Clock {
  now(): EpochMs;
}

export interface IdGenerator {
  next(): string;
}

export const systemClock: Clock = { now: () => Date.now() };

export const uuidGenerator: IdGenerator = {
  next: () => globalThis.crypto.randomUUID(),
};
