# Product

<!-- impeccable:product-schema 1 -->

Scope: the public landing site in `apps/landing`. The rules this file summarizes live in `docs/specs/landing.md`
(L1–L26); when the two differ, the spec wins and this file is updated.

## Platform

web

## Users

People who train for high performance, athletes first: they try to beat their last workout every time. Anyone can train
this way, and the page says so; it never sounds closed to people who do not compete. The
highlighted group trains from a trainer's plan or follows a nutritionist's protocol, both delivered as PDF. They reach
the page from a shared link or a search on their phone, decide in a few seconds whether the app is worth an account,
and create one. The page is in Portuguese (Brazil) only for now.

## Product Purpose

Bring new people to Ascend's free workout tracker. Success is a sign-up from the landing (`/signup?from=landing`,
counted in the app). The site is also the product's public address for privacy, terms, support and account deletion.
It never logs workouts itself.

## Positioning

Three things together, in this order of weight:

1. **The goal of every set.** Progression on every workout: from the last session, the app says what to beat now
   ("Meta de hoje: 1 rep a mais que no último treino.", or "Hora de subir: {weight}" once every working set hit the top
   of the range). One session is enough to earn a step. These rules work without AI and without signal.
2. **The trainer's and the nutritionist's PDF.** Both import on the phone, every match is reviewed before saving, and
   the diet is followed, never prescribed.
3. **The AI Coach.** A real differentiator the owner will release to users later; today it runs only for the owner. It
   reads the real history, explains why the next load is that one and may suggest one exercise swap the person
   confirms. The method decides the load, not the AI. Until it is released the landing presents it as "Em breve", with
   no date, and never as the headline or as available today.

## Operating Context

- Visitors arrive mostly on a phone, often at or near the gym; the layout is read on phone first and on a computer too.
- The app lives on a separate host (`ascend-one-amber.vercel.app`, until the app is in the stores; D137). The
  landing's buttons open its sign-up and sign-in forms.
- The site's address is `ascendlift.app` and is open to search engines; previews and `*.vercel.app` stay `noindex`.

## Capabilities and Constraints

- Static Astro site with no client JavaScript except Vercel's page-view script; deployed as the `ascend-landing` Vercel project with only the landing's
  dependencies installed (no Expo).
- The page states only facts already true in the app and quotes the app's exact pt-BR strings (spec L7).
- Never on the page (spec L8, L9): Ascend Pro, plans, prices, trials, routine limits; user counts, ratings,
  testimonials, partner logos; store badges or store promises; an APK download; diet advice, calorie or medical claims;
  marketing buzzwords. The account and the tracker are free ("Criar conta grátis"; "O rastreador é
  gratuito: …") — never "por enquanto" or "plano gratuito". The AI Coach will be paid (Ascend Pro), so no free claim
  covers it; its section says it "não faz parte do rastreador gratuito" without naming a plan or price (D133).
- Open: the domain (not bought), legal pages (#154), web analytics and click events (#151–#153).

## Brand Commitments

- Name: Ascend. Motto: "Progresso real, treino após treino." Headline: "Saiba exatamente o que fazer no próximo
  treino."
- The site looks like the app: the app's colour, spacing and type tokens and the brand mark come from
  `packages/brand` (D75, D78); Manrope is the only typeface; dark by default, light when the system prefers it.
- Voice: plain, concrete pt-BR that names a behaviour of the app instead of a promise.
- Clean-room: nothing from Hevy (code, data, images, fonts, names or marks).

## Evidence on Hand

- Nine pairs of real app screenshots, light and dark, cropped to the UI: `src/assets/screens/` (owner's real training
  data; they show the app's RepDB exercise illustrations, D132).
- Final copy: `src/content/landing.ts`. Open Graph image: `public/og.png`.
- No testimonials, user numbers, ratings, press or partners exist; none may be invented.

## Product Principles

1. Show, don't promise: every claim is a behaviour the visitor will see in the app, ideally in a real screenshot.
2. The next workout is the hook: the page leads with what to do next, not with features or AI.
3. Free means free: every free claim covers exactly the tracker; the page names no paid tier until one is sold.
4. Respect the person's data and time: no tracking pixels, no session replay, no cookie banner theatre.

## Accessibility & Inclusion

WCAG 2.2 AA: text and accent colours meet contrast in both themes, the keyboard reaches every button with visible
focus, headings are in order with one `h1`, alt text describes what each screenshot shows, and motion honours
`prefers-reduced-motion` (spec L20, L25).
