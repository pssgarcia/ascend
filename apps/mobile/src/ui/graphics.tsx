import React from "react";
import { View } from "react-native";
import Svg, { Circle, Line, Path, Polyline, Rect, Text as SvgText } from "react-native-svg";
import { t } from "../i18n";
import { T } from "./kit";
import { colors, FONT_FILES, palettes, radius } from "./theme";

const PATHS = {
  dumbbell: "M6.5 6.5v11M17.5 6.5v11M3 9v6M21 9v6M6.5 12h11",
  history: "M12 7v5l3 2M3 12a9 9 0 109-9 9 9 0 00-6.4 2.6L3 8M3 3v5h5",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  chart: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  spark: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3zM19 16l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7.7-2z",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  check: "M5 13l4 4L19 7",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
  edit: "M4 20h4L19 9l-4-4L4 16v4z",
  chevronRight: "M9 5l7 7-7 7",
  chevronDown: "M5 9l7 7 7-7",
  chevronUp: "M5 15l7-7 7 7",
  timer: "M12 8v5l3 2M9 2h6M12 4a8 8 0 100 16 8 8 0 000-16z",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  moreVertical: "M12 5h.01M12 12h.01M12 19h.01",
  gear: "M12 15a3 3 0 100-6 3 3 0 000 6zM19 12l2-1-1-3-2 .5-1.5-1.5.5-2-3-1-1 2h-2l-1-2-3 1 .5 2L6.5 8.5 4.5 8l-1 3 2 1v2l-2 1 1 3 2-.5L8.5 17.5l-.5 2 3 1 1-2h2l1 2 3-1-.5-2 1.5-1.5 2 .5 1-3-2-1z",
  x: "M6 6l12 12M18 6L6 18",
  copy: "M9 9h11v11H9zM5 15V4h11",
  folder: "M3 6h6l2 2h10v11H3z",
  link: "M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1",
  trophy: "M8 4h8v5a4 4 0 01-8 0V4zM8 6H4a3 3 0 003 4M16 6h4a3 3 0 01-3 4M12 13v4M8 20h8",
  info: "M12 8h.01M11 12h1v5h1M12 3a9 9 0 100 18 9 9 0 000-18z",
  arrowUp: "M12 19V5M6 11l6-6 6 6",
  arrowDown: "M12 5v14M6 13l6 6 6-6",
  pause: "M8 5v14M16 5v14",
  play: "M7 5l12 7-12 7z",
  share: "M12 3v12M7 8l5-5 5 5M5 14v6h14v-6",
  download: "M12 3v12M7 10l5 5 5-5M5 20h14",
  home: "M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10",
  user: "M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0",
  search: "M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-5-5",
  calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
  clock: "M12 7v5l3 2M12 3a9 9 0 100 18 9 9 0 000-18z",
  weight: "M6 8h12l2 12H4L6 8zM9 8a3 3 0 116 0",
  arrowLeft: "M19 12H5M11 6l-6 6 6 6",
  folderPlus: "M3 6h6l2 2h10v11H3zM12 11v5M9.5 13.5h5",
  clipboard: "M9 4h6v3H9zM7 5H5v16h14V5h-2M9 12h6M9 16h4",
  globe: "M12 3a9 9 0 100 18 9 9 0 000-18zM3 12h18M12 3c2.5 3 2.5 15 0 18M12 3c-2.5 3-2.5 15 0 18",
  moon: "M20 14A8 8 0 1110 4a6.5 6.5 0 0010 10z",
  ruler: "M3 17L17 3l4 4L7 21zM7 13l2 2M10 10l2 2M13 7l2 2",
  server: "M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01",
  database: "M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
  lock: "M7 11V8a5 5 0 0110 0v3M5 11h14v9H5z",
  medal: "M8 3l4 6 4-6M12 21a6 6 0 100-12 6 6 0 000 12zM12 13v4",
  caretDown: "M6 9l6 6 6-6z",
  caretRight: "M9 6l6 6-6 6z",
  apple: "M12 7c-2-1.6-7-1.2-7 4.5C5 16 8 20 10 20c1 0 1.3-.5 2-.5s1 .5 2 .5c2 0 5-4 5-8.5C19 5.8 14 5.4 12 7zM12 7c0-2 1-3.5 3-4",
  droplet: "M12 3s6 6.5 6 11a6 6 0 01-12 0c0-4.5 6-11 6-11z",
  pill: "M10.5 3.5a5 5 0 017 7l-7 7a5 5 0 01-7-7l7-7zM7 10l7 7",
  star: "M12 3l2.7 5.6 6.1.8-4.4 4.3 1 6.1L12 17l-5.4 2.8 1-6.1-4.4-4.3 6.1-.8L12 3z",
  swap: "M4 8h14l-3-3M20 16H6l3 3",
  flame: "M12 3c1 3.5 5 5.5 5 10a5 5 0 01-10 0c0-2.2 1.2-3.6 2.4-4.8.3 1.6 1 2.6 2.1 3 0-3 .2-5.5.5-8.2z",
  help: "M12 3a9 9 0 100 18 9 9 0 000-18zM9.5 9.5a2.5 2.5 0 115 0c0 1.7-2.5 2.2-2.5 4M12 17h.01",
  compose: "M11 4H4v16h16v-7M18.5 2.5a2.1 2.1 0 013 3L12 15l-4 1 1-4 9.5-9.5z",
  camera: "M3 8h4l2-3h6l2 3h4v11H3zM12 17a4 4 0 100-8 4 4 0 000 8z",
  layers: "M12 3l9 5-9 5-9-5 9-5zM3 13l9 5 9-5",
  addSquare: "M4 4h16v16H4zM12 8v8M8 12h8",
  phone: "M7 2h10v20H7zM11 18h2",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 22, color = colors.text, strokeWidth = 2 }: { name: IconName; size?: number; color?: string; strokeWidth?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
      <Path d={PATHS[name]} />
    </Svg>
  );
}

