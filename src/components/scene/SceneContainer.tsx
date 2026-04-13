import { Suspense } from "react";
import { Globe } from "lucide-react";
import { useTelemetryStore } from "@/store/useTelemetryStore";
import { useTargetStore } from "@/store/useTargetStore";
import { Panel } from "@/components/ui/Panel";
import { ThreeScene } from "@/components/lazy";

export function SceneContainer() {
  const { activeTarget } = useTargetStore();
  // Individual selectors: SceneContainer only re-renders when the selected
  // slice actually changes by reference.  `state` changes at ~4Hz from
  // setPlaybackState, but `history` and `trajectory` are stable during
  // playback — using the whole-store destructure would force a re-render
  // (and a re-render of ThreeScene) 4x/s for no benefit.
  const state = useTelemetryStore((s) => s.state);
  const history = useTelemetryStore((s) => s.history);
  const trajectory = useTelemetryStore((s) => s.trajectory);

  return (
    <Panel title="3D View" icon={<Globe size={14} />} status={state ? "nominal" : "idle"} flush className="h-full">
      <Suspense
        fallback={
          <div className="w-full h-full min-h-[200px] bg-space-surface flex items-center justify-center">
            <span className="text-text-muted text-xs font-mono motion-safe:animate-[pulse-glow_2s_ease-in-out_infinite]">
              Initializing scene...
            </span>
          </div>
        }
      >
        <div className="h-full">
          <ThreeScene
            spacecraftState={state}
            history={history}
            trajectory={trajectory}
            showMoon={activeTarget.scene.showMoon}
            compressed={activeTarget.scene.compressedScale}
            cameraPosition={activeTarget.scene.cameraInitialPosition}
            allowHistoryFallback={activeTarget.active}
          />
        </div>
      </Suspense>
    </Panel>
  );
}
