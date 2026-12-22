import { useCallback, useEffect, useRef } from "react";
import { usePlaybackStore } from "@/store/usePlaybackStore";
import { Play, Pause, Radio, CheckCircle2 } from "lucide-react";

const SPEED_OPTIONS = [100, 500, 1000, 5000] as const;

function formatShortDate(epoch: number): string {
  const d = new Date(epoch);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"] as const;

/** Manual UTC formatting — avoids the per-call overhead of toLocaleString
 *  which is significant at 60 calls/s from the imperative subscription. */
function formatPlaybackTime(epoch: number): string {
  const d = new Date(epoch);
  const mon = MONTHS[d.getUTCMonth()]!;
  const day = d.getUTCDate();
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  const ss = String(d.getUTCSeconds()).padStart(2, "0");
  return `${mon} ${day}, ${hh}:${mm}:${ss}`;
}

export function PlaybackTimeline() {
  // Low-frequency selectors — these only change on user actions or when
  // mission bounds are set, so React re-renders here are rare.
  const isPlaying = usePlaybackStore((s) => s.isPlaying);
  const playbackSpeed = usePlaybackStore((s) => s.playbackSpeed);
  const missionStart = usePlaybackStore((s) => s.missionStart);
  const missionEnd = usePlaybackStore((s) => s.missionEnd);
  const isHistorical = usePlaybackStore((s) => s.isHistorical);
  // Boolean-valued selectors: the selector function runs on every store
  // update, but React only re-renders on true↔false transitions.
  const isLive = usePlaybackStore((s) => s.playbackTime === null);
  const isAtEnd = usePlaybackStore(
    (s) => s.isHistorical && s.playbackTime !== null && s.playbackTime >= s.missionEnd,
  );

  // Refs for imperative DOM updates — we sync these on every
  // `playbackTime` change without going through React reconciliation.
  // This is the key to keeping the RAF playback loop frame-locked:
  // PlaybackTimeline no longer re-renders 60×/s during playback.
  const trackFillRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const timeDisplayRef = useRef<HTMLSpanElement>(null);

  // Subscribe to playbackTime imperatively and push updates straight to
  // the DOM. Re-runs only when mission bounds or live-mode flag change.
  useEffect(() => {
    let frameSkip = 0;

    const updateUI = (playbackTime: number | null, force?: boolean) => {
      // Throttle visual updates to ~15fps (every 4th store change).
      // The scrubber/thumb don't need 60fps — human perception of a
      // sliding position is fine at 15fps, and this halves the DOM
      // style writes per second.
      if (!force && ++frameSkip % 4 !== 0) return;

      const displayTime = playbackTime ?? Date.now();
      const endCap = isHistorical ? missionEnd : Math.min(missionEnd, Date.now());
      const range = endCap - missionStart;
      const progressPct =
        playbackTime === null
          ? 100
          : range > 0
            ? Math.min(100, Math.max(0, ((displayTime - missionStart) / range) * 100))
            : 0;

      if (trackFillRef.current) {
        trackFillRef.current.style.width = `${progressPct}%`;
      }
      if (thumbRef.current) {
        thumbRef.current.style.left = `calc(${progressPct}% - 4px)`;
      }
      if (inputRef.current) {
        inputRef.current.min = String(missionStart);
        inputRef.current.max = String(endCap);
        // Don't clobber the input while the user is actively scrubbing.
        if (document.activeElement !== inputRef.current) {
          inputRef.current.value = String(displayTime);
        }
      }
      if (timeDisplayRef.current) {
        timeDisplayRef.current.textContent =
          playbackTime === null ? "" : formatPlaybackTime(displayTime);
      }
    };

    // Initial sync on mount / after deps change.
    updateUI(usePlaybackStore.getState().playbackTime, true);

    // Subscribe to store changes and fire updateUI whenever
    // playbackTime moves. This bypasses React's render cycle entirely.
    const unsub = usePlaybackStore.subscribe((state, prev) => {
      if (state.playbackTime !== prev.playbackTime) {
        // Throttle only while playing: a scrub or the final frame is a single
        // change and must always show.
        updateUI(state.playbackTime, !state.isPlaying);
      }
    });

    return unsub;
  }, [missionStart, missionEnd, isHistorical, isLive]);

  const handlePlayPause = useCallback(() => {
    const s = usePlaybackStore.getState();
    if (s.isPlaying) s.pause();
    else s.play();
  }, []);

  const handleSpeedCycle = useCallback(() => {
    const s = usePlaybackStore.getState();
    const idx = SPEED_OPTIONS.indexOf(s.playbackSpeed as typeof SPEED_OPTIONS[number]);
    const next = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length]!;
    s.setPlaybackSpeed(next);
  }, []);

  const handleScrub = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    usePlaybackStore.getState().setPlaybackTime(Number(e.target.value));
  }, []);

  const handleGoLive = useCallback(() => {
    usePlaybackStore.getState().goLive();
  }, []);

  return (
    <div className="flex items-center gap-1.5 sm:gap-2 px-2 sm:px-4 py-2 sm:py-1.5 bg-space-surface/50 border-t border-space-border/30">
      {/* Play / Pause */}
      <button
        onClick={handlePlayPause}
        className="w-10 h-10 sm:w-6 sm:h-6 flex items-center justify-center bg-space-bg/60 border border-space-border hover:border-cyan/40 text-text-muted hover:text-cyan transition-colors rounded-sm cursor-pointer shrink-0"
        aria-label={isPlaying ? "Pause" : "Play"}
      >
        {isPlaying ? <Pause size={10} /> : <Play size={10} />}
      </button>

      {/* Speed selector */}
      <button
        onClick={handleSpeedCycle}
        className="px-2 sm:px-1.5 py-1.5 sm:py-0.5 text-[10px] sm:text-[8px] font-mono text-amber bg-space-bg/60 border border-space-border hover:border-amber/40 rounded-sm cursor-pointer shrink-0 min-w-[42px] text-center transition-colors min-h-[44px] sm:min-h-0"
        aria-label={`Playback speed: ${playbackSpeed}x`}
      >
        {playbackSpeed}x
      </button>

      {/* Start label */}
      <span className="text-[8px] font-mono text-text-muted/60 shrink-0 hidden sm:inline">
        {formatShortDate(missionStart)}
      </span>

      {/* Scrubber */}
      <div className="flex-1 relative h-4 flex items-center min-w-0">
        {/* Track background */}
        <div className="absolute inset-y-0 left-0 right-0 flex items-center">
          <div className="w-full h-[3px] bg-space-border/40 rounded-full overflow-hidden">
            <div
              ref={trackFillRef}
              className="h-full bg-cyan/60 transition-[width] duration-100"
              style={{ width: "0%" }}
            />
          </div>
        </div>
        <input
          ref={inputRef}
          type="range"
          defaultValue={missionStart}
          onChange={handleScrub}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
          aria-label="Playback timeline scrubber"
        />
        {/* Thumb indicator */}
        <div
          ref={thumbRef}
          className="absolute top-1/2 -translate-y-1/2 w-2 h-2 bg-cyan rounded-full pointer-events-none shadow-[0_0_4px_rgba(0,212,255,0.6)] z-[5]"
          style={{ left: "calc(0% - 4px)" }}
        />
      </div>

      {/* End label */}
      <span className="text-[8px] font-mono text-text-muted/60 shrink-0 hidden sm:inline">
        {formatShortDate(isHistorical ? missionEnd : Math.min(missionEnd, Date.now()))}
      </span>

      {/* Current time display */}
      {!isLive && (
        <span
          ref={timeDisplayRef}
          className="text-[8px] font-mono text-cyan/80 shrink-0 hidden md:inline min-w-[110px] text-right"
        />
      )}

      {/* LIVE button (active missions) / MISSION COMPLETED badge (historical) */}
      {isHistorical ? (
        <div
          className={`px-3 sm:px-2 py-2 sm:py-0.5 text-[10px] sm:text-[8px] font-mono uppercase tracking-wider rounded-sm shrink-0 flex items-center gap-1 border transition-colors min-h-[44px] sm:min-h-0 ${
            isAtEnd
              ? "text-amber bg-amber/10 border-amber/40 shadow-[0_0_6px_rgba(255,107,53,0.25)]"
              : "text-text-muted bg-space-bg/60 border-space-border/60"
          }`}
          aria-label="Mission completed"
          title="Mission ended — timeline is locked to the cached data bounds"
        >
          <CheckCircle2 size={9} />
          <span className="hidden sm:inline">Mission Completed</span>
          <span className="sm:hidden">Completed</span>
        </div>
      ) : (
        <button
          onClick={handleGoLive}
          className={`px-3 sm:px-2 py-2 sm:py-0.5 text-[10px] sm:text-[8px] font-mono uppercase tracking-wider rounded-sm cursor-pointer shrink-0 flex items-center gap-1 border transition-colors min-h-[44px] sm:min-h-0 ${
            isLive
              ? "text-green bg-green/10 border-green/30"
              : "text-text-muted bg-space-bg/60 border-space-border hover:border-green/40 hover:text-green"
          }`}
          aria-label="Go to live"
        >
          <Radio size={8} />
          Live
        </button>
      )}
    </div>
  );
}
