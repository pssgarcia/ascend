import React, { useEffect, useMemo, useState } from "react";
import Svg, { Circle, Line, Polygon } from "react-native-svg";
import { colors } from "../ui/theme";
import { draw, type FigureSpec, type Shape, type Tone } from "./figures";


function toneColor(tone: Tone, highlight: string): { color: string; opacity?: number } {
  switch (tone) {
    case "body":
      return { color: colors.text };
    case "far":
      return { color: colors.text, opacity: 0.35 };
    case "hl":
      return { color: highlight };
    case "hlFar":
      return { color: highlight, opacity: 0.45 };
    case "prop":
      return { color: colors.text, opacity: 0.85 };
    case "propSoft":
      return { color: colors.surface3 };
    case "floor":
      return { color: colors.border };
    case "accent":
      return { color: colors.accent };
  }
}

function render(shapes: Shape[], highlight: string) {
  return shapes.map((s, i) => {
    const { color, opacity } = toneColor(s.tone, highlight);
    if (s.t === "line") return <Line key={i} x1={s.a[0]} y1={s.a[1]} x2={s.b[0]} y2={s.b[1]} stroke={color} strokeOpacity={opacity} strokeWidth={s.w} strokeLinecap="round" />;
    if (s.t === "circle")
      return s.fill ? (
        <Circle key={i} cx={s.c[0]} cy={s.c[1]} r={s.r} fill={color} fillOpacity={opacity} />
      ) : (
        <Circle key={i} cx={s.c[0]} cy={s.c[1]} r={s.r} fill="none" stroke={color} strokeOpacity={opacity} strokeWidth={s.w ?? 1.5} />
      );
    const pts = s.pts.map((p) => `${p[0]},${p[1]}`).join(" ");
    return s.fill ? (
      <Polygon key={i} points={pts} fill={color} fillOpacity={opacity} />
    ) : (
      <Polygon key={i} points={pts} fill="none" stroke={color} strokeOpacity={opacity} strokeWidth={s.w ?? 1.5} strokeLinejoin="round" />
    );
  });
}

/**
 * One exercise drawn as an animated figure. `animate={false}` renders a single still frame
 * (`phase`, default the end of the movement), which is what list thumbnails use.
 */
export function ExerciseFigure({
  spec,
  muscle,
  highlight,
  size,
  animate = true,
  phase = 0.5,
  crop = 0,
}: {
  spec: FigureSpec;
  muscle: string;
  highlight: string;
  size: number;
  animate?: boolean;
  phase?: number;
  /** Trim this many units from every side of the 100x100 box (zooms in for small thumbnails). */
  crop?: number;
}) {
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
  const shapes = useMemo(() => draw(spec, animate ? t : phase, muscle), [spec, t, phase, animate, muscle]);
  return (
    <Svg width={size} height={size} viewBox={`${crop} ${crop} ${100 - 2 * crop} ${100 - 2 * crop}`}>
      {render(shapes, highlight)}
    </Svg>
  );
}
