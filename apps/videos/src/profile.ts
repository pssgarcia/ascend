// The Instagram profile picture, the brand mark: node src/profile.ts writes dist/profile.png. Instagram crops it to a circle.
import { palettes } from "@ascend/brand";
import { Resvg } from "@resvg/resvg-js";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { group, rect } from "./svg.ts";

const SIZE = 1080;
const dist = new URL("../dist/", import.meta.url);
const mark = readFileSync(new URL("../../../packages/brand/mark.svg", import.meta.url), "utf8");
// (50, 50.5) is the middle of the drawing inside the mark's 100×100 box.
const body = rect(0, 0, SIZE, SIZE, 0, palettes.dark.bg) + group(`translate(${SIZE / 2} ${SIZE / 2}) scale(7.4) translate(-50 -50.5)`, mark);

mkdirSync(dist, { recursive: true });
writeFileSync(new URL("profile.png", dist), new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}">${body}</svg>`).render().asPng());
