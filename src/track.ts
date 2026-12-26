import * as THREE from 'three';
import { SLOPE_GRADE, TRACK_HALF_WIDTH } from './types';

// Deterministic winding mountain path parametrized by forward distance s >= 0 (meters)
// World Z runs negative as s increases (z = -s), so camera looks down -Z.
export function trackCenterX(s: number): number {
  if (s <= 8) {
    // Gentle straight launch sightline at start
    const blend = Math.max(0, s / 8);
    const smooth = blend * blend * (3 - 2 * blend);
    return (Math.sin(s * 0.022) * 14.0 + Math.sin(s * 0.0095 + 1.1) * 20.0) * smooth * 0.35;
  }
  const ramp = Math.min(1, (s - 8) / 45);
  const amp = 0.35 + 0.65 * ramp;
  return (
    (Math.sin(s * 0.022) * 14.0 +
      Math.sin(s * 0.0095 + 1.1) * 20.0 +
      Math.cos(s * 0.041) * 4.5) *
    amp
  );
}

export function trackCenterXDeriv(s: number): number {
  const eps = 0.5;
  return (trackCenterX(s + eps) - trackCenterX(s - eps)) / (2 * eps);
}

// Recurring icy cave & Mega-Avalanche cliffside schedules aligned to CHUNK_LENGTH = 36m:
// Caves: chunks [4..6] (s=144..252), [13..15] (s=468..576), [22..24] (s=792..900)
// Mega-Avalanche Cliffside Drops: chunks [8..11] (s=288..432), [17..20] (s=612..756), [26..29] (s=936..1080)
export const CHUNK_LENGTH = 36;
export const CAVE_CEILING_HEIGHT = 7.4;

const CAVE_FIRST_CHUNK = 4;
const CAVE_CYCLE_CHUNKS = 9;
const CAVE_LEN_CHUNKS = 3;

const MEGA_FIRST_CHUNK = 8;
const MEGA_CYCLE_CHUNKS = 9;
const MEGA_LEN_CHUNKS = 4;
const MEGA_RAMP_METERS = 18;
const EXTRA_MEGA_GRADE = 0.21; // Steeper cliffside drop (+0.21 on top of 0.24 base grade -> 0.45!)

export function isMegaAvalancheChunk(chunkIndex: number): boolean {
  if (chunkIndex < MEGA_FIRST_CHUNK) return false;
  return (chunkIndex - MEGA_FIRST_CHUNK) % MEGA_CYCLE_CHUNKS < MEGA_LEN_CHUNKS;
}

export function isMegaAvalancheDistance(s: number): boolean {
  return isMegaAvalancheChunk(Math.floor(s / CHUNK_LENGTH));
}

export function getMegaAvalancheStartS(cycleIndex = 0): number {
  return (MEGA_FIRST_CHUNK + cycleIndex * MEGA_CYCLE_CHUNKS) * CHUNK_LENGTH;
}

export function getMegaAvalancheEndS(cycleIndex = 0): number {
  return (MEGA_FIRST_CHUNK + cycleIndex * MEGA_CYCLE_CHUNKS + MEGA_LEN_CHUNKS) * CHUNK_LENGTH;
}

export function getEscapeRampS(cycleIndex = 0): number {
  // Peak extraction jump ramp sits near the dramatic climax of the Mega-Avalanche cliffside drop
  return getMegaAvalancheEndS(cycleIndex) - 10;
}

export function isNearEscapePoint(s: number): boolean {
  const firstRamp = getEscapeRampS(0);
  if (s < firstRamp - 24) return false;
  const cycleLen = MEGA_CYCLE_CHUNKS * CHUNK_LENGTH;
  const rel = ((s - firstRamp) % cycleLen + cycleLen) % cycleLen;
  return rel <= 32 || cycleLen - rel <= 24;
}

export function getMegaAvalancheDropSide(s: number): -1 | 1 {
  const firstStart = MEGA_FIRST_CHUNK * CHUNK_LENGTH;
  if (s < firstStart) return 1;
  const cycleLen = MEGA_CYCLE_CHUNKS * CHUNK_LENGTH;
  const cycleIdx = Math.floor((s - firstStart) / cycleLen);
  return cycleIdx % 2 === 0 ? 1 : -1;
}

export function getMegaAvalancheBlend(s: number): number {
  const firstStart = MEGA_FIRST_CHUNK * CHUNK_LENGTH;
  if (s < firstStart) return 0;
  const cycleLen = MEGA_CYCLE_CHUNKS * CHUNK_LENGTH;
  const megaLen = MEGA_LEN_CHUNKS * CHUNK_LENGTH;
  const rel = ((s - firstStart) % cycleLen + cycleLen) % cycleLen;
  if (rel >= megaLen) return 0;
  if (rel < MEGA_RAMP_METERS) {
    const u = rel / MEGA_RAMP_METERS;
    return 0.5 - 0.5 * Math.cos(Math.PI * u);
  }
  if (rel > megaLen - MEGA_RAMP_METERS) {
    const v = (rel - (megaLen - MEGA_RAMP_METERS)) / MEGA_RAMP_METERS;
    return 0.5 + 0.5 * Math.cos(Math.PI * v);
  }
  return 1;
}

function megaAvalancheExtraDrop(s: number): number {
  const firstStart = MEGA_FIRST_CHUNK * CHUNK_LENGTH;
  if (s <= firstStart) return 0;
  const cycleLen = MEGA_CYCLE_CHUNKS * CHUNK_LENGTH;
  const megaLen = MEGA_LEN_CHUNKS * CHUNK_LENGTH;
  const cycles = Math.floor((s - firstStart) / cycleLen);
  const rel = s - firstStart - cycles * cycleLen;
  const perCycleIntegral = megaLen - MEGA_RAMP_METERS;

  let localIntegral = 0;
  if (rel <= MEGA_RAMP_METERS) {
    localIntegral = 0.5 * rel - (MEGA_RAMP_METERS / (2 * Math.PI)) * Math.sin((Math.PI * rel) / MEGA_RAMP_METERS);
  } else if (rel <= megaLen - MEGA_RAMP_METERS) {
    localIntegral = 0.5 * MEGA_RAMP_METERS + (rel - MEGA_RAMP_METERS);
  } else if (rel < megaLen) {
    const x = rel - (megaLen - MEGA_RAMP_METERS);
    localIntegral =
      0.5 * MEGA_RAMP_METERS +
      (megaLen - 2 * MEGA_RAMP_METERS) +
      0.5 * x +
      (MEGA_RAMP_METERS / (2 * Math.PI)) * Math.sin((Math.PI * x) / MEGA_RAMP_METERS);
  } else {
    localIntegral = perCycleIntegral;
  }

  return (cycles * perCycleIntegral + localIntegral) * EXTRA_MEGA_GRADE;
}

export function trackY(s: number): number {
  // Smooth downhill descent + steeper analytical cliffside drop during Mega-Avalanche + natural undulations
  return -s * SLOPE_GRADE - megaAvalancheExtraDrop(s) + Math.sin(s * 0.032) * 1.15;
}

export function trackSlopePitch(s: number): number {
  const eps = 0.5;
  const dy = trackY(s + eps) - trackY(s - eps);
  return Math.atan2(dy, 2 * eps);
}

export function trackWorldPos(s: number, lateralOffset: number, yOffset = 0, out = new THREE.Vector3()): THREE.Vector3 {
  const cx = trackCenterX(s);
  const y = trackY(s);
  return out.set(cx + lateralOffset, y + yOffset, -s);
}

export function trackYaw(s: number): number {
  // Tangent vector in XZ is (dx/ds, -1), yaw around Y relative to -Z forward
  const dx = trackCenterXDeriv(s);
  return Math.atan2(-dx, 1);
}

