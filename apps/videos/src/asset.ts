import { readFileSync } from "node:fs";

/** A PNG of `assets/` as a data URI: the renderer reads no files by itself. */
export const asset = (file: string) => `data:image/png;base64,${readFileSync(new URL(`../assets/${file}`, import.meta.url)).toString("base64")}`;
