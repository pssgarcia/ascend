import { palettes } from "@ascend/brand";
import type { Cue } from "../audio.ts";
import { asset } from "../asset.ts";
import { BODY, mascot, type Pose } from "../mascot.ts";
import { HEIGHT, WIDTH, clamp, during, easeIn, easeOut, group, mix, overshoot, polyline, rect, text, words } from "../svg.ts";

/** Length of the "what to do today" scene; the scenes after it are timed as if it were not there. */
const PLAN = 5;
export const duration = 22 + PLAN;

const c = palettes.dark;
const MID = WIDTH / 2;
/** Places the mascot's 400-wide box, feet at `ground`. */
const stand = (body: string, scale: number, ground: number, x = MID, turn = 0) =>
  group(`translate(${x} ${ground}) rotate(${turn}) scale(${scale}) translate(-200 -352)`, body);
const fill = (color: string) => rect(0, 0, WIDTH, HEIGHT, 0, color);
const blinkAt = (t: number, ...times: number[]) => (times.some((x) => t > x && t < x + 0.11) ? 1 : 0);
const headline = (color: string, size = 104) => ({ size, color });

const REPS = ["6", "11", "7", "9", "12", "8", "10", "5", "9", "7", "10", "8", "?"];
const REEL_STOP = 1.9;
const reelPosition = (t: number) => (REPS.length - 1) * easeOut(t / REEL_STOP);

/** 0 to 3 s: the question, the load is easy, the reps roll and stop on "?". */
function question(t: number): string {
  const at = reelPosition(t);
  let reel = "";
  REPS.forEach((reps, i) => {
    const d = i - at;
    if (Math.abs(d) > 3.4) return;
    const near = clamp(1 - Math.abs(d));
    const pulse = i === REPS.length - 1 && t > REEL_STOP ? 1 + 0.14 * Math.sin((t - REEL_STOP) * 12) * Math.exp(-(t - REEL_STOP) * 3) : 1;
    reel += group(`translate(870 ${1130 + d * 205}) scale(${pulse})`, text(0, 60, reps, { size: mix(120, 190, near), color: c.accentInk, opacity: mix(0.24, 1, near) * clamp(3.4 - Math.abs(d)) }));
  });
  return (
    fill(c.accent) +
    reel +
    text(745, 1190, "80 kg ×", { size: 170, color: c.accentInk, anchor: "end" }) +
    rect(0, 0, WIDTH, 700, 0, c.accent) +
    words(t, 430, "Quantas reps você fez", -0.25, 3, headline(c.accentInk, 90)) +
    words(t, 550, "no último supino?", 0, 3, headline(c.accentInk, 90))
  );
}

/** 2.7 to 5.5 s: the green screen shrinks into the mountain, who does not remember either. */
function forgot(t: number): string {
  const shrink = easeOut((t - 2.7) / 0.75);
  if (shrink < 1 && t < 3.2) {
    const k = mix(17, 1.95, shrink);
    return (t < 2.95 ? question(t) : "") + (t < 2.95 ? "" : fill(c.bg)) + group(`translate(${MID} ${mix(1000, 1102, shrink)}) scale(${k}) translate(-200 -225)`, BODY);
  }
  const look = -1 * during(t, 3.5, 3.7) + 2 * during(t, 4.05, 4.25) - during(t, 4.65, 4.85);
  const shrug = during(t, 3.15, 3.4) * (1 - during(t, 5.2, 5.5));
  const pose: Pose = { mood: t < 5.2 ? "worried" : "calm", look, shrug, blink: blinkAt(t, 3.4, 3.95, 4.9) };
  return fill(c.bg) + words(t, 480, "Não lembra?", 3.1, 5.4, headline(c.text, 124)) + stand(mascot(pose), 1.95, 1350);
}

const SETS = [6, 6.5, 7];

function setRow(y: number, reps: string, shown: number, done: number): string {
  if (shown <= 0) return "";
  return group(
    `translate(0 ${(1 - easeOut(shown)) * 60})`,
    rect(190, y, 700, 96, 26, c.surface) +
      text(240, y + 64, "80 kg", { size: 46, color: c.text, anchor: "start" }) +
      text(540, y + 64, `${reps} reps`, { size: 46, color: c.text }) +
      group(`translate(826 ${y + 48}) scale(${overshoot(done)})`, `<circle r="30" fill="${c.accent}"/>` + polyline([[-12, 1], [-3, 10], [13, -9]], c.accentInk, 7), done > 0 ? 1 : 0),
    clamp(shown * 2),
  );
}

