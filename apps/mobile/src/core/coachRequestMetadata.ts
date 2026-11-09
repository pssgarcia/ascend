import type { CoachRequestMetadata } from "@ascend/tutor";
import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import { Platform } from "react-native";

/**
 * Diagnostic labels for one coach question (sent as headers, never authentication and never part of the prompt): a fresh
 * random UUID per question, the public app version/build and the wire schema. No install id, device id, e-mail or token.
 */

const SCHEMA = "coach.followup.v1" as const;

/** Keeps only the characters the server accepts, at most 64; "unknown" when nothing usable is left. */
export function sanitizeBuild(raw: string | null | undefined): string {
  const cleaned = String(raw ?? "").replace(/[^A-Za-z0-9._+-]/g, "").slice(0, 64);
  return cleaned || "unknown";
}

/** "<version>+<build>"; a missing build is "<version>+unknown", a missing version just "unknown". */
export function describeBuild(input: { version?: string | null; build?: string | null }): string {
  const version = sanitizeBuild(input.version);
  if (version === "unknown") return "unknown";
  return sanitizeBuild(`${version}+${sanitizeBuild(input.build)}`);
}

export function createRequestMetadata(deps: { newId: () => string; build: () => string }): () => CoachRequestMetadata {
  return () => ({ requestId: deps.newId(), appBuild: sanitizeBuild(deps.build()), schemaVersion: SCHEMA });
}

/** Native: the app version and the native build number. Web: the version and an "unknown" build marker. */
export function expoRequestMetadata(): () => CoachRequestMetadata {
  return createRequestMetadata({
    newId: () => Crypto.randomUUID(),
    build: () =>
      describeBuild({
        version: Constants.expoConfig?.version,
        build: Platform.OS === "web" ? undefined : Constants.nativeBuildVersion,
      }),
  });
}
