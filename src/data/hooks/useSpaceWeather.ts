import { usePolling } from "../utils/polling";
import { fetchSolarWind, fetchKpIndex } from "../adapters/noaa";
import { fetchSolarFlares, type SolarFlare } from "../adapters/solar-flares";
import type { SolarWindSample, KpIndexSample } from "../targets/types";

export interface SpaceWeatherData {
  solarWind: SolarWindSample[];
  kpIndex: KpIndexSample[];
  flares: SolarFlare[];
}

async function fetchSpaceWeather(signal: AbortSignal): Promise<SpaceWeatherData> {
  const [solarWind, kpIndex, flares] = await Promise.all([
    fetchSolarWind(signal),
    fetchKpIndex(signal),
    fetchSolarFlares(signal).catch(() => [] as SolarFlare[]), // flares optional
  ]);
  return { solarWind, kpIndex, flares };
}

export function useSpaceWeather(enabled: boolean = true) {
  // 5 min — the 24h solar wind series weigh ~280 kB per refresh
  return usePolling("space-weather", fetchSpaceWeather, 300_000, enabled);
}
