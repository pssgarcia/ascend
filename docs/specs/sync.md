# Accounts and sync: behavior rules

**Living spec.** It states the rules the app follows **today**. A PR that changes one of these behaviors updates this
file in the same PR. The reasons live in `docs/DECISIONS.md` (D21, D27, D29, D31, D53, D55, D88, D89, D92, D108, D127, D129);
how sync is built is in `docs/ARCHITECTURE.md` ("Storage and sync").

- Y1 The app requires an account (D127) and is local-first: once signed in, everything works without signal. The
  account (e-mail and password) keeps a copy of the person's data in the cloud, so it comes back after a reinstall or
  on another device.
- Y2 Synced: profile, custom exercises, routine folders, routines and their versions, programs, completed workouts and
  their revisions, coach suggestions, diet protocols and diet days. Not synced: the workout in progress, device
  settings (theme, coach server address, hidden tips), coach conversations and the cached plan.
- Y3 When a sync runs: at sign-in and app start, when the app returns to the foreground, 15 seconds after the last
  local change, and on demand ("Sync now" in Settings). Never during a workout; finishing one triggers a sync.
- Y4 Merge, per document: a change made on one side only is taken; when both sides changed the same document, this
  device's version wins.
- Y5 History is append-only. A completed workout is never overwritten by sync; edits travel as revisions and are
  applied only if they start from the copy this device has. When two devices edited the same workout, both revisions
  are kept in the cloud and the clash is counted; history is never silently rewritten.
- Y6 Deletions travel only when the person deleted something in the app (routine, folder, program, diet, imported
  history). They are sent before the rest of a sync, so deleting a routine and creating another in the same sync fits
  the plan's limit. An edit made on another device after the deletion wins and brings the routine back. A
  document that is merely missing on a device is never deleted in the cloud; it is restored from the cloud instead.
  Deleting rows directly in the database is not a deletion: the device pushes its copy back.
- Y7 A document the cloud refuses (malformed, or over a per-document size limit) is set aside and not offered again
  until it changes; the rest of the sync goes through. Settings shows how many items could not be synced and lets the
  person report them without their content.
- Y8 Each account has a storage quota (20 000 documents and 50 MB). Past it, the sync stops with a readable message
  and nothing is set aside, so everything is offered again on the next sync.
- Y9 A routine refused because of the plan's routine limit stays on the device, usable, and is marked "Not synced:
  Free plan limit"; it is offered again on every sync, so it goes up after an upgrade or once there is room
  (`pro.md` 2.2).
- Y10 A device belongs to one account. A device nobody owns (empty, or with data from no account) is bound to the
  account that signs in, and its data goes up automatically, merged with what the account already has (Y4); nothing is
  deleted. A device with another account's data does not sync until the person chooses to erase it and use this
  account (or signs out).
- Y11 Signing out always removes the account's data from the device: it first syncs and waits; if that sync fails,
  the person is warned that the latest changes are not backed up and can cancel or sign out anyway. Another account's
  data on the device (Y10) is not this account's and stays. Coach conversations always leave with the account. The
  account's other devices stay signed in.
- Y12 Account gate: someone signed out is stopped at app open by a full-screen gate that opens straight on the
  create-account form (with the switch to sign in); it never mentions payment. Two addresses open it on a chosen
  form, for the landing's buttons (#145): `/login` on sign in and `/signup` on create account; after signing in there,
  the app opens at its root, and someone already signed in who opens either address goes straight to the app. The
  address always names the form on screen: a gate that opens anywhere else moves to `/signup`, and switching between
  sign in and create account moves between `/login` and `/signup` (keeping `?from=`) without losing what was typed. An
  account created with `?from=landing` or `?from=instagram` keeps that word as its sign-up source in the account metadata (`landing.md`
  L22); signing in records nothing, and sign-up with Google records no source. It never appears during a workout: with one in progress it waits until the workout is finished or discarded. It is
  checked again on every return to the app. Without a connection: a device with no data shows "connect to create your
  account"; a device that already has data stays usable and is gated on the next open with a connection; a signed-in
  person is never gated.
- Y13 Forgotten password (#126): the sign-in form offers "Forgot your password?", which e-mails a link to choose a new
  password. The answer is the same whether or not the address has an account ("if it has an account, we sent a link"),
  so the form never reveals who uses the app; one link a minute per address. The link opens the PWA (also when asked
  from the phone app) on a screen that signs the person in and asks for the new password (8+ characters, typed twice);
  the account gate never covers that screen. An expired or already used link says so and offers a new one. The
  link's token is removed from the address bar as soon as it is read.
- Y14 The account e-mails (confirm sign-up, reset password, change e-mail and the other auth e-mails) are written in
  the language the person uses in Ascend: English when the profile is in English, Portuguese (Brazil) otherwise,
  including accounts that have not opened the app since this rule (#135). The language goes with the account at
  sign-up and follows every later change in the app.
- Y15 Deleting the account (#127): Settings → Account → "Delete account", or the web address `/delete-account` (the
  link the Play Store lists, for someone who already uninstalled the app; signed out, it asks to sign in first and the
  account gate never covers it). The person types the confirmation word (DELETE / EXCLUIR). The account and everything
  the cloud keeps for it go at once and for good: synced data, storage counter, coach usage and conversations in the
  mailbox, plan and billing rows, feedback messages (they carry the e-mail) and the person's place in feature flags.
  Anonymous usage and error reports (by install, never by account) stay. Then this device leaves the account as on a
  sign-out without the last sync (Y11): the account's data here is erased, coach conversations too; another account's
  data stays. If the server refuses or there is no connection, nothing is deleted anywhere. The account's other
  devices lose their session when it next renews; their local copy stays there until they sign out.
  [launch target] With paid billing live (PR-09), the screen warns that an active store or card subscription must be
  cancelled where it was bought.
- Y16 Continue with Google (#128): the sign-in / create-account form (account gate, Login, the deletion page) starts
  with "Continue with Google", above the e-mail form. It always shows Google's account chooser. On the web the page
  goes to Google and comes back to `/auth-callback`, through `ascendlift.app`, so Google's screen never names the
  database's address (#141); in the app the system browser opens and the app comes back by a
  deep link. The callback signs in and goes home; the account gate never covers it, and on the web the token leaves
  the address bar. Cancelled or refused: the callback says so and offers to go back to sign in. A Google address that
  already has a confirmed e-mail account enters that account (same data), it does not create another. A new account
  takes its name from Google (D71). Sign in with Apple is #139 (needed only for the App Store).
- Y17 Terms and privacy (#147): the create-account form (never the sign-in form) says under its button "By creating
  your account, you agree to the Terms of use and the Privacy policy", and Settings → Privacy lists both. Each opens
  the landing's page (`/termos`, `/privacidade`, `landing.md` L14) in the browser. The addresses live in one constant;
  until the landing is live on the domain (#154) it is empty and the app shows none of these links.
