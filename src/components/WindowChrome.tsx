import { useEffect, useState } from "react";
import { currentMonitor, getCurrentWindow, PhysicalSize } from "@tauri-apps/api/window";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { Menu } from "@tauri-apps/api/menu";
import {
  VscChromeClose,
  VscChromeMaximize,
  VscChromeMinimize,
  VscChromeRestore,
} from "react-icons/vsc";

import { useAppStore } from "@/stores/store";

// Desktop-only window chrome for the frameless Tauri window:
// - minimize / fullscreen / close buttons, top-right, shown only on hover
// - drag anywhere on the background to move the window
// - double-click the background to toggle fullscreen; Esc leaves fullscreen
//
// - right-click anywhere: Always on top / Minimize / Fullscreen / Close
//   (always-on-top is remembered between launches)
//
// Rendered only when isDesktop(); web/Android never mount it.

const ALWAYS_ON_TOP_KEY = "desktop-always-on-top";

const loadAlwaysOnTop = () => localStorage.getItem(ALWAYS_ON_TOP_KEY) === "true";

// "Transparent": the window is see-through (faint background, faded content)
// in every state, and turns solid while the pointer is over it. The look lives
// in style.css under html.see-through. The window shadow deliberately stays
// on: on Windows, turning it off also removes the invisible frame border and
// the rounded corners, so the window visibly changes size and shape.
const SEE_THROUGH_KEY = "desktop-see-through";

const loadSeeThrough = () => localStorage.getItem(SEE_THROUGH_KEY) === "true";

const applySeeThrough = (on: boolean) => {
  document.documentElement.classList.toggle("see-through", on);
};

// Pointer travel before a press on the background becomes a window drag.
// Below this it stays a plain click, so clicking empty space still toggles the
// progress bar (useClickOutside) instead of being swallowed by the drag.
const DRAG_THRESHOLD_PX = 4;

// How long after the window regains focus a background click still counts as
// "the click that focused it" and is ignored.
const FOCUS_CLICK_WINDOW_MS = 500;

// How long the mouse must sit still during a session before the cursor hides.
// Deliberately long: the cursor should simply be gone by the time you've
// settled into the sit, not visibly vanish while you're still looking. Set to
// a little after the opening gong fades out (~22s), so if you press play and
// leave the mouse, it goes once the gong has finished.
const CURSOR_IDLE_MS = 25000;

