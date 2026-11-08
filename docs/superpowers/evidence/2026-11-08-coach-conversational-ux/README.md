# Coach conversational UX: visual evidence

What this shows: the Coach screen before and after the conversational UX change, rendered by the real `Coach` screen in Expo web
(Metro dev server) over an in-memory runtime, with synthetic data and a scripted coach server. No account, no key, no network:
`fetch` is replaced by a fixture (`apps/mobile/test/coach-visual.fixture.ts`) that answers four fixed questions and records what the
screen POSTs.

## How it was captured

| | |
|---|---|
| Baseline (before) | commit `a6601e2` on `feat/coach-conversational-ux` (`apps/mobile` and `packages/tutor` identical to `main` at `c48f841`; only docs differ) |
| After | the head of this PR (the commit that adds this README and the files next to it) |
| Renderer | Expo web (`expo start --web`, Metro dev bundle), Google Chrome headless driven over CDP |
| Viewport | 390 x 844 CSS px, device scale factor 2 (PNGs are 780 x 1688), dark theme, `pt-BR`, Manrope, default font scale |
| Input | scripted clicks and typed text (`Input.dispatchMouseEvent`, `Input.insertText`), no mocked component |
| Harness | a temporary route (`apps/mobile/app/visual-coach.tsx`) that mounts `Coach` under `AppProvider` with a `runtimeFactory`, plus a CDP script. Both were **not committed** (plan: no production fixture route, no flag bypass); `FEATURES.coach`, the owner allowlist and the server are untouched. The fixture and its test are committed. |
| Cleanup | Chrome ran with a throw-away profile directory that was deleted afterwards; only the viewport was captured (CDP `Page.captureScreenshot`), never the desktop. |

Main has none of the new interactions, so the "before" shots are the honest equivalents, not mock-ups of the new feature.

## Pairs

| Scene | Before (main) | After |
|---|---|---|
| Normal reply with an intentional duplicate secondary line | `before-normal.png`: the recommendation line repeats a sentence of the message, "Ver análise" sits under it | `after-normal.png`: only the novel line remains; no empty toggle |
| Closed question | `before-closed-equivalent.png`: the question is a prompt chip | `after-closed.png`: question attached to the message, three quick answers and "Responder" |
| After answering | `before-reply-equivalent.png`: tapping the chip sent the **question** as the user's message (a user bubble with the Coach's own sentence) | `after-closed-answered.png`: only "Ganhar massa" is the user's message, with a compact quote of the question; `after-reply-sent.png` for a typed reply |
| Reply mode | (none on main: composer without reply mode) | `after-reply.png`: "Respondendo a" quote and the cancel x inside the composer, draft in the input |
| Analysis expanded | `before-analysis-expanded.png` | `after-analysis-expanded.png`: toggle is a 44 pt target and the box ends above the composer |
| Legacy chat (stored `followUps`, `summary`) | `before-legacy.png`: three chips | `after-legacy.png`: first stored question as an open question with "Responder"; nothing rewritten on disk |

`after-requests.json` is what the screen POSTed in the "after" run (synthetic): the closed answer is `request: "Ganhar massa"` with
`replyContext {question, kind: "closed", selectedOption}`, the typed one is `request: "Perdi uns 2 kg desde o mes passado"` with
`replyContext {question, kind: "open"}`; neither `request` contains the Coach's question. For comparison, the "before" run POSTed the
question text itself as `request` when the chip was tapped.

## Limits (read these)

- This is the **web** renderer. It does **not** prove native behaviour: Android keyboard open/close, window resize or pan, edge-to-edge
  safe area, gesture navigation bar. The keyboard compensation is unchanged (one owner: the `keyboardDidShow` padding in `Coach.tsx`),
  and Jest only protects its arithmetic.
- Screenshots come from a scripted reply, not from a model. The live multi-turn bench is TECH's merge gate.
- One browser, one viewport, dark theme. Light theme and other font scales were not captured.

## Pedro's native checklist (not verified; mark pass/fail on the device)

- [ ] Open the keyboard with a reply quote active: quote, input and Send stay above the keyboard; close it: back to the safe area.
- [ ] Long multi-line draft (past the 120 pt input cap) with a reply quote: the input scrolls, nothing is hidden behind the composer.
- [ ] Gesture navigation / three-button bar: the composer clears the system bar.
- [ ] Expanded analysis: scroll to the end; "Ver análise" / "Ocultar análise" is fully reachable with the keyboard closed and open.
- [ ] Expanding or collapsing the analysis does **not** jump the thread to the bottom; a new message does.
- [ ] Tap an option, tap "Responder", cancel, reply, switch conversation mid-reply: behaves like the web run.
- [ ] Landscape / small viewport, where available.
