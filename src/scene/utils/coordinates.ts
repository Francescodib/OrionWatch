/**
 * Coordinate conversion utilities for the 3D scene.
 *
 * Convention:
 *   1 scene unit = 1 000 km
 *   Earth is at the origin.
 *
 * **Frame:** source data is Ecliptic J2000 (JPL Horizons VECTORS default
 * REF_PLANE).  We rotate −90° about X so that the ecliptic north pole
 * (data +Z) maps to scene +Y (visual "up").  This puts the ecliptic
 * plane flat in the scene's XZ plane — the Moon orbit and the ecliptic
 * GridHelper line up naturally, and Earth's rotation axis can be
 * obtained by tilting the Earth group by −ε (obliquity) around X.
 *
 * Axis mapping:   (data_x, data_y, data_z)  →  (data_x, data_z, −data_y)
 *
 * When `compressed` is true, distances beyond Earth's radius are
 * scaled by a compression factor so that the Moon (384 400 km) sits
 * at roughly 60 scene units instead of 384.
 */

const EARTH_RADIUS_KM = 6_371;
const KM_PER_SCENE_UNIT = 1_000;

/**
 * Compression factor applied to the radial component beyond Earth's
 * surface.  With 0.25 the Moon's 384 400 km translates to
 *   6.371 + (384.4 - 6.371) * 0.25  ~  100.9 scene units
 * which gives the trajectory loop more room to breathe.
 */
const COMPRESSION_FACTOR = 0.25;

/**
 * Convert Ecliptic J2000 position (km) to Three.js scene coordinates.
 *
 * Applies the ecliptic-to-scene axis rotation so that scene +Y is the
 * ecliptic north pole. See module header for details.
 *
 * @param positionKm  [x, y, z] in km, Earth-centred Ecliptic J2000
 * @param compressed  Whether to apply radial compression for readability
 * @returns           [x, y, z] in scene units
 */
export function eciToScene(
  positionKm: [number, number, number],
  compressed: boolean,
): [number, number, number] {
  const [xKm, yKm, zKm] = positionKm;

  // Axis remap: (data_x, data_y, data_z) → (data_x, data_z, -data_y)
  const sxKm = xKm;
  const syKm = zKm;
  const szKm = -yKm;

  if (!compressed) {
    return [
      sxKm / KM_PER_SCENE_UNIT,
      syKm / KM_PER_SCENE_UNIT,
      szKm / KM_PER_SCENE_UNIT,
    ];
  }

  // Radial distance from Earth centre (rotation is orthonormal → same r)
  const r = Math.sqrt(sxKm * sxKm + syKm * syKm + szKm * szKm);

  if (r < 1) {
    // Avoid division by zero for origin positions
    return [0, 0, 0];
  }

  const earthRadiusScene = EARTH_RADIUS_KM / KM_PER_SCENE_UNIT;

  let rScene: number;
  if (r <= EARTH_RADIUS_KM) {
    // Inside Earth (shouldn't happen, but handle gracefully)
    rScene = r / KM_PER_SCENE_UNIT;
  } else {
    // Beyond Earth's surface: compress the excess
    const excessKm = r - EARTH_RADIUS_KM;
    rScene = earthRadiusScene + (excessKm / KM_PER_SCENE_UNIT) * COMPRESSION_FACTOR;
  }

  // Preserve direction, apply new magnitude
  const scale = rScene / (r / KM_PER_SCENE_UNIT);
  return [
    (sxKm / KM_PER_SCENE_UNIT) * scale,
    (syKm / KM_PER_SCENE_UNIT) * scale,
    (szKm / KM_PER_SCENE_UNIT) * scale,
  ];
}
