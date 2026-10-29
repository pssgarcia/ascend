import { PdfError } from "@ascend/pdf";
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

/**
 * Bytes of a picked file (a PDF), with the same fallbacks as readPickedText. A file over `maxBytes` throws
 * PdfError("too_large"): before it is read when the reader can tell the size, right after otherwise.
 */
export async function readPickedBytes(uri: string, maxBytes = Infinity): Promise<Uint8Array> {
  const checked = (bytes: Uint8Array) => {
    if (bytes.length > maxBytes) throw new PdfError("too_large");
    return bytes;
  };
  if (Platform.OS === "web") return checked(new Uint8Array(await (await fetch(uri)).arrayBuffer()));
  let first: unknown;
  try {
    const file = new File(uri);
    if (file.size !== null && file.size > maxBytes) throw new PdfError("too_large");
    return checked(await file.bytes());
  } catch (e) {
    if (e instanceof PdfError) throw e;
    first = e;
  }
  try {
    const legacy = require("expo-file-system/legacy") as typeof import("expo-file-system/legacy");
    const info = await legacy.getInfoAsync(uri);
    if (info.exists && info.size > maxBytes) throw new PdfError("too_large");
    return checked(base64ToBytes(await legacy.readAsStringAsync(uri, { encoding: "base64" })));
  } catch (e) {
    if (e instanceof PdfError) throw e;
    // try the next reader
  }
  try {
    const res = await fetch(uri);
    if (res.ok || res.status === 0) return checked(new Uint8Array(await res.arrayBuffer()));
  } catch (e) {
    if (e instanceof PdfError) throw e;
    // fall through
  }
  throw first;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/[^A-Za-z0-9+/]/g, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const n = (B64.indexOf(clean[i]!) << 18) | (B64.indexOf(clean[i + 1] ?? "A") << 12) | ((B64.indexOf(clean[i + 2] ?? "A") & 63) << 6) | (B64.indexOf(clean[i + 3] ?? "A") & 63);
    if (o < out.length) out[o++] = (n >> 16) & 255;
    if (o < out.length) out[o++] = (n >> 8) & 255;
    if (o < out.length) out[o++] = n & 255;
  }
  return out;
}
