# Landing page: behavior rules

**Living spec.** It states the rules for the public site that presents Ascend (not the workout app). The site is
built in `apps/landing` (the sections of L12, #150, and the privacy, terms and support pages, #151, and the performance, SEO and accessibility pass of L23–L25, #153, are in place; its address is `ascendlift.app`, open to search engines since #154). These rules are in effect. A PR that changes one of these
behaviors, or a public claim, updates this file in the same PR. The reasons live in `docs/DECISIONS.md` (D15, D23,
D51, D69, D75, D77, D78, D95, D127, D130, D131, D137); how the site is built is in `docs/ARCHITECTURE.md` ("Delivery").
Milestone: "Landing page" (#7).

## Role and audience

- L1 The landing exists to bring new people to the free tracker. It is the product's public address, and the address
  the app stores ask for (privacy, support, product site) when Ascend is listed (D130). It does not log workouts.
- L2 Audience: people who train for high performance, athletes first. The page says so right after the hero (L26), not in it,
  and adds that nobody needs to compete to train this way: the method is the same for everyone. The highlighted difference is for people who train from a
  trainer's plan or a nutritionist's protocol in PDF: both import on the device, and the diet is followed, never
  prescribed.
- L3 Portuguese (Brazil) only in the first version (D15). English comes later.

## Addresses

- L4 The landing lives at `ascendlift.app` (`www` redirects to it). The domain is the landing's only: the app gets no
  address on it (D137). Search engines may index the site on
  that address only; previews and the project's `*.vercel.app` addresses are `noindex`.
- L5 The current app host (`*.vercel.app`) keeps serving the app as it does today, stays up after the app reaches the
  stores, and is never redirected: installed
  home-screen apps and data on the device are tied to that address. People who use the app today never meet the
  landing. The `.vercel.app` host, the Supabase host and any internal URL never appear in public copy; the landing's
  buttons and links open the app host without printing it.

## Promise and what the page may say

- L6 The `h1` promises the next step in the workout: "Saiba exatamente o que fazer no próximo treino." (final wording
  in the content issue, same idea). The supporting line names the pain of training without a next step: "Caderno,
  planilha ou app que só registra não dizem o que fazer no próximo treino. O Ascend é um app de musculação que diz, em cada
  série, a meta para superar o último." The AI Coach is not the headline.
- L7 The page states only facts already true in the app, and quotes the app's exact pt-BR strings when it names an
  on-screen hint:
  - every workout tries to beat the last one; one session is enough to earn a step (`progression.md`);
  - all working sets at the top of the range → "Hora de subir: {weight}"; below the top, "Meta de hoje: 1 rep a mais que
    no último treino."; a set that beat last time shows "+{n} rep(s) em relação ao último treino" (`progression.md`);
  - stall detection and deload suggestions, and an easier return after a long break, applied or dismissed by the
    person; these rules work offline, without AI (`progression.md`, `coach.md`);
  - after the first sign-in, workouts work without signal; a copy syncs later, never during a workout (`sync.md` Y1,
    Y3); "Criar a conta ou entrar precisa de conexão uma vez. Depois disso, os treinos funcionam sem sinal.";
  - statistics: estimated 1RM, volume, records, muscle distribution, weekly streak (`tracker.md`);
  - a trainer's plan PDF and a nutritionist's PDF import on the device, with a review of every match before saving;
    a scanned PDF is not read, and routines and the diet can be built by hand instead (`imports.md` I1);
  - a CSV workout log exported from another app becomes routines, one per chosen workout from its latest session; its
    history is not imported, and no other app is named (`imports.md` I4);
  - diet tracks adherence to the nutritionist's protocol and never prescribes foods, amounts or targets (`diet.md`);
  - the account can be deleted in the app and at `/delete-account` (`sync.md` Y15);
  - on a computer the app shows history, routines and statistics; workouts are logged on the phone (D77).
- L8 The page never shows: Ascend Pro, plans, prices, subscriptions, trials or routine limits; user counts, ratings,
  testimonials or partner logos (the maker's own line, L26, is not a testimonial); store badges or a promise of store listings (D130: no badge before a listing
  exists); an APK download; diet advice, calorie or medical claims; buzzwords ("revolucione",
  "potencialize", "turbine", "all-in-one", "o futuro do fitness") in place of a concrete behavior.
- L9 The account and the tracker are free and the page says so plainly: the hero and final buttons read "Criar conta
  grátis" (no extra free line under them, the owner's call), and the FAQ answers "Quanto custa?" with "O rastreador é gratuito: treinos, rotinas, estatísticas, importação de PDF e dieta. Só precisa de um e-mail para criar a conta." The AI Coach is not part of the free tracker (it is
  planned for a paid offer, D133), so no "grátis" on the page covers it: the FAQ lists what is free without it, and its section says "Em breve"
  and nothing about cost, plan or price (the owner's call). Never "por enquanto" and never "plano gratuito". The day any paid offer is sold, this rule
  and every "grátis" on the page are rewritten in the same PR (what stays free, what is paid), so the page never
  promises more than the product gives.

## AI Coach section

- L10 The Coach is one of Ascend's differences and has its own section, after "how it works", marked "Em
  breve" until it is released to everyone, with no date, no form and no plan named. Its only call to action is "Me avise quando o Coach chegar", an
  e-mail link to the public contact (L15) with the subject filled in, so waiting needs no account. It may detail only what Contract A
  gives (`coach.md` AI1–AI16): it reads the person's real history (volume, frequency, imbalances, trends); it explains
  why the next load is that one; it answers questions briefly, conclusion first, asking at most one question back; it
  can suggest swapping one exercise for one of the same muscle with the person's equipment, when the person asks or
  mentions pain or missing equipment, and the person confirms it; every claim rests on the person's own data and it
  never changes a completed workout; training data goes only to a provider that keeps none and does not train on it,
  and conversations stay on the phone. It shows the Coach before the first question, then three real conversations side by side, each under one short text: what
  evolved, what stalled and a swap, whose text says the person chooses between that day's workout and the routine (`coach.md` AI4). It leads with the rule that the
  method decides the load, not the AI (D95), then with what sets it apart from a general chat: that one does not know the
  person's history unless they tell it. It names no other product. It
  never says the Coach is available today or that it decides or suggests loads.

## Pages and sections

- L11 Pages: `/` (the landing), `/privacidade`, `/termos`, `/suporte`, and `/instagram`, for visitors from Instagram: the
  same landing, whose buttons record Instagram as the source (L22). It is the same page for search engines (canonical `/`,
  not in the sitemap). The bio shows only `ascendlift.app`: `/` sends a visit from Instagram (its in-app browser, or a
  link on instagram.com) to `/instagram`, and everyone else stays on `/`. Every page has the same footer: the Ascend mark
  and name, privacy, terms, support, the public contact e-mail (L15), "© {year} Ascend. Todos os direitos
  reservados." and "Made by @pitringym", linked to the owner's Instagram; account deletion (`/delete-account` on the app host) is linked from the FAQ, not the footer; a footer link appears only once its page exists, never as a dead link (#154). An
  unknown address shows a pt-BR "page not found" with a link home and links to the main sections of `/`. Every page
  starts with a "Pular para o conteúdo" link for the keyboard. The header stays at the
  top of the screen while the page scrolls, so its buttons are always in reach. On `/`, a "Voltar ao topo" button stays at the bottom right
  after the first screens, without JavaScript, and stops above the footer. No blog in the first version.
- L12 Sections of `/`, in order: header; hero (promise, supporting line, primary button and a staircase
  of three steps that quote the app's own rules: "+1 rep" with "Meta de hoje: 1 rep a mais que no último treino.", a new
  load with "Hora de subir", and records); who it is for and who makes it (L26); how it works (three steps, each a real screenshot with the app's words);
  PDF import of the trainer's and the nutritionist's plans (the workout and the diet review screens side by side),
  closing with the CSV import from another app; benefits, each tied to an L7 fact, beside the real still of the active workout
  showing a hint; diet (adherence, not prescription), right after the training sections because it is the
  second half of the tracker; AI Coach "Em breve" (L10), drawn as the step not built yet; FAQ; final band with the
  primary button; footer. The page reads as a climb: each block is a step up from the one before.
- L13 FAQ covers at least: does it work without signal; how load progression works; who decides the next load; how much it costs (L9); can I bring
  my trainer's or nutritionist's PDF (and that a scanned one is not read); can I bring my workouts from another app; does the app write my diet; does it work on the computer (L7); is there an
  iPhone or Android app ("use it in the browser and add it to the home screen", no date for the stores); how do I
  delete my account. Each answer opens under its question, with the keyboard too, without JavaScript.
- L14 `/privacidade` explains in plain pt-BR: account data; training and diet data as health data; what syncs; what
  the Coach sends to a no-retention model provider (`coach.md`); anonymous usage and error reports and web analytics
  (D68–D70); retention; the person's rights; how to delete the account. `/termos` covers acceptable use and that
  Ascend is not a medical or nutrition service. Both ship as clear drafts with the first version; legal review (#53)
  happens before any charging. Each shows the date of its current text. `/privacidade` also names the companies that
  process data, says the database is in the United States, and says the usage reports cannot be turned off (D70). A PR
  that changes what is collected, sent or kept updates it (`apps/landing/src/content/legal.ts`).
- L15 `/suporte` gives the public contact `ascend.the.app@gmail.com` (until an address on the domain exists), points to
  in-app feedback and the password reset, and links to account deletion.

## Buttons

- L16 Header: "Entrar" (quiet) and "Criar conta" (primary). Hero, the end of "how it works", the end of the PDF import
  section (after the CSV import) and the final band: "Criar conta grátis". Same buttons on phone and computer.
- L17 "Criar conta" opens `/signup?from=landing` on the app host (L5); "Entrar" opens `/login?from=landing` (on `/instagram`, `from=instagram`). The app
  opens the account gate on the matching form (`sync.md` Y12; app issue #145). When the store listings exist, the
  sign-up buttons lead to them (D137), and this rule, L8 and L13 change in the same PR.

## Look

- L18 The site looks like the app: the app's colour and type tokens (D75, `packages/brand`) and the brand
  mark (D78, `packages/brand/mark.svg`). Dark by default, light when the system prefers it. No third
  palette, no second typeface.
- L19 Images are real screenshots of this app, captured by the owner from real training data, cropped to the UI, shown
  inside a plain phone outline drawn by the site (no device photo or third-party mockup art). No
  stock photos, generated athletes, gradient-icon feature grids, glow or glassmorphism. If a section
  has no real screenshot, it uses type and a short paragraph. Screenshots may show the app's RepDB exercise
  illustrations as the app shows them (D132), never the illustrations cut out on their own. Each screenshot exists in
  a light and a dark capture and follows the page's theme. The first version uses stills only; a short recording
  comes later.
- L20 Motion is short and honours `prefers-reduced-motion`.

## Measurement

- L21 Web analytics on the landing counts page views only. Button clicks are not counted: Vercel records custom events
  only on its paid plan, and sign-ups from the landing (L22) already show whether the page works. No personal data, no
  advertising pixels, no session replay, no decorative cookie banner. `/privacidade` describes it.
- L22 The landing measures visits; account creation and first workout are counted by the app. An
  account created from `/signup?from=landing` records `landing` as its sign-up source in the account metadata
  (#145), and one created from `/instagram` records `instagram`, so sign-ups from each can be compared with its visits. Sign-ins are not tagged, and neither is a
  sign-up with Google (the source is lost on the way through Google), so the count is a floor.

## Quality bar

- L23 On a mid-range phone: LCP under 2.5 s, INP under 200 ms, CLS under 0.1. Images sized, in WebP or AVIF; only the
  font weights in use.
- L24 One `h1`, headings in order, `lang="pt-BR"`, unique title and description per page, canonical URL on the
  domain, Open Graph image built from a real screenshot, `sitemap.xml` and `robots.txt`. `/` says in the words
  people search for what Ascend is: "app de treino" and "progressão de carga" in the title, "app de musculação" in the
  description, and the same terms in the page's own text where they read naturally, never as a list of keywords. A
  shared link keeps its own title and description, led by the promise (L6). `/` carries structured data with the site's
  name, address, logo and Instagram (`@ascendlift.app`), and no rating or review count.
- L25 Keyboard reaches every button, focus is visible, text and accent colours meet contrast in both themes, alt text
  describes what the screenshot shows.
- L26 Right after the hero, "Para quem treina em busca de alta performance" says two things. "Feito por um atleta, para atletas": "O Ascend é feito por um atleta de fisiculturismo natural que registra
  cada treino nele. As capturas desta página vêm desses treinos." It states facts about the maker only (L19 makes the
  second sentence true), with a link to the owner's Instagram (its icon and "@pitringym") under it and a photo of the owner when one is supplied; never a quote from a user. And that anyone can train this way: "Você não precisa competir
  para treinar assim", because the goal comes from the person's own loads. It never says the method is proven better than
  others or promises a result.
