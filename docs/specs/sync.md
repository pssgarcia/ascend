# Accounts and sync: behavior rules

**Living spec.** It states the rules the app follows **today**. A PR that changes one of these behaviors updates this
file in the same PR. The reasons live in `docs/DECISIONS.md` (D21, D27, D29, D31, D53, D55, D88, D89, D92, D108);
how sync is built is in `docs/ARCHITECTURE.md` ("Storage and sync").

- Y1 The app is local-first: everything works without an account and without signal. Signing in (e-mail and
  password) keeps a copy of the person's data in the cloud, so it comes back after a reinstall or on another device.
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
- Y10 A device belongs to one account. An empty device is bound to the account that signs in. A device with data of
  another account, or with data from no account, does not sync until the person chooses to add that data to the
  account or erase it.
- Y11 Signing out asks whether to keep the data on the device or remove it (remove is preselected on the web, keep on
  the phone). Removing first syncs and waits; if that sync fails, the person is warned that the latest changes are not
  backed up. Coach conversations always leave with the account. The account's other devices stay signed in.
