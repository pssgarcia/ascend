import { Analytics } from "@vercel/analytics/react";
import { useSegments } from "expo-router";
import React from "react";

/**
 * Vercel Web Analytics for the installed web app (PWA only; the APK never loads it). Page views carry the route
 * template ("/history/[id]"), never the ids in the URL. Always on, like the usage reports (D70).
 */
export function WebAnalytics() {
  const segments = useSegments();
  if (__DEV__) return null;
  const route = `/${segments.filter((s) => !s.startsWith("(")).join("/")}`;
  return <Analytics route={route} path={route} />;
}
