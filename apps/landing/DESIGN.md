---
name: Ascend landing
description: The public site for Ascend's free workout tracker, in the app's own visual identity.
colors:
  ink-night: "#0A1013"
  card-night: "#111A1F"
  step-mid-night: "#1B262C"
  step-peak-night: "#26333A"
  card-edge-night: "#1A252B"
  rule-night: "#1E2A30"
  chalk: "#EDF5F4"
  slate-mist: "#9DB0B2"
  progress-green: "#2ED3B3"
  progress-ink: "#04221C"
  progress-wash: "rgba(46,211,179,0.14)"
  progress-strong: "#2ED3B3"
  record-amber: "#FFB547"
  record-ink: "#FFB547"
  ink-day: "#F2F6F5"
  card-day: "#FFFFFF"
  step-mid-day: "#DAE3E2"
  step-peak-day: "#C8D4D3"
  card-edge-day: "#DFE7E6"
  rule-day: "#D9E2E1"
  graphite: "#0C1A1C"
  slate-deep: "#4A5D60"
  progress-green-day: "#0A7D6B"
  progress-ink-day: "#FFFFFF"
  progress-wash-day: "rgba(10,125,107,0.10)"
  progress-strong-day: "#08685A"
  record-amber-day: "#AD6800"
  record-ink-day: "#7A4900"
typography:
  display:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "clamp(2.5rem, 7vw, 4.75rem)"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "-0.035em"
  step-number:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "clamp(2.25rem, 5vw, 4.5rem)"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "-0.04em"
  headline:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "clamp(1.5rem, 4vw, 2.25rem)"
    fontWeight: 800
    lineHeight: 1.15
    letterSpacing: "-0.02em"
  headline-final:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "clamp(2rem, 5vw, 3.5rem)"
    fontWeight: 800
    lineHeight: 1.02
    letterSpacing: "-0.035em"
  rule:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "clamp(1.5rem, 3.6vw, 2.25rem)"
    fontWeight: 800
    lineHeight: 1.15
    letterSpacing: "-0.025em"
  ledger-value:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "clamp(1.75rem, 3vw, 2.25rem)"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "-0.03em"
  title:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 800
    lineHeight: 1.15
    letterSpacing: "-0.02em"
  lead:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "clamp(1.0625rem, 1.6vw, 1.25rem)"
    fontWeight: 400
    lineHeight: 1.55
  intro:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 400
    lineHeight: 1.55
  body:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.55
  emphasis:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 700
  small:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
  label:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 800
    letterSpacing: "0.08em"
rounded:
  sm: "8px"
  md: "12px"
  lg: "16px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  xxl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.progress-green}"
    textColor: "{colors.progress-ink}"
    rounded: "{rounded.pill}"
    padding: "0 24px"
    height: "44px"
  button-primary-large:
    backgroundColor: "{colors.progress-green}"
    textColor: "{colors.progress-ink}"
    rounded: "{rounded.pill}"
    padding: "0 24px"
    height: "52px"
  button-quiet:
    textColor: "{colors.chalk}"
    rounded: "{rounded.pill}"
    padding: "0 24px"
    height: "44px"
  stair-step:
    backgroundColor: "{colors.card-night}"
    textColor: "{colors.chalk}"
    typography: "{typography.step-number}"
    padding: "24px 24px 32px"
  stair-step-mid:
    backgroundColor: "{colors.step-mid-night}"
    textColor: "{colors.chalk}"
    typography: "{typography.step-number}"
    padding: "24px 24px 32px"
  stair-step-peak:
    backgroundColor: "{colors.step-peak-night}"
    textColor: "{colors.chalk}"
    typography: "{typography.step-number}"
    padding: "24px 24px 32px"
  badge:
    backgroundColor: "{colors.progress-wash}"
    textColor: "{colors.progress-strong}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "2px 12px"
---

# Design System: Ascend landing

## Overview

**Creative North Star: "A Próxima Série" (The Next Set)**

Everything on the page points at the one thing the visitor does next, just as the app points at the next set. The page
is built as a staircase ("A escada"): each block is a step up from the last. The ground is calm and dark by default, a
deep ink close to black, and the app's own inks rise from it as step surfaces, each one lighter than the one before and
capped by a 4px Progress Green edge. Progress Green marks what to do now and how far you have climbed: the sign-up
button, the step caps, the rail that fills as you scroll, the focus ring. Amber appears once, on the record step.

