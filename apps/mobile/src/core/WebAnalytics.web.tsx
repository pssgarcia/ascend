import { Analytics, type BeforeSendEvent } from "@vercel/analytics/react";
import { useSegments } from "expo-router";
import React from "react";
import { telemetry } from "./telemetry";

/**
 * Vercel Web Analytics for the installed web app (PWA only; the APK never loads it). Page views carry the route
 * template ("/history/[id]"), never the ids in the URL, and follow the Settings → Privacy switch.
 */
const respectSwitch = (event: BeforeSendEvent) => (telemetry().enabled() ? event : null);

export function WebAnalytics() {
  const segments = useSegments();
  if (__DEV__) return null;
  const route = `/${segments.filter((s) => !s.startsWith("(")).join("/")}`;
  return <Analytics route={route} path={route} beforeSend={respectSwitch} />;
}