export function isCaveChunk(chunkIndex: number): boolean {
  if (chunkIndex < CAVE_FIRST_CHUNK) return false;
  return (chunkIndex - CAVE_FIRST_CHUNK) % CAVE_CYCLE_CHUNKS < CAVE_LEN_CHUNKS;
}

export function isCaveDistance(s: number): boolean {
  return isCaveChunk(Math.floor(s / CHUNK_LENGTH));
}

export function getCaveBlend(s: number): number {
  const firstStart = CAVE_FIRST_CHUNK * CHUNK_LENGTH;
  if (s < firstStart - 16) return 0;
  const cycleLen = CAVE_CYCLE_CHUNKS * CHUNK_LENGTH;
  const caveLen = CAVE_LEN_CHUNKS * CHUNK_LENGTH;
  const rel = ((s - firstStart) % cycleLen + cycleLen) % cycleLen;

  // Ramp in smoothly over 14m before entrance, ramp out over 14m at exit
  if (rel < caveLen) {
    const enterT = Math.min(1, rel / 10);
    const exitT = Math.min(1, (caveLen - rel) / 10);
    return Math.min(enterT, exitT);
  }
  const distToNext = cycleLen - rel;
  if (distToNext < 14) {
    return 1 - distToNext / 14;
  }
  return 0;
}

// --- FROZEN WATERFALL SECTIONS ---
// Scheduled cleanly on chunks disjoint from Caves & Mega-Avalanche:
// Chunk 2 (s=72..108) early in every run, then recurring at chunks 7, 12, 16, 21, 25...
export function isWaterfallChunk(chunkIndex: number): boolean {
  if (chunkIndex < 2) return false;
  if (isCaveChunk(chunkIndex) || isMegaAvalancheChunk(chunkIndex)) return false;
  if (chunkIndex === 2) return true;
  const mod = ((chunkIndex % 9) + 9) % 9;
  return mod === 7 || (chunkIndex >= 12 && mod === 3);
}

export function isWaterfallDistance(s: number): boolean {
  return isWaterfallChunk(Math.floor(s / CHUNK_LENGTH));
}

export function getFirstWaterfallStartS(): number {
  return 2 * CHUNK_LENGTH;
}

export function getWaterfallBlend(s: number): number {
  const chunk = Math.floor(s / CHUNK_LENGTH);
  const inCur = isWaterfallChunk(chunk);
  const localS = s - chunk * CHUNK_LENGTH;
  const ramp = 9.0;

  if (inCur) {
    const enterT = isWaterfallChunk(chunk - 1) ? 1 : Math.min(1, localS / ramp);
    const exitT = isWaterfallChunk(chunk + 1) ? 1 : Math.min(1, (CHUNK_LENGTH - localS) / ramp);
    return Math.min(enterT, exitT);
  }
  if (isWaterfallChunk(chunk + 1) && CHUNK_LENGTH - localS < ramp) {
    return 1 - (CHUNK_LENGTH - localS) / ramp;
  }
  if (isWaterfallChunk(chunk - 1) && localS < ramp) {
    return 1 - localS / ramp;
  }
  return 0;
}

// --- MASSIVE CHASM & DENSE BOULDER-FIELD RAMP JUMP ZONES ---
export interface SlopeJumpZone {
  chunkIndex: number;
  kind: 'chasm' | 'boulderField';
  rampS: number;
  gapStartS: number;
  gapEndS: number;
}

export function getSlopeJumpZoneForChunk(chunkIndex: number): SlopeJumpZone | null {
  if (chunkIndex < 1) return null;
  if (isCaveChunk(chunkIndex) || isWaterfallChunk(chunkIndex)) return null;
  const startS = chunkIndex * CHUNK_LENGTH;

  // Chunk 1 (s=36..72): Signature Massive Glacial Chasm Jump right near the start!
  if (chunkIndex === 1) {
    return {
      chunkIndex,
      kind: 'chasm',
      rampS: startS + 8.0, // s = 44
      gapStartS: startS + 11.0, // s = 47
      gapEndS: startS + 26.0, // s = 62 (15m wide chasm!)
    };
  }
  // Chunk 3 (s=108..144): Signature Dense Boulder-Field Jump right after the first Frozen Waterfall!
  if (chunkIndex === 3) {
    return {
      chunkIndex,
      kind: 'boulderField',
      rampS: startS + 8.0, // s = 116
      gapStartS: startS + 11.0, // s = 119
      gapEndS: startS + 27.0, // s = 135 (16m dense boulder field!)
    };
  }
  // Recurring dramatic Chasm & Boulder-Field jumps every 9 chunks (chunks 9, 18, 27...)
  if (chunkIndex >= 9 && (chunkIndex - 9) % 9 === 0) {
    const cycle = Math.floor((chunkIndex - 9) / 9);
    return {
      chunkIndex,
      kind: cycle % 2 === 0 ? 'chasm' : 'boulderField',
      rampS: startS + 8.0,
      gapStartS: startS + 11.0,
      gapEndS: startS + 26.5,
    };
  }
  return null;
}

export function getSlopeJumpZoneAtS(s: number): SlopeJumpZone | null {
  return getSlopeJumpZoneForChunk(Math.floor(s / CHUNK_LENGTH));
}

export function isOverChasm(s: number): boolean {
  const zone = getSlopeJumpZoneAtS(s);
  if (!zone || zone.kind !== 'chasm') return false;
  return s > zone.gapStartS + 1.1 && s < zone.gapEndS - 1.1;
}

export function isInsideJumpZoneBuffer(s: number): boolean {
  const chunk = Math.floor(s / CHUNK_LENGTH);
  for (let c = chunk - 1; c <= chunk + 1; c++) {
    const zone = getSlopeJumpZoneForChunk(c);
    if (zone && s >= zone.rampS - 11 && s <= zone.gapEndS + 11) {
      return true;
    }
  }
  return false;
}

interface TrackChunk {
  group: THREE.Group;
  startS: number;
  endS: number;
}

const CHUNK_SUBDIVS = 24;
const CHUNKS_AHEAD = 6;
const CHUNKS_BEHIND = 2;

export class MountainTrack {
  private scene: THREE.Scene;
  private chunks: TrackChunk[] = [];
  private snowMaterial: THREE.MeshPhysicalMaterial;
  private caveFloorMaterial: THREE.MeshPhysicalMaterial;
  private waterfallFloorMaterial: THREE.MeshPhysicalMaterial;
  private waterfallWallMaterial: THREE.MeshPhysicalMaterial;
  private waterfallColumnMaterial: THREE.MeshPhysicalMaterial;
  private cliffMaterial: THREE.MeshStandardMaterial;
  private chasmAbyssMaterial: THREE.MeshStandardMaterial;
  private chasmRimMaterial: THREE.MeshBasicMaterial;
  private caveTunnelMaterial: THREE.MeshPhysicalMaterial;
  private caveCrystalMaterial: THREE.MeshPhysicalMaterial;
  private peakMaterial: THREE.MeshStandardMaterial;
  private icicleGeo: THREE.ConeGeometry;
  private crystalClusterGeo: THREE.OctahedronGeometry;
  private waterfallPillarGeo: THREE.CylinderGeometry;
  private pineTemplate: THREE.Object3D | null = null;
  private cliffRockTemplate: THREE.Object3D | null = null;
  private boulderTemplate: THREE.Object3D | null = null;
  private nextChunkIndex = -2;
  private distantPeaksGroup = new THREE.Group();

  // Pooled snow boot / snowboard carve track decals flush on the slope
  private trackDecalsMesh: THREE.InstancedMesh;
  private trackDecalMax = 160;
  private trackDecalCursor = 0;
  private readonly trackDummy = new THREE.Object3D();
  private readonly snowTimeUniform = { value: 0 };

  public updateTime(elapsedTime: number): void {
    this.snowTimeUniform.value = elapsedTime;
    this.caveCrystalMaterial.emissiveIntensity = 1.0 + Math.sin(elapsedTime * 2.6) * 0.22;
  }

  constructor(
    scene: THREE.Scene,
    snowTextures: {
      albedo: THREE.Texture;
      normal: THREE.Texture;
      roughness: THREE.Texture;
    },
    rockTextures: {
      albedo: THREE.Texture;
      normal: THREE.Texture;
      roughness: THREE.Texture;
    },
    maxAnisotropy = 8
  ) {
    this.scene = scene;

    // Configure tiled snow & granite rock PBR textures with maximum hardware anisotropic filtering
    const aniso = Math.max(1, maxAnisotropy);
    for (const tex of [
      snowTextures.albedo,
      snowTextures.normal,
      snowTextures.roughness,
      rockTextures.albedo,
      rockTextures.normal,
      rockTextures.roughness,
    ]) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(1, 1);
      tex.anisotropy = aniso;
    }
    snowTextures.albedo.colorSpace = THREE.SRGBColorSpace;
    rockTextures.albedo.colorSpace = THREE.SRGBColorSpace;

