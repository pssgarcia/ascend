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
    void player.seekTo(0);
    player.play();
  } catch {
    player = null;
  }
}
