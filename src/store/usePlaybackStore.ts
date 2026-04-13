import { create } from "zustand";

interface PlaybackStore {
  isPlaying: boolean;
  /** Epoch ms; `null` means "live mode" (active missions only). */
  playbackTime: number | null;
  playbackSpeed: number;
  missionStart: number;
  missionEnd: number;
  /** When true, the mission has ended — live mode is disabled. */
  isHistorical: boolean;

  play: () => void;
  pause: () => void;
  setPlaybackTime: (t: number) => void;
  setPlaybackSpeed: (s: number) => void;
  goLive: () => void;
  tick: (deltaMs: number) => void;
  /**
   * Called by TelemetryProvider once the cached trajectory is loaded.
   * For historical missions this locks the timeline to the data bounds
   * and prevents `playbackTime` from ever drifting to `null`.
   */
  setMissionBounds: (start: number, end: number, historical: boolean) => void;
}

const INITIAL_START = new Date("2026-04-01T22:35:12Z").getTime();
const INITIAL_END = new Date("2026-04-11T00:17:00Z").getTime();

export const usePlaybackStore = create<PlaybackStore>((set, get) => ({
  // Auto-start playback from mission start at 5000x
  isPlaying: true,
  playbackTime: INITIAL_START,
  playbackSpeed: 5000,
  missionStart: INITIAL_START,
  missionEnd: INITIAL_END,
  isHistorical: false,

  play: () => {
    const s = get();
    if (s.playbackTime === null) {
      set({ isPlaying: true, playbackTime: s.missionStart });
    } else if (s.playbackTime >= s.missionEnd) {
      // At end of historical data → restart from mission start.
      set({ isPlaying: true, playbackTime: s.missionStart });
    } else {
      set({ isPlaying: true });
    }
  },

  pause: () => set({ isPlaying: false }),

  setPlaybackTime: (t: number) => {
    const s = get();
    const clamped = Math.max(s.missionStart, Math.min(s.missionEnd, t));
    set({ playbackTime: clamped });
  },

  setPlaybackSpeed: (speed: number) => set({ playbackSpeed: speed }),

  goLive: () => {
    const s = get();
    if (s.isHistorical) {
      // No live mode for finished missions — jump to last frame and pause.
      set({ playbackTime: s.missionEnd, isPlaying: false });
    } else {
      set({ playbackTime: null, isPlaying: false });
    }
  },

  tick: (deltaMs: number) => {
    const s = get();
    if (!s.isPlaying || s.playbackTime === null) return;
    // Raw wall-clock delta, as in the original baseline.  When the main
    // thread hitches (GC, layout, React commit), the next frame sees a
    // larger delta and the simulation "catches up" — the eye reads this
    // as normal smooth motion, whereas a fixed-step policy would turn
    // the same hitch into a visible pause.  The true fix for periodic
    // stutter lives elsewhere (the 4Hz `history` mutation in the playback
    // loop used to cascade into expensive effects — now mitigated by
    // `setPlaybackState`); this keeps any remaining hitches imperceptible.
    const next = s.playbackTime + deltaMs * s.playbackSpeed;
    if (next >= s.missionEnd) {
      if (s.isHistorical) {
        // Freeze on the last frame — "MISSION COMPLETED".
        set({ playbackTime: s.missionEnd, isPlaying: false });
      } else {
        // Active mission caught up with wall clock → hand off to live.
        set({ playbackTime: null, isPlaying: false });
      }
    } else {
      set({ playbackTime: next });
    }
  },

  setMissionBounds: (start, end, historical) => {
    const s = get();
    const clamped =
      s.playbackTime === null
        ? historical
          ? start
          : null
        : Math.max(start, Math.min(end, s.playbackTime));
    set({
      missionStart: start,
      missionEnd: end,
      isHistorical: historical,
      playbackTime: clamped,
    });
  },
}));