/** 5.5 to 9 s: the app remembers; the last workout loads the bar. */
function remembers(t: number): string {
  const drop = Math.min(1, Math.pow(clamp((t - 5.5) / 0.35), 2));
  const heavy = easeIn((t - 5.75) / 0.25);
  const light = easeIn((t - 6.25) / 0.25);
  const impact = [6, 6.5].reduce((s, at) => s + (t > at ? Math.exp(-(t - at) * 12) : 0), 0);
  const pose: Pose = { mood: t > 7.3 ? "joy" : "calm", squat: impact * 0.3, blink: blinkAt(t, 5.9, 7.1), plates: { heavy, light, record: 0 } };
  const leave = easeIn((t - 8.75) / 0.25);
  const rows = SETS.map((at, i) => setRow(625 + i * 110, "8", (t - at + 0.15) / 0.3, (t - at - 0.25) / 0.25)).join("");
  // Until it lands, the bar falls by itself behind the hands.
  const falling = drop < 1 ? group(`translate(0 ${-(1 - drop) * 900})`, stand(rect(-22, 301, 444, 10, 5, c.text), 1.75, 1470)) : "";
  return (
    fill(c.bg) +
    words(t, 430, "O Ascend lembra.", 5.5, 9, headline(c.text, 116)) +
    group(`translate(0 ${-leave * 60})`, text(MID, 565, "Supino reto · último treino", { size: 42, color: c.muted, weight: 600, opacity: during(t, 5.8, 6.1) }) + rows, 1 - leave) +
    falling +
    stand(mascot(drop < 1 ? { ...pose, plates: undefined } : pose), 1.75, 1470)
  );
}

/** The app's own workout screen, 360 points wide (assets/workout.png; see the README). */
const SCREEN = { width: 360, height: 1290, href: asset("workout.png") };
const VIEW = { x: 60, y: 640, width: 960, height: 880 };
const SCALE = VIEW.width / SCREEN.width;

type Spot = { x: number; y: number; width: number; height: number };
/** Points of the screen the scene stops on. */
const RAISE: Spot = { x: 10, y: 373, width: 340, height: 122 };
const GOAL: Spot = { x: 10, y: 929, width: 340, height: 38 };
const NINES: Spot = { x: 218, y: 1043, width: 80, height: 180 };

/** 9 to 14 s: what to do today, on the real screen: time to go up on the squat, one more rep on the bench press. */
function plan(t: number): string {
  const wipe = easeOut((t - 9) / 0.5);
  const rise = easeOut((t - 9.45) / 0.5);
  const leave = easeIn((t - 13.75) / 0.25);
  const scroll = 165 + 97 * during(t, 9.8, 10.2) + 558 * during(t, 11.6, 12.05) + 85 * during(t, 12.9, 13.15);
  const spots: [Spot, number, number][] = [[RAISE, 10.25, 11.55], [GOAL, 12.05, 12.95], [NINES, 13.1, 14.2]];
  const image = `<image href="${SCREEN.href}" width="${SCREEN.width}" height="${SCREEN.height}"/>`;
  let focus = "";
  for (const [{ x, y, width, height }, from, to] of spots) {
    const on = clamp((t - from) / 0.15) * clamp((to - t) / 0.12);
    if (on <= 0) continue;
    const grow = mix(5, 0, easeOut((t - from) / 0.3));
    focus +=
      `<path fill-rule="evenodd" d="M0 0 H${SCREEN.width} V${SCREEN.height} H0 Z M${x} ${y} v${height} h${width} v${-height} Z" fill="${c.bg}" opacity="${on * 0.55}"/>` +
      `<rect x="${x - grow}" y="${y - grow}" width="${width + grow * 2}" height="${height + grow * 2}" rx="10" fill="none" stroke="${c.accent}" stroke-width="3" opacity="${on}"/>`;
  }
  return (
    (wipe < 1 ? remembers(8.999) : "") +
    `<circle cx="${MID}" cy="1380" r="${wipe * 1750}" fill="${c.accent}"/>` +
    words(t, 420, "E te diz", 9.15, 14, headline(c.accentInk, 116)) +
    words(t, 550, "o que fazer hoje.", 9.3, 14, headline(c.accentInk, 116)) +
    (rise <= 0
      ? ""
      : group(
          `translate(0 ${(1 - rise) * 1300 + leave * 1300})`,
          rect(VIEW.x - 14, VIEW.y - 14, VIEW.width + 28, VIEW.height + 28, 62, c.accentInk) +
            `<defs><clipPath id="screen"><rect x="${VIEW.x}" y="${VIEW.y}" width="${VIEW.width}" height="${VIEW.height}" rx="48"/></clipPath></defs>` +
            `<g clip-path="url(#screen)"><g transform="translate(${VIEW.x} ${VIEW.y - scroll * SCALE}) scale(${SCALE})">${image}${focus}</g></g>`,
        ))
  );
}

