import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { Linking } from "react-native";
import { CARD_HEIGHT, CARD_WIDTH } from "../ui/shareShapes";
import { base64ToBytes } from "./files";
import type { PictureSource, ShareApp } from "./shareImage";

export type { PictureSource, ShareApp } from "./shareImage";
/** Where the finished picture is on the device. */
export type SharePicture = string;

export async function makePicture({ svg }: PictureSource): Promise<SharePicture> {
  const base64 = await new Promise<string>((done, fail) => {
    if (!svg.current) return fail(new Error("The picture could not be created."));
    svg.current.toDataURL(done, { width: CARD_WIDTH, height: CARD_HEIGHT });
  });
  const file = new File(Paths.cache, "ascend.png");
  file.create({ overwrite: true });
  file.write(base64ToBytes(base64));
  return file.uri;
}

export const opensShareSheet = (): boolean => true;

/** expo-sharing sends one file and no text. */
export const sharesText = false;

export async function sharePicture(picture: SharePicture, _text?: string): Promise<void> {
  await Sharing.shareAsync(picture, { mimeType: "image/png" });
}

/** The share sheet has the option to save the picture. */
export const savePicture = (picture: SharePicture): Promise<void> => sharePicture(picture);

export const shareApps = (): ShareApp[] => ["Instagram", "WhatsApp", "X"];

/** No clipboard module here: Instagram, which only takes a picture, goes through the share sheet. */
export async function openShareApp(app: ShareApp, picture: SharePicture, text: string, _ready?: Promise<unknown>): Promise<{ copied: boolean }> {
  const q = encodeURIComponent(text);
  if (app === "Instagram") await sharePicture(picture);
  else await Linking.openURL(app === "WhatsApp" ? `whatsapp://send?text=${q}` : `https://x.com/intent/post?text=${q}`);
  return { copied: false };
}

// No clipboard module in the native app.
export const copyText: ((text: string) => Promise<void>) | undefined = undefined;
