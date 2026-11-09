import type { AudioPlayer } from "expo-audio";

/** Short cue when the rest timer ends while the app is in the foreground. */
let player: AudioPlayer | null | undefined;

export function playRestBeep(): void {
  try {
    if (player === undefined) {
      // Loaded lazily: an installed build without the native audio module simply stays silent.
      const { createAudioPlayer } = require("expo-audio") as typeof import("expo-audio");
      player = createAudioPlayer(require("../../assets/rest-beep.wav"));
    }
    if (!player) return;
    // Rewind first so a repeated cue starts from the top; a failed seek must not block (or crash) the cue.
    const p = player;
    void Promise.resolve(p.seekTo(0))
      .catch(() => undefined)
      .then(() => p.play())
      .catch(() => undefined);
  } catch {
    player = null;
  }
}
