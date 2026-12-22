import { useEffect, useRef, useState, useCallback } from 'react';
import type { SpacecraftState } from '@/data/targets/types';
import type { TrajectoryData } from '@/data/adapters/horizons';
import { SceneCore } from './SceneCore';
import { RING_LABELS } from './objects/DistanceRings';
import { usePlaybackStore } from '@/store/usePlaybackStore';
import { useTelemetryStore } from '@/store/useTelemetryStore';
import { fetchMoonTrajectory, interpolateMoonPosition } from '@/data/adapters/moon-trajectory';
import { ZoomIn, ZoomOut, RotateCcw, Locate, Crosshair } from 'lucide-react';

/** Overlay labels: Earth first, then one per distance ring. */
const SCENE_LABELS = [{ text: "EARTH", color: "#556677" }, ...RING_LABELS];

export interface ThreeSceneProps {
  spacecraftState: SpacecraftState | null;
  history: SpacecraftState[];
  trajectory: TrajectoryData | null;
  showMoon: boolean;
  compressed: boolean;
  cameraPosition?: [number, number, number];
  /**
   * When false, the trajectory line is only ever drawn from the cached
   * `trajectory` prop. History-based rebuild is disabled — used for
   * historical missions where incremental live samples would otherwise
   * produce a sparse straight-line polygon.
   */
  allowHistoryFallback?: boolean;
}

/**
 * Cubic Hermite interpolation for position using position + velocity
 * at both endpoints. This produces physically smooth motion instead
 * of the jerky linear interpolation between 10-min data points.
 *
 * Hermite basis: h00(t)=2t³-3t²+1, h10(t)=t³-2t²+t, h01(t)=-2t³+3t², h11(t)=t³-t²
 */
function hermite(p0: number, v0: number, p1: number, v1: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * p0
       + (t3 - 2 * t2 + t) * v0
       + (-2 * t3 + 3 * t2) * p1
       + (t3 - t2) * v1;
}

function interpolateState(
  states: SpacecraftState[],
  epochMs: number,
): SpacecraftState | null {
  if (states.length === 0) return null;
  if (states.length === 1) return states[0]!;

  const first = states[0]!;
  const last = states[states.length - 1]!;
  if (epochMs <= first.timestamp.getTime()) return first;
  if (epochMs >= last.timestamp.getTime()) return last;

  // Binary search for the bracketing interval
  let lo = 0;
  let hi = states.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >>> 1;
    if (states[mid]!.timestamp.getTime() <= epochMs) lo = mid;
    else hi = mid;
  }

  const a = states[lo]!;
  const b = states[hi]!;
  const tA = a.timestamp.getTime();
  const tB = b.timestamp.getTime();
  const dt = (tB - tA) / 1000; // seconds between points
  const frac = dt > 0 ? (epochMs - tA) / (tB - tA) : 0;

  // Hermite interpolation for position using velocity tangents
  // Velocity is in km/s, dt is in seconds, so tangent = velocity * dt
  const posKm: [number, number, number] = [
    hermite(a.positionKm[0], a.velocityKmS[0] * dt, b.positionKm[0], b.velocityKmS[0] * dt, frac),
    hermite(a.positionKm[1], a.velocityKmS[1] * dt, b.positionKm[1], b.velocityKmS[1] * dt, frac),
    hermite(a.positionKm[2], a.velocityKmS[2] * dt, b.positionKm[2], b.velocityKmS[2] * dt, frac),
  ];

  // Linear interpolation for scalar values (smooth enough)
  const lerp = (x: number, y: number) => x + (y - x) * frac;
  const distEarth = Math.sqrt(posKm[0] ** 2 + posKm[1] ** 2 + posKm[2] ** 2);

  return {
    timestamp: new Date(epochMs),
    positionKm: posKm,
    velocityKmS: [
      lerp(a.velocityKmS[0], b.velocityKmS[0]),
      lerp(a.velocityKmS[1], b.velocityKmS[1]),
      lerp(a.velocityKmS[2], b.velocityKmS[2]),
    ],
    distanceFromEarthKm: distEarth,
    distanceFromMoonKm: lerp(a.distanceFromMoonKm, b.distanceFromMoonKm),
    speedKmS: lerp(a.speedKmS, b.speedKmS),
  };
}

