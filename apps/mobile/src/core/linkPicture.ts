import { CARD_HEIGHT, CARD_WIDTH, PHOTO_COLOR, type Layer } from "../ui/shareShapes";
import { drawPhoto, paintLayers, type PictureSource } from "./shareImage";

// The chosen picture laid out for a link preview (docs/specs/pro.md 2.6). Chats only show a wide picture large, so the
// words go to the left and the drawing (or the person's photo) to the right.

const WIDTH = 1200;
const HEIGHT = 630;
const PAD = 48;
/** The layers are measured on a small copy. */
const PROBE = 0.25;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const canvasOf = (w: number, h: number): CanvasRenderingContext2D => {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  return canvas.getContext("2d", { willReadFrequently: w < WIDTH })!;
};

function boundsOf(layers: Layer[]): Box | undefined {
  const [w, h] = [CARD_WIDTH * PROBE, CARD_HEIGHT * PROBE];
  const ctx = canvasOf(w, h);
  paintLayers(ctx, layers, { x: 0, y: 0, scale: PROBE });
  const { data } = ctx.getImageData(0, 0, w, h);
  let [left, top, right, bottom] = [w, h, -1, -1];
  for (let i = 3; i < data.length; i += 4) {
    if (!data[i]) continue;
    const x = ((i - 3) / 4) % w;
    const y = Math.floor((i - 3) / 4 / w);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = y;
  }
  return right < 0 ? undefined : { x: left / PROBE, y: top / PROBE, w: (right - left + 1) / PROBE, h: (bottom - top + 1) / PROBE };
}

function fit(ctx: CanvasRenderingContext2D, layers: Layer[], into: Box, align: "left" | "center"): void {
  const box = boundsOf(layers);
  if (!box) return;
  const scale = Math.min(into.w / box.w, into.h / box.h);
  paintLayers(ctx, layers, {
    x: into.x + (align === "left" ? 0 : (into.w - box.w * scale) / 2) - box.x * scale,
    y: into.y + (into.h - box.h * scale) / 2 - box.y * scale,
    scale,
  });
}

/** JPEG in base64, or undefined when it could not be made: the link then goes without a picture of its own. */
export async function makeLinkPicture({ drawing, photo }: PictureSource): Promise<string | undefined> {
  const ctx = canvasOf(WIDTH, HEIGHT);
  ctx.fillStyle = drawing.background ?? PHOTO_COLOR;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  const foot = drawing.layers.filter((l) => l.foot);
  const body = drawing.layers.filter((l) => !l.foot);
  const figures = body.filter((l) => l.figure || l.beside);
  const words = body.filter((l) => !l.figure && !l.beside);
  const left: Box = { x: PAD, y: PAD, w: 500, h: foot.length ? HEIGHT - 3 * PAD - 40 : HEIGHT - 2 * PAD };
  const right: Box = { x: 600, y: PAD, w: WIDTH - 600 - PAD, h: HEIGHT - 2 * PAD };
  if (photo) {
    await drawPhoto(ctx, photo, { x: 600, y: 0, w: 600, h: HEIGHT });
    fit(ctx, body, left, "left");
  } else if (figures.length && words.length) {
    fit(ctx, words, left, "left");
    fit(ctx, figures, right, "center");
  } else {
    fit(ctx, body, { x: PAD, y: PAD, w: WIDTH - 2 * PAD, h: left.h }, "center");
  }
  if (foot.length) fit(ctx, foot, { x: PAD, y: HEIGHT - PAD - 40, w: 500, h: 40 }, "left");
  return ctx.canvas.toDataURL("image/jpeg", 0.85).split(",")[1];
}
