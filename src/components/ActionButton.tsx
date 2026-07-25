import { useAppStore } from "@/stores/store";
import { Button } from "@mantine/core";
import { useEffect, useRef } from "react";
import { IoPlaySharp } from "react-icons/io5";
import { App as CapacitorApp } from "@capacitor/app";
import { useClickOutside } from "@/hooks/useClickOutside";
import { useWakeLock } from "@/hooks/useWakeLock";

import {
  MAX_PAUSE_MS,
  markPauseNow,
  clearPauseMark,
  markSessionEnded,
} from "@/utils/session";
import {
  isNative,
  scheduleGong,
  cancelGong,
  getGongDurationMs,
  getSessionStartAt,
  getSessionEndAt,
  isSessionScheduled,
  clearSession,
  resetSessionIfStale,
} from "@/utils/androidGong";
import { GongAlarm } from "@/utils/gongAlarmPlugin";

const PROGRESS_TICK_MS = 250;

export const ActionButton = () => {
  const duration = useAppStore((s) => s.duration);
  const isPlaying = useAppStore((s) => s.isPlaying);
  const setIsPlaying = useAppStore((s) => s.setIsPlaying);
  const setProgress = useAppStore((s) => s.setProgress);
  const toggleShowProgress = useAppStore((s) => s.toggleShowProgress);
  const durationHydrated = useAppStore((s) => s.durationHydrated);

  const audioRef = useRef<HTMLAudioElement | null>(null);

  // Web-only: keep the screen awake so a backgrounded/screen-off tab isn't
  // frozen mid-session. No-op on native (which never acquires a lock).
  const { acquire: acquireWakeLock, release: releaseWakeLock } = useWakeLock();

  // The progress loop reads these each tick so native gong-state events (a call
  // delaying the gong) can re-anchor the timeline or hold the bar mid-flight.
  const startAtRef = useRef(0);
  const visualEndAtRef = useRef(0);
  const heldRef = useRef(false);

  const resetPlaybackState = () => {
    const audio = audioRef.current;
    if (audio) {
      const prevSrc = audio.src;
      audio.removeAttribute("src");
      audio.load();
      audio.src = prevSrc;
      audio.load();
    }
    useAppStore.getState().resetSession();
    useAppStore.getState().stopPauseTimer();
  };

  const stopAudio = () => {
    resetPlaybackState();
    cancelGong();
    releaseWakeLock();
  };

  // Drive the playing UI (progress bar climbing to visualEndAt, then reset).
  // Shared by a fresh tap (playNative) and by restoring a session that was
  // running when the app was last backgrounded (restoreNativeSession).
  //
  // The target (startAt/visualEndAt) lives in refs so native gong-state events
  // can re-anchor it: if a call delays the gong, the bar holds (heldRef) until
  // native reports the real start time, then the loop resumes toward the new end.
  //
  // NB: do NOT reset heldRef here. If a call is already active when the user taps
  // play, native requests focus, gets DELAYED, and emits gongWaitStarted (setting
  // heldRef=true) BEFORE this runs — because playNative awaits scheduleGong first.
  // Clearing heldRef here would clobber that freeze and the bar would climb during
  // the call. Callers reset heldRef=false up front (before native can emit), so it
  // is already correct by the time we get here.
  const startProgressLoop = (startAt: number, visualEndAt: number) => {
    startAtRef.current = startAt;
    visualEndAtRef.current = visualEndAt;
    setIsPlaying(true);
    const intervalId = setInterval(() => {
      if (heldRef.current) return; // gong is waiting on a call; freeze the bar
      const now = Date.now();
      if (now >= visualEndAtRef.current) {
        resetPlaybackState();
        return;
      }
      const span = visualEndAtRef.current - startAtRef.current;
      setProgress(Math.min(((now - startAtRef.current) / span) * 100, 100));
    }, PROGRESS_TICK_MS);
    useAppStore.getState().startProgressInterval(intervalId);
  };

  // The WebView is frozen while the app is backgrounded, so the progress
  // interval stops ticking and the bar keeps showing wherever it stopped. On
  // return that stale value is on screen until the next tick (up to
  // PROGRESS_TICK_MS later), then slides to the real one. Recompute the moment
  // we're visible again, snapped, so only the current progress is ever shown.
  // Every path here must settle progressStale, or a bar hidden on the way to
  // the background would never come back.
  const syncProgressNow = () => {
    const state = useAppStore.getState();
    const span = visualEndAtRef.current - startAtRef.current;
    const now = Date.now();

    // Nothing to catch up on: not playing; deliberately frozen mid-call (the
    // held value IS the intended one); no loop running (fresh mount / probe
    // failed); or already past the visual end, where the interval's own tick
    // resets the session and hides the bar anyway. Just un-hide.
    if (
      !state.isPlaying ||
      heldRef.current ||
      span <= 0 ||
      now >= visualEndAtRef.current
    ) {
      state.setProgressStale(false);
      return;
    }

    state.setProgress(
      Math.min(((now - startAtRef.current) / span) * 100, 100),
      true,
    );
  };

  const playNative = async (minutes: number) => {
    // Clear any stale hold BEFORE scheduling: scheduleGong starts the native
    // session, which — if a call is already active — emits gongWaitStarted and
    // sets heldRef=true. Resetting here (not in startProgressLoop) means that
    // freeze survives, so the bar holds instead of climbing during the call.
    heldRef.current = false;
    const result = await scheduleGong(minutes);
    // No session starts unless the alarm was actually scheduled. "needs-permission"
    // means scheduleGong already opened the exact-alarm settings screen; the user
    // grants it there and the next play press retries. "not-native" can't reach
    // here (this path is native-gated at the call site). Either way: do nothing.
    if (result.status !== "scheduled") return;
    const endAt = result.endAt;

    // The opening gong now plays natively (through the same route-respecting,
    // call-interruptible focus path as the closing gong), so we no longer play
    // start.wav via <audio> here. If a call delays the opening gong, native
    // pushes the closing alarm + persisted end and emits the new endAt, which
    // the gongWaitEnded handler below folds into the progress bar.
    setIsPlaying(true);

    // Note: we intentionally do NOT call markSessionEnded() here. On native the
    // gong keeps playing for the full gong tail after `endAt`, so a "session
    // ended" marker set at `endAt` would make resetSessionIfStale() cancel the
    // gong the moment the app resumes mid-playback (e.g. tapping the lock-screen
    // notification). Native staleness is covered by isGongFullyFinished(), which
    // uses the full `endAt + gongDurationMs` span. The marker is web-only.
    try {
      const gongDurationMs = await getGongDurationMs();
      const startAt = (await getSessionStartAt()) ?? endAt - minutes * 60 * 1000;
      startProgressLoop(startAt, endAt + gongDurationMs);
    } catch {
      // Duration probe failed (near-impossible: the gong is a bundled resource).
      // The gong itself is already scheduled natively and will still ring; we
      // just skip the progress bar rather than leaving the UI stuck "playing".
      setIsPlaying(true);
    }
  };

  // If the app was killed by the OS mid-session (memory/Doze) and reopened,
  // the native alarm + service are still live but the JS state was reset to
  // idle. Rebuild the playing UI from the persisted session so the user sees
  // the running progress bar again instead of an idle play button. (A session
  // the user swiped away has its markers cleared natively, so nothing to
  // restore; a fully-finished session is handled by resetSessionIfStale.)
  const restoreNativeSession = async () => {
    if (!isNative()) return;
    if (useAppStore.getState().isPlaying) return;

    const endAt = await getSessionEndAt();
    if (endAt === null) return;

    const gongDurationMs = await getGongDurationMs();
    const visualEndAt = endAt + gongDurationMs;
    const now = Date.now();
    if (now >= visualEndAt) return;

    // Before endAt the alarm should still be registered. If it isn't, the app
    // was force-stopped (the OS drops alarms but not our persisted markers) —
    // the session is dead, so clear the stale markers instead of restoring a
    // progress bar for a gong that will never ring. Once past endAt the alarm
    // has legitimately fired, so we can't check it; restore optimistically.
    if (now < endAt && !(await isSessionScheduled())) {
      await clearSession();
      return;
    }

    // A restored session isn't mid-wait (the wait state is transient native
    // state, not persisted), so start the bar unheld. startProgressLoop no
    // longer resets this itself — see the note there.
    heldRef.current = false;
    const startAt = (await getSessionStartAt()) ?? now;
    startProgressLoop(startAt, visualEndAt);
  };

  useEffect(() => {
    if (!isNative()) return;

    // On cold mount App.tsx's hydrate() has already run resetSessionIfStale(),
    // so here we only restore. On resume nothing else runs the stale-check, so
    // this single listener does both — stale-reset FIRST, then restore — so a
    // dead session is cleared before restore reads its markers. (These were two
    // separate resume listeners, in App and here, that could race.)
    restoreNativeSession();

    const resumePromise = CapacitorApp.addListener("resume", async () => {
      // First thing, before any await: catch the bar up to the real elapsed
      // time. The stale-check and restore below only matter for a session that
      // is dead or was dropped from JS; a session that merely sat in the
      // background just needs its frozen bar refreshed.
      syncProgressNow();
      await resetSessionIfStale();
      await restoreNativeSession();
    });

    // "resume" travels over the Capacitor bridge; visibilitychange fires in the
    // WebView itself and lands first, which is why the hide side hangs off it
    // alone — to have any effect it must paint before the WebView freezes, so a
    // later signal would be useless. The show side is idempotent and runs from
    // both; whichever arrives first wins.
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        syncProgressNow();
      } else {
        // Leaving the foreground: the bar is about to freeze mid-climb. Hide it
        // now so the frame Android keeps (and composites again on the way back,
        // before any JS of ours runs) holds no stale value.
        useAppStore.getState().setProgressStale(true);
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    // Native fires these ONLY when a call delays the gong (the irregular path).
    // The normal gong plays exactly at endAt, which the web already tracks.
    const waitStartedPromise = GongAlarm.addListener("gongWaitStarted", () => {
      // Gong is waiting on a call; freeze the bar until we hear the real end.
      heldRef.current = true;
    });

    const waitEndedPromise = GongAlarm.addListener("gongWaitEnded", async (data) => {
      heldRef.current = false;
      if (data.endAt && data.endAt > 0) {
        // Opening gong resumed after a call. Native pushed the whole session end
        // to data.endAt; shift the bar's visual end to match (endAt + closing
        // gong tail). elapsed and total both grew by the same delay, so the bar
        // continues from where it froze — no jump.
        const gongDurationMs = await getGongDurationMs();
        visualEndAtRef.current = data.endAt + gongDurationMs;
      } else if (data.startedAt > 0) {
        // Closing gong is finally playing — re-anchor the bar to its real start.
        const gongDurationMs = await getGongDurationMs();
        visualEndAtRef.current = data.startedAt + gongDurationMs;
      } else {
        // The call outlasted the grace window; no gong. End the session.
        resetPlaybackState();
      }
    });

    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      resumePromise.then((l) => l.remove());
      waitStartedPromise.then((l) => l.remove());
      waitEndedPromise.then((l) => l.remove());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const playWeb = (minutes: number) => {
    if (audioRef.current) {
      audioRef.current.src = `/audio/timer-${minutes}-min.mp3`;
      audioRef.current.play()
        .then(() => {
          setIsPlaying(true);
          acquireWakeLock();
        })
        .catch(() => setIsPlaying(false));
    }
  };

  const handlePauseStart = () => {
    markPauseNow();
    useAppStore.getState().startPauseTimer(MAX_PAUSE_MS, () => {
      stopAudio();
    });
  };

  const handleResumeOrStart = () => {
    useAppStore.getState().stopPauseTimer();
    clearPauseMark();
  };

  const handleTimeUpdate = () => {
    const audio = audioRef.current;
    if (audio && isPlaying) {
      setProgress((audio.currentTime / audio.duration) * 100);
    }
  };

  const playButtonRef = useClickOutside<HTMLButtonElement>(() => {
    toggleShowProgress();
  }, isPlaying);

  return (
    <>
      <Button
        className="big-button"
        radius="xl"
        ref={playButtonRef}
        style={{
          visibility: durationHydrated ? "visible" : "hidden",
          width: 160,
          height: 160,
          padding: 0,
          display: "flex",
          borderRadius: "50%",
          alignItems: "center",
          justifyContent: "center",
        }}
        variant="filled"
        onClick={() => {
          if (!isPlaying) {
            if (isNative()) {
              playNative(duration);
            } else {
              playWeb(duration);
            }
          } else {
            stopAudio();
          }
        }}
        aria-label={isPlaying ? "Stop" : "Start"}
      >
        <span className={`play${isPlaying ? " hide" : ""}`}>
          <IoPlaySharp size={96} style={{ transform: "translateX(8px)" }} />
        </span>
      </Button>

      <audio
        ref={audioRef}
        onEnded={async () => {
          if (isNative()) return;
          await markSessionEnded();
          stopAudio();
        }}
        onPause={() => {
          if (isNative()) return;
          handlePauseStart();
        }}
        onPlay={() => {
          if (isNative()) return;
          handleResumeOrStart();
        }}
        onTimeUpdate={() => {
          if (isNative()) return;
          handleTimeUpdate();
        }}
      />
    </>
  );
};
