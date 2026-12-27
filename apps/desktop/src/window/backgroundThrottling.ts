import type * as Electron from "electron";

import { WINDOW_HIDDEN_STATE_CHANNEL } from "../ipc/channels.ts";

const updates = new WeakMap<Electron.WebContents, () => void>();
const holds = new WeakMap<Electron.WebContents, Set<string>>();
const toldHidden = new WeakSet<Electron.WebContents>();

/** Reading the state of a crashed page's frame throws. */
const pageVisibility = ({ mainFrame }: Electron.WebContents) =>
  mainFrame.isDestroyed() ? undefined : mainFrame.visibilityState;

/**
 * Keeps a hidden page running while `reason` needs it. Chromium has one throttling switch per
 * page, so each feature holds it by name and throttling returns when the last hold is released.
 */
export function holdBackgroundThrottlingOff(
  contents: Electron.WebContents,
  reason: "frame-capture" | "thread-popouts",
  held: boolean,
): void {
  const reasons = holds.get(contents) ?? new Set<string>();
  holds.set(contents, reasons);
  if (held) reasons.add(reason);
  else reasons.delete(reason);
  const throttled = reasons.size === 0;
  // An unthrottled page reads as visible, so a hidden one is told first that nobody came back.
  if (!throttled && pageVisibility(contents) === "hidden") {
    toldHidden.add(contents);
    contents.send(WINDOW_HIDDEN_STATE_CHANNEL, true);
  }
  contents.setBackgroundThrottling(throttled);
  // Still visible once throttled: the window came into view during the hold.
  if (throttled && toldHidden.delete(contents) && pageVisibility(contents) === "visible") {
    contents.send(WINDOW_HIDDEN_STATE_CHANNEL, false);
  }
  updates.get(contents)?.();
}

// KWin can keep a covered Wayland window "visible" to Chromium. Suppress painting
// without unmounting the app, changing layout or suspending its IPC and sockets.
const coveredStyle = `
  :root { --theme-background-image: none !important; }
  body { opacity: 0 !important; }
  *, *::before, *::after { animation-play-state: paused !important; }
`;

export function trackWindowCoverage(
  window: Electron.BrowserWindow,
  watch: (report: (covered: boolean) => void) => () => void,
) {
  const contents = window.webContents;
  let covered = false;
  let pending: Promise<string> | undefined;
  const update = () => {
    if (contents.isDestroyed()) return;
    if (covered && !window.isFocused() && !holds.get(contents)?.size) {
      if (pending) return;
      const insertion = contents.insertCSS(coveredStyle);
      pending = insertion;
      void insertion.catch(() => {
        if (pending === insertion) pending = undefined;
      });
    } else if (pending) {
      const insertion = pending;
      pending = undefined;
      void insertion
        .then((key) => {
          if (!contents.isDestroyed()) return contents.removeInsertedCSS(key);
        })
        .catch(() => undefined);
    }
  };
  updates.set(contents, update);
  const stop = watch((value) => {
    covered = value;
    update();
  });
  window.on("focus", () => {
    covered = false;
    update();
  });
  window.on("blur", update);
  // A committed navigation discards the previous document’s inserted styles.
  contents.on("did-navigate", () => {
    pending = undefined;
    update();
  });
  window.once("closed", () => {
    updates.delete(contents);
    stop();
  });
}
