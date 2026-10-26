// Exercise illustrations, drawn from code. A 2D stick figure is posed with joint angles; every exercise is a
// short list of key poses plus the equipment around it, interpolated over time. Everything here is original
// work for this project (no third-party artwork). Pure functions: the same output feeds the app's SVG renderer
// and the QA script that renders contact sheets.
//
// Coordinates: 100 x 100 box, y grows downwards, floor at y = FLOOR.
// Side view angles (degrees, absolute): 0 = pointing down, 90 = pointing right (the way the figure faces),
// 180 = up, 270 (or -90) = left. Front view limb angles: 0 = down, positive = away from the body's midline.

import { LOOKS_LIKE } from "./looksLike";

export const FLOOR = 90;

const L = { torso: 26, neck: 4, head: 5.5, upper: 13, fore: 12, hand: 3.5, thigh: 17, shin: 16, foot: 5.5 };

type Pt = [number, number];

export interface SidePose {
  view?: "side";
  hip: Pt;
  torso: number;
  head?: number;
  arm: [number, number];
  arm2?: [number, number];
  /** Arm angles are relative to the torso (added to torso - 180). */
  relArms?: boolean;
  wrist?: number;
  leg: [number, number];
  leg2?: [number, number];
  foot?: number;
  foot2?: number;
  /** Translate the posed figure so this joint lands on this point. */
  anchor?: { joint: JointName; at: Pt };
}

export interface FrontPose {
  view: "front";
  hip: Pt;
  /** 1 = upright; smaller = bent towards the viewer (foreshortened). */
  torsoScale?: number;
  shoulderLift?: number;
  armL: [number, number];
  armR: [number, number];
  legL: [number, number];
  legR: [number, number];
  /** Thigh foreshortening when seated (1 = standing). */
  thighScale?: number;
}

export type Pose = SidePose | FrontPose;
type JointName = "hip" | "shoulder" | "head" | "elbow" | "hand" | "knee" | "ankle" | "toe" | "elbow2" | "hand2" | "knee2" | "ankle2" | "toe2";
export type Joints = Record<JointName, Pt> & { neck: Pt; mid: Pt; tip: Pt; tip2: Pt; view: "side" | "front"; shoulderL?: Pt; shoulderR?: Pt; hipL?: Pt; hipR?: Pt };

export type Tone =
  | "body"
  | "far"
  | "shorts"
  | "shortsFar"
  | "crease"
  | "hl"
  | "hlFar"
  | "hlSoft"
  | "hlSoftFar"
  | "shadow"
  | "prop"
  | "propSoft"
  | "floor"
  | "accent";
export type Shape =
  | { t: "line"; a: Pt; b: Pt; w: number; tone: Tone }
  | { t: "circle"; c: Pt; r: number; tone: Tone; fill?: boolean; w?: number }
  | { t: "poly"; pts: Pt[]; tone: Tone; fill?: boolean; w?: number }
  /** Body segment: a capsule from a (radius ra) to b (radius rb), shaded across its width. */
  | { t: "limb"; a: Pt; b: Pt; ra: number; rb: number; tone: Tone }
  /** Shaded sphere (head, joints, hands). */
  | { t: "ball"; c: Pt; r: number; tone: Tone }
  /** Glowing muscle (or a soft shadow): an ellipse rotated by rot degrees. */
  | { t: "muscle"; c: Pt; rx: number; ry: number; rot: number; tone: Tone }
  /** Filled outline (front-view torso); shaded along axis. pts are the outline's control points. */
  | { t: "path"; d: string; pts: Pt[]; axis: [Pt, Pt]; tone: Tone };

