import { describe, expect, it, vi } from "vitest";
import { handleShare } from "../src/sharePage";

const TOKEN = "11111111-2222-4333-8444-555555555555";
const env = { SUPABASE_URL: "https://db.example", SUPABASE_ANON_KEY: "anon" };
const answering = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
const get = (query: string, fetchImpl: ReturnType<typeof answering>) => handleShare(new Request(`https://app.example/api/share?${query}`), env, fetchImpl as unknown as typeof fetch);

describe("GET /api/share", () => {
  it("shows the chosen picture and the first name, escaped", async () => {
    const html = await (await get(`token=${TOKEN}`, answering({ name: '"><script>', preview: "/9j/" }))).text();
    expect(html).toContain(`<meta property="og:image" content="https://app.example/api/share?token=${TOKEN}&amp;picture=1">`);
    expect(html).toContain("summary_large_image");
    expect(html).toContain("Treino de &#34;&#62;&#60;script&#62; no Ascend");
    expect(html).not.toContain("<script>");
  });

  it("serves the picture", async () => {
    const res = await get(`token=${TOKEN}&picture=1`, answering({ name: null, preview: "/9j/\n4AAQ" }));
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
  });

  it("falls back to the logo for an unknown link, a failure or a link without a picture", async () => {
    for (const answer of [answering(null), answering({}, 500), answering({ name: "Ana", preview: null })]) {
      expect(await (await get(`token=${TOKEN}`, answer)).text()).toContain("/icons/apple-touch-icon.png");
      expect((await get(`token=${TOKEN}&picture=1`, answer)).status).toBe(404);
    }
  });

  it("asks nothing for a token that is not one", async () => {
    const answer = answering(null);
    expect(await (await get("token=%22%3E%3Cb%3E", answer)).text()).not.toContain("<b>");
    expect(answer).not.toHaveBeenCalled();
  });
});