The site is the app seen from outside. It shares the app's tokens through `packages/brand`, the same Manrope type and
the same brand mark, and its imagery is the app itself: real screenshots, cropped to the UI, in light and dark captures
that follow the visitor's system theme. The hero carries no screenshot; its picture is the climb itself, told in
poster-scale numbers (+1 rep, 72,5 kg, 93 kg). Light mode is a full counterpart; every token has a day value.

Density is generous between sections and tight inside them. Type carries the hierarchy with heavy weights and tight
tracking; surfaces stay flat. Confirmed rejections (`docs/specs/landing.md` L19): no stock photos or generated
athletes, no device photos or third-party mockup art, no gradient-icon feature grids, no glow, no glassmorphism.

**Key Characteristics:**
- Dark by default (`prefers-color-scheme` switches to light), with one accent per theme.
- Rising steps: app inks one tone lighter per step, a 4px Progress Green cap on each, square corners.
- Manrope only: 800 for headings and numbers at poster scale, 400 for reading.
- Flat surfaces separated by tone, caps and hairline rules, never by shadows.
- Real app screenshots as the only photographic imagery, each inside a phone drawn in CSS.
- Pill-shaped actions, sized for a thumb.

## Colors

A near-monochrome ink palette that rises in tone step by step, with one mineral green that means "act" or "progress"
and one amber that means "record".

### Primary
- **Progress Green** (night `progress-green`, day `progress-green-day`): the primary button fill, the 4px cap on every
  step (hero stairs, progression (`#como-funciona`), summit bars, the dashed Coach top edge), the scroll rail's fill and marker, FAQ
  disclosure marks and the focus outline. Bright aqua green in dark; a forest teal in light so it keeps contrast.
- **Progress Ink** (`progress-ink` / `progress-ink-day`): text on a Progress Green fill.
- **Progress Wash** (`progress-wash` / `progress-wash-day`): the "Em breve" badge and the top summit bar.
- **Progress Strong** (`progress-strong` / `progress-strong-day`): small accent text: the badge, the step-name lead-in
  on the first two hero steps, the ledger values. Equal to Progress Green in dark, one step deeper in light.

### Secondary
- **Record Amber** (`record-amber` / `record-amber-day`): only the 4px cap of the record step (the hero's peak). It is
  an edge colour; in light it fails as text on the peak surface (2.9:1).
- **Record Ink** (`record-ink` / `record-ink-day`): amber text on a surface, the "Recorde." lead-in on the peak step
  (7.4:1 night, 5.0:1 day).

### Neutral
- **Ink Night / Ink Day** (`ink-night` / `ink-day`): the page ground and the sticky header.
- **Step surfaces**, low to high: Card (`card-night` / `card-day`), Step Mid (`step-mid-night` / `step-mid-day`), Step
  Peak (`step-peak-night` / `step-peak-day`). The first hero step, the summit bars and screenshot backings use Card; the
  second and third hero steps rise to Step Mid and Step Peak. In light the order holds: white, then two greyer greens.
- **Card Edge** (`card-edge-night` / `card-edge-day`): the 1px edge of screenshots, the outline button, the dashed
  Coach outline.
- **Rule** (`rule-night` / `rule-day`): hairlines between sections, under the header, between ledger rows, Coach terms
  and FAQ items; also the unfilled track of the scroll rail.
- **Chalk / Graphite** (`chalk` / `graphite`): headings, numbers and body text.
- **Slate Mist / Slate Deep** (`slate-mist` / `slate-deep`): supporting paragraphs, step bodies, footer
  links (4.6:1 on Step Peak in light, the lowest pairing on the page).

### Named Rules
**The One Green Rule.** Progress Green marks only an action, a step's cap or a state of progress (the rail's fill, the
top summit bar). It is never a background wash for a whole section and never decoration. Amber is rarer still: one
record step, its cap and its lead-in.

**The Two Themes Rule.** Every colour is chosen as a night/day pair from `packages/brand`; the site never defines a
colour of its own, so it cannot drift from the app. Amber text uses Record Ink, never Record Amber.

## Typography

**Display Font:** Manrope (with system-ui, sans-serif)
**Body Font:** Manrope (with system-ui, sans-serif)

