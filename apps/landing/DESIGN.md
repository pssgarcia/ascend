---
name: Ascend landing
description: The public site for Ascend's free workout tracker, in the app's own visual identity.
colors:
  ink-night: "#0A1013"
  card-night: "#111A1F"
  card-edge-night: "#1A252B"
  rule-night: "#1E2A30"
  chalk: "#EDF5F4"
  slate-mist: "#9DB0B2"
  progress-green: "#2ED3B3"
  progress-ink: "#04221C"
  progress-wash: "rgba(46,211,179,0.14)"
  progress-strong: "#2ED3B3"
  ink-day: "#F2F6F5"
  card-day: "#FFFFFF"
  card-edge-day: "#DFE7E6"
  rule-day: "#D9E2E1"
  graphite: "#0C1A1C"
  slate-deep: "#4A5D60"
  progress-green-day: "#0A7D6B"
  progress-ink-day: "#FFFFFF"
  progress-wash-day: "rgba(10,125,107,0.10)"
  progress-strong-day: "#08685A"
typography:
  display:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "clamp(2.25rem, 6vw, 3.75rem)"
    fontWeight: 800
    lineHeight: 1.15
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "clamp(1.5rem, 4vw, 2.25rem)"
    fontWeight: 800
    lineHeight: 1.15
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 800
    lineHeight: 1.15
    letterSpacing: "-0.02em"
  body:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.55
  lead:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 400
    lineHeight: 1.55
  statement:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "clamp(1.375rem, 3.2vw, 1.875rem)"
    fontWeight: 800
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  headline-final:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "clamp(1.75rem, 4vw, 2.5rem)"
    fontWeight: 800
    lineHeight: 1.15
    letterSpacing: "-0.02em"
  intro:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "1.125rem"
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
  card:
    backgroundColor: "{colors.card-night}"
    rounded: "{rounded.lg}"
    padding: "24px"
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

Everything on the page points at the one thing the visitor does next, just as the app points at the next set. The ground
is calm and dark by default, a deep ink close to black, and a single Progress Green marks what to do now: the sign-up
button, the step numbers, the "Em breve" badge, the focus ring. Nothing else competes for that colour.

The site is the app seen from outside. It shares the app's tokens through `packages/brand`, the same Manrope type and
the same brand mark, and its imagery is the app itself: real screenshots, cropped to the UI, in light and dark captures
that follow the visitor's system theme. Light mode is a full counterpart, not an afterthought; every token has a day
value.

Density is generous between sections and tight inside them. Type carries the hierarchy with heavy weights and tight
tracking; surfaces stay flat. Confirmed rejections (`docs/specs/landing.md` L19): no stock photos or generated
athletes, no fake phone frames, no gradient-icon feature grids, no glow, no glassmorphism.

**Key Characteristics:**
- Dark by default (`prefers-color-scheme` switches to light), with one accent per theme.
- Real app screenshots as the only imagery, framed by a thin edge and a 16px corner.
- Manrope only, 800 for headings and 400 for reading.
- Flat surfaces separated by hairline rules and tonal cards, never by shadows.
- Pill-shaped actions, sized for a thumb.

## Colors

A near-monochrome ink palette with one mineral green that means "act" or "progress".

### Primary
- **Progress Green** (night `progress-green`, day `progress-green-day`): the primary button fill, step numbers, the
  badge text, FAQ disclosure marks, list markers and the focus outline. In dark it is a bright aqua green; in light it
  deepens to a forest teal so it keeps contrast on white.
- **Progress Ink** (`progress-ink` / `progress-ink-day`): text on a Progress Green fill.
- **Progress Wash** (`progress-wash` / `progress-wash-day`): the tinted pill behind step numbers and the "Em breve"
  badge.
- **Progress Strong** (`progress-strong` / `progress-strong-day`): small accent text on the Progress Wash (badge, step
  numbers). In dark it equals Progress Green; in light it is one step deeper so the 12–16px text reaches 4.5:1.

### Neutral
- **Ink Night / Ink Day** (`ink-night` / `ink-day`): the page ground.
- **Card Night / Card Day** (`card-night` / `card-day`): cards and the backing of screenshots.
- **Card Edge** (`card-edge-night` / `card-edge-day`): the 1px edge of cards and screenshots.
- **Rule** (`rule-night` / `rule-day`): the hairline between sections, under the header and between FAQ items.
- **Chalk / Graphite** (`chalk` / `graphite`): headings and body text.
- **Slate Mist / Slate Deep** (`slate-mist` / `slate-deep`): supporting paragraphs, the free line, footer links.

### Named Rules
**The One Green Rule.** Progress Green marks only an action, a step or a state of progress. It is never a background
wash for a whole section and never decoration.

**The Two Themes Rule.** Every colour is chosen as a night/day pair from `packages/brand`; the site never defines a
colour of its own, so it cannot drift from the app.

## Typography

**Display Font:** Manrope (with system-ui, sans-serif)
**Body Font:** Manrope (with system-ui, sans-serif)

**Character:** One geometric grotesque doing everything: heavy (800) and tightly tracked (-0.02em) for headings, so a
short promise reads like a number on a scoreboard; plain 400 at a relaxed 1.55 line height for reading.

### Hierarchy
- **Display** (800, clamp 2.25–3.75rem, 1.15): the hero `h1` only, capped at about 14 characters per line.
- **Headline** (800, clamp 1.5–2.25rem, 1.15): section titles; the final band grows to clamp 1.75–2.5rem.
- **Title** (800, 1.25rem, 1.15): step and benefit titles; Coach list terms and FAQ questions are 700 at body size or
  1.0625rem.
