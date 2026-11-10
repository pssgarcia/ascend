# Coach generations routing (PROD-1)

## Problem

In production only `POST /api/tutor/generations` reaches the generation function. `GET /api/tutor/generations/:id`,
`POST …/:id/ack` and `POST …/:id/retry` answer the platform's 404 (`X-Vercel-Error: NOT_FOUND`, `text/plain`) and never
invoke the function, so every accepted send ends as `delivery_expired` in the app. `COACH_GENERATIONS` was set to 0
meanwhile (the app falls back to the synchronous `POST /api/tutor`).

## Root cause

The function was deployed as the filesystem catch-all `api/tutor/[...path].js`, next to `api/tutor.js`. On this project
(a static Expo export with plain Vercel functions, no framework router) the bracket file only matched one extra path
segment (`/api/tutor/<one>`); deeper paths were not routed to it. Vercel's docs for non-Next.js frameworks (for example
the Gatsby guide) describe dynamic and splat API routes as something that needs an explicit `rewrites` entry in
`vercel.json`; relying on bracket file names alone is not guaranteed for multi-segment paths. Nothing in the tests covered
the platform's file routing, only the handler and `parseGenerationRoute`.

## Fix (simplest robust option)

1. Make the generation function a flat file: `api/tutor-generations.js` (no bracket name, no `api/tutor/` directory
   next to `api/tutor.js`). `scripts/bundle-vercel-tutor.mjs` writes it; the old `api/tutor/[...path].js` is deleted.
2. `vercel.json` rewrite, before the SPA rewrite:
   `/api/tutor/generations/:path*` → `/api/tutor-generations?path=:path*`. `:path*` matches zero or more segments, so
   it covers create, get, ack and retry. `functions` maxDuration 60 now names `api/tutor-generations.js`.
3. The handler resolves the route from the original pathname when the platform preserves it, and otherwise from the
   `path` query value the rewrite adds (`generationRequestPath` in `packages/tutor/src/generations.ts`). Whichever the
   runtime shows, `parseGenerationRoute` still decides the route, so auth, rate limits, quota and the 404 for unknown
   paths are unchanged.
4. Untouched: `api/tutor.js`, auth, ZDR, `maxRetries 0`, `FEATURES.coach` (stays false), the mobile client (it already
   calls `/api/tutor/generations…`).

## Tests (written first, red before the fix)

- `vercelEntry.test.ts`: the rewrite exists and, evaluated with the same `:path*` semantics, maps the four mailbox
  routes (and only `/api/tutor/generations…`) to the function; no `[...path]` file remains; the function file and its
  `functions` entry exist and the bundle is fresh.
- `generationApi.test.ts`: `generationRequestPath` + `parseGenerationRoute` dispatch `:id`, `:id/ack`, `:id/retry`, create,
  from both the original URL and the rewritten URL (`?path=<id>/ack`); unknown or traversal paths stay 404.

## Verification

Unit suites and typecheck locally. After the PR's preview deploys: probe the four routes without a token; each must
answer JSON 401/404 with `x-ascend-request-id`, never `X-Vercel-Error`. Only then set `COACH_GENERATIONS=1`.