/** 9 to 12 s: the goal of the bench press, eight turning into nine. */
function goal(t: number): string {
  const roll = overshoot((t - 10.5) / 0.4);
  const rolled = clamp((t - 10.5) / 0.4);
  const y = 1075;
  const digit = (value: string, offset: number) => text(MID, y + offset, value, { size: 500, color: c.accentInk, opacity: clamp(1 - Math.abs(offset) / 420) });
  const out = easeIn((t - 11.75) / 0.25);
  return (
    fill(c.accent) +
    group(
      `translate(${MID} 960) scale(${1 + out * 0.5}) translate(${-MID} -960)`,
      words(t, 440, "No supino:", 9, 12.5, headline(c.accentInk, 92)) +
        words(t, 570, "só mais uma.", 9.2, 12.5, headline(c.accentInk, 124)) +
        (t > 9.7 ? group("translate(0 0)", digit("8", -430 * roll) + digit("9", 430 * (1 - roll)), during(t, 9.7, 9.95)) : "") +
        text(MID, 1180, "repetições com 80 kg", { size: 54, color: c.accentInk, opacity: during(t, 9.85, 10.15) }) +
        group(
          `translate(0 ${(1 - easeOut((t - 10.8) / 0.35)) * 60})`,
          rect(180, 1260, 720, 190, 48, c.accentInk) +
            text(MID, 1340, "Meta de hoje: 1 rep a mais", { size: 50, color: c.accent }) +
            text(MID, 1406, "que no último treino.", { size: 50, color: c.accent }),
          during(t, 10.8, 11.05),
        ),
      1 - out,
    ) +
    (rolled > 0 && rolled < 1 ? `<circle cx="${MID}" cy="895" r="${rolled * 520}" fill="none" stroke="${c.accentInk}" stroke-width="${(1 - rolled) * 26}" opacity=".5"/>` : "")
  );
}

/** 12 to 15 s: the ninth rep, close up. */
function effort(t: number): string {
  const sink = during(t, 12, 12.45);
  const push = Math.pow(clamp((t - 13) / 1.85), 1.5);
  const stuck = t > 13.4 && t < 14.4 ? 0.06 * Math.sin((t - 13.4) * Math.PI) : 0;
  const lift = clamp(easeIn(push) * 1.0 - stuck);
  const shake = t > 12.4 && t < 14.9 ? Math.sin(t * 83) * mix(3, 11, clamp((t - 12.4) / 2.2)) : 0;
  const pose: Pose = { mood: "push", squat: sink * (1 - during(t, 14.2, 14.85)), lift, plates: { heavy: 1, light: 1, record: 0 } };
  const zoom = mix(2.05, 1.95, during(t, 14.2, 14.9));
  let sweat = "";
  for (let i = 0; i < 6; i++) {
    const p = ((t - 12.6) * 1.5 + i / 6) % 1;
    if (t < 12.6) break;
    const side = i % 2 ? 1 : -1;
    sweat += `<circle cx="${MID + side * (190 + p * 230 + i * 9)}" cy="${980 - Math.sin(p * Math.PI) * 150 + i * 14}" r="${11 * (1 - p)}" fill="${c.info}"/>`;
  }
  return (
    fill(c.bg) +
    words(t, 440, "Oito você já fez.", 12.05, 13.5, headline(c.text, 104)) +
    words(t, 440, "Falta a nona.", 13.5, 15, headline(c.accent, 124)) +
    sweat +
    group(`translate(${shake} 0)`, stand(mascot(pose), zoom, 1430))
  );
}

