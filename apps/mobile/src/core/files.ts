import { File } from "expo-file-system";
import { Platform } from "react-native";

/**
 * Text of a file picked with expo-document-picker. The new File API can refuse picker URIs inside Expo Go
 * ("Missing 'READ' permission": the copy lives in Expo Go's own cache), so fall back to the legacy reader,
 * then to fetch. Throws the first error if nothing can read it.
 */
export async function readPickedText(uri: string): Promise<string> {
  if (Platform.OS === "web") return (await fetch(uri)).text();
  let first: unknown;
  try {
    return await new File(uri).text();
  } catch (e) {
    first = e;
  }
  try {
    const legacy = require("expo-file-system/legacy") as typeof import("expo-file-system/legacy");
    return await legacy.readAsStringAsync(uri);
  } catch {
    // try the next reader
  }
  try {
    const res = await fetch(uri);
    if (res.ok || res.status === 0) return await res.text();
  } catch {
    // fall through
  }
  throw first;
}
