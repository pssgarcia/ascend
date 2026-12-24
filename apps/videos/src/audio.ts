export type Sound = "kick" | "hat" | "tick" | "clank" | "whoosh" | "riser" | "boom" | "pop" | "bass" | "chord";
export type Cue = { at: number; sound: Sound; gain?: number; pitch?: number; length?: number };

const RATE = 48000;
const TAU = Math.PI * 2;

/** Seeded noise, so the same video always gets the same sound. */
function noise(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2147483648 - 1;
  };
}

function voice({ sound, pitch = 1, length }: Cue, seed: number): Float32Array {
  const lengths: Record<Sound, number> = { kick: 0.32, hat: 0.06, tick: 0.035, clank: 0.9, whoosh: 0.45, riser: 1.5, boom: 1.6, pop: 0.12, bass: 0.42, chord: 2.6 };
  const seconds = length ?? lengths[sound];
  const out = new Float32Array(Math.floor(seconds * RATE));
  const rnd = noise(seed);
  let low = 0;
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / RATE;
    const p = t / seconds;
    const n = rnd();
    let v = 0;
    if (sound === "kick" || sound === "boom") {
      const deep = sound === "boom";
      phase += (TAU * (deep ? 38 + 80 * Math.exp(-t * 14) : 46 + 130 * Math.exp(-t * 32))) / RATE;
      v = Math.sin(phase) * Math.exp(-t * (deep ? 3 : 11)) + n * Math.exp(-t * 90) * 0.25;
    } else if (sound === "hat") {
      low += (n - low) * 0.5;
      v = (n - low) * Math.exp(-t * 75);
    } else if (sound === "tick") {
      v = Math.sin(TAU * 1900 * pitch * t) * Math.exp(-t * 160);
    } else if (sound === "clank") {
      // Inharmonic partials: two iron plates meeting.
      for (const [f, a, d] of [[523, 0.5, 6], [1187, 0.42, 8], [1931, 0.34, 11], [2873, 0.24, 15], [4210, 0.16, 22]] as const) v += Math.sin(TAU * f * pitch * t) * a * Math.exp(-t * d);
      v = v * 0.7 + n * Math.exp(-t * 120) * 0.6 + Math.sin(TAU * 82 * t) * Math.exp(-t * 18) * 0.8;
    } else if (sound === "whoosh" || sound === "riser") {
      const open = sound === "riser" ? p * p : Math.sin(Math.PI * p);
      low += (n - low) * (0.015 + open * 0.3);
      v = low * open * 1.5;
      if (sound === "riser") {
        phase += (TAU * (110 + 330 * p * p)) / RATE;
        v += Math.sin(phase) * p * p * 0.35;
      }
    } else if (sound === "pop") {
      phase += (TAU * pitch * (420 + 700 * p)) / RATE;
      v = Math.sin(phase) * Math.exp(-t * 30);
    } else if (sound === "bass") {
      const f = 55 * pitch;
      v = Math.tanh((Math.sin(TAU * f * t) + 0.4 * Math.sin(TAU * f * 2 * t)) * 1.6) * Math.min(1, t * 120) * Math.exp(-t * 5);
    } else {
      for (const f of [220, 277.18, 329.63, 440, 659.25]) v += (Math.sin(TAU * f * pitch * t) + 0.35 * Math.sin(TAU * f * pitch * 2.003 * t)) * 0.17;
      v *= Math.min(1, t * 40) * Math.exp(-t * 1.5);
    }
    out[i] = v * Math.min(1, (out.length - i) / 480);
  }
  return out;
}

export function mixdown(cues: Cue[], duration: number): Buffer {
  const track = new Float32Array(Math.ceil(duration * RATE));
  cues.forEach((cue, k) => {
    const start = Math.round(cue.at * RATE);
    voice(cue, k * 7919 + 17).forEach((v, i) => {
      if (start + i < track.length) track[start + i]! += v * (cue.gain ?? 1);
    });
  });
  const wav = Buffer.alloc(44 + track.length * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + track.length * 2, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(RATE, 24);
  wav.writeUInt32LE(RATE * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(track.length * 2, 40);
  track.forEach((v, i) => wav.writeInt16LE(Math.round(Math.tanh(v * 0.8) * 30000), 44 + i * 2));
  return wav;
}