**Character:** One geometric grotesque doing everything: heavy (800) and tightly tracked for headings and numbers, so
"+1 rep" and "72,5 kg" read like a scoreboard; plain 400 at a relaxed 1.55 line height for reading.

### Hierarchy
- **Display** (800, clamp 2.5–4.75rem, 1, -0.035em): the hero `h1` only, at most 13ch.
- **Step number** (800, clamp 2.25–4.5rem, 1, -0.04em): the value on each hero step.
- **Headline** (800, clamp 1.5–2.25rem, 1.15): section titles. The final band's title grows to Headline Final (800,
  clamp 2–3.5rem, 1.02, -0.035em, at most 14ch).
- **Rule** (800, clamp 1.5–2.25rem, 1.15, -0.025em, at most 22ch): the Coach's leading line, "Quem decide a carga é o
  método, não a IA."
- **Ledger value** (800, clamp 1.75–2.25rem, 1, -0.03em, Progress Strong): the value column of the benefits ledger.
- **Title** (800, 1.25rem, 1.15): step and benefit titles.
- **Lead** (400, clamp 1.0625–1.25rem, 34–36ch): the motto under the hero title.
- **Body** (400, 1rem, 1.55): paragraphs; section intros step up to 1.125rem and stop at 60ch; FAQ answers at 65ch.
- **Emphasis** (700, 1.0625rem): FAQ questions. Diet captions and Coach terms are 700 at body size.
- **Label** (800, 0.75rem, 0.08em, uppercase): the "Em breve" badge. Small print (the footer) is 400 at 0.875rem.

### Named Rules
**The Two Weights Rule.** Headings and numbers are 800 and reading text is 400. 700 is the one middle weight, reserved
for buttons, FAQ questions, short labels (diet captions, Coach terms, step-name lead-ins).

## Layout

A single centred column, 1120px wide at most with 16px side padding. Section order: hero, who it is for (`#para-atletas`, two text columns from 900px, no cards), progression (`#como-funciona`), PDF import,
benefits, diet, Coach ("Em breve"), FAQ, final band. Sections breathe with clamp(56px, 8vw, 96px) above and
below and a hairline rule on top; the final band takes clamp(64px, 9vw, 112px).

The page climbs. Under 900px the hero steps stack as three bars of growing width (76%, 88%, 100%). From 900px the hero
is one grid, columns 1 : 1 : 1.25 (1 : 1.4 from 1200px), at least the viewport tall (560px minimum): the copy owns the
first row and the two low steps the second, so they never meet at any window height; only the peak spans both rows and
rises beside the copy, capped at its grid area, one riser taller than the middle step rather than a tall slab. Steps
stand at 190, 260 and 330px; from 1200px their heights follow the viewport (clamp 190–240, 270–330, 350–420px, by
`svh`). On a screen 820px tall or less the title shrinks with the height (clamp 2.5rem–4.75rem at 7.5svh), the top
padding drops to 32px and the steps to 150, 210 and 270px, so the whole staircase, "+1 rep" included, sits above the
fold. progression (`#como-funciona`) becomes three columns from 900px, each step higher
than the last, all three screen stacks ending on one line. The benefits ledger indents each row 2rem further (0, 2, 4, 6rem) beside
its screenshot. The summit bars sit left of the final title from 900px (1 : 1.4).

At 900px and up the PDF and benefits sections split into text and a phone column up to 360px, the three Coach
conversations sit in a row of three and the diet screenshots in a row of four. Below 900px everything stacks and these two rows
scroll sideways with scroll snap.

Inside sections the spacing steps are the app's: 4, 8, 12, 16, 24 and 32px; larger structural gaps are 40px and 56px.

## Elevation & Depth

Flat. There are no shadows anywhere on the site. Depth comes from tone: each step surface is one ink lighter (in light,
one tone greyer) than the one below it, so height reads as rising tone. Edges are 4px caps on steps and 1px rules and
card edges elsewhere.

### Named Rules
**The No-Shadow Rule.** Separate with tone, caps and hairlines. A shadow or glow is a sign the surface is leaving the
app's world.

## Shapes

Square steps and soft media. Every step (hero stairs, progression (`#como-funciona`) steps, summit bars, the Coach outline) is a
square-cornered block with a 4px top cap. Screenshots sit in a phone outline; buttons and badges are full pills; the rail's
climber is a 36px circle.

