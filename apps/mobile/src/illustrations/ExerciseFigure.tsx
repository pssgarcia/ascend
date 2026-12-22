import React, { useEffect, useId, useMemo, useState } from "react";
import Svg, { Circle, Defs, Ellipse, G, Line, LinearGradient, Path, Polygon, RadialGradient, Rect, Stop } from "react-native-svg";
import { draw, type FigureSpec, type Shape, type Tone } from "./figureKit";

// A studio look: light grey mannequin on a dark backdrop, the trained muscle glowing warm. The palette is
// fixed (not themed) so the figure reads the same in light and dark mode, like a photo would.
const SHADES: Partial<Record<Tone, [string, string, string]>> = {
  body: ["#F6F7F9", "#CDD1D7", "#868C95"],
  far: ["#ADB2B9", "#878C94", "#575C64"],
  shorts: ["#50545C", "#2C2F35", "#15171A"],
  shortsFar: ["#34373D", "#222428", "#101113"],
};
const BACKDROP = ["#4C5462", "#2B3039", "#16191E"] as const;
const MUSCLE = ["#FFE7A1", "#FF9B3D", "#E2452C"] as const;
export const DEFAULT_GLOW = "#FF7A3D";
const LIGHT: [number, number] = [-0.55, -0.83];

const f2 = (n: number) => n.toFixed(2);

function capsule(a: [number, number], b: [number, number], ra: number, rb: number) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-6;
  const d = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  const n = [-d[1]!, d[0]!];
  const p = (c: [number, number], s: number, r: number) => `${f2(c[0] + n[0]! * r * s)},${f2(c[1] + n[1]! * r * s)}`;
  const path = `M${p(a, 1, ra)}L${p(b, 1, rb)}A${f2(rb)},${f2(rb)} 0 0 0 ${p(b, -1, rb)}L${p(a, -1, ra)}A${f2(ra)},${f2(ra)} 0 0 0 ${p(a, 1, ra)}Z`;
  // gradient runs across the segment, from the side facing the light to the shadow side
  const lit = n[0]! * LIGHT[0] + n[1]! * LIGHT[1] >= 0 ? 1 : -1;
  const r = Math.max(ra, rb);
  const m: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  return { path, from: [m[0] + n[0]! * r * lit, m[1] + n[1]! * r * lit], to: [m[0] - n[0]! * r * lit, m[1] - n[1]! * r * lit] };
}

function render(shapes: Shape[], glow: string, uid: string) {
  const defs: React.ReactNode[] = [];
  const nodes = shapes.map((s, i) => {
    switch (s.t) {
      case "limb": {
        const shade = SHADES[s.tone] ?? SHADES.body!;
        const c = capsule(s.a, s.b, s.ra, s.rb);
        const id = `${uid}l${i}`;
        defs.push(
          <LinearGradient key={id} id={id} gradientUnits="userSpaceOnUse" x1={c.from[0]} y1={c.from[1]} x2={c.to[0]} y2={c.to[1]}>
            <Stop offset="0" stopColor={shade[0]} />
            <Stop offset="0.45" stopColor={shade[1]} />
            <Stop offset="1" stopColor={shade[2]} />
          </LinearGradient>,
        );
        return <Path key={i} d={c.path} fill={`url(#${id})`} />;
      }
      case "path": {
        const shade = SHADES[s.tone] ?? SHADES.body!;
        const id = `${uid}p${i}`;
        defs.push(
          <LinearGradient key={id} id={id} gradientUnits="userSpaceOnUse" x1={s.axis[0][0]} y1={s.axis[0][1]} x2={s.axis[1][0]} y2={s.axis[1][1]}>
            <Stop offset="0" stopColor={shade[2]} />
            <Stop offset="0.38" stopColor={shade[0]} />
            <Stop offset="0.62" stopColor={shade[1]} />
            <Stop offset="1" stopColor={shade[2]} />
          </LinearGradient>,
        );
        return <Path key={i} d={s.d} fill={`url(#${id})`} />;
      }
      case "ball":
        return <Circle key={i} cx={s.c[0]} cy={s.c[1]} r={s.r} fill={`url(#${uid}b-${SHADES[s.tone] ? s.tone : "body"})`} />;
      case "muscle": {
        const rot = `rotate(${f2(s.rot)} ${f2(s.c[0])} ${f2(s.c[1])})`;
        if (s.tone === "shadow") return <Ellipse key={i} cx={s.c[0]} cy={s.c[1]} rx={s.rx} ry={s.ry} fill={`url(#${uid}shadow)`} />;
        const strength = { hl: 1, hlFar: 0.6, hlSoft: 0.42, hlSoftFar: 0.25 }[s.tone as "hl"] ?? 1;
        return (
          <G key={i} transform={rot} opacity={strength}>
            <Ellipse cx={s.c[0]} cy={s.c[1]} rx={s.rx * 1.7} ry={s.ry * 2} fill={glow} fillOpacity={0.14} />
            <Ellipse cx={s.c[0]} cy={s.c[1]} rx={s.rx * 1.3} ry={s.ry * 1.45} fill={glow} fillOpacity={0.26} />
            <Ellipse cx={s.c[0]} cy={s.c[1]} rx={s.rx} ry={s.ry} fill={`url(#${uid}muscle)`} stroke="#FFE2B8" strokeOpacity={0.55} strokeWidth={0.35} />
          </G>
        );
      }
      case "line": {
        const style = lineStyle(s.tone);
        return <Line key={i} x1={s.a[0]} y1={s.a[1]} x2={s.b[0]} y2={s.b[1]} stroke={style.color} strokeOpacity={style.opacity} strokeWidth={s.w} strokeLinecap="round" />;
      }
      case "circle": {
        const style = solidStyle(s.tone);
        return s.fill ? (
          <Circle key={i} cx={s.c[0]} cy={s.c[1]} r={s.r} fill={style.fill} stroke={style.edge} strokeWidth={style.edge ? 0.5 : 0} />
        ) : (
          <Circle key={i} cx={s.c[0]} cy={s.c[1]} r={s.r} fill="none" stroke={lineStyle(s.tone).color} strokeOpacity={lineStyle(s.tone).opacity} strokeWidth={s.w ?? 1.5} />
        );
      }
      case "poly": {
        const pts = s.pts.map((p) => `${f2(p[0])},${f2(p[1])}`).join(" ");
        const style = solidStyle(s.tone);
        return s.fill ? (
          <Polygon key={i} points={pts} fill={style.fill} stroke={style.edge} strokeWidth={style.edge ? 0.5 : 0} strokeLinejoin="round" />
        ) : (
          <Polygon key={i} points={pts} fill="none" stroke={lineStyle(s.tone).color} strokeOpacity={lineStyle(s.tone).opacity} strokeWidth={s.w ?? 1.5} strokeLinejoin="round" />
        );
      }
    }
  });
  return { defs, nodes };
}

