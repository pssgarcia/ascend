import type { ImageSourcePropType } from "react-native";

/**
 * Photos/illustrations for built-in exercises, keyed by exercise id: `"lib:barbell-bench-press": require("./exercises/barbell-bench-press.png")`.
 * Empty until a licensed source is chosen (see docs/DECISIONS.md); thumbnails fall back to an equipment drawing.
 */
export const EXERCISE_IMAGES: Partial<Record<string, ImageSourcePropType>> = {};
