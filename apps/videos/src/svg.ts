export const WIDTH = 1080;
export const HEIGHT = 1920;

export const clamp = (v: number) => Math.min(1, Math.max(0, v));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (v: number) => {
  const t = clamp(v);
  return t * t * (3 - 2 * t);
};
/** Eased progress of `t` between `from` and `to`. */
export const during = (t: number, from: number, to: number) => smooth((t - from) / (to - from));
export const easeOut = (v: number) => 1 - Math.pow(1 - clamp(v), 4);
export const easeIn = (v: number) => Math.pow(clamp(v), 3);
/** Goes past the end and settles back. */
export const overshoot = (v: number) => {
  const t = clamp(v) - 1;
  return 1 + 2.4 * t * t * t + 1.4 * t * t;
};

export const group = (transform: string, body: string, opacity = 1) =>
  opacity <= 0 ? "" : `<g transform="${transform}" opacity="${opacity}">${body}</g>`;

export const polyline = (points: number[][], color: string, width: number) =>
  `<path d="M${points.map((p) => p.join(" ")).join(" L")}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;

export const rect = (x: number, y: number, w: number, h: number, r: number, fill: string, opacity = 1) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" opacity="${opacity}"/>`;

type TextStyle = { size: number; color: string; weight?: 600 | 800; opacity?: number; anchor?: "start" | "middle" | "end" };

export const text = (x: number, y: number, value: string, { size, color, weight = 800, opacity = 1, anchor = "middle" }: TextStyle) =>
  opacity <= 0
    ? ""
    : `<text x="${x}" y="${y}" font-family="Manrope" font-weight="${weight}" font-size="${size}" letter-spacing="${-size * 0.03}" text-anchor="${anchor}" fill="${color}" opacity="${opacity}">${value}</text>`;

/** One line whose words rise into place one after the other, then leaves upwards. */
export function words(t: number, y: number, value: string, from: number, to: number, style: TextStyle): string {
  if (t < from || t > to) return "";
  let offset = 0;
  const spans = value.split(" ").map((word, i) => {
    const p = easeOut((t - from - i * 0.09) / 0.4);
    const target = (1 - p) * style.size * 0.6;
    const dy = target - offset;
    offset = target;
    return `<tspan dy="${dy}" fill-opacity="${p}">${word} </tspan>`;
  });
  const leave = easeIn((t - (to - 0.22)) / 0.22);
  return group(`translate(0 ${-leave * 70})`, text(WIDTH / 2, y, spans.join(""), style), 1 - leave);
}
