# Live Gates

These checks require Gabriel's machine, phone, or another human. Do not mark the related tasks done from unit tests alone.

## #46 Deep Desktop Computer-Use Dogfood

Goal: prove the rung-3 `desktop_*` tools can read and act in a real Mac app with user consent.

Setup:

1. Build the Mac helper: `cd apps/macos && swift build`
2. Start a fresh daemon/app build so `AGENT_CU_BIN` points at the current `wotann-cu`.
3. In the app, grant Accessibility when prompted, or verify `cu.permission { prompt: false }` returns `available: true, trusted: true`.

Dogfood task:

Ask Wotann to open TextEdit, create a short note that says `Wotann CU smoke test`, then close the document without saving.

Pass evidence:

- The session log contains `desktop_read` before each screen action.
- The session log contains at least one successful `desktop_click`, `desktop_type`, and `desktop_key` or equivalent native action.
- The Work Stage receives `stage` frames for desktop perception and action.
- No ambiguous click is guessed; ambiguous matches stop and ask for a more specific target.
- The final answer is honest about every action that failed or was denied.

## #131 iPhone Device Redeploy

Goal: prove Gabriel's phone is running the current iOS build, not a stale app.

Setup:

1. Open `apps/ios/Wotann.xcodeproj` in Xcode.
2. Product -> Clean Build Folder.
3. Delete Wotann from the iPhone.
4. Select Gabriel's device and Run.

Pass evidence:

- The phone shows the current Live Desk home, current theme, Canvas, capabilities surface, console composer, and new-project gateway.
- Pairing reaches the Mac bridge using the current stable node id.
- A turn sent from the phone streams live frames and a final `done` event.
- Repeat once over cellular or an off-LAN network before calling remote connectivity proven.

## #59 Concierge Validation

Goal: learn whether a non-technical user will let Wotann act on their machine.

Run with 3 users before broadening scope:

1. One scheduling task: create a reminder or calendar event.
2. One browser task: find specific information and summarize it.
3. One desktop task: operate a real app with the user watching.

Record:

- Did they understand the consent prompt without developer explanation?
- Did they approve, deny, or take over?
- Where did they get nervous?
- Did they trust the final receipt?
- Would they use it again tomorrow for the same task?

Pass threshold for v1 confidence:

- At least 2 of 3 users approve a low-risk write after reading the consent prompt.
- At least 2 of 3 users can explain what Wotann did from the activity/receipt surface.
- No user is surprised by an action that crossed apps, browser sites, files, or desktop control.
