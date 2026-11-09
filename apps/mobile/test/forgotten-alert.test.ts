import { createForgottenAlert, type ForgottenAlertApi, type ForgottenDesired } from "../src/core/forgottenAlert";

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

/** In-memory stand-in for the OS notification center: one slot per identifier, like the fixed notification id. */
function fakeOs(setups: Array<Promise<boolean>> = []) {
  const os = { scheduled: null as number | null, presented: false, scheduleCalls: 0, dismissCalls: 0, setupCalls: 0 };
  const api: ForgottenAlertApi = {
    cancelScheduled: async () => {
      os.scheduled = null;
    },
    dismissPresented: async () => {
      os.dismissCalls += 1;
      os.presented = false;
    },
    schedule: async (at) => {
      os.scheduleCalls += 1;
      os.scheduled = at;
    },
    ensureSetup: () => {
      os.setupCalls += 1;
      return setups.shift() ?? Promise.resolve(true);
    },
  };
  return { os, api };
}

describe("forgotten-workout alert scheduling", () => {
  it("schedules the alert for the desired time", async () => {
    const { os, api } = fakeOs();
    const want: ForgottenDesired = { active: true, fireAt: 1000 };
    const alert = createForgottenAlert(api, () => want);
    await alert.sync();
    expect(os.scheduled).toBe(1000);
  });

  it.each([
    ["finish/discard", { active: false, fireAt: null }],
    ["pause", { active: true, fireAt: null }],
  ] as Array<[string, ForgottenDesired]>)("does not recreate the alert when %s lands while setup is still pending", async (_name, ended) => {
    const setup = deferred<boolean>();
    const { os, api } = fakeOs([setup.promise]);
    let want: ForgottenDesired = { active: true, fireAt: 1000 };
    const alert = createForgottenAlert(api, () => want);
    const first = alert.sync(); // computed fireAt, now waiting for permission/setup
    await flush();
    want = ended;
    const second = alert.sync(); // the cancel effect
    setup.resolve(true);
    await Promise.all([first, second]);
    expect(os.scheduled).toBeNull();
    expect(os.scheduleCalls).toBe(0);
  });

  it("keeps exactly the latest schedule when the clock changes while an older run is pending", async () => {
    const setup = deferred<boolean>();
    const { os, api } = fakeOs([setup.promise]);
    let want: ForgottenDesired = { active: true, fireAt: 1000 };
    const alert = createForgottenAlert(api, () => want);
    const first = alert.sync();
    await flush();
    want = { active: true, fireAt: 5000 }; // e.g. restart of the workout / resume
    const second = alert.sync();
    setup.resolve(true);
    await Promise.all([first, second]);
    expect(os.scheduled).toBe(5000);
    expect(os.scheduleCalls).toBe(1);
  });

  it("dismisses an already presented notice when the workout ends", async () => {
    const { os, api } = fakeOs();
    os.presented = true;
    const alert = createForgottenAlert(api, () => ({ active: false, fireAt: null }));
    await alert.sync();
    expect(os.dismissCalls).toBe(1);
    expect(os.presented).toBe(false);
  });

  it("does not schedule when permission is denied", async () => {
    const { os, api } = fakeOs([Promise.resolve(false)]);
    const alert = createForgottenAlert(api, () => ({ active: true, fireAt: 1000 }));
    await alert.sync();
    expect(os.scheduleCalls).toBe(0);
  });

  it("drops pending work after dispose", async () => {
    const setup = deferred<boolean>();
    const { os, api } = fakeOs([setup.promise]);
    const alert = createForgottenAlert(api, () => ({ active: true, fireAt: 1000 }));
    const run = alert.sync();
    await flush();
    alert.dispose();
    setup.resolve(true);
    await run;
    expect(os.scheduleCalls).toBe(0);
  });

  it("survives a failing notification API", async () => {
    const { api } = fakeOs();
    const alert = createForgottenAlert({ ...api, cancelScheduled: async () => { throw new Error("boom"); } }, () => ({ active: true, fireAt: 1000 }));
    await expect(alert.sync()).resolves.toBeUndefined();
  });
});