export interface FigureSpec {
  frames: Pose[];
  /** "pingpong" eases back and forth between first and last frame; "cycle" loops through all frames. */
  mode?: "pingpong" | "cycle";
  /** Milliseconds for one full repetition. */
  duration?: number;
  props?: (j: Joints, t: number) => Shape[];
  floor?: boolean;
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

const rad = (d: number) => (d * Math.PI) / 180;
const v = (deg: number, len: number): Pt => [Math.sin(rad(deg)) * len, Math.cos(rad(deg)) * len];
const add = (p: Pt, q: Pt): Pt => [p[0] + q[0], p[1] + q[1]];
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerpPt = (a: Pt, b: Pt, t: number): Pt => [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];

function sideJoints(p: SidePose): Joints {
  const off = p.relArms ? p.torso - 180 : 0;
  const arm: [number, number] = [p.arm[0] + off, p.arm[1] + off];
  const arm2: [number, number] = p.arm2 ? [p.arm2[0] + off, p.arm2[1] + off] : arm;
  const leg2 = p.leg2 ?? p.leg;
  const hip = p.hip;
  const mid = add(hip, v(p.torso, L.torso / 2));
  const shoulder = add(hip, v(p.torso, L.torso));
  const neck = add(shoulder, v(p.torso + (p.head ?? 0), L.neck));
  const head = add(neck, v(p.torso + (p.head ?? 0), L.head));
  const elbow = add(shoulder, v(arm[0], L.upper));
  const hand = add(elbow, v(arm[1], L.fore));
  const tip = add(hand, v(p.wrist ?? arm[1], L.hand));
  const elbow2 = add(shoulder, v(arm2[0], L.upper));
  const hand2 = add(elbow2, v(arm2[1], L.fore));
  const tip2 = add(hand2, v(arm2[1], L.hand));
  const knee = add(hip, v(p.leg[0], L.thigh));
  const ankle = add(knee, v(p.leg[1], L.shin));
  const toe = add(ankle, v(p.foot ?? 90, L.foot));
  const knee2 = add(hip, v(leg2[0], L.thigh));
  const ankle2 = add(knee2, v(leg2[1], L.shin));
  const toe2 = add(ankle2, v(p.foot2 ?? p.foot ?? 90, L.foot));
  const j = { view: "side" as const, hip, mid, shoulder, neck, head, elbow, hand, tip, elbow2, hand2, tip2, knee, ankle, toe, knee2, ankle2, toe2 };
  if (!p.anchor) return j;
  const d: Pt = [p.anchor.at[0] - j[p.anchor.joint][0], p.anchor.at[1] - j[p.anchor.joint][1]];
  for (const k of Object.keys(j) as Array<keyof typeof j>) if (k !== "view") (j as Record<string, unknown>)[k] = add(j[k] as Pt, d);
  return j;
}

function frontJoints(p: FrontPose): Joints {
  const ts = p.torsoScale ?? 1;
  const hip = p.hip;
  const lift = p.shoulderLift ?? 0;
  const shoulder: Pt = [hip[0], hip[1] - L.torso * ts - lift];
  const mid: Pt = [hip[0], hip[1] - (L.torso * ts) / 2];
  const neck: Pt = [hip[0], shoulder[1] - L.neck + lift * 0.6];
  const head: Pt = [hip[0], neck[1] - L.head];
  const sL: Pt = [hip[0] - 8.5, shoulder[1]];
  const sR: Pt = [hip[0] + 8.5, shoulder[1]];
  const hL: Pt = [hip[0] - 5, hip[1]];
  const hR: Pt = [hip[0] + 5, hip[1]];
  const fv = (side: -1 | 1, deg: number, len: number): Pt => [side * Math.sin(rad(deg)) * len, Math.cos(rad(deg)) * len];
  const elbow = add(sL, fv(-1, p.armL[0], L.upper));
  const hand = add(elbow, fv(-1, p.armL[1], L.fore));
  const elbow2 = add(sR, fv(1, p.armR[0], L.upper));
  const hand2 = add(elbow2, fv(1, p.armR[1], L.fore));
  const ths = p.thighScale ?? 1;
  const knee = add(hL, fv(-1, p.legL[0], L.thigh * ths));
  const ankle = add(knee, fv(-1, p.legL[1], L.shin));
  const knee2 = add(hR, fv(1, p.legR[0], L.thigh * ths));
  const ankle2 = add(knee2, fv(1, p.legR[1], L.shin));
  return {
    view: "front",
    hip,
    mid,
    shoulder,
    neck,
    head,
    elbow,
    hand,
    tip: add(hand, fv(-1, p.armL[1], L.hand)),
    elbow2,
    hand2,
    tip2: add(hand2, fv(1, p.armR[1], L.hand)),
    knee,
    ankle,
    toe: add(ankle, [-4, 0]),
    knee2,
    ankle2,
    toe2: add(ankle2, [4, 0]),
    shoulderL: sL,
    shoulderR: sR,
    hipL: hL,
    hipR: hR,
  };
}

export const joints = (p: Pose): Joints => (p.view === "front" ? frontJoints(p) : sideJoints(p as SidePose));

function lerpPose(a: Pose, b: Pose, t: number): Pose {
  const pair = (x: [number, number], y: [number, number]): [number, number] => [lerp(x[0], y[0], t), lerp(x[1], y[1], t)];
  if (a.view === "front" && b.view === "front") {
    return {
      view: "front",
      hip: lerpPt(a.hip, b.hip, t),
      torsoScale: lerp(a.torsoScale ?? 1, b.torsoScale ?? 1, t),
      shoulderLift: lerp(a.shoulderLift ?? 0, b.shoulderLift ?? 0, t),
      thighScale: lerp(a.thighScale ?? 1, b.thighScale ?? 1, t),
      armL: pair(a.armL, b.armL),
      armR: pair(a.armR, b.armR),
      legL: pair(a.legL, b.legL),
      legR: pair(a.legR, b.legR),
    };
  }
  const s = a as SidePose;
  const e = b as SidePose;
  return {
    hip: lerpPt(s.hip, e.hip, t),
    torso: lerp(s.torso, e.torso, t),
    head: lerp(s.head ?? 0, e.head ?? 0, t),
    arm: pair(s.arm, e.arm),
    arm2: pair(s.arm2 ?? s.arm, e.arm2 ?? e.arm),
    relArms: s.relArms,
    wrist: s.wrist !== undefined || e.wrist !== undefined ? lerp(s.wrist ?? s.arm[1], e.wrist ?? e.arm[1], t) : undefined,
    leg: pair(s.leg, e.leg),
    leg2: pair(s.leg2 ?? s.leg, e.leg2 ?? e.leg),
    foot: lerp(s.foot ?? 90, e.foot ?? 90, t),
    foot2: lerp(s.foot2 ?? s.foot ?? 90, e.foot2 ?? e.foot ?? 90, t),
    anchor: s.anchor && e.anchor ? { joint: s.anchor.joint, at: lerpPt(s.anchor.at, e.anchor.at, t) } : s.anchor ?? e.anchor,
  };
}

const ease = (t: number) => 0.5 - Math.cos(Math.PI * t) / 2;

/** Pose at phase `t` in [0, 1) of one repetition. */
export function poseAt(spec: FigureSpec, t: number): Pose {
  const f = spec.frames;
  if (f.length === 1) return f[0]!;
  if ((spec.mode ?? "pingpong") === "pingpong") {
    // out (0 -> 0.5), back (0.5 -> 1); hold briefly at both ends
    const u = t < 0.5 ? t * 2 : 2 - t * 2;
    const held = Math.min(1, Math.max(0, (u - 0.08) / 0.84));
    const k = ease(held) * (f.length - 1);
    const i = Math.min(f.length - 2, Math.floor(k));
    return lerpPose(f[i]!, f[i + 1]!, k - i);
  }
  const k = (t % 1) * f.length;
  const i = Math.floor(k);
  return lerpPose(f[i]!, f[(i + 1) % f.length]!, ease(k - i));
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

// The figure is a shaded mannequin: every body segment is a tapered capsule ("limb") that the renderer fills
// with a gradient across its width, joints and the head are shaded spheres ("ball"), and the trained muscle
// is a glowing ellipse ("muscle") laid on the segment it belongs to.

/** Capsule radii at each end of a segment (side view). */
const R = {
  torso: [4.7, 5.5],
  neck: [2.1, 1.9],
  upper: [2.8, 2.2],
  fore: [2.3, 1.6],
  thigh: [4.2, 2.9],
  shin: [2.9, 1.8],
  foot: [1.5, 1.1],
  hand: 1.8,
  deltoid: 3,
} as const;

const unit = (a: Pt, b: Pt): Pt => {
  const d = [b[0] - a[0], b[1] - a[1]];
  const n = Math.hypot(d[0]!, d[1]!) || 1;
  return [d[0]! / n, d[1]! / n];
};
const angleOf = (a: Pt, b: Pt) => (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;

type MuscleSpot = { c: Pt; rx: number; ry: number; rot: number };

/**
 * A spot on segment a -> b: `f` along it, `off` towards the front (+) or back (-) of the body.
 * In the side view the figure faces right, so the front of a limb is its direction turned clockwise;
 * the torso runs hip -> shoulder (upwards), which flips that.
 */
function spot(a: Pt, b: Pt, f: number, off: number, rx: number, ry: number, torso = false): MuscleSpot {
  const d = unit(a, b);
  const front: Pt = torso ? [-d[1], d[0]] : [d[1], -d[0]];
  const c = add(lerpPt(a, b, f), [front[0] * off, front[1] * off]);
  return { c, rx, ry, rot: angleOf(a, b) };
}

function sideMuscles(j: Joints, muscle: string, far: boolean): MuscleSpot[] {
  const elbow = far ? j.elbow2 : j.elbow;
  const hand = far ? j.hand2 : j.hand;
  const knee = far ? j.knee2 : j.knee;
  const ankle = far ? j.ankle2 : j.ankle;
  const torsoOnly = (s: MuscleSpot[]) => (far ? [] : s);
  switch (muscle) {
    case "chest":
      return torsoOnly([spot(j.hip, j.shoulder, 0.8, 3.4, 3.8, 2.6, true)]);
    case "abdominals":
      return torsoOnly([spot(j.hip, j.shoulder, 0.38, 3.3, 5, 1.9, true)]);
    case "lats":
      return torsoOnly([spot(j.hip, j.shoulder, 0.62, -2.2, 5.4, 2.8, true)]);
    case "upper_back":
      return torsoOnly([spot(j.hip, j.shoulder, 0.8, -3.4, 4.2, 2.5, true)]);
    case "lower_back":
      return torsoOnly([spot(j.hip, j.shoulder, 0.26, -3.4, 3.6, 1.8, true)]);
    case "traps":
    case "neck":
      return torsoOnly([spot(j.shoulder, j.neck, 0.1, -2.2, 2.8, 2, true)]);
    case "shoulders":
      return [spot(j.shoulder, elbow, 0.12, 0, 3.6, 3.1)];
    case "biceps":
      return [spot(j.shoulder, elbow, 0.55, 1.1, 4.2, 1.9)];
    case "triceps":
      return [spot(j.shoulder, elbow, 0.5, -1.1, 4.4, 1.9)];
    case "forearms":
      return [spot(elbow, hand, 0.32, 0.3, 3.8, 1.9)];
    case "quadriceps":
    case "cardio":
      return [spot(j.hip, knee, 0.55, 1.3, 6.6, 2.7)];
    case "hamstrings":
      return [spot(j.hip, knee, 0.55, -1.4, 6.2, 2.3)];
    case "glutes":
      return far ? [] : [spot(j.hip, knee, 0.08, -2.8, 3.9, 3.4)];
    case "abductors":
      return far ? [] : [spot(j.hip, knee, 0.2, 0.2, 4.4, 2.8)];
    case "adductors":
      return [spot(j.hip, knee, 0.38, -0.4, 4.6, 2)];
    case "calves":
      return [spot(knee, ankle, 0.3, -1.1, 4.2, 1.9)];
    case "full_body":
      return [...sideMuscles(j, "quadriceps", far), ...sideMuscles(j, "chest", far), ...sideMuscles(j, "glutes", far)];
    default:
      return [];
  }
}

function frontMuscles(j: Joints, muscle: string): MuscleSpot[] {
  const x = j.hip[0];
  const sy = j.shoulder[1];
  const torsoH = j.hip[1] - sy;
  const both = (f: (shoulder: Pt, elbow: Pt, hand: Pt, hipP: Pt, knee: Pt, ankle: Pt) => MuscleSpot): MuscleSpot[] => [
    f(j.shoulderL!, j.elbow, j.hand, j.hipL!, j.knee, j.ankle),
    f(j.shoulderR!, j.elbow2, j.hand2, j.hipR!, j.knee2, j.ankle2),
  ];
  const pair = (dx: number, y: number, rx: number, ry: number, rot = 0): MuscleSpot[] => [
    { c: [x - dx, y], rx, ry, rot: -rot },
    { c: [x + dx, y], rx, ry, rot },
  ];
  switch (muscle) {
    case "chest":
      return pair(4.2, sy + torsoH * 0.2, 4.2, 3, 8);
    case "abdominals":
      return [{ c: [x, sy + torsoH * 0.62], rx: 3.4, ry: torsoH * 0.26, rot: 0 }];
    case "lats":
      return pair(7.2, sy + torsoH * 0.36, 2.2, torsoH * 0.22, -10);
    case "upper_back":
    case "traps":
    case "neck":
      return pair(4.2, sy - 0.6, 3.4, 1.6, -18);
    case "lower_back":
      return pair(5.6, sy + torsoH * 0.78, 1.8, 3.4);
    case "shoulders":
      return both((s, e) => spot(s, e, 0.1, 0, 3.6, 3.3));
    case "biceps":
    case "triceps":
      return both((s, e) => spot(s, e, 0.52, 0, 4.2, 2));
    case "forearms":
      return both((_s, e, h) => spot(e, h, 0.32, 0, 3.8, 1.9));
    case "quadriceps":
    case "hamstrings":
    case "cardio":
      return both((_s, _e, _h, p, k) => spot(p, k, 0.55, 0, 6.4, 2.9));
    case "glutes":
      return both((_s, _e, _h, p, k) => spot(p, k, 0.05, 0, 3.6, 3.4));
    case "abductors":
      return [spot(j.hipL!, j.knee, 0.22, -1.6, 4.2, 2), spot(j.hipR!, j.knee2, 0.22, 1.6, 4.2, 2)];
    case "adductors":
      return [spot(j.hipL!, j.knee, 0.35, 1.6, 4.6, 1.9), spot(j.hipR!, j.knee2, 0.35, -1.6, 4.6, 1.9)];
    case "calves":
      return both((_s, _e, _h, _p, k, a) => spot(k, a, 0.3, 0, 4.2, 2));
    case "full_body":
      return [...frontMuscles(j, "chest"), ...frontMuscles(j, "quadriceps"), ...frontMuscles(j, "shoulders")];
    default:
      return [];
  }
}

/** Smooth closed outline through `pts` (Catmull-Rom turned into cubic Béziers). */
function smoothPath(pts: Pt[]): string {
  const n = pts.length;
  const f = (p: Pt) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`;
  let d = `M${f(pts[0]!)}`;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n]!;
    const p1 = pts[i]!;
    const p2 = pts[(i + 1) % n]!;
    const p3 = pts[(i + 2) % n]!;
    const c1: Pt = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2: Pt = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${f(c1)} ${f(c2)} ${f(p2)}`;
  }
  return `${d}Z`;
}

function body(j: Joints, muscles: Array<{ muscle: string; tone: "hl" | "hlSoft" }>): Shape[] {
  const s: Shape[] = [];
  const limb = (a: Pt, b: Pt, r: readonly [number, number], tone: Tone) => s.push({ t: "limb", a, b, ra: r[0], rb: r[1], tone });
  const ball = (c: Pt, r: number, tone: Tone) => s.push({ t: "ball", c, r, tone });
  const glow = (spots: MuscleSpot[], tone: Tone) => {
    for (const m of spots) s.push({ t: "muscle", ...m, tone });
  };
  const hlTone = (base: "hl" | "hlSoft", far: boolean): Tone => (far ? (base === "hl" ? "hlFar" : "hlSoftFar") : base);

  if (j.view === "front") {
    const sL = j.shoulderL!;
    const sR = j.shoulderR!;
    const x = j.hip[0];
    const sy = j.shoulder[1];
    const h = j.hip[1] - sy;
    // legs (shorts over the upper thigh), then the torso over them, then arms
    for (const [hp, k, a, toe] of [[j.hipL!, j.knee, j.ankle, j.toe], [j.hipR!, j.knee2, j.ankle2, j.toe2]] as const) {
      limb(hp, k, [4.4, 3], "body");
      limb(k, a, R.shin, "body");
      limb(a, toe, R.foot, "body");
      limb(hp, lerpPt(hp, k, 0.42), [4.9, 4.3], "shorts");
    }
    const outline: Pt[] = [
      [x - 2.6, sy - 3.2],
      [sL[0] - 1.5, sy - 0.6],
      [sL[0] - 0.8, sy + h * 0.32],
      [x - 6, sy + h * 0.68],
      [x - 6.6, j.hip[1] + 1],
      [x + 6.6, j.hip[1] + 1],
      [x + 6, sy + h * 0.68],
      [sR[0] + 0.8, sy + h * 0.32],
      [sR[0] + 1.5, sy - 0.6],
      [x + 2.6, sy - 3.2],
    ];
    s.push({ t: "path", d: smoothPath(outline), pts: outline, axis: [[sL[0] - 2, sy], [sR[0] + 2, sy]], tone: "body" });
    const pelvis: Pt[] = [[x - 6.6, j.hip[1] - 3], [x + 6.6, j.hip[1] - 3], [x + 6.2, j.hip[1] + 3.6], [x, j.hip[1] + 5], [x - 6.2, j.hip[1] + 3.6]];
    s.push({ t: "path", d: smoothPath(pelvis), pts: pelvis, axis: [[x - 7, j.hip[1]], [x + 7, j.hip[1]]], tone: "shorts" });
    // light anatomy: sternum, pec line, navel
    s.push({ t: "line", a: [x, sy + 1.5], b: [x, sy + h * 0.5], w: 0.5, tone: "crease" });
    s.push({ t: "poly", pts: [[x - 7.4, sy + h * 0.3], [x - 2.5, sy + h * 0.36], [x, sy + h * 0.32], [x + 2.5, sy + h * 0.36], [x + 7.4, sy + h * 0.3]], tone: "crease", w: 0.5 });
    limb(j.neck, [x, sy - 1], R.neck, "body");
    for (const [sh, e, hd, tp] of [[sL, j.elbow, j.hand, j.tip], [sR, j.elbow2, j.hand2, j.tip2]] as const) {
      limb(sh, e, R.upper, "body");
      limb(e, hd, R.fore, "body");
      ball(lerpPt(hd, tp, 0.4), R.hand, "body");
      ball(sh, R.deltoid + 0.4, "body");
    }
    ball(j.head, L.head, "body");
    for (const m of muscles) glow(frontMuscles(j, m.muscle), m.tone);
    return s;
  }

  // far side first, darker
  limb(j.hip, j.knee2, R.thigh, "far");
  limb(j.knee2, j.ankle2, R.shin, "far");
  limb(j.ankle2, j.toe2, R.foot, "far");
  limb(j.hip, lerpPt(j.hip, j.knee2, 0.45), [4.5, 3.9], "shortsFar");
  limb(j.shoulder, j.elbow2, R.upper, "far");
  limb(j.elbow2, j.hand2, R.fore, "far");
  ball(lerpPt(j.hand2, j.tip2, 0.4), R.hand, "far");
  for (const m of muscles) glow(sideMuscles(j, m.muscle, true), hlTone(m.tone, true));
  // torso, neck, head
  limb(j.hip, j.shoulder, R.torso, "body");
  // rib cage / chest: a fuller segment towards the front of the upper torso
  const chest = spot(j.hip, j.shoulder, 0.5, 0.9, 0, 0, true).c;
  const chestTop = spot(j.hip, j.shoulder, 0.84, 0.9, 0, 0, true).c;
  limb(chest, chestTop, [4.6, 4.5], "body");
  limb(j.shoulder, j.neck, R.neck, "body");
  ball(j.head, L.head, "body");
  ball(j.hip, 5, "shorts");
  // near leg, near arm
  limb(j.hip, j.knee, R.thigh, "body");
  limb(j.knee, j.ankle, R.shin, "body");
  limb(j.ankle, j.toe, R.foot, "body");
  limb(j.hip, lerpPt(j.hip, j.knee, 0.48), [4.9, 4.2], "shorts");
  ball(j.shoulder, R.deltoid, "body");
  limb(j.shoulder, j.elbow, R.upper, "body");
  limb(j.elbow, j.hand, R.fore, "body");
  ball(lerpPt(j.hand, j.tip, 0.4), R.hand, "body");
  for (const m of muscles) glow(sideMuscles(j, m.muscle, false), hlTone(m.tone, false));
  return s;
}

/** Shapes for one exercise at phase t, back to front. Secondary muscles glow softer than the primary one. */
export function draw(spec: FigureSpec, t: number, primaryMuscle: string, secondaryMuscles: readonly string[] = []): Shape[] {
  const j = joints(poseAt(spec, t));
  const muscles = [
    ...secondaryMuscles.filter((m) => m !== primaryMuscle).map((muscle) => ({ muscle, tone: "hlSoft" as const })),
    { muscle: primaryMuscle, tone: "hl" as const },
  ];
  const out: Shape[] = [];
  if (spec.floor !== false) {
    const feet = (j.ankle[0] + j.ankle2[0] + j.hip[0]) / 3;
    out.push({ t: "line", a: [2, FLOOR + 2.5], b: [98, FLOOR + 2.5], w: 1, tone: "floor" });
    out.push({ t: "muscle", c: [feet, FLOOR + 2], rx: 22, ry: 2.6, rot: 0, tone: "shadow" });
  }
  const props = spec.props?.(j, t) ?? [];
  // props marked "propSoft" sit behind the body (benches, machines); others in front (weights, cables)
  out.push(...props.filter((p) => p.tone === "propSoft"));
  out.push(...body(j, muscles));
  out.push(...props.filter((p) => p.tone !== "propSoft"));
  return out;
}

// ---------------------------------------------------------------------------
// Equipment
// ---------------------------------------------------------------------------

const P = {
  plate: (c: Pt, r = 6.5): Shape[] => [
    { t: "circle", c, r, tone: "prop", fill: true },
    { t: "circle", c, r: 1.6, tone: "propSoft", fill: true },
  ],
  dumbbell: (c: Pt, vertical = false): Shape[] =>
    vertical
      ? [
          { t: "line", a: [c[0], c[1] - 4.5], b: [c[0], c[1] + 4.5], w: 1.8, tone: "prop" },
          { t: "line", a: [c[0] - 2.4, c[1] - 4.5], b: [c[0] + 2.4, c[1] - 4.5], w: 3, tone: "prop" },
          { t: "line", a: [c[0] - 2.4, c[1] + 4.5], b: [c[0] + 2.4, c[1] + 4.5], w: 3, tone: "prop" },
        ]
      : [
          { t: "circle", c, r: 3.6, tone: "prop", fill: true },
          { t: "circle", c, r: 1, tone: "propSoft", fill: true },
        ],
  kettlebell: (hand: Pt): Shape[] => [
    { t: "circle", c: [hand[0], hand[1] + 5.5], r: 4.4, tone: "prop", fill: true },
    { t: "line", a: [hand[0] - 2, hand[1] + 1.5], b: [hand[0] + 2, hand[1] + 1.5], w: 1.6, tone: "prop" },
  ],
  bar: (a: Pt, b: Pt): Shape[] => [{ t: "line", a, b, w: 2, tone: "prop" }],
  cable: (hand: Pt, anchor: Pt): Shape[] => [
    { t: "line", a: hand, b: anchor, w: 0.9, tone: "accent" },
    { t: "circle", c: anchor, r: 2.2, tone: "prop", fill: true },
    { t: "circle", c: hand, r: 1.6, tone: "prop", fill: true },
  ],
  bench: (x1: number, x2: number, top: number, legs = true): Shape[] => [
    { t: "poly", pts: [[x1, top], [x2, top], [x2, top + 4], [x1, top + 4]], tone: "propSoft", fill: true },
    ...(legs
      ? ([
          { t: "line", a: [x1 + 4, top + 4], b: [x1 + 4, FLOOR + 2], w: 2.4, tone: "propSoft" },
          { t: "line", a: [x2 - 4, top + 4], b: [x2 - 4, FLOOR + 2], w: 2.4, tone: "propSoft" },
        ] as Shape[])
      : []),
  ],
  pad: (a: Pt, b: Pt, w = 6): Shape[] => [{ t: "line", a, b, w, tone: "propSoft" }],
  post: (x: number, top: number): Shape[] => [{ t: "line", a: [x, top], b: [x, FLOOR + 2], w: 2.4, tone: "propSoft" }],
  pullBar: (c: Pt): Shape[] => [
    { t: "line", a: [c[0] - 14, c[1]], b: [c[0] + 14, c[1]], w: 2.2, tone: "prop" },
    { t: "line", a: [c[0] - 14, c[1]], b: [c[0] - 14, FLOOR + 2], w: 2.4, tone: "propSoft" },
  ],
};

// ---------------------------------------------------------------------------
// Pose helpers
// ---------------------------------------------------------------------------

const GROUND: Pt = [50, FLOOR - 1.5];
const stand = (o: Partial<SidePose> = {}): SidePose => ({ hip: [50, 56], torso: 180, arm: [4, 2], leg: [0, 0], leg2: [0, 0], anchor: { joint: "ankle", at: GROUND }, ...o });
const seated = (o: Partial<SidePose> = {}): SidePose => ({ hip: [44, 66], torso: 180, arm: [4, 2], leg: [90, 0], foot: 90, ...o });
const supine = (o: Partial<SidePose> = {}): SidePose => ({ hip: [60, 62], torso: 270, head: 0, arm: [90, 180], leg: [62, 0], leg2: [62, 0], foot: 90, ...o });
const frontStand = (o: Partial<FrontPose> = {}): FrontPose => ({ view: "front", hip: [50, 56], armL: [8, 4], armR: [8, 4], legL: [3, 0], legR: [3, 0], ...o });

const bothHands = (j: Joints, f: (p: Pt) => Shape[]) => [...f(j.hand2), ...f(j.hand)];
const runCycle = (o: Partial<SidePose>): SidePose[] => [
  stand({ torso: 172, arm: [-35, 60], arm2: [40, 120], leg: [35, -10], leg2: [-25, -60], foot2: 30, hip: [50, 54], anchor: undefined, ...o }),
  stand({ torso: 172, arm: [0, 80], arm2: [0, 80], leg: [5, -50], leg2: [-5, 0], foot: 40, hip: [50, 52], anchor: undefined, ...o }),
  stand({ torso: 172, arm: [40, 120], arm2: [-35, 60], leg: [-25, -60], leg2: [35, -10], foot: 30, hip: [50, 54], anchor: undefined, ...o }),
  stand({ torso: 172, arm: [0, 80], arm2: [0, 80], leg: [-5, 0], leg2: [5, -50], foot2: 40, hip: [50, 52], anchor: undefined, ...o }),
];

// Bench press family: lying on a flat or inclined bench, pressing up.
function press(incline: boolean, weight: "barbell" | "dumbbell"): FigureSpec {
  const torso = incline ? 238 : 270;
  const base = incline ? supine({ hip: [62, 64], torso, leg: [70, 0], leg2: [70, 0] }) : supine();
  const lower = { ...base, arm: [incline ? 70 : 62, incline ? 150 : 172] as [number, number] };
  const upper = { ...base, arm: [incline ? 162 : 176, incline ? 166 : 180] as [number, number] };
  return {
    frames: [lower, upper],
    props: (j) => [
      ...(incline
        ? ([
            { t: "line", a: [j.hip[0] + 2, j.hip[1] + 5], b: [j.shoulder[0] - 2, j.shoulder[1] + 5], w: 4, tone: "propSoft" },
            ...P.post(j.hip[0], j.hip[1] + 5),
            ...P.post(j.shoulder[0] + 4, j.shoulder[1] + 9),
          ] as Shape[])
        : P.bench(16, 70, 66)),
      ...(weight === "barbell" ? P.plate(j.hand) : bothHands(j, (p) => P.dumbbell(p))),
    ],
  };
}

// Hinge / pull from the floor.
const hinge = (torso: number, knee: number): Partial<SidePose> => ({ torso, leg: [knee, -knee * 0.6], leg2: [knee, -knee * 0.6] });

// --- Reaching: two-segment chains solved for an end point (keeps feet planted and hands on the handles) ---

const deg = (r: number) => (r * 180) / Math.PI;
/** Absolute angle (this file's convention) of the direction a -> b. */
const angleTo = (a: Pt, b: Pt) => deg(Math.atan2(b[0] - a[0], b[1] - a[1]));
type Bend = "fwd" | "back" | "up" | "down";

/** Angles [first, second] of a chain from `from` that ends at `to` (or as close as it reaches). */
function reach(from: Pt, to: Pt, l1: number, l2: number, bend: Bend): [number, number] {
  const d = Math.max(Math.abs(l1 - l2) + 0.01, Math.min(Math.hypot(to[0] - from[0], to[1] - from[1]), l1 + l2 - 0.01));
  const base = angleTo(from, to);
  const a = deg(Math.acos(Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d)))));
  const m1 = add(from, v(base + a, l1));
  const m2 = add(from, v(base - a, l1));
  const first =
    bend === "fwd" ? (m1[0] >= m2[0] ? m1 : m2) : bend === "back" ? (m1[0] <= m2[0] ? m1 : m2) : bend === "up" ? (m1[1] <= m2[1] ? m1 : m2) : m1[1] >= m2[1] ? m1 : m2;
  // keep angles in [-90, 270) so poses interpolate without spinning through the "pointing down" direction
  const norm = (x: number) => ((((x + 90) % 360) + 360) % 360) - 90;
  return [norm(angleTo(from, first)), norm(angleTo(first, to))];
}
const shoulderAt = (hip: Pt, torso: number): Pt => add(hip, v(torso, L.torso));
const legTo = (hip: Pt, ankle: Pt, bend: Bend = "fwd") => reach(hip, ankle, L.thigh, L.shin, bend);
const armTo = (shoulder: Pt, hand: Pt, bend: Bend = "down") => reach(shoulder, hand, L.upper, L.fore, bend);
/** Front view arm angles for a hand target (left arm angles are mirrored). */
function frontArmTo(side: "L" | "R", hip: Pt, hand: Pt, bend: Bend = "down", torsoScale = 1): [number, number] {
  const s: Pt = [hip[0] + (side === "L" ? -8.5 : 8.5), hip[1] - L.torso * torsoScale];
  const [a, b] = reach(s, hand, L.upper, L.fore, bend);
  return side === "L" ? [-a, -b] : [a, b];
}

