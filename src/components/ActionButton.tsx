import { useAppStore } from "@/stores/store";
import { Button } from "@mantine/core";
import { useEffect, useRef } from "react";
import { IoPlaySharp } from "react-icons/io5";
import { App as CapacitorApp } from "@capacitor/app";
import { useClickOutside } from "@/hooks/useClickOutside";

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
  };

  // Drive the playing UI (progress bar climbing to visualEndAt, then reset).
  // Shared by a fresh tap (playNative) and by restoring a session that was
  // running when the app was last backgrounded (restoreNativeSession).
  //
  // The target (startAt/visualEndAt) lives in refs so native gong-state events
  // can re-anchor it: if a call delays the gong, the bar holds (heldRef) until
  // native reports the real start time, then the loop resumes toward the new end.
  const startProgressLoop = (startAt: number, visualEndAt: number) => {
    startAtRef.current = startAt;
    visualEndAtRef.current = visualEndAt;
    heldRef.current = false;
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

  const playNative = async (minutes: number) => {
    const endAt = await scheduleGong(minutes);
    if (endAt === null) return;

    if (audioRef.current) {
      const audio = audioRef.current;
      // Restart the start chime from a clean state. resetPlaybackState() leaves
      // this element primed with start.wav buffered at position 0; re-assigning
      // the same src does not reliably rewind, so without an explicit reload a
      // few ms of the previously-buffered chime leak out before the new play.
      // load() runs the media element's reset algorithm (rewinds to 0, discards
      // the old buffered decode) deterministically, independent of seek timing.
      audio.pause();
      audio.src = `/audio/start.wav`;
      audio.load();
      audio.play().catch(() => {});
    }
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

    const startAt = (await getSessionStartAt()) ?? now;
    startProgressLoop(startAt, visualEndAt);
  };

  useEffect(() => {
    if (!isNative()) return;

    restoreNativeSession();

    const resumePromise = CapacitorApp.addListener("resume", () => {
      restoreNativeSession();
    });

    // Native fires these ONLY when a call delays the gong (the irregular path).
    // The normal gong plays exactly at endAt, which the web already tracks.
    const waitStartedPromise = GongAlarm.addListener("gongWaitStarted", () => {
      // Gong is waiting on a call; freeze the bar until we hear the real end.
      heldRef.current = true;
    });

    const waitEndedPromise = GongAlarm.addListener("gongWaitEnded", async (data) => {
      heldRef.current = false;
      if (data.startedAt > 0) {
        // Gong is finally playing — re-anchor the bar to its real start time.
        const gongDurationMs = await getGongDurationMs();
        visualEndAtRef.current = data.startedAt + gongDurationMs;
      } else {
        // The call outlasted the grace window; no gong. End the session.
        resetPlaybackState();
      }
    });

    return () => {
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
        .then(() => setIsPlaying(true))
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