// Brand (D78): the A of Ascend with a loaded bar for its crossbar. Same drawing as packages/brand/mark.svg.

/** The bare mark, on a 100-unit grid. */
export function BrandMark({ size = 32, color = colors.accent }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100">
      <Path d="M21 84 L50 17 L79 84" fill="none" stroke={color} strokeWidth={11.5} strokeLinecap="round" strokeLinejoin="round" />
      <Rect x={9} y={60.5} width={82} height={5} rx={2.5} fill={color} />
      <Rect x={7} y={48} width={9} height={30} rx={3.5} fill={color} />
      <Rect x={84} y={48} width={9} height={30} rx={3.5} fill={color} />
    </Svg>
  );
}

/** The app icon as the home screen shows it: always the dark tile, whatever the theme. */
export function AppIcon({ size = 72 }: { size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.225, backgroundColor: palettes.dark.bg, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
      <BrandMark size={size * 0.62} color={palettes.dark.accent} />
    </View>
  );
}

/** Google's "G", as its sign-in branding guidelines ask for on a "Continue with Google" button (#128). */
export function GoogleMark({ size = 20 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48">
      <Path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <Path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <Path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <Path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </Svg>
  );
}

export function LineChart({
  points,
  width = 320,
  height = 140,
  color = colors.accent,
  formatY = (v: number) => String(Math.round(v * 10) / 10),
  emptyLabel,
}: {
  points: Array<{ x: number; y: number }>;
  width?: number;
  height?: number;
  color?: string;
  formatY?: (v: number) => string;
  emptyLabel?: string;
}) {
  if (points.length < 2) {
    return (
      <View style={{ height, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface2, borderRadius: radius.md }}>
        <T v="small" color={colors.muted}>{emptyLabel ?? t("Not enough data yet")}</T>
      </View>
    );
  }
  /** The top leaves room for the value written above the last point when it is the highest. */
  const pad = { l: 36, r: 8, t: 22, b: 10 };
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  let minY = Math.min(...ys);
  let maxY = Math.max(...ys);
  if (minY === maxY) {
    minY -= 1;
    maxY += 1;
  }
  const sx = (x: number) => pad.l + ((x - minX) / Math.max(1, maxX - minX)) * (width - pad.l - pad.r);
  const sy = (y: number) => pad.t + (1 - (y - minY) / (maxY - minY)) * (height - pad.t - pad.b);
  const line = points.map((p) => `${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(" ");
  const last = points[points.length - 1]!;
  return (
    <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
      <Line x1={pad.l} x2={width - pad.r} y1={sy(maxY)} y2={sy(maxY)} stroke={colors.border} strokeWidth={1} />
      <Line x1={pad.l} x2={width - pad.r} y1={sy(minY)} y2={sy(minY)} stroke={colors.border} strokeWidth={1} />
      <SvgText x={pad.l - 6} y={sy(maxY) + 4} fill={colors.muted} fontSize={10} fontFamily={FONT_FILES[400]} textAnchor="end">{formatY(maxY)}</SvgText>
      <SvgText x={pad.l - 6} y={sy(minY) + 4} fill={colors.muted} fontSize={10} fontFamily={FONT_FILES[400]} textAnchor="end">{formatY(minY)}</SvgText>
      <Polyline points={line} fill="none" stroke={color} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
      {points.map((p, i) => (
        <Circle key={i} cx={sx(p.x)} cy={sy(p.y)} r={i === points.length - 1 ? 4.5 : 2.5} fill={color} />
      ))}
      <SvgText x={sx(last.x)} y={sy(last.y) - 9} fill={colors.text} fontSize={11} fontFamily={FONT_FILES[700]} textAnchor="end">{formatY(last.y)}</SvgText>
    </Svg>
  );
}

/** A bare curve with the area under it: the shape is the message, so no axes or values. */
export function TrendCurve({ values, height = 96, color = colors.accent }: { values: number[]; height?: number; color?: string }) {
  const width = 320;
  const pad = 8;
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  const x = (i: number) => pad + (i / Math.max(1, values.length - 1)) * (width - 2 * pad);
  const y = (v: number) => pad + (1 - (v - min) / span) * (height - 2 * pad);
  const line = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  const last = values.length - 1;
  return (
    <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
      <Path d={`M${line.join("L")}L${x(last)},${height}L${x(0)},${height}Z`} fill={color} opacity={0.16} />
      <Polyline points={line.join(" ")} fill="none" stroke={color} strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" />
      <Circle cx={x(last)} cy={y(values[last]!)} r={6} fill={color} />
    </Svg>
  );
}

export function BarChart({ values, labels, height = 120, color = colors.accent, width = 320, highlightLast = true, showValues = true }: { values: number[]; labels?: string[]; height?: number; color?: string; width?: number; highlightLast?: boolean; showValues?: boolean }) {
  const max = Math.max(1, ...values);
  const gap = 8;
  const bw = (width - gap * (values.length - 1)) / Math.max(1, values.length);
  const h = height - 22;
  return (
    <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
      {values.map((v, i) => {
        const bh = (v / max) * h;
        const x = i * (bw + gap);
        return (
          <React.Fragment key={i}>
            <Rect x={x} y={h - bh} width={bw} height={Math.max(bh, v > 0 ? 2 : 0)} rx={4} fill={!highlightLast || i === values.length - 1 ? color : colors.surface3} />
            {showValues && v > 0 ? <SvgText x={x + bw / 2} y={h - bh - 4} fill={colors.muted} fontSize={10} fontFamily={FONT_FILES[400]} textAnchor="middle">{v}</SvgText> : null}
            {labels?.[i] ? <SvgText x={x + bw / 2} y={height - 5} fill={colors.faint} fontSize={10} fontFamily={FONT_FILES[400]} textAnchor="middle">{labels[i]}</SvgText> : null}
          </React.Fragment>
        );
      })}
    </Svg>
  );
}

export function ProgressBar({ value, color = colors.accent }: { value: number; color?: string }) {
  return (
    <View style={{ height: 6, borderRadius: 3, backgroundColor: colors.surface3, overflow: "hidden" }}>
      <View style={{ height: 6, width: `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%`, backgroundColor: color }} />
    </View>
  );
}
