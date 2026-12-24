// The Instagram profile picture: node src/profile.ts writes dist/profile.png. Instagram crops it to a circle.
import { palettes } from "@ascend/brand";
import { Resvg } from "@resvg/resvg-js";
import { mkdirSync, writeFileSync } from "node:fs";
import { BODY, face } from "./mascot.ts";
import { group, rect } from "./svg.ts";

const SIZE = 1080;
const dist = new URL("../dist/", import.meta.url);
// (200, 221) is the centre of the circle around the mountain, so its three corners sit at the same distance of the crop.
const body = rect(0, 0, SIZE, SIZE, 0, palettes.dark.bg) + group(`translate(${SIZE / 2} ${SIZE / 2}) scale(3.25) translate(-200 -221)`, BODY + face(218, { mood: "calm" }));

mkdirSync(dist, { recursive: true });
writeFileSync(new URL("profile.png", dist), new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}">${body}</svg>`).render().asPng());