/** Side pose with an explicit hip, the arms reaching `hand` (and `hand2`) and the feet planted on `ankle` (and `ankle2`). */
function posed(o: {
  hip: Pt;
  torso: number;
  hand?: Pt;
  hand2?: Pt;
  armBend?: Bend;
  arm?: [number, number];
  arm2?: [number, number];
  ankle?: Pt;
  ankle2?: Pt;
  legBend?: Bend;
  leg?: [number, number];
  leg2?: [number, number];
  extra?: Partial<SidePose>;
}): SidePose {
  const sh = shoulderAt(o.hip, o.torso);
  const arm = o.hand ? armTo(sh, o.hand, o.armBend) : (o.arm ?? [4, 2]);
  const arm2 = o.hand2 ? armTo(sh, o.hand2, o.armBend) : (o.arm2 ?? arm);
  const leg = o.ankle ? legTo(o.hip, o.ankle, o.legBend) : (o.leg ?? [0, 0]);
  const leg2 = o.ankle2 ? legTo(o.hip, o.ankle2, o.legBend) : (o.leg2 ?? leg);
  return { hip: o.hip, torso: o.torso, arm, arm2, leg, leg2, ...o.extra };
}

/** Seated on a bench with the feet on the floor in front. */
const seatedPlanted = (hip: Pt, torso: number, o: Omit<Parameters<typeof posed>[0], "hip" | "torso" | "ankle"> = {}) =>
  posed({ hip, torso, ankle: [hip[0] + 17, FLOOR - 1.5], legBend: "up", ...o });

/**
 * Straight body from the feet (`ankle`) to the shoulders, as in a plank or push up, with the hands on `hand`.
 * The body angle is the one that puts the shoulders `armReach` away from the hands.
 */
function plankOn(ankle: Pt, hand: Pt, armReach: number, range: [number, number], extra: Partial<SidePose> = {}, elbow: Bend = "back"): SidePose {
  const len = L.thigh + L.shin + L.torso;
  let best = range[0];
  let err = Infinity;
  for (let e = range[0]; e <= range[1]; e += 0.25) {
    const s: Pt = [ankle[0] + Math.cos(rad(e)) * len, ankle[1] - Math.sin(rad(e)) * len];
    // the shoulders stay above the hands
    const d = Math.abs(Math.hypot(s[0] - hand[0], s[1] - hand[1]) - armReach) + (s[1] > hand[1] - 4 ? 100 : 0);
    if (d < err) [err, best] = [d, e];
  }
  const hip: Pt = [ankle[0] + Math.cos(rad(best)) * (L.thigh + L.shin), ankle[1] - Math.sin(rad(best)) * (L.thigh + L.shin)];
  const torso = 90 + best;
  return { hip, torso, arm: armTo(shoulderAt(hip, torso), hand, elbow), leg: [best - 90, best - 90], foot: 10, ...extra };
}

const curlFrames = (o: Partial<SidePose> = {}): SidePose[] => [stand({ arm: [4, 6], ...o }), stand({ arm: [-4, 158], ...o })];
const withProps = (spec: FigureSpec, more: (j: Joints, t: number) => Shape[]): FigureSpec => ({ ...spec, props: (j, t) => [...more(j, t), ...(spec.props?.(j, t) ?? [])] });

const GEAR = {
  /** Smith machine guide rail behind the bar. */
  rail: (x: number): Shape[] => [
    { t: "line", a: [x, 6], b: [x, FLOOR + 2], w: 1.6, tone: "propSoft" },
    { t: "line", a: [x - 4, 6], b: [x + 4, 6], w: 2, tone: "propSoft" },
  ],
  handle: (p: Pt): Shape[] => [{ t: "line", a: [p[0], p[1] - 3], b: [p[0], p[1] + 3], w: 2.4, tone: "prop" }],
  /** Front view barbell between the hands, plates seen edge-on. */
  frontBar: (a: Pt, b: Pt): Shape[] => {
    const y = (a[1] + b[1]) / 2;
    const x1 = Math.min(a[0], b[0]) - 11;
    const x2 = Math.max(a[0], b[0]) + 11;
    return [
      { t: "line", a: [x1 - 3, y], b: [x2 + 3, y], w: 1.8, tone: "prop" },
      { t: "line", a: [x1, y - 7], b: [x1, y + 7], w: 3.2, tone: "prop" },
      { t: "line", a: [x2, y - 7], b: [x2, y + 7], w: 3.2, tone: "prop" },
    ];
  },
  /** Cable rope attachment: two short tails below the hand. */
  rope: (hand: Pt, down = 1): Shape[] => [
    { t: "line", a: hand, b: [hand[0] - 2, hand[1] + 4 * down], w: 1.4, tone: "prop" },
    { t: "line", a: hand, b: [hand[0] + 2, hand[1] + 4 * down], w: 1.4, tone: "prop" },
  ],
  box: (x1: number, x2: number, top: number): Shape[] => [{ t: "poly", pts: [[x1, top], [x2, top], [x2, FLOOR + 2], [x1, FLOOR + 2]], tone: "propSoft", fill: true }],
  backrest: (a: Pt, b: Pt): Shape[] => [{ t: "line", a, b, w: 4, tone: "propSoft" }],
  ball: (c: Pt, r = 5): Shape[] => [{ t: "circle", c, r, tone: "prop", fill: true }],
  /** A bar from a floor pivot through the hands (landmine, T-bar), plate at the loaded end. */
  lever: (pivot: Pt, hand: Pt, beyond = 5): Shape[] => {
    const d = Math.hypot(hand[0] - pivot[0], hand[1] - pivot[1]) || 1;
    const end: Pt = [hand[0] + ((hand[0] - pivot[0]) / d) * beyond, hand[1] + ((hand[1] - pivot[1]) / d) * beyond];
    return [{ t: "line", a: pivot, b: end, w: 2, tone: "prop" }, ...P.plate(end, 5.5)];
  },
  wave: (from: Pt, to: Pt, t: number, amp = 3): Shape[] => {
    const out: Shape[] = [];
    const n = 8;
    let prev = from;
    for (let i = 1; i <= n; i++) {
      const k = i / n;
      const p: Pt = [lerp(from[0], to[0], k), lerp(from[1], to[1], k) + Math.sin(k * Math.PI * 3 - t * Math.PI * 4) * amp * (1 - k * 0.6)];
      out.push({ t: "line", a: prev, b: p, w: 1.2, tone: "accent" });
      prev = p;
    }
    return out;
  },
};

const flatBench = () => P.bench(16, 70, 66);
const seatProps = (x1 = 28, x2 = 56, top = 70, back = true): Shape[] => [...P.bench(x1, x2, top), ...(back ? GEAR.backrest([x1 + 4, top], [x1 + 2, top - 36]) : [])];

/** Seated cable pulldown family: the bar comes down from overhead to the chest. */
function pulldown(endArm: [number, number], endTorso: number, grip: (hand: Pt) => Shape[]): FigureSpec {
  return {
    frames: [seated({ torso: 176, arm: [178, 180], arm2: [178, 180] }), seated({ torso: endTorso, arm: endArm, arm2: endArm })],
    props: (j) => [...P.bench(30, 58, 70), ...P.pad([j.knee[0] - 2, j.knee[1] - 5], [j.knee[0] + 3, j.knee[1] - 5], 4), ...P.cable(j.hand, [j.hand[0], 4]), ...grip(j.hand)],
  };
}

/** Lying on a bench seen from the feet (fly movements): the torso is foreshortened, the arms open out to the sides. */
const feetView = (torsoScale: number, armL: [number, number]): FrontPose => ({
  view: "front",
  hip: [50, 68],
  torsoScale,
  thighScale: 0.35,
  armL,
  armR: armL,
  legL: [35, 10],
  legR: [35, 10],
});

/** Pedalling poses: the feet go round a crank (`crank` centre, radius `r`), the hands rest on `hand`. */
const pedalFrames = (hip: Pt, crank: Pt, r: number, torso: number, hand: Pt): SidePose[] =>
  [0, 1, 2, 3, 4, 5].map((k) => {
    const a = rad(k * 60);
    return posed({
      hip,
      torso,
      hand,
      armBend: "down",
      ankle: [crank[0] + r * Math.cos(a), crank[1] + r * Math.sin(a)],
      ankle2: [crank[0] - r * Math.cos(a), crank[1] - r * Math.sin(a)],
      legBend: "up",
      extra: { foot: 100 },
    });
  });