/** 15 to 17.7 s: the record. The amber plate, the headband and the jump. */
function record(t: number): string {
  const burst = easeOut((t - 15) / 0.45);
  const settle = easeOut((t - 15.25) / 0.5);
  const plate = easeIn((t - 15.2) / 0.3);
  const hop = (from: number, height: number) => (t > from && t < from + 0.55 ? height * Math.sin((Math.PI * (t - from)) / 0.55) : 0);
  const jump = hop(15.55, 85) + hop(16.15, 50) + hop(16.7, 28);
  const pose: Pose = {
    mood: "joy",
    lift: 1,
    jump,
    squat: t > 15.5 && jump === 0 ? 0.15 : 0,
    headband: overshoot((t - 15.1) / 0.35),
    plates: { heavy: 1, light: 1, record: plate },
  };
  let rays = "";
  for (let i = 0; i < 14; i++) rays += `<path d="M0 0 L-90 -1700 L90 -1700 Z" transform="rotate(${(i * 360) / 14 + t * 14})" fill="${c.pr}" opacity=".16"/>`;
  let confetti = "";
  for (let i = 0; i < 22; i++) {
    const age = t - 15.5;
    if (age < 0) break;
    const angle = -Math.PI / 2 + ((i / 21) * 2 - 1) * 1.25;
    const speed = 1150 + ((i * 373) % 620);
    const x = MID + Math.cos(angle) * speed * age;
    const y = 1000 + Math.sin(angle) * speed * age + 1300 * age * age;
    if (y > HEIGHT + 40) continue; // resvg panics on shapes fully outside a clipped group
    confetti += group(`translate(${x} ${y}) rotate(${i * 40 + age * 380})`, rect(-9, -30, 18, 60, 7, [c.text, c.accent, c.pr][i % 3]!));
  }
  return (
    (burst < 1 ? effort(14.99) : "") +
    `<circle cx="${MID}" cy="960" r="${burst * 1300}" fill="${c.pr}"/>` +
    `<circle cx="${MID}" cy="960" r="${settle * 1300}" fill="${c.bg}"/>` +
    group(`translate(${MID} 1100)`, rays, settle) +
    confetti +
    group(`translate(${MID} 450) scale(${overshoot((t - 15.1) / 0.4)})`, text(0, 0, "Recorde.", { size: 200, color: settle > 0.3 ? c.pr : c.bg })) +
    words(t, 570, "80 kg × 9", 15.5, 19, headline(c.text, 84)) +
    stand(mascot(pose), 1.85, 1450)
  );
}

/** The brand mark (packages/brand/mark.svg) in a 100×100 box. */
const MARK =
  `<path d="M21 84 L50 17 L79 84" fill="none" stroke="${c.accent}" stroke-width="11.5" stroke-linecap="round" stroke-linejoin="round"/>` +
  rect(9, 60.5, 82, 5, 2.5, c.accent) + rect(7, 48, 9, 30, 3.5, c.accent) + rect(84, 48, 9, 30, 3.5, c.accent);

/** The mark over the mascot: same width, same feet, so one can turn into the other. */
const MARK_AS_MASCOT = group("translate(200 352) scale(3.36) translate(-50 -89.75)", MARK);

/** 17.5 to 22 s: the record closes, the mascot lands and becomes the logo. */
function signature(t: number): string {
  const close = easeIn((t - 17.5) / 0.4);
  const hop = t > 18 && t < 18.5 ? 90 * Math.sin((Math.PI * (t - 18)) / 0.5) : 0;
  const turn = during(t, 18.5, 18.72);
  const pop = t > 18.5 ? 1 + 0.12 * Math.sin((t - 18.5) * 14) * Math.exp(-(t - 18.5) * 6) : 1;
  const lifted = (from: number, body: string) => group(`translate(0 ${(1 - easeOut((t - from) / 0.45)) * 50})`, body, clamp((t - from) / 0.25));
  const pose: Pose = { mood: "joy", jump: hop, lift: 0.16 * during(t, 18.35, 18.6), plates: { heavy: 1, light: 1, record: 1 } };
  const ring = clamp((t - 18.5) / 0.5);
  const ending =
    fill(c.bg) +
    (ring > 0 && ring < 1 ? `<circle cx="${MID}" cy="665" r="${200 + ring * 420}" fill="none" stroke="${c.accent}" stroke-width="${(1 - ring) * 22}" opacity="${1 - ring}"/>` : "") +
    lifted(17.9, group("translate(0 0)", stand(mascot(pose), 2 * pop, 930), 1 - turn) + group("translate(0 0)", stand(MARK_AS_MASCOT, 2 * pop, 930), turn)) +
    lifted(18.7, text(MID, 1115, "Ascend", { size: 190, color: c.text })) +
    lifted(18.95, text(MID, 1205, "Progresso real, treino após treino.", { size: 52, color: c.muted, weight: 600 })) +
    lifted(19.5, text(MID, 1380, "Crie sua conta grátis", { size: 84, color: c.accent })) +
    lifted(19.7, text(MID, 1455, "link na bio", { size: 52, color: c.text, weight: 600 }));
  if (close >= 1) return ending;
  return `${fill(c.bg)}<defs><clipPath id="iris"><circle cx="${MID}" cy="960" r="${(1 - close) * 1150}"/></clipPath></defs><g clip-path="url(#iris)">${record(t)}</g>`;
}

