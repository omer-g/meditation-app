import { useCallback, useEffect, useRef } from "react";
import { useAppStore } from "@/stores/store";
import { isNative } from "@/utils/androidGong";
import { isDesktop, setDesktopKeepAwake } from "@/utils/desktop";

// Keep the screen awake for the duration of a web session.
//
// The browser web app plays a full-length audio track and relies on the tab
// staying foreground/unfrozen to reach the gong at the end. Newer, more
// aggressive OS/browser backgrounding freezes that tab when the screen turns
// off, cutting the session short. A screen wake lock asks the OS to keep the
// screen on, which keeps the tab foreground and the audio playing — the
// simplest server-free fix for the screen-off freeze.
//
// This is web-only. Native has its own out-of-process gong path and must not
// hold a wake lock (it deliberately lets the screen sleep).
//
// Desktop (Tauri) is different again: it keeps the *computer* awake for the
// session via a Windows power request and lets the screen turn off. Audio in
// the desktop app keeps playing with the screen off or the window hidden, so a
// screen lock would only keep the display on for nothing.
export function useWakeLock() {
  const lockRef = useRef<WakeLockSentinel | null>(null);

  const acquire = useCallback(async () => {
    if (isDesktop()) {
      setDesktopKeepAwake(true);
      return;
    }
    // Absent on older iOS (< 16.4): no-op, app behaves exactly as before.
    if (!("wakeLock" in navigator)) return;
    if (lockRef.current !== null) return; // already held
    try {
      lockRef.current = await navigator.wakeLock.request("screen");
      // The OS can drop the lock on its own (e.g. tab hidden). Clear our ref
      // when that happens so the visibility handler knows to re-acquire.
      lockRef.current.addEventListener("release", () => {
        lockRef.current = null;
      });
    } catch {
      // Denied, or the page wasn't visible/secure. Best-effort: skip silently.
      lockRef.current = null;
    }
  }, []);

  const release = useCallback(async () => {
    if (isDesktop()) {
      setDesktopKeepAwake(false);
      return;
    }
    const lock = lockRef.current;
    lockRef.current = null;
    try {
      await lock?.release();
    } catch {
      // Already released — nothing to do.
    }
  }, []);

  // The browser auto-releases the lock whenever the tab is hidden. When the
  // user returns to a still-running session, re-acquire so a glance at another
  // app doesn't silently drop the lock for the rest of the session.
  //
  // Native must never take a screen wake lock (it lets the screen sleep and
  // rings via an exact alarm). The play path already avoids acquire() on native,
  // but this visibility handler fires whenever isPlaying is true — which it is
  // during a native session too — so without this guard a stray visibility flip
  // would acquire the lock and pin the screen on for the whole native session.
  //
  // Desktop doesn't need this either: its power request isn't dropped when the
  // window is hidden or minimized.
  useEffect(() => {
    if (isNative() || isDesktop()) return;
    const onVisibilityChange = () => {
      if (
        document.visibilityState === "visible" &&
        useAppStore.getState().isPlaying
      ) {
        acquire();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [acquire]);

  return { acquire, release };
}
