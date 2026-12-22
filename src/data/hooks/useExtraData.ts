import { usePolling } from "../utils/polling";
import { fetchEpicImage } from "../adapters/epic";
import { fetchNeoSummary } from "../adapters/neo";
import { fetchApod } from "../adapters/apod";
import { fetchAuroraForecast } from "../adapters/aurora";

export function useEpic(enabled = true) {
  return usePolling("epic", fetchEpicImage, 600_000, enabled); // 10 min — images update rarely
}

export function useNeo(enabled = true) {
  return usePolling("neo", fetchNeoSummary, 600_000, enabled); // 10 min
}

export function useApod(enabled = true) {
  return usePolling("apod", fetchApod, 3600_000, enabled); // 1 hr — changes daily
}

export function useAurora(enabled = true) {
  return usePolling("aurora", fetchAuroraForecast, 600_000, enabled); // 10 min — ~150 kB per response
}