## Components

Tactile and confident: actions are big, rounded and filled; steps are square, flat and capped so they read as a climb.

### Buttons
- **Shape:** full pill (999px).
- **Primary:** Progress Green fill with Progress Ink text, 700 weight, 44px tall in the header and 52px (1.0625rem) for
  "Criar conta grátis" in the hero and the final band, with no extra line under it.
- **Quiet:** text-only "Entrar" in the header, Chalk/Graphite text, same height as the primary.
- **Outline:** text colour with a 1px Card Edge border, for a page's own action when the header already shows the
  filled one (the 404's "Voltar para o início").
- **Focus:** a 3px Progress Green outline offset by 3px, 8px corner. Reduced motion removes every animation and
  transition.

### Chips
- **Badge:** Progress Wash pill with Progress Strong uppercase label text ("Em breve"), inline at the end of the section
  title and part of the heading, so screen readers announce it with the title. Never a kicker above a heading.

### Hero staircase (signature component)
An ordered list of three steps rising left to right: Card, Step Mid, Step Peak surfaces, each with a 4px Progress Green
cap; the peak (the record) takes a Record Amber cap. Each step holds a Step number value and a muted body that opens with
the step's name as a 700 lead-in ("Repetição.", "Carga.", "Recorde.") in Progress Strong, or Record Ink on the peak.
The first value, "+1 rep", is in Progress Strong: the rule a visitor meets first is the hook, so it carries the colour.
Body at most 32ch. Padding 16/16/24px on phone, 24/24/32px from 900px. Heights and widths as in Layout.

### Scroll rail
A fixed 4px rail at the page's left edge, shown only from 1200px, on the Rule colour. A Progress Green fill grows from
the bottom (4% to 100%) on a CSS scroll timeline over the root, topped by a climber: the Ascend mark in Progress Green inside a 36px circle on the page ground with a 2px green ring. Where scroll
timelines are unsupported, the fill stays at a static 12%. Decorative (`aria-hidden`).

### progression (`#como-funciona`) steps
Three steps, each a 4px Progress Green cap over a Title, a muted line and a phone (up to 300px, centred). No numbers and no
circles: from 900px the steps are stairs: top-aligned, each cap one 80px riser above the one before (160px, 80px, 0), so the rise carries the order; the middle step stacks two peek phones (the goal and "Hora de subir").

### PDF import steps
A one-line intro, then the three steps (Import, the app reads the plan, you review and save) as a numbered timeline:
16px dots with a 2px Progress Green ring (no numbers, see Do's), joined by a 2px Accent Soft line; the last dot (you save) is filled. No step
surfaces here, so the staircase stays the hero's and "how it works"' own. Beside it the whole workout and diet review
screens, a short label centred above each, top-aligned, each in a centred full phone (up to 320px) whose screen
scrolls (see Phone).
Below them, after a hairline rule, "Vem de outro app de treino?": a Title and one muted paragraph on the CSV import
(routines from another app's export), in the timeline's 320px column and the screens' column from 900px. Stacked on phones (timeline, then the screens); from 900px the timeline takes a
320px column, centred on the two screens to its right.

### Benefits ledger
An ordered list with a hairline above the first row and below every row. Each row pairs a Ledger value ("1 treino",
"+1 rep", "3 treinos", "Histórico", decorative and hidden from screen readers) with a Title and a muted line; from 900px
the value is a 12rem column aligned on the baseline and each row indents 2rem further than the last.

### Coach step
The step not built yet: a block with a 2px dashed Card Edge outline and a 4px dashed Progress Green top edge, padding
clamp(24px, 4vw, 48px), no fill and no corner. Inside: the Rule line (800, clamp 1.25–1.5rem, so the section title
stays the only headline), a muted intro, then the empty Coach screen and three real conversations, each a 700 term and a muted line (reads your history, points at what
stalled, suggests a swap) over a full phone. From 900px the intro takes two of three columns with the empty
screen in the third, and the conversations fill the row below. The texts share a row, so the phones start level. Below
900px the row scrolls sideways, 64vw a phone, with the next one showing at the edge. A muted line on privacy closes it.

### Summit bars
Four decorative bars in the final band, bottom-aligned, 6px apart, up to 72px wide, at 25, 50, 75 and 100% of a 120px
(phone) or 240px (900px and up) box. Card surfaces with a 4px Progress Green cap; the top bar is Progress Wash.

### Diet row
The four diet screenshots, each under a centred 700 caption ("Adesão do dia", "Opções da refeição", "Trocar alimento",
"Cru → cozido"), in a wrapper
that is a named, focusable region ("Telas da dieta") so the keyboard can scroll it below 900px; columns min(75vw,
340px) with scroll snap. From 900px the wrapper stops scrolling and the row becomes four equal columns.

### Screenshot
A real app capture, light and dark variants switched by `prefers-color-scheme`, served as responsive WebP with its
width and height set. Alt text says what the screen shows.

### Phone
`Phone.astro`, a generic phone drawn in CSS around a Screenshot; every length is a share of its width (cqw). The
phone is a dark object in both themes: `--device-body` (dark Ground) for the body and the island, a 0.7cqw
`--device-edge` (dark Step Peak) border and side buttons, and a status bar (7:30, signal, wifi, battery) inked in the
palette's Text of the matching theme. The status
bar and any space under the capture take the capture's own top and bottom colours (read at build time), so no seam
shows. Full: a 9:19.5 phone. A capture taller than the screen scrolls inside it as a named, focusable region only with
a mouse from 900px, with "Role dentro da tela para ver tudo" under it; on a phone or touch screen a scroller would trap
the thumb, so the phone shortens to 9:15 and fades out like peek. Peek: for card captures (the goal, "Hora de
subir", the benefits card), the top of the phone with the card, fading out below it. No shadow.

**The Fade Exception.** The peek fade is a mask (alpha only, no colour), the one gradient on the site: it says the
screen goes on, where a hard cut would read as a broken image.

### FAQ item
A native disclosure: the question in Emphasis with a Progress Green "+" that becomes "−" when open, the answer in muted
body text, a hairline rule between items, at most 760px wide. Works without JavaScript and with the keyboard.

### Navigation
- **Header:** the brand mark (28px, stroked and filled in Progress Green) with "Ascend" in 800, then "Entrar" (quiet)
  and "Criar conta" on the right, outlined (2px Progress Green border, Progress Strong text, Accent Soft on hover) so
  the hero's "Criar conta grátis" is the one filled action in the first view, 64px tall, a hairline rule below, sticky on the page ground. Sections keep
  a 64px scroll margin so anchors land below it.
- **Footer:** the brand mark (22px, Progress Green) and "Ascend" in 800 on the left, then muted text links in a
  wrapping row, hairline rule above; hover turns them to the text colour. Under them, on its own line, "© {year}
  Ascend. Todos os direitos reservados." in muted 0.875rem (the year is the build's), with "Made by @pitringym" at
  the other end (below it on a phone), the handle underlined and linked to Instagram.
- **Instagram link** (maker section): the one icon in another brand's colours, Instagram's own gradient, 24px, with
  the handle in Progress Green beside it.
- **Back to top** (home only): a 48px Card circle with a hairline border and a Progress Green arrow, 16px from the
  bottom right, from one and a half screens down until the footer.
- **Skip link:** "Pular para o conteúdo", the first focus stop, hidden above the viewport until focused, then a Card
  chip at the top left.

## Do's and Don'ts

### Do:
- **Do** take every colour, spacing step and radius from `packages/brand`, through the `--color-*`, `--space-*` and
  `--radius-*` variables.
- **Do** show order and progress by height and rising tone (Card, Step Mid, Step Peak) with a 4px cap, not by numbered circles.
- **Do** keep amber to the record step, as a Record Amber edge and Record Ink text.
- **Do** show the product with real screenshots in both theme captures, cropped to the UI, inside the CSS phone.
- **Do** keep one filled Progress Green action per view.
- **Do** keep reading text within 60–65ch and headings at 800 with tight tracking; headings balance their lines and
  paragraphs avoid a lone last word (`text-wrap`).

### Don't:
- **Don't** add shadows, glows, gradients (the peek fade is the one exception) or glassmorphism.
- **Don't** use device photos, third-party mockups, stock photos or generated athletes.
- **Don't** build feature grids of same-size cards or gradient icons; let claims climb as steps or a ledger.
- **Don't** introduce a second typeface or a colour outside the brand palette.
