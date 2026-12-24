// Vercel handler of GET /api/share, deployed as api/share.js (npm run bundle:vercel-tutor).
import { handleShare } from "./sharePage";

export const GET = (request: Request): Promise<Response> => handleShare(request, { SUPABASE_URL: process.env.SUPABASE_URL, SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY });
