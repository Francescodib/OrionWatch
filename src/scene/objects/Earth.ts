import * as THREE from 'three';
import { detectPerformanceTier, EARTH_SEGMENTS } from '../utils/lod';

/** Obliquity of the ecliptic (J2000), radians. */
const OBLIQUITY_RAD = 23.4392811 * (Math.PI / 180);

/**
 * Greenwich Mean Sidereal Time in radians for the given date.
 * Meeus Astronomical Algorithms, Ch. 12 — accurate to a few arcseconds,
 * which is more than enough for visual rotation of the Earth mesh in ECI.
 */
function gmstRadians(date: Date): number {
  // Julian date (UT1 ~= UTC for our purposes)
  const jd = date.getTime() / 86400000 + 2440587.5;
  const T = (jd - 2451545.0) / 36525;
  // GMST in seconds of a sidereal day
  let gmstSec =
    67310.54841 +
    (876600 * 3600 + 8640184.812866) * T +
    0.093104 * T * T -
    6.2e-6 * T * T * T;
  // Reduce to [0, 86400)
  gmstSec = ((gmstSec % 86400) + 86400) % 86400;
  return (gmstSec / 86400) * Math.PI * 2;
}

/**
 * Earth sphere with optional texture and a subtle atmospheric glow ring.
 */
export class EarthObject {
  readonly group: THREE.Group;

  private readonly mesh: THREE.Mesh;
  private readonly material: THREE.MeshPhongMaterial;
  private readonly geometry: THREE.SphereGeometry;
  private glowMesh: THREE.Mesh | null = null;
  private glowMaterial: THREE.ShaderMaterial | null = null;
  private glowGeometry: THREE.SphereGeometry | null = null;

  /** Radius in scene units (1 unit = 1 000 km). */
  static readonly RADIUS = 6.371;

  constructor() {
    const tier = detectPerformanceTier();
    const segments = EARTH_SEGMENTS[tier];

    this.geometry = new THREE.SphereGeometry(EarthObject.RADIUS, segments, segments);
    this.material = new THREE.MeshPhongMaterial({
      color: 0x1a3a5c,
      shininess: 25,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);

    this.group = new THREE.Group();
    // Tilt the Earth's rotation axis by the obliquity of the ecliptic
    // (≈23.44°) around the scene +X axis.  In our coordinate frame
    // scene +Y is the ecliptic north pole, so this rotation tips the
    // mesh's local Y (its rotation axis) toward the true north celestial
    // pole.  The GMST-driven spin in updateRotation() is about mesh.y,
    // i.e. about the tilted axis — matching Earth's real rotation.
    this.group.rotation.x = -OBLIQUITY_RAD;
    this.group.add(this.mesh);

    this.createAtmosphereGlow();
  }

  /**
   * Creates a subtle blue atmosphere glow around Earth using a custom
   * back-face shader that simulates limb brightening.
   */
  private createAtmosphereGlow(): void {
    const glowRadius = EarthObject.RADIUS * 1.15;

    this.glowGeometry = new THREE.SphereGeometry(glowRadius, 32, 32);
    this.glowMaterial = new THREE.ShaderMaterial({
      uniforms: {
        glowColor: { value: new THREE.Color(0x4da6ff) },
        viewVector: { value: new THREE.Vector3(0, 0, 1) },
      },
      vertexShader: /* glsl */ `
        uniform vec3 viewVector;
        varying float intensity;
        void main() {
          vec3 vNormal = normalize(normalMatrix * normal);
          vec3 vNormel = normalize(normalMatrix * viewVector);
          intensity = pow(0.65 - dot(vNormal, vNormel), 3.0);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 glowColor;
        varying float intensity;
        void main() {
          vec3 glow = glowColor * intensity;
          gl_FragColor = vec4(glow, intensity * 0.6);
        }
      `,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });

    this.glowMesh = new THREE.Mesh(this.glowGeometry, this.glowMaterial);
    this.group.add(this.glowMesh);
  }

  /**
   * Asynchronously load the Earth texture.  Until it arrives the mesh
   * keeps its fallback blue colour.
   */
  loadTexture(): void {
    const url = `${import.meta.env.BASE_URL || "/"}textures/earth_2k.jpg`;
    const img = new Image();
    // Do NOT set img.crossOrigin — server has no CORS headers
    img.onload = () => {
      const texture = new THREE.Texture(img);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.needsUpdate = true;
      this.material.map = texture;
      this.material.color.set(0xffffff);
      this.material.needsUpdate = true;
    };
    img.onerror = () => {
      console.warn("Earth texture failed:", url);
    };
    img.src = url;
  }

  /**
   * Per-frame update: keeps the atmosphere glow facing the camera.
   * Rotation is driven separately by `updateRotation(date)` so that it
   * follows either the wall clock (live missions) or the playback epoch
   * (historical / scrubbed missions).
   */
  update(_camera?: THREE.Camera): void {
    if (_camera && this.glowMaterial) {
      (this.glowMaterial.uniforms['viewVector']!.value as THREE.Vector3).subVectors(
        _camera.position,
        this.group.position,
      );
    }
  }

  /**
   * Set Earth's axial rotation so that the prime meridian aligns with the
   * real Greenwich Mean Sidereal Time at the given epoch. ECI J2000 frame.
   */
  updateRotation(date: Date): void {
    this.mesh.rotation.y = gmstRadians(date);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.map?.dispose();
    this.material.dispose();

    if (this.glowGeometry) this.glowGeometry.dispose();
    if (this.glowMaterial) this.glowMaterial.dispose();

    this.group.clear();
  }
}