function ThreeScene({
  spacecraftState,
  history,
  trajectory,
  showMoon,
  compressed,
  cameraPosition,
  allowHistoryFallback = true,
}: ThreeSceneProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const sceneCoreRef = useRef<SceneCore | null>(null);
  const labelRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const playbackFrameCount = useRef(0);
  const allPointsCacheRef = useRef<SpacecraftState[]>([]);
  const moonDataRef = useRef<{ t: number; p: [number, number, number] }[]>([]);

  // ---- Mount / unmount ----
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const core = new SceneCore(container);
    sceneCoreRef.current = core;

    return () => {
      core.dispose();
      sceneCoreRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Overlay labels ----
  // Positioned straight on the DOM each frame, bypassing React rendering.
  useEffect(() => {
    const core = sceneCoreRef.current;
    if (!core) return;

    const placeLabel = (index: number, x: number, y: number, z: number) => {
      const el = labelRefs.current[index];
      if (!el) return;
      const proj = core.projectToScreen(x, y, z);
      el.style.visibility = proj.visible ? "visible" : "hidden";
      el.style.transform = `translate(${proj.x.toFixed(1)}px, ${proj.y.toFixed(1)}px) translate(-50%, -100%)`;
    };

    const updateLabels = () => {
      placeLabel(0, 0, 8, 0);
      core.getDistanceRingLabels().forEach((l, i) => placeLabel(i + 1, l.x, l.y, l.z));
    };

    core.registerFrameCallback(updateLabels);
    return () => core.unregisterFrameCallback(updateLabels);
  }, []);

  // ---- Camera position ----
  useEffect(() => {
    if (sceneCoreRef.current && cameraPosition) {
      sceneCoreRef.current.setCameraPosition(cameraPosition);
    }
  }, [cameraPosition]);

  // ---- Compressed scale ----
  useEffect(() => {
    sceneCoreRef.current?.setCompressed(compressed);
  }, [compressed]);

  // ---- Moon visibility ----
  useEffect(() => {
    sceneCoreRef.current?.setShowMoon(showMoon);
  }, [showMoon]);

  // ---- Spacecraft position (in live mode, interpolate from trajectory for visual consistency) ----
  useEffect(() => {
    const core = sceneCoreRef.current;
    if (!core) return;

    const { playbackTime } = usePlaybackStore.getState();
    // Only update from live data when in LIVE mode (not playback)
    if (playbackTime !== null) return; // playback loop handles this

    if (trajectory) {
      // Interpolate from trajectory for visual alignment with the path
      const allPoints = [...trajectory.past, ...trajectory.future];
      if (allPoints.length >= 2) {
        const interpolated = interpolateState(allPoints, Date.now());
        if (interpolated) {
          core.updateSpacecraft(interpolated);
          return;
        }
      }
    }

    // Fallback: use live AROW data directly
    if (spacecraftState) {
      core.updateSpacecraft(spacecraftState);
    }
  }, [spacecraftState, trajectory]);

  // ---- Full mission trajectory ----
  useEffect(() => {
    if (sceneCoreRef.current && trajectory) {
      sceneCoreRef.current.updateFullTrajectory(trajectory.past, trajectory.future);
    } else if (sceneCoreRef.current && allowHistoryFallback && history.length >= 5) {
      // Only used by active targets without a cached trajectory (ISS, etc.).
      // Historical missions skip this path to avoid the sparse-polygon glitch.
      sceneCoreRef.current.updateTrajectory(history);
    }
  }, [trajectory, history, allowHistoryFallback]);

  // ---- Load real Moon trajectory from Horizons data ----
  useEffect(() => {
    fetchMoonTrajectory().then((data) => {
      moonDataRef.current = data;
      // Set distance rings plane from first and mid Moon positions
      const core = sceneCoreRef.current;
      if (core && data.length >= 10) {
        const first = data[0]!.p;
        const mid = data[Math.floor(data.length / 2)]!.p;
        core.setDistanceRingsPlane(first, mid);
      }
    });
  }, []);

  // ---- Cache allPoints for playback loop (avoid re-spreading every frame) ----
  useEffect(() => {
    allPointsCacheRef.current = trajectory
      ? [...trajectory.past, ...trajectory.future]
      : history;
  }, [trajectory, history]);

  // ---- Playback RAF loop ----
  const playbackRafRef = useRef<number | null>(null);
  const lastPlaybackFrameRef = useRef<number>(0);

  // Pre-allocated Date reused every frame to cut GC pressure.
  // The playback loop creates ~180 short-lived objects/s; reducing that
  // by 3-4 Date allocs/frame keeps V8's young-gen GC from firing as often.
  const reusableDateRef = useRef(new Date());

  useEffect(() => {
    function playbackLoop(now: number) {
      const delta = lastPlaybackFrameRef.current ? now - lastPlaybackFrameRef.current : 16;
      lastPlaybackFrameRef.current = now;

      const store = usePlaybackStore.getState();
      if (store.isPlaying) {
        store.tick(delta);
      }

      const { playbackTime } = usePlaybackStore.getState();
      const core = sceneCoreRef.current;
      const isPlayback = playbackTime !== null;

      if (core) {
        // Tell SceneCore not to update moon/sun with real time when we control it
        core.setExternalTimeControl(isPlayback);

        const t = playbackTime ?? Date.now();
        const allPoints = allPointsCacheRef.current;

        playbackFrameCount.current++;

        if (allPoints.length >= 2) {
          const interpolated = interpolateState(allPoints, t);
          if (interpolated) {
            core.updateSpacecraft(interpolated);
            // Sidebar telemetry throttled to ~4Hz.  IMPORTANT: use
            // setPlaybackState, NOT setState — the latter also mutates
            // the `history` array, which in turn triggers a cascade of
            // expensive effects downstream (trajectory BufferGeometry
            // rebuild, playback RAF teardown/restart, allPoints cache
            // re-spread) four times per second.  See useTelemetryStore.
            // Skipped when the epoch hasn't moved (paused / mission ended).
            if (isPlayback && playbackFrameCount.current % 15 === 0) {
              const telemetry = useTelemetryStore.getState();
              if (telemetry.state?.timestamp.getTime() !== interpolated.timestamp.getTime()) {
                telemetry.setPlaybackState(interpolated);
              }
            }
          }
        }

        // Reuse a single Date object for scene time updates to avoid
        // allocating 3-4 Dates per frame (Moon, Earth, Sun).
        const epoch = reusableDateRef.current;
        epoch.setTime(t);

        // Moon: use real Horizons data if available, fallback to analytical
        const moonData = moonDataRef.current;
        if (moonData.length > 0) {
          const moonPos = interpolateMoonPosition(moonData, t);
          if (moonPos) {
            core.updateMoonPositionKm(moonPos);
          }
        } else if (isPlayback) {
          core.updateMoonTime(epoch);
        }

        // Earth: when in playback, rotate to the simulated epoch every frame
        // so the planet visually tracks the scrubber/playback speed.
        if (isPlayback) {
          core.updateEarthTime(epoch);
        }

        // Sun: only during playback, every 30 frames
        if (isPlayback && playbackFrameCount.current % 30 === 0) {
          core.updateSunTime(epoch);
        }
      }

      playbackRafRef.current = requestAnimationFrame(playbackLoop);
    }

    // Only start the loop — it checks isPlaying and playbackTime internally
    lastPlaybackFrameRef.current = 0;
    playbackRafRef.current = requestAnimationFrame(playbackLoop);

    return () => {
      if (playbackRafRef.current !== null) {
        cancelAnimationFrame(playbackRafRef.current);
        playbackRafRef.current = null;
      }
    };
  }, [trajectory, history]);

  // ---- Tracking state ----
  const [isTracking, setIsTracking] = useState(false);

  const handleToggleTracking = useCallback(() => {
    const core = sceneCoreRef.current;
    if (!core) return;
    const next = !core.isTracking();
    core.setTracking(next);
    setIsTracking(next);
  }, []);

  // ---- Zoom controls ----
  const handleZoomIn = useCallback(() => sceneCoreRef.current?.zoomIn(), []);
  const handleZoomOut = useCallback(() => sceneCoreRef.current?.zoomOut(), []);
  const handleReset = useCallback(() => {
    sceneCoreRef.current?.resetView(cameraPosition);
  }, [cameraPosition]);
  const handleLocateCraft = useCallback(() => {
    sceneCoreRef.current?.locateCraft();
  }, []);

  return (
    <div className="relative w-full h-full min-h-[300px]">
      <div
        ref={containerRef}
        className="w-full h-full rounded overflow-hidden"
      />

      {/* CSS overlay labels projected from 3D */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden z-[5]">
        {SCENE_LABELS.map((label, i) => (
          <span
            key={label.text}
            ref={(el) => { labelRefs.current[i] = el; }}
            className="absolute left-0 top-0 invisible text-[9px] font-mono uppercase tracking-wider px-1 rounded-sm bg-space-bg/40 whitespace-nowrap"
            style={{ color: label.color }}
          >
            {label.text}
          </span>
        ))}
      </div>

      {/* Zoom controls overlay */}
      <div className="absolute top-2 right-2 sm:top-3 sm:right-3 flex flex-col gap-1.5 sm:gap-1 z-10">
        <SceneButton onClick={handleZoomIn} label="Zoom in"><ZoomIn size={14} /></SceneButton>
        <SceneButton onClick={handleZoomOut} label="Zoom out"><ZoomOut size={14} /></SceneButton>
        <SceneButton onClick={handleReset} label="Reset view"><RotateCcw size={14} /></SceneButton>
      </div>

      {/* Craft controls */}
      <div className="absolute bottom-14 sm:bottom-10 right-2 sm:right-3 z-10 flex gap-2 sm:gap-1.5">
        <button
          onClick={handleToggleTracking}
          className={`px-4 sm:px-3 py-2.5 sm:py-1.5 backdrop-blur-sm border text-[11px] sm:text-[10px] font-mono uppercase tracking-wider transition-colors rounded cursor-pointer flex items-center gap-1.5 min-h-[44px] sm:min-h-0 ${
            isTracking
              ? "bg-amber/15 border-amber/50 text-amber shadow-[0_0_8px_rgba(255,107,53,0.2)]"
              : "bg-space-bg/90 border-space-border hover:border-amber/40 text-text-muted hover:text-amber"
          }`}
        >
          <Crosshair size={12} />
          {isTracking ? "Tracking" : "Track"}
        </button>
        <button
          onClick={handleLocateCraft}
          className="px-4 sm:px-3 py-2.5 sm:py-1.5 bg-space-bg/90 backdrop-blur-sm border border-cyan/40 hover:border-cyan/70 text-[11px] sm:text-[10px] font-mono text-cyan uppercase tracking-wider hover:bg-cyan/10 transition-colors rounded cursor-pointer flex items-center gap-1.5 shadow-[0_0_8px_rgba(0,212,255,0.15)] min-h-[44px] sm:min-h-0"
        >
          <Locate size={12} />
          Locate
        </button>
      </div>

      {/* Orbit hint */}
      <div className="absolute bottom-3 left-3 z-10 pointer-events-none">
        <span className="text-[9px] font-mono text-text-muted/40 tracking-wider uppercase">
          drag to orbit
        </span>
      </div>
    </div>
  );
}

function SceneButton({ onClick, label, children }: { onClick: () => void; label: string; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      className="w-11 h-11 sm:w-7 sm:h-7 flex items-center justify-center bg-space-bg/70 backdrop-blur-sm border border-space-border hover:border-cyan/40 text-text-muted hover:text-cyan transition-colors rounded-sm cursor-pointer"
    >
      {children}
    </button>
  );
}

export default ThreeScene;
