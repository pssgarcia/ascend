import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { cloudKv, useCloud } from "./CloudProvider";
import { supabase } from "./cloud";
import { fetchEntitlement, loadCachedEntitlement, saveCachedEntitlement, type Entitlement } from "./entitlement";

interface EntitlementValue {
  /** The plan last read for the signed-in account (from the server, or this device's cache); undefined when signed out or never read. */
  entitlement?: Entitlement;
  /** When `entitlement` was read from the server (epoch ms). */
  fetchedAt?: number;
  /** A read is in progress. */
  loading: boolean;
  /** The last read failed (offline, server error); `entitlement` may still hold an older read. */
  error?: string;
  refresh(): Promise<void>;
}

const EntitlementContext = createContext<EntitlementValue | null>(null);

/**
 * The signed-in person's plan (`my_entitlement()`, D107), for display: plan name, limits and usage. Read on sign-in,
 * when the app returns to the foreground and after each sync; the last read is kept per account on the device so the
 * Plan screen opens filled and offline. It never unlocks anything: the server checks every limit again.
 */
export function EntitlementProvider({ children }: { children: React.ReactNode }) {
  const { configured, userId, lastSyncAt } = useCloud();
  const [state, setState] = useState<{ userId?: string; entitlement?: Entitlement; fetchedAt?: number; error?: string }>({});
  const [loading, setLoading] = useState(false);
  const current = useRef(userId);
  current.current = userId;

  const refresh = useCallback(async () => {
    if (!configured || !userId) return;
    setLoading(true);
    try {
      const value = await fetchEntitlement(supabase());
      if (current.current !== userId) return; // signed out or switched account meanwhile
      const fetchedAt = Date.now();
      saveCachedEntitlement(cloudKv, userId, { value, fetchedAt });
      setState({ userId, entitlement: value, fetchedAt });
    } catch (e) {
      if (current.current !== userId) return;
      setState((s) => ({ ...s, userId, error: (e as Error).message }));
    } finally {
      setLoading(false);
    }
  }, [configured, userId]);

  // A new account starts from its own cache (never another account's), then reads from the server.
  useEffect(() => {
    if (!configured || !userId) {
      setState({});
      return;
    }
    const cached = loadCachedEntitlement(cloudKv, userId);
    setState(cached ? { userId, entitlement: cached.value, fetchedAt: cached.fetchedAt } : { userId });
    void refresh();
  }, [configured, userId, refresh]);

  // Usage changes with syncs (routines kept) and over time (coach questions).
  useEffect(() => {
    if (lastSyncAt) void refresh();
  }, [lastSyncAt, refresh]);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => s === "active" && void refresh());
    return () => sub.remove();
  }, [refresh]);

  const value = useMemo<EntitlementValue>(() => {
    const mine = state.userId === userId ? state : {};
    return { entitlement: mine.entitlement, fetchedAt: mine.fetchedAt, error: mine.error, loading, refresh };
  }, [state, userId, loading, refresh]);
  return <EntitlementContext.Provider value={value}>{children}</EntitlementContext.Provider>;
}

const NONE: EntitlementValue = { loading: false, refresh: async () => {} };

/** The signed-in person's plan; outside the provider (tests, no cloud) there is none. */
export function useEntitlement(): EntitlementValue {
  return useContext(EntitlementContext) ?? NONE;
}
