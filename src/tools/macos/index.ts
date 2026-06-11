import type { RegisteredTool } from "../types";
import { addReminder } from "./reminders";
import { addCalendarEvent } from "./calendar";
import { createNote } from "./notes";
import { draftEmail } from "./mail";
import {
  desktopRead,
  desktopScreenshot,
  desktopWaitFor,
  desktopCloseWindow,
  desktopClick,
  desktopClickPoint,
  desktopDoubleClickPoint,
  desktopRightClickPoint,
  desktopDragPoint,
  desktopType,
  desktopSetValue,
  desktopKey,
  desktopShortcut,
  desktopScroll,
} from "./computer-use";
import { desktopExecute } from "./desktop-execute";
import { desktopFocusWindow } from "./desktop-focus";
import { desktopContext, desktopListWindows } from "./desktop-windows";
import { desktopListControls } from "./desktop-controls";
import { clipboardRead, clipboardWrite, revealInFinder } from "./extras";
import { finderOpenSelection, finderSelection } from "./finder";
import { showNotification } from "./notifications";
import { musicControl } from "./music";
import { spotlightSearch } from "./spotlight";

/**
 * The native-app automation verbs - the next rung of deep computer-use (#46): the agent can put things
 * into the user's Reminders, Calendar, and Notes, and draft an email. Each drives the real app through
 * osascript and ALWAYS asks first (see access/level), so a permission level never silently lets the
 * agent write to your calendar.
 *
 * These are macOS-only (they shell out to /usr/bin/osascript), so they are offered ONLY on darwin. A
 * Windows/Linux daemon returns none, and the model never sees a tool it cannot run; the per-OS native
 * hands (the mirror of these) are a later platform task.
 */
export function macosTools(): readonly RegisteredTool[] {
  if (process.platform !== "darwin") return [];
  return [
    addReminder,
    addCalendarEvent,
    createNote,
    draftEmail,
    // Rung 3: operate any app's native UI through the Accessibility sidecar (read the screen, click,
    // type, press a key, scroll). Each asks first.
    desktopListWindows,
    desktopContext,
    desktopFocusWindow,
    desktopListControls,
    desktopRead,
    desktopScreenshot,
    desktopWaitFor,
    desktopCloseWindow,
    desktopClick,
    desktopClickPoint,
    desktopDoubleClickPoint,
    desktopRightClickPoint,
    desktopDragPoint,
    desktopType,
    desktopSetValue,
    desktopKey,
    desktopShortcut,
    desktopScroll,
    desktopExecute,
    // Rung-1 conveniences: clipboard read/write (ask first) and reveal-in-Finder (safe).
    clipboardRead,
    clipboardWrite,
    revealInFinder,
    finderSelection,
    finderOpenSelection,
    spotlightSearch,
    showNotification,
    musicControl,
  ];
}
