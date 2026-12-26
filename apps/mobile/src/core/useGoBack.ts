import { useRouter, type Href } from "expo-router";
import { useCallback } from "react";

/**
 * Leaves the current screen. On the web a reload, or opening the address directly, starts the app with no screen
 * behind this one, and `router.back()` alone would do nothing; then `fallback` opens instead.
 */
export function useGoBack(fallback: Href = "/"): () => void {
  const router = useRouter();
  return useCallback(() => (router.canGoBack() ? router.back() : router.replace(fallback)), [router, fallback]);
}