// Enter or leave fullscreen. Every way in or out (button, menu, double-click,
// Esc) goes through here.
//
// A window that covers the whole monitor is treated by Windows as fullscreen,
// and then an auto-hidden taskbar no longer appears when the mouse reaches
// the bottom edge (other apps, e.g. VS Code, still allow it). So once in
// fullscreen the window is made 1 physical pixel shorter: the screen's last
// row stays uncovered, which is where the taskbar watches for the mouse. A
// 1px strip at the bottom is not noticeable.
//
// Tauri applies its own full-size resize slightly after setFullscreen returns,
// and that would undo the shrink, so wait until the window has reached the
// full monitor size before shrinking it.
const setFullscreen = async (on: boolean) => {
  const win = getCurrentWindow();
  await win.setFullscreen(on);
  if (!on) return;
  const monitor = await currentMonitor();
  if (!monitor) return;
  const { width, height } = monitor.size;
  for (let i = 0; i < 20; i++) {
    if ((await win.outerSize()).height >= height) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  await win.setSize(new PhysicalSize(width, height - 1));
};

const isInteractive = (target: EventTarget | null) =>
  target instanceof Element &&
  target.closest("button, a, input, select, textarea, [role='button']") !== null;

export function WindowChrome() {
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Track fullscreen state (it can change via double-click, Esc or the button).
  useEffect(() => {
    const win = getCurrentWindow();
    const sync = () => win.isFullscreen().then(setIsFullscreen);
    sync();
    const unlisten = win.onResized(sync);
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  // Restore remembered window options at launch, then reveal the window.
  //
  // The window starts hidden with a dark background (tauri.conf.json) so it
  // never flashes the webview's default white: it appears only once the app
  // has rendered. The dark background then goes back to transparent, because
  // the page paints its own background and Transparent mode needs to see
  // through the window. If this never runs, lib.rs shows the window anyway.
  useEffect(() => {
    document.documentElement.classList.add("desktop");
    if (loadAlwaysOnTop()) getCurrentWindow().setAlwaysOnTop(true);
    if (loadSeeThrough()) applySeeThrough(true);
    const win = getCurrentWebviewWindow();
    win
      .show()
      .then(() => win.setBackgroundColor([0, 0, 0, 0]))
      .catch(() => {});
  }, []);

  // Right-click menu. Replaces the webview's default menu (Reload, Inspect…)
  // everywhere in the window. Built fresh each time so the checkmarks reflect
  // the current state.
  //
  // On Windows the left-click that dismisses the menu also reaches the page.
  // On the background that click would toggle the progress bar, so while the
  // menu is open the next background click is swallowed. A click on a button
  // (e.g. play, to stop the session) still goes through. Picking a menu item,
  // Esc, or the window losing focus clears the flag so no later click is lost.
  //
  // The click that brings the window back from the background is treated the
  // same way: it's for focusing, not toggling. Focus can also return without a
  // click (Alt+Tab, taskbar), so that flag only lives briefly — the focusing
  // click lands within milliseconds; a deliberate click later is unaffected.
  useEffect(() => {
    const win = getCurrentWindow();
    let swallowNextBackgroundClick = false;
    let focusTimer: ReturnType<typeof setTimeout> | undefined;
    const clear = () => {
      swallowNextBackgroundClick = false;
      clearTimeout(focusTimer);
    };
    const onFocus = () => {
      clear();
      swallowNextBackgroundClick = true;
      focusTimer = setTimeout(clear, FOCUS_CLICK_WINDOW_MS);
    };
    const withClear = (fn: () => unknown) => () => {
      clear();
      fn();
    };

    // Capture phase on window runs before useClickOutside's document listener.
    const onClickCapture = (e: MouseEvent) => {
      if (!swallowNextBackgroundClick) return;
      clear();
      if (!isInteractive(e.target)) {
        e.stopPropagation();
        e.preventDefault();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") clear();
    };

    // In Transparent mode the window shows its see-through state while the
    // menu is open (the menu takes the mouse, so the page loses :hover). That's
    // deliberate: the menu is where Transparent is toggled, so it shows the
    // real state rather than being forced solid.
    const onContextMenu = async (e: MouseEvent) => {
      e.preventDefault();
      swallowNextBackgroundClick = true;
      const alwaysOnTop = loadAlwaysOnTop();
      const seeThrough = loadSeeThrough();
      const fullscreen = await win.isFullscreen();
      const menu = await Menu.new({
        items: [
          {
            text: "Always on top",
            checked: alwaysOnTop,
            action: withClear(() => {
              localStorage.setItem(ALWAYS_ON_TOP_KEY, String(!alwaysOnTop));
              win.setAlwaysOnTop(!alwaysOnTop);
            }),
          },
          {
            text: "Transparent",
            checked: seeThrough,
            action: withClear(() => {
              localStorage.setItem(SEE_THROUGH_KEY, String(!seeThrough));
              applySeeThrough(!seeThrough);
            }),
          },
          { item: "Separator" },
          { text: "Minimize", action: withClear(() => win.minimize()) },
          {
            text: "Fullscreen",
            checked: fullscreen,
            action: withClear(() => setFullscreen(!fullscreen)),
          },
          { item: "Separator" },
          { text: "Close", action: withClear(() => win.close()) },
        ],
      });
      await menu.popup();
    };

    document.addEventListener("contextmenu", onContextMenu);
    window.addEventListener("click", onClickCapture, true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", clear);
    window.addEventListener("focus", onFocus);
    return () => {
      clear();
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("click", onClickCapture, true);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", clear);
    };
  }, []);

  // Drag-to-move, double-click fullscreen, Esc to exit fullscreen.
  useEffect(() => {
    const win = getCurrentWindow();
    let pressAt: { x: number; y: number } | null = null;

    const toggleFullscreen = async () => {
      await setFullscreen(!(await win.isFullscreen()));
    };

    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0 || isInteractive(e.target)) return;
      if (e.detail === 2) {
        pressAt = null;
        toggleFullscreen();
        return;
      }
      pressAt = { x: e.clientX, y: e.clientY };
    };

    const onMouseMove = async (e: MouseEvent) => {
      if (!pressAt || (e.buttons & 1) === 0) {
        pressAt = null;
        return;
      }
      const moved = Math.hypot(e.clientX - pressAt.x, e.clientY - pressAt.y);
      if (moved < DRAG_THRESHOLD_PX) return;
      pressAt = null;
      if (await win.isFullscreen()) return; // a fullscreen window doesn't move
      win.startDragging();
    };

    const onMouseUp = () => {
      pressAt = null;
    };

    const onKeyDown = async (e: KeyboardEvent) => {
      if (e.key === "Escape" && (await win.isFullscreen())) {
        setFullscreen(false);
      }
    };

    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  // Hide an idle cursor during a session. While a session runs, the cursor
  // hides after CURSOR_IDLE_MS without mouse movement, and any movement brings
  // it back. The hiding is CSS on this page, so it only applies while the
  // cursor is over the window: anywhere else Windows shows it as usual. When
  // the session ends (including the gong tail) it is always shown again.
  useEffect(() => {
    const root = document.documentElement;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last: { x: number; y: number } | null = null;

    const show = () => {
      clearTimeout(timer);
      root.classList.remove("cursor-idle");
    };
    const restart = () => {
      show();
      timer = setTimeout(() => root.classList.add("cursor-idle"), CURSOR_IDLE_MS);
    };

    // Count only real movement: the browser can send a mousemove without the
    // mouse having moved, which would otherwise keep the cursor showing.
    const onMouseMove = (e: MouseEvent) => {
      if (last && last.x === e.screenX && last.y === e.screenY) return;
      last = { x: e.screenX, y: e.screenY };
      if (useAppStore.getState().isPlaying) restart();
    };
    const onMouseDown = () => {
      if (useAppStore.getState().isPlaying) restart();
    };

    const apply = (playing: boolean) => (playing ? restart() : show());
    apply(useAppStore.getState().isPlaying);
    const unsubscribe = useAppStore.subscribe((s, prev) => {
      if (s.isPlaying !== prev.isPlaying) apply(s.isPlaying);
    });

    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mousedown", onMouseDown);
    return () => {
      unsubscribe();
      show();
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mousedown", onMouseDown);
    };
  }, []);

  const win = getCurrentWindow();

  return (
    // Keep control clicks from reaching useClickOutside's document listener,
    // which would otherwise toggle the progress bar mid-session.
    <div className="window-controls" onClick={(e) => e.stopPropagation()}>
      <button aria-label="Minimize" onClick={() => win.minimize()}>
        <VscChromeMinimize />
      </button>
      <button
        aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
        onClick={() => setFullscreen(!isFullscreen)}
      >
        {isFullscreen ? <VscChromeRestore /> : <VscChromeMaximize />}
      </button>
      <button aria-label="Close" onClick={() => win.close()}>
        <VscChromeClose />
      </button>
    </div>
  );
}
