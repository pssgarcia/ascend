// The drawing kit behind the exercise figures (figures.ts, moreFigures.ts). A 2D stick figure is posed with joint angles; every exercise is a
// short list of key poses plus the equipment around it, interpolated over time. Everything here is original
// work for this project (no third-party artwork). Pure functions: the same output feeds the app's SVG renderer
// and the QA script that renders contact sheets.
//
// Coordinates: 100 x 100 box, y grows downwards, floor at y = FLOOR.
// Side view angles (degrees, absolute): 0 = pointing down, 90 = pointing right (the way the figure faces),
// 180 = up, 270 (or -90) = left. Front view limb angles: 0 = down, positive = away from the body's midline.

export const FLOOR = 90;

const L = { torso: 26, neck: 4, head: 5.5, upper: 13, fore: 12, hand: 3.5, thigh: 17, shin: 16, foot: 5.5 };

export type Pt = [number, number];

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
  /** Turns the whole figure clockwise by this many degrees (leaning or lying sideways); limb angles stay relative to the body. */
  tilt?: number;
  /** Translate the tilted figure so this joint lands on this point. */
  anchor?: { joint: JointName; at: Pt };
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
  /** Cycle mode only: constant speed, and limbs that go full circle keep turning the same way from the last frame to the first. */
  spin?: boolean;
  /** Scales the drawing by `scale` around `at`, for movements that would not fit the box (or are too small in it). */
  zoom?: { scale: number; at: Pt };
}

export const rad = (d: number) => (d * Math.PI) / 180;
const v = (deg: number, len: number): Pt => [Math.sin(rad(deg)) * len, Math.cos(rad(deg)) * len];
const add = (p: Pt, q: Pt): Pt => [p[0] + q[0], p[1] + q[1]];
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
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

type Move = (p: Pt) => Pt;
const moveJoints = (j: Joints, move: Move): Joints =>
  Object.fromEntries(Object.entries(j).map(([k, p]) => [k, typeof p === "string" ? p : move(p as Pt)])) as Joints;

/** How a front pose's tilt and anchor place the upright figure in the box. */
function placement(p: FrontPose, j: Joints): Move {
  const c = Math.cos(rad(p.tilt ?? 0));
  const s = Math.sin(rad(p.tilt ?? 0));
  const turn: Move = ([x, y]) => [p.hip[0] + (x - p.hip[0]) * c - (y - p.hip[1]) * s, p.hip[1] + (x - p.hip[0]) * s + (y - p.hip[1]) * c];
  if (!p.anchor) return turn;
  const from = turn(j[p.anchor.joint]);
  const d: Pt = [p.anchor.at[0] - from[0], p.anchor.at[1] - from[1]];
  return (q) => add(turn(q), d);
}

export function joints(p: Pose): Joints {
  if (p.view !== "front") return sideJoints(p as SidePose);
  const j = frontJoints(p);
  return p.tilt || p.anchor ? moveJoints(j, placement(p, j)) : j;
}

