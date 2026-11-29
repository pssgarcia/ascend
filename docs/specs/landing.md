# Landing page

**Living spec.** It states the intended behaviour of the public marketing site (not the workout app). A PR that changes one of these behaviours updates this file in the same PR. The reasons for hard-to-reverse choices (domain, where the app lives, framework, waitlist storage, analytics) go in `docs/DECISIONS.md`. How the system is built lives in `docs/ARCHITECTURE.md`.

**Marking:**
- **[verified]** — a product fact the page may state, already true in the shipped app, with the source it was checked against.
- **[proposed]** — recommended for this site; not built, and not yet a recorded decision.
- **[open decision]** — Pedro decides before or during implementation.
- **[do not claim]** — must not appear on the public page until the noted condition is met.
- **[later]** — after billing or another dependency ships; specified now so the first version does not paint us into a corner.

Related specs: `tracker.md`, `progression.md`, `coach.md`, `diet.md`, `imports.md`, `sync.md`, `pro.md`. Decisions that matter here: D3, D15, D23, D34, D37, D49, D50, D51, D68–D70, D74, D75, D95, D105–D118, D123, D127–D129. Milestone: [Landing page](https://github.com/pssgarcia/ascend/milestone/7) (#7). Legal review of public terms and privacy is also in issue #53.

Open decisions stay open until they are recorded in this file and, when the trade-off is hard to reverse, in `docs/DECISIONS.md`. Written against `main` at `f80f13a` (merge of #142, 2026-11-29). This spec does not authorize buying a domain or deploying.

---

# 1. What this site is

## 1.1 Role **[proposed]**

The landing page is the public front door of Ascend: it explains, honestly, why someone would create a free account, and it is the URL Apple and Google will ask for (privacy policy, support, product site) when the stores become a goal. It is not the app. It does not log workouts.

Today the only public web surface is the PWA itself (`vercel.json` builds `apps/mobile` and rewrites almost every path to the app shell). There is no marketing site, no `apps/landing` package, and no privacy, terms or support document in the repo (the app has Settings → Privacy copy about anonymous usage reports, in-app feedback, and `/delete-account`; that is not a public policy). Brand assets in the repo are the PWA icons only (`apps/mobile/public/icons/icon-192.png`, `icon-512.png`, `apple-touch-icon.png`). There are no marketing screenshots or recordings in the repo. `docs/UI-REFERENCE.md` is historical layout evidence from another app and must never be used as a marketing asset (D7, D18).

## 1.2 Where it lives **[proposed]**

A **separate static site**, in this monorepo as `apps/landing` (the root workspace already includes `apps/*`), deployed as **its own Vercel project**. It must not reuse or rewrite the existing root `vercel.json`, which publishes the PWA and the coach functions (`/api/tutor`, `/api/tutor-generations`) from the same project.

**Framework: Astro**, content-first, with almost no client JavaScript. Justification: the page is marketing and legal copy plus images and one short video, not an application; Astro ships HTML by default, which is the simplest path to good Core Web Vitals; forms can use a small client island or a Vercel/serverless endpoint. Trade-off: we do not share React Native components with `apps/mobile` (that sharing is already weak, because the app is React Native, not DOM). Visual consistency comes from copying the **real tokens** in section 5, not from importing app screens. Static Next.js would fit if we later wanted a large React app on the same site; it is heavier than this page needs and easier to bloat. If a waitlist endpoint is required, a single serverless function (in the landing project or in `apps/api`) is enough.

Preview deployments of the landing project come from its PRs, the same way the app already gets Vercel previews (`docs/ARCHITECTURE.md`, Delivery).

## 1.3 Domain and where the app is opened **[open decision]**

**Candidate public domain: `helloascend.app`.** It has not been purchased. Buying, DNS and production domain wiring need Pedro's explicit approval; he buys the domain himself. Until then, only Vercel preview URLs are used internally. The current PWA production host (`ascend-one-amber.vercel.app`, set as `EXPO_PUBLIC_TUTOR_URL` in `eas.json`, D94) is **[do not claim]** and must never appear in public copy, store listings, ads or QR codes.

**Recommendation: landing on the apex (and `www` redirecting to it); the app on `app.<domain>`.** The primary CTA opens `https://app.<domain>/`, which is already the account gate (`sync.md` Y12: someone signed out meets the create-account form at app open).

Trade-offs:

| | Landing at `/`, app at `app.<domain>` (recommended) | Landing and app on the same host (`/` marketing, `/login` or similar for the app) |
|---|---|---|
| Service worker and PWA scope | Stay on the app origin; the marketing site has none | The current worker is registered at `/` with `scope: "/"` (`apps/mobile/public/manifest.webmanifest`, `index.html`). A marketing `/` on the same origin would fight the app shell and the SPA rewrite in `vercel.json` |
| Cookies and analytics | Easy to keep marketing and account sessions apart | Easy to mix |
| Deploys | Two Vercel projects, two domains to wire (also needed for #141, branded Google sign-in) | One project, but a serious rewrite of delivery |
| Mental model | “The site” vs “the app”, like most products | Shorter URLs |

`/login` as the public address of the app is not recommended: the gate already lives at the app root, and a path on the marketing origin reintroduces the service-worker problem. The app can keep `/login` as an in-app route.

The same purchased domain should later serve the custom auth domain in issue #141 (Google's screen still shows the Supabase project host). That work is not part of the landing MVP, but the domain choice should not block it.

## 1.4 Language **[proposed]**

Portuguese (Brazil) first, matching D15 and the PWA (`lang="pt-BR"` in `index.html` and the manifest). English later, when there is demand; not in the first ship. Copy on the landing is written for the page; it does not need to go through `apps/mobile/src/i18n/pt.ts`. When it names an on-screen phrase, it uses the exact string the app shows (section 2).

---

# 2. Positioning and what the page may say

## 2.1 Promise **[proposed]**

**Know exactly what to do in your next workout.**

The page sells the feeling of opening the session and seeing the next step (one more rep, or time to raise the load), not a vague “AI fitness” story. The AI Coach is a later, honest section, not the headline.

The login motto already in the app may be reused as a supporting line, not a second headline: “Progresso real, treino após treino.” (`apps/mobile/src/i18n/pt.ts`, #138).

## 2.2 Claims the page may make **[verified]**

Only these product facts, in plain language, tied to behaviour the app already has. If a PR changes one of them, this list is updated in the same PR.

1. **Every workout tries to beat the previous one.** One session is enough to earn a step; the app does not wait for two or more. (`docs/specs/progression.md` premise; D49; CLAUDE.md rule 5.)
2. **Double progression:** when, in the last workout, every planned working set reached the top of its own rep range, the card suggests the next load. On screen, in pt-BR: “Hora de subir: {weight}”. (`progression.md` P1, P4; `pt.ts`: `"Time to go up: {weight}"`.)
3. **One more rep is progression too.** Below the top of the range, the set's goal is one rep more than last time at the same load. On screen: “Meta de hoje: 1 rep a mais que no último treino.” A completed set that beat last time can show “+{n} rep(s) em relação ao último treino”. (`progression.md` P2, P5; D50; `pt.ts`.)
4. **The app notices a stall and can suggest a deload**, and after a break of 28 days or more it does not propose a load change, only an easier return. These are rule-based suggestions the person applies or dismisses, per exercise. (`progression.md` P7–P12.) Rule-based checks work offline and without AI (`coach.md` AI11; `pt.ts`: “Usa regras fixas e explicáveis (dupla progressão, detecção de platô). Funciona offline, sem IA.”).
5. **The person signs in, then works without signal at the gym; a copy syncs later.** The app requires an account (D127, `sync.md` Y1, Y12). It stays local-first: workouts, the draft, history and the progression hints do not need a network after sign-in. Sync runs at sign-in, at start, when the app returns to the foreground, shortly after a local change, and after a workout is finished — never during a workout (`sync.md` Y3). A JSON backup can be exported and imported (`imports.md` I9).
6. **Statistics already in the app:** estimated 1RM, volume, records, muscle distribution and weekly streak (`tracker.md` A1–A6; `pro.md` 1.1, Statistics screen). Record badges in the UI use the amber record colour (D75).
7. **Diet tracks adherence to a nutritionist's protocol. It never prescribes** foods, amounts or targets (diet prescription is restricted to nutritionists in Brazil). (`diet.md` D-1; D51.)
8. **A training plan PDF and a nutritionist's PDF can be imported on the device** (no server, no AI, no OCR). The person reviews every match before saving. (`imports.md` I1–I3, I8.) A CSV workout log can also become routines; the interface names no other app (`imports.md` I4).
9. **The Free plan's intended offer is the full tracker, with a limit of 5 routines.** Progression, statistics, diet, backup and sync stay Free. (`pro.md` 1.1 and 2.2, **[in effect]** when the `pro` feature flag is on; D108, D120.) See the honesty note in 2.4 about the flag.
10. **The AI Coach explains the progression engine and never decides the load.** It may propose at most one exercise swap, and only when the person asked for a swap or mentioned pain or missing equipment. The person confirms it. It never changes a completed workout. (`coach.md` AI1–AI5; D95, D123; `GLOSSARY.md` “Coach”.) Access and quotas belong to Pro (`pro.md` 2.1): 10 questions a day and at most 150 in 30 days, plus an annual bonus of 100 when billing is live.
11. **Portuguese is the primary language**; English can be chosen in Settings (D15).
12. **An account can be deleted** in the app and at `/delete-account` (D129, `sync.md` Y15, #127) — the landing's legal footer must link to this.
13. **The PWA can be added to the home screen**; the app already has a tutorial (`install-app`, D74). Android is also distributed as an installable APK via EAS, not through the stores (D23, D34, D37).

## 2.3 What the page must not say **[do not claim]**

- Fake testimonials, invented ratings, partner logos, or user counts presented as social proof. The last figure recorded in the repo is from D127 (2026-11-27): 38 signed-in installs (14 of them active on 5+ days in the previous 30). That number is operational, dated, and **not** a marketing metric unless Pedro explicitly wants a carefully phrased, dated line.
- A public Pro price, a “Subscribe” button that charges, or a pricing card. `pro.md` 3.9 and D115–D117 record a starting price (R$ 14,90/month or R$ 99,90/year, annual highlighted, no fake urgency) as “a starting point, revisited after measuring the real cost per Pro user”. Charging itself is a **[launch target]**. The gateway is not chosen (#52, `pro.md` 3.7). Those numbers stay off the public page until billing is real and Pedro confirms the launch price.
- The Coach as generally available, as a human trainer, or as the thing that “decides your loads”. Today it is behind the `pro` flag and, in production, only the owner has it (CLAUDE.md section 6; `docs/ARCHITECTURE.md` Billing; `pro.md` 2.1). Show it as a **closed beta** (section 7).
- Features marked **[launch target]** in `pro.md`: weekly summary, post-workout summary, body measurements, the “Try Pro for 7 days” button, checkout, founder badge.
- Diet advice, calorie-burning promises, medical claims, or “the app writes your meal plan”.
- Store badges, “Download on the App Store / Google Play”, or a promise that the apps are listed. Current distribution is PWA + APK (D23, D34, D37). Sign in with Apple is issue #139, only when the App Store is in scope.
- The `.vercel.app` host, Supabase project host, or any internal URL.
- Buzzwords and filler: “revolucione”, “potencialize”, “turbine”, “all-in-one”, “next-generation AI”, “the future of fitness”, and similar. Name the behaviour instead.
- Anything that contradicts Contract A or pretends the README's older coach description is current. The root `README.md` is stale in places (it still mentions Claude / Anthropic as the default and a coach that “builds or adapts routines”). The living specs win.

## 2.4 Honesty about the `pro` flag **[verified]** / copy **[proposed]**

While the `pro` flag is off for a person, the server does not enforce the 5-routine limit, does not offer a trial, and does not give the Coach (`docs/ARCHITECTURE.md` Billing; D120). Public copy should describe the **product we are offering**: a free tracker (and, at Pro launch, five routines on Free), and a Coach that is in closed beta. It must not imply that everyone who signs up today gets the Coach, or that a paywall is already live.

---

# 3. Pages and sections

All of this is **[proposed]** unless noted.

## 3.1 Pages

| Path | Purpose |
|---|---|
| `/` | The marketing page (sections below). |
| `/privacidade` | Privacy policy (LGPD). Required for store listings and for a waitlist that collects e-mail. **[launch target]** in `pro.md` 3.8; does not exist today. |
| `/termos` | Terms of use. Same legal gap. A clear draft can ship, marked for the legal review in #53, before real charging. |
| `/suporte` | Public support and contact, also required by the stores. Links to in-app feedback once the person has the app, and to account deletion. |

A sitemap lists these paths. There is no blog in v1.

## 3.2 Sections of `/` (top to bottom)

1. **Header.** Wordmark + name “Ascend”, using the existing icon. Persistent primary CTA. No fake menu of products we do not have.
2. **Above the fold.** The promise in one sentence; one short supporting line; **one primary CTA**: “Criar conta grátis” (the app's own button is “Criar conta” — the landing may add “grátis” because the account is free and the gate never mentions payment, `sync.md` Y12). The CTA opens the app origin. **Secondary CTA:** join the Coach waitlist (anchor to that section, or a quiet text button). Next to this: a **real** short recording or still of the active workout, showing a real hint (“Hora de subir” or “Meta de hoje: 1 rep a mais…”) — not a generic phone mock-up and not a stock photo.
3. **How it works** (three short steps, not a six-card icon grid). Example: start or open your routine → log the set → the app tells you the next step (one more rep, or time to go up). Each step is a real screenshot with a caption that uses the app's words.
4. **Benefits, each tied to a concrete behaviour** from section 2.2: the next-rep / next-load hints; stall and deload; statistics (1RM, volume, records, muscle distribution, streak); offline at the gym and sync later; import a trainer's or nutritionist's PDF; diet adherence (not prescription). Do not turn this into a feature laundry list with generic icons.
5. **Offline.** One tight block: after you sign in once, the workout works without signal; it syncs when you have a connection again. (`sync.md` Y1, Y3; `pt.ts`: “Criar a conta ou entrar precisa de conexão uma vez. Depois disso, os treinos funcionam sem sinal.”)
6. **Import from PDF.** Show the review step, not only a file picker. Say it runs on the device.
7. **Diet.** Adherence to a protocol the nutritionist wrote; the app does not invent a diet.
8. **Coach (closed beta).** Honest Contract A in a few lines. Waitlist form (section 7). No price.
9. **Free vs Pro** — **[later]**, only when billing is real and the price is confirmed. Until then, do not include a comparison table with a price column. A single sentence is enough: the tracker is free to use (with the routine limit when Pro is launched); the Coach is in closed beta for Pro.
10. **FAQ.** Short, practical, no fluff. Suggested questions: Does it work in the gym without signal? Who decides the next load? Is the Coach included when I sign up? Can I bring a PDF from my trainer or nutritionist? Does the app write my diet? How do I delete my account? Is there an iPhone or Android app? (Honest: PWA now; Android APK exists; stores later.)
11. **Footer.** Privacy, terms, support, account deletion, Credits/RepDB only if the landing shows RepDB images (the licence requires a credit, `tracker.md` C8 — if the landing does not use those images, omit the credit rather than decorate with it). No social networks we do not maintain.

One primary CTA is repeated in the header, the hero and a final band before the footer. The waitlist is always secondary.

---

# 4. Visual direction

## 4.1 Look like the app **[proposed]**, tokens **[verified]**

The site must be recognisable as the same product as the app. Tokens come from `apps/mobile/src/ui/theme.ts` and D75 (own identity: green-teal for brand, actions and progress; amber for records; blue-tinted inks; Manrope). Default the marketing page to **dark**, which is the app's default scheme (`currentScheme` starts as `"dark"`). Honour `prefers-color-scheme: light` with the light palette. Do not invent a third palette.

**Colour (dark / light):**

| Token | Dark | Light | Use |
|---|---|---|---|
| `bg` | `#0A1013` | `#F2F6F5` | Page background |
| `surface` / `card` | `#131C21` / `#111A1F` | `#E6EDEC` / `#FFFFFF` | Cards, FAQ, form |
| `text` | `#EDF5F4` | `#0C1A1C` | Body and headlines |
| `muted` / `faint` | `#9DB0B2` / `#7A8D90` | `#4A5D60` / `#607275` | Supporting copy |
| `accent` | `#2ED3B3` | `#0A7D6B` | Primary CTA, links, progress |
| `accentInk` | `#04221C` | `#FFFFFF` | Text on the accent fill |
| `pr` (records) | `#FFB547` | `#AD6800` | Record call-outs only |
| `danger` | `#FF6B6B` | `#C93C3C` | Errors in the form |
| `border` / `cardBorder` | `#1E2A30` / `#1A252B` | `#D9E2E1` / `#DFE7E6` | Hairlines |

**Type:** Manrope, weights 400, 500, 600, 700, 800, loaded as real files (the same family as `@expo-google-fonts/manrope` in the app). Do not use a different geometric sans. App type scale (for reference, not a hard web constraint): title 30 / extra-bold / tight tracking; h2 19; h3 16 semi-bold; body 15; small 13. On the marketing page the hero may go larger, but it stays Manrope and does not jump to a display serif or a second family.

**Space and radius** (`theme.ts`): `space` 4, 8, 12, 16, 24, 32; `radius` 8, 12, 16, pill 999. Exercise thumbnails, if shown, use `thumbRadius`. Minimum touch target 44 px (`MIN_TOUCH`).

**Shapes (D75):** bordered cards, not full-bleed bands; accent is for actions and progress, not for every heading; no system-blue action colour.

## 4.2 Anti-slop checklist

Before a PR is opened, review the landing the way the repo already reviews product PRs (CLAUDE.md, “Checklist pré-PR (deslop)”), plus:

- No purple or rainbow gradients, glassmorphism, or neon glow behind the hero.
- No six-card icon grid (or any grid of generic stroke icons standing in for benefits).
- No stock photography, no generated “happy athlete”, no floating blank phone bezel with a fake OS.
- Screens and recordings are from **this** app, with real (or obviously Pedro's own dogfood) data, cropped to the UI. A thin, quiet device frame is allowed if it does not become the design.
- No buzzwords listed in 2.3; no invented numbers, countdowns or fake urgency (D117 already forbids this on the pricing card; the landing follows the same rule).
- Copy names concrete behaviours and, where it refers to the UI, the exact pt-BR strings.
- Motion is short and purposeful (the app already crossfades exercise poses, D128); honour `prefers-reduced-motion`.
- Do not paste AI-looking “feature cards with rounded gradient icons”. If a section cannot be illustrated with a real screenshot, use typography and a short paragraph.

A design skill such as Impeccable is optional **after** the page exists, as critique and polish, not as the author of the layout or the copy. It is not in `skills-lock.json` today. Claude Code on this repo is run with `bypassPermissions`, so a third-party skill is followed without a confirmation prompt: read its `SKILL.md` first, use it only on a landing branch, never against the main app, and review each diff. The Anthropic `frontend-design` skill is an alternative if Impeccable does not convince.

---

# 5. Asset plan

**Who captures:** Pedro, on a real device (or the installed PWA), from his own training data. Nobody else should invent a “demo user” with fake PRs or a fake streak. Do not screenshot through a method that captures the whole phone UI if that is a privacy problem (CLAUDE.md rule 6).

There are no marketing stills or videos in the repo today. Icons already exist and should be reused, not redrawn.

**Stills (export as WebP, @2x and @3x, dark scheme first; light optional if the capture is clean):**

| ID | Screen | Why | Notes |
|---|---|---|---|
| A | Active workout, hint “Hora de subir: {weight}” | Hero / how-it-works | Crop to the exercise card and the hint, not a busy full tab bar if it distracts |
| B | Active workout, “Meta de hoje: 1 rep a mais que no último treino.” and, if possible, a “+1 rep…” completion line | The “one more rep” promise | |
| C | Statistics: records (amber), volume or 1RM, muscle distribution, streak | Benefits | Statistics screen, `tracker.md` A1–A6 |
| D | Diet day with adherence, not a blank protocol editor | Diet section | No nutritional advice in the caption |
| E | Import-plan review (matched exercises, not only the file picker) | PDF import | |
| F | Sign-in / create-account, motto visible | Trust, CTA continuity | “Progresso real, treino após treino.” |
| G | Home feed with a few real finished workouts | Optional supporting still | |

**Recording:**

| ID | What | Length | Size |
|---|---|---|---|
| V1 | Log a set, see the rest timer, and see a hint (one more rep or time to go up) | 12–20 seconds, no voice-over, no background music (or a very short, original, quiet bed) | 1080×1920 (9:16) for the hero; a 1920×1080 crop can be derived for desktop. Keep under ~8 MB after compression |

**Open Graph image:** 1200×630, built from a real still (A or B) plus the wordmark, the promise, and the accent colour. No fake UI.

Assets live in the landing project (for example `apps/landing/src/assets/`), not inside `apps/mobile/public/`, so the PWA bundle does not grow. RepDB exercise photos (`apps/mobile/public/exercise-media/`, D128) are not used on the landing unless we also add the required credit (`tracker.md` C8); they are not needed if we have device screenshots.

---

# 6. Conversion, measurement, SEO, accessibility

## 6.1 Funnel **[proposed]**

Visit `/` → click “Criar conta grátis” → arrive on the app origin (account gate) → create the account → log the first workout.

Secondary: visit `/` → submit the Coach waitlist → confirm the e-mail (if double opt-in is on).

The landing measures only as far as the CTA click and the waitlist. Sign-up and “first workout logged” already belong to the app (accounts in Supabase; anonymous pings in D68). A single documented query string (for example `?from=landing`) may be passed to the app so the two sides can be joined without a third-party ad pixel. Exact parameter: **[open decision]**.

## 6.2 Analytics **[open decision]**

**Recommendation:** Vercel Web Analytics on the landing project (the PWA already uses it, D69), plus a short list of first-party events. No advertising pixels, no Google Analytics, no session replay in v1.

Why this fits: D70 already dropped an in-app opt-out because incomplete counts hid real use; the data stays anonymous and the privacy policy must say so. The landing should be at least as careful: no third-party tracker that ships e-mails or a fingerprint to another company, and a clear explanation on `/privacidade`.

Suggested events (names can change; the set should stay small):

- `cta_signup_click` (place: header, hero, footer band)
- `cta_waitlist_click`
- `waitlist_submit`
- `waitlist_confirm` (if double opt-in)

Page views come from Web Analytics. No personal data in event properties.

**Consent:** document the analytics in `/privacidade`. If the implementation stays first-party and essential (no advertising cookies), a cookie wall is probably unnecessary; that legal call is part of #53. Do not add a decorative consent banner that does nothing.

## 6.3 Performance **[proposed]**

Targets, measured on a mid-range phone over a reasonably slow network (and in the Vercel preview): LCP under 2.5 s, INP under 200 ms, CLS under 0.1. The hero recording must not be the LCP if a poster still can be. No render-blocking webfont surprise: use `font-display: swap` and only the weights we need. Images are sized and in WebP (or AVIF), with width and height set.

## 6.4 SEO **[proposed]**

- Title and description in pt-BR, unique per page, no keyword stuffing. Draft title for `/`: something as direct as “Ascend — saiba o que fazer no próximo treino” (final wording in the content issue).
- Canonical URL on the purchased domain once it exists; until then, previews are `noindex`.
- Open Graph and Twitter tags using the OG image in section 5.
- `sitemap.xml` and `robots.txt`.
- Structured data: a careful `SoftwareApplication` (name, description, language, offer “Free” without a fake rating or review count). Inventing `aggregateRating` is **[do not claim]**.
- `lang="pt-BR"`, semantic headings in order, one `h1`.

## 6.5 Accessibility **[proposed]**

Keyboardable CTA and form, visible focus, contrast that holds for `#2ED3B3` on `#0A1013` and for `#0A7D6B` on `#F2F6F5` (and the reverse for text on accent fills). Alt text that describes the hint or screen, not “screenshot 1”. Form errors in text, not only in colour. Captions or a text alternative for the hero recording. `prefers-reduced-motion`.

---

# 7. Coach waitlist (bridge) and the later switch to checkout

## 7.1 Why a waitlist, not “Assine o Pro” **[proposed]**

The destination is a landing that sells Pro with a visible price and a button that charges. That cannot be honest today: there is no payment gateway (`pro.md` 3.7, issues #60–#64, #52), the public price is not a launch-ready figure (section 2.3), and the Coach is still in dogfood / closed beta (CLAUDE.md section 6). A button that says “Assinar” and does not charge, or a price that later changes, burns trust.

The waitlist is a **bridge**: it captures the e-mail of people who want the Coach, and it tells us how many people ask, before billing exists. It is not a fake shop.

## 7.2 Behaviour now **[proposed]**

- The section states, in plain words: the Coach is in closed beta; it explains the progression engine and does not choose the load; it can suggest one exercise swap for the person to confirm; it is part of Ascend Pro.
- A form: e-mail, explicit consent to be contacted about the Coach / Pro launch, a link to `/privacidade`. No other fields in v1 (no phone, no training history).
- Success copy is calm and specific (“We will e-mail you when the Coach opens”). It does not promise a date or a price.
- **Recommendation for storage:** a Supabase table (for example `landing_waitlist`) with e-mail, timestamps, consent, confirmation status and a token; **no client-side SELECT** of other rows; inserts only through a security-definer function or a server endpoint, with a tight rate limit and a generic error (do not reveal whether an e-mail is already on the list in a way that helps enumerating accounts). RLS so that anon cannot read the table. The owner reads through a privileged view, as with `app_feedback`.
- **Recommendation: double opt-in**, using the Resend path already in the project (D40, Vault secrets). Until the address is confirmed, it is not “a lead”. Confirmed addresses are not used for anything except this launch message.
- The form lives on the landing origin. It does not log the person into the app and does not require an account.

## 7.3 When billing is live **[later]**

The section becomes “Assine o Pro”: the confirmed price, the comparison with Free (`pro.md` 1.1 and 3.9), and a checkout CTA. The waitlist form is removed (or kept only as a note for people who already joined and have not subscribed). People already on the list are e-mailed once, with a real link to subscribe, and are not spammed. This change is a new issue, not a silent edit of the MVP.

---

# 8. Legal (LGPD, stores, support)

`pro.md` 3.8 already lists, as a **[launch target]** before real charging: CNPJ and invoices, terms and privacy (health data is sensitive), 7-day withdrawal, account deletion, cancellation and refund rules. Account deletion is **[in effect]** (`sync.md` Y15). Terms, privacy and a public support page are not.

**[proposed]** for the landing MVP (even before charging), because the waitlist collects e-mail and the stores will ask for these URLs:

- `/privacidade` explains, in plain pt-BR: account data, training and diet data as health-related, what is synced, what the Coach sends to a no-retention provider (`coach.md` AI16), anonymous usage and error reports and Vercel Web Analytics (D68–D70; “the privacy policy must say so”), the waitlist, retention, rights (access, correction, deletion), and how to delete the account. No dark patterns.
- `/termos` covers acceptable use and that the app is not a medical or nutrition service. Pricing, withdrawal and refund paragraphs are added when billing is real (D117, #53).
- `/suporte` gives a public contact **[open decision]** on the exact address), points to in-app feedback (D70), and links to `/delete-account` on the app origin.
- Footer links are visible on every page.

Legal counsel for #53 reviews these pages before a paid launch and, ideally, before the waitlist is advertised widely. A first draft can still ship on a preview.

---

# 9. Out of scope (first ship)

- Checkout, webhooks, the pricing card, trials, founder price, store in-app purchases (`pro.md` 3.7–3.9, issues #60–#64).
- Publishing to the App Store or Play Store (and Sign in with Apple, #139). The landing is a prerequisite, not the store submission.
- A blog, a changelog, social proof widgets, a public user counter, localisation of the landing into English.
- B2B2C / Organizations (milestone “B2B2C: consultorias”, `GLOSSARY.md`).
- Putting the landing inside the Expo app, or serving it from the existing PWA rewrite.
- Buying or pointing a domain, or changing production DNS, without Pedro's explicit approval.
- Replacing the app's account gate or login UI.
- Using Impeccable (or any design skill) as the generator of the first layout.

---

# 10. Acceptance criteria (MVP)

A visitor on a phone and on a desktop, in pt-BR, can:

1. Read, above the fold, the promise and understand that the app tells them the next step in a workout, without an AI headline doing the selling.
2. See real stills or a short recording of this app (hints in the exact pt-BR wording), not stock or generic mock-ups.
3. Click one primary CTA, “Criar conta grátis”, and land on the app's create-account gate.
4. Optionally join the Coach waitlist, give consent, and receive a clear confirmation (and a confirmation e-mail if double opt-in is on). No price is shown. The Coach is described as closed beta and as an explainer of the engine, not as the decision-maker.
5. Open `/privacidade`, `/termos` and `/suporte` from the footer, and reach account deletion.
6. Meet the anti-slop checklist, the contrast and keyboard rules, and the Core Web Vitals targets on a preview URL.
7. See no `.vercel.app` host, no fake metrics, no store badges, and no Pro price.
8. (Once Pedro approves domain wiring) open the same site on the public domain, with `www` redirecting, and the CTA pointing at `app.<domain>` — or at the alternative he picked in 1.3.

---

# 11. Process

The repo's normal workflow applies (CLAUDE.md, “Fluxo de trabalho”): work starts as an issue in a milestone; one branch and one PR per issue; tests first where there is behaviour (waitlist, redirects, analytics hooks); the same PR updates the living doc it changes; the deslop checklist, `npm run lint`, `npm run typecheck` and tests must be green; Pedro reviews the Vercel preview (phone and desktop) and merges with a merge commit. `main` only accepts a commit whose CI `test` check is green and up to date (#110).

The CI milestone “CI: gate de verificação” (#5) is already done in substance: issues #110, #111, #112 and #122 are closed (lint, tests, typecheck and API smoke on every PR; `main` is protected; migrations apply on push). Landing PRs go through that same gate. Adding `apps/landing` must keep `npm run lint`, `typecheck` and the workspace scripts healthy (the root already runs workspaces under `apps/*`).

Sensitive work (waitlist storage, privacy copy) still goes through a PR, not a direct push. Domain and production DNS wait for explicit approval.

**Docs a landing PR must update, when they change:**

- This file, `docs/specs/landing.md`, whenever behaviour or a public claim changes.
- `docs/ARCHITECTURE.md` when the monorepo, the second Vercel project, or the domains change (Delivery section).
- `docs/DECISIONS.md` only for decisions that are hard to reverse, surprising, and have a real trade-off (domain, app host, framework if we revisit it, waitlist storage, analytics).
- `GLOSSARY.md` only if a public term is added (avoid introducing “waitlist” as a product noun if we can say it in plain language).
- `CLAUDE.md` section 6, rewritten, not appended, when the work lands.
- `docs/CLOUD-SETUP.md` if a new Supabase table, function or Resend template is required to operate the waitlist.
- The root `README.md` only if we choose to point newcomers at the public site; do not copy stale coach text from it.

Implementation is expected to happen in a Claude Code session on a worktree, from this spec after Pedro refines it — not from a drive-by edit on `C:\dev\ascend` checkout.

## 11.1 Proposed issues for milestone #7

Small issues, one PR each, in this order. Titles are proposals; they are not created by this draft.

1. **Landing: land the living spec** (#143) — commit `docs/specs/landing.md` (this file) and mention it from `CLAUDE.md` / `ARCHITECTURE.md` as the area spec.
2. **Landing: content deck and asset capture** — final pt-BR copy for each section and the FAQ; the shot list in section 5, checked off by Pedro.
3. **Landing: scaffold `apps/landing` with design tokens** — Astro (or the chosen framework), Manrope, the token set in 4.1, empty sections, preview deploy of the new Vercel project (preview host only). `Spec-Change` as needed.
4. **Landing: marketing sections with real assets** — hero, how it works, benefits, offline, import, diet, FAQ, footer; anti-slop pass on the same PR.
5. **Landing: Coach waitlist** — form, storage, consent, optional double opt-in, rate limit, owner visibility. Updates this spec, `ARCHITECTURE.md` and `CLOUD-SETUP.md`.
6. **Landing: privacy, terms and support pages** — `/privacidade`, `/termos`, `/suporte`, footer links, link to `/delete-account`. Flag #53 for review.
7. **Landing: analytics and funnel events** — first-party events in 6.2, documented in the privacy page.
8. **Landing: performance, SEO and accessibility pass** — Core Web Vitals, sitemap, OG image, structured data, keyboard and contrast.
9. **Landing: domain and production wiring** — **requires Pedro's explicit approval**; he buys the domain. Point the apex at the landing project, `app.<domain>` at the existing PWA project, update auth callback and `ASCEND_PUBLIC_BASE_URL` / coach URL as needed, `noindex` removed on the public host only. Related follow-up, not necessarily the same issue: #141 branded Google sign-in domain.

---

# 12. Open decisions

1. **Domain.** Confirm `helloascend.app` or pick another; Pedro purchases it. Also: apex vs `www` as the canonical host (recommendation: apex, `www` redirects).
2. **Where the app is opened.** Recommendation: `app.<domain>`. Alternative: same host as the landing (rejected above unless we are willing to rework the PWA service worker and `vercel.json`).
3. **Analytics tool.** Recommendation: Vercel Web Analytics plus a few first-party events. Confirm, and confirm the `?from=landing` (or similar) hand-off.
4. **Waitlist storage and double opt-in.** Recommendation: Supabase table + security-definer insert + Resend confirmation, as in 7.2.
5. **Public support address** for `/suporte` and for the stores.
6. **Whether any user count is ever shown**, and the exact dated wording if so (D127 is the last in-repo figure; it is not automatically a headline).
7. **Store-link timing.** No badges until a listing exists. When Play/App Store submissions start, this spec gains the official URLs.
8. **Use of a design skill (Impeccable or otherwise)** — only after reading its `SKILL.md`, only on a landing branch, as critique/polish.
9. **Monorepo vs a separate repo.** Recommendation: `apps/landing` in this repo, second Vercel project with that root directory, so tokens and this spec stay next to the product.
10. **English landing.** Later; not MVP.
11. **Legal review timing (#53)** for `/privacidade` and `/termos` relative to a public waitlist.
12. **CTA label.** “Criar conta grátis” (recommended) vs the in-app “Criar conta”.
13. **Whether the landing may show RepDB exercise art** (probably no; device screenshots are enough and avoid the credit obligation on a second site).

---

# 13. What this draft could not verify

- Whether `helloascend.app` is actually free to register (not checked at a registrar; treat as a candidate only).
- The exact public production URL Pedro wants after purchase, and the current DNS state (none should be changed from this draft).
- A current account or install count later than D127 (2026-11-27, 38 signed-in installs). Informal “about 40” figures from conversation are not a source for the page.
- Whether Vercel Web Analytics is already enabled on the existing PWA project (D69 says it must be; this draft did not open the Vercel dashboard).
- Visual quality of the existing icons at marketing size (they should be checked on a large hero, not assumed).
- Any marketing screenshots that might live only on Pedro's machine and not in the repo.
- The final legal text of the privacy policy and terms (does not exist; #53 is open).
- Production rollout state of Coach background delivery (`COACH_GENERATIONS`, issue #101) — irrelevant to public copy, because the Coach is not generally available.
