import { useEffect, useRef } from "react";
import { usePlaybackStore } from "@/store/usePlaybackStore";

interface MissionTimerProps {
  launchDate: string;
}

function formatDuration(ms: number): string {
  const abs = Math.abs(ms);
  const days = Math.floor(abs / 86_400_000);
  const hours = Math.floor((abs % 86_400_000) / 3_600_000);
  const minutes = Math.floor((abs % 3_600_000) / 60_000);
  const seconds = Math.floor((abs % 60_000) / 1_000);

  const prefix = ms >= 0 ? "T+" : "T-";
  const dd = String(days).padStart(3, "0");
  const hh = String(hours).padStart(2, "0");
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");

  return `${prefix}${dd}:${hh}:${mm}:${ss}`;
}

export function MissionTimer({ launchDate }: MissionTimerProps) {
  const spanRef = useRef<HTMLSpanElement>(null);
  const lastTextRef = useRef("");

  useEffect(() => {
    const launch = new Date(launchDate).getTime();

    // Imperatively update the DOM text — no React state, no re-renders.
    // During playback the displayed time tracks the simulated epoch;
    // in live mode it tracks the wall clock.
    function updateDOM(epochMs: number) {
      const text = formatDuration(epochMs - launch);
      // Only touch the DOM when the string actually changes (1-second
      // resolution), so we avoid unnecessary layout work on 60fps frames.
      if (text !== lastTextRef.current) {
        lastTextRef.current = text;
        if (spanRef.current) spanRef.current.textContent = text;
      }
    }

    // Seed initial value
    const { playbackTime } = usePlaybackStore.getState();
    updateDOM(playbackTime ?? Date.now());

    // Subscribe to playback store — fires on every tick (~60fps during
    // playback), but updateDOM short-circuits unless the second changes.
    const unsub = usePlaybackStore.subscribe((state, prev) => {
      if (state.playbackTime !== prev.playbackTime) {
        updateDOM(state.playbackTime ?? Date.now());
      }
    });

    // For live mode (playbackTime === null), keep a 1-second interval
    // aligned to the wall-clock second boundary.
    let intervalId: ReturnType<typeof setInterval> | null = null;
    const timeoutId = setTimeout(() => {
      updateDOM(usePlaybackStore.getState().playbackTime ?? Date.now());
      intervalId = setInterval(() => {
        const pt = usePlaybackStore.getState().playbackTime;
        if (pt === null) updateDOM(Date.now());
      }, 1000);
    }, 1000 - (Date.now() % 1000));

    return () => {
      unsub();
      clearTimeout(timeoutId);
      if (intervalId !== null) clearInterval(intervalId);
    };
  }, [launchDate]);

  return (
    <span
      ref={spanRef}
      className="font-mono text-lg text-cyan tabular-nums tracking-tight"
    />
  );
}