export function frame(at: number): string {
  if (at < 2.7) return question(at);
  if (at < 5.5) return forgot(at);
  if (at < 9) return remembers(at);
  if (at < 9 + PLAN) return plan(at);
  const t = at - PLAN;
  if (t < 12) return goal(t);
  if (t < 15) return effort(t);
  if (t < 17.5) return record(t);
  return signature(t);
}

/** 120 bpm: a beat every half second, and every cut lands on one. */
function beat(): Cue[] {
  const cues: Cue[] = [];
  const playing = (at: number) => (at >= 5.5 && at < 12 + PLAN) || (at >= 15 + PLAN && at < 19.5 + PLAN);
  const roots = [1, 1, 1.189, 0.891];
  for (let i = 0; i < duration * 4; i++) {
    const at = i * 0.25;
    if (!playing(at)) continue;
    if (i % 2 === 0) cues.push({ at, sound: "kick", gain: 0.75 });
    else cues.push({ at, sound: "hat", gain: 0.3 }, { at, sound: "bass", gain: 0.4, pitch: roots[Math.floor(at / 2) % 4]! });
  }
  return cues;
}

/** One tick each time a number crosses the middle of the reel. */
function reelTicks(): Cue[] {
  const cues: Cue[] = [];
  for (let f = 1; f / 240 < REEL_STOP; f++) {
    if (Math.round(reelPosition(f / 240)) !== Math.round(reelPosition((f - 1) / 240))) cues.push({ at: f / 240, sound: "tick", gain: 0.5 });
  }
  return cues;
}

const story: Cue[] = [
  { at: 0, sound: "boom", gain: 0.6 },
  { at: 2.6, sound: "whoosh", gain: 0.8 },
  { at: 3.5, sound: "pop", gain: 0.3, pitch: 0.8 },
  { at: 4.05, sound: "pop", gain: 0.3 },
  { at: 4.65, sound: "pop", gain: 0.3, pitch: 0.7 },
  { at: 5.85, sound: "clank", gain: 0.3, pitch: 1.3 },
  { at: 6, sound: "clank", gain: 0.65 },
  { at: 6.5, sound: "clank", gain: 0.65, pitch: 1.12 },
  ...SETS.map((at, i) => ({ at: at + 0.25, sound: "pop" as const, gain: 0.4, pitch: 1 + i * 0.2 })),
  { at: 8.8, sound: "whoosh", gain: 0.8 },
  { at: 10.5, sound: "clank", gain: 0.5, pitch: 1.4 },
  { at: 12, sound: "boom", gain: 0.8 },
  ...[12.5, 13, 13.5, 14, 14.25, 14.5, 14.75].map((at) => ({ at, sound: "kick" as const, gain: 0.6 })),
  { at: 13, sound: "riser", gain: 0.9, length: 2 },
  { at: 15, sound: "boom", gain: 0.9 },
  { at: 15, sound: "chord", gain: 0.6 },
  { at: 15.5, sound: "clank", gain: 0.8, pitch: 1.2 },
  { at: 17.45, sound: "whoosh", gain: 0.8 },
  { at: 18, sound: "chord", gain: 0.45, pitch: 0.749 },
  { at: 18.5, sound: "clank", gain: 0.6 },
  { at: 19.5, sound: "boom", gain: 0.5 },
  { at: 19.5, sound: "chord", gain: 0.55 },
];

export const sounds: Cue[] = [
  ...reelTicks(),
  ...beat(),
  ...story.map((cue) => (cue.at < 9 ? cue : { ...cue, at: cue.at + PLAN })),
  { at: 9.45, sound: "whoosh", gain: 0.5 },
  { at: 10.25, sound: "clank", gain: 0.45, pitch: 1.2 },
  { at: 11.6, sound: "whoosh", gain: 0.4 },
  { at: 12.05, sound: "clank", gain: 0.45, pitch: 1.35 },
  { at: 13.1, sound: "pop", gain: 0.5 },
  { at: 13.7, sound: "whoosh", gain: 0.5 },
];
