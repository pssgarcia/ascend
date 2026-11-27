import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { useApp } from "./AppProvider";
import { cloudReachable } from "./cloud";
import { hasLocalData, useCloud } from "./CloudProvider";
import { useSession } from "./SessionProvider";

/**
 * "open": the app is usable; "checking": a device with no data waits to learn whether it is online; "sign_in": the
 * account gate; "offline": a device with no data and no connection, which cannot create an account yet.
 */
export type AccountGateState = "open" | "checking" | "sign_in" | "offline";

/**
 * The account is required (D127): someone signed out is stopped at app open, but never in the middle of a workout
 * (the gate waits until it is finished or discarded). Without a connection, a device that already holds data stays
 * usable until an open with a connection; a signed-in person is never stopped.
 */
export function useAccountGate(): { state: AccountGateState; hasData: boolean; retry: () => void } {
  const cloud = useCloud();
  const { rt } = useApp();
  const workout = useSession();
  const signedOut = cloud.configured && cloud.ready && !cloud.email;
  const [hasData, setHasData] = useState<boolean>();
  const [online, setOnline] = useState<boolean>();
  const run = useRef(0);

  const evaluate = useCallback(async () => {
    const id = ++run.current;
    const data = await hasLocalData(rt.storage);
    if (id !== run.current) return;
    setHasData(data);
    const reachable = await cloudReachable();
    if (id === run.current) setOnline(reachable);
  }, [rt]);

  // On every open while signed out: app start, sign-out, and each return to the foreground.
  useEffect(() => {
    if (!signedOut) {
      run.current++;
      setHasData(undefined);
      setOnline(undefined);
      return;
    }
    void evaluate();
    const sub = AppState.addEventListener("change", (s) => s === "active" && void evaluate());
    return () => sub.remove();
  }, [signedOut, evaluate]);

  const retry = useCallback(() => void evaluate(), [evaluate]);
  let state: AccountGateState = "open";
  if (signedOut && workout.ready && !workout.session && hasData !== undefined) {
    if (online === undefined) state = hasData ? "open" : "checking";
    else if (online) state = "sign_in";
    else state = hasData ? "open" : "offline";
  }
  return { state, hasData: !!hasData, retry };
}
