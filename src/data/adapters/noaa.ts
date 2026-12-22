import type { SolarWindSample, KpIndexSample } from "../targets/types";
import { fetchWithCorsFallback } from "../utils/cors";

// NOAA SWPC real-time solar wind: 24h at 1-min cadence, newest first.
// (The older /products/solar-wind/*.json endpoints have been retired.)
const SOLAR_WIND_MAG_URL =
  "https://services.swpc.noaa.gov/json/rtsw/rtsw_mag_1m.json";
const SOLAR_WIND_PLASMA_URL =
  "https://services.swpc.noaa.gov/json/rtsw/rtsw_wind_1m.json";
const KP_INDEX_URL =
  "https://services.swpc.noaa.gov/json/planetary_k_index_1m.json";

/** Points kept from the 24h series, for chart performance. */
const MAX_CHART_POINTS = 120;
/** Plasma lags the magnetometer by a few minutes: reuse a recent reading. */
const MAX_PLASMA_AGE_MS = 15 * 60_000;

/** NOAA time tags are UTC, but come without a timezone suffix. */
function parseUtc(timeTag: string): Date {
  return new Date(timeTag.endsWith("Z") ? timeTag : `${timeTag}Z`);
}

// ── Solar Wind (mag + plasma) ───────────────────────────────────

interface RtswRecord {
  time_tag: string;
  /** False for the backup spacecraft reporting the same minute. */
  active: boolean;
}

interface MagRecord extends RtswRecord {
  bt: number | null;
  bx_gsm: number | null;
  by_gsm: number | null;
  bz_gsm: number | null;
}

interface PlasmaRecord extends RtswRecord {
  proton_speed: number | null;
  proton_density: number | null;
}

interface NoaaKpRecord {
  time_tag: string;
  kp_index: number;
}

export async function fetchSolarWind(
  signal?: AbortSignal,
): Promise<SolarWindSample[]> {
  const [magRecords, plasmaRecords] = await Promise.all([
    fetchWithCorsFallback(SOLAR_WIND_MAG_URL, signal).then(
      ({ response }) => response.json() as Promise<MagRecord[]>,
    ),
    // Plasma is optional — the chart only needs the magnetic field
    fetchWithCorsFallback(SOLAR_WIND_PLASMA_URL, signal)
      .then(({ response }) => response.json() as Promise<PlasmaRecord[]>)
      .catch(() => [] as PlasmaRecord[]),
  ]);

  const mag = magRecords.filter((r) => r.active && r.bt !== null);
  const plasma = plasmaRecords
    .filter((r) => r.active && r.proton_speed !== null && r.proton_density !== null)
    .map((r) => ({
      t: parseUtc(r.time_tag).getTime(),
      speed: r.proton_speed,
      density: r.proton_density,
    }));

  // Both series are newest first: sampling from index 0 always keeps the
  // latest reading, and one forward cursor pairs each sample with the most
  // recent plasma reading at or before it.
  const step = Math.max(1, Math.ceil(mag.length / MAX_CHART_POINTS));
  const samples: SolarWindSample[] = [];
  let cursor = 0;

  for (let i = 0; i < mag.length; i += step) {
    const r = mag[i]!;
    const timestamp = parseUtc(r.time_tag);
    const t = timestamp.getTime();
    while (cursor < plasma.length && plasma[cursor]!.t > t) cursor++;
    const candidate = plasma[cursor];
    const match = candidate && t - candidate.t <= MAX_PLASMA_AGE_MS ? candidate : null;

    samples.push({
      timestamp,
      bx: r.bx_gsm ?? 0,
      by: r.by_gsm ?? 0,
      bz: r.bz_gsm ?? 0,
      bt: r.bt ?? 0,
      speed: match?.speed ?? null,
      density: match?.density ?? null,
    });
  }

  return samples.reverse();
}

// ── Kp Index ────────────────────────────────────────────────────

export async function fetchKpIndex(
  signal?: AbortSignal,
): Promise<KpIndexSample[]> {
  const { response } = await fetchWithCorsFallback(KP_INDEX_URL, signal);
  if (!response.ok) throw new Error(`NOAA Kp: ${response.status}`);

  const records = (await response.json()) as NoaaKpRecord[];

  return records.slice(-60).map((r) => ({
    timestamp: parseUtc(r.time_tag),
    kpIndex: r.kp_index,
  }));
}
