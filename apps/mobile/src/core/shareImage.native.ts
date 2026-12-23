import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { CARD_HEIGHT, CARD_WIDTH } from "../ui/shareShapes";
import { base64ToBytes } from "./files";
import type { PictureSource } from "./shareImage";

export type { PictureSource } from "./shareImage";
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

export async function sharePicture(picture: SharePicture): Promise<void> {
  await Sharing.shareAsync(picture, { mimeType: "image/png" });
}

/** The share sheet has the option to save the picture. */
export const savePicture = sharePicture;

// No clipboard module in the native app.
export const copyText: ((text: string) => Promise<void>) | undefined = undefined;