    this.snowMaterial = new THREE.MeshPhysicalMaterial({
      map: snowTextures.albedo,
      normalMap: snowTextures.normal,
      normalScale: new THREE.Vector2(1.38, 1.38),
      roughnessMap: snowTextures.roughness,
      roughness: 0.52,
      metalness: 0.04,
      clearcoat: 0.52,
      clearcoatRoughness: 0.14,
      color: new THREE.Color('#f7fbff'),
    });
    // Wind-sculpted sastrugi snow micro-ripples + cool glacial subsurface grazing tint + crisp pinpoint diamond-dust glints
    this.snowMaterial.customProgramCacheKey = () => 'alpine-snow-sparkle-v4';
    this.snowMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.uSnowTime = this.snowTimeUniform;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           varying vec3 vSnowWorldPos;`
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
           vSnowWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uSnowTime;
           varying vec3 vSnowWorldPos;
           vec2 snowHash22(vec2 p) {
             vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
             p3 += dot(p3, p3.yzx + 33.33);
             return fract((p3.xx + p3.yz) * p3.zy);
           }
           float pinpointGlint(vec2 uv, float scale, float threshold, float radius, float timePhase) {
             vec2 p = uv * scale;
             vec2 id = floor(p);
             vec2 gv = fract(p);
             vec2 rnd = snowHash22(id);
             float isLit = step(threshold, rnd.x);
             vec2 center = 0.2 + 0.6 * rnd;
             float d = length(gv - center);
             float dotMask = smoothstep(radius, 0.0, d);
             float twinkle = 0.55 + 0.45 * sin(timePhase + rnd.y * 62.8318);
             return isLit * dotMask * dotMask * twinkle;
           }`
        )
        .replace(
          '#include <dithering_fragment>',
          `// Wind-sculpted sastrugi snow drift micro-relief shading
           float driftWave = sin(vSnowWorldPos.x * 1.85 + sin(vSnowWorldPos.z * 0.52) * 1.45) * 0.5 + 0.5;
           float fineRipple = sin(vSnowWorldPos.x * 6.8 - vSnowWorldPos.z * 2.2) * 0.5 + 0.5;
           float sastrugi = mix(driftWave, fineRipple, 0.36);
           gl_FragColor.rgb *= mix(0.955, 1.035, sastrugi);

           // Cool glacial-blue subsurface scatter at grazing view angles
           vec3 snowView = normalize(vViewPosition);
           vec3 snowNorm = normalize(normal);
           float snowFresnel = pow(1.0 - max(dot(snowNorm, snowView), 0.0), 3.0);
           gl_FragColor.rgb += vec3(0.16, 0.36, 0.56) * snowFresnel * 0.19;

           // Crisp pinpoint non-blocky crystalline diamond-dust specular glints
           vec3 toCam = cameraPosition - vSnowWorldPos;
           float camDist = length(toCam);
           vec3 viewDir = toCam / max(camDist, 0.001);
           vec3 sunHalf = normalize(normalize(vec3(0.42, 0.76, 0.32)) + viewDir);
           float specAlign = pow(max(dot(snowNorm, sunHalf), 0.0), 6.0);
           float distFade = 1.0 / (1.0 + camDist * 0.045);
           float gFine = pinpointGlint(vSnowWorldPos.xz, 24.0, 0.90, 0.16, uSnowTime * 5.8);
           float gMicro = pinpointGlint(vSnowWorldPos.xz + 13.7, 46.0, 0.92, 0.18, uSnowTime * 7.4);
           float glintTotal = (gFine * 0.85 + gMicro * 0.65) * (0.28 + specAlign * 0.95) * distFade;
           gl_FragColor.rgb += vec3(0.97, 0.99, 1.0) * glintTotal;
           #include <dithering_fragment>`
        );
    };

    this.caveFloorMaterial = new THREE.MeshPhysicalMaterial({
      map: snowTextures.albedo,
      normalMap: snowTextures.normal,
      normalScale: new THREE.Vector2(1.05, 1.05),
      roughnessMap: snowTextures.roughness,
      roughness: 0.16,
      metalness: 0.22,
      clearcoat: 0.88,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.5,
      color: new THREE.Color('#9be6ff'),
      emissive: new THREE.Color('#0c3b5c'),
      emissiveIntensity: 0.28,
    });

    // Glossy, slippery PBR glacial-ice floor for Frozen Waterfall Gorge sections with prismatic ice Fresnel
    this.waterfallFloorMaterial = new THREE.MeshPhysicalMaterial({
      map: snowTextures.albedo,
      normalMap: snowTextures.normal,
      normalScale: new THREE.Vector2(0.82, 0.82),
      roughnessMap: snowTextures.roughness,
      roughness: 0.05,
      metalness: 0.28,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      envMapIntensity: 2.1,
      color: new THREE.Color('#8ee8ff'),
      emissive: new THREE.Color('#094b78'),
      emissiveIntensity: 0.28,
    });
    this.waterfallFloorMaterial.customProgramCacheKey = () => 'glacial-ice-floor-v1';
    this.waterfallFloorMaterial.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        `vec3 iceV = normalize(vViewPosition);
         vec3 iceN = normalize(normal);
         float iceRim = pow(1.0 - max(dot(iceN, iceV), 0.0), 2.6);
         gl_FragColor.rgb += vec3(0.32, 0.84, 1.0) * iceRim * 0.34;
         #include <dithering_fragment>`
      );
    };

    // Towering shimmering vertical frozen waterfall wall with animated prismatic sheen
    this.waterfallWallMaterial = new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      map: rockTextures.albedo,
      normalMap: rockTextures.normal,
      normalScale: new THREE.Vector2(1.15, 1.35),
      roughnessMap: rockTextures.roughness,
      roughness: 0.08,
      metalness: 0.24,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      envMapIntensity: 1.95,
      emissive: new THREE.Color('#0c5482'),
      emissiveIntensity: 0.34,
    });
    this.waterfallWallMaterial.customProgramCacheKey = () => 'frozen-waterfall-sheen-v1';
    this.waterfallWallMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.uWfTime = this.snowTimeUniform;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           varying vec3 vWfWorldPos;`
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
           vWfWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uWfTime;
           varying vec3 vWfWorldPos;`
        )
        .replace(
          '#include <dithering_fragment>',
          `float cascadeRib = 0.5 + 0.5 * sin(vWfWorldPos.z * 1.85 + sin(vWfWorldPos.y * 0.45) * 1.4);
           float sheenBand = 0.5 + 0.5 * sin(vWfWorldPos.y * 0.65 - uWfTime * 1.65 + cascadeRib * 2.5);
           float glint = pow(cascadeRib * sheenBand, 3.2);
           gl_FragColor.rgb += vec3(0.32, 0.78, 0.96) * glint * 0.28;
           #include <dithering_fragment>`
        );
    };

    // Crisp glossy glacial ice column material (exposure-safe so bloom stays clean)
    this.waterfallColumnMaterial = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#68d8ff'),
      emissive: new THREE.Color('#0c4c78'),
      emissiveIntensity: 0.22,
      roughness: 0.08,
      metalness: 0.22,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      envMapIntensity: 1.6,
    });

    this.cliffMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: rockTextures.albedo,
      normalMap: rockTextures.normal,
      normalScale: new THREE.Vector2(1.25, 1.25),
      roughnessMap: rockTextures.roughness,
      roughness: 0.86,
      metalness: 0.06,
    });

    this.chasmAbyssMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: rockTextures.albedo,
      normalMap: rockTextures.normal,
      normalScale: new THREE.Vector2(1.1, 1.1),
      roughness: 0.78,
      metalness: 0.08,
      side: THREE.DoubleSide,
    });

    this.chasmRimMaterial = new THREE.MeshBasicMaterial({
      color: 0x38e8ff,
      transparent: true,
      opacity: 0.88,
    });

    this.caveTunnelMaterial = new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      map: rockTextures.albedo,
      normalMap: rockTextures.normal,
      normalScale: new THREE.Vector2(1.05, 1.05),
      roughnessMap: rockTextures.roughness,
      roughness: 0.26,
      metalness: 0.16,
      clearcoat: 0.65,
      clearcoatRoughness: 0.14,
      emissive: new THREE.Color('#0e4d7a'),
      emissiveIntensity: 0.34,
      side: THREE.DoubleSide,
    });

    this.caveCrystalMaterial = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#74f2ff'),
      emissive: new THREE.Color('#22c8ff'),
      emissiveIntensity: 1.05,
      roughness: 0.10,
      metalness: 0.20,
      clearcoat: 0.92,
      clearcoatRoughness: 0.06,
    });

    this.peakMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: rockTextures.albedo,
      normalMap: rockTextures.normal,
      normalScale: new THREE.Vector2(1.25, 1.25),
      roughness: 0.82,
      metalness: 0.05,
    });
    this.peakMaterial.customProgramCacheKey = () => 'peak-alpine-silhouette-v1';
    this.peakMaterial.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        `vec3 pV = normalize(vViewPosition);
         vec3 pN = normalize(normal);
         float pRim = pow(1.0 - max(dot(pN, pV), 0.0), 2.8);
         float pCrest = clamp(pN.y * 0.6 + 0.4, 0.0, 1.0);
         gl_FragColor.rgb += vec3(0.72, 0.86, 1.0) * pRim * pCrest * 0.22;
         #include <dithering_fragment>`
      );
    };

    this.icicleGeo = new THREE.ConeGeometry(0.42, 1.85, 12);
    this.icicleGeo.rotateX(Math.PI); // Point downward
    this.crystalClusterGeo = new THREE.OctahedronGeometry(0.7, 2);
    this.waterfallPillarGeo = new THREE.CylinderGeometry(0.75, 1.25, 18.0, 10, 4);

    // Pooled recessed snow track decals (boot prints & carved board grooves)
    const decalGeo = new THREE.PlaneGeometry(0.36, 0.82);
    decalGeo.rotateX(-Math.PI / 2);
    const decalMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#6f95bd'),
      roughness: 0.85,
      metalness: 0.02,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    this.trackDecalsMesh = new THREE.InstancedMesh(decalGeo, decalMat, this.trackDecalMax);
    this.trackDecalsMesh.frustumCulled = false;
    this.trackDecalsMesh.receiveShadow = true;
    this.clearSnowTracks();
    this.scene.add(this.trackDecalsMesh);

    this.buildDistantPeaks();
    this.scene.add(this.distantPeaksGroup);
  }

  public clearSnowTracks(): void {
    this.trackDummy.position.set(0, -9999, 0);
    this.trackDummy.scale.set(0.001, 0.001, 0.001);
    this.trackDummy.updateMatrix();
    for (let i = 0; i < this.trackDecalMax; i++) {
      this.trackDecalsMesh.setMatrixAt(i, this.trackDummy.matrix);
    }
    this.trackDecalsMesh.instanceMatrix.needsUpdate = true;
    this.trackDecalCursor = 0;
  }

  public stampSnowTrack(s: number, lateral: number, wideCarve = false): void {
    const cx = trackCenterX(s);
    const cy = trackY(s);
    const yaw = trackYaw(s);
    const pitch = trackSlopePitch(s);
    const edgeBank = Math.pow(Math.min(1, Math.abs(lateral) / (TRACK_HALF_WIDTH + 1.8)), 3.2) * 0.85;

    this.trackDummy.position.set(cx + lateral, cy + edgeBank + 0.025, -s);
    this.trackDummy.rotation.set(pitch, yaw, 0);
    this.trackDummy.scale.set(wideCarve ? 1.55 : 0.78, 1, wideCarve ? 1.65 : 0.92);
    this.trackDummy.updateMatrix();

    this.trackDecalsMesh.setMatrixAt(this.trackDecalCursor, this.trackDummy.matrix);
    this.trackDecalCursor = (this.trackDecalCursor + 1) % this.trackDecalMax;
    this.trackDecalsMesh.instanceMatrix.needsUpdate = true;
  }

  public setPropTemplates(pine: THREE.Object3D, cliffRock: THREE.Object3D, boulder?: THREE.Object3D): void {
    this.pineTemplate = pine;
    this.cliffRockTemplate = cliffRock;
    if (boulder) {
      this.boulderTemplate = boulder;
    }
    // Rebuild existing chunks so props populate immediately
    this.reset(0);
  }

  public reset(startS = 0): void {
    for (const chunk of this.chunks) {
      this.disposeChunk(chunk);
    }
    this.chunks = [];
    this.clearSnowTracks();
    const baseIndex = Math.floor(startS / CHUNK_LENGTH) - CHUNKS_BEHIND;
    this.nextChunkIndex = baseIndex;
    this.update(startS);
  }

  public update(playerS: number): void {
    const currentChunk = Math.floor(playerS / CHUNK_LENGTH);
    const targetMaxChunk = currentChunk + CHUNKS_AHEAD;
    const minKeepChunk = currentChunk - CHUNKS_BEHIND;

    while (this.nextChunkIndex <= targetMaxChunk) {
      const startS = this.nextChunkIndex * CHUNK_LENGTH;
      const chunk = this.createChunk(startS, startS + CHUNK_LENGTH, this.nextChunkIndex);
      this.chunks.push(chunk);
      this.scene.add(chunk.group);
      this.nextChunkIndex++;
    }

    while (this.chunks.length > 0 && this.chunks[0].endS < minKeepChunk * CHUNK_LENGTH) {
      const old = this.chunks.shift()!;
      this.disposeChunk(old);
    }

    // Keep distant alpine mountain range anchored relative to player on the horizon
    this.distantPeaksGroup.position.set(
      trackCenterX(playerS + 140) * 0.45,
      trackY(playerS) - 42,
      -playerS
    );
  }

  private buildDistantPeaks(): void {
    // Three layered high-definition panoramic alpine mountain ranges with crisp jagged arêtes & glacier saddles
    const ranges = [
      { radius: 365, widthArc: Math.PI * 1.22, baseY: -28, maxH: 215, segsX: 120, segsY: 18, seed: 7.1, zOff: -45, snowShift: 0.28 },
      { radius: 295, widthArc: Math.PI * 1.16, baseY: -30, maxH: 168, segsX: 112, segsY: 18, seed: 1.7, zOff: -20, snowShift: 0.34 },
      { radius: 215, widthArc: Math.PI * 1.06, baseY: -36, maxH: 116, segsX: 96, segsY: 15, seed: 4.3, zOff: 12, snowShift: 0.40 },
    ];

    for (const rng of ranges) {
      const positions: number[] = [];
      const uvs: number[] = [];
      const colors: number[] = [];
      const indices: number[] = [];

      const ridgeProfile = (u: number): number => {
        // Ridged multi-octave alpine massif with sharp Matterhorn-style peaks, cols, and glacier saddles
        const p = u * 11.5 + rng.seed;
        const h1 = Math.pow(1.0 - Math.abs(Math.sin(p * 0.85)), 1.45) * 0.50;
        const h2 = Math.pow(0.5 + 0.5 * Math.sin(p * 2.5 + 1.3), 1.2) * 0.25;
        const h3 = (1.0 - Math.abs(Math.cos(p * 5.2 - 0.8))) * 0.15;
        const h4 = Math.abs(Math.sin(p * 10.4 + 0.4)) * 0.08;
        // Gently lower the center valley pass slightly so the sky & sunbeams frame the downhill path
        const valleyDip = 0.78 + 0.22 * Math.abs(u - 0.5) * 2.0;
        return Math.min(1.0, (0.26 + h1 + h2 + h3 + h4) * valleyDip);
      };

      for (let iy = 0; iy <= rng.segsY; iy++) {
        const v = iy / rng.segsY; // 0 = base, 1 = ridgeline crest
        for (let ix = 0; ix <= rng.segsX; ix++) {
          const u = ix / rng.segsX;
          const angle = -Math.PI * 0.5 + (u - 0.5) * rng.widthArc;
          const crestH = ridgeProfile(u) * rng.maxH;

          // Sloping mountainside depth with crisp rock ribs & couloirs
          const depthOffset = (1.0 - v) * 72.0;
          const cragNoise =
            Math.sin(u * 42.0 + v * 10.0 + rng.seed) * 6.8 * (1.0 - v * 0.58) +
            Math.cos(u * 74.0 - v * 15.0) * 3.4 * (1.0 - v * 0.38);
          const r = rng.radius - depthOffset + cragNoise;

          const x = Math.cos(angle) * r;
          const z = Math.sin(angle) * r + rng.zOff;
          const y = rng.baseY + Math.pow(v, 0.90) * crestH;

          positions.push(x, y, z);
          uvs.push(u * 18.0, v * 4.2);

          // Crisp snow-clad summits & alpine glacier bowls over deep slate-blue granite bases
          const snowBias = Math.sin(u * 31.0 + rng.seed) * 0.08 + Math.cos(u * 59.0 - v * 7.0) * 0.05;
          const snowMix = Math.max(0, Math.min(1, (v - rng.snowShift + snowBias) * 3.1));
          const cr = 0.24 + snowMix * 0.74;
          const cg = 0.31 + snowMix * 0.67;
          const cb = 0.44 + snowMix * 0.55;
          colors.push(cr, cg, cb);
        }
      }

      const stride = rng.segsX + 1;
      for (let iy = 0; iy < rng.segsY; iy++) {
        for (let ix = 0; ix < rng.segsX; ix++) {
          const a = iy * stride + ix;
          const b = a + 1;
          const d = (iy + 1) * stride + ix;
          const e = d + 1;
          indices.push(a, b, d);
          indices.push(b, e, d);
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      geo.setIndex(indices);
      geo.computeVertexNormals();

      const mesh = new THREE.Mesh(geo, this.peakMaterial);
      this.distantPeaksGroup.add(mesh);
    }
  }

  private createChunk(startS: number, endS: number, chunkIndex: number): TrackChunk {
    const group = new THREE.Group();
    const inCave = isCaveChunk(chunkIndex);
    const inWaterfall = isWaterfallChunk(chunkIndex);
    const inMega = isMegaAvalancheChunk(chunkIndex);
    const jumpZone = getSlopeJumpZoneForChunk(chunkIndex);

    // 1. Snow/Ice track ribbon (splits open cleanly across massive glacial chasms!)
    const trackHalf = TRACK_HALF_WIDTH + 1.8;
    const snowGeo = this.buildSnowRibbonGeometry(startS, endS, trackHalf, jumpZone);
    const floorMat = inCave
      ? this.caveFloorMaterial
      : inWaterfall
        ? this.waterfallFloorMaterial
        : this.snowMaterial;
    const snowMesh = new THREE.Mesh(snowGeo, floorMat);
    snowMesh.receiveShadow = true;
    group.add(snowMesh);

    // 1b. Massive Chasm abyss walls & glowing lip framing OR Dense Boulder Field
    if (jumpZone) {
      if (jumpZone.kind === 'chasm') {
        this.addChasmAbyssStructure(group, jumpZone.gapStartS, jumpZone.gapEndS, trackHalf);
      } else {
        this.populateBoulderField(group, jumpZone.gapStartS, jumpZone.gapEndS, chunkIndex);
      }
    }

    // 2. Flanking cliffs OR Frozen Waterfall towering ice walls OR vaulted Ice Cavern Tunnel
    if (inCave) {
      const tunnelGeo = this.buildCaveTunnelGeometry(startS, endS, trackHalf);
      const tunnelMesh = new THREE.Mesh(tunnelGeo, this.caveTunnelMaterial);
      tunnelMesh.receiveShadow = true;
      group.add(tunnelMesh);

      // Decorative glowing crystal veins & high ceiling icicles along the cavern walls
      this.populateCaveDetails(group, startS, endS, chunkIndex);

      // Sculpted glacial portal arch at cave entrance or exit
      if (!isCaveChunk(chunkIndex - 1)) {
        this.addCavePortalArch(group, startS, trackHalf);
      }
      if (!isCaveChunk(chunkIndex + 1)) {
        this.addCavePortalArch(group, endS, trackHalf);
      }
    } else if (inWaterfall) {
      // Towering shimmering vertical frozen waterfall ice walls flanking both sides of the gorge
      const wfGeo = this.buildWaterfallWallsGeometry(startS, endS, trackHalf);
      const wfMesh = new THREE.Mesh(wfGeo, this.waterfallWallMaterial);
      wfMesh.receiveShadow = true;
      group.add(wfMesh);

      this.populateWaterfallDetails(group, startS, endS, chunkIndex, trackHalf);
    } else {
      const dropSide = inMega ? getMegaAvalancheDropSide((startS + endS) * 0.5) : 0;
      const cliffGeo = this.buildCliffSidesGeometry(startS, endS, trackHalf, dropSide);
      const cliffMesh = new THREE.Mesh(cliffGeo, this.cliffMaterial);
      cliffMesh.receiveShadow = true;
      cliffMesh.castShadow = false;
      group.add(cliffMesh);

      this.populateSideProps(group, startS, endS, chunkIndex, dropSide);
    }

    return { group, startS, endS };
  }

  private buildCaveTunnelGeometry(startS: number, endS: number, trackHalf: number): THREE.BufferGeometry {
    const rows = CHUNK_SUBDIVS;
    const archSegments = 14; // Smoother sculpted glacial cavern arch
    const positions: number[] = [];
    const uvs: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];

    for (let r = 0; r <= rows; r++) {
      const t = r / rows;
      const s = startS + (endS - startS) * t;
      const cx = trackCenterX(s);
      const cy = trackY(s);

      for (let c = 0; c <= archSegments; c++) {
        const u = c / archSegments; // 0 (left base) -> 0.5 (roof crown) -> 1 (right base)
        const angle = Math.PI * (1 - u); // PI -> 0
        const cosA = Math.cos(angle);
        const sinA = Math.sin(angle);

        // Organic sculpted crystal cavern ribs
        const rib =
          c === 0 || c === archSegments
            ? 0
            : Math.sin(s * 0.28 + c * 1.6) * 0.62 + Math.cos(s * 0.52 - c * 2.1) * 0.32;

        const rx = trackHalf + 0.55 + Math.abs(sinA) * 0.8 + rib * 0.45;
        const ry = CAVE_CEILING_HEIGHT + rib * 0.55;

        const x = cx + cosA * rx;
        const y = cy + 0.45 + sinA * ry;
        const z = -s;
        positions.push(x, y, z);
        uvs.push(u * 3.0, s * 0.14);

        // Glacial blue/cyan cavern palette: deep sapphire lower walls, bright ice-cyan upper arch
        const heightFrac = sinA;
        const facetBright = Math.max(0, Math.min(1, 0.5 + rib * 0.35));
        const cr = 0.14 + heightFrac * 0.24 + facetBright * 0.14;
        const cg = 0.42 + heightFrac * 0.34 + facetBright * 0.16;
        const cb = 0.72 + heightFrac * 0.22 + facetBright * 0.06;
        colors.push(cr, cg, cb);
      }
    }

    const stride = archSegments + 1;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < archSegments; c++) {
        const a = r * stride + c;
        const b = a + 1;
        const d = (r + 1) * stride + c;
        const e = d + 1;
        indices.push(a, d, b);
        indices.push(b, d, e);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colors), 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  private addCavePortalArch(group: THREE.Group, s: number, trackHalf: number): void {
    const cx = trackCenterX(s);
    const cy = trackY(s);
    const yaw = trackYaw(s);

    const portal = new THREE.Group();
    portal.position.set(cx, cy, -s);
    portal.rotation.y = yaw;

    // Sculpted ice-rock pillars + overhead snow-crusted brow
    const archNodes = 9;
    for (let i = 0; i <= archNodes; i++) {
      const u = i / archNodes;
      const angle = Math.PI * (1 - u);
      const px = Math.cos(angle) * (trackHalf + 0.85);
      const py = 0.5 + Math.sin(angle) * (CAVE_CEILING_HEIGHT + 0.65);

      const block = new THREE.Mesh(this.crystalClusterGeo, this.caveCrystalMaterial);
      block.position.set(px, py, 0);
      block.scale.set(1.6 + Math.sin(i * 1.7) * 0.4, 2.0 + Math.cos(i * 2.1) * 0.45, 1.8);
      block.rotation.set(i * 0.4, i * 0.7, angle - Math.PI / 2);
      portal.add(block);
    }

    // Hanging decorative icicles along the portal brow (high enough for clean clearance)
    for (let i = -3; i <= 3; i++) {
      const icicle = new THREE.Mesh(this.icicleGeo, this.caveCrystalMaterial);
      const x = i * 1.45;
      const archY = Math.sqrt(Math.max(0.2, 1 - (x / (trackHalf + 1.0)) ** 2)) * CAVE_CEILING_HEIGHT;
      icicle.position.set(x, archY - 0.55, 0.35);
      const sc = 0.7 + (Math.abs(i) % 2) * 0.35;
      icicle.scale.set(sc * 0.75, sc, sc * 0.75);
      portal.add(icicle);
    }

    group.add(portal);
  }

  private populateCaveDetails(group: THREE.Group, startS: number, endS: number, chunkIndex: number): void {
    let seed = (chunkIndex * 48271) ^ 0x5bd1e995;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) | 0;
      return ((seed >>> 0) % 10000) / 10000;
    };

    const steps = 6;
    for (let i = 0; i < steps; i++) {
      const s = startS + (i + 0.2 + rand() * 0.6) * ((endS - startS) / steps);
      const cx = trackCenterX(s);
      const cy = trackY(s);

      // Glowing glacial crystals embedded in both cave walls (provides vibrant ambient landmark cues)
      for (const side of [-1, 1] as const) {
        const crystal = new THREE.Mesh(this.crystalClusterGeo, this.caveCrystalMaterial);
        const h = 1.6 + rand() * 2.8;
        crystal.position.set(cx + side * (TRACK_HALF_WIDTH + 1.55), cy + h, -s);
        const sc = 0.65 + rand() * 0.65;
        crystal.scale.set(sc * 0.8, sc * 1.55, sc * 0.8);
        crystal.rotation.set((rand() - 0.5) * 0.5, rand() * Math.PI, -side * (0.45 + rand() * 0.35));
        group.add(crystal);
      }

      // Decorative high ceiling icicles (above y=5.5m so they never collide with player or block camera)
      const icicleLat = (rand() * 2 - 1) * (TRACK_HALF_WIDTH - 1.2);
      const icicle = new THREE.Mesh(this.icicleGeo, this.caveCrystalMaterial);
      icicle.position.set(cx + icicleLat, cy + CAVE_CEILING_HEIGHT - 0.55, -s);
      const sc = 0.55 + rand() * 0.55;
      icicle.scale.set(sc * 0.7, sc, sc * 0.7);
      group.add(icicle);
    }
  }

  private buildSnowRibbonGeometry(
    startS: number,
    endS: number,
    halfW: number,
    jumpZone: SlopeJumpZone | null = null
  ): THREE.BufferGeometry {
    const rows = CHUNK_SUBDIVS;
    const cols = 10;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const rowS: number[] = [];

    for (let r = 0; r <= rows; r++) {
      const t = r / rows;
      const s = startS + (endS - startS) * t;
      rowS.push(s);
      const cx = trackCenterX(s);
      const cy = trackY(s);

      for (let c = 0; c <= cols; c++) {
        const u = c / cols;
        const normX = (u - 0.5) * 2;
        const x = cx + normX * halfW;
        const edgeBank = Math.pow(Math.abs(normX), 3.2) * 0.85;
        const y = cy + edgeBank;
        const z = -s;

        positions.push(x, y, z);
        uvs.push(u * 2.4, s * 0.16);
      }
    }

    const stride = cols + 1;
    for (let r = 0; r < rows; r++) {
      // Split the snow ribbon wide open across massive chasm jump zones!
      if (jumpZone && jumpZone.kind === 'chasm') {
        const midS = (rowS[r] + rowS[r + 1]) * 0.5;
        if (midS > jumpZone.gapStartS && midS < jumpZone.gapEndS) {
          continue;
        }
      }
      for (let c = 0; c < cols; c++) {
        const a = r * stride + c;
        const b = a + 1;
        const d = (r + 1) * stride + c;
        const e = d + 1;
        indices.push(a, b, d);
        indices.push(b, e, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  private addChasmAbyssStructure(
    group: THREE.Group,
    gapStartS: number,
    gapEndS: number,
    halfW: number
  ): void {
    const abyssDepth = 38.0;
    const cols = 10;
    const positions: number[] = [];
    const uvs: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];

    const addVerticalWall = (s: number, flipNormal: boolean) => {
      const cx = trackCenterX(s);
      const cy = trackY(s);
      const baseV = positions.length / 3;
      const vSteps = 5;
      for (let vr = 0; vr <= vSteps; vr++) {
        const vf = vr / vSteps; // 0 = top snow lip, 1 = deep abyss bottom
        const yDrop = vf * abyssDepth;
        for (let c = 0; c <= cols; c++) {
          const u = c / cols;
          const normX = (u - 0.5) * 2;
          const edgeBank = Math.pow(Math.abs(normX), 3.2) * 0.85 * (1 - vf * 0.6);
          const jagZ = vf > 0 ? Math.sin(c * 2.1 + vf * 7.0) * 0.65 : 0;
          const x = cx + normX * (halfW + vf * 1.4);
          const y = cy + edgeBank - yDrop;
          const z = -s + jagZ;
          positions.push(x, y, z);
          uvs.push(u * 2.5, vf * 3.0);
          // Icy snow rim transitioning into deep cobalt-midnight chasm abyss
          const cr = 0.72 * Math.pow(1 - vf, 2.2) + 0.04;
          const cg = 0.86 * Math.pow(1 - vf, 1.8) + 0.09;
          const cb = 0.96 * Math.pow(1 - vf, 1.3) + 0.16;
          colors.push(cr, cg, cb);
        }
      }
      const stride = cols + 1;
      for (let vr = 0; vr < vSteps; vr++) {
        for (let c = 0; c < cols; c++) {
          const a = baseV + vr * stride + c;
          const b = a + 1;
          const d = baseV + (vr + 1) * stride + c;
          const e = d + 1;
          if (flipNormal) {
            indices.push(a, d, b);
            indices.push(b, d, e);
          } else {
            indices.push(a, b, d);
            indices.push(b, e, d);
          }
        }
      }
    };

    // Near drop-off wall & far landing cliff wall
    addVerticalWall(gapStartS, false);
    addVerticalWall(gapEndS, true);

    // Deep misty abyss floor 38m below so looking down reads as a dramatic glacial crevasse
    const floorBase = positions.length / 3;
    const cx0 = trackCenterX(gapStartS);
    const cy0 = trackY(gapStartS) - abyssDepth;
    const cx1 = trackCenterX(gapEndS);
    const cy1 = trackY(gapEndS) - abyssDepth;
    const floorHalf = halfW + 4.5;
    positions.push(
      cx0 - floorHalf, cy0, -gapStartS + 1.5,
      cx0 + floorHalf, cy0, -gapStartS + 1.5,
      cx1 - floorHalf, cy1, -gapEndS - 1.5,
      cx1 + floorHalf, cy1, -gapEndS - 1.5
    );
    uvs.push(0, 0, 1, 0, 0, 1, 1, 1);
    for (let k = 0; k < 4; k++) {
      colors.push(0.03, 0.08, 0.16);
    }
    indices.push(floorBase, floorBase + 1, floorBase + 2);
    indices.push(floorBase + 1, floorBase + 3, floorBase + 2);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const abyssMesh = new THREE.Mesh(geo, this.chasmAbyssMaterial);
    group.add(abyssMesh);

    // Glowing cyan ice-rim framing along both near & far chasm edges for crisp sightline readability
    const rimGeo = new THREE.BoxGeometry(halfW * 2.0, 0.18, 0.42);
    for (const rimS of [gapStartS, gapEndS]) {
      const rim = new THREE.Mesh(rimGeo, this.chasmRimMaterial);
      rim.position.set(trackCenterX(rimS), trackY(rimS) + 0.12, -rimS);
      rim.rotation.y = trackYaw(rimS);
      group.add(rim);
    }
  }

  private populateBoulderField(
    group: THREE.Group,
    gapStartS: number,
    gapEndS: number,
    chunkIndex: number
  ): void {
    const template = this.boulderTemplate ?? this.cliffRockTemplate;
    if (!template) return;

    let seed = (chunkIndex * 92821) ^ 0x3c6ef372;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) | 0;
      return ((seed >>> 0) % 10000) / 10000;
    };

    // Pack 4 staggered rows of dramatic jagged boulders across the slope for the player to soar over!
    const rows = 4;
    const cols = 4;
    for (let r = 0; r < rows; r++) {
      const s = gapStartS + 1.5 + (r / Math.max(1, rows - 1)) * (gapEndS - gapStartS - 3.0);
      const cx = trackCenterX(s);
      const cy = trackY(s);
      for (let c = 0; c < cols; c++) {
        const lat = -4.2 + (c / (cols - 1)) * 8.4 + (rand() - 0.5) * 1.1;
        const b = template.clone();
        const sc = 0.62 + rand() * 0.34;
        b.position.set(cx + lat, cy - 0.18, -(s + (rand() - 0.5) * 1.6));
        b.scale.set(sc * 1.05, sc * (0.58 + rand() * 0.22), sc * 1.0);
        b.rotation.set((rand() - 0.5) * 0.3, rand() * Math.PI * 2, (rand() - 0.5) * 0.3);
        group.add(b);
      }
    }
  }

  private buildWaterfallWallsGeometry(
    startS: number,
    endS: number,
    trackHalf: number
  ): THREE.BufferGeometry {
    const rows = CHUNK_SUBDIVS;
    const positions: number[] = [];
    const uvs: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];

    // Sheer vertical frozen-waterfall profile rising 22m tall right beside the icy corridor
    const wfProfile: [number, number, number][] = [
      [0.0, 0.72, 0.25],
      [0.65, 4.2, 0.55],
      [0.95, 10.5, 0.78],
      [1.35, 17.8, 0.92],
      [4.2, 23.0, 1.0],
      [14.0, 21.0, 0.75],
    ];

    const addWall = (side: -1 | 1) => {
      const baseVertex = positions.length / 3;
      const cols = wfProfile.length;

      for (let r = 0; r <= rows; r++) {
        const t = r / rows;
        const s = startS + (endS - startS) * t;
        const cx = trackCenterX(s);
        const cy = trackY(s);

        for (let c = 0; c < cols; c++) {
          const [outX, dY, iceLum] = wfProfile[c];
          // Vertical frozen-cascade flutes along the towering ice wall
          const flute =
            c === 0
              ? 0
              : Math.sin(s * 0.85 + side * 1.3) * 0.55 + Math.cos(s * 1.75 - c * 0.9) * 0.28;
          const x = cx + side * (trackHalf - 0.1 + outX + flute * 0.5);
          const y = cy + dY + (c > 0 ? Math.sin(s * 0.45 + c) * 0.45 : 0.04);
          const z = -s;
          positions.push(x, y, z);
          uvs.push(s * 0.22, c * 0.75);

          // Luminous glacial ice palette: sapphire-teal base -> shimmering frosted aqua/white frozen cascade
          const ribGlow = Math.max(0, flute * 0.22);
          const cr = Math.min(1, 0.16 + iceLum * 0.58 + ribGlow);
          const cg = Math.min(1, 0.52 + iceLum * 0.42 + ribGlow);
          const cb = Math.min(1, 0.82 + iceLum * 0.18);
          colors.push(cr, cg, cb);
        }
      }

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols - 1; c++) {
          const a = baseVertex + r * cols + c;
          const b = a + 1;
          const d = baseVertex + (r + 1) * cols + c;
          const e = d + 1;
          if (side === 1) {
            indices.push(a, b, d);
            indices.push(b, e, d);
          } else {
            indices.push(a, d, b);
            indices.push(b, d, e);
          }
        }
      }
    };

    addWall(-1);
    addWall(1);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  private populateWaterfallDetails(
    group: THREE.Group,
    startS: number,
    endS: number,
    chunkIndex: number,
    trackHalf: number
  ): void {
    let seed = (chunkIndex * 61519) ^ 0x7f4a7c15;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) | 0;
      return ((seed >>> 0) % 10000) / 10000;
    };

    // Sculpted frozen waterfall ice columns & shimmering curtain icicles hugging the flanking walls
    const steps = 6;
    for (let i = 0; i < steps; i++) {
      const s = startS + (i + 0.15 + rand() * 0.7) * ((endS - startS) / steps);
      const cx = trackCenterX(s);
      const cy = trackY(s);

      for (const side of [-1, 1] as const) {
        const pillar = new THREE.Mesh(this.waterfallPillarGeo, this.waterfallColumnMaterial);
        const scX = 0.72 + rand() * 0.55;
        const scY = 0.75 + rand() * 0.45;
        pillar.scale.set(scX, scY, scX);
        pillar.position.set(cx + side * (trackHalf + 0.55), cy + scY * 8.5, -s);
        pillar.rotation.y = rand() * Math.PI;
        group.add(pillar);

        // Decorative high overhanging wall icicles well clear of the playable track
        const icicle = new THREE.Mesh(this.icicleGeo, this.waterfallColumnMaterial);
        const iSc = 1.1 + rand() * 0.9;
        icicle.scale.set(iSc * 0.85, iSc * 1.45, iSc * 0.85);
        icicle.position.set(cx + side * (trackHalf - 0.15), cy + 10.5 + rand() * 5.0, -s);
        group.add(icicle);
      }
    }
  }

  private buildCliffSidesGeometry(
    startS: number,
    endS: number,
    trackHalf: number,
    dropSide: -1 | 0 | 1 = 0
  ): THREE.BufferGeometry {
    const rows = CHUNK_SUBDIVS;
    const positions: number[] = [];
    const uvs: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];

    const normalProfile: [number, number, number][] = [
      [0.0, 0.34, 1.0],
      [3.2, 2.3, 0.82],
      [9.5, 9.2, 0.24],
      [18.0, 17.5, 0.68],
      [34.0, 8.0, 0.18],
    ];

    // Sheer dizzying cliffside abyss drop-off on the exposed side during Mega-Avalanche
    const abyssProfile: [number, number, number][] = [
      [0.0, 0.28, 0.96],
      [1.4, -2.2, 0.45],
      [3.2, -11.5, 0.12],
      [7.5, -24.0, 0.08],
      [18.0, -34.0, 0.05],
    ];

    // Towering glacial cliff wall on the inland side during Mega-Avalanche
    const megaWallProfile: [number, number, number][] = [
      [0.0, 0.42, 1.0],
      [2.6, 4.5, 0.68],
      [6.8, 15.5, 0.24],
      [14.0, 26.0, 0.74],
      [28.0, 18.0, 0.28],
    ];

    const addSide = (side: -1 | 1) => {
      const profile =
        dropSide === 0 ? normalProfile : side === dropSide ? abyssProfile : megaWallProfile;
      const isAbyss = dropSide !== 0 && side === dropSide;
      const baseVertex = positions.length / 3;
      const cols = profile.length;

      for (let r = 0; r <= rows; r++) {
        const t = r / rows;
        const s = startS + (endS - startS) * t;
        const cx = trackCenterX(s);
        const cy = trackY(s);

        for (let c = 0; c < cols; c++) {
          const [outX, dY, snowWeight] = profile[c];
          const edgeWave =
            Math.sin(s * 0.24 + side * 1.4) * 0.42 + Math.cos(s * 0.53 - side * 0.8) * 0.22;
          const noise =
            c === 0
              ? edgeWave
              : Math.sin(s * 0.19 + c * 2.3 + side * 1.7) * 1.4 +
                Math.cos(s * 0.37 - c * 1.1) * 0.85;
          const x =
            c === 0
              ? cx + side * (trackHalf - 0.52 + edgeWave * 0.55)
              : cx + side * (trackHalf - 0.35 + outX + Math.max(0, noise * 0.55));
          const y = cy + dY + (c > 0 ? noise * (isAbyss ? 1.8 : 1.35) : Math.max(-0.08, edgeWave * 0.14));
          const z = -s;
          positions.push(x, y, z);
          uvs.push(c * 0.85, s * 0.12);

          if (c === 0) {
            colors.push(0.96, 0.99, 1.0);
          } else {
            const snow = Math.max(0, Math.min(1, snowWeight + (noise > 0.55 ? 0.35 : -0.1)));
            // Deeper glacial blue-slate tint on cliffside Mega-Avalanche walls
            const cr = (dropSide !== 0 ? 0.20 : 0.28) + snow * 0.68;
            const cg = (dropSide !== 0 ? 0.28 : 0.35) + snow * 0.62;
            const cb = (dropSide !== 0 ? 0.44 : 0.46) + snow * 0.52;
            colors.push(cr, cg, cb);
          }
        }
      }

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols - 1; c++) {
          const a = baseVertex + r * cols + c;
          const b = a + 1;
          const d = baseVertex + (r + 1) * cols + c;
          const e = d + 1;
          if (side === 1) {
            indices.push(a, b, d);
            indices.push(b, e, d);
          } else {
            indices.push(a, d, b);
            indices.push(b, d, e);
          }
        }
      }
    };

    addSide(-1);
    addSide(1);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  private populateSideProps(
    group: THREE.Group,
    startS: number,
    endS: number,
    chunkIndex: number,
    dropSide: -1 | 0 | 1 = 0
  ): void {
    if (!this.pineTemplate && !this.cliffRockTemplate) return;

    let seed = (chunkIndex * 73856093) ^ 0x9e3779b9;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) | 0;
      return ((seed >>> 0) % 10000) / 10000;
    };

    const steps = 6;
    for (let i = 0; i < steps; i++) {
      const s = startS + (i + rand() * 0.75) * ((endS - startS) / steps);
      const cx = trackCenterX(s);
      const cy = trackY(s);

      for (const side of [-1, 1] as const) {
        // Keep the sheer abyss cliffside open and dizzying (no floating trees!)
        if (dropSide !== 0 && side === dropSide) continue;

        const pick = rand();
        if (pick < 0.68 && this.pineTemplate && dropSide === 0) {
          const tree = this.pineTemplate.clone();
          const offset = TRACK_HALF_WIDTH + 2.4 + rand() * 5.2;
          const heightBoost = 0.6 + (offset - TRACK_HALF_WIDTH) * 0.42;
          const scale = 0.85 + rand() * 0.8;
          tree.position.set(cx + side * offset, cy + heightBoost, -s);
          tree.scale.setScalar(scale);
          tree.rotation.y = rand() * Math.PI * 2;
          group.add(tree);
        } else if (this.cliffRockTemplate) {
          const rock = this.cliffRockTemplate.clone();
          const offset = TRACK_HALF_WIDTH + 3.0 + rand() * 5.2;
          const heightBoost = 0.5 + (offset - TRACK_HALF_WIDTH) * (dropSide !== 0 ? 0.62 : 0.35);
          const scale = (dropSide !== 0 ? 1.05 : 0.75) + rand() * 0.85;
          rock.position.set(cx + side * offset, cy + heightBoost, -s);
          rock.scale.set(scale, scale * (0.9 + rand() * 0.5), scale);
          rock.rotation.y = rand() * Math.PI * 2;
          group.add(rock);
        }
      }
    }
  }

  private disposeChunk(chunk: TrackChunk): void {
    this.scene.remove(chunk.group);
    chunk.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        if (
          obj.material === this.snowMaterial ||
          obj.material === this.caveFloorMaterial ||
          obj.material === this.waterfallFloorMaterial ||
          obj.material === this.waterfallWallMaterial ||
          obj.material === this.cliffMaterial ||
          obj.material === this.chasmAbyssMaterial ||
          obj.material === this.chasmRimMaterial ||
          obj.material === this.caveTunnelMaterial
        ) {
          obj.geometry.dispose();
        }
      }
    });
  }
}
