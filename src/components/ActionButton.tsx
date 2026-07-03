import { useAppStore } from "@/stores/store";
import { Button } from "@mantine/core";
import { useRef } from "react";
import { IoPlaySharp } from "react-icons/io5";
import { useClickOutside } from "@/hooks/useClickOutside";

import {
  MAX_PAUSE_MS,
  markPauseNow,
  clearPauseMark,
  markSessionEnded,
} from "@/utils/session";
import { isNative, scheduleGong, cancelGong, getGongDurationMs } from "@/utils/androidGong";

const PROGRESS_TICK_MS = 250;

export const ActionButton = () => {
  const duration = useAppStore((s) => s.duration);
  const isPlaying = useAppStore((s) => s.isPlaying);
  const setIsPlaying = useAppStore((s) => s.setIsPlaying);
  const setProgress = useAppStore((s) => s.setProgress);
  const toggleShowProgress = useAppStore((s) => s.toggleShowProgress);
  const durationHydrated = useAppStore((s) => s.durationHydrated);

  const audioRef = useRef<HTMLAudioElement | null>(null);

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

  const playNative = async (minutes: number) => {
    const startAt = Date.now();
    const endAt = await scheduleGong(minutes);
    if (endAt === null) return;

    if (audioRef.current) {
      audioRef.current.src = `/audio/start.wav`;
      audioRef.current.play().catch(() => {});
    }
    setIsPlaying(true);

    const gongDurationMs = await getGongDurationMs();
    const visualEndAt = endAt + gongDurationMs;

    // Note: we intentionally do NOT call markSessionEnded() here. On native the
    // gong keeps playing for the full gong tail after `endAt`, so a "session
    // ended" marker set at `endAt` would make resetSessionIfStale() cancel the
    // gong the moment the app resumes mid-playback (e.g. tapping the lock-screen
    // notification). Native staleness is covered by isGongFullyFinished(), which
    // uses the full `endAt + gongDurationMs` span. The marker is web-only.
    const intervalId = setInterval(() => {
      const now = Date.now();
      if (now >= visualEndAt) {
        resetPlaybackState();
        return;
      }
      setProgress(Math.min(((now - startAt) / (visualEndAt - startAt)) * 100, 100));
    }, PROGRESS_TICK_MS);
    useAppStore.getState().startProgressInterval(intervalId);
  };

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
