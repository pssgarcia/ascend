// Renders one reel: node src/render.ts <name> [--still <seconds>]
import { Resvg } from "@resvg/resvg-js";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { mixdown, type Cue } from "./audio.ts";
import { HEIGHT, WIDTH } from "./svg.ts";

const FPS = 30;
const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const require = createRequire(import.meta.url);
const fontFiles = ["800ExtraBold/Manrope_800ExtraBold.ttf", "600SemiBold/Manrope_600SemiBold.ttf"].map((f) => require.resolve(`@expo-google-fonts/manrope/${f}`));

type Reel = { duration: number; frame(t: number): string; sounds: Cue[] };

const [name, option, from, to] = process.argv.slice(2);
if (!name || !/^[\w-]+$/.test(name)) throw new Error("usage: node src/render.ts <name> [--still <seconds>]");
const reel = (await import(`./reels/${name}.ts`)) as Reel;

const draw = (t: number) =>
  new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">${reel.frame(t)}</svg>`, {
    font: { fontFiles, loadSystemFonts: false, defaultFontFamily: "Manrope" },
  }).render();

async function run(command: string, args: string[]) {
  const [code] = await once(spawn(command, args, { stdio: ["ignore", "inherit", "inherit"] }), "close");
  if (code !== 0) throw new Error(`${command} exited with ${code}`);
}
const ffmpeg = (...args: string[]) => run("ffmpeg", ["-y", "-loglevel", "error", ...args]);

async function renderPart(first: number, last: number) {
  const encoder = spawn(
    "ffmpeg",
    ["-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${WIDTH}x${HEIGHT}`, "-r", String(FPS), "-i", "-", "-vf", "scale=out_color_matrix=bt709:out_range=tv", "-c:v", "libx264", "-preset", "veryfast", "-crf", "15", "-threads", "2", "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", `${dist}${name}-part-${first}.mp4`],
    { stdio: ["pipe", "inherit", "inherit"] },
  );
  for (let i = first; i < last; i++) {
    if (!encoder.stdin.write(draw(i / FPS).pixels)) await once(encoder.stdin, "drain");
  }
  encoder.stdin.end();
  const [code] = await once(encoder, "close");
  if (code !== 0) throw new Error(`ffmpeg exited with ${code}`);
}

async function renderAll() {
  const frames = Math.round(reel.duration * FPS);
  const workers = Math.max(1, Math.min(6, availableParallelism() - 2));
  const starts = Array.from({ length: workers + 1 }, (_, i) => Math.round((i * frames) / workers));
  await Promise.all(starts.slice(0, -1).map((start, i) => run(process.execPath, [fileURLToPath(import.meta.url), name!, "--part", String(start), String(starts[i + 1])])));
  const parts = starts.slice(0, -1).map((start) => `${dist}${name}-part-${start}.mp4`);
  const list = `${dist}${name}-parts.txt`;
  const wav = `${dist}${name}.wav`;
  writeFileSync(list, parts.map((p) => `file '${p.replaceAll("\\", "/")}'`).join("\n"));
  writeFileSync(wav, mixdown(reel.sounds, reel.duration));
  await ffmpeg("-f", "concat", "-safe", "0", "-i", list, "-i", wav, "-c:v", "copy", "-af", "loudnorm=I=-14:TP=-1.5:LRA=11", "-ar", "48000", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", `${dist}${name}.mp4`);
  await ffmpeg("-i", `${dist}${name}.mp4`, "-vf", "fps=2,scale=180:-1,tile=11x4", "-frames:v", "1", `${dist}${name}-sheet.png`);
  for (const file of [...parts, list, wav]) rmSync(file);
}

mkdirSync(dist, { recursive: true });
if (option === "--still") writeFileSync(`${dist}${name}-${from}.png`, draw(Number(from)).asPng());
else if (option === "--part") await renderPart(Number(from), Number(to));
else await renderAll();
