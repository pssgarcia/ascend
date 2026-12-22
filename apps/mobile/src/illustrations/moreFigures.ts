// Figures for the built-in exercises that have no RepDB picture (D128), so the drawing is the only thing the
// person sees: each one shows its own movement and equipment, never a relative's.

import {
  bothHands,
  curlFrames,
  feetView,
  flatBench,
  FLOOR,
  frontArmTo,
  frontStand,
  GEAR,
  hinge,
  P,
  pedalFrames,
  plankOn,
  posed,
  press,
  rad,
  reach,
  runCycle,
  seated,
  seatedPlanted,
  seatProps,
  spot,
  stand,
  supine,
  type FigureSpec,
  type FrontPose,
  type Joints,
  type Pt,
  type Shape,
  type SidePose,
} from "./figureKit";

type Pair = [number, number];

const G = {
  band: (a: Pt, b: Pt): Shape[] => [{ t: "line", a, b, w: 1.8, tone: "accent" }],
  strap: (a: Pt, b: Pt): Shape[] => [{ t: "line", a, b, w: 1.2, tone: "prop" }],
  wall: (x: number): Shape[] => [{ t: "line", a: [x, 6], b: [x, FLOOR + 2], w: 3, tone: "propSoft" }],
  mat: (x1: number, x2: number): Shape[] => [{ t: "poly", pts: [[x1, FLOOR], [x2, FLOOR], [x2, FLOOR + 2], [x1, FLOOR + 2]], tone: "propSoft", fill: true }],
  /** Machine arm from a pivot to the handle, with the plate loaded near the pivot. */
  plateArm: (pivot: Pt, hand: Pt): Shape[] => [
    ...P.post(pivot[0], pivot[1]),
    { t: "line", a: hand, b: pivot, w: 2.2, tone: "propSoft" },
    ...P.plate([pivot[0] + (hand[0] - pivot[0]) * 0.25, pivot[1] + (hand[1] - pivot[1]) * 0.25], 6),
    ...GEAR.handle(hand),
  ],
  shortBar: (h: Pt): Shape[] => P.bar([h[0] - 3, h[1]], [h[0] + 3, h[1]]),
  /** Straight bar through both hands (front view). */
  frontGrip: (j: Joints, over: number): Shape[] => {
    const y = (j.hand[1] + j.hand2[1]) / 2;
    return P.bar([Math.min(j.hand[0], j.hand2[0]) - over, y], [Math.max(j.hand[0], j.hand2[0]) + over, y]);
  },
};

/** Pad along the front (+) or back (-) of the torso, between fractions `f1` and `f2` of its length. */
const torsoPad = (j: Joints, off: number, f1 = 0.15, f2 = 0.95): Shape[] =>
  P.pad(spot(j.hip, j.shoulder, f1, off, 0, 0, true).c, spot(j.hip, j.shoulder, f2, off, 0, 0, true).c, 4);
const mid = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

const HOLD_BAR: Pair = [-50, 160];
const shoulderPlate = (j: Joints) => P.plate([j.shoulder[0] - 1, j.shoulder[1] + 1]);
/** Forward/back stance for standing cable and band work. */
const split = (o: Partial<SidePose>): SidePose => stand({ leg: [18, -2], leg2: [-16, -10], foot2: 60, anchor: { joint: "ankle", at: [57, FLOOR - 1.5] }, ...o });
const kneeling = (o: Partial<SidePose>): SidePose => ({ hip: [46, 71], torso: 180, arm: [4, 2], leg: [0, -90], foot: -90, anchor: { joint: "knee", at: [46, FLOOR - 2] }, ...o });
const floorSit = (o: Partial<SidePose>): SidePose => ({ hip: [32, 85], torso: 178, arm: [4, 2], leg: [90, 90], foot: 175, ...o });
const allFours = (leg: Pair): SidePose => ({ hip: [42, 71], torso: 106, head: 0, arm: [0, 0], leg, leg2: [0, -90], foot: leg[1] - 10, foot2: -90 });
const frontSeated = (armL: Pair, armR: Pair = armL): FrontPose => ({ view: "front", hip: [50, 62], thighScale: 0.35, armL, armR, legL: [15, 0], legR: [15, 0] });
const frontSeat = (): Shape[] => P.pad([38, 66], [62, 66], 6);
const frontBack = (): Shape[] => [{ t: "poly", pts: [[38, 30], [62, 30], [62, 62], [38, 62]], tone: "propSoft", fill: true }];
const HAND_ON_HIP: Pair = [42, -48];

/** Front pose with the feet planted on `left` and `right`; the knees point outwards. */
function planted(hip: Pt, left: Pt, right: Pt, o: Partial<FrontPose> = {}): FrontPose {
  const l = reach([hip[0] - 5, hip[1]], left, 17, 16, "back");
  const r = reach([hip[0] + 5, hip[1]], right, 17, 16, "fwd");
  return frontStand({ hip, legL: [-l[0], -l[1]], legR: r, ...o });
}

const walkCycle = (o: Partial<SidePose> = {}): SidePose[] =>
  runCycle({ torso: 178, ...o }).map((p): SidePose => ({
    ...p,
    arm: o.arm ?? [p.arm[0] * 0.5, p.arm[1] * 0.4],
    arm2: o.arm2 ?? o.arm ?? [p.arm2![0] * 0.5, p.arm2![1] * 0.4],
    leg: [p.leg[0] * 0.7, p.leg[1] * 0.5],
    leg2: [p.leg2![0] * 0.7, p.leg2![1] * 0.5],
    hip: [50, 54.5],
  }));

/** Straight-arm plank: shoulders above the hands. */
const HIGH_PLANK: SidePose = { hip: [49.4, 72.5], torso: 109, arm: [0, 0], leg: [-71, -71], foot: 10 };

/** Lying on one side, propped on the elbow (front view turned on its side, head to the left). */
const sideLying = (tilt: number, legL: Pair, legR: Pair, elbow: Pt = [30, FLOOR - 1.5]): FrontPose => ({
  view: "front",
  hip: [50, 74],
  tilt,
  armL: [-tilt, 90 - tilt],
  armR: [180 + tilt, 180 + tilt],
  legL,
  legR,
  anchor: { joint: "elbow", at: elbow },
});

const HANG: Pt = [50, 15];
const floorCrunch = (torso: number, arm: Pair, relArms = true, o: Partial<SidePose> = {}): SidePose => ({
  ...supine({ hip: [54, 84], torso, arm, relArms, leg: [130, 6], leg2: [130, 6] }),
  anchor: { joint: "hip", at: [54, 84] },
  ...o,
});

const stepUpFrames = (arm: Pair): SidePose[] => [
  posed({ hip: [48, 58], torso: 172, arm, ankle: [64, 66], ankle2: [40, FLOOR - 1.5], legBend: "fwd" }),
  posed({ hip: [62, 35], torso: 178, arm, ankle: [64, 66], leg2: [28, -36], legBend: "fwd" }),
];
const STEP_ZOOM = { scale: 0.82, at: [58, FLOOR] as Pt };
const OVERHEAD_ZOOM = { scale: 0.86, at: [50, FLOOR] as Pt };

/** Tyre lying on the floor, tipped up around its far edge. */
const TYRE_PIVOT: Pt = [88, FLOOR];
const tyreGrip = (deg: number): Pt => [TYRE_PIVOT[0] - 34 * Math.cos(rad(deg)), TYRE_PIVOT[1] - 34 * Math.sin(rad(deg))];

/** Jump rope seen from the front: `turn` 0 = overhead, 0.5 = under the feet. */
const rope = (j: Joints, turn: number, w = 1): Shape[] => {
  const sag = -Math.cos(2 * Math.PI * turn);
  const y0 = (j.tip[1] + j.tip2[1]) / 2;
  const depth = sag > 0 ? FLOOR + 2 - y0 : y0 - 6;
  const n = 16;
  const at = (i: number): Pt => {
    const u = i / n;
    const bow = 4 * u * (1 - u);
    return [j.tip[0] + (j.tip2[0] - j.tip[0]) * u, y0 + sag * depth * Math.sqrt(bow)];
  };
  return Array.from({ length: n }, (_, i): Shape => ({ t: "line", a: at(i), b: at(i + 1), w, tone: "accent" }));
};

const jumpRopeFrames = (height: number): FrontPose[] => [
  frontStand({ armL: [30, 50], armR: [30, 50] }),
  frontStand({ hip: [50, 56 - height], armL: [32, 54], armR: [32, 54], legL: [6, -6], legR: [6, -6] }),
];

const GUARD: Pair = [30, 150];
const punch = (near: Pair, far: Pair, torso: number): SidePose => split({ torso, arm: near, arm2: far, leg: [22, -6], leg2: [-20, -16] });
const PUNCHES = [punch(GUARD, [92, 92], 168), punch(GUARD, GUARD, 174), punch([92, 92], GUARD, 168), punch(GUARD, GUARD, 174)];

const slopeY = (x: number) => FLOOR + 1 - (x - 10) * 0.12;