const treadmill = (): Shape[] => [
  { t: "poly", pts: [[10, FLOOR - 1], [82, FLOOR - 1], [86, FLOOR + 3], [10, FLOOR + 3]], tone: "propSoft", fill: true },
  { t: "line", a: [80, FLOOR - 1], b: [74, 40], w: 2.4, tone: "propSoft" },
  { t: "line", a: [74, 40], b: [64, 44], w: 3, tone: "propSoft" },
];

// ---------------------------------------------------------------------------
// Library
// ---------------------------------------------------------------------------

export const FIGURES: Record<string, FigureSpec> = {
  "barbell-bench-press": press(false, "barbell"),
  "incline-barbell-bench-press": press(true, "barbell"),
  "dumbbell-bench-press": press(false, "dumbbell"),
  "incline-dumbbell-press": press(true, "dumbbell"),

  "chest-fly-machine": {
    frames: [
      { view: "front", hip: [50, 62], thighScale: 0.35, armL: [92, 92], armR: [92, 92], legL: [15, 0], legR: [15, 0] },
      { view: "front", hip: [50, 62], thighScale: 0.35, armL: [70, -60], armR: [70, -60], legL: [15, 0], legR: [15, 0] },
    ],
    props: (j) => [
      ...P.pad([38, 66], [62, 66], 6),
      { t: "poly", pts: [[38, 30], [62, 30], [62, 62], [38, 62]], tone: "propSoft", fill: true },
      ...P.dumbbell(j.hand, true),
      ...P.dumbbell(j.hand2, true),
    ],
  },
  "cable-crossover": {
    frames: [frontStand({ armL: [125, 105], armR: [125, 105] }), frontStand({ armL: [28, -38], armR: [28, -38] })],
    props: (j) => [...P.cable(j.hand, [8, 10]), ...P.cable(j.hand2, [92, 10])],
  },
  "push-up": {
    frames: [
      { hip: [50, 70], torso: 109, arm: [0, 0], leg: [-71, -71], foot: 10, anchor: { joint: "hand", at: [74, FLOOR - 1] } },
      { hip: [50, 70], torso: 102.7, arm: [-60, 0], leg: [-77.3, -77.3], foot: 10, anchor: { joint: "hand", at: [74, FLOOR - 1] } },
    ],
  },
  "chest-dip": {
    frames: [
      { hip: [50, 60], torso: 165, arm: [-2, 0], leg: [25, -35], anchor: { joint: "hand", at: [52, 50] } },
      { hip: [50, 60], torso: 150, arm: [-80, 2], leg: [35, -25], anchor: { joint: "hand", at: [52, 50] } },
    ],
    props: () => [{ t: "line", a: [44, 50], b: [64, 50], w: 2.4, tone: "prop" }, ...P.post(62, 50)],
  },

  "deadlift-barbell": {
    frames: [stand({ ...hinge(122, 62), arm: [6, 2] }), stand({ arm: [6, 2] })],
    props: (j) => P.plate(j.hand),
  },
  "barbell-row": {
    frames: [stand({ ...hinge(112, 22), arm: [2, 0] }), stand({ ...hinge(112, 22), arm: [-62, 20] })],
    props: (j) => P.plate(j.hand),
  },
  "dumbbell-row": {
    frames: [
      stand({ torso: 104, leg: [12, -6], leg2: [-30, -80], arm: [2, 0], arm2: [8, 0] }),
      stand({ torso: 104, leg: [12, -6], leg2: [-30, -80], arm: [-70, 15], arm2: [8, 0] }),
    ],
    props: (j) => [...P.bench(j.hand2[0] - 22, j.hand2[0] + 6, j.hand2[1] + 2), ...P.dumbbell(j.hand)],
  },
  "lat-pulldown": {
    frames: [seated({ torso: 176, arm: [178, 180], arm2: [178, 180] }), seated({ torso: 168, arm: [22, 165], arm2: [22, 165] })],
    props: (j) => [...P.bench(30, 58, 70), ...P.pad([j.knee[0] - 2, j.knee[1] - 5], [j.knee[0] + 3, j.knee[1] - 5], 4), ...P.cable(j.hand, [j.hand[0], 4])],
  },
  "seated-cable-row": {
    frames: [
      { hip: [36, 78], torso: 165, arm: [88, 88], leg: [70, 92], foot: 175, anchor: { joint: "hip", at: [32, 80] } },
      { hip: [36, 78], torso: 188, arm: [-62, 80], leg: [82, 90], foot: 175, anchor: { joint: "hip", at: [32, 80] } },
    ],
    props: (j) => [...P.bench(18, 46, 84, false), ...P.cable(j.hand, [92, 76]), { t: "line", a: [j.toe[0] + 2, j.toe[1] - 8], b: [j.toe[0] + 2, FLOOR + 2], w: 2.4, tone: "propSoft" }],
  },
  "pull-up": {
    frames: [
      { hip: [50, 60], torso: 182, arm: [178, 180], leg: [22, -50], anchor: { joint: "hand", at: [50, 6] } },
      { hip: [50, 60], torso: 168, arm: [26, 170], leg: [30, -40], anchor: { joint: "hand", at: [50, 6] } },
    ],
    props: () => P.pullBar([50, 6]),
  },
  "chin-up": {
    frames: [
      { hip: [50, 60], torso: 178, arm: [180, 182], leg: [22, -50], anchor: { joint: "hand", at: [50, 6] } },
      { hip: [50, 60], torso: 172, arm: [10, 176], leg: [30, -40], anchor: { joint: "hand", at: [50, 6] } },
    ],
    props: () => P.pullBar([50, 6]),
  },
  "assisted-pull-up": {
    frames: [
      { hip: [50, 60], torso: 182, arm: [178, 180], leg: [12, -90], anchor: { joint: "hand", at: [50, 6] } },
      { hip: [50, 60], torso: 170, arm: [26, 170], leg: [12, -90], anchor: { joint: "hand", at: [50, 6] } },
    ],
    props: (j) => [...P.pullBar([50, 6]), ...P.pad([j.knee[0] - 8, j.knee[1] + 4], [j.knee[0] + 4, j.knee[1] + 4], 4), ...P.post(j.knee[0] - 6, j.knee[1] + 6)],
  },
  "face-pull": {
    frames: [stand({ arm: [98, 96], arm2: [98, 96] }), stand({ arm: [-95, 160], arm2: [-95, 160] })],
    props: (j) => P.cable(j.hand, [94, 24]),
  },
  "back-extension": {
    frames: [
      { hip: [50, 58], torso: 25, relArms: false, arm: [40, -120], leg: [-52, -52], foot: 40, anchor: { joint: "hip", at: [48, 54] } },
      { hip: [50, 58], torso: 128, arm: [150, 330], leg: [-52, -52], foot: 40, anchor: { joint: "hip", at: [48, 54] } },
    ],
    props: (j) => [...P.pad([j.hip[0] - 4, j.hip[1] + 5], [j.hip[0] + 4, j.hip[1] - 1], 5), ...P.pad([j.ankle[0] - 1, j.ankle[1] + 4], [j.ankle[0] + 4, j.ankle[1]], 4), { t: "line", a: [j.hip[0] - 2, j.hip[1] + 6], b: [24, FLOOR + 2], w: 2.4, tone: "propSoft" }],
  },

  "overhead-press-barbell": {
    frames: [stand({ arm: [38, 172] }), stand({ arm: [174, 180] })],
    props: (j) => P.plate(j.hand),
  },
  "overhead-press-dumbbell": {
    frames: [seated({ torso: 178, arm: [40, 178] }), seated({ torso: 178, arm: [172, 180] })],
    props: (j) => [...P.bench(28, 56, 70), { t: "line", a: [32, 70], b: [30, 36], w: 4, tone: "propSoft" }, ...P.dumbbell(j.hand)],
  },
  "lateral-raise-dumbbell": {
    frames: [frontStand({ armL: [10, 8], armR: [10, 8] }), frontStand({ armL: [88, 92], armR: [88, 92] })],
    props: (j) => [...P.dumbbell(j.tip), ...P.dumbbell(j.tip2)],
  },
  "lateral-raise-cable": {
    frames: [frontStand({ armL: [20, -10], armR: [-8, -20] }), frontStand({ armL: [20, -10], armR: [88, 92] })],
    props: (j) => P.cable(j.hand2, [26, 88]),
  },
  "rear-delt-fly": {
    frames: [
      { view: "front", hip: [50, 60], torsoScale: 0.5, armL: [6, 2], armR: [6, 2], legL: [6, -3], legR: [6, -3] },
      { view: "front", hip: [50, 60], torsoScale: 0.5, armL: [82, 88], armR: [82, 88], legL: [6, -3], legR: [6, -3] },
    ],
    props: (j) => [...P.dumbbell(j.tip), ...P.dumbbell(j.tip2)],
  },
  "shrug-dumbbell": {
    frames: [frontStand({ armL: [6, 2], armR: [6, 2] }), frontStand({ armL: [6, 2], armR: [6, 2], shoulderLift: 4.5 })],
    props: (j) => [...P.dumbbell(j.tip, true), ...P.dumbbell(j.tip2, true)],
  },
  "upright-row": {
    frames: [frontStand({ armL: [4, -10], armR: [4, -10] }), frontStand({ armL: [72, 228], armR: [72, 228] })],
    props: (j) => P.bar([j.hand[0] - 8, (j.hand[1] + j.hand2[1]) / 2], [j.hand2[0] + 8, (j.hand[1] + j.hand2[1]) / 2]),
  },

  "barbell-curl": { frames: [stand({ arm: [4, 6] }), stand({ arm: [-4, 158] })], props: (j) => P.plate(j.hand, 6.5) },
  "dumbbell-curl": { frames: [stand({ arm: [4, 6] }), stand({ arm: [-4, 158] })], props: (j) => P.dumbbell(j.hand) },
  "hammer-curl": { frames: [stand({ arm: [4, 6] }), stand({ arm: [-4, 158] })], props: (j) => P.dumbbell(j.hand, true) },
  "preacher-curl": {
    frames: [seated({ torso: 170, arm: [52, 60] }), seated({ torso: 170, arm: [52, 168] })],
    props: (j) => [...P.bench(28, 52, 70), ...P.pad([j.shoulder[0] + 3, j.shoulder[1] + 6], [j.elbow[0] + 1, j.elbow[1] + 4], 4), ...P.post(j.elbow[0] - 3, j.elbow[1] + 5), ...P.dumbbell(j.hand, true)],
  },
  "triceps-pushdown": {
    frames: [stand({ torso: 174, arm: [6, 150] }), stand({ torso: 174, arm: [6, 6] })],
    props: (j) => P.cable(j.hand, [64, 4]),
  },
  "skull-crusher": {
    frames: [supine({ arm: [200, 235] }), supine({ arm: [192, 186] })],
    props: (j) => [...P.bench(16, 70, 66), ...P.plate(j.hand, 6.5)],
  },
  "overhead-triceps-extension": {
    frames: [stand({ arm: [186, -10] }), stand({ arm: [182, 180] })],
    props: (j) => P.dumbbell(j.hand, true),
  },
  "triceps-dip": {
    frames: [
      { hip: [50, 60], torso: 178, arm: [-2, 0], leg: [18, -40], anchor: { joint: "hand", at: [52, 50] } },
      { hip: [50, 60], torso: 172, arm: [-92, 0], leg: [22, -36], anchor: { joint: "hand", at: [52, 50] } },
    ],
    props: () => [{ t: "line", a: [44, 50], b: [64, 50], w: 2.4, tone: "prop" }, ...P.post(62, 50)],
  },
  "wrist-curl": {
    frames: [seated({ torso: 160, arm: [30, 92], wrist: 40 }), seated({ torso: 160, arm: [30, 92], wrist: 150 })],
    props: (j) => [...P.bench(28, 56, 70), ...P.plate(j.tip, 5)],
  },

  "back-squat": {
    frames: [stand({ arm: [-50, 160] }), stand({ torso: 140, leg: [80, -28], leg2: [80, -28], arm: [-30, 170] })],
    props: (j) => P.plate([j.shoulder[0] - 1, j.shoulder[1] + 1]),
  },
  "front-squat": {
    frames: [stand({ arm: [96, 220] }), stand({ torso: 160, leg: [84, -32], leg2: [84, -32], arm: [96, 220] })],
    props: (j) => P.plate([j.shoulder[0] + 4, j.shoulder[1] + 1]),
  },
  "goblet-squat": {
    frames: [stand({ arm: [22, 164] }), stand({ torso: 154, leg: [84, -30], leg2: [84, -30], arm: [24, 166] })],
    props: (j) => P.dumbbell(j.hand, true),
  },
  "leg-press": {
    frames: [
      { hip: [40, 68], torso: 238, arm: [20, 40], leg: [158, 52], foot: 160, anchor: { joint: "hip", at: [40, 70] } },
      { hip: [40, 68], torso: 238, arm: [20, 40], leg: [128, 126], foot: 214, anchor: { joint: "hip", at: [40, 70] } },
    ],
    props: (j) => [
      { t: "line", a: [j.hip[0] + 2, j.hip[1] + 5], b: [j.shoulder[0] + 2, j.shoulder[1] + 5], w: 4, tone: "propSoft" },
      { t: "line", a: [j.hip[0] - 6, j.hip[1] + 6], b: [j.hip[0] + 10, j.hip[1] + 6], w: 4, tone: "propSoft" },
      ...P.post(j.hip[0], j.hip[1] + 6),
      { t: "line", a: [j.ankle[0] - 5, j.ankle[1] - 5], b: [j.ankle[0] + 5, j.ankle[1] + 5], w: 3, tone: "prop" },
      { t: "line", a: [56, 82], b: [94, 44], w: 1.4, tone: "propSoft" },
    ],
  },
  "hack-squat": {
    frames: [stand({ torso: 170, arm: [-40, 170] }), stand({ torso: 158, leg: [84, -24], leg2: [84, -24], arm: [-30, 170] })],
    props: (j) => [
      { t: "line", a: [j.hip[0] - 5, j.hip[1] + 4], b: [j.shoulder[0] - 5, j.shoulder[1]], w: 4, tone: "propSoft" },
      { t: "line", a: [20, 6], b: [62, FLOOR + 2], w: 1.4, tone: "propSoft" },
    ],
  },
  "romanian-deadlift": {
    frames: [stand({ leg: [6, -4], leg2: [6, -4], arm: [6, 2] }), stand({ ...hinge(104, 14), arm: [2, 0] })],
    props: (j) => P.plate(j.hand),
  },
  "leg-extension": {
    frames: [seated({ torso: 172, leg: [90, -12], arm: [10, 40] }), seated({ torso: 172, leg: [90, 86], arm: [10, 40] })],
    props: (j) => [...P.bench(28, 56, 70), { t: "line", a: [30, 70], b: [28, 40], w: 4, tone: "propSoft" }, { t: "circle", c: [j.ankle[0] + 2, j.ankle[1] + 3], r: 3, tone: "prop", fill: true }],
  },
  "leg-curl-seated": {
    frames: [seated({ torso: 172, leg: [90, 86], arm: [10, 40] }), seated({ torso: 172, leg: [90, -22], arm: [10, 40] })],
    props: (j) => [...P.bench(28, 56, 70), { t: "line", a: [30, 70], b: [28, 40], w: 4, tone: "propSoft" }, { t: "circle", c: [j.ankle[0] + 1, j.ankle[1] - 3], r: 3, tone: "prop", fill: true }, ...P.pad([j.knee[0] - 10, j.knee[1] - 5], [j.knee[0] - 2, j.knee[1] - 5], 3.5)],
  },
  "leg-curl-lying": {
    frames: [
      { hip: [48, 62], torso: 270, arm: [-20, -80], leg: [90, 90], foot: 0, anchor: { joint: "hip", at: [48, 62] } },
      { hip: [48, 62], torso: 270, arm: [-20, -80], leg: [90, 196], foot: 100, anchor: { joint: "hip", at: [48, 62] } },
    ],
    props: (j) => [...P.bench(14, 80, 66), { t: "circle", c: [j.ankle[0], j.ankle[1] - 3], r: 3, tone: "prop", fill: true }],
  },
  "walking-lunge": {
    frames: [stand({ arm: [4, 2] }), stand({ torso: 178, leg: [70, -4], leg2: [-30, -94], foot2: 0, arm: [4, 2] })],
    props: (j) => [...P.dumbbell(j.hand, true), ...P.dumbbell(j.hand2, true)],
  },
  "bulgarian-split-squat": {
    frames: [
      stand({ leg: [12, -2], leg2: [-22, -100], foot2: -60, arm: [4, 2] }),
      stand({ torso: 172, leg: [70, -10], leg2: [-12, -72], foot2: -60, arm: [4, 2] }),
    ],
    props: (j) => [...P.bench(10, 30, 72), ...P.dumbbell(j.hand, true)],
  },
  "hip-thrust": {
    frames: [
      { hip: [50, 74], torso: 232, arm: [70, 90], leg: [118, 6], foot: 90, anchor: { joint: "ankle", at: [70, FLOOR - 1.5] } },
      { hip: [50, 74], torso: 268, arm: [80, 90], leg: [92, 4], foot: 90, anchor: { joint: "ankle", at: [70, FLOOR - 1.5] } },
    ],
    props: (j) => [...P.bench(8, 30, 66), ...P.plate([j.hip[0] + 1, j.hip[1] - 4], 6.5)],
  },
  "standing-calf-raise": {
    frames: [stand({ arm: [-30, 170], anchor: { joint: "toe", at: [55, FLOOR - 1.5] } }), stand({ arm: [-30, 170], foot: 138, anchor: { joint: "toe", at: [55, FLOOR - 1.5] } })],
    props: (j) => [...P.pad([j.shoulder[0] - 5, j.shoulder[1] - 2], [j.shoulder[0] + 5, j.shoulder[1] - 2], 4), { t: "line", a: [j.shoulder[0] - 7, j.shoulder[1] - 2], b: [j.shoulder[0] - 7, FLOOR + 2], w: 1.6, tone: "propSoft" }],
  },
  "seated-calf-raise": {
    frames: [
      { ...seated({ torso: 178, arm: [10, 60], foot: 90 }), anchor: { joint: "toe", at: [62, FLOOR - 1.5] } },
      { ...seated({ torso: 178, arm: [10, 60], foot: 140 }), anchor: { joint: "toe", at: [62, FLOOR - 1.5] } },
    ],
    props: (j) => [...P.bench(j.hip[0] - 14, j.hip[0] + 6, j.hip[1] + 4), ...P.pad([j.knee[0] - 6, j.knee[1] - 4], [j.knee[0] + 3, j.knee[1] - 4], 4), ...P.plate([j.knee[0] - 4, j.knee[1] - 10], 5)],
  },
  "hip-abduction": {
    frames: [
      { view: "front", hip: [50, 62], thighScale: 0.45, armL: [20, 0], armR: [20, 0], legL: [4, 0], legR: [4, 0] },
      { view: "front", hip: [50, 62], thighScale: 0.45, armL: [20, 0], armR: [20, 0], legL: [40, 14], legR: [40, 14] },
    ],
    props: (j) => [{ t: "poly", pts: [[38, 64], [62, 64], [62, 68], [38, 68]], tone: "propSoft", fill: true }, ...P.pad([j.knee[0] - 3, j.knee[1] - 4], [j.knee[0] - 3, j.knee[1] + 4], 3.5), ...P.pad([j.knee2[0] + 3, j.knee2[1] - 4], [j.knee2[0] + 3, j.knee2[1] + 4], 3.5)],
  },
  "hip-adduction": {
    frames: [
      { view: "front", hip: [50, 62], thighScale: 0.45, armL: [20, 0], armR: [20, 0], legL: [40, 14], legR: [40, 14] },
      { view: "front", hip: [50, 62], thighScale: 0.45, armL: [20, 0], armR: [20, 0], legL: [4, 0], legR: [4, 0] },
    ],
    props: (j) => [{ t: "poly", pts: [[38, 64], [62, 64], [62, 68], [38, 68]], tone: "propSoft", fill: true }, ...P.pad([j.knee[0] + 3, j.knee[1] - 4], [j.knee[0] + 3, j.knee[1] + 4], 3.5), ...P.pad([j.knee2[0] - 3, j.knee2[1] - 4], [j.knee2[0] - 3, j.knee2[1] + 4], 3.5)],
  },

  plank: {
    frames: [
      { hip: [50, 74], torso: 97, arm: [0, 90], leg: [-83, -83], foot: 10, anchor: { joint: "elbow", at: [70, FLOOR - 1.5] } },
      { hip: [50, 74], torso: 98.5, arm: [0, 90], leg: [-81.5, -81.5], foot: 10, anchor: { joint: "elbow", at: [70, FLOOR - 1.5] } },
    ],
    duration: 3200,
  },
  crunch: {
    frames: [
      { ...supine({ hip: [54, 84], arm: [200, 150], relArms: true, leg: [130, 6], leg2: [130, 6] }), anchor: { joint: "hip", at: [54, 84] } },
      { ...supine({ hip: [54, 84], torso: 238, arm: [200, 150], relArms: true, leg: [130, 6], leg2: [130, 6] }), anchor: { joint: "hip", at: [54, 84] } },
    ],
    props: () => [{ t: "poly", pts: [[18, 87], [80, 87], [80, 89], [18, 89]], tone: "propSoft", fill: true }],
  },
  "hanging-leg-raise": {
    frames: [
      { hip: [50, 60], torso: 180, arm: [178, 180], leg: [2, 0], anchor: { joint: "hand", at: [50, 6] } },
      { hip: [50, 60], torso: 192, arm: [174, 180], leg: [92, 90], foot: 180, anchor: { joint: "hand", at: [50, 6] } },
    ],
    props: () => P.pullBar([50, 6]),
  },
  "cable-crunch": {
    frames: [
      { hip: [44, 60], torso: 168, arm: [160, 190], relArms: true, leg: [6, -90], foot: -90, anchor: { joint: "knee", at: [44, FLOOR - 2] } },
      { hip: [44, 60], torso: 112, arm: [160, 190], relArms: true, leg: [16, -90], foot: -90, anchor: { joint: "knee", at: [44, FLOOR - 2] } },
    ],
    props: (j) => P.cable(j.hand, [60, 4]),
  },
  "ab-wheel": {
    frames: [
      { hip: [44, 66], torso: 128, arm: [0, 0], leg: [10, -90], foot: -90, anchor: { joint: "knee", at: [30, FLOOR - 2] } },
      { hip: [44, 66], torso: 98, arm: [88, 88], leg: [62, -90], foot: -90, anchor: { joint: "knee", at: [30, FLOOR - 2] } },
    ],
    props: (j) => [{ t: "circle", c: [j.hand[0], FLOOR - 2.5], r: 4, tone: "prop", w: 2 }, { t: "circle", c: [j.hand[0], FLOOR - 2.5], r: 1.2, tone: "prop", fill: true }],
  },
  "russian-twist": {
    frames: [
      { hip: [44, 82], torso: 205, arm: [62, 40], arm2: [62, 40], leg: [118, 50], foot: 120, anchor: { joint: "hip", at: [44, 84] } },
      { hip: [44, 82], torso: 198, arm: [92, 62], arm2: [92, 62], leg: [118, 50], foot: 120, anchor: { joint: "hip", at: [44, 84] } },
    ],
    duration: 2000,
    // the twist happens towards and away from the viewer: the plate grows when it swings to the near side
    props: (j, t) => P.plate(j.hand, 4.2 + 2 * Math.sin(2 * Math.PI * t) ** 2 * (t < 0.5 ? 1 : 0.3)),
  },
  "farmers-walk": {
    frames: runCycle({ torso: 178, arm: [2, 0], arm2: [2, 0] }).map((p) => ({ ...p, leg: [p.leg[0] * 0.6, p.leg[1] * 0.4] as [number, number], leg2: [p.leg2![0] * 0.6, p.leg2![1] * 0.4] as [number, number], hip: [50, 55] as Pt })),
    mode: "cycle",
    duration: 1400,
    props: (j) => [...P.dumbbell(j.hand, true), ...P.dumbbell(j.hand2, true)],
  },
  "kettlebell-swing": {
    frames: [stand({ ...hinge(118, 34), arm: [-18, -18] }), stand({ arm: [92, 92] })],
    duration: 1600,
    props: (j) => P.kettlebell(j.hand),
  },

  "treadmill-run": {
    frames: runCycle({}),
    mode: "cycle",
    duration: 900,
    floor: false,
    props: () => [
      { t: "poly", pts: [[10, FLOOR - 1], [82, FLOOR - 1], [86, FLOOR + 3], [10, FLOOR + 3]], tone: "propSoft", fill: true },
      { t: "line", a: [80, FLOOR - 1], b: [74, 40], w: 2.4, tone: "propSoft" },
      { t: "line", a: [74, 40], b: [64, 44], w: 3, tone: "propSoft" },
    ],
  },
  "outdoor-run": { frames: runCycle({}), mode: "cycle", duration: 900 },
  cycling: {
    frames: [0, 1, 2, 3].map((k) => {
      const a = k * 90;
      const knee = 120 + 30 * Math.cos(rad(a));
      const shin = 20 + 35 * Math.sin(rad(a));
      return { hip: [44, 54] as Pt, torso: 128, arm: [100, 100] as [number, number], leg: [knee, shin] as [number, number], leg2: [120 - 30 * Math.cos(rad(a)), 20 - 35 * Math.sin(rad(a))] as [number, number], foot: 100 };
    }),
    mode: "cycle",
    duration: 1000,
    props: () => [
      { t: "circle", c: [26, 78], r: 11, tone: "prop", w: 1.6 },
      { t: "circle", c: [76, 78], r: 11, tone: "prop", w: 1.6 },
      { t: "line", a: [26, 78], b: [46, 60], w: 1.8, tone: "prop" },
      { t: "line", a: [46, 60], b: [56, 76], w: 1.8, tone: "prop" },
      { t: "line", a: [56, 76], b: [76, 78], w: 1.8, tone: "prop" },
      { t: "line", a: [46, 60], b: [70, 52], w: 1.8, tone: "prop" },
      { t: "line", a: [70, 52], b: [76, 78], w: 1.8, tone: "prop" },
    ],
  },
  "rowing-machine": {
    frames: [
      { hip: [40, 76], torso: 150, arm: [92, 92], leg: [128, 18], foot: 150, anchor: { joint: "ankle", at: [66, 80] } },
      { hip: [40, 76], torso: 200, arm: [-40, 80], leg: [94, 92], foot: 175, anchor: { joint: "ankle", at: [66, 80] } },
    ],
    mode: "pingpong",
    duration: 1800,
    props: (j) => [{ t: "line", a: [8, FLOOR - 4], b: [90, FLOOR - 4], w: 2, tone: "propSoft" }, { t: "circle", c: [86, 76], r: 6, tone: "propSoft", fill: true }, ...P.cable(j.hand, [84, 76])],
  },
  "jump-rope": {
    frames: [
      frontStand({ hip: [50, 56], armL: [30, 50], armR: [30, 50] }),
      frontStand({ hip: [50, 51], armL: [32, 54], armR: [32, 54], legL: [6, -6], legR: [6, -6] }),
    ],
    duration: 700,
    props: (j, t) => {
      const swing = Math.cos(2 * Math.PI * t);
      const y = swing > 0 ? FLOOR - 1 + 0 : 6;
      const top: Pt = [50, swing > 0 ? FLOOR + 1 : 4];
      return [{ t: "poly", pts: [j.tip, [36, (j.tip[1] + y) / 2], top, [64, (j.tip2[1] + y) / 2], j.tip2], tone: "accent", w: 1 }];
    },
  },
  "stair-climber": {
    frames: [
      stand({ torso: 172, leg: [60, -20], leg2: [0, 0], arm: [40, 100], anchor: { joint: "ankle2", at: [48, 80] } }),
      stand({ torso: 172, leg: [0, 0], leg2: [60, -20], arm: [40, 100], anchor: { joint: "ankle", at: [48, 80] } }),
    ],
    duration: 1300,
    props: () => [
      { t: "poly", pts: [[20, 82], [40, 82], [40, 72], [60, 72], [60, 62], [80, 62], [80, FLOOR + 2], [20, FLOOR + 2]], tone: "propSoft", fill: true },
    ],
  },
  "sled-push": {
    frames: runCycle({ torso: 122, arm: [102, 92], arm2: [102, 92] }).map((p) => ({ ...p, hip: [42, 58] as Pt })),
    mode: "cycle",
    duration: 1200,
    props: (j) => [
      { t: "line", a: [j.hand[0], j.hand[1]], b: [j.hand[0] + 2, FLOOR - 6], w: 2.2, tone: "prop" },
      { t: "poly", pts: [[j.hand[0] + 2, FLOOR - 10], [j.hand[0] + 22, FLOOR - 10], [j.hand[0] + 24, FLOOR], [j.hand[0], FLOOR]], tone: "prop", fill: true },
    ],
  },

  // ---- Chest ----
  "decline-bench-press": {
    frames: [
      posed({ hip: [58, 62], torso: 290, hand: [40, 57], armBend: "down", leg: [70, 20], extra: { head: -10, foot: 90 } }),
      posed({ hip: [58, 62], torso: 290, hand: [38.5, 51.5], armBend: "down", leg: [70, 20], extra: { head: -10, foot: 90 } }),
      posed({ hip: [58, 62], torso: 290, hand: [37, 46], armBend: "down", leg: [70, 20], extra: { head: -10, foot: 90 } }),
    ],
    props: (j) => [
      { t: "line", a: [j.hip[0] + 4, j.hip[1] + 5], b: [j.shoulder[0] - 4, j.shoulder[1] + 5], w: 4, tone: "propSoft" },
      ...P.post(j.hip[0], j.hip[1] + 6),
      ...P.post(j.shoulder[0], j.shoulder[1] + 6),
      { t: "circle", c: [j.ankle[0] + 1, j.ankle[1] + 3], r: 2.6, tone: "propSoft", fill: true },
      ...P.plate(j.hand),
    ],
  },
  "smith-bench-press": withProps(press(false, "barbell"), (j) => GEAR.rail(j.hand[0])),
  "smith-incline-bench-press": withProps(press(true, "barbell"), (j) => GEAR.rail(j.hand[0])),
  "chest-press-machine": {
    frames: [seatedPlanted([44, 66], 180, { hand: [56, 47], armBend: "down" }), seatedPlanted([44, 66], 180, { hand: [68, 42], armBend: "down" })],
    props: (j) => [...seatProps(28, 56, 70), ...P.post(78, 30), { t: "line", a: j.hand, b: [78, 30], w: 2.2, tone: "propSoft" }, ...GEAR.handle(j.hand)],
  },
  "incline-chest-press-machine": {
    frames: [seatedPlanted([44, 66], 182, { hand: [56, 42], armBend: "down" }), seatedPlanted([44, 66], 182, { hand: [64, 22], armBend: "down" })],
    props: (j) => [...seatProps(28, 56, 70), ...P.post(80, 20), { t: "line", a: j.hand, b: [80, 20], w: 2.2, tone: "propSoft" }, ...GEAR.handle(j.hand)],
  },
  "dumbbell-fly": {
    frames: [feetView(0.3, [100, 118]), feetView(0.3, [168, 196])],
    props: (j) => [
      { t: "poly", pts: [[40, j.hip[1] - 9], [60, j.hip[1] - 9], [60, j.hip[1] + 1], [40, j.hip[1] + 1]], tone: "propSoft", fill: true },
      ...P.post(50, j.hip[1]),
      ...P.dumbbell(j.hand, true),
      ...P.dumbbell(j.hand2, true),
    ],
  },
  "incline-dumbbell-fly": {
    frames: [feetView(0.55, [100, 118]), feetView(0.55, [168, 196])],
    props: (j) => [
      { t: "poly", pts: [[39, j.shoulder[1] - 4], [61, j.shoulder[1] - 4], [61, j.hip[1] + 1], [39, j.hip[1] + 1]], tone: "propSoft", fill: true },
      ...P.post(50, j.hip[1]),
      ...P.dumbbell(j.hand, true),
      ...P.dumbbell(j.hand2, true),
    ],
  },
  "low-cable-fly": {
    frames: [frontStand({ armL: [32, 22], armR: [32, 22] }), frontStand({ armL: [2, 200], armR: [2, 200] })],
    props: (j) => [...P.cable(j.hand, [10, 86]), ...P.cable(j.hand2, [90, 86])],
  },
  "dumbbell-pullover": {
    frames: [supine({ arm: [182, 182] }), supine({ arm: [262, 266] })],
    props: (j) => [...flatBench(), ...P.dumbbell(j.hand, true)],
  },
  "incline-push-up": {
    frames: [25, 20, 14].map((r) => plankOn([22, 83.5], [76, 64], r, [5, 70])),
    props: () => GEAR.box(66, 90, 66),
  },
  "decline-push-up": {
    frames: [25, 20, 14].map((r) => plankOn([18, 50], [76, FLOOR - 1], r, [-60, 0], { foot: 30 })),
    props: () => GEAR.box(4, 24, 54),
  },

  // ---- Back ----
  "sumo-deadlift": {
    frames: [
      { view: "front", hip: [50, 68], torsoScale: 0.72, armL: [0, 0], armR: [0, 0], legL: [65, -35], legR: [65, -35] },
      { view: "front", hip: [50, 56.5], armL: [1, 0], armR: [1, 0], legL: [20, 0], legR: [20, 0] },
    ],
    props: (j) => GEAR.frontBar(j.hand, j.hand2),
  },
  "trap-bar-deadlift": {
    frames: [stand({ ...hinge(134, 70), arm: [2, 0] }), stand({ arm: [2, 0] })],
    props: (j) => [{ t: "poly", pts: [[j.hand[0] - 9, j.hand[1] - 2], [j.hand[0] + 9, j.hand[1] - 2], [j.hand[0] + 9, j.hand[1] + 2], [j.hand[0] - 9, j.hand[1] + 2]], tone: "prop", w: 1.4 }, ...P.plate(j.hand, 6.5)],
  },
  "rack-pull": {
    frames: [stand({ ...hinge(140, 24), arm: [6, 2] }), stand({ arm: [6, 2] })],
    props: (j) => [...P.post(74, 56), { t: "line", a: [60, 70.5], b: [76, 70.5], w: 2.4, tone: "propSoft" }, ...P.plate(j.hand)],
  },
  "good-morning": {
    frames: [stand({ arm: [-50, 160], relArms: true }), stand({ ...hinge(100, 10), arm: [-50, 160], relArms: true })],
    props: (j) => P.plate([j.shoulder[0] - 1, j.shoulder[1] + 1]),
  },
  "t-bar-row": {
    frames: [stand({ ...hinge(128, 32), arm: [4, 2] }), stand({ ...hinge(128, 32), arm: [-48, 40] })],
    props: (j) => GEAR.lever([10, FLOOR - 1], j.hand),
  },
  "chest-supported-row-machine": {
    frames: [seatedPlanted([40, 66], 172, { hand: [70, 50] }), seatedPlanted([40, 66], 172, { hand: [56, 50], armBend: "back" })],
    props: (j) => [
      ...P.bench(26, 52, 70),
      ...P.pad([j.shoulder[0] + 7, j.shoulder[1] + 2], [j.shoulder[0] + 7, j.shoulder[1] + 18], 4),
      ...P.post(j.shoulder[0] + 8, j.shoulder[1] + 18),
      { t: "line", a: j.hand, b: [80, 22], w: 2.2, tone: "propSoft" },
      ...GEAR.handle(j.hand),
    ],
  },
  "high-row-machine": {
    frames: [seatedPlanted([42, 66], 178, { hand: [64, 14] }), seatedPlanted([42, 66], 172, { hand: [54, 40], armBend: "back" })],
    props: (j) => [...P.bench(28, 56, 70), ...P.pad([j.knee[0] - 2, j.knee[1] - 5], [j.knee[0] + 3, j.knee[1] - 5], 4), { t: "line", a: j.hand, b: [86, 6], w: 2.2, tone: "propSoft" }, ...GEAR.handle(j.hand)],
  },
  "close-grip-lat-pulldown": pulldown([14, 168], 160, (h) => [{ t: "poly", pts: [h, [h[0] - 3, h[1] + 4], [h[0] + 3, h[1] + 4]], tone: "prop", w: 1.2 }]),
  "reverse-grip-lat-pulldown": pulldown([10, 174], 166, (h) => P.bar([h[0] - 4, h[1]], [h[0] + 4, h[1]])),
  "straight-arm-pulldown": {
    frames: [stand({ torso: 162, leg: [8, -4], leg2: [8, -4], arm: [148, 148] }), stand({ torso: 162, leg: [8, -4], leg2: [8, -4], arm: [8, 8] })],
    props: (j) => [...P.cable(j.hand, [88, 6]), ...P.bar([j.hand[0] - 3, j.hand[1]], [j.hand[0] + 3, j.hand[1]])],
  },
  "single-arm-cable-row": {
    frames: [
      stand({ torso: 162, leg: [18, -2], leg2: [-16, -10], foot2: 60, arm: [86, 88], arm2: [16, 10] }),
      stand({ torso: 166, leg: [18, -2], leg2: [-16, -10], foot2: 60, arm: [-60, 86], arm2: [16, 10] }),
    ],
    props: (j) => P.cable(j.hand, [94, 50]),
  },
  "inverted-row": {
    frames: [
      posed({ hip: [47.4, 75.8], torso: 108, hand: [72, 43], armBend: "down", leg: [-72, -72], extra: { foot: 170 } }),
      posed({ hip: [42.5, 66.3], torso: 126.6, hand: [72, 43], armBend: "down", leg: [-53.4, -53.4], extra: { foot: 170 } }),
    ],
    props: (j) => [{ t: "circle", c: [j.hand[0], j.hand[1] - 1], r: 1.8, tone: "prop", fill: true }, ...P.post(j.hand[0] + 4, j.hand[1] - 1)],
  },

  // ---- Shoulders ----
  "shoulder-press-machine": {
    frames: [seatedPlanted([44, 66], 180, { arm: [40, 178] }), seatedPlanted([44, 66], 180, { arm: [168, 180] })],
    props: (j) => [...seatProps(28, 56, 70), ...P.post(76, 24), { t: "line", a: j.hand, b: [76, 24], w: 2.2, tone: "propSoft" }, ...GEAR.handle(j.hand)],
  },
  "smith-shoulder-press": {
    frames: [seatedPlanted([44, 66], 180, { arm: [40, 172] }), seatedPlanted([44, 66], 180, { arm: [172, 180] })],
    props: (j) => [...seatProps(28, 56, 70), ...GEAR.rail(j.hand[0]), ...P.plate(j.hand)],
  },
  "arnold-press": {
    frames: [seatedPlanted([44, 66], 180, { arm: [64, 176] }), seatedPlanted([44, 66], 180, { arm: [18, 176] }), seatedPlanted([44, 66], 180, { arm: [172, 180] })],
    props: (j) => [...seatProps(28, 56, 70), ...P.dumbbell(j.hand, true)],
  },
  "landmine-press": {
    frames: [
      stand({ torso: 166, leg: [16, -2], leg2: [-18, -12], foot2: 60, arm: [24, 162] }),
      stand({ torso: 166, leg: [16, -2], leg2: [-18, -12], foot2: 60, arm: [132, 136] }),
    ],
    props: (j) => GEAR.lever([97, FLOOR - 1], j.hand, 4),
  },
  "lateral-raise-machine": {
    frames: [
      { view: "front", hip: [50, 62], thighScale: 0.35, armL: [8, 30], armR: [8, 30], legL: [15, 0], legR: [15, 0] },
      { view: "front", hip: [50, 62], thighScale: 0.35, armL: [82, 110], armR: [82, 110], legL: [15, 0], legR: [15, 0] },
    ],
    props: (j) => [
      ...P.pad([38, 66], [62, 66], 6),
      ...P.pad([j.elbow[0] - 2, j.elbow[1] - 2], [j.elbow[0] - 2, j.elbow[1] + 3], 3.5),
      ...P.pad([j.elbow2[0] + 2, j.elbow2[1] - 2], [j.elbow2[0] + 2, j.elbow2[1] + 3], 3.5),
    ],
  },
  "front-raise-dumbbell": { frames: [stand({ arm: [4, 2] }), stand({ arm: [92, 90] })], props: (j) => P.dumbbell(j.hand) },
  "front-raise-cable": { frames: [stand({ arm: [8, 6] }), stand({ arm: [92, 90] })], props: (j) => [...P.cable(j.hand, [34, 88]), ...P.bar([j.hand[0] - 3, j.hand[1]], [j.hand[0] + 3, j.hand[1]])] },
  "front-raise-plate": { frames: [stand({ arm: [10, 8] }), stand({ arm: [96, 94] })], props: (j) => P.plate(j.tip, 6) },
  "reverse-fly-machine": {
    frames: [
      { view: "front", hip: [50, 62], thighScale: 0.35, armL: [70, -60], armR: [70, -60], legL: [15, 0], legR: [15, 0] },
      { view: "front", hip: [50, 62], thighScale: 0.35, armL: [94, 94], armR: [94, 94], legL: [15, 0], legR: [15, 0] },
    ],
    props: (j) => [...P.pad([38, 66], [62, 66], 6), ...P.pad([47, 34], [47, 58], 3), ...P.pad([53, 34], [53, 58], 3), ...P.dumbbell(j.hand, true), ...P.dumbbell(j.hand2, true)],
  },
  "cable-rear-delt-fly": {
    frames: [frontStand({ armL: [64, -50], armR: [64, -50] }), frontStand({ armL: [92, 92], armR: [92, 92] })],
    props: (j) => [...P.cable(j.hand, [92, 28]), ...P.cable(j.hand2, [8, 28])],
  },
  "barbell-shrug": {
    frames: [frontStand({ armL: [4, 0], armR: [4, 0] }), frontStand({ armL: [4, 0], armR: [4, 0], shoulderLift: 4.5 })],
    props: (j) => GEAR.frontBar(j.hand, j.hand2),
  },
  "upright-row-cable": {
    frames: [frontStand({ armL: [4, -10], armR: [4, -10] }), frontStand({ armL: [72, 228], armR: [72, 228] })],
    props: (j) => {
      const y = (j.hand[1] + j.hand2[1]) / 2;
      return [...P.cable([50, y], [50, FLOOR - 1]), ...P.bar([j.hand[0] - 4, y], [j.hand2[0] + 4, y])];
    },
  },

  // ---- Arms ----
  "ez-bar-curl": { frames: curlFrames(), props: (j) => P.plate(j.hand, 6) },
  "alternating-dumbbell-curl": {
    frames: [
      stand({ arm: [-4, 158], arm2: [4, 6] }),
      stand({ arm: [4, 6], arm2: [4, 6] }),
      stand({ arm: [4, 6], arm2: [-4, 158] }),
      stand({ arm: [4, 6], arm2: [4, 6] }),
    ],
    mode: "cycle",
    duration: 3200,
    props: (j) => [...P.dumbbell(j.hand2), ...P.dumbbell(j.hand)],
  },
  "rope-hammer-curl": { frames: curlFrames(), props: (j) => [...P.cable(j.hand, [60, FLOOR - 1]), ...GEAR.rope(j.hand)] },
  "concentration-curl": {
    frames: [
      posed({ hip: [40, 66], torso: 145, arm: [12, 4], ankle: [62, FLOOR - 1.5], legBend: "up" }),
      posed({ hip: [40, 66], torso: 145, arm: [12, 166], ankle: [62, FLOOR - 1.5], legBend: "up" }),
    ],
    props: (j) => [...P.bench(22, 48, 70), ...P.dumbbell(j.hand, true)],
  },
  "incline-dumbbell-curl": {
    frames: [seatedPlanted([48, 66], 212, { arm: [0, 0] }), seatedPlanted([48, 66], 212, { arm: [0, 156] })],
    props: (j) => [...P.bench(36, 60, 70), ...GEAR.backrest([j.hip[0] - 4, j.hip[1] + 4], [j.shoulder[0] - 5, j.shoulder[1] + 2]), ...P.dumbbell(j.hand)],
  },
  "spider-curl": {
    frames: [stand({ torso: 132, leg: [-6, -6], leg2: [-6, -6], arm: [0, 0] }), stand({ torso: 132, leg: [-6, -6], leg2: [-6, -6], arm: [0, 160] })],
    props: (j) => [...P.pad([j.hip[0] + 5, j.hip[1] + 5], [j.shoulder[0] + 5, j.shoulder[1] + 4], 4), ...P.post(j.hip[0] + 8, j.hip[1] + 6), ...P.dumbbell(j.hand)],
  },
  "cable-curl": { frames: curlFrames(), props: (j) => [...P.cable(j.hand, [62, FLOOR - 1]), ...P.bar([j.hand[0] - 3, j.hand[1]], [j.hand[0] + 3, j.hand[1]])] },
  "ez-preacher-curl": {
    frames: [seated({ torso: 170, arm: [52, 60] }), seated({ torso: 170, arm: [52, 168] })],
    props: (j) => [...P.bench(28, 52, 70), ...P.pad([j.shoulder[0] + 3, j.shoulder[1] + 6], [j.elbow[0] + 1, j.elbow[1] + 4], 4), ...P.post(j.elbow[0] - 3, j.elbow[1] + 5), ...P.plate(j.hand, 5.5)],
  },
  "reverse-curl": { frames: curlFrames({ wrist: undefined }), props: (j) => P.plate(j.hand, 6.5) },
  "rope-triceps-pushdown": {
    frames: [stand({ torso: 174, arm: [6, 150] }), stand({ torso: 174, arm: [8, 4] })],
    props: (j) => [...P.cable(j.hand, [64, 4]), ...GEAR.rope(j.hand)],
  },
  "overhead-cable-triceps-extension": {
    frames: [
      stand({ torso: 152, leg: [18, -2], leg2: [-18, -10], foot2: 60, arm: [164, 296] }),
      stand({ torso: 152, leg: [18, -2], leg2: [-18, -10], foot2: 60, arm: [154, 152] }),
    ],
    props: (j) => [...P.cable(j.hand, [8, 34]), ...GEAR.rope(j.hand, -1)],
  },
  "triceps-kickback": {
    frames: [
      stand({ torso: 104, leg: [12, -6], leg2: [-30, -80], arm: [-74, 4], arm2: [8, 0] }),
      stand({ torso: 104, leg: [12, -6], leg2: [-30, -80], arm: [-74, -74], arm2: [8, 0] }),
    ],
    props: (j) => [...P.bench(j.hand2[0] - 22, j.hand2[0] + 6, j.hand2[1] + 2), ...P.dumbbell(j.hand)],
  },
  "close-grip-bench-press": {
    ...press(false, "barbell"),
    frames: [supine({ arm: [40, 168] }), supine({ arm: [176, 180] })],
  },
  "bench-dip": {
    frames: [
      posed({ hip: [38, 64], torso: 180, hand: [33, 64], armBend: "back", ankle: [64, FLOOR - 1.5], legBend: "up", extra: { foot: 175 } }),
      posed({ hip: [40, 76], torso: 180, hand: [33, 64], armBend: "back", ankle: [64, FLOOR - 1.5], legBend: "up", extra: { foot: 175 } }),
    ],
    props: () => P.bench(10, 36, 66),
  },
  "reverse-wrist-curl": {
    frames: [seated({ torso: 160, arm: [30, 92], wrist: 60 }), seated({ torso: 160, arm: [30, 92], wrist: 130 })],
    props: (j) => [...P.bench(28, 56, 70), ...P.plate(j.tip, 5)],
  },

  // ---- Legs ----
  "smith-squat": {
    frames: [stand({ arm: [-50, 160] }), stand({ torso: 152, leg: [84, -24], leg2: [84, -24], arm: [-34, 168] })],
    props: (j) => [...GEAR.rail(j.shoulder[0] - 1), ...P.plate([j.shoulder[0] - 1, j.shoulder[1] + 1])],
  },
  "sumo-squat-dumbbell": {
    frames: [
      { view: "front", hip: [50, 57], armL: [-18, -18], armR: [-18, -18], legL: [25, 0], legR: [25, 0] },
      { view: "front", hip: [50, 64], torsoScale: 0.92, armL: [-18, -18], armR: [-18, -18], legL: [55, -25], legR: [55, -25] },
    ],
    props: (j) => P.dumbbell([(j.hand[0] + j.hand2[0]) / 2, (j.hand[1] + j.hand2[1]) / 2 + 3], true),
  },
  "pistol-squat": {
    frames: [stand({ torso: 172, leg: [0, 0], leg2: [60, 60], arm: [88, 90] }), stand({ torso: 140, leg: [104, -30], leg2: [96, 92], foot2: 140, arm: [96, 92] })],
  },
  "sissy-squat": {
    frames: [
      stand({ arm: [40, 60], anchor: { joint: "toe", at: [56, FLOOR - 1.5] } }),
      stand({ torso: 218, leg: [48, -44], leg2: [48, -44], foot: 56, arm: [100, 96], anchor: { joint: "toe", at: [56, FLOOR - 1.5] } }),
    ],
    props: () => [...P.post(80, 44), { t: "line", a: [76, 44], b: [84, 44], w: 2, tone: "propSoft" }],
  },
  "horizontal-leg-press": {
    frames: [
      posed({ hip: [36, 66], torso: 214, arm: [20, 40], ankle: [56, 54], legBend: "up", extra: { foot: 180 } }),
      posed({ hip: [36, 66], torso: 214, arm: [20, 40], ankle: [68, 58], legBend: "up", extra: { foot: 180 } }),
    ],
    props: (j) => [
      ...GEAR.backrest([j.hip[0] - 3, j.hip[1] + 4], [j.shoulder[0] - 4, j.shoulder[1] + 2]),
      ...P.bench(22, 46, 70),
      { t: "line", a: [j.ankle[0] + 3, j.ankle[1] - 9], b: [j.ankle[0] + 3, j.ankle[1] + 6], w: 3, tone: "prop" },
      { t: "line", a: [j.ankle[0] + 4, j.ankle[1]], b: [92, j.ankle[1]], w: 1.4, tone: "propSoft" },
    ],
  },
  "dumbbell-romanian-deadlift": {
    frames: [stand({ leg: [6, -4], leg2: [6, -4], arm: [6, 2] }), stand({ ...hinge(104, 14), arm: [2, 0] })],
    props: (j) => P.dumbbell(j.hand, true),
  },
  "standing-leg-curl": {
    frames: [
      stand({ torso: 172, leg: [8, 0], arm: [60, 80], anchor: { joint: "ankle2", at: GROUND } }),
      stand({ torso: 172, leg: [12, -104], foot: 100, arm: [60, 80], anchor: { joint: "ankle2", at: GROUND } }),
    ],
    props: (j) => [
      ...P.post(74, 30),
      { t: "circle", c: [j.ankle[0] - 2.5, j.ankle[1] - 1], r: 2.8, tone: "prop", fill: true },
      ...P.pad([j.knee[0] + 5, j.knee[1] - 6], [j.knee[0] + 5, j.knee[1] + 1], 3.5),
    ],
  },
  "nordic-curl": {
    frames: [
      { hip: [50, 60], torso: 180, arm: [10, 30], leg: [0, -90], foot: 0, anchor: { joint: "knee", at: [42, FLOOR - 2] } },
      { hip: [50, 60], torso: 128, arm: [62, 62], leg: [-52, -90], foot: 0, anchor: { joint: "knee", at: [42, FLOOR - 2] } },
    ],
    props: (j) => [{ t: "poly", pts: [[16, FLOOR - 1], [50, FLOOR - 1], [50, FLOOR + 2], [16, FLOOR + 2]], tone: "propSoft", fill: true }, ...P.pad([j.ankle[0] - 2, j.ankle[1] - 4], [j.ankle[0] + 3, j.ankle[1] - 4], 3.5)],
  },
  "reverse-lunge": {
    frames: [stand({ arm: [4, 2] }), stand({ torso: 174, leg: [72, -6], leg2: [-36, -96], foot2: 0, arm: [4, 2] })],
    props: (j) => [...P.dumbbell(j.hand, true), ...P.dumbbell(j.hand2, true)],
  },
  "split-squat": {
    frames: [
      posed({ hip: [48, 57], torso: 180, ankle: [60, FLOOR - 1.5], ankle2: [31, 85], legBend: "fwd", extra: { foot2: 40 } }),
      posed({ hip: [46, 70], torso: 178, ankle: [60, FLOOR - 1.5], ankle2: [31, 85], legBend: "fwd", extra: { foot2: 40 } }),
    ],
    props: (j) => [...P.dumbbell(j.hand, true), ...P.dumbbell(j.hand2, true)],
  },
  "step-up": {
    frames: [
      posed({ hip: [48, 58], torso: 172, ankle: [64, 66], ankle2: [40, FLOOR - 1.5], legBend: "fwd" }),
      posed({ hip: [62, 35], torso: 178, ankle: [64, 66], leg2: [28, -36], legBend: "fwd" }),
    ],
    props: (j) => [...GEAR.box(54, 82, 68), ...P.dumbbell(j.hand, true)],
  },
  "hip-thrust-machine": {
    frames: [
      { hip: [50, 74], torso: 232, arm: [70, 90], leg: [118, 6], foot: 90, anchor: { joint: "ankle", at: [70, FLOOR - 1.5] } },
      { hip: [50, 74], torso: 268, arm: [80, 90], leg: [92, 4], foot: 90, anchor: { joint: "ankle", at: [70, FLOOR - 1.5] } },
    ],
    props: (j) => [...P.bench(8, 30, 66), ...P.pad([j.hip[0] - 5, j.hip[1] - 5], [j.hip[0] + 5, j.hip[1] - 5], 4), { t: "line", a: [j.hip[0] + 5, j.hip[1] - 5], b: [86, FLOOR + 2], w: 2.2, tone: "propSoft" }],
  },
  "glute-bridge": {
    frames: [
      posed({ hip: [52, 85], torso: 270, arm: [90, 90], ankle: [70, FLOOR - 2], legBend: "up", extra: { head: 0 } }),
      posed({ hip: [48.5, 72], torso: 300, arm: [96, 92], ankle: [70, FLOOR - 2], legBend: "up", extra: { head: -28 } }),
    ],
    props: () => [{ t: "poly", pts: [[14, 88], [80, 88], [80, 90], [14, 90]], tone: "propSoft", fill: true }],
  },
  "cable-glute-kickback": {
    frames: [
      stand({ torso: 150, leg: [14, 4], arm: [70, 80], anchor: { joint: "ankle2", at: [48, FLOOR - 1.5] } }),
      stand({ torso: 150, leg: [-42, -24], arm: [70, 80], anchor: { joint: "ankle2", at: [48, FLOOR - 1.5] } }),
    ],
    props: (j) => [...P.post(80, 30), ...P.cable(j.ankle, [80, FLOOR - 3])],
  },
  "glute-kickback-machine": {
    frames: [
      { hip: [42, 62], torso: 95, arm: [0, 90], leg: [42, -80], leg2: [0, -90], foot: 0, foot2: 0 },
      { hip: [42, 62], torso: 95, arm: [0, 90], leg: [-100, -96], leg2: [0, -90], foot: 0, foot2: 0 },
    ],
    props: (j) => [
      ...P.pad([j.knee2[0] - 4, j.knee2[1] + 4], [j.knee2[0] + 6, j.knee2[1] + 4], 4),
      ...P.post(j.knee2[0] + 1, j.knee2[1] + 6),
      ...P.pad([j.elbow[0] - 3, j.elbow[1] + 3], [j.hand[0] + 2, j.elbow[1] + 3], 4),
      ...P.post(j.hand[0], j.elbow[1] + 5),
      { t: "line", a: [j.ankle[0] - 2, j.ankle[1] - 3], b: [j.ankle[0] - 2, j.ankle[1] + 5], w: 3, tone: "prop" },
    ],
  },
  "leg-press-calf-raise": {
    frames: [
      { hip: [40, 68], torso: 238, arm: [20, 40], leg: [128, 126], foot: 214, anchor: { joint: "hip", at: [40, 70] } },
      { hip: [40, 68], torso: 238, arm: [20, 40], leg: [128, 126], foot: 168, anchor: { joint: "hip", at: [40, 70] } },
    ],
    props: (j) => [
      { t: "line", a: [j.hip[0] + 2, j.hip[1] + 5], b: [j.shoulder[0] + 2, j.shoulder[1] + 5], w: 4, tone: "propSoft" },
      { t: "line", a: [j.hip[0] - 6, j.hip[1] + 6], b: [j.hip[0] + 10, j.hip[1] + 6], w: 4, tone: "propSoft" },
      ...P.post(j.hip[0], j.hip[1] + 6),
      { t: "line", a: [j.toe[0] - 5, j.toe[1] - 5], b: [j.toe[0] + 5, j.toe[1] + 5], w: 3, tone: "prop" },
      { t: "line", a: [56, 82], b: [94, 44], w: 1.4, tone: "propSoft" },
    ],
  },
  "donkey-calf-raise": {
    frames: [
      stand({ torso: 100, arm: [14, 30], foot: 90, anchor: { joint: "toe", at: [54, 84] } }),
      stand({ torso: 100, arm: [14, 30], foot: 136, anchor: { joint: "toe", at: [54, 84] } }),
    ],
    props: (j) => [...GEAR.box(46, 62, 85), ...P.pad([j.hip[0] - 3, j.hip[1] - 5], [j.hip[0] + 6, j.hip[1] - 5], 4), ...P.post(j.hand[0] + 2, j.hand[1])],
  },
  "cable-hip-abduction": {
    frames: [frontStand({ armL: [40, 40], legR: [3, 0] }), frontStand({ armL: [40, 40], legR: [36, 36] })],
    props: (j) => [...P.post(14, 40), ...P.cable(j.ankle2, [14, FLOOR - 3])],
  },

  // ---- Core ----
  "side-plank": {
    frames: [
      { hip: [50, 74], torso: 103, arm: [0, 90], arm2: [180, 180], leg: [-77, -77], foot: 10, anchor: { joint: "elbow", at: [70, FLOOR - 1.5] } },
      { hip: [50, 74], torso: 106, arm: [0, 90], arm2: [180, 180], leg: [-74, -74], foot: 10, anchor: { joint: "elbow", at: [70, FLOOR - 1.5] } },
    ],
    duration: 3200,
  },
  "reverse-crunch": {
    frames: [
      { hip: [52, 85], torso: 270, head: 0, arm: [90, 90], leg: [176, 92], foot: 180, anchor: { joint: "shoulder", at: [26, 85] } },
      { hip: [52, 85], torso: 292, head: -22, arm: [94, 92], leg: [222, 128], foot: 200, anchor: { joint: "shoulder", at: [26, 85] } },
    ],
    props: () => [{ t: "poly", pts: [[12, 89], [76, 89], [76, 91], [12, 91]], tone: "propSoft", fill: true }],
  },
  "bicycle-crunch": {
    frames: [
      { ...supine({ hip: [56, 84], torso: 242, arm: [200, 150], relArms: true, leg: [196, 100], leg2: [100, 96], foot: 150 }), anchor: { joint: "hip", at: [56, 84] } },
      { ...supine({ hip: [56, 84], torso: 242, arm: [200, 150], relArms: true, leg: [100, 96], leg2: [196, 100], foot: 150 }), anchor: { joint: "hip", at: [56, 84] } },
    ],
    mode: "cycle",
    duration: 1600,
  },
  "sit-up": {
    frames: [
      { ...supine({ hip: [54, 84], arm: [200, 150], relArms: true, leg: [130, 6], leg2: [130, 6] }), anchor: { joint: "hip", at: [54, 84] } },
      { ...supine({ hip: [54, 84], torso: 196, arm: [200, 150], relArms: true, leg: [130, 6], leg2: [130, 6] }), anchor: { joint: "hip", at: [54, 84] } },
    ],
    props: () => [{ t: "poly", pts: [[18, 87], [80, 87], [80, 89], [18, 89]], tone: "propSoft", fill: true }],
  },
  "v-up": {
    frames: [
      { hip: [50, 84], torso: 270, head: 0, arm: [272, 272], leg: [90, 90], foot: 180, anchor: { joint: "hip", at: [50, 84] } },
      { hip: [50, 84], torso: 218, head: 0, arm: [146, 146], leg: [142, 142], foot: 160, anchor: { joint: "hip", at: [50, 84] } },
    ],
  },
  "lying-leg-raise": {
    frames: [
      { hip: [56, 84], torso: 270, head: 0, arm: [90, 90], leg: [91, 91], foot: 180, anchor: { joint: "hip", at: [56, 84] } },
      { hip: [56, 84], torso: 270, head: 0, arm: [90, 90], leg: [178, 178], foot: 260, anchor: { joint: "hip", at: [56, 84] } },
    ],
  },
  "hanging-knee-raise": {
    frames: [
      { hip: [50, 60], torso: 180, arm: [178, 180], leg: [2, 0], anchor: { joint: "hand", at: [50, 6] } },
      { hip: [50, 60], torso: 188, arm: [176, 180], leg: [100, 4], anchor: { joint: "hand", at: [50, 6] } },
    ],
    props: () => P.pullBar([50, 6]),
  },
  "dumbbell-side-bend": {
    frames: [stand({ leg: [6, 0], leg2: [-6, 0], arm: [2, 0], arm2: [150, 250] }), stand({ torso: 162, leg: [6, 0], leg2: [-6, 0], arm: [-16, -16], arm2: [150, 250], relArms: false })],
    props: (j) => P.dumbbell(j.hand, true),
  },
  "cable-woodchopper": {
    frames: [
      frontStand({ armL: frontArmTo("L", [50, 56], [58, 13]), armR: frontArmTo("R", [50, 56], [58, 13]) }),
      frontStand({ armL: frontArmTo("L", [50, 56], [44, 50]), armR: frontArmTo("R", [50, 56], [44, 50]), legL: [8, 0], legR: [0, 0] }),
    ],
    props: (j) => P.cable([(j.hand[0] + j.hand2[0]) / 2, (j.hand[1] + j.hand2[1]) / 2], [92, 6]),
  },
  "pallof-press": {
    frames: [
      posed({ hip: [50, 56], torso: 180, hand: [58, 40], armBend: "down", leg: [6, -2], leg2: [-6, -2] }),
      posed({ hip: [50, 56], torso: 180, hand: [74, 38], armBend: "down", leg: [6, -2], leg2: [-6, -2] }),
    ],
    duration: 2600,
    props: (j) => [...P.post(14, 30), ...P.cable(j.hand, [14, 38])],
  },
  "dead-bug": {
    frames: [
      { hip: [58, 84], torso: 270, head: 0, arm: [180, 180], leg: [180, 90], foot: 180, anchor: { joint: "hip", at: [58, 84] } },
      { hip: [58, 84], torso: 270, head: 0, arm: [270, 270], arm2: [180, 180], leg: [180, 90], leg2: [92, 92], foot: 180, anchor: { joint: "hip", at: [58, 84] } },
      { hip: [58, 84], torso: 270, head: 0, arm: [180, 180], leg: [180, 90], foot: 180, anchor: { joint: "hip", at: [58, 84] } },
      { hip: [58, 84], torso: 270, head: 0, arm: [180, 180], arm2: [270, 270], leg: [92, 92], leg2: [180, 90], foot: 180, anchor: { joint: "hip", at: [58, 84] } },
    ],
    mode: "cycle",
    duration: 3600,
  },
  "mountain-climber": {
    frames: [
      { hip: [50, 70], torso: 109, arm: [0, 0], leg: [-71, -71], leg2: [84, 4], foot: 10, foot2: 60, anchor: { joint: "hand", at: [74, FLOOR - 1] } },
      { hip: [50, 70], torso: 109, arm: [0, 0], leg: [30, -75], leg2: [30, -75], foot: 30, foot2: 30, anchor: { joint: "hand", at: [74, FLOOR - 1] } },
      { hip: [50, 70], torso: 109, arm: [0, 0], leg: [84, 4], leg2: [-71, -71], foot: 60, foot2: 10, anchor: { joint: "hand", at: [74, FLOOR - 1] } },
      { hip: [50, 70], torso: 109, arm: [0, 0], leg: [30, -75], leg2: [30, -75], foot: 30, foot2: 30, anchor: { joint: "hand", at: [74, FLOOR - 1] } },
    ],
    mode: "cycle",
    duration: 1200,
  },

  // ---- Full body / conditioning ----
  thruster: {
    frames: [stand({ torso: 160, leg: [84, -32], leg2: [84, -32], arm: [96, 220] }), stand({ arm: [176, 180] })],
    duration: 1800,
    props: (j) => P.plate(j.hand),
  },
  "power-clean": {
    frames: [stand({ ...hinge(122, 62), arm: [6, 2] }), stand({ torso: 184, arm: [6, 2], foot: 120 }), stand({ torso: 170, leg: [40, -22], leg2: [40, -22], arm: [96, 222] })],
    mode: "cycle",
    duration: 2400,
    props: (j) => P.plate(j.hand),
  },
  "wall-ball": {
    frames: [stand({ torso: 152, leg: [84, -30], leg2: [84, -30], arm: [44, 150] }), stand({ arm: [162, 172] })],
    duration: 1800,
    props: (j) => [{ t: "line", a: [92, 8], b: [92, FLOOR + 2], w: 2.4, tone: "propSoft" }, { t: "line", a: [86, 14], b: [92, 14], w: 2, tone: "accent" }, ...GEAR.ball([j.hand[0] + 2, j.hand[1] - 3])],
  },
  "box-jump": {
    frames: [
      stand({ torso: 140, leg: [70, -32], leg2: [70, -32], arm: [-60, -40], anchor: { joint: "ankle", at: [34, FLOOR - 1.5] } }),
      stand({ torso: 168, leg: [70, -40], leg2: [70, -40], arm: [130, 130], anchor: { joint: "ankle", at: [50, 64] } }),
      stand({ torso: 150, leg: [64, -26], leg2: [64, -26], arm: [80, 80], anchor: { joint: "ankle", at: [66, 66] } }),
    ],
    duration: 2000,
    props: () => GEAR.box(56, 84, 68),
  },
  burpee: {
    frames: [
      stand({ arm: [170, 180], anchor: { joint: "ankle", at: [46, FLOOR - 4] } }),
      posed({ hip: [39.6, 79.2], torso: 120, hand: [68, FLOOR - 1], armBend: "back", leg: [100, -40], extra: { anchor: { joint: "ankle", at: [46, FLOOR - 1.5] } } }),
      { hip: [50, 70], torso: 109, arm: [0, 0], leg: [-71, -71], foot: 10, anchor: { joint: "ankle", at: [10, 83.5] } },
      posed({ hip: [39.6, 79.2], torso: 120, hand: [68, FLOOR - 1], armBend: "back", leg: [100, -40], extra: { anchor: { joint: "ankle", at: [46, FLOOR - 1.5] } } }),
    ],
    mode: "cycle",
    duration: 2400,
  },
  "jumping-jack": {
    frames: [frontStand(), frontStand({ hip: [50, 56.8], armL: [165, 175], armR: [165, 175], legL: [18, 0], legR: [18, 0] })],
    duration: 900,
  },
  "battle-ropes": {
    frames: [stand({ ...hinge(152, 40), arm: [70, 88] }), stand({ ...hinge(152, 40), arm: [30, 46] })],
    duration: 600,
    props: (j, t) => [...GEAR.wave(j.hand, [96, FLOOR - 3], t), ...GEAR.wave(j.hand2, [96, FLOOR - 2], t + 0.5)],
  },
  "treadmill-walk": {
    frames: runCycle({ torso: 178 }).map((p) => ({ ...p, arm: [p.arm[0] * 0.5, p.arm[1] * 0.4] as [number, number], arm2: [p.arm2![0] * 0.5, p.arm2![1] * 0.4] as [number, number], leg: [p.leg[0] * 0.7, p.leg[1] * 0.5] as [number, number], leg2: [p.leg2![0] * 0.7, p.leg2![1] * 0.5] as [number, number], hip: [50, 54.5] as Pt })),
    mode: "cycle",
    duration: 1400,
    floor: false,
    props: () => treadmill(),
  },
  "stationary-bike": {
    frames: pedalFrames([42, 50], [56, 74], 7, 130, [74, 40]),
    mode: "cycle",
    duration: 1000,
    props: (j) => [
      { t: "line", a: [24, FLOOR], b: [86, FLOOR], w: 3, tone: "propSoft" },
      { t: "line", a: [42, 54], b: [48, FLOOR], w: 2.4, tone: "propSoft" },
      { t: "line", a: [36, 53], b: [47, 53], w: 3, tone: "propSoft" },
      { t: "line", a: [56, 74], b: [76, 40], w: 2.4, tone: "propSoft" },
      { t: "line", a: [62, 80], b: [74, FLOOR], w: 2.4, tone: "propSoft" },
      { t: "circle", c: [70, 78], r: 8, tone: "propSoft", w: 2 },
      { t: "circle", c: [56, 74], r: 2, tone: "prop", fill: true },
      { t: "line", a: [56, 74], b: j.ankle, w: 1.4, tone: "prop" },
      ...GEAR.handle([76, 40]),
    ],
  },
  elliptical: {
    frames: [0, 1, 2, 3].map((k) => {
      const a = rad(k * 90);
      return posed({
        hip: [46, 50],
        torso: 176,
        hand: [62 + 6 * Math.cos(a + Math.PI), 46],
        hand2: [62 + 6 * Math.cos(a), 46],
        armBend: "down",
        ankle: [48 + 10 * Math.cos(a), 80 + 3 * Math.sin(a)],
        ankle2: [48 - 10 * Math.cos(a), 80 - 3 * Math.sin(a)],
        legBend: "fwd",
      });
    }),
    mode: "cycle",
    duration: 1400,
    props: (j) => [
      { t: "line", a: [20, FLOOR], b: [80, FLOOR], w: 3, tone: "propSoft" },
      { t: "line", a: [74, 40], b: [80, FLOOR], w: 2.4, tone: "propSoft" },
      { t: "line", a: [j.hand2[0], j.hand2[1]], b: [70, 74], w: 2, tone: "propSoft" },
      { t: "line", a: [j.ankle[0] - 4, j.ankle[1] + 2], b: [j.ankle[0] + 6, j.ankle[1] + 2], w: 2.4, tone: "prop" },
      { t: "line", a: [j.hand[0], j.hand[1]], b: [70, 74], w: 2.2, tone: "prop" },
    ],
  },
};

/** Spec for a built-in exercise id (`lib:<slug>`): its own figure, or a close relative's (LOOKS_LIKE). */
export function figureFor(exerciseId: string): FigureSpec | undefined {
  if (!exerciseId.startsWith("lib:")) return undefined;
  const slug = exerciseId.slice(4);
  return FIGURES[slug] ?? FIGURES[LOOKS_LIKE[slug] ?? ""];
}
