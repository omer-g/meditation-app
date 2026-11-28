import { Button } from "@mantine/core";
import { Preferences } from "@capacitor/preferences";
import { useAppStore } from "@/stores/store";
import { isDesktop } from "@/utils/desktop";

// The desktop window is narrow (320px minimum), so its tiles are smaller
// squares with tighter gaps (html.desktop .duration in style.css).
const BUTTON_WIDTH = isDesktop() ? 36 : 44;

export const DurationSelect = () => {
  const durations = useAppStore((s) => s.durations);
  const duration = useAppStore((s) => s.duration);
  const setDuration = useAppStore((s) => s.setDuration);
  const isPlaying = useAppStore((s) => s.isPlaying);


  const handleDuration = (minutes: number) => {
    setDuration(minutes);
    Preferences.set({ key: "last-duration", value: minutes.toString() })
  }

  // Opacity gives the fade, but a transparent element is still clickable, so a
  // stray click mid-session silently changed the saved duration. visibility
  // takes the hidden buttons out of play (no clicks, cursor or focus) while
  // keeping their space so the play button never moves. The 1s transition on
  // .duration (style.css) flips visibility at the end of a fade-out and at the
  // start of a fade-in, so the fade itself is unchanged.
  return <div className="duration" style={{
    opacity: isPlaying ? 0 : 1,
    visibility: isPlaying ? "hidden" : "visible",
  }}>
    {durations.map((minutes) => (
      <Button
        key={minutes}
        variant={duration === minutes ? "filled" : "light"}
        // Equal, narrower buttons: with 45 added, content-sized buttons made
        // the row a long strip (about 300px). 44px + 8px gaps keeps it near
        // the old four-button width while staying easy to tap.
        w={BUTTON_WIDTH}
        px={0}
        onClick={() => handleDuration(minutes)}
        aria-label={`${minutes} minutes`}
      >
        {minutes}
      </Button>
    ))}
  </div>;
}