function lerpPose(a: Pose, b: Pose, t: number, shortest = false): Pose {
  const turn = (x: number, y: number) => lerp(x, shortest ? x + ((((y - x + 180) % 360) + 360) % 360) - 180 : y, t);
  const pair = (x: [number, number], y: [number, number]): [number, number] => [turn(x[0], y[0]), turn(x[1], y[1])];
  const anchor = a.anchor && b.anchor ? { joint: a.anchor.joint, at: lerpPt(a.anchor.at, b.anchor.at, t) } : a.anchor ?? b.anchor;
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
      tilt: lerp(a.tilt ?? 0, b.tilt ?? 0, t),
      anchor,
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
    anchor,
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
  return lerpPose(f[i]!, f[(i + 1) % f.length]!, spec.spin ? k - i : ease(k - i), spec.spin);
}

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
export function spot(a: Pt, b: Pt, f: number, off: number, rx: number, ry: number, torso = false): MuscleSpot {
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

/** Shapes moved by `move` (a similarity that turns by `turn` degrees and scales by `k`). */
function moveShapes(shapes: Shape[], move: Move, turn: number, k: number): Shape[] {
  return shapes.map((s): Shape => {
    switch (s.t) {
      case "line":
        return { ...s, a: move(s.a), b: move(s.b), w: s.w * k };
      case "limb":
        return { ...s, a: move(s.a), b: move(s.b), ra: s.ra * k, rb: s.rb * k };
      case "circle":
        return { ...s, c: move(s.c), r: s.r * k, w: s.w === undefined ? undefined : s.w * k };
      case "ball":
        return { ...s, c: move(s.c), r: s.r * k };
      case "muscle":
        return { ...s, c: move(s.c), rx: s.rx * k, ry: s.ry * k, rot: s.rot + turn };
      case "poly":
        return { ...s, pts: s.pts.map(move), w: s.w === undefined ? undefined : s.w * k };
      case "path": {
        const pts = s.pts.map(move);
        return { ...s, pts, d: smoothPath(pts), axis: [move(s.axis[0]), move(s.axis[1])] };
      }
    }
  });
}

/** Shapes for one exercise at phase t, back to front. Secondary muscles glow softer than the primary one. */
export function draw(spec: FigureSpec, t: number, primaryMuscle: string, secondaryMuscles: readonly string[] = []): Shape[] {
  const pose = poseAt(spec, t);
  const j = joints(pose);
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
  if (pose.view === "front" && (pose.tilt || pose.anchor)) {
    const upright = frontJoints(pose);
    out.push(...moveShapes(body(upright, muscles), placement(pose, upright), pose.tilt ?? 0, 1));
  } else {
    out.push(...body(j, muscles));
  }
  out.push(...props.filter((p) => p.tone !== "propSoft"));
  if (!spec.zoom) return out;
  const { scale, at } = spec.zoom;
  // the floor line keeps its full width
  return out.map((s) => (s.tone === "floor" ? s : moveShapes([s], (p) => [at[0] + (p[0] - at[0]) * scale, at[1] + (p[1] - at[1]) * scale], 0, scale)[0]!));
}

export const P = {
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

export const GROUND: Pt = [50, FLOOR - 1.5];
export const stand = (o: Partial<SidePose> = {}): SidePose => ({ hip: [50, 56], torso: 180, arm: [4, 2], leg: [0, 0], leg2: [0, 0], anchor: { joint: "ankle", at: GROUND }, ...o });
export const seated = (o: Partial<SidePose> = {}): SidePose => ({ hip: [44, 66], torso: 180, arm: [4, 2], leg: [90, 0], foot: 90, ...o });
export const supine = (o: Partial<SidePose> = {}): SidePose => ({ hip: [60, 62], torso: 270, head: 0, arm: [90, 180], leg: [62, 0], leg2: [62, 0], foot: 90, ...o });
export const frontStand = (o: Partial<FrontPose> = {}): FrontPose => ({ view: "front", hip: [50, 56], armL: [8, 4], armR: [8, 4], legL: [3, 0], legR: [3, 0], ...o });

export const bothHands = (j: Joints, f: (p: Pt) => Shape[]) => [...f(j.hand2), ...f(j.hand)];
export const runCycle = (o: Partial<SidePose>): SidePose[] => [
  stand({ torso: 172, arm: [-35, 60], arm2: [40, 120], leg: [35, -10], leg2: [-25, -60], foot2: 30, hip: [50, 54], anchor: undefined, ...o }),
  stand({ torso: 172, arm: [0, 80], arm2: [0, 80], leg: [5, -50], leg2: [-5, 0], foot: 40, hip: [50, 52], anchor: undefined, ...o }),
  stand({ torso: 172, arm: [40, 120], arm2: [-35, 60], leg: [-25, -60], leg2: [35, -10], foot: 30, hip: [50, 54], anchor: undefined, ...o }),
  stand({ torso: 172, arm: [0, 80], arm2: [0, 80], leg: [-5, 0], leg2: [5, -50], foot2: 40, hip: [50, 52], anchor: undefined, ...o }),
];

// Bench press family: lying on a flat or inclined bench, pressing up.
export function press(incline: boolean, weight: "barbell" | "dumbbell"): FigureSpec {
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
export const hinge = (torso: number, knee: number): Partial<SidePose> => ({ torso, leg: [knee, -knee * 0.6], leg2: [knee, -knee * 0.6] });

// --- Reaching: two-segment chains solved for an end point (keeps feet planted and hands on the handles) ---

const deg = (r: number) => (r * 180) / Math.PI;
/** Absolute angle (this file's convention) of the direction a -> b. */
const angleTo = (a: Pt, b: Pt) => deg(Math.atan2(b[0] - a[0], b[1] - a[1]));
type Bend = "fwd" | "back" | "up" | "down";

/** Angles [first, second] of a chain from `from` that ends at `to` (or as close as it reaches). */
export function reach(from: Pt, to: Pt, l1: number, l2: number, bend: Bend): [number, number] {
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
export const legTo = (hip: Pt, ankle: Pt, bend: Bend = "fwd") => reach(hip, ankle, L.thigh, L.shin, bend);
export const armTo = (shoulder: Pt, hand: Pt, bend: Bend = "down") => reach(shoulder, hand, L.upper, L.fore, bend);
/** Front view arm angles for a hand target (left arm angles are mirrored). */
export function frontArmTo(side: "L" | "R", hip: Pt, hand: Pt, bend: Bend = "down", torsoScale = 1): [number, number] {
  const s: Pt = [hip[0] + (side === "L" ? -8.5 : 8.5), hip[1] - L.torso * torsoScale];
  const [a, b] = reach(s, hand, L.upper, L.fore, bend);
  return side === "L" ? [-a, -b] : [a, b];
}

/** Side pose with an explicit hip, the arms reaching `hand` (and `hand2`) and the feet planted on `ankle` (and `ankle2`). */
export function posed(o: {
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
export const seatedPlanted = (hip: Pt, torso: number, o: Omit<Parameters<typeof posed>[0], "hip" | "torso" | "ankle"> = {}) =>
  posed({ hip, torso, ankle: [hip[0] + 17, FLOOR - 1.5], legBend: "up", ...o });

/**
 * Straight body from the feet (`ankle`) to the shoulders, as in a plank or push up, with the hands on `hand`.
 * The body angle is the one that puts the shoulders `armReach` away from the hands.
 */
export function plankOn(ankle: Pt, hand: Pt, armReach: number, range: [number, number], extra: Partial<SidePose> = {}, elbow: Bend = "back"): SidePose {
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

export const curlFrames = (o: Partial<SidePose> = {}): SidePose[] => [stand({ arm: [4, 6], ...o }), stand({ arm: [-4, 158], ...o })];
export const withProps = (spec: FigureSpec, more: (j: Joints, t: number) => Shape[]): FigureSpec => ({ ...spec, props: (j, t) => [...more(j, t), ...(spec.props?.(j, t) ?? [])] });

export const GEAR = {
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

export const flatBench = () => P.bench(16, 70, 66);
export const seatProps = (x1 = 28, x2 = 56, top = 70, back = true): Shape[] => [...P.bench(x1, x2, top), ...(back ? GEAR.backrest([x1 + 4, top], [x1 + 2, top - 36]) : [])];

/** Seated cable pulldown family: the bar comes down from overhead to the chest. */
export function pulldown(endArm: [number, number], endTorso: number, grip: (hand: Pt) => Shape[]): FigureSpec {
  return {
    frames: [seated({ torso: 176, arm: [178, 180], arm2: [178, 180] }), seated({ torso: endTorso, arm: endArm, arm2: endArm })],
    props: (j) => [...P.bench(30, 58, 70), ...P.pad([j.knee[0] - 2, j.knee[1] - 5], [j.knee[0] + 3, j.knee[1] - 5], 4), ...P.cable(j.hand, [j.hand[0], 4]), ...grip(j.hand)],
  };
}

/** Lying on a bench seen from the feet (fly movements): the torso is foreshortened, the arms open out to the sides. */
export const feetView = (torsoScale: number, armL: [number, number]): FrontPose => ({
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
export const pedalFrames = (hip: Pt, crank: Pt, r: number, torso: number, hand: Pt): SidePose[] =>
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

export const treadmill = (): Shape[] => [
  { t: "poly", pts: [[10, FLOOR - 1], [82, FLOOR - 1], [86, FLOOR + 3], [10, FLOOR + 3]], tone: "propSoft", fill: true },
  { t: "line", a: [80, FLOOR - 1], b: [74, 40], w: 2.4, tone: "propSoft" },
  { t: "line", a: [74, 40], b: [64, 44], w: 3, tone: "propSoft" },
];
