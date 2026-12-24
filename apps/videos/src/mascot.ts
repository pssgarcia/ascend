import { palettes } from "@ascend/brand";
import { group, mix, polyline, rect } from "./svg.ts";

const c = palettes.dark;
const LIMB = "#1BA88D";
const IRON = "#6E8386";

export type Mood = "calm" | "worried" | "push" | "joy";
export type Pose = {
  mood: Mood;
  /** 0 standing, 1 at the bottom of the squat. */
  squat?: number;
  /** 0 bar at the feet, 1 overhead. */
  lift?: number;
  /** 0 hands on the bar, 1 arms open in a shrug. */
  shrug?: number;
  jump?: number;
  blink?: number;
  /** -1 looks left, 1 looks right. */
  look?: number;
  headband?: number;
  /** Arrival of each pair of plates, inside out (0 away, 1 on the bar). Without it there is no bar. */
  plates?: { heavy: number; light: number; record: number };
};

/** The mountain as an "A": a small gap at the bottom, over two short legs. `q` lowers it into the squat. */
function body(q: number): string {
  const foot = 297 + q * 0.85;
  const wide = q * 0.35;
  return `<path d="M200 ${110 + q} L${292 + wide} ${foot} L${246 + wide * 0.6} ${foot} L200 ${243 + q * 0.9} L${154 - wide * 0.6} ${foot} L${108 - wide} ${foot} Z" fill="${c.accent}" stroke="${c.accent}" stroke-width="46" stroke-linejoin="round"/>`;
}

const legs = (q: number) =>
  [-1, 1].map((s) => polyline([[200 + s * 70, 300 + q * 0.85], [200 + s * (72 + q * 0.4), 326 + q * 0.4], [200 + s * 70, 342], [200 + s * 90, 342]], LIMB, 20)).join("");

export const BODY = body(0);

function face(y: number, { mood, blink = 0, look = 0 }: Pose): string {
  const ink = c.bg;
  let out = "";
  for (const side of [-1, 1]) {
    const x = 200 + side * 31 + look * 9;
    if (mood === "joy") {
      out += `<path d="M${x - 15} ${y + 6} Q${x} ${y - 19} ${x + 15} ${y + 6}" fill="none" stroke="${ink}" stroke-width="8.5" stroke-linecap="round"/>`;
      continue;
    }
    const ry = Math.max(1.8, 14 * (1 - blink) * (mood === "push" ? 0.68 : 1));
    out += `<ellipse cx="${x}" cy="${y}" rx="14" ry="${ry}" fill="${ink}"/>`;
    if (ry > 8) out += `<circle cx="${x + 4.5 + look * 4}" cy="${y - 4}" r="4" fill="${c.text}"/>`;
    if (mood === "push") out += polyline([[x - side * 15, y - 14], [x + side * 17, y - 24]], ink, 7);
    if (mood === "worried") out += polyline([[x - side * 11, y - 29], [x + side * 13, y - 23]], ink, 6);
  }
  const m = y + 27;
  const x = 200 + look * 9;
  if (mood === "joy") out += `<path d="M${x - 15} ${m - 2} Q${x} ${m + 30} ${x + 15} ${m - 2} Z" fill="${ink}"/>`;
  else if (mood === "push") out += rect(x - 12, m - 1, 24, 7, 3, ink);
  else if (mood === "worried") out += `<path d="M${x - 10} ${m + 7} Q${x} ${m - 3} ${x + 10} ${m + 7}" fill="none" stroke="${ink}" stroke-width="5" stroke-linecap="round"/>`;
  else out += `<path d="M${x - 11} ${m} Q${x} ${m + 11} ${x + 11} ${m}" fill="none" stroke="${ink}" stroke-width="5" stroke-linecap="round"/>`;
  return out;
}

function barbell(y: number, { plates }: Pose): string {
  if (!plates) return "";
  let out = rect(-22, y - 5, 444, 10, 5, c.text);
  const plate = (side: number, at: number, w: number, h: number, arrival: number, fill: string) =>
    arrival <= 0 ? "" : rect(200 + side * mix(at + 260, at, arrival) - w / 2, y - h / 2, w, h, 7, fill, Math.min(1, arrival * 3));
  for (const side of [-1, 1]) {
    out += plate(side, 166, 19, 96, plates.heavy, IRON);
    out += plate(side, 188, 18, 78, plates.light, LIMB);
    out += plate(side, 209, 16, 60, plates.record, c.pr);
  }
  return out;
}

/** The mountain, drawn in a 400×360 box standing on y = 352. */
export function mascot(pose: Pose): string {
  const { squat = 0, lift = 0, shrug = 0, jump = 0, headband = 0 } = pose;
  const q = squat * 34;
  const barY = mix(306, 38 + q * 0.6, lift);
  let out = legs(q) + body(q);
  if (headband > 0) {
    const y = 160 + q;
    const w = 47;
    out += group(
      `translate(0 ${(1 - headband) * -120})`,
      `<path d="M${200 - w} ${y} H${200 + w} L${200 + w + 10} ${y + 19} H${200 - w - 10} Z" fill="${c.pr}"/>` +
        polyline([[254, y + 10], [284, y - 6 + jump * 0.12]], c.pr, 9) +
        polyline([[254, y + 10], [287, y + 14 + jump * 0.1]], c.pr, 9),
      Math.min(1, headband * 2),
    );
  }
  out += face(212 + q, pose);
  let hands = "";
  for (const s of [-1, 1]) {
    const elbow = [mix(mix(118, 142, lift), 132, shrug), mix(mix(262 + q * 0.4, 150 + q, lift), 262, shrug)];
    const hand = [mix(120, 172, shrug), mix(barY, 222, shrug)];
    out += polyline([[200 + s * 82, 232 + q], [200 + s * elbow[0]!, elbow[1]!], [200 + s * hand[0]!, hand[1]!]], LIMB, 18);
    hands += `<circle cx="${200 + s * hand[0]!}" cy="${hand[1]}" r="14" fill="${LIMB}"/>`;
  }
  out += barbell(barY, pose) + hands;
  const shadow = `<ellipse cx="200" cy="353" rx="${Math.max(50, 125 - jump * 0.5)}" ry="8" fill="#000" opacity=".28"/>`;
  return shadow + group(`translate(0 ${-jump})`, out);
}
