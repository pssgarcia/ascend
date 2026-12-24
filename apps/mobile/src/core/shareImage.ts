import type { RefObject } from "react";
import type Svg from "react-native-svg";
import { shapeFont, UNIT_GAP } from "../ui/pileShapes";
import { CARD_HEIGHT, CARD_WIDTH, PHOTO_COLOR, type CardDrawing, type Layer } from "../ui/shareShapes";
import { detectInstallEnv } from "./installApp";

/** The finished picture, ready to leave the app. */
export type SharePicture = File;
export interface PictureSource {
  drawing: CardDrawing;
  photo?: string;
  /** The drawing on screen; only the native app reads the picture from it. */
  svg: RefObject<Svg | null>;
}

const FILE_NAME = "ascend.png";

async function loadPhoto(uri: string): Promise<HTMLImageElement> {
  const img = new window.Image();
  img.src = uri;
  await img.decode();
  return img;
}

/** Covers the box with the photo, cutting what does not fit. */
export async function drawPhoto(ctx: CanvasRenderingContext2D, uri: string, box: { x: number; y: number; w: number; h: number }): Promise<void> {
  const img = await loadPhoto(uri);
  const k = Math.max(box.w / img.naturalWidth, box.h / img.naturalHeight);
  const [w, h] = [box.w / k, box.h / k];
  ctx.drawImage(img, (img.naturalWidth - w) / 2, (img.naturalHeight - h) / 2, w, h, box.x, box.y, box.w, box.h);
}

export function paintLayers(ctx: CanvasRenderingContext2D, layers: Layer[], at: { x: number; y: number; scale: number }): void {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const layer of layers) {
    const scale = layer.scale * at.scale;
    ctx.setTransform(scale, 0, 0, scale, at.x + layer.x * at.scale, at.y + layer.y * at.scale);
    for (const s of layer.shapes) {
      ctx.globalAlpha = s.kind === "path" ? (s.opacity ?? 1) : 1;
      if (s.kind === "path") {
        const path = new Path2D(s.d);
        if (s.fill) {
          ctx.fillStyle = s.fill;
          ctx.fill(path);
        }
        if (s.stroke) {
          ctx.strokeStyle = s.stroke;
          ctx.lineWidth = s.strokeWidth ?? 1;
          ctx.stroke(path);
        }
        continue;
      }
      ctx.fillStyle = s.fill;
      ctx.textAlign = s.anchor === "middle" ? "center" : (s.anchor ?? "start");
      ctx.font = `${s.size}px "${shapeFont(s.weight)}"`;
      ctx.letterSpacing = `${s.spacing ?? 0}px`;
      ctx.fillText(s.text, s.x, s.y);
      if (s.unit) {
        const x = s.x + ctx.measureText(s.text).width + UNIT_GAP;
        ctx.font = `${s.unit.size}px "${shapeFont(s.weight)}"`;
        ctx.letterSpacing = "0px";
        ctx.fillText(s.unit.text, x, s.y);
      }
    }
  }
  ctx.resetTransform();
}

/** Draws the picture on a canvas: an SVG turned into an image cannot use the page's fonts. */
export async function makePicture({ drawing: { layers, background, fade }, photo }: PictureSource): Promise<SharePicture> {
  const canvas = document.createElement("canvas");
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext("2d")!;
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  }
  if (photo) await drawPhoto(ctx, photo, { x: 0, y: 0, w: CARD_WIDTH, h: CARD_HEIGHT });
  if (fade) {
    const shade = ctx.createLinearGradient(0, fade.from, 0, fade.to);
    shade.addColorStop(0, `${PHOTO_COLOR}00`);
    shade.addColorStop(1, `${PHOTO_COLOR}E6`);
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  }
  paintLayers(ctx, layers, { x: 0, y: 0, scale: 1 });
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  if (!blob) throw new Error("The picture could not be created.");
  return new File([blob], FILE_NAME, { type: "image/png" });
}

/** Whether this browser opens the phone's share sheet with a picture; without it (most computers) the picture is downloaded. */
export function opensShareSheet(): boolean {
  if (typeof navigator === "undefined" || !navigator.canShare) return false;
  return navigator.canShare({ files: [new File([""], FILE_NAME, { type: "image/png" })] });
}

/** Whether a text can go along with the picture. */
export const sharesText = true;

/** Must run right from the tap: Safari refuses the share sheet after waiting for something else. */
export async function sharePicture(picture: SharePicture, text?: string): Promise<void> {
  if (opensShareSheet()) {
    try {
      await navigator.share({ files: [picture], ...(text ? { text } : {}) });
    } catch (e) {
      // The person closed the share sheet.
      if ((e as Error).name !== "AbortError") throw e;
    }
    return;
  }
  downloadPicture(picture);
}

function downloadPicture(picture: SharePicture): void {
  const url = URL.createObjectURL(picture);
  const a = document.createElement("a");
  a.href = url;
  a.download = FILE_NAME;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** On an iPhone the way to save a picture is "Save Image" in the share sheet; an installed app has no downloads. */
export async function savePicture(picture: SharePicture): Promise<void> {
  if (platform() === "ios") await sharePicture(picture);
  else downloadPicture(picture);
}

export type ShareApp = "Instagram" | "WhatsApp" | "X";

const platform = () => detectInstallEnv(navigator.userAgent, navigator.maxTouchPoints).platform;
/** Instagram only takes the picture from a phone's share sheet. */
export const shareApps = (): ShareApp[] => (opensShareSheet() && platform() !== "desktop" ? ["Instagram", "WhatsApp", "X"] : ["WhatsApp", "X"]);

/** On an iPhone, an https address opened from the home-screen app stays in a browser inside it; the app's own scheme leaves. */
export function appAddress(app: Exclude<ShareApp, "Instagram">, text: string, on: "ios" | "android" | "desktop"): string {
  const q = encodeURIComponent(text);
  if (app === "WhatsApp") return on === "desktop" ? `https://wa.me/?text=${q}` : `whatsapp://send?text=${q}`;
  return on === "ios" ? `twitter://post?message=${q}` : `https://x.com/intent/post?text=${q}`;
}

/**
 * Opens the app itself, except Instagram: its address opens an empty camera, so the share sheet takes the picture there,
 * with no text, which could leave Instagram out of the list. In the others a web page cannot attach a file: the link
 * shows the picture, which is also copied, to be pasted. The copy comes first: Safari only allows it right from the tap.
 * `ready` is the page of the link being created: the chat reads it as soon as it opens, and a phone may freeze this app.
 */
export async function openShareApp(app: ShareApp, picture: SharePicture, text: string, ready?: Promise<unknown>): Promise<{ copied: boolean }> {
  if (app === "Instagram") {
    await sharePicture(picture);
    return { copied: false };
  }
  const copied = await navigator.clipboard.write([new ClipboardItem({ "image/png": picture })]).then(() => true, () => false);
  const on = platform();
  const address = appAddress(app, text, on);
  if (on === "desktop") {
    window.open(address, "_blank", "noopener");
    return { copied };
  }
  await Promise.race([ready, new Promise((done) => setTimeout(done, 3000))]);
  window.location.href = address;
  return { copied };
}

/** Missing where the app cannot reach the clipboard. */
export const copyText: ((text: string) => Promise<void>) | undefined = typeof navigator !== "undefined" && navigator.clipboard ? (text) => navigator.clipboard.writeText(text) : undefined;