- **Statement** (800, clamp 1.375–1.875rem, 1.2): a section's leading rule, e.g. "Quem decide a carga é o método, não
  a IA." under the Coach title, at most 24ch. The offline promise uses a lighter variant (400, clamp 1.125–1.5rem,
  1.45, at most 40ch) as the section's only text.
- **Lead** (400, 1.25rem): the motto under the hero title.
- **Body** (400, 1rem, 1.55): paragraphs; section intros step up to 1.125rem and stop at 60–65ch.
- **Label** (800, 0.75rem, 0.08em, uppercase): the "Em breve" badge. Small print (the free line, the footer) is 400 at
  0.875rem.

### Named Rules
**The Two Weights Rule.** Headings are 800 and reading text is 400; 700 is reserved for buttons and FAQ questions.
Nothing in between.

## Layout

A single centred column, 1120px wide at most with 16px side padding, stacks the sections in the order of
`landing.md` L12. Sections breathe with clamp(56px, 8vw, 96px) above and below and a hairline rule on top.

Phone first. At 900px and up: the hero, benefits and PDF sections become two columns (text, then a screenshot column
up to 420px); "Como funciona" becomes three columns; benefits and the Coach list become two columns; the diet
screenshots sit in a row of three, each under a short bold caption so the row's tops line up. Below 900px everything
stacks, and the three diet screenshots scroll sideways with scroll snap in a named region ("Telas da dieta").

Inside sections the spacing steps are the app's: 4, 8, 12, 16, 24 and 32px.

## Elevation & Depth

Flat. There are no shadows anywhere on the site. Depth comes from tone (a card or screenshot one step lighter than the
ground in dark, white on a pale ground in light) and from 1px edges and section rules.

### Named Rules
**The No-Shadow Rule.** Separate with tone and hairlines. A shadow or glow is a sign the surface is leaving the app's
world.

## Shapes

Soft rectangles and pills. Cards and screenshots use a 16px corner; buttons and badges are full pills. Every edge is a
1px line in Card Edge or Rule. Screenshots are never masked into a device shape.

## Components

Tactile and confident: actions are big, rounded and filled; everything else is flat and quiet so they stand out.

### Buttons
- **Shape:** full pill (999px).
- **Primary:** Progress Green fill with Progress Ink text, 700 weight, 44px tall in the header and 52px (1.0625rem) for
  "Criar conta grátis" in the hero and the final band, always followed by the free line in small muted text.
- **Quiet:** text-only "Entrar" in the header, Chalk/Graphite text, same height as the primary.
- **Outline:** text colour with a 1px Card Edge border, for a page's own action when the header already shows the
  filled one (the 404's "Voltar para o início").
- **Focus:** a 3px Progress Green outline offset by 3px. Reduced motion removes every transition.

### Chips
- **Badge:** Progress Wash pill with Progress Strong uppercase label text ("Em breve"), inline at the end of the section
  title and part of the heading, so screen readers announce it with the title. Never a kicker above a heading.
- **Step number:** a 36px Progress Wash circle with the number in Progress Strong, 800.

### Cards / Containers
- **Corner Style:** 16px.
- **Background:** Card Night / Card Day.
- **Shadow Strategy:** none (see Elevation & Depth).
- **Border:** 1px Card Edge.
- **Internal Padding:** 24px.

### Navigation
- **Header:** the brand mark (28px, stroked and filled in Progress Green) with "Ascend" in 800, then "Entrar" (quiet)
  and "Criar conta" (primary) on the right, 64px tall, a hairline rule below, sticky at the top of the screen on the
  page ground colour. Sections keep a 64px scroll margin so anchors land below it. Same buttons on phone and computer.
- **Footer:** "Ascend" in 800 on the left, then muted text links (pages that exist, the contact e-mail, "Excluir
  conta") in a wrapping row, hairline rule above; hover turns them to the text colour.
- **Skip link:** "Pular para o conteúdo", the first focus stop, hidden above the viewport until focused, then a Card
  chip at the top left.

### Coach panel
One Card-coloured panel (16px corner, 1px Card Edge) holding a definition list: each claim a 700 term with a muted
one-line description, separated by hairline rules; two columns from 900px. It follows the Statement line and the
lead, and ends with the muted note that the Coach is outside the free tracker. Never a grid of separate cards.

### Screenshot (signature component)
A real app capture, light and dark variants switched by `prefers-color-scheme`, served as responsive WebP with its
width and height set. 16px corner, 1px Card Edge, Card background behind it. Shown at most 420px wide beside text, or in
a row of three for the diet. Alt text says what the screen shows.

### FAQ item
A native disclosure: the question in 700 at 1.0625rem with a Progress Green "+" that becomes "−" when open, the answer
in muted body text, a hairline rule between items. Works without JavaScript and with the keyboard.

## Do's and Don'ts

### Do:
- **Do** take every colour, spacing step and radius from `packages/brand`, through the `--color-*`, `--space-*` and
  `--radius-*` variables.
- **Do** show the product with real screenshots in both theme captures, cropped to the UI.
- **Do** keep one filled Progress Green action per view, and pair "Criar conta grátis" with the free line.
- **Do** keep reading text within 60–65ch and headings at 800 with -0.02em tracking; headings balance their lines and
  paragraphs avoid a lone last word (`text-wrap`).

### Don't:
- **Don't** add shadows, glows, gradients or glassmorphism.
- **Don't** put screenshots inside fake phone frames or use stock photos and generated athletes.
- **Don't** build feature grids of same-size cards or gradient icons; group claims in one panel or plain text.
- **Don't** introduce a second typeface or a colour outside the brand palette.