export const MORE_FIGURES: Record<string, FigureSpec> = {
  // --- Chest ---
  "decline-chest-press-machine": {
    frames: [seatedPlanted([44, 66], 184, { hand: [55, 52], armBend: "back" }), seatedPlanted([44, 66], 184, { hand: [64, 55], armBend: "back" })],
    props: (j) => [...seatProps(28, 56, 70), ...P.post(80, 34), { t: "line", a: j.hand, b: [80, 34], w: 2.2, tone: "propSoft" }, ...GEAR.handle(j.hand)],
  },
  "hex-press": {
    frames: [
      { ...feetView(0.3, [0, 0]), armL: frontArmTo("L", [50, 68], [46, 60], "down", 0.3), armR: frontArmTo("R", [50, 68], [54, 60], "down", 0.3) },
      { ...feetView(0.3, [0, 0]), armL: frontArmTo("L", [50, 68], [47, 37], "back", 0.3), armR: frontArmTo("R", [50, 68], [53, 37], "fwd", 0.3) },
    ],
    props: (j) => [
      { t: "poly", pts: [[40, 59], [60, 59], [60, 69], [40, 69]], tone: "propSoft", fill: true },
      ...P.post(50, 68),
      ...P.dumbbell([j.hand[0] - 0.4, j.hand[1]], true),
      ...P.dumbbell([j.hand2[0] + 0.4, j.hand2[1]], true),
    ],
  },
  "plate-loaded-chest-press": {
    frames: [seatedPlanted([44, 66], 180, { hand: [56, 47], armBend: "down" }), seatedPlanted([44, 66], 180, { hand: [68, 42], armBend: "down" })],
    props: (j) => [...seatProps(28, 56, 70), ...G.plateArm([84, 20], j.hand)],
  },
  "incline-plate-loaded-chest-press": {
    frames: [seatedPlanted([44, 66], 194, { hand: [52, 38], armBend: "down" }), seatedPlanted([44, 66], 194, { hand: [56, 24], armBend: "down" })],
    props: (j) => [...P.bench(30, 56, 70), ...torsoPad(j, -8, 0, 1.1), ...G.plateArm([84, 14], j.hand)],
  },
  "reverse-grip-bench-press": {
    ...press(false, "barbell"),
    frames: [supine({ arm: [46, 168] }), supine({ arm: [172, 178] })],
  },
  "high-cable-fly": {
    frames: [frontStand({ armL: [138, 122], armR: [138, 122] }), frontStand({ armL: [16, -30], armR: [16, -30] })],
    props: (j) => [...P.cable(j.hand, [6, 5]), ...P.cable(j.hand2, [94, 5])],
  },
  "seated-cable-fly": {
    frames: [frontSeated([92, 92]), frontSeated([70, -60])],
    props: (j) => [...frontSeat(), ...frontBack(), ...P.post(6, 36), ...P.post(94, 36), ...P.cable(j.hand, [6, 36]), ...P.cable(j.hand2, [94, 36])],
  },
  "single-arm-cable-fly": {
    frames: [frontStand({ armL: HAND_ON_HIP, armR: [120, 100] }), frontStand({ armL: HAND_ON_HIP, armR: [30, -40] })],
    props: (j) => P.cable(j.hand2, [94, 10]),
  },
  "incline-cable-fly": {
    frames: [feetView(0.55, [84, 104]), feetView(0.55, [166, 194])],
    props: (j) => [
      { t: "poly", pts: [[39, j.shoulder[1] - 4], [61, j.shoulder[1] - 4], [61, j.hip[1] + 1], [39, j.hip[1] + 1]], tone: "propSoft", fill: true },
      ...P.post(50, j.hip[1]),
      ...P.cable(j.hand, [6, FLOOR - 2]),
      ...P.cable(j.hand2, [94, FLOOR - 2]),
    ],
  },
  "medicine-ball-chest-pass": {
    frames: [split({ arm: [20, 128], torso: 178 }), split({ arm: [84, 88], torso: 170 })],
    duration: 1800,
    props: (j, t) => {
      // the ball leaves the hands at full reach, hits the wall and comes back
      const flight = Math.max(0, 1 - Math.abs(t - 0.5) / 0.14);
      const from: Pt = [j.tip[0] + 4, j.tip[1]];
      return [...G.wall(96), ...GEAR.ball([from[0] + (89 - from[0]) * flight, from[1] - 2 * flight], 5.5)];
    },
  },
  "band-chest-press": {
    frames: [split({ arm: [-50, 90], torso: 174 }), split({ arm: [82, 90], torso: 174 })],
    props: (j) => [...P.post(10, 20), ...G.band([10, 36], j.hand)],
  },
  "band-chest-fly": {
    frames: [frontStand({ armL: [90, 92], armR: [90, 92] }), frontStand({ armL: [66, -58], armR: [66, -58] })],
    props: (j) => [...P.post(5, 20), ...P.post(95, 20), ...G.band([5, 32], j.hand), ...G.band([95, 32], j.hand2)],
  },
  "suspension-push-up": {
    frames: [25, 20, 14].map((r) => plankOn([18, 83.5], [72, 70], r, [5, 70])),
    props: (j) => [...G.strap(j.hand, [74, 2]), ...G.shortBar(j.hand)],
  },
  "suspension-chest-fly": {
    frames: [frontStand({ armL: [70, -62], armR: [70, -62] }), frontStand({ hip: [50, 60], torsoScale: 0.88, armL: [92, 96], armR: [92, 96], legL: [3, 0], legR: [3, 0] })],
    props: (j) => [...G.strap([50, 2], j.hand), ...G.strap([50, 2], j.hand2)],
  },

  // --- Back ---
  "seal-row": {
    frames: [
      { hip: [43, 50], torso: 90, arm: [0, 0], leg: [-90, -90], foot: -70 },
      { hip: [43, 50], torso: 90, arm: [-66, 24], leg: [-90, -90], foot: -70 },
    ],
    props: (j) => [...P.bench(12, 77, 56), ...P.plate(j.hand)],
  },
  "t-bar-row-machine": {
    frames: [stand({ ...hinge(130, 26), arm: [10, 6] }), stand({ ...hinge(130, 26), arm: [-52, 40] })],
    props: (j) => [
      ...torsoPad(j, 8, 0.35, 0.95),
      { t: "line", a: spot(j.hip, j.shoulder, 0.6, 9, 0, 0, true).c, b: [84, FLOOR + 1], w: 2.4, tone: "propSoft" },
      { t: "line", a: [30, FLOOR + 1], b: [92, FLOOR + 1], w: 2.4, tone: "propSoft" },
      ...GEAR.lever([92, FLOOR - 2], j.hand, 4),
    ],
  },
  "landmine-row": {
    frames: [
      stand({ torso: 116, leg: [34, -8], leg2: [-24, -30], foot2: 50, arm: [2, 0], arm2: [22, -14] }),
      stand({ torso: 116, leg: [34, -8], leg2: [-24, -30], foot2: 50, arm: [-66, 24], arm2: [22, -14] }),
    ],
    props: (j) => GEAR.lever([6, FLOOR - 1], j.hand),
  },
  "plate-loaded-row": {
    frames: [seatedPlanted([40, 66], 172, { hand: [70, 50] }), seatedPlanted([40, 66], 172, { hand: [56, 50], armBend: "back" })],
    props: (j) => [...P.bench(26, 52, 70), ...torsoPad(j, 8, 0.4, 1), ...G.plateArm([86, 16], j.hand)],
  },
  "low-row-machine": {
    frames: [seatedPlanted([40, 66], 170, { hand: [62, 58] }), seatedPlanted([40, 66], 176, { hand: [50, 56], armBend: "back" })],
    props: (j) => [...P.bench(26, 52, 70), ...torsoPad(j, 8, 0.45, 1), { t: "line", a: j.hand, b: [86, 80], w: 2.2, tone: "propSoft" }, ...P.post(86, 80), ...P.plate([84, 79], 5), ...GEAR.handle(j.hand)],
  },
  "wide-grip-lat-pulldown": {
    frames: [frontSeated([146, 160]), frontSeated([48, 150])],
    props: (j) => {
      const y = (j.hand[1] + j.hand2[1]) / 2;
      return [...frontSeat(), ...P.cable([50, y], [50, 3]), ...G.frontGrip(j, 5)];
    },
  },
  "lat-pulldown-machine": {
    frames: [seatedPlanted([42, 66], 178, { hand: [54, 18], armBend: "fwd" }), seatedPlanted([42, 66], 174, { hand: [54, 40], armBend: "back" })],
    props: (j) => [...P.bench(28, 56, 70), ...P.pad([j.knee[0] - 2, j.knee[1] - 5], [j.knee[0] + 3, j.knee[1] - 5], 4), ...G.plateArm([88, 12], j.hand)],
  },
  "machine-pullover": {
    frames: [seated({ torso: 184, arm: [196, 166] }), seated({ torso: 184, arm: [34, 40] })],
    props: (j) => [
      ...P.bench(28, 56, 70),
      ...torsoPad(j, -8, 0, 1.1),
      { t: "line", a: j.shoulder, b: j.hand, w: 2.4, tone: "propSoft" },
      ...P.pad([j.elbow[0] - 1, j.elbow[1] - 1], [j.elbow[0] + 1, j.elbow[1] + 1], 6),
      ...GEAR.handle(j.hand),
    ],
  },
  "band-lat-pulldown": {
    frames: [kneeling({ torso: 176, arm: [170, 176] }), kneeling({ torso: 170, arm: [20, 164] })],
    props: (j) => [...P.bar([44, 4], [72, 4]), ...G.band(j.hand, [58, 4])],
  },
  "band-row": {
    frames: [floorSit({ torso: 170, arm: [74, 78] }), floorSit({ torso: 184, arm: [-58, 80] })],
    props: (j) => G.band(j.hand, [j.ankle[0] + 2, j.ankle[1] - 3]),
  },
  "assisted-chin-up": {
    frames: [
      { hip: [50, 60], torso: 178, arm: [180, 182], leg: [12, -90], anchor: { joint: "hand", at: HANG } },
      { hip: [50, 60], torso: 172, arm: [10, 176], leg: [12, -90], anchor: { joint: "hand", at: HANG } },
    ],
    props: (j) => [...P.pullBar(HANG), ...P.pad([j.knee[0] - 8, j.knee[1] + 4], [j.knee[0] + 4, j.knee[1] + 4], 4), ...P.post(j.knee[0] - 6, j.knee[1] + 6)],
  },
  "dead-hang": {
    frames: [
      { hip: [50, 60], torso: 181, arm: [180, 180], leg: [1, 0], foot: 50, anchor: { joint: "hand", at: [50, 6] } },
      { hip: [50, 60], torso: 178, arm: [179, 180], leg: [-3, -5], foot: 45, anchor: { joint: "hand", at: [50, 6] } },
    ],
    duration: 3600,
    props: () => P.pullBar([50, 6]),
  },
  "snatch-grip-deadlift": {
    frames: [
      { view: "front", hip: [50, 67], torsoScale: 0.35, thighScale: 0.32, armL: [38, 38], armR: [38, 38], legL: [20, 0], legR: [20, 0] },
      frontStand({ armL: [36, 36], armR: [36, 36], legL: [4, 0], legR: [4, 0] }),
    ],
    props: (j) => GEAR.frontBar(j.hand, j.hand2),
  },
  "smith-deadlift": {
    frames: [stand({ ...hinge(122, 62), arm: [6, 2] }), stand({ arm: [6, 2] })],
    props: (j) => [...GEAR.rail(j.hand[0]), ...P.plate(j.hand)],
  },
  "reverse-hyperextension": {
    frames: [
      { hip: [42, 46], torso: 90, arm: [16, 40], leg: [4, 0], foot: 60 },
      { hip: [42, 46], torso: 90, arm: [16, 40], leg: [-88, -90], foot: -60 },
    ],
    props: (j) => [
      ...P.pad([44, 53], [70, 53], 5),
      ...P.post(48, 54),
      ...P.post(68, 54),
      { t: "line", a: [48, 58], b: j.ankle, w: 1.6, tone: "propSoft" },
      { t: "circle", c: [j.ankle[0], j.ankle[1]], r: 2.8, tone: "prop", fill: true },
    ],
  },
  "trap-bar-shrug": {
    frames: [frontStand({ armL: [16, 4], armR: [16, 4] }), frontStand({ armL: [16, 4], armR: [16, 4], shoulderLift: 4.5 })],
    props: (j) => {
      const y = (j.tip[1] + j.tip2[1]) / 2;
      const [l, r] = [j.tip[0], j.tip2[0]];
      return [
        { t: "poly", pts: [[l - 4, y], [l + 6, y + 4], [r - 6, y + 4], [r + 4, y]], tone: "prop", w: 1.6 },
        ...GEAR.handle(j.hand),
        ...GEAR.handle(j.hand2),
        { t: "line", a: [l - 13, y], b: [l - 4, y], w: 1.8, tone: "prop" },
        { t: "line", a: [r + 4, y], b: [r + 13, y], w: 1.8, tone: "prop" },
        { t: "line", a: [l - 10, y - 7], b: [l - 10, y + 7], w: 3.2, tone: "prop" },
        { t: "line", a: [r + 10, y - 7], b: [r + 10, y + 7], w: 3.2, tone: "prop" },
      ];
    },
  },
  "cable-shrug": {
    frames: [frontStand({ armL: [4, -6], armR: [4, -6] }), frontStand({ armL: [4, -6], armR: [4, -6], shoulderLift: 4.5 })],
    props: (j) => [...P.cable([50, (j.hand[1] + j.hand2[1]) / 2], [50, FLOOR]), ...G.frontGrip(j, 4)],
  },
  "rope-straight-arm-pulldown": {
    frames: [stand({ torso: 156, leg: [10, -6], leg2: [10, -6], arm: [146, 146] }), stand({ torso: 160, leg: [10, -6], leg2: [10, -6], arm: [2, 2] })],
    props: (j) => [...P.cable(j.hand, [90, 5]), ...GEAR.rope(j.hand)],
  },

  // --- Shoulders and traps ---
  "z-press": {
    frames: [floorSit({ hip: [40, 85], torso: 180, arm: [38, 172] }), floorSit({ hip: [40, 85], torso: 180, arm: [174, 180] })],
    props: (j) => P.plate(j.hand),
  },
  "cable-shoulder-press": {
    frames: [frontStand({ armL: [52, 166], armR: [52, 166] }), frontStand({ armL: [160, 186], armR: [160, 186] })],
    props: (j) => [...P.cable(j.hand, [14, FLOOR - 1]), ...P.cable(j.hand2, [86, FLOOR - 1])],
  },
  "plate-loaded-shoulder-press": {
    frames: [seatedPlanted([44, 66], 180, { arm: [40, 178] }), seatedPlanted([44, 66], 180, { arm: [168, 180] })],
    props: (j) => [...seatProps(28, 56, 70), ...G.plateArm([82, 30], j.hand)],
  },
  "lean-away-lateral-raise": {
    frames: [
      frontStand({ tilt: 18, armL: [92, 92], armR: [20, 18], anchor: { joint: "ankle", at: [34, FLOOR - 1.5] } }),
      frontStand({ tilt: 18, armL: [92, 92], armR: [104, 108], anchor: { joint: "ankle", at: [34, FLOOR - 1.5] } }),
    ],
    props: (j) => [...P.post(j.hand[0] - 1, 8), ...P.dumbbell(j.tip2)],
  },
  "band-lateral-raise": {
    frames: [frontStand({ armL: [10, 8], armR: [10, 8] }), frontStand({ armL: [88, 92], armR: [88, 92] })],
    props: (j) => [...G.band(j.ankle, j.hand), ...G.band(j.ankle2, j.hand2), ...G.band(j.ankle, j.ankle2)],
  },
  "y-raise": {
    frames: [stand({ torso: 138, leg: [-20, -20], leg2: [-20, -20], foot: 60, arm: [0, 0], anchor: { joint: "ankle", at: [28, FLOOR - 4] } }), stand({ torso: 138, leg: [-20, -20], leg2: [-20, -20], foot: 60, arm: [134, 136], anchor: { joint: "ankle", at: [28, FLOOR - 4] } })],
    props: (j) => [...torsoPad(j, 8, 0, 0.9), ...P.post(j.hip[0] + 13, j.hip[1] - 3), ...P.dumbbell(j.hand)],
  },
  "cable-y-raise": {
    frames: [frontStand({ armL: [2, -24], armR: [2, -24] }), frontStand({ armL: [142, 146], armR: [142, 146] })],
    props: (j) => [...P.cable(j.hand, [84, FLOOR - 1]), ...P.cable(j.hand2, [16, FLOOR - 1])],
  },
  "internal-rotation-cable": {
    frames: [frontStand({ armL: [8, 4], armR: [4, 86] }), frontStand({ armL: [8, 4], armR: [4, -78] })],
    props: (j) => [...P.post(94, 20), ...P.cable(j.hand2, [94, 43])],
  },
  "external-rotation-dumbbell": {
    frames: [
      { view: "front", hip: [58, 79], tilt: -90, armL: [172, 186], armR: [4, -72], legL: [0, 0], legR: [-4, -2] },
      { view: "front", hip: [58, 79], tilt: -90, armL: [172, 186], armR: [4, 74], legL: [0, 0], legR: [-4, -2] },
    ],
    props: (j) => [...G.mat(4, 96), ...P.dumbbell(j.tip2)],
  },
  "band-face-pull": {
    frames: [split({ torso: 180, arm: [96, 94] }), split({ torso: 184, arm: [-96, 150] })],
    props: (j) => [...P.post(95, 8), ...G.band(j.hand, [95, 26])],
  },

  // --- Arms ---
  "bayesian-curl": {
    frames: [split({ torso: 174, arm: [-32, -24] }), split({ torso: 174, arm: [-20, 138] })],
    props: (j) => P.cable(j.hand, [8, FLOOR - 4]),
  },
  "overhead-cable-curl": {
    frames: [frontStand({ armL: [92, 94], armR: [92, 94] }), frontStand({ armL: [92, 226], armR: [92, 226] })],
    props: (j) => [...P.post(4, 14), ...P.post(96, 14), ...P.cable(j.hand, [4, 16]), ...P.cable(j.hand2, [96, 16])],
  },
  "single-arm-cable-curl": {
    frames: curlFrames({ arm2: [-30, 40] }).map((p) => ({ ...p, arm2: [-30, 40] as Pair })),
    props: (j) => [...P.cable(j.hand, [72, FLOOR - 1]), ...GEAR.handle(j.hand)],
  },
  "band-curl": { frames: curlFrames(), props: (j) => [...G.band(j.hand, [j.ankle[0] + 2, FLOOR]), ...G.shortBar(j.hand)] },
  "reverse-cable-curl": {
    frames: [stand({ arm: [4, 6], wrist: 20 }), stand({ arm: [-4, 146], wrist: 100 })],
    props: (j) => [...P.cable(j.hand, [64, FLOOR - 1]), ...G.shortBar(j.hand)],
  },
  "cable-preacher-curl": {
    frames: [seated({ torso: 170, arm: [52, 60] }), seated({ torso: 170, arm: [52, 168] })],
    props: (j) => [...P.bench(28, 52, 70), ...P.pad([j.shoulder[0] + 3, j.shoulder[1] + 6], [j.elbow[0] + 1, j.elbow[1] + 4], 4), ...P.post(j.elbow[0] - 3, j.elbow[1] + 5), ...P.cable(j.hand, [90, FLOOR - 2]), ...G.shortBar(j.hand)],
  },
  "reverse-grip-pushdown": {
    frames: [stand({ torso: 174, arm: [6, 146], wrist: 120 }), stand({ torso: 174, arm: [6, 8], wrist: 60 })],
    props: (j) => [...P.cable(j.hand, [66, 4]), ...G.shortBar(j.hand)],
  },
  "tate-press": {
    frames: [feetView(0.3, [128, 300]), feetView(0.3, [166, 190])],
    props: (j) => [
      { t: "poly", pts: [[40, 59], [60, 59], [60, 69], [40, 69]], tone: "propSoft", fill: true },
      ...P.post(50, 68),
      ...P.dumbbell(j.hand, true),
      ...P.dumbbell(j.hand2, true),
    ],
  },
  "jm-press": {
    frames: [supine({ arm: [128, 232] }), supine({ arm: [176, 180] })],
    props: (j) => [...flatBench(), ...P.plate(j.hand)],
  },
  "smith-close-grip-bench-press": {
    frames: [supine({ arm: [40, 168] }), supine({ arm: [176, 180] })],
    props: (j) => [...GEAR.rail(j.hand[0]), ...flatBench(), ...P.plate(j.hand)],
  },
  "band-pushdown": {
    frames: [stand({ torso: 172, arm: [6, 150] }), stand({ torso: 172, arm: [8, 4] })],
    props: (j) => [...P.bar([54, 3], [76, 3]), ...G.band(j.hand, [65, 3])],
  },
  "behind-back-wrist-curl": {
    frames: [stand({ torso: 178, arm: [-20, -14], wrist: 10 }), stand({ torso: 178, arm: [-20, -14], wrist: -84 })],
    props: (j) => P.plate(j.tip, 6.5),
  },
  "hand-gripper": {
    frames: [stand({ arm: [6, 96] }), stand({ arm: [6, 96] })],
    duration: 1600,
    zoom: { scale: 1.45, at: [58, 40] },
    floor: false,
    props: (j, t) => {
      const open = 4.4 - 3 * (0.5 - Math.cos(2 * Math.PI * t) / 2);
      const top: Pt = [j.tip[0], j.tip[1] - 8];
      return [
        { t: "line", a: top, b: [top[0] - open, top[1] + 12], w: 1.8, tone: "prop" },
        { t: "line", a: top, b: [top[0] + open, top[1] + 12], w: 1.8, tone: "prop" },
        { t: "circle", c: top, r: 1.8, tone: "prop", w: 1.2 },
      ];
    },
  },

  // --- Legs ---
  "safety-bar-squat": {
    frames: [stand({ arm: [34, 132] }), stand({ torso: 146, leg: [82, -28], leg2: [82, -28], arm: [24, 122] })],
    props: (j) => [{ t: "line", a: j.shoulder, b: j.hand, w: 2, tone: "prop" }, ...shoulderPlate(j)],
  },
  "landmine-squat": {
    frames: [stand({ torso: 172, arm: [16, 150] }), stand({ torso: 156, leg: [82, -30], leg2: [82, -30], arm: [20, 156] })],
    props: (j) => GEAR.lever([97, FLOOR - 1], j.hand, 4),
  },
  "wall-sit": {
    frames: [
      { hip: [42, 72], torso: 180, arm: [16, 68], leg: [90, 0] },
      { hip: [42, 72.6], torso: 180, arm: [16, 68], leg: [91.5, 0] },
    ],
    duration: 3200,
    props: () => G.wall(35),
  },
  "belt-squat": {
    frames: [stand({ torso: 174, arm: [58, 82] }), stand({ torso: 156, leg: [84, -30], leg2: [84, -30], arm: [60, 84] })],
    props: (j) => [
      ...P.post(80, 38),
      { t: "line", a: [66, 48], b: [80, 48], w: 2.4, tone: "propSoft" },
      { t: "line", a: [j.hip[0] - 5, j.hip[1] - 2], b: [j.hip[0] + 5, j.hip[1] - 2], w: 2.4, tone: "prop" },
      ...G.strap([j.hip[0] + 2, j.hip[1] - 1], [j.hip[0] + 2, FLOOR - 7]),
      ...P.plate([j.hip[0] + 2, FLOOR - 5], 5.5),
    ],
  },
  "pendulum-squat": {
    frames: [
      posed({ hip: [46, 56], torso: 194, arm: [30, 150], ankle: [60, 85], legBend: "fwd", extra: { foot: 100 } }),
      posed({ hip: [36, 70], torso: 184, arm: [30, 150], ankle: [60, 85], legBend: "fwd", extra: { foot: 100 } }),
    ],
    props: (j) => [
      ...torsoPad(j, -8, 0, 1.1),
      { t: "line", a: spot(j.hip, j.shoulder, 0.7, -9, 0, 0, true).c, b: [86, 10], w: 2.2, tone: "propSoft" },
      ...P.post(86, 10),
      ...P.plate([86, 16], 6),
      { t: "line", a: [54, 88], b: [70, 91], w: 3, tone: "prop" },
    ],
  },
  "v-squat": {
    frames: [
      posed({ hip: [47, 55.5], torso: 176, arm: [40, 160], ankle: [54, 87], legBend: "fwd" }),
      posed({ hip: [37, 71], torso: 158, arm: [40, 160], ankle: [54, 87], legBend: "fwd" }),
    ],
    props: (j) => [
      ...torsoPad(j, -8, 0, 1.05),
      ...P.pad([j.shoulder[0] - 5, j.shoulder[1] - 4], [j.shoulder[0] + 4, j.shoulder[1] - 4], 3.5),
      { t: "line", a: spot(j.hip, j.shoulder, 0.8, -9, 0, 0, true).c, b: [6, 74], w: 2.4, tone: "propSoft" },
      ...P.post(6, 74),
      ...P.plate(spot(j.hip, j.shoulder, 0.8, -14, 0, 0, true).c, 6),
    ],
  },
  "reverse-hack-squat": {
    frames: [
      posed({ hip: [48, 55.5], torso: 164, arm: [30, 150], ankle: [44, 88], legBend: "fwd" }),
      posed({ hip: [36, 70], torso: 140, arm: [30, 150], ankle: [44, 88], legBend: "fwd" }),
    ],
    props: (j) => [
      ...torsoPad(j, 8, 0.1, 1),
      ...P.pad([j.shoulder[0] - 3, j.shoulder[1] - 5], [j.shoulder[0] + 5, j.shoulder[1] - 3], 3.5),
      { t: "line", a: [62, 6], b: [84, FLOOR + 2], w: 2, tone: "propSoft" },
      { t: "line", a: spot(j.hip, j.shoulder, 0.6, 9, 0, 0, true).c, b: [73, 48], w: 2, tone: "propSoft" },
    ],
  },
  "smith-lunge": {
    frames: [
      posed({ hip: [48, 57], torso: 180, arm: HOLD_BAR, ankle: [60, FLOOR - 1.5], ankle2: [31, 85], legBend: "fwd", extra: { foot2: 40 } }),
      posed({ hip: [47, 70], torso: 180, arm: HOLD_BAR, ankle: [60, FLOOR - 1.5], ankle2: [31, 85], legBend: "fwd", extra: { foot2: 40 } }),
    ],
    props: (j) => [...GEAR.rail(j.shoulder[0] - 1), ...shoulderPlate(j)],
  },
  "lateral-lunge": {
    frames: [planted([50, 60], [31, FLOOR - 1.5], [69, FLOOR - 1.5]), planted([38, 69], [31, FLOOR - 1.5], [69, FLOOR - 1.5], { torsoScale: 0.92 })],
    props: (j) => bothHands(j, (p) => P.dumbbell(p, true)),
  },
  "curtsy-lunge": {
    frames: [frontStand(), planted([52, 66], [47, FLOOR - 1.5], [30, FLOOR - 4], { legR: [-38, -46] })],
    props: (j) => bothHands(j, (p) => P.dumbbell(p, true)),
  },
  "barbell-step-up": {
    frames: stepUpFrames(HOLD_BAR),
    zoom: STEP_ZOOM,
    props: (j) => [...GEAR.box(54, 82, 68), ...shoulderPlate(j)],
  },
  "lateral-step-up": {
    frames: [planted([53, 58], [36, 73], [59, FLOOR - 1.5]), planted([41, 41.5], [36, 73], [59, 74], { legR: [16, 8] })],
    zoom: { scale: 0.88, at: [50, FLOOR] },
    props: (j) => [...GEAR.box(20, 46, 75), ...bothHands(j, (p) => P.dumbbell(p, true))],
  },
  "kettlebell-romanian-deadlift": {
    frames: [stand({ leg: [6, -4], leg2: [6, -4], arm: [8, 4] }), stand({ ...hinge(104, 14), arm: [2, 0] })],
    props: (j) => P.kettlebell(j.hand),
  },
  "kettlebell-sumo-squat": {
    frames: [
      { view: "front", hip: [50, 57], armL: [-18, -18], armR: [-18, -18], legL: [25, 0], legR: [25, 0] },
      { view: "front", hip: [50, 64], torsoScale: 0.92, armL: [-18, -18], armR: [-18, -18], legL: [55, -25], legR: [55, -25] },
    ],
    props: (j) => P.kettlebell(mid(j.hand, j.hand2)),
  },
  "glute-ham-raise": {
    frames: [
      { hip: [50, 40], torso: 92, relArms: true, arm: [30, 150], leg: [-86, -90], foot: 0, anchor: { joint: "knee", at: [40, 63] } },
      { hip: [50, 40], torso: 170, relArms: true, arm: [30, 150], leg: [-8, -90], foot: 0, anchor: { joint: "knee", at: [40, 63] } },
    ],
    props: (j) => [
      ...P.pad([j.knee[0] - 2, j.knee[1] + 5.5], [j.knee[0] + 8, j.knee[1] + 5.5], 6),
      ...P.post(j.knee[0] + 3, j.knee[1] + 7),
      ...P.pad([j.ankle[0], j.ankle[1] - 4], [j.ankle[0] + 3, j.ankle[1] - 4], 3.5),
      { t: "line", a: [j.ankle[0] - 3, j.ankle[1] - 6], b: [j.ankle[0] - 3, j.ankle[1] + 8], w: 3, tone: "propSoft" },
      ...P.post(j.ankle[0] - 1, j.ankle[1] + 4),
      { t: "line", a: [16, FLOOR + 1], b: [60, FLOOR + 1], w: 2.4, tone: "propSoft" },
    ],
  },
  "dumbbell-leg-curl": {
    frames: [
      { hip: [48, 62], torso: 270, arm: [-20, -80], leg: [90, 90], foot: 60 },
      { hip: [48, 62], torso: 270, arm: [-20, -80], leg: [90, 186], foot: 110 },
    ],
    props: (j) => [...P.bench(14, 68, 66), ...P.dumbbell(j.toe)],
  },
  "band-leg-curl": {
    frames: [
      { hip: [44, 84], torso: 270, arm: [250, 60], leg: [90, 92], foot: 70 },
      { hip: [44, 84], torso: 270, arm: [250, 60], leg: [90, 188], foot: 100 },
    ],
    props: (j) => [...G.mat(6, 80), ...P.post(95, 60), ...G.band(j.ankle, [95, 85])],
  },
  "frog-pump": {
    frames: [
      posed({ hip: [48, 85], torso: 270, arm: [92, 90], ankle: [64, FLOOR - 3], legBend: "up", extra: { foot: 60 } }),
      posed({ hip: [46, 74], torso: 296, arm: [98, 92], ankle: [64, FLOOR - 3], legBend: "up", extra: { foot: 60, head: -26 } }),
    ],
    duration: 1800,
    props: () => G.mat(8, 80),
  },
  "band-glute-kickback": {
    frames: [allFours([14, -84]), allFours([-96, -92])],
    props: (j) => [...G.mat(12, 84), ...G.band(j.ankle, [j.hand[0], j.hand[1] - 1])],
  },
  "band-hip-abduction": {
    frames: [
      { view: "front", hip: [50, 62], thighScale: 0.45, armL: [20, 0], armR: [20, 0], legL: [6, 0], legR: [6, 0] },
      { view: "front", hip: [50, 62], thighScale: 0.45, armL: [20, 0], armR: [20, 0], legL: [58, -6], legR: [58, -6] },
    ],
    props: (j) => [{ t: "poly", pts: [[32, 64], [68, 64], [68, 68], [32, 68]], tone: "propSoft", fill: true }, ...P.post(36, 68), ...P.post(64, 68), ...G.band([j.knee[0] - 3, j.knee[1]], [j.knee2[0] + 3, j.knee2[1]])],
  },
  "cable-hip-adduction": {
    frames: [frontStand({ armL: [44, 40], legR: [34, 34] }), frontStand({ armL: [44, 40], legR: [-12, -12] })],
    props: (j) => [...P.post(24, 36), ...P.cable(j.ankle2, [94, FLOOR - 3])],
  },
  "band-hip-adduction": {
    frames: [frontStand({ armL: HAND_ON_HIP, armR: HAND_ON_HIP, legR: [34, 34] }), frontStand({ armL: HAND_ON_HIP, armR: HAND_ON_HIP, legR: [-12, -12] })],
    props: (j) => [...P.post(94, 50), ...G.band(j.ankle2, [94, FLOOR - 5])],
  },
  "copenhagen-plank": {
    frames: [sideLying(-86, [23, 23], [-6, -6], [26, FLOOR - 1.5]), sideLying(-88, [-4, -4], [-6, -6], [26, FLOOR - 1.5])],
    props: () => P.bench(72, 98, 67),
  },
  "seated-dumbbell-calf-raise": {
    frames: [
      { ...seated({ torso: 178, arm: [28, 78], foot: 90 }), anchor: { joint: "toe", at: [62, FLOOR - 1.5] } },
      { ...seated({ torso: 178, arm: [28, 78], foot: 42 }), anchor: { joint: "toe", at: [62, FLOOR - 1.5] } },
    ],
    props: (j) => [...P.bench(j.hip[0] - 16, j.hip[0] + 8, j.hip[1] + 4), ...P.dumbbell([j.knee[0] - 3, j.knee[1] - 8], true)],
  },
  "tibialis-raise": {
    frames: [stand({ torso: 182, leg: [6, 4], leg2: [6, 4], foot: 90 }), stand({ torso: 182, leg: [6, 4], leg2: [6, 4], foot: 142 })],
    props: () => G.wall(37),
  },
  "sled-pull": {
    frames: [...runCycle({ torso: 202, arm: [70, 84], arm2: [70, 84] })].reverse().map((p): SidePose => ({
      ...p,
      hip: [30, 60] as Pt,
      leg: [p.leg[0] * 0.8 + 14, p.leg[1] * 0.7 + 4] as Pair,
      leg2: [p.leg2![0] * 0.8 + 14, p.leg2![1] * 0.7 + 4] as Pair,
    })),
    mode: "cycle",
    duration: 1400,
    props: (j) => [
      ...G.strap(j.hand, [78, FLOOR - 4]),
      { t: "poly", pts: [[76, FLOOR - 6], [96, FLOOR - 6], [98, FLOOR + 1], [74, FLOOR + 1]], tone: "prop", fill: true },
      { t: "line", a: [87, FLOOR - 6], b: [87, FLOOR - 20], w: 2.2, tone: "prop" },
      ...P.plate([87, FLOOR - 11], 5),
    ],
  },

  // --- Core ---
  "side-plank": {
    frames: [sideLying(-74, [-7, -7], [-7, -7]), sideLying(-75, [-6, -6], [-8, -8])],
    duration: 3200,
    props: () => G.mat(16, 92),
  },
  "side-plank-hip-dip": {
    frames: [sideLying(-61, [-31, -31], [17, 17]), sideLying(-78, [2, 2], [-15, -15])],
    props: () => G.mat(16, 92),
  },
  "high-plank": {
    frames: [HIGH_PLANK, { ...HIGH_PLANK, hip: [49.4, 72], torso: 109.8 }],
    duration: 3200,
  },
  "plank-shoulder-tap": {
    frames: [{ ...HIGH_PLANK, arm2: [44, 226] }, HIGH_PLANK, { ...HIGH_PLANK, arm: [44, 226], arm2: [0, 0] }, HIGH_PLANK],
    mode: "cycle",
    duration: 2400,
  },
  "plank-up-down": {
    frames: [
      { hip: [44.2, 78.7], torso: 97, arm: [0, 90], leg: [-83, -83], foot: 10 },
      { ...plankOn([11.4, 82.7], [74, FLOOR - 1], 25, [5, 40]) },
    ],
    duration: 2200,
  },
  // seen from above
  "plank-jack": {
    frames: [
      { view: "front", hip: [50, 50], tilt: 90, armL: [84, 176], armR: [84, 176], legL: [0, 0], legR: [0, 0] },
      { view: "front", hip: [50, 50], tilt: 90, armL: [84, 176], armR: [84, 176], legL: [26, 26], legR: [26, 26] },
    ],
    duration: 1100,
    floor: false,
    props: () => [{ t: "poly", pts: [[6, 24], [94, 24], [94, 76], [6, 76]], tone: "propSoft", fill: true }],
  },
  "hollow-hold": {
    frames: [
      { hip: [55, 84], torso: 258, head: 0, arm: [252, 252], leg: [104, 104], foot: 110 },
      { hip: [55, 84], torso: 254, head: 0, arm: [248, 248], leg: [108, 108], foot: 114 },
    ],
    duration: 3000,
    zoom: { scale: 0.94, at: [50, FLOOR] },
    props: () => G.mat(20, 86),
  },
  "l-sit": {
    frames: [
      { hip: [40, 73], torso: 180, arm: [2, 0], leg: [90, 90], foot: 110 },
      { hip: [40, 73.6], torso: 180, arm: [2, 0], leg: [92, 92], foot: 112 },
    ],
    duration: 3000,
    props: () => [{ t: "line", a: [32, 74], b: [50, 74], w: 2.2, tone: "prop" }, ...P.post(34, 74), ...P.post(48, 74)],
  },
  "hanging-oblique-knee-raise": {
    frames: [
      frontStand({ armL: [172, 180], armR: [172, 180], anchor: { joint: "hand", at: [39.7, 7] } }),
      frontStand({ armL: [172, 180], armR: [172, 180], legL: [74, -12], legR: [-62, 12], thighScale: 0.85, anchor: { joint: "hand", at: [39.7, 7] } }),
    ],
    props: () => [{ t: "line", a: [16, 6], b: [84, 6], w: 2.2, tone: "prop" }, ...P.post(16, 6), ...P.post(84, 6)],
  },
  // lying down, seen from the feet
  "windshield-wiper": {
    frames: ([[126, -126], [180, -180], [234, -234]] as Pair[]).map(([l, r]): FrontPose => ({ ...feetView(0.35, [88, 90]), hip: [50, 82], thighScale: 1, legL: [l, l], legR: [r, r] })),
    duration: 3000,
    props: () => G.mat(10, 90),
  },
  "bench-leg-raise": {
    frames: [
      { hip: [56, 62], torso: 270, arm: [250, 60], leg: [92, 92], foot: 150 },
      { hip: [56, 62], torso: 270, arm: [250, 60], leg: [176, 178], foot: 250 },
    ],
    props: () => P.bench(16, 62, 66),
  },
  "seated-knee-tuck": {
    frames: [
      { hip: [42, 64], torso: 214, arm: [-8, 14], leg: [98, 94], foot: 130 },
      { hip: [42, 64], torso: 194, arm: [-22, -4], leg: [142, 34], foot: 110 },
    ],
    props: () => P.bench(12, 48, 69),
  },
  "decline-sit-up": {
    frames: [
      { hip: [54, 58], torso: 296, relArms: true, arm: [130, 252], leg: [104, 14], foot: 100 },
      { hip: [54, 58], torso: 206, relArms: true, arm: [130, 252], leg: [104, 14], foot: 100 },
    ],
    props: (j) => [
      ...P.pad([16, 83], [56, 64], 4.5),
      ...P.post(56, 64),
      ...P.post(18, 84),
      { t: "line", a: [56, 66], b: [j.knee[0] - 1, j.knee[1] + 6], w: 3, tone: "propSoft" },
      { t: "circle", c: [j.ankle[0] + 3, j.ankle[1] - 3], r: 2.8, tone: "prop", fill: true },
    ],
  },
  "weighted-crunch": {
    frames: [floorCrunch(270, [118, 226], false), floorCrunch(238, [96, 200], false)],
    props: (j) => [...G.mat(14, 80), ...P.plate(j.hand, 6)],
  },
  "weighted-sit-up": {
    frames: [floorCrunch(270, [118, 226], false), floorCrunch(196, [56, 156], false)],
    props: (j) => [...G.mat(14, 80), ...P.plate(j.hand, 6)],
  },
  "stability-ball-crunch": {
    frames: [
      posed({ hip: [55, 61], torso: 276, ankle: [80, FLOOR - 1.5], legBend: "up", arm: [130, 252], extra: { relArms: true } }),
      posed({ hip: [55, 61], torso: 240, ankle: [80, FLOOR - 1.5], legBend: "up", arm: [130, 252], extra: { relArms: true } }),
    ],
    props: () => [{ t: "circle", c: [46, 79], r: 12.6, tone: "propSoft", fill: true }],
  },
  "oblique-crunch": {
    frames: [
      floorCrunch(270, [130, 252], true, { leg: [174, 78], arm2: [90, 90] }),
      floorCrunch(226, [116, 246], true, { leg: [174, 78], arm2: [130, 130] }),
    ],
    props: () => G.mat(14, 80),
  },
  "toe-touch-crunch": {
    frames: [
      floorCrunch(270, [182, 180], false, { leg: [178, 178], leg2: [178, 178], foot: 250 }),
      floorCrunch(230, [150, 146], false, { leg: [176, 178], leg2: [176, 178], foot: 250 }),
    ],
    props: () => G.mat(14, 80),
  },
  "suspension-knee-tuck": {
    frames: [
      { hip: [48, 65], torso: 92, arm: [0, 0], leg: [-88, -88], foot: 0 },
      { hip: [49, 57], torso: 75, arm: [0, 0], leg: [40, -72], foot: 0 },
    ],
    props: (j) => G.strap(j.ankle, [26, 2]),
  },
  "suspension-pike": {
    frames: [
      { hip: [48, 65], torso: 92, arm: [0, 0], leg: [-88, -88], foot: 0 },
      { hip: [57.3, 44.1], torso: 40, arm: [0, 0], leg: [-47, -47], foot: 0 },
    ],
    props: (j) => G.strap(j.ankle, [26, 2]),
  },
  "landmine-rotation": {
    frames: ([[34, 48], [50, 16], [66, 48]] as Pt[]).map((h) => frontStand({ armL: frontArmTo("L", [50, 56], h), armR: frontArmTo("R", [50, 56], h), legL: [10, 0], legR: [10, 0] })),
    duration: 3000,
    props: (j) => GEAR.lever([50, FLOOR], mid(j.hand, j.hand2), 4),
  },
  "stomach-vacuum": {
    frames: [frontStand({ armL: [48, -52], armR: [48, -52], shoulderLift: 0 }), frontStand({ armL: [48, -52], armR: [48, -52], shoulderLift: 1.6 })],
    duration: 4000,
    props: (j, t) => {
      // arrows closing in on the waist as the belly is drawn in
      const gap = 24 - 6 * (0.5 - Math.cos(2 * Math.PI * t) / 2);
      return ([-1, 1] as const).flatMap((side): Shape[] => {
        const tip: Pt = [50 + side * gap, 60];
        return [
          { t: "line", a: tip, b: [tip[0] + side * 9, 60], w: 1.8, tone: "accent" },
          { t: "line", a: tip, b: [tip[0] + side * 3.4, 57], w: 1.8, tone: "accent" },
          { t: "line", a: tip, b: [tip[0] + side * 3.4, 63], w: 1.8, tone: "accent" },
        ];
      });
    },
  },
  "standing-cable-crunch": {
    frames: [stand({ torso: 172, leg: [8, -4], leg2: [8, -4], arm: [128, 236], relArms: true }), stand({ torso: 128, leg: [14, -8], leg2: [14, -8], arm: [128, 236], relArms: true })],
    props: (j) => [...P.cable(j.hand, [74, 4]), ...GEAR.rope(j.hand)],
  },

  // --- Olympic lifts, kettlebell, carries ---
  "power-snatch": {
    frames: [
      stand({ ...hinge(116, 64), arm: [6, 2] }),
      stand({ torso: 184, arm: [6, 2], foot: 50 }),
      stand({ torso: 176, leg: [40, -26], leg2: [40, -26], arm: [178, 184] }),
      stand({ arm: [178, 182] }),
    ],
    mode: "cycle",
    duration: 3000,
    zoom: OVERHEAD_ZOOM,
    props: (j) => P.plate(j.hand),
  },
  "clean-high-pull": {
    frames: [stand({ ...hinge(122, 62), arm: [6, 2] }), stand({ torso: 180, arm: [6, 2] }), stand({ torso: 186, foot: 50, arm: [-86, 56], anchor: { joint: "ankle", at: [51, 85] } })],
    duration: 2200,
    props: (j) => P.plate(j.hand),
  },
  "dumbbell-thruster": {
    frames: [stand({ torso: 160, leg: [84, -32], leg2: [84, -32], arm: [40, 172] }), stand({ arm: [176, 180] })],
    duration: 1800,
    zoom: OVERHEAD_ZOOM,
    props: (j) => P.dumbbell(j.hand),
  },
  "kettlebell-clean": {
    frames: [stand({ ...hinge(118, 34), arm: [-18, -18] }), stand({ torso: 178, arm: [-20, 60] }), stand({ arm: [16, 160] })],
    duration: 2200,
    props: (j) => P.kettlebell(j.hand),
  },
  "kettlebell-snatch": {
    frames: [stand({ ...hinge(118, 34), arm: [-18, -18], arm2: [30, 30] }), stand({ torso: 178, arm: [70, 130], arm2: [-20, -30] }), stand({ arm: [178, 180], arm2: [-16, -10] })],
    duration: 2400,
    zoom: OVERHEAD_ZOOM,
    props: (j) => P.kettlebell(j.hand),
  },
  "kettlebell-high-pull": {
    frames: [stand({ ...hinge(130, 40), arm: [2, 0] }), stand({ torso: 180, arm: [4, 2] }), stand({ torso: 184, arm: [-92, 72] })],
    duration: 2000,
    props: (j) => P.kettlebell(j.hand),
  },
  "suitcase-carry": {
    frames: walkCycle({ arm: [2, 0], arm2: [-14, 10] }),
    mode: "cycle",
    duration: 1400,
    props: (j) => P.kettlebell(j.hand),
  },
  "overhead-carry": {
    frames: walkCycle({ arm: [178, 181] }),
    mode: "cycle",
    duration: 1400,
    zoom: OVERHEAD_ZOOM,
    props: (j) => P.plate(j.hand),
  },
  "sandbag-carry": {
    frames: walkCycle({ torso: 184, arm: [30, 88] }),
    mode: "cycle",
    duration: 1400,
    props: (j) => {
      const [x, y] = [j.shoulder[0] + 11, j.shoulder[1] + 8];
      return [
        { t: "poly", pts: [[x - 6, y - 12], [x + 5, y - 13], [x + 8, y - 4], [x + 7, y + 9], [x + 1, y + 13], [x - 6, y + 11], [x - 7, y]], tone: "prop", fill: true },
        { t: "line", a: j.elbow, b: j.hand, w: 3.4, tone: "body" },
      ];
    },
  },
  "tire-flip": {
    frames: [
      posed({ hip: [34, 74], torso: 128, hand: tyreGrip(12), ankle: [38, FLOOR - 1.5], legBend: "fwd" }),
      posed({ hip: [40, 64], torso: 135, hand: tyreGrip(35), ankle: [38, FLOOR - 1.5], legBend: "fwd" }),
      posed({ hip: [52, 57], torso: 150, hand: tyreGrip(60), ankle: [48, FLOOR - 1.5], legBend: "fwd" }),
    ],
    props: (j) => {
      const a = Math.atan2(TYRE_PIVOT[1] - j.hand[1], TYRE_PIVOT[0] - j.hand[0]);
      const along: Pt = [-Math.cos(a), -Math.sin(a)];
      const up: Pt = [Math.sin(a), -Math.cos(a)];
      const at = (l: number, h: number): Pt => [TYRE_PIVOT[0] + along[0] * l + up[0] * h, TYRE_PIVOT[1] + along[1] * l + up[1] * h];
      return [
        { t: "poly", pts: [at(0, 0), at(34, 0), at(35, 5), at(34, 11), at(0, 11), at(-1, 5)], tone: "prop", fill: true },
        ...[6, 12, 18, 24, 29].map((l): Shape => ({ t: "line", a: at(l, 1), b: at(l, 4), w: 1.2, tone: "prop" })),
      ];
    },
  },
  "sledgehammer-strike": {
    frames: [
      split({ torso: 186, arm: [158, 212], anchor: { joint: "ankle", at: [48, FLOOR - 1.5] } }),
      split({ torso: 172, arm: [150, 140], anchor: { joint: "ankle", at: [48, FLOOR - 1.5] } }),
      split({ torso: 128, leg: [34, -14], arm: [28, 50], anchor: { joint: "ankle", at: [48, FLOOR - 1.5] } }),
    ],
    duration: 1800,
    zoom: { scale: 0.8, at: [56, FLOOR] },
    props: (j) => {
      const d = Math.hypot(j.hand[0] - j.elbow[0], j.hand[1] - j.elbow[1]);
      const u: Pt = [(j.hand[0] - j.elbow[0]) / d, (j.hand[1] - j.elbow[1]) / d];
      const head: Pt = [j.hand[0] + u[0] * 17, j.hand[1] + u[1] * 17];
      return [
        { t: "poly", pts: [[68, 77], [98, 77], [100, 83], [98, FLOOR + 1], [68, FLOOR + 1], [66, 83]], tone: "propSoft", fill: true },
        { t: "line", a: j.hand, b: head, w: 1.8, tone: "prop" },
        { t: "line", a: [head[0] - u[1] * 4.5, head[1] + u[0] * 4.5], b: [head[0] + u[1] * 4.5, head[1] - u[0] * 4.5], w: 5, tone: "prop" },
      ];
    },
  },
  "neck-flexion": {
    frames: [
      posed({ hip: [60, 62], torso: 270, hand: [25, 57], armBend: "up", leg: [62, 0], extra: { head: 26 } }),
      posed({ hip: [60, 62], torso: 270, hand: [28, 49], armBend: "up", leg: [62, 0], extra: { head: -30 } }),
    ],
    zoom: { scale: 1.15, at: [40, 74] },
    props: (j) => [...P.bench(32, 74, 66), ...P.plate([j.head[0] + 1, j.head[1] - 7], 5.5)],
  },
  "neck-extension": {
    frames: [
      posed({ hip: [43, 60], torso: 90, hand: [78, 58], armBend: "up", leg: [-90, -90], extra: { head: -40, foot: -70 } }),
      posed({ hip: [43, 60], torso: 90, hand: [80, 50], armBend: "up", leg: [-90, -90], extra: { head: 16, foot: -70 } }),
    ],
    props: (j) => [...P.bench(12, 69, 65), ...P.plate([j.head[0] + 1, j.head[1] - 7], 5.5)],
  },

  // --- Cardio and everything else ---
  "high-knees": {
    frames: [
      stand({ torso: 176, arm: [-40, 60], arm2: [44, 140], leg: [100, 0], leg2: [0, 0], foot2: 60, anchor: undefined, hip: [50, 54] }),
      stand({ torso: 176, arm: [0, 90], arm2: [0, 90], leg: [30, -30], leg2: [30, -30], foot2: 60, anchor: undefined, hip: [50, 52] }),
      stand({ torso: 176, arm: [44, 140], arm2: [-40, 60], leg: [0, 0], leg2: [100, 0], foot: 60, foot2: 90, anchor: undefined, hip: [50, 54] }),
      stand({ torso: 176, arm: [0, 90], arm2: [0, 90], leg: [30, -30], leg2: [30, -30], foot: 60, anchor: undefined, hip: [50, 52] }),
    ],
    mode: "cycle",
    duration: 900,
  },
  "butt-kicks": {
    frames: [
      stand({ torso: 174, arm: [-36, 60], arm2: [40, 130], leg: [-6, -140], leg2: [4, 0], foot: -90, foot2: 60, anchor: undefined, hip: [50, 54] }),
      stand({ torso: 174, arm: [0, 90], arm2: [0, 90], leg: [0, -50], leg2: [0, -50], foot: 0, foot2: 0, anchor: undefined, hip: [50, 52] }),
      stand({ torso: 174, arm: [40, 130], arm2: [-36, 60], leg: [4, 0], leg2: [-6, -140], foot: 60, foot2: -90, anchor: undefined, hip: [50, 54] }),
      stand({ torso: 174, arm: [0, 90], arm2: [0, 90], leg: [0, -50], leg2: [0, -50], foot: 0, foot2: 0, anchor: undefined, hip: [50, 52] }),
    ],
    mode: "cycle",
    duration: 900,
  },
  "skater-jump": {
    frames: [
      planted([36, 59.5], [33, FLOOR - 1.5], [40, FLOOR], { armL: [50, 20], armR: [-20, -50], legR: [-24, -54] }),
      frontStand({ hip: [50, 50], armL: [50, 30], armR: [50, 30], legL: [28, 6], legR: [28, 6] }),
      planted([64, 59.5], [60, FLOOR], [67, FLOOR - 1.5], { armL: [-20, -50], armR: [50, 20], legL: [-24, -54] }),
    ],
    duration: 1800,
  },
  "broad-jump": {
    frames: [
      stand({ torso: 140, leg: [66, -32], leg2: [66, -32], arm: [-60, -50], anchor: { joint: "hip", at: [14, 68] } }),
      stand({ torso: 150, leg: [10, -34], leg2: [10, -34], foot: 50, arm: [130, 136], anchor: { joint: "hip", at: [46, 48] } }),
      stand({ torso: 144, leg: [76, -20], leg2: [76, -20], arm: [84, 90], anchor: { joint: "hip", at: [64, 69.4] } }),
    ],
    duration: 2000,
    zoom: { scale: 0.84, at: [50, FLOOR] },
    props: () => [{ t: "line", a: [25, FLOOR + 1], b: [29, FLOOR + 1], w: 1.8, tone: "accent" }],
  },
  "tuck-jump": {
    frames: [
      stand({ torso: 150, leg: [54, -30], leg2: [54, -30], arm: [-40, -20] }),
      stand({ torso: 172, leg: [122, -14], leg2: [122, -14], arm: [54, 78], anchor: { joint: "ankle", at: [54, 62] } }),
    ],
    duration: 1300,
  },
  "jump-rope": { frames: jumpRopeFrames(5), duration: 800, props: (j, t) => rope(j, t) },
  "double-unders": {
    frames: jumpRopeFrames(10),
    duration: 900,
    // the rope passes twice under each jump: a second, trailing pass marks the speed
    props: (j, t) => [...rope(j, 3 * t - 1), ...rope(j, 3 * t - 1.12, 0.5)],
  },
  "shadow-boxing": { frames: PUNCHES, mode: "cycle", duration: 1600, props: (j) => bothHands(j, (p) => [{ t: "line", a: p, b: p, w: 4.4, tone: "accent" }]) },
  "heavy-bag": {
    frames: PUNCHES.map((p): SidePose => ({ ...p, anchor: { joint: "ankle", at: [53, FLOOR - 1.5] } })),
    mode: "cycle",
    duration: 1600,
    props: (j, t) => {
      const push = 2.2 * Math.max(0, Math.cos(4 * Math.PI * t));
      return [
        { t: "line", a: [82, 0], b: [82 + push * 0.4, 14], w: 1.4, tone: "prop" },
        { t: "poly", pts: [[75 + push * 0.4, 14], [89 + push * 0.4, 14], [90 + push, 62], [76 + push, 62]], tone: "prop", fill: true },
        ...bothHands(j, (p): Shape[] => [{ t: "line", a: p, b: p, w: 5, tone: "accent" }]),
      ];
    },
  },
  sprint: {
    frames: [
      stand({ torso: 154, arm: [-64, 30], arm2: [54, 146], leg: [74, -20], leg2: [-34, -50], foot2: 20, hip: [46, 55], anchor: undefined }),
      stand({ torso: 154, arm: [0, 90], arm2: [0, 90], leg: [24, -34], leg2: [16, -96], foot2: 0, hip: [46, 53], anchor: undefined }),
      stand({ torso: 154, arm: [54, 146], arm2: [-64, 30], leg: [-34, -50], leg2: [74, -20], foot: 20, hip: [46, 55], anchor: undefined }),
      stand({ torso: 154, arm: [0, 90], arm2: [0, 90], leg: [16, -96], leg2: [24, -34], foot: 0, hip: [46, 53], anchor: undefined }),
    ],
    mode: "cycle",
    duration: 620,
    props: (_j, t) => [30, 44, 58].map((y, i): Shape => {
      const x = 22 - ((t * 24 + i * 7) % 12);
      return { t: "line", a: [x, y], b: [x - 9, y], w: 1.2, tone: "accent" };
    }),
  },
  "outdoor-walk": { frames: walkCycle(), mode: "cycle", duration: 1400 },
  steps: {
    frames: walkCycle(),
    mode: "cycle",
    duration: 1400,
    // footprints left behind
    props: (_j, t) => [0, 1, 2, 3].map((k): Shape => {
      const x = 44 - k * 13 - ((t * 26) % 13);
      return { t: "line", a: [x, FLOOR + 1.5], b: [x + 5, FLOOR + 1.5], w: 2, tone: "accent" };
    }),
  },
  hiking: {
    frames: walkCycle({ torso: 168 }).map((p) => ({ ...p, arm: [34, 84] as Pair, hip: [50, 53] as Pt })),
    mode: "cycle",
    duration: 1600,
    floor: false,
    props: (j) => [
      { t: "poly", pts: [[0, 60], [18, 34], [32, 52], [46, 28], [66, 54], [80, 40], [100, 62], [100, slopeY(100)], [0, slopeY(0)]], tone: "propSoft", w: 1.2 },
      { t: "poly", pts: [[0, slopeY(0)], [100, slopeY(100)], [100, 100], [0, 100]], tone: "propSoft", fill: true },
      { t: "poly", pts: [spot(j.hip, j.shoulder, 0.2, -4, 0, 0, true).c, spot(j.hip, j.shoulder, 0.2, -14, 0, 0, true).c, spot(j.hip, j.shoulder, 0.85, -13, 0, 0, true).c, spot(j.hip, j.shoulder, 1, -4, 0, 0, true).c], tone: "prop", fill: true },
      { t: "line", a: [j.hand[0] - 1, j.hand[1] - 5], b: [j.hand[0] + 4, slopeY(j.hand[0] + 4)], w: 1.6, tone: "prop" },
    ],
  },
  swimming: {
    frames: [0, 1, 2, 3].map((k) => {
      const kick = k % 2 ? 9 : -9;
      return { hip: [46, 52] as Pt, torso: 94, arm: [90 - 90 * k, 90 - 90 * k] as Pair, arm2: [-90 - 90 * k, -90 - 90 * k] as Pair, leg: [-86 + kick, -90 + kick] as Pair, leg2: [-86 - kick, -90 - kick] as Pair, foot: -80, foot2: -80 };
    }),
    mode: "cycle",
    spin: true,
    duration: 1900,
    zoom: { scale: 0.92, at: [46, 60] },
    floor: false,
    props: (_j, t) => [0, 1, 2].flatMap((row) =>
      Array.from({ length: 16 }, (_, i): Shape => {
        const at = (x: number): Pt => [x, 60 + row * 9 + Math.sin(x / 5 + row + t * Math.PI * 2) * 1.4];
        return { t: "line", a: at(2 + i * 6), b: at(8 + i * 6), w: row ? 0.7 : 1.4, tone: "accent" };
      }),
    ),
  },
  cycling: {
    frames: pedalFrames([40, 49], [52, 73], 6, 136, [70, 49]),
    mode: "cycle",
    duration: 1000,
    props: (j) => [
      ...([[24, 79], [80, 79]] as Pt[]).map((c): Shape => ({ t: "circle", c, r: 11, tone: "propSoft", w: 2 })),
      ...([[[24, 79], [43, 60]], [[24, 79], [52, 73]], [[39, 54], [52, 73]], [[43, 60], [70, 56]], [[52, 73], [70, 56]], [[69, 50], [80, 79]]] as Array<[Pt, Pt]>).map(([a, b]): Shape => ({ t: "line", a, b, w: 1.8, tone: "propSoft" })),
      { t: "line", a: [34, 53.5], b: [45, 53.5], w: 3, tone: "propSoft" },
      { t: "line", a: [52, 73], b: j.ankle, w: 1.4, tone: "prop" },
      { t: "circle", c: [52, 73], r: 2, tone: "prop", fill: true },
      ...G.shortBar([70, 49]),
    ],
  },
  "air-bike": {
    frames: pedalFrames([38, 50], [52, 74], 6, 172, [60, 40]).map((p, k) => {
      const swing = 5 * Math.cos(rad(k * 60));
      const near = posed({ hip: p.hip, torso: 172, hand: [58 + swing, 38], hand2: [58 - swing, 38], armBend: "down" });
      return { ...p, arm: near.arm, arm2: near.arm2 };
    }),
    mode: "cycle",
    duration: 1000,
    props: (j) => [
      { t: "line", a: [20, FLOOR], b: [92, FLOOR], w: 3, tone: "propSoft" },
      { t: "line", a: [38, 55], b: [46, FLOOR], w: 2.4, tone: "propSoft" },
      { t: "line", a: [32, 54], b: [44, 54], w: 3, tone: "propSoft" },
      { t: "circle", c: [80, 72], r: 14, tone: "propSoft", w: 2 },
      ...[0, 45, 90, 135].map((a): Shape => ({ t: "line", a: [80 - 12 * Math.cos(rad(a)), 72 - 12 * Math.sin(rad(a))], b: [80 + 12 * Math.cos(rad(a)), 72 + 12 * Math.sin(rad(a))], w: 1.4, tone: "propSoft" })),
      { t: "line", a: j.hand2, b: [64, 78], w: 2, tone: "propSoft" },
      { t: "line", a: j.hand, b: [64, 78], w: 2, tone: "prop" },
      { t: "line", a: [52, 74], b: j.ankle, w: 1.4, tone: "prop" },
    ],
  },
  "recumbent-bike": {
    frames: pedalFrames([34, 68], [60, 66], 6, 204, [44, 68]),
    mode: "cycle",
    duration: 1000,
    props: (j) => [
      { t: "line", a: [14, FLOOR], b: [90, FLOOR], w: 3, tone: "propSoft" },
      ...P.bench(26, 46, 73),
      ...torsoPad(j, -8, 0, 0.95),
      { t: "line", a: [60, 66], b: [66, FLOOR], w: 2.4, tone: "propSoft" },
      { t: "circle", c: [76, 72], r: 11, tone: "propSoft", fill: true },
      { t: "line", a: [76, 62], b: [70, 38], w: 2.4, tone: "propSoft" },
      ...P.pad([68, 36], [72, 42], 4),
      { t: "line", a: [60, 66], b: j.ankle, w: 1.4, tone: "prop" },
      ...GEAR.handle(j.hand),
    ],
  },
  "arm-ergometer": {
    frames: [0, 1, 2, 3, 4, 5].map((k) => {
      const [x, y] = [5.5 * Math.cos(rad(k * 60)), 5.5 * Math.sin(rad(k * 60))];
      return seatedPlanted([38, 66], 178, { hand: [57 + x, 44 + y], hand2: [57 - x, 44 - y], armBend: "down" });
    }),
    mode: "cycle",
    duration: 1100,
    props: (j) => [
      ...seatProps(22, 50, 70),
      { t: "circle", c: [70, 44], r: 9, tone: "propSoft", fill: true },
      ...P.post(74, 48),
      { t: "line", a: [57, 44], b: [70, 44], w: 2, tone: "propSoft" },
      { t: "line", a: j.hand, b: j.hand2, w: 1.8, tone: "prop" },
      ...bothHands(j, GEAR.handle),
    ],
  },
  dance: {
    frames: [
      planted([46, 58], [38, FLOOR - 1.5], [62, FLOOR - 1.5], { armL: [70, 170], armR: [150, 165], tilt: 5 }),
      planted([50, 60], [38, FLOOR - 1.5], [62, FLOOR - 1.5], { armL: [70, 20], armR: [70, 20], tilt: 0 }),
      planted([54, 58], [38, FLOOR - 1.5], [62, FLOOR - 1.5], { armL: [150, 165], armR: [70, 170], tilt: -5 }),
      planted([50, 60], [38, FLOOR - 1.5], [62, FLOOR - 1.5], { armL: [40, -50], armR: [40, -50], tilt: 0 }),
    ],
    mode: "cycle",
    duration: 2000,
  },
  // arm circles
  "warm-up": {
    frames: [frontStand({ armL: [14, 10], armR: [14, 10], legL: [10, 0], legR: [10, 0] }), frontStand({ armL: [92, 94], armR: [92, 94], legL: [10, 0], legR: [10, 0] }), frontStand({ armL: [166, 172], armR: [166, 172], legL: [10, 0], legR: [10, 0] })],
    duration: 2600,
    props: (j) => ([[j.shoulderL!, -1], [j.shoulderR!, 1]] as Array<[Pt, 1 | -1]>).flatMap(([c, side]) =>
      Array.from({ length: 9 }, (_, i): Shape => {
        const at = (deg: number): Pt => [c[0] + side * 31 * Math.sin(rad(deg)), c[1] + 31 * Math.cos(rad(deg))];
        return { t: "line", a: at(30 + i * 13), b: at(36 + i * 13), w: 1, tone: "accent" };
      }),
    ),
  },
  // seated forward reach
  stretching: {
    frames: [floorSit({ torso: 176, arm: [60, 72] }), floorSit({ torso: 124, arm: [72, 76] })],
    duration: 3600,
    props: () => G.mat(16, 84),
  },
  "foam-rolling": {
    frames: [
      { hip: [44, 76], torso: 92, arm: [0, 90], leg: [-86, -88], foot: -40 },
      { hip: [54, 76], torso: 92, arm: [-22, 90], leg: [-86, -88], foot: -40 },
    ],
    duration: 2800,
    props: () => [{ t: "circle", c: [38, 85.5], r: 5, tone: "prop", fill: true }, { t: "circle", c: [38, 85.5], r: 2.2, tone: "propSoft", fill: true }],
  },
  // warrior II
  yoga: {
    frames: [planted([50, 62], [28, FLOOR - 1.5], [70, FLOOR - 1.5], { armL: [40, 40], armR: [40, 40] }), planted([42, 71], [28, FLOOR - 1.5], [70, FLOOR - 1.5], { armL: [90, 90], armR: [90, 90] })],
    duration: 4200,
    props: () => G.mat(12, 88),
  },
  // the hundred
  pilates: {
    frames: [
      { hip: [44, 84], torso: 242, head: -14, arm: [78, 80], leg: [122, 122], foot: 126 },
      { hip: [44, 84], torso: 242, head: -14, arm: [94, 98], leg: [122, 122], foot: 126 },
    ],
    duration: 900,
    props: () => G.mat(10, 82),
  },
};
