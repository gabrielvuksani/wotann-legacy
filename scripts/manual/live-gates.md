# Live Gates

These checks require Gabriel's machine, phone, or another human. Do not mark the related tasks done from unit tests alone.

## SESSION 30 B2 - THE DEVICE-DOGFOOD KIT (run in order; ~30-45 min)

The whole hook is built and the keyless pipelines are proven by `bun run dogfood:memory | intake | autonomy | research`. What is NOT proven is the same code on real hardware. The packaged Mac app on this machine is stale to everything shipped since ~June 10, so step 1 gates the rest. Run these in order; after each, paste the listed evidence back and the next session fixes whatever surfaces, then stops.

### 1. Packaged rebuild + one-time TCC re-grant (the unlock for everything below)

1. `cd apps/macos && bash package.sh` (builds the Rust bridge + bundles the current app).
2. Quit any old Wotann, install the freshly built `.app` from `apps/macos/dist`, and launch it.
3. When prompted, grant Accessibility, Automation, and Screen Recording. If not prompted, add them by hand in System Settings -> Privacy & Security.
4. Evidence to report: the app's health/permissions surface, plus `cu.permission { prompt: false }` -> `available:true, trusted:true`, and `cu.screen.permission` -> granted.

### 2. The three never-tapped native-UI sessions (S27/S28/S29 shipped, never touched on device)

Open the rebuilt Mac app and the phone app and actually tap through, watching for anything that looks wrong, laggy, or empty:
- S27/S28: the six-subpage Settings, the theme packs (Nightfall/Clay/Graphite/Moss) on both platforms, the Memory browse/search/forget screen, the capabilities "What Wotann can do" surface.
- S29: the iPhone access-repair cards (You/Account/Settings), Mission Control project-name wrapping, the conversation title/project/Mac fit, the closed-lid Settings guidance.
- Evidence to report: one screenshot per surface, and a one-line "felt right / felt off because X" for each.

### 3. One real Away-Mode turn (its chat engine has NEVER spoken to a live gateway)

1. Configure one portable provider (NVIDIA or OpenAI API key) in the app so its key syncs to the phone (AwayCredentialsStore auto-syncs after a connect handshake).
2. Make the Mac unreachable (quit the app / drop it off the network).
3. On the phone, with Away Mode on, send a chat turn (e.g. "what's on my plate tomorrow?") and then a Mac-needing ask (e.g. "open my notes").
4. Evidence to report: the away turn returns a real streamed reply (proves the phone SSE client reached the gateway), the Mac-needing ask is parked and badged, and on reconnect the parked item auto-runs on the Mac.

### 4. One real computer-use turn on a real app (current build)

Use the #46 dogfood below, but on the freshly-rebuilt app: ask Wotann to open TextEdit, write `Wotann CU smoke test`, then close without saving. Report the same #46 pass evidence (read-before-act, a successful native click/type/key, honest receipt).

### 5. The wake-beacon on a real sleeping Mac (#172 R3)

1. Ensure Stay-Available is on (AC power; a display or HDMI dummy plug if the lid is shut) and let the Mac sleep.
2. From the phone on the same network, trigger a reconnect (open the app) so WakeTouch fires its SYN at the daemon's Bonjour wake beacon.
3. Evidence to report: whether the Mac wakes and the phone reconnects (this one needs a real sleep proxy / network and is the least certain - report exactly what happens).

After all five: paste the evidence, the next session triages what broke, fixes it, re-proves with the relevant `dogfood:*` harness where possible, and stops.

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
