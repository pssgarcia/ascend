// What a chat or social network reads to show the link of a shared workout (docs/specs/pro.md 2.6). Those services do not
// run the app's JavaScript, so vercel.json sends them (by user agent) here instead of to the app; people get the app.

const TOKEN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export interface ShareEnv {
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
}
interface Preview {
  name: string | null;
  preview: string | null;
}

async function readPreview(token: string, env: ShareEnv, fetchImpl: typeof fetch): Promise<Preview | null> {
  if (!TOKEN.test(token) || !env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return null;
  try {
    const res = await fetchImpl(`${env.SUPABASE_URL}/rest/v1/rpc/shared_workout_preview`, {
      method: "POST",
      headers: { apikey: env.SUPABASE_ANON_KEY, authorization: `Bearer ${env.SUPABASE_ANON_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ p_token: token }),
      signal: AbortSignal.timeout(5000),
    });
    return res.ok ? ((await res.json()) as Preview | null) : null;
  } catch {
    // The link still works without its picture.
    return null;
  }
}

/** GET /api/share?token=<token>: the page with the link's title and picture; with &picture=1, the picture itself. */
export async function handleShare(request: Request, env: ShareEnv, fetchImpl: typeof fetch = fetch): Promise<Response> {
  const url = new URL(request.url);
  const token = url.searchParams.get("token") ?? "";
  const found = await readPreview(token, env, fetchImpl);
  if (url.searchParams.has("picture")) {
    if (!found?.preview) return new Response("Not found", { status: 404 });
    return new Response(Buffer.from(found.preview, "base64"), {
      headers: { "content-type": "image/jpeg", "x-content-type-options": "nosniff", "cache-control": "public, max-age=300" },
    });
  }
  const title = escape(found?.name ? `Treino de ${found.name} no Ascend` : "Treino no Ascend");
  const picture = found?.preview ? `${url.origin}/api/share?token=${token}&amp;picture=1` : `${url.origin}/icons/apple-touch-icon.png`;
  const size = found?.preview ? '<meta property="og:image:type" content="image/jpeg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">' : "";
  const html = `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>${title}</title><meta name="robots" content="noindex">
<meta property="og:type" content="website"><meta property="og:site_name" content="Ascend"><meta property="og:title" content="${title}">
<meta property="og:description" content="Veja os exercícios, as séries e as cargas.">
<meta property="og:image" content="${picture}">${size}
<meta name="twitter:card" content="${found?.preview ? "summary_large_image" : "summary"}">
</head><body><h1>${title}</h1></body></html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });
}