/** Strokes: bars and frames are brushed metal, cables a cool light, body creases a soft shadow. */
function lineStyle(tone: Tone): { color: string; opacity?: number } {
  switch (tone) {
    case "prop":
      return { color: "#C9CED5" };
    case "propSoft":
      return { color: "#5E6773" };
    case "accent":
      return { color: "#A9CCFF", opacity: 0.9 };
    case "floor":
      return { color: "#FFFFFF", opacity: 0.07 };
    case "crease":
      return { color: "#7E848D", opacity: 0.55 };
    default:
      return { color: "#CDD1D7" };
  }
}

/** Fills: weights are dark iron with a lit rim; benches and machines dark padding/steel. */
function solidStyle(tone: Tone): { fill: string; edge?: string } {
  switch (tone) {
    case "prop":
      return { fill: "#2C3036", edge: "#8A929C" };
    case "propSoft":
      return { fill: "#3C434E", edge: "#6A7380" };
    case "accent":
      return { fill: "#A9CCFF" };
    default:
      return { fill: "#CDD1D7" };
  }
}

function sharedDefs(uid: string) {
  return [
    <RadialGradient key="bg" id={`${uid}bg`} cx="50%" cy="42%" r="70%">
      <Stop offset="0" stopColor={BACKDROP[0]} />
      <Stop offset="0.55" stopColor={BACKDROP[1]} />
      <Stop offset="1" stopColor={BACKDROP[2]} />
    </RadialGradient>,
    <RadialGradient key="muscle" id={`${uid}muscle`} cx="45%" cy="40%" r="60%">
      <Stop offset="0" stopColor={MUSCLE[0]} />
      <Stop offset="0.5" stopColor={MUSCLE[1]} />
      <Stop offset="1" stopColor={MUSCLE[2]} />
    </RadialGradient>,
    <RadialGradient key="shadow" id={`${uid}shadow`} cx="50%" cy="50%" r="50%">
      <Stop offset="0" stopColor="#000000" stopOpacity={0.5} />
      <Stop offset="1" stopColor="#000000" stopOpacity={0} />
    </RadialGradient>,
    ...(Object.keys(SHADES) as Tone[]).map((tone) => {
      const s = SHADES[tone]!;
      return (
        <RadialGradient key={`b-${tone}`} id={`${uid}b-${tone}`} cx="40%" cy="34%" r="70%">
          <Stop offset="0" stopColor={s[0]} />
          <Stop offset="0.5" stopColor={s[1]} />
          <Stop offset="1" stopColor={s[2]} />
        </RadialGradient>
      );
    }),
  ];
}

/**
 * One exercise drawn as an animated, shaded figure. `animate={false}` renders a single still frame
 * (`phase`, default the end of the movement), which is what list thumbnails use.
 */
export function ExerciseFigure({
  spec,
  muscle,
  secondary,
  highlight = DEFAULT_GLOW,
  size,
  animate = true,
  phase = 0.5,
  crop = 0,
}: {
  spec: FigureSpec;
  muscle: string;
  /** Secondary muscles glow softer. */
  secondary?: readonly string[];
  highlight?: string;
  size: number;
  animate?: boolean;
  phase?: number;
  /** Trim this many units from every side of the 100x100 box (zooms in for small thumbnails). */
  crop?: number;
}) {
  // gradient ids are document-wide on the web, so every figure gets its own prefix
  const uid = `fig${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const [t, setT] = useState(phase);
  useEffect(() => {
    if (!animate) return;
    const duration = spec.duration ?? 2600;
    let frame = 0;
    let last = 0;
    const start = Date.now() - phase * duration;
    const tick = () => {
      const now = Date.now();
      if (now - last > 33) {
        last = now;
        setT(((now - start) % duration) / duration);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [animate, spec, phase]);
  const shapes = useMemo(() => draw(spec, animate ? t : phase, muscle, secondary), [spec, t, phase, animate, muscle, secondary]);
  const { defs, nodes } = render(shapes, highlight, uid);
  const box = 100 - 2 * crop;
  return (
    <Svg width={size} height={size} viewBox={`${crop} ${crop} ${box} ${box}`}>
      <Defs>
        {sharedDefs(uid)}
        {defs}
      </Defs>
      <Rect x={crop} y={crop} width={box} height={box} fill={`url(#${uid}bg)`} />
      {nodes}
    </Svg>
  );
}
