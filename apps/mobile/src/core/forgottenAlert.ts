/** What the "forgot to finish?" notification should look like right now. */
export interface ForgottenDesired {
  /** A workout is in progress. When false the scheduled alert is removed and any presented one is dismissed. */
  active: boolean;
  /** When to fire; null when there is nothing to schedule (paused, all prompts answered, already past). */
  fireAt: number | null;
}

export interface ForgottenAlertApi {
  cancelScheduled(): Promise<void>;
  dismissPresented(): Promise<void>;
  schedule(fireAt: number): Promise<void>;
  /** Channels + permission; resolves to whether notifications may be shown. */
  ensureSetup(): Promise<boolean>;
}

/**
 * Keeps the single scheduled forgotten-workout notification in line with the latest session state.
 * Runs are serialized and each `sync()` invalidates the ones before it, so an older run that was waiting on
 * permission/setup can never schedule after a newer run (finish, discard, pause, restart) already cleaned up.
 */
export function createForgottenAlert(api: ForgottenAlertApi, desired: () => ForgottenDesired) {
  let generation = 0;
  let queue: Promise<void> = Promise.resolve();

  async function run(mine: number): Promise<void> {
    if (mine !== generation) return; // a newer sync is queued behind this one and will do the work
    try {
      await api.cancelScheduled().catch(() => undefined);
      const want = desired();
      if (!want.active) {
        await api.dismissPresented().catch(() => undefined);
        return;
      }
      if (want.fireAt === null) return;
      const ok = await api.ensureSetup();
      if (!ok || mine !== generation) return;
      await api.schedule(want.fireAt);
    } catch {
      // notifications are best effort; the in-app prompt still works
    }
  }

  return {
    /** Reconcile the OS notification with the current state. Resolves when this run (and earlier ones) finished. */
    sync(): Promise<void> {
      const mine = ++generation;
      queue = queue.then(() => run(mine));
      return queue;
    },
    /** Drops work that has not scheduled yet (e.g. on unmount). A notification already scheduled stays. */
    dispose(): void {
      generation += 1;
    },
  };
}
