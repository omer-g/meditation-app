import { Button } from "@mantine/core";
import { Preferences } from "@capacitor/preferences";
import { useAppStore } from "@/stores/store";
import { isDesktop } from "@/utils/desktop";

// Durations wrap into rows of up to three (5 10 20 / 30 45): one row of five
// was wider than the play button and read as a long strip on the phone.
// The desktop window is short (356px minimum) but the phone has height to
// spare, so desktop keeps one row of smaller square tiles instead (gap in
// style.css under html.desktop).
const ROW_SIZE = isDesktop() ? Infinity : 3;
const BUTTON_WIDTH = isDesktop() ? 36 : 52;

export const DurationSelect = () => {
  const durations = useAppStore((s) => s.durations);
  const duration = useAppStore((s) => s.duration);
  const setDuration = useAppStore((s) => s.setDuration);
  const isPlaying = useAppStore((s) => s.isPlaying);


  const handleDuration = (minutes: number) => {
    setDuration(minutes);
    Preferences.set({ key: "last-duration", value: minutes.toString() })
  }

  const rows: number[][] = [];
  for (let i = 0; i < durations.length; i += ROW_SIZE) {
    rows.push(durations.slice(i, i + ROW_SIZE));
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
    {rows.map((row) => (
      <div className="duration-row" key={row[0]}>
        {row.map((minutes) => (
          <Button
            key={minutes}
            variant={duration === minutes ? "filled" : "light"}
            // Equal widths keep the two rows aligned ("5" is otherwise narrower).
            w={BUTTON_WIDTH}
            px={0}
            onClick={() => handleDuration(minutes)}
            aria-label={`${minutes} minutes`}
          >
            {minutes}
          </Button>
        ))}
      </div>
    ))}
  </div>;
}