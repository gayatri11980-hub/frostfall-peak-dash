import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import {
  AVALANCHE_CATCH_GAP,
  AVALANCHE_MAX_GAP,
  AVALANCHE_START_GAP,
  BASE_SPEED,
  DramaticCamKind,
  EscapePhase,
  GameState,
  MAX_SPEED,
  PowerupKind,
  ScreenState,
  TRACK_HALF_WIDTH,
  TrickKind,
  WeatherPhase,
} from './types';
import {
  PersistedRecords,
  loadRecords,
  registerAutoSave,
  saveBestDistance,
  saveHighestUnlockedLevel,
  saveMuted,
  savePendingFlares,
  saveRecords,
} from './platform';
import { REWARD_IDS, ytPlayables } from './ytPlayables';
import { LocalizedStrings, resolveStrings } from './i18n';
import { AudioManager } from './audio';
import { InputManager } from './input';
import {
  ATMOSPHERE_PALETTES,
  LevelConfig,
  TOTAL_DEFINED_LEVELS,
  WEATHER_LABELS,
  computeTargetWeather,
  getLevelConfig,
} from './levels';
import {
  MountainTrack,
  getCaveBlend,
  getEscapeRampS,
  getFirstWaterfallStartS,
  getMegaAvalancheBlend,
  getMegaAvalancheDropSide,
  getMegaAvalancheStartS,
  getSlopeJumpZoneAtS,
  getWaterfallBlend,
  isCaveDistance,
  isMegaAvalancheDistance,
  isOverChasm,
  isWaterfallDistance,
  trackCenterX,
  trackSlopePitch,
  trackWorldPos,
  trackY,
  trackYaw,
} from './track';
import { RunnerCharacter } from './runner';
import { AvalancheWall } from './avalanche';
import { SnowParticleSystem } from './particles';
import { HazardManager } from './hazards';
import { PowerupManager } from './powerups';
import { YetiHazardSystem } from './yeti';
import { RescueHelicopterSystem } from './helicopter';
import { FlareGunSystem } from './flares';
import { FrostVignetteOverlay } from './frostOverlay';

function createAlpineSkyDome(): THREE.Mesh {
  const skyGeo = new THREE.SphereGeometry(420, 40, 24);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color('#102a56') },
      midColor: { value: new THREE.Color('#4f8dc4') },
      horizonColor: { value: new THREE.Color('#ffcfb0') },
      bottomColor: { value: new THREE.Color('#c2d8ee') },
      sunColor: { value: new THREE.Color('#ffe7c4') },
      sunDir: { value: new THREE.Vector3(0.45, 0.52, -0.35).normalize() },
      uTime: { value: 0 },
      uAurora: { value: 0 },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = position;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 midColor;
      uniform vec3 horizonColor;
      uniform vec3 bottomColor;
      uniform vec3 sunColor;
      uniform vec3 sunDir;
      uniform float uTime;
      uniform float uAurora;
      varying vec3 vWorldPos;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      void main() {
        vec3 dir = normalize(vWorldPos);
        float h = dir.y;
        vec3 col;
        if (h >= 0.0) {
          float t1 = smoothstep(0.0, 0.24, h);
          float t2 = smoothstep(0.18, 0.78, h);
          col = mix(horizonColor, midColor, t1);
          col = mix(col, topColor, t2);

          // High-altitude windswept alpine cirrus cloud wisps
          vec2 cloudUv = dir.xz / (h + 0.24) * 1.45 + vec2(uTime * 0.008, -uTime * 0.004);
          float n = vnoise(cloudUv * 2.2) * 0.6 + vnoise(cloudUv * 5.1) * 0.4;
          float cloudMask = smoothstep(0.56, 0.88, n) * smoothstep(0.02, 0.22, h) * (1.0 - smoothstep(0.55, 0.92, h));
          col = mix(col, mix(vec3(1.0, 0.96, 0.92), horizonColor, 0.35), cloudMask * 0.42);

          // Shimmering polar aurora curtains for high-altitude Aurora Ridge levels
          if (uAurora > 0.01) {
            float wave = sin(dir.x * 4.2 + uTime * 0.45 + sin(dir.z * 2.4 - uTime * 0.25)) * 0.5 + 0.5;
            float band = smoothstep(0.16, 0.42, h) * (1.0 - smoothstep(0.52, 0.85, h));
            float curtain = pow(wave, 2.4) * band * uAurora;
            vec3 auroraCol = mix(vec3(0.14, 0.95, 0.72), vec3(0.45, 0.52, 1.0), smoothstep(0.22, 0.68, h));
            col += auroraCol * curtain * 0.62;
          }
        } else {
          col = mix(horizonColor, bottomColor, smoothstep(0.0, -0.35, h));
        }

        // Crisp alpine sun disc + Mie atmospheric halo + volumetric crepuscular rays
        float sunDot = max(dot(dir, sunDir), 0.0);
        float rayAngle = atan(dir.y - sunDir.y, dir.x - sunDir.x);
        float rays = 0.5 + 0.5 * sin(rayAngle * 11.0 + uTime * 0.15) * cos(rayAngle * 7.0 - 0.6);
        col += sunColor * pow(sunDot, 10.0) * (0.28 + rays * 0.18);
        col += mix(sunColor, vec3(1.0), 0.55) * pow(sunDot, 120.0) * 0.95;

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  return new THREE.Mesh(skyGeo, skyMat);
}

function createVolumetricSunbeams(): { group: THREE.Group; mat: THREE.ShaderMaterial } {
  const group = new THREE.Group();
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uOpacity: { value: 0.13 },
      uColor: { value: new THREE.Color('#ffe4bd') },
      uTime: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      uniform vec3 uColor;
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        float sideFade = sin(vUv.x * 3.14159265);
        float vertFade = smoothstep(0.0, 0.32, vUv.y) * (1.0 - smoothstep(0.52, 1.0, vUv.y));
        // Fine crepuscular ray striations drifting softly through alpine air
        float rayStripes = 0.72 + 0.28 * sin(vUv.x * 16.0 + uTime * 0.22) * cos(vUv.x * 9.0 - uTime * 0.14);
        float shimmer = 0.88 + 0.12 * sin(vUv.y * 6.0 - uTime * 0.65);
        float alpha = pow(sideFade, 2.35) * vertFade * rayStripes * shimmer * uOpacity;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  });

  const beamGeo = new THREE.PlaneGeometry(14, 78);
  const configs = [
    { x: -26, y: 27, z: -56, rotZ: -0.43, scaleX: 1.05 },
    { x: -12, y: 29, z: -46, rotZ: -0.45, scaleX: 1.25 },
    { x: 6, y: 31, z: -68, rotZ: -0.46, scaleX: 1.50 },
    { x: 22, y: 29, z: -88, rotZ: -0.42, scaleX: 1.35 },
    { x: 38, y: 32, z: -110, rotZ: -0.40, scaleX: 1.45 },
  ];
  for (const cfg of configs) {
    const beam = new THREE.Mesh(beamGeo, mat);
    beam.position.set(cfg.x, cfg.y, cfg.z);
    beam.rotation.z = cfg.rotZ;
    beam.scale.x = cfg.scaleX;
    group.add(beam);
  }
  return { group, mat };
}

function createAlpineEnvMap(renderer: THREE.WebGLRenderer): THREE.Texture {
  const w = 2048;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, '#0a2248');
  grad.addColorStop(0.28, '#468ac4');
  grad.addColorStop(0.47, '#ffe2c6');
  grad.addColorStop(0.52, '#dcf0fc');
  grad.addColorStop(0.75, '#729ec4');
  grad.addColorStop(1.0, '#223c5c');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Crisp high-res alpine mountain horizon reflection band for realistic mirrored ski goggles, helmet & ice
  ctx.fillStyle = 'rgba(28, 52, 82, 0.48)';
  ctx.beginPath();
  ctx.moveTo(0, h * 0.52);
  for (let x = 0; x <= w; x += 16) {
    const u = x / w;
    const ridgeY =
      h * 0.52 -
      Math.abs(Math.sin(u * Math.PI * 6.0)) * 96 -
      Math.abs(Math.cos(u * Math.PI * 15.0)) * 42 -
      Math.abs(Math.sin(u * Math.PI * 29.0)) * 14;
    ctx.lineTo(x, ridgeY);
  }
  ctx.lineTo(w, h * 0.56);
  ctx.lineTo(0, h * 0.56);
  ctx.closePath();
  ctx.fill();

  // Golden alpine sun disc + crisp corona for high-definition specular reflections
  const sunGrad = ctx.createRadialGradient(w * 0.65, h * 0.34, 6, w * 0.65, h * 0.34, 180);
  sunGrad.addColorStop(0, 'rgba(255, 253, 242, 1.0)');
  sunGrad.addColorStop(0.18, 'rgba(255, 244, 214, 0.92)');
  sunGrad.addColorStop(0.45, 'rgba(255, 228, 182, 0.50)');
  sunGrad.addColorStop(1, 'rgba(255, 220, 175, 0.0)');
  ctx.fillStyle = sunGrad;
  ctx.fillRect(0, 0, w, h);

  const equirect = new THREE.CanvasTexture(canvas);
  equirect.mapping = THREE.EquirectangularReflectionMapping;
  equirect.colorSpace = THREE.SRGBColorSpace;

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromEquirectangular(equirect).texture;
  pmrem.dispose();
  equirect.dispose();
  return envTex;
}

interface SafeRendererResult {
  renderer: THREE.WebGLRenderer;
  canvas: HTMLCanvasElement;
  reducedQuality: boolean;
}

function createFreshCanvas(oldCanvas: HTMLCanvasElement): HTMLCanvasElement {
  const fresh = document.createElement('canvas');
  fresh.id = oldCanvas.id || 'game-canvas';
  fresh.className = oldCanvas.className;
  if (oldCanvas.parentNode) {
    oldCanvas.parentNode.replaceChild(fresh, oldCanvas);
  } else {
    document.body.prepend(fresh);
  }
  return fresh;
}

function createSafeWebGLRenderer(
  initialCanvas: HTMLCanvasElement
): { result: SafeRendererResult | null; error?: unknown } {
  let currentCanvas = initialCanvas;
  let lastError: unknown;

  const attempts: Array<{
    name: string;
    reducedQuality: boolean;
    freshCanvas: boolean;
    create: (canvas: HTMLCanvasElement) => THREE.WebGLRenderer;
  }> = [
    {
      name: 'primary',
      reducedQuality: false,
      freshCanvas: false,
      create: (canvas) =>
        new THREE.WebGLRenderer({
          canvas,
          antialias: true,
          powerPreference: 'high-performance',
          failIfMajorPerformanceCaveat: false,
        }),
    },
    {
      name: 'fallback-default',
      reducedQuality: true,
      freshCanvas: true,
      create: (canvas) =>
        new THREE.WebGLRenderer({
          canvas,
          antialias: false,
          powerPreference: 'default',
          failIfMajorPerformanceCaveat: false,
        }),
    },
    {
      name: 'fallback-minimal',
      reducedQuality: true,
      freshCanvas: true,
      create: (canvas) =>
        new THREE.WebGLRenderer({
          canvas,
          antialias: false,
          alpha: false,
          depth: true,
          stencil: false,
          powerPreference: 'low-power',
          failIfMajorPerformanceCaveat: false,
        }),
    },
    {
      name: 'fallback-own-canvas',
      reducedQuality: true,
      freshCanvas: false,
      create: () => {
        const renderer = new THREE.WebGLRenderer({
          antialias: false,
          failIfMajorPerformanceCaveat: false,
        });
        const domCanvas = renderer.domElement;
        domCanvas.id = currentCanvas.id || 'game-canvas';
        domCanvas.className = currentCanvas.className;
        if (currentCanvas.parentNode) {
          currentCanvas.parentNode.replaceChild(domCanvas, currentCanvas);
        } else {
          document.body.prepend(domCanvas);
        }
        currentCanvas = domCanvas;
        return renderer;
      },
    },
  ];

  for (const attempt of attempts) {
    try {
      if (attempt.freshCanvas) {
        currentCanvas = createFreshCanvas(currentCanvas);
      }
      const renderer = attempt.create(currentCanvas);
      if (attempt.reducedQuality) {
        console.warn(`WebGLRenderer initialised with fallback profile (${attempt.name}).`);
      }
      return {
        result: {
          renderer,
          canvas: currentCanvas,
          reducedQuality: attempt.reducedQuality,
        },
      };
    } catch (err) {
      lastError = err;
    }
  }

  return { result: null, error: lastError };
}

class FrostfallGame {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private envMap: THREE.Texture;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private skyDome: THREE.Mesh;
  private skyMat: THREE.ShaderMaterial;
  private sunbeamGroup: THREE.Group;
  private sunbeamMat: THREE.ShaderMaterial;
  private hemiLight: THREE.HemisphereLight;
  private sunLight: THREE.DirectionalLight;
  private rimLight: THREE.DirectionalLight;
  private sunTarget = new THREE.Object3D();
  private fogExp: THREE.FogExp2;
  private timer = new THREE.Timer();
  private rafId: number | null = null;
  private disposed = false;

  // Dynamic atmospheric palette interpolation state (smoothly shifts across Dawn/Midday/Golden/Dusk/Aurora/Storm)
  private readonly curSkyTop = new THREE.Color(ATMOSPHERE_PALETTES.dawn.skyTop);
  private readonly curSkyMid = new THREE.Color(ATMOSPHERE_PALETTES.dawn.skyMid);
  private readonly curSkyHorizon = new THREE.Color(ATMOSPHERE_PALETTES.dawn.skyHorizon);
  private readonly curSkyBottom = new THREE.Color(ATMOSPHERE_PALETTES.dawn.skyBottom);
  private readonly curSunColor = new THREE.Color(ATMOSPHERE_PALETTES.dawn.sunColor);
  private readonly curBeamColor = new THREE.Color(ATMOSPHERE_PALETTES.dawn.sunbeamColor);
  private readonly outdoorBg = new THREE.Color(ATMOSPHERE_PALETTES.dawn.fogColor);
  private readonly caveBg = new THREE.Color('#0a243d');
  private readonly megaBg = new THREE.Color('#4a668a');
  private readonly outdoorFog = new THREE.Color(ATMOSPHERE_PALETTES.dawn.fogColor);
  private readonly caveFog = new THREE.Color('#0c2c4a');
  private readonly megaFog = new THREE.Color('#5a7799');
  private readonly outdoorHemiSky = new THREE.Color(ATMOSPHERE_PALETTES.dawn.hemiSky);
  private readonly caveHemiSky = new THREE.Color('#6ee7ff');
  private readonly megaHemiSky = new THREE.Color('#9ec4e8');
  private readonly outdoorHemiGround = new THREE.Color(ATMOSPHERE_PALETTES.dawn.hemiGround);
  private readonly caveHemiGround = new THREE.Color('#18486e');
  private readonly megaHemiGround = new THREE.Color('#243854');
  private readonly outdoorSun = new THREE.Color(ATMOSPHERE_PALETTES.dawn.sunLightColor);
  private readonly caveSun = new THREE.Color('#70dcff');
  private readonly megaSun = new THREE.Color('#d4e8ff');
  private readonly outdoorRim = new THREE.Color(ATMOSPHERE_PALETTES.dawn.rimColor);
  private readonly caveRim = new THREE.Color('#44f2ff');
  private readonly megaRim = new THREE.Color('#ff8e72');
  private readonly tmpColorA = new THREE.Color();
  private readonly tmpTargetColor = new THREE.Color();
  private curFogDensity = ATMOSPHERE_PALETTES.dawn.fogDensity;
  private curHemiIntensity = ATMOSPHERE_PALETTES.dawn.hemiIntensity;
  private curSunIntensity = ATMOSPHERE_PALETTES.dawn.sunIntensity;
  private curRimIntensity = ATMOSPHERE_PALETTES.dawn.rimIntensity;
  private curBeamOpacity = ATMOSPHERE_PALETTES.dawn.sunbeamOpacity;
  private curAurora = ATMOSPHERE_PALETTES.dawn.auroraIntensity;

  // Dynamic Alpine Weather System (Clear Alpine Sunlight <-> Heavy Snowstorm <-> Blinding Whiteout)
  private weatherPhase: WeatherPhase = 'clear';
  private weatherOverride: WeatherPhase | null = null;
  private weatherStorm01 = 0; // 0..1 overcast snowstorm blend
  private weatherWhiteout01 = 0; // 0..1 blinding whiteout blend
  private weatherBannerTimeout: number | null = null;
  private readonly stormSkyTop = new THREE.Color('#25364a');
  private readonly stormSkyMid = new THREE.Color('#4d627a');
  private readonly stormSkyHorizon = new THREE.Color('#8ea5bc');
  private readonly stormFogColor = new THREE.Color('#7b93ab');
  private readonly stormHemiSky = new THREE.Color('#b6cce0');
  private readonly stormSunColor = new THREE.Color('#d2e4f5');
  private readonly whiteoutSkyTop = new THREE.Color('#b8cde0');
  private readonly whiteoutSkyMid = new THREE.Color('#d2e2f0');
  private readonly whiteoutSkyHorizon = new THREE.Color('#eaf3fa');
  private readonly whiteoutFogColor = new THREE.Color('#dce9f4');
  private readonly whiteoutHemiSky = new THREE.Color('#eef7ff');
  private readonly whiteoutSunColor = new THREE.Color('#f4f9ff');
  private readonly tmpColorB = new THREE.Color();

  private audio: AudioManager;
  private input: InputManager;
  private track!: MountainTrack;
  private runner = new RunnerCharacter();
  private avalanche!: AvalancheWall;
  private particles!: SnowParticleSystem;
  private hazards!: HazardManager;
  private powerups!: PowerupManager;
  private yeti!: YetiHazardSystem;
  private helicopter!: RescueHelicopterSystem;
  private flares!: FlareGunSystem;
  private frostOverlay!: FrostVignetteOverlay;

  // Game state
  private screen: ScreenState = 'title';
  private paused = false;
  private hostPaused = false;
  private adPaused = false;
  private contextLost = false;
  private adInFlight = false;
  private lastInterstitialMs = 0;
  private completedRuns = 0;
  private revivedThisRun = false;
  private pendingFlares = 0;
  private strings: LocalizedStrings = resolveStrings('en');
  private unsubAudioChange: () => void = () => {};
  private unsubPause: () => void = () => {};
  private unsubResume: () => void = () => {};
  private unsubAutoSave: () => void = () => {};
  private playerS = 0;
  private lateralOffset = 0;
  private lateralVel = 0;
  private speed = BASE_SPEED;
  private jumpY = 0;
  private jumpVel = 0;
  private slideTimer = 0;
  private queuedAirSlide = false;
  private stumbleTimer = 0;
  private invulnTimer = 0;
  private iceSlideTimer = 0;
  private iceSlideBoostTimer = 0;
  private iceSlideKickTimer = 0;
  private glideAltitude = 0;
  private glidePitch = 0;
  private slopeIncline01 = 0.3;
  private activePowerup: PowerupKind | null = null;
  private powerupTimer = 0;
  private powerupMaxDuration = 1;
  private flareCharges = 0;
  private readonly maxFlareCharges = 3;
  private flareFireCooldown = 0;
  private flaresFired = 0;
  private flaresBlasted = 0;
  private frostVignetteIntensity = 0;
  private wasInCave = false;
  private wasInWaterfall = false;
  private waterfallMistAccum = 0;
  private wasInMegaAvalanche = false;
  private yetiActive = false;
  private yetiSnowballsActive = 0;
  private snowbankYetisActive = 0;
  private snowbankYetisDefeated = 0;
  private megaBoulderNearby01 = 0;
  private avalancheGap = AVALANCHE_START_GAP;
  private avalancheShockwaveTimer = 0;
  private readonly avalancheShockwaveDuration = 0.68;
  private avalancheShockwaveStrength = 0;
  private avalancheShockwaveCooldown = 0;
  private avalancheShockwaveCount = 0;
  private wasAvalancheCritical = false;
  private bonusScore = 0;
  private bestDistance = 0;
  private gameOverCause = '';
  private elapsedTime = 0;
  private cycleIndex = 0;

  // 60+ Level Progression State
  private currentLevel = 1;
  private highestUnlockedLevel = 1;
  private selectedLevel = 1;
  private levelConfig: LevelConfig = getLevelConfig(1);
  private levelStartS = 0;
  private levelTargetS = this.levelConfig.lengthMeters;
  private levelUpTimeout: number | null = null;

  // Endless Chopper Supply-Drop Checkpoint Sequence state
  private escapePhase: EscapePhase = 'none';
  private escaped = false;
  private escapePromptTimer = 0;
  private readonly escapePromptMax = 1.65;
  private grappleProgress = 0;
  private grappleStartPos = new THREE.Vector3();
  private liftoffTimer = 0;
  private escapeOrbitAngle = 0.55;
  private missedEscapeTimer = 0;

  // Snowboard Big Air & Chasm/Boulder-Field Ramp Jump state
  private inBigAir = false;
  private activeBigAirKind: 'standard' | 'chasm' | 'boulderField' = 'standard';
  private activeTrick: TrickKind | null = null;
  private trickTimer = 0;
  private trickDuration = 0.52;
  private trickCombo = 0;
  private trickCount = 0;
  private rampLaunchGrace = 0;

  // Dramatic Slow-Motion & Dynamic Freeze-Frame Camera state
  private dramaticCamKind: DramaticCamKind = 'none';
  private dramaticCamTimer = 0;
  private dramaticCamDuration = 0.72;
  private dramaticCamSide = 1;
  private dramaticCamCooldown = 0;
  private currentSlowMoFactor = 1.0;

  // Mountaineer Cold / Frost Breath / Shivering state
  private coldIntensity = 0.25;
  private shiverIntensity = 0;
  private breathTimer = 0.4;
  private bodyFrostAccum = 0;
  private readonly tmpMouthPos = new THREE.Vector3();
  private readonly tmpTorsoPos = new THREE.Vector3();

  // Cave Ice Crystals & Turbo Boost Meter state
  private crystalsCollected = 0;
  private turboCharge = 0; // 0..100
  private turboActive = false;
  private turboTimer = 0;
  private turboKickTimer = 0;
  private readonly turboMaxDuration = 3.6;

  // Camera dynamics & intensified shake / motion blur metrics
  private camBank = 0;
  private camFov = 64;
  private impactShake = 0;
  private currentShakeIntensity = 0;
  private currentMotionBlur = 0;
  private smoothCamPos = new THREE.Vector3(0, 5.2, 8.5);
  private smoothLookAt = new THREE.Vector3(0, 1.0, -14);
  private bootSprayAccum = 0;
  private snowTrackAccum = 0;
  private snowTrackFootSign = 1;
  private trailAccum = 0;

  // HUD elements
  private elHud = document.getElementById('hud')!;
  private elLevel = document.getElementById('hud-level')!;
  private elLevelTier = document.getElementById('hud-level-tier')!;
  private elLevelAlt = document.getElementById('hud-level-alt')!;
  private elLevelFill = document.getElementById('hud-level-fill')!;
  private elLevelUpBanner = document.getElementById('levelup-banner')!;
  private elLevelUpEyebrow = document.getElementById('levelup-eyebrow')!;
  private elLevelUpMain = document.getElementById('levelup-main')!;
  private elLevelUpSub = document.getElementById('levelup-sub')!;
  private elLevelUpStats = document.getElementById('levelup-stats')!;
  private elDistance = document.getElementById('hud-distance')!;
  private elBest = document.getElementById('hud-best')!;
  private elAvalancheMeter = document.getElementById('avalanche-meter')!;
  private elAvalancheDist = document.getElementById('hud-avalanche-dist')!;
  private elAvalancheFill = document.getElementById('hud-avalanche-fill')!;
  private elTurboMeter = document.getElementById('turbo-meter') as HTMLButtonElement;
  private elTurboStatus = document.getElementById('hud-turbo-status')!;
  private elTurboFill = document.getElementById('hud-turbo-fill')!;
  private elPowerupHud = document.getElementById('powerup-hud')!;
  private elPowerupName = document.getElementById('powerup-name')!;
  private elPowerupTime = document.getElementById('powerup-time')!;
  private elPowerupFill = document.getElementById('powerup-fill')!;
  private elFlareBtn = document.getElementById('flare-btn') as HTMLButtonElement;
  private elFlareTitle = document.getElementById('flare-title')!;
  private elFlarePrompt = document.getElementById('flare-prompt')!;
  private elFlarePips = Array.from(document.querySelectorAll('#flare-pips .flare-pip'));
  private elVignette = document.getElementById('frost-vignette')!;
  private elIceFrostCanvas = document.getElementById('ice-frost-overlay') as HTMLCanvasElement;
  private elRadialBlur = document.getElementById('radial-blur')!;
  private elSpeedLines = document.getElementById('speed-lines')!;
  private elSlowMoVignette = document.getElementById('slowmo-vignette')!;
  private elShockwaveOverlay = document.getElementById('shockwave-overlay')!;
  private elShockwaveRing = document.getElementById('shockwave-ring')!;
  private elPhaseBanner = document.getElementById('phase-banner')!;
  private elWeatherBanner = document.getElementById('weather-banner')!;
  private elCallout = document.getElementById('callout')!;
  private elEscapePrompt = document.getElementById('escape-prompt')!;
  private btnEscapeGrapple = document.getElementById('btn-escape-grapple') as HTMLButtonElement;
  private elEscapePromptFill = document.getElementById('escape-prompt-fill')!;
  private elEscapePromptSub = document.getElementById('escape-prompt-sub')!;
  private elTitleOverlay = document.getElementById('title-overlay')!;
  private elTitleTagline = document.getElementById('title-tagline');
  private elTitleBest = document.getElementById('title-best-badge')!;
  private elControlsHint = document.getElementById('controls-hint')!;
  private elHudLevelLabel = document.getElementById('hud-level-label');
  private elHudDistLabel = document.getElementById('hud-dist-label');
  private elHudBestLabel = document.getElementById('hud-best-label');
  private elHudAvalancheTitle = document.getElementById('hud-avalanche-title');
  private elHudTurboTitle = document.getElementById('hud-turbo-title');
  private elLevelModalTitle = document.getElementById('level-modal-title');
  private elLevelSelectOverlay = document.getElementById('level-select-overlay')!;
  private elLevelModalSub = document.getElementById('level-modal-sub')!;
  private elLevelTelemetry = document.getElementById('level-telemetry')!;
  private elTelemetryName = document.getElementById('telemetry-name')!;
  private elTelemetryMeta = document.getElementById('telemetry-meta')!;
  private elTelSpeedFill = document.getElementById('tel-speed-fill')!;
  private elTelHazardFill = document.getElementById('tel-hazard-fill')!;
  private elTelAvalancheFill = document.getElementById('tel-avalanche-fill')!;
  private elLevelGrid = document.getElementById('level-grid')!;
  private btnLevelSelect = document.getElementById('btn-level-select') as HTMLButtonElement;
  private btnGoLevels = document.getElementById('btn-go-levels') as HTMLButtonElement;
  private btnCloseLevels = document.getElementById('btn-close-levels') as HTMLButtonElement;
  private btnContinueHighest = document.getElementById('btn-continue-highest') as HTMLButtonElement;
  private btnLaunchSelected = document.getElementById('btn-launch-selected') as HTMLButtonElement;
  private elGameOverOverlay = document.getElementById('gameover-overlay')!;
  private elGameOverTitle = document.getElementById('gameover-title')!;
  private elGameOverCause = document.getElementById('gameover-cause')!;
  private elGoLevelLabel = document.getElementById('go-level-label');
  private elGoScoreLabel = document.getElementById('go-score-label');
  private elGoBestLabel = document.getElementById('go-best-label');
  private elGoLevel = document.getElementById('go-level')!;
  private elGoScore = document.getElementById('go-score')!;
  private elGoBest = document.getElementById('go-best')!;
  private elNewRecord = document.getElementById('new-record-tag')!;
  private elRewardedActions = document.getElementById('rewarded-actions');
  private btnAdRevive = document.getElementById('btn-ad-revive') as HTMLButtonElement | null;
  private btnAdFlares = document.getElementById('btn-ad-flares') as HTMLButtonElement | null;
  private elAdNotice = document.getElementById('ad-notice');
  private btnStart = document.getElementById('btn-start') as HTMLButtonElement;
  private btnRestart = document.getElementById('btn-restart') as HTMLButtonElement;
  private btnMute = document.getElementById('btn-mute') as HTMLButtonElement;
  private calloutTimeout: number | null = null;
  private lastSteerDir = 0;
  private isTouchDevice = false;

  // Bound event listeners for clean teardown
  private onResizeBound = () => this.handleResize();
  private onContextLostBound = (e: Event) => {
    e.preventDefault();
    this.contextLost = true;
  };
  private onContextRestoredBound = () => {
    this.contextLost = false;
    if (!this.isEffectivelyPaused()) {
      this.timer.reset();
    }
  };
  private onBeforeUnloadBound = () => this.dispose();

  private isEffectivelyPaused(): boolean {
    return this.paused || this.hostPaused || this.adPaused || this.contextLost;
  }

  private getPersistedRecords(): PersistedRecords {
    return {
      bestDistance: this.bestDistance,
      muted: this.audio.getUserMuted(),
      highestUnlockedLevel: this.highestUnlockedLevel,
      pendingFlares: this.pendingFlares,
    };
  }

  public state: GameState;

  constructor(rendererResult: SafeRendererResult) {
    this.canvas = rendererResult.canvas;
    this.renderer = rendererResult.renderer;
    const isCoarsePointer = window.matchMedia('(pointer: coarse)').matches;
    // Ultra-crisp high-DPI rendering (up to 2.5x DPR) with MSAA post-processing
    const pixelRatio = rendererResult.reducedQuality
      ? 1
      : Math.min(window.devicePixelRatio || 1, 2.5);
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.shadowMap.enabled = !rendererResult.reducedQuality;
    if (!rendererResult.reducedQuality) {
      this.renderer.shadowMap.type = THREE.PCFShadowMap;
    }

    this.scene = new THREE.Scene();
    this.scene.background = this.outdoorBg.clone();
    this.fogExp = new THREE.FogExp2('#b9d7ee', 0.0052);
    this.scene.fog = this.fogExp;

    // High-Res 2K Procedural Equirectangular Alpine Environment Map for crisp PBR reflections
    this.envMap = createAlpineEnvMap(this.renderer);
    this.scene.environment = this.envMap;
    this.scene.environmentIntensity = 0.78;

    this.camera = new THREE.PerspectiveCamera(64, window.innerWidth / window.innerHeight, 0.2, 560);

    // Unified MSAA HDR Post-Processing Pipeline (4x MSAA render target + selective high-threshold bloom + ACES OutputPass)
    const msaaSamples = rendererResult.reducedQuality
      ? 0
      : Math.min(4, this.renderer.capabilities.maxSamples || 0);
    const composerTarget = new THREE.WebGLRenderTarget(
      Math.max(1, window.innerWidth),
      Math.max(1, window.innerHeight),
      {
        type: THREE.HalfFloatType,
        samples: msaaSamples,
      }
    );
    this.composer = new EffectComposer(this.renderer, composerTarget);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, window.innerWidth * 0.5), Math.max(1, window.innerHeight * 0.5)),
      0.20, // crisp subtle selective bloom strength
      0.38, // tight radius
      0.92  // high threshold so sunlit snow stays razor-sharp without glare
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    // Alpine Sky Dome + Volumetric Sunbeam Shafts
    this.skyDome = createAlpineSkyDome();
    this.skyMat = this.skyDome.material as THREE.ShaderMaterial;
    this.scene.add(this.skyDome);

    const sunbeams = createVolumetricSunbeams();
    this.sunbeamGroup = sunbeams.group;
    this.sunbeamMat = sunbeams.mat;
    this.scene.add(this.sunbeamGroup);

    // Balanced 3-Point Alpine Lighting Rig (Hemisphere sky/snow + 4096px shadow key Sun + crisp cyan Rim)
    this.hemiLight = new THREE.HemisphereLight('#d8eeff', '#395575', 1.36);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#fff2de', 3.05);
    this.sunLight.castShadow = !rendererResult.reducedQuality;
    const maxTexSize = this.renderer.capabilities.maxTextureSize || 2048;
    const shadowRes = Math.min(isCoarsePointer ? 2048 : 4096, maxTexSize);
    this.sunLight.shadow.mapSize.set(shadowRes, shadowRes);
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 96;
    const d = 24;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.00018;
    this.sunLight.shadow.normalBias = 0.022;
    this.sunLight.shadow.radius = 1.8;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunTarget);
    this.sunLight.target = this.sunTarget;

    // Crisp cyan rim light so realistic runner silhouette, boulders & pines pop in every biome
    this.rimLight = new THREE.DirectionalLight('#8ad8ff', 1.04);
    this.rimLight.position.set(-14, 12, 18);
    this.scene.add(this.rimLight);

    // Audio, Playables SDK hooks & Input
    ytPlayables.installHealthHooks();
    this.audio = new AudioManager(false, ytPlayables.isAudioEnabled());
    this.unsubAudioChange = ytPlayables.onAudioEnabledChange((enabled) => {
      this.audio.setYtAudioEnabled(enabled);
      this.updateMuteButton();
      if (this.state) {
        this.state.muted = this.audio.isMuted();
      }
    });
    this.unsubPause = ytPlayables.onPause(() => {
      this.hostPaused = true;
      this.audio.setHostSuspended(true);
      this.input.reset();
      this.updateMuteButton();
      if (this.state) {
        this.state.muted = this.audio.isMuted();
      }
      if (this.screen === 'playing') {
        const liveDist = Math.floor(this.playerS);
        if (liveDist > this.bestDistance) {
          this.bestDistance = liveDist;
          this.updateBestBadges();
          void ytPlayables.sendScore(this.bestDistance);
        }
      }
      void saveRecords(this.getPersistedRecords(), true);
    });
    this.unsubResume = ytPlayables.onResume(() => {
      this.hostPaused = false;
      if (!this.adPaused) {
        this.audio.setHostSuspended(false);
      }
      if (!ytPlayables.isAudioEnabled()) {
        this.audio.setYtAudioEnabled(false);
      }
      if (!this.isEffectivelyPaused()) {
        this.timer.reset();
      }
      this.updateMuteButton();
      if (this.state) {
        this.state.muted = this.audio.isMuted();
      }
      void this.refreshLanguage();
    });

    this.input = new InputManager(this.canvas);
    this.input.onFirstGesture = () => {
      if (this.adInFlight || this.hostPaused) return;
      this.audio.unlock();
    };
    this.input.onMuteHotkey = () => {
      if (this.adInFlight || this.hostPaused) return;
      this.handleToggleMute();
    };
    this.input.onPrimaryActionHotkey = () => {
      if (this.adInFlight || this.hostPaused) return;
      if (this.screen === 'title') {
        this.startRun();
      } else if (this.screen === 'gameover') {
        void this.runWithOptionalInterstitial(() => this.restartRun());
      }
    };

    // Systems
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    const texLoader = new THREE.TextureLoader();
    const snowTextures = {
      albedo: texLoader.load('assets/textures/snow_albedo.png'),
      normal: texLoader.load('assets/textures/snow_normal.png'),
      roughness: texLoader.load('assets/textures/snow_roughness.png'),
    };
    const rockTextures = {
      albedo: texLoader.load('assets/textures/rock_albedo.png'),
      normal: texLoader.load('assets/textures/rock_normal.png'),
      roughness: texLoader.load('assets/textures/rock_roughness.png'),
    };
    this.track = new MountainTrack(
      this.scene,
      snowTextures,
      rockTextures,
      maxAniso
    );
    this.avalanche = new AvalancheWall(this.scene, snowTextures.normal);
    this.particles = new SnowParticleSystem(this.scene);
    this.hazards = new HazardManager(this.scene);
    this.powerups = new PowerupManager(this.scene);
    this.yeti = new YetiHazardSystem(this.scene);
    this.helicopter = new RescueHelicopterSystem(this.scene);
    this.flares = new FlareGunSystem(this.scene);
    this.frostOverlay = new FrostVignetteOverlay(this.elIceFrostCanvas);
    this.scene.add(this.runner.root);

    this.runner.onFootstep = () => {
      if (
        this.screen === 'playing' &&
        this.jumpY < 0.08 &&
        this.slideTimer <= 0 &&
        this.activePowerup !== 'hangGlider'
      ) {
        const speedNorm = Math.max(0, (this.speed - BASE_SPEED) / (MAX_SPEED - BASE_SPEED));
        this.audio.playSnowFootstep(speedNorm, this.slopeIncline01, this.iceSlideBoostTimer > 0);
      }
    };

    // Initial GameState
    this.state = {
      screen: 'title',
      score: 0,
      distance: 0,
      bestDistance: 0,
      lives: 2,
      avalancheGap: AVALANCHE_START_GAP,
      speed: BASE_SPEED,
      muted: false,
      inCave: false,
      inWaterfall: false,
      overChasm: false,
      caveReverbWet: 0,
      windIntensity: 0,
      orchestraIntensity: 0,
      orchestraLayers: { base: 0, tension: 0, danger: 0 },
      activePowerup: null,
      powerupTimer: 0,
      flareCharges: 0,
      flaresFired: 0,
      flaresBlasted: 0,
      frostVignetteIntensity: 0,
      crystalsCollected: 0,
      turboCharge: 0,
      turboActive: false,
      trickCount: 0,
      yetiActive: false,
      yetiSnowballsActive: 0,
      snowbankYetisActive: 0,
      snowbankYetisDefeated: 0,
      avalancheShockwaveIntensity: 0,
      avalancheShockwaveCount: 0,
      megaAvalancheActive: false,
      megaAvalancheBlend: 0,
      escapePhase: 'none',
      escaped: false,
      escapePromptProgress: 0,
      lap: 1,
      level: 1,
      highestUnlockedLevel: 1,
      levelName: this.levelConfig.name,
      levelTierName: this.levelConfig.tierName,
      levelProgress: 0,
      levelRemainingMeters: this.levelConfig.lengthMeters,
      altitudeMeters: this.levelConfig.altitudeMeters,
      timeOfDay: this.levelConfig.timeOfDay,
      weatherPhase: this.weatherPhase,
      weatherLabel: WEATHER_LABELS[this.weatherPhase],
      weatherStorm01: 0,
      weatherWhiteout01: 0,
      slowMoFactor: 1.0,
      dramaticCamKind: 'none',
      biomeName: 'ALPINE SLOPE',
      motionBlurIntensity: 0,
      shakeIntensity: 0,
      gameOverCause: '',
      player: {
        s: 0,
        lateralOffset: 0,
        y: 0,
        speed: BASE_SPEED,
        stumbleTimer: 0,
        iceSlideTimer: 0,
        iceSlideBoostTimer: 0,
        isSliding: false,
        slideTimer: 0,
        isGliding: false,
        glideAltitude: 0,
        slopeIncline: 0.3,
        inCave: false,
        activePowerup: null,
        powerupTimer: 0,
        flareCharges: 0,
        avalancheGap: AVALANCHE_START_GAP,
        inBigAir: false,
        trickCombo: 0,
        activeTrick: null,
        turboCharge: 0,
        turboActive: false,
        turboTimer: 0,
        coldIntensity: 0.25,
        shiverIntensity: 0,
      },
    };

    this.setupUI();
    this.handleResize();
    window.addEventListener('resize', this.onResizeBound);
    window.addEventListener('beforeunload', this.onBeforeUnloadBound);
    this.canvas.addEventListener('webglcontextlost', this.onContextLostBound);
    this.canvas.addEventListener('webglcontextrestored', this.onContextRestoredBound);

    this.exposeGlobalHandle();
    void this.initAsync();
  }

  private async refreshLanguage(): Promise<void> {
    const tag = await ytPlayables.getLanguage(1500);
    this.strings = resolveStrings(tag);
    this.applyLocalization();
  }

  private applyLocalization(): void {
    const s = this.strings;
    if (this.elTitleTagline) this.elTitleTagline.textContent = s.tagline;
    if (this.elHudLevelLabel) this.elHudLevelLabel.textContent = s.levelLabel;
    if (this.elHudDistLabel) this.elHudDistLabel.textContent = s.distanceLabel;
    if (this.elHudBestLabel) this.elHudBestLabel.textContent = s.bestLabel;
    if (this.elHudAvalancheTitle) this.elHudAvalancheTitle.textContent = s.avalancheLabel;
    if (this.elHudTurboTitle) this.elHudTurboTitle.textContent = s.iceTurboLabel;
    if (this.elLevelModalTitle) this.elLevelModalTitle.textContent = s.selectLevelTitle;
    if (this.elGoLevelLabel) this.elGoLevelLabel.textContent = s.levelLabel;
    if (this.elGoScoreLabel) this.elGoScoreLabel.textContent = s.scoreLabel;
    if (this.elGoBestLabel) this.elGoBestLabel.textContent = s.bestLabel;
    this.btnLevelSelect.textContent = s.levelsBtn;
    this.btnGoLevels.textContent = s.levelsShort;
    this.btnCloseLevels.textContent = s.closeBtn;
    this.btnRestart.textContent = s.playAgain;
    this.elNewRecord.textContent = s.newRecord;
    this.elControlsHint.textContent = this.isTouchDevice ? s.controlsTouch : s.controlsDesktop;
    if (this.screen === 'gameover') {
      this.elGameOverTitle.textContent = this.escaped ? s.escapedTitle : s.runEnded;
      this.elGoScore.textContent = ytPlayables.formatNumber(Math.floor(this.playerS) + this.bonusScore);
      this.elGoBest.textContent = `${ytPlayables.formatNumber(this.bestDistance)} m`;
    }
    this.updateMuteButton();
    this.updateBestBadges();
    this.updateStartButtonCopy();
    this.updateRewardedButtons();
  }

  private async initAsync(): Promise<void> {
    const langPromise = this.refreshLanguage();
    const recordsPromise = loadRecords().then((rec) => {
      this.bestDistance = rec.bestDistance;
      this.highestUnlockedLevel = Math.max(1, rec.highestUnlockedLevel);
      this.pendingFlares = Math.max(0, Math.min(this.maxFlareCharges, rec.pendingFlares));
      this.selectedLevel = this.highestUnlockedLevel;
      this.currentLevel = this.selectedLevel;
      this.levelConfig = getLevelConfig(this.currentLevel);
      this.applyAtmosphereImmediate(this.levelConfig);
      if (!ytPlayables.isInPlayablesEnv()) {
        this.audio.setMuted(rec.muted);
      }
      this.updateMuteButton();
      this.updateBestBadges();
      this.updateStartButtonCopy();
      this.updateRewardedButtons();
      this.syncState();
    });

    this.unsubAutoSave = registerAutoSave(() => this.getPersistedRecords());

    // Load all 12 .glb models in parallel (including Rescue Helicopter, Yeti, snowboard, hang glider & rescue flare gun)
    const gltfLoader = new GLTFLoader();
    try {
      const [
        ,
        ,
        ,
        pineGltf,
        boulderGltf,
        iceGltf,
        cliffGltf,
        skatesGltf,
        bootsGltf,
        snowboardGltf,
        hangGliderGltf,
        flareGunGltf,
      ] = await Promise.all([
        this.runner.load(gltfLoader),
        this.yeti.load(gltfLoader),
        this.helicopter.load(gltfLoader),
        gltfLoader.loadAsync('assets/models/pine_tree.glb'),
        gltfLoader.loadAsync('assets/models/boulder.glb'),
        gltfLoader.loadAsync('assets/models/ice_crystal.glb'),
        gltfLoader.loadAsync('assets/models/cliff_rock.glb'),
        gltfLoader.loadAsync('assets/models/ice_skates.glb'),
        gltfLoader.loadAsync('assets/models/speed_boots.glb'),
        gltfLoader.loadAsync('assets/models/snowboard.glb'),
        gltfLoader.loadAsync('assets/models/hang_glider.glb'),
        gltfLoader.loadAsync('assets/models/flare_gun.glb'),
      ]);

      const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
      const applyMaxAnisotropy = (obj: THREE.Object3D) => {
        const seenTex = new Set<THREE.Texture>();
        const boostTex = (tex: THREE.Texture | null | undefined) => {
          if (tex && !seenTex.has(tex)) {
            seenTex.add(tex);
            tex.anisotropy = maxAniso;
          }
        };
        obj.traverse((child) => {
          if (!(child instanceof THREE.Mesh)) return;
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          for (const m of mats) {
            if (m instanceof THREE.MeshStandardMaterial) {
              boostTex(m.map);
              boostTex(m.normalMap);
              boostTex(m.roughnessMap);
              boostTex(m.metalnessMap);
              boostTex(m.emissiveMap);
              boostTex(m.aoMap);
              boostTex(m.bumpMap);
              if (m instanceof THREE.MeshPhysicalMaterial) {
                boostTex(m.clearcoatNormalMap);
              }
            }
          }
        });
      };

      const applyAlpineRimLighting = (
        obj: THREE.Object3D,
        rimColorHex: string,
        strength: number,
        power: number,
        cacheKey: string
      ) => {
        const rimCol = new THREE.Color(rimColorHex);
        const enhanced = new Set<THREE.Material>();
        obj.traverse((child) => {
          if (!(child instanceof THREE.Mesh)) return;
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          for (const m of mats) {
            if (m instanceof THREE.MeshStandardMaterial && !enhanced.has(m)) {
              enhanced.add(m);
              m.envMapIntensity = Math.max(m.envMapIntensity || 1, 1.25);
              m.customProgramCacheKey = () => cacheKey;
              m.onBeforeCompile = (shader) => {
                shader.uniforms.uAlpineRimColor = { value: rimCol };
                shader.uniforms.uAlpineRimStrength = { value: strength };
                shader.uniforms.uAlpineRimPower = { value: power };
                shader.fragmentShader = shader.fragmentShader
                  .replace(
                    '#include <common>',
                    `#include <common>
                     uniform vec3 uAlpineRimColor;
                     uniform float uAlpineRimStrength;
                     uniform float uAlpineRimPower;`
                  )
                  .replace(
                    '#include <dithering_fragment>',
                    `vec3 alV = normalize(vViewPosition);
                     vec3 alN = normalize(normal);
                     float alFres = pow(max(1.0 - max(dot(alN, alV), 0.0), 1e-4), uAlpineRimPower);
                     float alUp = clamp(alN.y * 0.45 + 0.55, 0.25, 1.0);
                     gl_FragColor.rgb += uAlpineRimColor * alFres * alUp * uAlpineRimStrength;
                     #include <dithering_fragment>`
                  );
              };
            }
          }
        });
      };

      const prepShadows = (obj: THREE.Object3D) => {
        obj.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            child.castShadow = true;
            child.receiveShadow = true;
          }
        });
      };

      prepShadows(pineGltf.scene);
      prepShadows(boulderGltf.scene);
      prepShadows(iceGltf.scene);
      prepShadows(cliffGltf.scene);
      prepShadows(snowboardGltf.scene);
      prepShadows(hangGliderGltf.scene);
      prepShadows(flareGunGltf.scene);

      // Crisp alpine rim lighting on boulders, pine trees & cliff rocks so silhouettes pop in 8K clarity
      applyAlpineRimLighting(boulderGltf.scene, '#8ed8ff', 0.28, 3.1, 'boulder-alpine-rim-v1');
      applyAlpineRimLighting(pineGltf.scene, '#c4ebff', 0.24, 2.9, 'pine-alpine-rim-v1');
      applyAlpineRimLighting(cliffGltf.scene, '#8ec6f2', 0.18, 3.4, 'cliff-alpine-rim-v1');

      // Apply maximum hardware anisotropic filtering across every character, prop & environment texture
      applyMaxAnisotropy(this.scene);
      applyMaxAnisotropy(pineGltf.scene);
      applyMaxAnisotropy(boulderGltf.scene);
      applyMaxAnisotropy(iceGltf.scene);
      applyMaxAnisotropy(cliffGltf.scene);
      applyMaxAnisotropy(skatesGltf.scene);
      applyMaxAnisotropy(bootsGltf.scene);
      applyMaxAnisotropy(snowboardGltf.scene);
      applyMaxAnisotropy(hangGliderGltf.scene);
      applyMaxAnisotropy(flareGunGltf.scene);

      this.runner.setSnowboardModel(snowboardGltf.scene);
      this.runner.setHangGliderModel(hangGliderGltf.scene);
      this.track.setPropTemplates(pineGltf.scene, cliffGltf.scene, boulderGltf.scene);
      this.hazards.setTemplates(boulderGltf.scene, iceGltf.scene);
      this.powerups.setTemplates(
        skatesGltf.scene,
        bootsGltf.scene,
        snowboardGltf.scene,
        hangGliderGltf.scene,
        flareGunGltf.scene
      );
    } catch (err) {
      console.error('Model loading failed:', err);
      ytPlayables.logError();
    }

    this.positionTitleScene();
    try {
      const prevTarget = this.renderer.getRenderTarget();
      this.renderer.setRenderTarget(this.composer.readBuffer);
      await this.renderer.compileAsync(this.scene, this.camera);
      this.renderer.setRenderTarget(prevTarget);
    } catch {
      // Fallback safely if async shader compile is unsupported
    }
    this.composer.render();
    ytPlayables.notifyFirstFrameReady();
    await Promise.allSettled([recordsPromise, langPromise]);
    this.startLoop();
    ytPlayables.notifyGameReady();
  }

  private setupUI(): void {
    this.isTouchDevice = window.matchMedia('(pointer: coarse)').matches;
    this.elControlsHint.textContent = this.isTouchDevice
      ? 'Swipe L/R Dodge • Up Jump/Trick • Down Slide • Tap Boost/Flare'
      : 'A/D Dodge • W/Space Jump/Trick • S Slide • Shift/E Turbo • F Flare';
    this.elFlarePrompt.textContent = this.isTouchDevice ? 'TAP TO FIRE!' : 'FIRE [F / ENTER]';

    this.btnStart.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.adInFlight || this.hostPaused) return;
      this.audio.unlock();
      this.audio.play('uiClick');
      this.startRun(this.selectedLevel);
    });

    this.btnRestart.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.adInFlight || this.hostPaused) return;
      this.audio.unlock();
      this.audio.play('uiClick');
      void this.runWithOptionalInterstitial(() => this.restartRun());
    });

    this.btnLevelSelect.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.adInFlight || this.hostPaused) return;
      this.audio.unlock();
      this.audio.play('uiClick');
      this.openLevelSelectModal();
    });

    this.btnGoLevels.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.adInFlight || this.hostPaused) return;
      this.audio.unlock();
      this.audio.play('uiClick');
      this.openLevelSelectModal();
    });

    this.btnCloseLevels.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.adInFlight || this.hostPaused) return;
      this.audio.play('uiClick');
      this.closeLevelSelectModal();
    });

    this.btnContinueHighest.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.adInFlight || this.hostPaused) return;
      this.audio.unlock();
      this.audio.play('uiClick');
      this.selectedLevel = this.highestUnlockedLevel;
      const launch = () => {
        this.closeLevelSelectModal();
        this.screen = 'title';
        this.startRun(this.selectedLevel);
      };
      if (this.screen === 'gameover') {
        void this.runWithOptionalInterstitial(launch);
      } else {
        launch();
      }
    });

    this.btnLaunchSelected.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.adInFlight || this.hostPaused) return;
      this.audio.unlock();
      this.audio.play('uiClick');
      const launch = () => {
        this.closeLevelSelectModal();
        this.screen = 'title';
        this.startRun(this.selectedLevel);
      };
      if (this.screen === 'gameover') {
        void this.runWithOptionalInterstitial(launch);
      } else {
        launch();
      }
    });

    this.btnMute.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.adInFlight || this.hostPaused) return;
      this.audio.unlock();
      this.handleToggleMute();
    });

    this.btnAdRevive?.addEventListener('click', (e) => {
      e.stopPropagation();
      void this.handleRewardedRevive();
    });

    this.btnAdFlares?.addEventListener('click', (e) => {
      e.stopPropagation();
      void this.handleRewardedFlarePack();
    });

    this.elTurboMeter.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.adInFlight || this.hostPaused) return;
      this.audio.unlock();
      this.tryActivateTurbo();
    });

    this.elFlareBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.adInFlight || this.hostPaused) return;
      this.audio.unlock();
      this.tryFireFlare();
    });

    this.btnEscapeGrapple.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.adInFlight || this.hostPaused) return;
      this.audio.unlock();
      this.tryTriggerEscapeGrapple();
    });

    this.canvas.addEventListener('pointerdown', () => {
      if (this.adInFlight || this.hostPaused) return;
      if (this.screen === 'playing' && this.escapePhase === 'prompt') {
        this.audio.unlock();
        this.tryTriggerEscapeGrapple();
      }
    });

    this.elEscapePromptSub.textContent = this.isTouchDevice
      ? 'TAP ANYWHERE OR SWIPE UP'
      : 'PRESS SPACE / W OR CLICK';

    this.elTitleOverlay.addEventListener('pointerdown', (e) => {
      if (this.adInFlight || this.hostPaused) return;
      if (e.target === this.btnStart || e.target === this.btnLevelSelect) return;
      this.audio.unlock();
    });

    this.applyLocalization();
  }

  private updateStartButtonCopy(): void {
    this.btnStart.textContent = this.strings.playLevel(this.selectedLevel);
    this.btnLaunchSelected.textContent = this.strings.launchLevel(this.selectedLevel);
    this.btnContinueHighest.textContent = this.strings.continueHighest(this.highestUnlockedLevel);
  }

  private setAdNotice(message: string): void {
    if (!this.elAdNotice) return;
    if (!message) {
      this.elAdNotice.textContent = '';
      this.elAdNotice.classList.add('hidden');
      return;
    }
    this.elAdNotice.textContent = message;
    this.elAdNotice.classList.remove('hidden');
  }

  private updateRewardedButtons(): void {
    const showPlayablesAds = ytPlayables.isInPlayablesEnv();
    this.elRewardedActions?.classList.toggle('hidden', !showPlayablesAds);
    if (!showPlayablesAds) return;

    if (this.btnAdRevive) {
      const canRevive = !this.escaped && !this.revivedThisRun;
      this.btnAdRevive.classList.toggle('hidden', !canRevive);
      this.btnAdRevive.disabled = this.adInFlight || !canRevive;
      this.btnAdRevive.textContent = this.adInFlight ? this.strings.adLoading : this.strings.reviveBtn;
    }
    if (this.btnAdFlares) {
      const hasFullPack = this.pendingFlares >= this.maxFlareCharges;
      this.btnAdFlares.disabled = this.adInFlight || hasFullPack;
      this.btnAdFlares.textContent = hasFullPack
        ? this.strings.flarePackReady
        : this.adInFlight
          ? this.strings.adLoading
          : this.strings.flarePackBtn;
    }
  }

  private setGameOverButtonsDisabled(disabled: boolean): void {
    this.btnRestart.disabled = disabled;
    this.btnGoLevels.disabled = disabled;
    this.btnContinueHighest.disabled = disabled;
    this.btnLaunchSelected.disabled = disabled;
    this.updateRewardedButtons();
  }

  private async runWithOptionalInterstitial(action: () => void): Promise<void> {
    if (this.adInFlight || this.hostPaused) return;
    const eligible =
      ytPlayables.isInPlayablesEnv() &&
      this.completedRuns >= 1 &&
      (this.lastInterstitialMs === 0 || Date.now() - this.lastInterstitialMs >= 30000);
    if (eligible) {
      this.adInFlight = true;
      this.adPaused = true;
      this.audio.setAdSuspended(true);
      this.input.reset();
      this.setGameOverButtonsDisabled(true);
      this.updateMuteButton();
      try {
        const ok = await ytPlayables.requestInterstitialAd();
        if (ok) {
          this.lastInterstitialMs = Date.now();
        }
      } finally {
        this.adInFlight = false;
        this.adPaused = false;
        if (!this.hostPaused) {
          this.audio.setAdSuspended(false);
        }
        if (!this.isEffectivelyPaused()) {
          this.timer.reset();
        }
        this.setGameOverButtonsDisabled(false);
        this.updateMuteButton();
      }
    }
    action();
  }

  private async handleRewardedRevive(): Promise<void> {
    if (
      this.adInFlight ||
      this.hostPaused ||
      this.screen !== 'gameover' ||
      this.escaped ||
      this.revivedThisRun
    ) {
      return;
    }
    this.adInFlight = true;
    this.adPaused = true;
    this.audio.setAdSuspended(true);
    this.input.reset();
    this.setAdNotice('');
    this.setGameOverButtonsDisabled(true);
    this.updateMuteButton();

    let earned = false;
    try {
      earned = await ytPlayables.requestRewardedAd(REWARD_IDS.SECOND_CHANCE);
    } catch {
      earned = false;
    } finally {
      this.adInFlight = false;
      this.adPaused = false;
      if (!this.hostPaused) {
        this.audio.setAdSuspended(false);
      }
      if (!this.isEffectivelyPaused()) {
        this.timer.reset();
      }
      this.setGameOverButtonsDisabled(false);
      this.updateMuteButton();
    }

    if (earned !== true) {
      this.setAdNotice(
        ytPlayables.isInPlayablesEnv() ? this.strings.adNotCompleted : this.strings.adUnavailable
      );
      return;
    }

    this.reviveCurrentRun();
  }

  private async handleRewardedFlarePack(): Promise<void> {
    if (
      this.adInFlight ||
      this.hostPaused ||
      this.screen !== 'gameover' ||
      this.pendingFlares >= this.maxFlareCharges
    ) {
      return;
    }
    this.adInFlight = true;
    this.adPaused = true;
    this.audio.setAdSuspended(true);
    this.input.reset();
    this.setAdNotice('');
    this.setGameOverButtonsDisabled(true);
    this.updateMuteButton();

    let earned = false;
    try {
      earned = await ytPlayables.requestRewardedAd(REWARD_IDS.FLARE_PACK_3);
    } catch {
      earned = false;
    } finally {
      this.adInFlight = false;
      this.adPaused = false;
      if (!this.hostPaused) {
        this.audio.setAdSuspended(false);
      }
      if (!this.isEffectivelyPaused()) {
        this.timer.reset();
      }
      this.setGameOverButtonsDisabled(false);
      this.updateMuteButton();
    }

    if (earned !== true) {
      this.setAdNotice(
        ytPlayables.isInPlayablesEnv() ? this.strings.adNotCompleted : this.strings.adUnavailable
      );
      return;
    }

    this.pendingFlares = this.maxFlareCharges;
    savePendingFlares(this.pendingFlares);
    this.updateRewardedButtons();
    this.setAdNotice(this.strings.flarePackGranted);
    this.syncState();
  }

  private reviveCurrentRun(): void {
    if (this.screen !== 'gameover' || this.escaped || this.revivedThisRun) return;
    this.revivedThisRun = true;
    this.screen = 'playing';
    this.paused = false;
    this.gameOverCause = '';
    this.stumbleTimer = 0;
    this.invulnTimer = 2.6;
    this.jumpY = 0;
    this.jumpVel = 0;
    this.slideTimer = 0;
    this.queuedAirSlide = false;
    this.avalancheGap = Math.max(this.avalancheGap, AVALANCHE_START_GAP);
    this.speed = Math.max(this.levelConfig.baseSpeed, this.speed * 0.85);
    this.hazards.clearRange(Math.max(0, this.playerS - 8), this.playerS + 34);
    this.yeti.reset(this.playerS);
    this.flares.reset();
    this.frostOverlay.clear();
    this.input.reset();
    this.elGameOverOverlay.classList.add('hidden');
    this.elGameOverOverlay.classList.remove('victory');
    this.elHud.classList.add('visible');
    this.setAdNotice('');
    this.updateRewardedButtons();
    this.audio.startRunAudio();
    this.showCallout(this.strings.secondChanceGranted, false, true);
    this.timer.reset();
    this.syncState();
  }

  private openLevelSelectModal(): void {
    this.renderLevelSelectGrid();
    this.elLevelSelectOverlay.classList.remove('hidden');
  }

  private closeLevelSelectModal(): void {
    this.elLevelSelectOverlay.classList.add('hidden');
  }

  private updateLevelTelemetry(cfg: LevelConfig): void {
    this.elLevelTelemetry.style.borderLeftColor = cfg.palette.accentHex;
    this.elTelemetryName.textContent = `LEVEL ${cfg.level} — ${cfg.name.toUpperCase()}`;
    this.elTelemetryMeta.textContent = `${cfg.tierName.toUpperCase()} • ${ytPlayables.formatNumber(cfg.altitudeMeters)}M • ${WEATHER_LABELS[cfg.defaultWeather]}`;

    const speedPct = Math.round(Math.min(100, Math.max(14, ((cfg.baseSpeed - 18) / 30) * 100)));
    const hazardPct = Math.round(Math.min(100, Math.max(12, 12 + cfg.hazardDensity * 88)));
    const avalanchePct = Math.round(Math.min(100, Math.max(15, ((cfg.avalanchePursuitDelta + 1.15) / 1.15) * 100)));
    this.elTelSpeedFill.style.width = `${speedPct}%`;
    this.elTelHazardFill.style.width = `${hazardPct}%`;
    this.elTelAvalancheFill.style.width = `${avalanchePct}%`;
  }

  private renderLevelSelectGrid(): void {
    const maxShown = Math.max(TOTAL_DEFINED_LEVELS, this.highestUnlockedLevel + 5);
    this.elLevelModalSub.textContent = `UNLOCKED: LEVEL ${this.highestUnlockedLevel} OF ${TOTAL_DEFINED_LEVELS}+ • DIFFICULTY ESCALATES EVERY LEVEL`;
    this.elLevelGrid.innerHTML = '';

    for (let lvl = 1; lvl <= maxShown; lvl++) {
      const cfg = getLevelConfig(lvl);
      const unlocked = lvl <= this.highestUnlockedLevel;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'level-tile' + (lvl === this.selectedLevel ? ' selected' : '');
      btn.disabled = !unlocked;
      btn.style.borderBottomColor = unlocked ? cfg.palette.accentHex : 'rgba(148, 163, 184, 0.25)';

      const numEl = document.createElement('span');
      numEl.className = 'level-tile-num';
      numEl.textContent = unlocked ? `LVL ${lvl}` : `🔒 ${lvl}`;

      const tierEl = document.createElement('span');
      tierEl.className = 'level-tile-tier';
      tierEl.textContent = cfg.tierName.split(' ')[0];

      btn.appendChild(numEl);
      btn.appendChild(tierEl);

      btn.addEventListener('pointerenter', () => {
        this.updateLevelTelemetry(cfg);
      });

      if (unlocked) {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.audio.play('uiClick');
          this.selectedLevel = lvl;
          this.currentLevel = lvl;
          this.levelConfig = cfg;
          this.applyAtmosphereImmediate(cfg);
          this.updateLevelTelemetry(cfg);
          this.updateStartButtonCopy();
          this.renderLevelSelectGrid();
        });
      }
      this.elLevelGrid.appendChild(btn);
    }
    this.updateLevelTelemetry(getLevelConfig(this.selectedLevel));
    this.updateStartButtonCopy();
  }

  private applyAtmosphereImmediate(cfg: LevelConfig): void {
    const p = cfg.palette;
    this.curSkyTop.set(p.skyTop);
    this.curSkyMid.set(p.skyMid);
    this.curSkyHorizon.set(p.skyHorizon);
    this.curSkyBottom.set(p.skyBottom);
    this.curSunColor.set(p.sunColor);
    this.curBeamColor.set(p.sunbeamColor);
    this.outdoorBg.set(p.fogColor);
    this.outdoorFog.set(p.fogColor);
    this.outdoorHemiSky.set(p.hemiSky);
    this.outdoorHemiGround.set(p.hemiGround);
    this.outdoorSun.set(p.sunLightColor);
    this.outdoorRim.set(p.rimColor);
    this.curFogDensity = p.fogDensity;
    this.curHemiIntensity = p.hemiIntensity;
    this.curSunIntensity = p.sunIntensity;
    this.curRimIntensity = p.rimIntensity;
    this.curBeamOpacity = p.sunbeamOpacity;
    this.curAurora = p.auroraIntensity;

    const initialWeather = this.weatherOverride ?? cfg.defaultWeather;
    this.setWeatherImmediate(initialWeather);
  }

  private setWeatherImmediate(phase: WeatherPhase): void {
    this.weatherPhase = phase;
    this.weatherStorm01 = phase === 'snowstorm' ? 1 : phase === 'whiteout' ? 0.85 : 0;
    this.weatherWhiteout01 = phase === 'whiteout' ? 1 : 0;
    this.hazards?.setWeatherVisibility(this.weatherWhiteout01);
  }

  private showWeatherBanner(phase: WeatherPhase): void {
    if (this.screen !== 'playing') return;
    this.elWeatherBanner.textContent = WEATHER_LABELS[phase];
    this.elWeatherBanner.classList.remove('clear', 'snowstorm', 'whiteout');
    this.elWeatherBanner.classList.add(phase, 'show');
    if (this.weatherBannerTimeout !== null) {
      window.clearTimeout(this.weatherBannerTimeout);
    }
    this.weatherBannerTimeout = window.setTimeout(() => {
      this.elWeatherBanner.classList.remove('show');
      this.weatherBannerTimeout = null;
    }, 2600);
  }

  private updateWeatherSystem(dt: number, levelProgress: number, inMega: boolean): void {
    const targetPhase =
      this.weatherOverride ??
      (this.screen === 'playing'
        ? computeTargetWeather(this.currentLevel, levelProgress, inMega)
        : this.levelConfig.defaultWeather);

    if (targetPhase !== this.weatherPhase) {
      this.weatherPhase = targetPhase;
      this.showWeatherBanner(targetPhase);
    }

    const targetStorm = targetPhase === 'snowstorm' ? 1 : targetPhase === 'whiteout' ? 0.85 : 0;
    const targetWhiteout = targetPhase === 'whiteout' ? 1 : 0;
    const blendRate = Math.min(1, dt * 0.72);
    this.weatherStorm01 += (targetStorm - this.weatherStorm01) * blendRate;
    this.weatherWhiteout01 += (targetWhiteout - this.weatherWhiteout01) * blendRate;
    this.hazards.setWeatherVisibility(this.weatherWhiteout01);
  }

  private triggerDramaticCamera(kind: 'trick' | 'boulderDodge', side: number): void {
    if (this.screen !== 'playing' || this.escapePhase === 'prompt') return;
    if (this.dramaticCamCooldown > 0 && kind === 'boulderDodge') return;
    if (this.dramaticCamTimer > 0.25 && kind === 'boulderDodge') return;

    this.dramaticCamKind = kind;
    this.dramaticCamDuration = kind === 'trick' ? 0.76 : 0.62;
    this.dramaticCamTimer = this.dramaticCamDuration;
    this.dramaticCamSide = side >= 0 ? 1 : -1;
    this.dramaticCamCooldown = kind === 'trick' ? 0.42 : 1.55;
  }

  private updateDramaticCameraTimer(rawDt: number): number {
    if (this.dramaticCamCooldown > 0) {
      this.dramaticCamCooldown = Math.max(0, this.dramaticCamCooldown - rawDt);
    }
    if (this.dramaticCamTimer <= 0) {
      this.dramaticCamKind = 'none';
      return 1.0;
    }
    this.dramaticCamTimer = Math.max(0, this.dramaticCamTimer - rawDt);
    if (this.dramaticCamTimer <= 0) {
      this.dramaticCamKind = 'none';
      return 1.0;
    }
    // Smooth time-scale dip: punchy freeze-frame peak -> smooth cubic ease-out back to 1.0
    const u = 1 - this.dramaticCamTimer / Math.max(0.01, this.dramaticCamDuration);
    const minScale = this.dramaticCamKind === 'boulderDodge' ? 0.24 : 0.30;
    if (u < 0.16) {
      const t = u / 0.16;
      return 1.0 - (1.0 - minScale) * (t * t);
    }
    if (u < 0.56) {
      return minScale;
    }
    const t = (u - 0.56) / 0.44;
    const ease = t * t * (3 - 2 * t);
    return minScale + (1.0 - minScale) * ease;
  }

  private getDramaticCameraBlend(): number {
    if (this.dramaticCamTimer <= 0 || this.dramaticCamKind === 'none') return 0;
    const u = 1 - this.dramaticCamTimer / Math.max(0.01, this.dramaticCamDuration);
    // Smooth bell curve: quick sweep in (0..0.22), hold dynamic angle (0.22..0.60), smooth ease-out (0.60..1.0)
    if (u < 0.22) {
      const t = u / 0.22;
      return t * t * (3 - 2 * t);
    }
    if (u < 0.60) return 1.0;
    const t = (u - 0.60) / 0.40;
    return 1.0 - t * t * (3 - 2 * t);
  }

  private updateMountaineerColdEffects(dt: number, caveBlend: number, isRunning: boolean): void {
    // Altitude factor scales smoothly from 0 at Level 1 (2,400m) to 1.0 at high alpine peaks (Level 36+)
    const altitude01 = Math.max(0, Math.min(1, (this.currentLevel - 1) / 35));
    const blizzard01 = Math.min(1, this.weatherStorm01 * 0.52 + this.weatherWhiteout01 * 0.92);
    const targetCold = Math.min(1, 0.24 + altitude01 * 0.44 + blizzard01 * 0.52 + caveBlend * 0.22);
    this.coldIntensity += (targetCold - this.coldIntensity) * Math.min(1, dt * 3.0);

    // Shivering kicks in noticeably as altitude and blizzard/whiteout intensity climb
    const targetShiver = Math.max(0, Math.min(1, (this.coldIntensity - 0.36) / 0.64));
    this.shiverIntensity += (targetShiver - this.shiverIntensity) * Math.min(1, dt * 3.5);

    // Emit periodic frost breath vapor puffs from the mountaineer's mouth/face area
    this.breathTimer -= dt;
    if (this.breathTimer <= 0) {
      const baseInterval = isRunning ? 0.95 : 1.45;
      this.breathTimer = Math.max(0.42, baseInterval - this.coldIntensity * 0.48);
      this.runner.getMouthWorldPos(this.tmpMouthPos);
      this.particles.emitFrostBreath(this.tmpMouthPos, this.coldIntensity, isRunning);
    }

    // Emit cold-air frost / ice-crystal particles around the mountaineer when shivering
    if (this.shiverIntensity > 0.14) {
      this.bodyFrostAccum += dt * (4.0 + this.shiverIntensity * 12.0);
      if (this.bodyFrostAccum >= 1) {
        this.bodyFrostAccum = 0;
        this.runner.getTorsoWorldPos(this.tmpTorsoPos);
        this.particles.emitBodyFrost(this.tmpTorsoPos, this.shiverIntensity);
      }
    }
  }

  private showLevelUpBanner(cfg: LevelConfig, isLevelUp = true): void {
    this.elLevelUpEyebrow.textContent = isLevelUp
      ? cfg.level > TOTAL_DEFINED_LEVELS
        ? 'ENDLESS APEX!'
        : 'LEVEL UP!'
      : 'ALPINE DESCENT';
    this.elLevelUpMain.textContent = `LEVEL ${cfg.level}`;
    this.elLevelUpSub.textContent = `${cfg.name.toUpperCase()} • ${cfg.tierName.toUpperCase()}`;
    const diffTag = isLevelUp ? 'DIFFICULTY UP • ' : '';
    this.elLevelUpStats.textContent = `${diffTag}${ytPlayables.formatNumber(cfg.altitudeMeters)}M • ${cfg.baseSpeed.toFixed(1)} M/S • ${WEATHER_LABELS[cfg.defaultWeather]}`;
    this.elLevelUpBanner.style.borderBottomColor = cfg.palette.accentHex;
    this.elLevelUpBanner.classList.add('show');
    if (this.levelUpTimeout !== null) {
      window.clearTimeout(this.levelUpTimeout);
    }
    this.levelUpTimeout = window.setTimeout(() => {
      this.elLevelUpBanner.classList.remove('show');
      this.levelUpTimeout = null;
    }, 2400);
  }

  private advanceToNextLevel(): void {
    this.currentLevel += 1;
    this.levelConfig = getLevelConfig(this.currentLevel);
    this.levelStartS = this.playerS;
    this.levelTargetS = this.playerS + this.levelConfig.lengthMeters;

    if (this.currentLevel > this.highestUnlockedLevel) {
      this.highestUnlockedLevel = this.currentLevel;
      this.selectedLevel = this.currentLevel;
      saveHighestUnlockedLevel(this.highestUnlockedLevel);
      this.updateBestBadges();
      this.updateStartButtonCopy();
    }

    // Rewarding level-up burst: bonus score, breathing room from avalanche, celebratory 3D aurora fountain & chime
    this.bonusScore += 150 + this.currentLevel * 25;
    this.avalancheGap = Math.min(AVALANCHE_MAX_GAP, this.avalancheGap + 2.6);
    this.impactShake = Math.max(this.impactShake, 0.36);
    this.audio.playEscapeVictory();
    navigator.vibrate?.([20, 15, 35]);

    const pos = trackWorldPos(this.playerS, this.lateralOffset, this.jumpY + 0.45);
    this.particles.emitLevelUpBurst(pos);
    this.showLevelUpBanner(this.levelConfig);
  }

  private handleToggleMute(): void {
    const muted = this.audio.toggleMute();
    saveMuted(this.audio.getUserMuted());
    this.updateMuteButton();
    this.state.muted = muted;
  }

  private updateMuteButton(): void {
    this.btnMute.textContent = this.audio.isMuted() ? this.strings.sfxOff : this.strings.sfxOn;
  }

  private updateBestBadges(): void {
    const bestText = ytPlayables.formatNumber(this.bestDistance);
    this.elBest.textContent = `${bestText} m`;
    if (this.bestDistance > 0 || this.highestUnlockedLevel > 1) {
      this.elTitleBest.textContent = this.strings.bestBadge(bestText, this.highestUnlockedLevel);
      this.elTitleBest.classList.remove('hidden');
    } else {
      this.elTitleBest.classList.add('hidden');
    }
  }

  private showCallout(text: string, isDanger = false, isTrick = false): void {
    this.elLevelUpBanner.classList.remove('show');
    this.elCallout.textContent = text;
    this.elCallout.classList.toggle('danger', isDanger);
    this.elCallout.classList.toggle('trick', isTrick);
    this.elCallout.classList.add('show');
    if (this.calloutTimeout !== null) {
      window.clearTimeout(this.calloutTimeout);
    }
    this.calloutTimeout = window.setTimeout(() => {
      this.elCallout.classList.remove('show');
      this.calloutTimeout = null;
    }, 1050);
  }

  private positionTitleScene(): void {
    this.playerS = 0;
    this.lateralOffset = 0;
    this.track.reset(0);
    this.hazards.reset();
    this.powerups.reset(0);
    this.yeti.reset(0);
    this.helicopter.reset(getEscapeRampS(0));
    this.flares.reset();
    this.frostOverlay.clear();
    this.audio.setCaveReverb(0);
    this.audio.updateHelicopterRotor(0, false);

    const p = trackWorldPos(0, 0, 0);
    this.runner.root.position.copy(p);
    this.runner.root.rotation.y = trackYaw(0);
    this.avalanche.update(0.016, -22, 0.2, 0);
    this.particles.reset(p);

    this.smoothCamPos.set(p.x + 2.4, p.y + 3.4, p.z + 6.8);
    this.smoothLookAt.set(p.x, p.y + 0.6, p.z - 16);
    this.camera.position.copy(this.smoothCamPos);
    this.camera.lookAt(this.smoothLookAt);
  }

  public startRun(startLevel?: number): void {
    if (this.screen === 'playing') return;
    const chosen =
      typeof startLevel === 'number' && Number.isFinite(startLevel)
        ? Math.max(1, Math.min(this.highestUnlockedLevel, Math.floor(startLevel)))
        : this.selectedLevel;
    this.selectedLevel = chosen;
    this.currentLevel = chosen;
    this.levelConfig = getLevelConfig(this.currentLevel);
    this.levelStartS = 0;
    this.levelTargetS = this.levelConfig.lengthMeters;
    this.applyAtmosphereImmediate(this.levelConfig);

    this.screen = 'playing';
    this.paused = false;
    this.playerS = 0;
    this.lateralOffset = 0;
    this.lateralVel = 0;
    this.speed = this.levelConfig.baseSpeed;
    this.jumpY = 0;
    this.jumpVel = 0;
    this.slideTimer = 0;
    this.queuedAirSlide = false;
    this.stumbleTimer = 0;
    this.invulnTimer = 0;
    this.iceSlideTimer = 0;
    this.iceSlideBoostTimer = 0;
    this.iceSlideKickTimer = 0;
    this.glideAltitude = 0;
    this.glidePitch = 0;
    this.slopeIncline01 = 0.3;
    this.activePowerup = null;
    this.powerupTimer = 0;
    this.powerupMaxDuration = 1;
    this.revivedThisRun = false;
    this.flareCharges = Math.min(this.maxFlareCharges, this.pendingFlares);
    if (this.pendingFlares > 0) {
      this.pendingFlares = 0;
      savePendingFlares(0);
    }
    this.flareFireCooldown = 0;
    this.setAdNotice('');
    this.updateRewardedButtons();
    this.flaresFired = 0;
    this.flaresBlasted = 0;
    this.frostVignetteIntensity = 0;
    this.wasInCave = false;
    this.wasInWaterfall = false;
    this.waterfallMistAccum = 0;
    this.wasInMegaAvalanche = false;
    this.yetiActive = false;
    this.yetiSnowballsActive = 0;
    this.snowbankYetisActive = 0;
    this.snowbankYetisDefeated = 0;
    this.megaBoulderNearby01 = 0;
    this.avalancheGap = AVALANCHE_START_GAP;
    this.avalancheShockwaveTimer = 0;
    this.avalancheShockwaveStrength = 0;
    this.avalancheShockwaveCooldown = 0;
    this.avalancheShockwaveCount = 0;
    this.wasAvalancheCritical = false;
    this.bonusScore = 0;
    this.gameOverCause = '';
    this.impactShake = 0.25;
    this.currentShakeIntensity = 0;
    this.currentMotionBlur = 0;
    this.camBank = 0;

    // Reset Endless Chopper Supply-Drop Checkpoint state
    this.cycleIndex = 0;
    this.escapePhase = 'none';
    this.escaped = false;
    this.escapePromptTimer = 0;
    this.grappleProgress = 0;
    this.liftoffTimer = 0;
    this.escapeOrbitAngle = 0.55;
    this.missedEscapeTimer = 0;

    this.inBigAir = false;
    this.activeBigAirKind = 'standard';
    this.activeTrick = null;
    this.trickTimer = 0;
    this.trickCombo = 0;
    this.trickCount = 0;
    this.rampLaunchGrace = 0;

    this.dramaticCamKind = 'none';
    this.dramaticCamTimer = 0;
    this.dramaticCamCooldown = 0;
    this.currentSlowMoFactor = 1.0;
    this.breathTimer = 0.35;
    this.bodyFrostAccum = 0;

    this.crystalsCollected = 0;
    this.turboCharge = 0;
    this.turboActive = false;
    this.turboTimer = 0;
    this.turboKickTimer = 0;

    this.input.reset();

    this.track.reset(0);
    this.hazards.reset();
    this.powerups.reset(0);
    this.yeti.reset(0);
    this.helicopter.reset(getEscapeRampS(0));
    this.flares.reset();
    this.frostOverlay.clear();
    const startPos = trackWorldPos(0, 0, 0);
    this.particles.reset(startPos);

    this.elTitleOverlay.classList.add('hidden');
    this.elLevelSelectOverlay.classList.add('hidden');
    this.elGameOverOverlay.classList.add('hidden');
    this.elGameOverOverlay.classList.remove('victory');
    this.elEscapePrompt.classList.remove('visible');
    this.elLevelUpBanner.classList.remove('show');
    this.elWeatherBanner.classList.remove('show', 'clear', 'snowstorm', 'whiteout');
    this.elSlowMoVignette.style.opacity = '0';
    this.elShockwaveOverlay.style.opacity = '0';
    this.elShockwaveRing.style.opacity = '0';
    this.elHud.classList.add('visible');
    this.elPowerupHud.classList.remove('active', 'skates', 'boots', 'snowboard', 'glider');
    this.elFlareBtn.classList.remove('visible');
    this.elSpeedLines.classList.remove('skates', 'boots', 'snowboard', 'glider', 'iceSlide', 'turbo', 'danger', 'mega');
    this.elSpeedLines.style.opacity = '0';
    this.elRadialBlur.style.opacity = '0';
    this.elPhaseBanner.classList.remove('visible', 'yeti');
    this.elTurboMeter.classList.remove('ready', 'boosting');

    this.audio.setCaveReverb(0);
    this.audio.updateHelicopterRotor(0, false);
    this.audio.updateCarveAudio({
      isPlaying: false,
      isGrounded: false,
      isSnowboarding: false,
      isSliding: false,
      isSkating: false,
      isIceSlideBoost: false,
      speedNorm: 0,
      slopeIncline01: 0,
      lateralCarve01: 0,
    });
    this.audio.updateGliderAudio({ isGliding: false, speedNorm: 0, bank01: 0, altitude01: 0 });
    this.audio.startRunAudio();
    this.showLevelUpBanner(this.levelConfig, false);
    this.syncState();
  }

  public restartRun(): void {
    this.screen = 'title';
    this.startRun(this.selectedLevel);
  }

  private tryTriggerEscapeGrapple(): boolean {
    if (this.screen !== 'playing' || this.escapePhase !== 'prompt') {
      return false;
    }
    this.escapePhase = 'grappling';
    this.grappleProgress = 0;
    this.grappleStartPos.copy(this.runner.root.position);
    this.elEscapePrompt.classList.remove('visible');
    this.bonusScore += 500;
    this.impactShake = Math.max(this.impactShake, 0.55);

    this.audio.playGrappleFire();
    navigator.vibrate?.([25, 18, 45]);
    this.particles.emitPowerupTrail(this.grappleStartPos, 0.25, 0.96, 1.0, 26, 9.0);
    this.showCallout('GRAPPLED ONTO THE SKIDS! +500', false, true);
    this.syncState();
    return true;
  }

  private triggerEscapeVictory(): void {
    if (this.screen === 'gameover') return;
    this.screen = 'gameover';
    this.escaped = true;
    this.escapePhase = 'escaped';
    this.gameOverCause = 'ESCAPED VIA RESCUE HELICOPTER';
    this.elEscapePrompt.classList.remove('visible');

    const finalDist = Math.floor(this.playerS);
    const finalScore = finalDist + this.bonusScore;
    this.completedRuns += 1;
    const isNewRecord = finalDist > this.bestDistance;
    if (isNewRecord) {
      this.bestDistance = finalDist;
      saveBestDistance(this.bestDistance);
      this.updateBestBadges();
    }
    void ytPlayables.sendScore(finalDist);
    void saveRecords(this.getPersistedRecords(), false);

    this.elGameOverOverlay.classList.add('victory');
    this.elGameOverCause.textContent = 'RESCUE COMPLETE — MEGA-AVALANCHE ESCAPED!';
    this.elGameOverTitle.textContent = this.strings.escapedTitle;
    this.elGoLevel.textContent = `LVL ${this.currentLevel}`;
    this.elGoScore.textContent = ytPlayables.formatNumber(finalScore);
    this.elGoBest.textContent = `${ytPlayables.formatNumber(this.bestDistance)} m`;
    this.elNewRecord.classList.toggle('hidden', !isNewRecord);
    this.setAdNotice('');
    this.updateRewardedButtons();
    this.elHud.classList.remove('visible');
    this.elLevelUpBanner.classList.remove('show');
    this.elWeatherBanner.classList.remove('show');
    this.elSlowMoVignette.style.opacity = '0';
    this.elShockwaveOverlay.style.opacity = '0';
    this.elShockwaveRing.style.opacity = '0';
    this.elVignette.style.opacity = '0';
    this.elRadialBlur.style.opacity = '0';
    this.elSpeedLines.style.opacity = '0';
    this.elPhaseBanner.classList.remove('visible', 'yeti');
    this.elPowerupHud.classList.remove('active', 'skates', 'boots', 'snowboard', 'glider');
    this.elFlareBtn.classList.remove('visible');
    this.elTurboMeter.classList.remove('ready', 'boosting');
    this.frostOverlay.clear();
    this.elGameOverOverlay.classList.remove('hidden');

    navigator.vibrate?.([30, 20, 30, 20, 60]);
    this.syncState();
  }

  private grantFlareGun(charges = 3): void {
    const added = Math.max(1, Math.floor(charges));
    this.flareCharges = Math.min(this.maxFlareCharges, this.flareCharges + added);
    this.impactShake = Math.max(this.impactShake, 0.32);
    this.audio.play('powerupPickup', 0.04);
    navigator.vibrate?.([18, 12, 24]);
    const fireHint = this.isTouchDevice ? 'TAP FLARE TO BLAST!' : 'PRESS F / ENTER TO BLAST!';
    this.showCallout(`RESCUE FLARE GUN (${this.flareCharges})! ${fireHint}`, false, true);
  }

  private tryFireFlare(): boolean {
    if (this.screen !== 'playing' || this.flareCharges <= 0 || this.flareFireCooldown > 0) {
      return false;
    }
    this.flareCharges -= 1;
    this.flareFireCooldown = 0.28;
    this.flaresFired += 1;
    this.flares.fire(this.playerS, this.lateralOffset, this.jumpY, this.speed);
    this.impactShake = Math.max(this.impactShake, 0.34);
    this.audio.playFlareFire();
    navigator.vibrate?.(18);

    const muzzlePos = trackWorldPos(this.playerS + 1.2, this.lateralOffset, this.jumpY + 1.25);
    this.particles.emitFlareTrail(muzzlePos, 10);
    return true;
  }

  private activatePowerup(kind: PowerupKind): void {
    if (kind === 'flareGun') {
      this.grantFlareGun(3);
      return;
    }
    this.activePowerup = kind;
    this.powerupMaxDuration =
      kind === 'hangGlider'
        ? 7.2
        : kind === 'snowboard'
          ? 9.5
          : kind === 'iceSkates'
            ? 5.5
            : 4.5;
    this.powerupTimer = this.powerupMaxDuration;
    this.stumbleTimer = 0;
    this.iceSlideTimer = 0;
    this.slideTimer = 0;
    this.queuedAirSlide = false;
    this.impactShake = Math.max(this.impactShake, 0.35);

    // Immediate surge away from the avalanche
    const gapBoost =
      kind === 'hangGlider'
        ? 4.2
        : kind === 'snowboard'
          ? 3.0
          : kind === 'speedBoots'
            ? 3.2
            : 2.0;
    this.avalancheGap = Math.min(AVALANCHE_MAX_GAP, this.avalancheGap + gapBoost);

    if (kind === 'hangGlider') {
      this.inBigAir = false;
      this.activeTrick = null;
      this.trickTimer = 0;
      this.trickCombo = 0;
      this.jumpVel = 0;
      this.glideAltitude = Math.max(this.jumpY, 0.45);
      this.audio.playGliderDeploy();
      navigator.vibrate?.([22, 18, 35]);
      this.showCallout('HANG GLIDER! SOARING ABOVE HAZARDS!', false, true);
    } else {
      this.audio.play('powerupPickup', 0.05);
      navigator.vibrate?.(20);
      if (kind === 'snowboard') {
        this.showCallout('SECRET SNOWBOARD! HIT RAMPS FOR TRICKS!', false, true);
      } else if (kind === 'iceSkates') {
        this.showCallout('ICE SKATES! GLIDE BOOST!', false, false);
      } else {
        this.showCallout('SPEED BOOTS! TURBO BURST!', false, false);
      }
    }
  }

  private tryActivateTurbo(): boolean {
    if (this.screen !== 'playing' || this.turboActive || this.turboCharge < 100) {
      return false;
    }
    this.turboActive = true;
    this.turboTimer = this.turboMaxDuration;
    this.turboKickTimer = 0.72; // Punchy initial FOV kick + radial motion blur surge!
    this.stumbleTimer = 0;
    this.iceSlideTimer = 0;
    this.impactShake = Math.max(this.impactShake, 0.78);
    this.avalancheGap = Math.min(AVALANCHE_MAX_GAP, this.avalancheGap + 4.2);

    this.audio.playTurboBoost();
    navigator.vibrate?.([25, 20, 45]);
    const pos = trackWorldPos(this.playerS, this.lateralOffset, this.jumpY + 0.4);
    this.particles.emitPowerupTrail(pos, 0.25, 0.96, 1.0, 28, 9.5);
    this.showCallout('ICE TURBO BOOST!', false, true);
    return true;
  }

  private triggerTrick(kind: TrickKind): void {
    if (this.activeTrick && this.trickTimer > 0.14) return;
    this.activeTrick = kind;
    this.trickDuration = kind === 'grab' ? 0.48 : 0.54;
    this.trickTimer = this.trickDuration;
    this.trickCombo += 1;
    this.trickCount += 1;

    const multiplier = this.trickCombo;
    const pts = 50 * multiplier;
    this.bonusScore += pts;
    this.avalancheGap = Math.min(AVALANCHE_MAX_GAP, this.avalancheGap + 0.8);

    // Dramatic slow-motion + sweeping low-angle orbit camera for snowboard trick jumps!
    const orbitSide = this.trickCombo % 2 === 1 ? (this.lateralOffset >= 0 ? -1 : 1) : (this.lateralOffset >= 0 ? 1 : -1);
    this.triggerDramaticCamera('trick', orbitSide);

    this.audio.playTrickSuccess(this.trickCombo);
    navigator.vibrate?.(18);

    const pos = trackWorldPos(this.playerS, this.lateralOffset, this.jumpY + 0.6);
    this.particles.emitPowerupTrail(pos, 0.9, 0.35, 1.0, 18, 6.5);

    const label =
      kind === 'spin360'
        ? this.trickCombo >= 2
          ? '720 SPIN!'
          : '360 SPIN!'
        : kind === 'flip'
          ? 'BACKFLIP!'
          : 'METHOD GRAB!';
    this.showCallout(`${label} ${multiplier}x (+${pts})`, false, true);
  }

  private triggerAvalancheShockwave(intensity = 1.0): void {
    const clamped = Math.max(0.45, Math.min(1.35, intensity));
    this.avalancheShockwaveTimer = this.avalancheShockwaveDuration;
    this.avalancheShockwaveStrength = clamped;
    this.avalancheShockwaveCount += 1;

    const shakeBoost = 0.72 * clamped * this.levelConfig.screenShakeScale;
    this.impactShake = Math.max(this.impactShake, shakeBoost);

    const runnerPos = trackWorldPos(this.playerS, this.lateralOffset, this.jumpY);
    this.particles.emitAvalancheShockwave(runnerPos, clamped);
    this.audio.playAvalancheShockwave(clamped);
    navigator.vibrate?.([28, 16, 42]);
  }

  private triggerGameOver(cause: string): void {
    if (this.screen === 'gameover') return;
    this.screen = 'gameover';
    this.escaped = false;
    this.gameOverCause = cause;
    this.impactShake = 1.25;
    this.activePowerup = null;
    this.powerupTimer = 0;
    this.flareCharges = 0;
    this.flareFireCooldown = 0;
    this.flares.reset();
    this.frostOverlay.clear();
    this.frostVignetteIntensity = 0;
    this.avalancheShockwaveTimer = 0;
    this.avalancheShockwaveStrength = 0;
    this.wasAvalancheCritical = false;
    this.iceSlideBoostTimer = 0;
    this.iceSlideKickTimer = 0;
    this.glideAltitude = 0;
    this.glidePitch = 0;
    this.turboActive = false;
    this.turboTimer = 0;
    this.turboKickTimer = 0;
    this.inBigAir = false;
    this.activeTrick = null;
    this.dramaticCamKind = 'none';
    this.dramaticCamTimer = 0;
    this.currentSlowMoFactor = 1.0;
    this.elEscapePrompt.classList.remove('visible');

    const finalDist = Math.floor(this.playerS);
    const finalScore = finalDist + this.bonusScore;
    this.completedRuns += 1;
    const isNewRecord = finalDist > this.bestDistance;
    if (isNewRecord) {
      this.bestDistance = finalDist;
      saveBestDistance(this.bestDistance);
      this.updateBestBadges();
    }
    void ytPlayables.sendScore(finalDist);
    void saveRecords(this.getPersistedRecords(), false);

    this.elGameOverOverlay.classList.remove('victory');
    this.elGameOverCause.textContent = cause;
    this.elGameOverTitle.textContent = this.strings.runEnded;
    this.elGoLevel.textContent = `LVL ${this.currentLevel}`;
    this.elGoScore.textContent = ytPlayables.formatNumber(finalScore);
    this.elGoBest.textContent = `${ytPlayables.formatNumber(this.bestDistance)} m`;
    this.elNewRecord.classList.toggle('hidden', !isNewRecord);
    this.setAdNotice('');
    this.updateRewardedButtons();
    this.elHud.classList.remove('visible');
    this.elLevelUpBanner.classList.remove('show');
    this.elWeatherBanner.classList.remove('show');
    this.elSlowMoVignette.style.opacity = '0';
    this.elShockwaveOverlay.style.opacity = '0';
    this.elShockwaveRing.style.opacity = '0';
    this.elVignette.style.opacity = '0';
    this.elRadialBlur.style.opacity = '0';
    this.elSpeedLines.style.opacity = '0';
    this.elPhaseBanner.classList.remove('visible', 'yeti');
    this.elPowerupHud.classList.remove('active', 'skates', 'boots', 'snowboard', 'glider');
    this.elFlareBtn.classList.remove('visible');
    this.elTurboMeter.classList.remove('ready', 'boosting');
    this.elGameOverOverlay.classList.remove('hidden');

    this.audio.onGameOver();
    this.audio.updateCarveAudio({
      isPlaying: false,
      isGrounded: false,
      isSnowboarding: false,
      isSliding: false,
      isSkating: false,
      isIceSlideBoost: false,
      speedNorm: 0,
      slopeIncline01: 0,
      lateralCarve01: 0,
    });
    this.audio.updateGliderAudio({ isGliding: false, speedNorm: 0, bank01: 0, altitude01: 0 });
    navigator.vibrate?.([40, 30, 80]);
    this.syncState();
  }

  private handleResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (w <= 0 || h <= 0) return;
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5)));
    this.frostOverlay?.resize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private startLoop(): void {
    if (this.disposed) return;
    const tick = (now: number) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);
      this.timer.update(now);
      const dt = Math.min(this.timer.getDelta(), 0.05);
      if (!this.isEffectivelyPaused()) {
        this.step(dt);
      }
      this.render();
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public step(rawDt: number): void {
    this.elapsedTime += rawDt;

    if (this.screen === 'title') {
      this.stepTitle(rawDt);
      return;
    }

    if (this.screen === 'gameover') {
      this.stepGameOver(rawDt);
      return;
    }

    // Handle active Rescue Helicopter grapple, liftoff, or missed-skids sequence
    if (
      this.escapePhase === 'grappling' ||
      this.escapePhase === 'liftoff' ||
      this.escapePhase === 'missed'
    ) {
      this.stepEscapeCinematic(rawDt);
      return;
    }

    // --- ACTIVE GAMEPLAY SIMULATION ---
    const snap = this.input.sample();

    // Slow-motion dramatic timing window (helicopter extraction prompt or trick/boulder freeze-frame)
    let slowMoFactor = this.updateDramaticCameraTimer(rawDt);
    if (this.escapePhase === 'prompt') {
      slowMoFactor = 0.24;
      this.escapePromptTimer = Math.max(0, this.escapePromptTimer - rawDt);
      const frac = Math.max(0, Math.min(1, this.escapePromptTimer / this.escapePromptMax));
      this.elEscapePromptFill.style.width = `${Math.round(frac * 100)}%`;

      // Accept Jump (Space/W/Up/Swipe Up/Gamepad A) or Turbo key to grapple onto the landing skids!
      if (snap.jumpPressed || snap.turboPressed) {
        this.tryTriggerEscapeGrapple();
        return;
      }

      if (this.escapePromptTimer <= 0) {
        // Missed the supply drop grab -> land safely back on the slope and continue endlessly into the next lap!
        this.elEscapePrompt.classList.remove('visible');
        this.bonusScore += 100;
        this.avalancheGap = Math.min(AVALANCHE_MAX_GAP, this.avalancheGap + 3.5);
        this.invulnTimer = Math.max(this.invulnTimer, 1.5);
        this.cycleIndex += 1;
        this.escapePhase = 'none';
        this.helicopter.reset(getEscapeRampS(this.cycleIndex));
        this.showCallout(`CHECKPOINT PASSED! +100 • LAP ${this.cycleIndex + 1}`, false, false);
      }
    }
    this.currentSlowMoFactor = slowMoFactor;

    const dt = rawDt * slowMoFactor;

    // Timers
    if (this.stumbleTimer > 0) this.stumbleTimer = Math.max(0, this.stumbleTimer - dt);
    if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    if (this.iceSlideTimer > 0) this.iceSlideTimer = Math.max(0, this.iceSlideTimer - dt);
    if (this.iceSlideBoostTimer > 0) this.iceSlideBoostTimer = Math.max(0, this.iceSlideBoostTimer - dt);
    if (this.iceSlideKickTimer > 0) this.iceSlideKickTimer = Math.max(0, this.iceSlideKickTimer - dt);
    if (this.slideTimer > 0) this.slideTimer = Math.max(0, this.slideTimer - dt);
    if (this.rampLaunchGrace > 0) this.rampLaunchGrace = Math.max(0, this.rampLaunchGrace - dt);
    if (this.turboKickTimer > 0) this.turboKickTimer = Math.max(0, this.turboKickTimer - dt);
    if (this.flareFireCooldown > 0) this.flareFireCooldown = Math.max(0, this.flareFireCooldown - rawDt);

    const wasGliding = this.activePowerup === 'hangGlider';
    if (this.powerupTimer > 0) {
      this.powerupTimer = Math.max(0, this.powerupTimer - dt);
      if (this.powerupTimer <= 0) {
        this.activePowerup = null;
        if (wasGliding) {
          // Gentle safe touchdown onto the slope with brief landing grace
          this.jumpY = 0;
          this.jumpVel = 0;
          this.glideAltitude = 0;
          this.glidePitch = 0;
          this.invulnTimer = Math.max(this.invulnTimer, 1.0);
          this.particles.emitBurst(
            trackWorldPos(this.playerS, this.lateralOffset, 0.12),
            14,
            5.2,
            2.8
          );
          this.showCallout('SMOOTH LANDING!', false, false);
        }
      }
    }

    // Turbo Boost activation & drain
    if (snap.turboPressed) {
      this.tryActivateTurbo();
    }
    // Rescue Flare Gun firing (F / Enter / Gamepad Y or RT)
    if (snap.flarePressed && this.escapePhase !== 'prompt') {
      this.tryFireFlare();
    }
    if (this.turboActive) {
      this.turboTimer = Math.max(0, this.turboTimer - dt);
      this.turboCharge = (this.turboTimer / this.turboMaxDuration) * 100;
      if (this.turboTimer <= 0) {
        this.turboActive = false;
        this.turboCharge = 0;
      }
    }

    // Active mid-air trick animation timer
    if (this.activeTrick && this.trickTimer > 0) {
      this.trickTimer = Math.max(0, this.trickTimer - dt);
      if (this.trickTimer <= 0) {
        this.activeTrick = null;
      }
    }

    const isSkating = this.activePowerup === 'iceSkates';
    const isBoots = this.activePowerup === 'speedBoots';
    const isSnowboarding = this.activePowerup === 'snowboard';
    const isGliding = this.activePowerup === 'hangGlider';
    const isIceSlideBoost = this.iceSlideBoostTimer > 0;

    // Track real-time downhill slope incline (0 = gentle alpine grade, 1 = steep Mega-Avalanche cliffside drop)
    const rawSlopePitch = -trackSlopePitch(this.playerS);
    this.slopeIncline01 = Math.max(0, Math.min(1, (rawSlopePitch - 0.14) / 0.34));

    // --- SNOWBOARD MID-AIR TRICK JUMPS ---
    if (isSnowboarding && this.jumpY > 0.55 && this.stumbleTimer <= 0 && this.rampLaunchGrace <= 0) {
      if (snap.jumpPressed) {
        this.triggerTrick('spin360');
      } else if (snap.dodgeImpulse !== 0) {
        this.triggerTrick('grab');
      } else if (snap.slidePressed && this.inBigAir) {
        this.triggerTrick('flip');
      }
    }

    // --- HANG GLIDER SOARING ALTITUDE & SMOOTH DESCENT PHYSICS ---
    if (isGliding) {
      this.slideTimer = 0;
      this.queuedAirSlide = false;
      this.jumpVel = 0;
      const inOrNearCave = isCaveDistance(this.playerS) || isCaveDistance(this.playerS + 16);
      const cruiseAlt = inOrNearCave ? 3.2 : 5.5;
      const elapsedGlide = this.powerupMaxDuration - this.powerupTimer;
      const descentWindow = 1.45;
      let targetAlt = cruiseAlt;
      let targetPitch = 0.04;

      if (elapsedGlide < 0.72) {
        // Smooth soaring lift-off
        const u = Math.max(0, Math.min(1, elapsedGlide / 0.72));
        const easeOut = 1 - Math.pow(1 - u, 3);
        targetAlt = 0.45 + (cruiseAlt - 0.45) * easeOut;
        targetPitch = -0.22 * (1 - u);
      } else if (this.powerupTimer < descentWindow) {
        // Gentle aerodynamic flare & descent back onto the mountain slope
        const d = Math.max(0, Math.min(1, this.powerupTimer / descentWindow));
        const smoothD = d * d * (3 - 2 * d);
        targetAlt = cruiseAlt * smoothD;
        targetPitch = 0.16 * (1 - smoothD);
      } else {
        targetAlt = cruiseAlt + Math.sin(this.elapsedTime * 2.5) * 0.24;
        targetPitch = Math.cos(this.elapsedTime * 2.5) * 0.045;
      }

      this.glideAltitude += (targetAlt - this.glideAltitude) * Math.min(1, dt * 8.5);
      this.glidePitch += (targetPitch - this.glidePitch) * Math.min(1, dt * 7.0);
      this.jumpY = this.glideAltitude;
    } else {
      this.glideAltitude = 0;
      this.glidePitch = 0;

      // --- SNAPPY SLIDE / DUCK & EARLY-CANCEL PHYSICS ---
      if (snap.slidePressed && this.stumbleTimer <= 0) {
        if (this.jumpY > 0.06) {
          // Fast-fall slam straight into a slide (skip if doing a snowboard big-air flip!)
          if (!(isSnowboarding && this.inBigAir)) {
            this.jumpVel = Math.min(this.jumpVel, -26.0);
            this.queuedAirSlide = true;
          }
        } else {
          this.slideTimer = 0.68;
          const spdNorm = Math.max(0, (this.speed - BASE_SPEED) / (MAX_SPEED - BASE_SPEED));
          this.audio.playCarveEdgeBurst(spdNorm, this.slopeIncline01, isSnowboarding);
          this.particles.emitBurst(
            trackWorldPos(this.playerS - 0.2, this.lateralOffset, 0.15),
            8,
            4.5,
            2.2
          );
        }
      } else if (snap.slideHeld && this.jumpY <= 0.05 && this.stumbleTimer <= 0) {
        // Holding S / Down Arrow smoothly sustains duck/slide under long ceilings
        this.slideTimer = Math.max(this.slideTimer, 0.22);
      }

      // Jump physics (with responsive early-cancel out of slide!)
      if (snap.jumpPressed && this.jumpY <= 0.04 && this.stumbleTimer <= 0) {
        this.slideTimer = 0;
        this.queuedAirSlide = false;
        this.jumpVel = isSnowboarding ? 11.4 : 9.8;
        this.inBigAir = false;
        this.trickCombo = 0;
        this.audio.play('dodgeWhoosh', 0.08);
      }

      if (this.jumpY > 0 || this.jumpVel !== 0) {
        const isZoneBigAir = this.inBigAir && this.activeBigAirKind !== 'standard';
        const gravity = isZoneBigAir ? 19.2 : this.inBigAir ? 22.0 : 27.5;
        this.jumpY += this.jumpVel * dt;
        this.jumpVel -= gravity * dt;
        if (this.jumpY <= 0) {
          this.jumpY = 0;
          this.jumpVel = 0;
          const landedZoneKind = this.activeBigAirKind;
          if (this.trickCombo > 0) {
            this.avalancheGap = Math.min(AVALANCHE_MAX_GAP, this.avalancheGap + 1.4);
            this.impactShake = Math.max(this.impactShake, 0.34);
            this.showCallout(`CLEAN LANDING! ${this.trickCombo}x COMBO!`, false, true);
          } else if (landedZoneKind === 'chasm') {
            this.bonusScore += 50;
            this.avalancheGap = Math.min(AVALANCHE_MAX_GAP, this.avalancheGap + 1.8);
            this.impactShake = Math.max(this.impactShake, 0.38);
            this.showCallout('CHASM CLEARED! +50', false, true);
          } else if (landedZoneKind === 'boulderField') {
            this.bonusScore += 40;
            this.avalancheGap = Math.min(AVALANCHE_MAX_GAP, this.avalancheGap + 1.5);
            this.impactShake = Math.max(this.impactShake, 0.34);
            this.showCallout('BOULDER FIELD CLEARED! +40', false, true);
          }
          if (landedZoneKind !== 'standard') {
            this.audio.playBigAirLanding();
            navigator.vibrate?.(20);
          }
          this.inBigAir = false;
          this.activeBigAirKind = 'standard';
          this.activeTrick = null;
          this.trickTimer = 0;
          this.trickCombo = 0;
          this.particles.emitBurst(
            trackWorldPos(this.playerS, this.lateralOffset, 0.1),
            landedZoneKind !== 'standard' ? 28 : isSnowboarding ? 16 : 10,
            landedZoneKind !== 'standard' ? 8.6 : isSnowboarding ? 6.0 : 4.2,
            landedZoneKind !== 'standard' ? 4.8 : 3.2
          );
          if (this.queuedAirSlide) {
            this.queuedAirSlide = false;
            this.slideTimer = 0.62;
            const spdNorm = Math.max(0, (this.speed - BASE_SPEED) / (MAX_SPEED - BASE_SPEED));
            this.audio.playCarveEdgeBurst(spdNorm, this.slopeIncline01, isSnowboarding);
          }
        }
      }
    }

    const isSliding = !isGliding && this.slideTimer > 0 && this.jumpY <= 0.08;
    const playerHeight = isSliding ? 0.78 : 1.75;
    const nowInWaterfall = isWaterfallDistance(this.playerS);
    const waterfallBlend = getWaterfallBlend(this.playerS);
    const onSlipperyWaterfallIce =
      nowInWaterfall && this.jumpY <= 0.12 && !isGliding && !isSkating && !isSnowboarding;

    // --- SNAPPY LATERAL DODGING, CARVING & GLIDER BANKING PHYSICS ---
    const curSpeedNorm = Math.max(0, (this.speed - BASE_SPEED) / (MAX_SPEED - BASE_SPEED));
    if (snap.dodgeImpulse !== 0) {
      if (Math.sign(snap.dodgeImpulse) !== Math.sign(this.lateralVel)) {
        this.lateralVel *= onSlipperyWaterfallIce ? 0.38 : 0.15;
      }
      const impulseMag = isGliding ? 16.5 : isSnowboarding ? 22.8 : isSkating ? 21.5 : 19.2;
      this.lateralVel += snap.dodgeImpulse * impulseMag;
      if (isGliding) {
        this.audio.play('dodgeWhoosh', 0.1);
      } else if (isSnowboarding || isSliding || isSkating || isIceSlideBoost || onSlipperyWaterfallIce) {
        this.audio.playCarveEdgeBurst(curSpeedNorm, this.slopeIncline01, isSnowboarding);
      } else {
        this.audio.play('dodgeWhoosh', 0.12);
      }
      if (!isGliding && this.jumpY < 0.1) {
        this.particles.emitBurst(
          trackWorldPos(this.playerS - 0.15, this.lateralOffset, 0.12),
          isSnowboarding ? 10 : 5,
          isSnowboarding ? 5.8 : 3.6,
          isSnowboarding ? 2.6 : 1.8
        );
      }
    } else if (Math.abs(snap.steer) > 0.5 && Math.sign(snap.steer) !== this.lastSteerDir) {
      if (!isGliding && (isSnowboarding || isSliding || isSkating || isIceSlideBoost || onSlipperyWaterfallIce)) {
        this.audio.playCarveEdgeBurst(curSpeedNorm, this.slopeIncline01, isSnowboarding);
      } else {
        this.audio.play('dodgeWhoosh', 0.14);
      }
    }
    this.lastSteerDir = Math.abs(snap.steer) > 0.3 ? Math.sign(snap.steer) : 0;

    const steerMaxSpeed = isGliding
      ? 21.2
      : isSnowboarding
        ? 23.8
        : isSkating || isIceSlideBoost
          ? 22.5
          : isBoots || this.turboActive
            ? 20.5
            : onSlipperyWaterfallIce
              ? 18.8
              : 17.6;
    const targetLatVel = snap.steer * steerMaxSpeed;

    let latResponse: number;
    if (isGliding) {
      latResponse = Math.abs(snap.steer) < 0.05 ? 9.0 : 14.5;
    } else if (this.iceSlideTimer > 0 && !isSkating && !isSnowboarding && !isIceSlideBoost) {
      latResponse = 7.5;
    } else if (onSlipperyWaterfallIce) {
      // Slippery glacial ice surface: lower friction on release, still fair & responsive on sharp dodge!
      latResponse = Math.abs(snap.steer) < 0.05 ? 9.5 : 18.5;
    } else if (Math.abs(snap.steer) < 0.05) {
      latResponse = isSnowboarding ? 14.5 : isSkating ? 16.0 : 23.0;
    } else if (Math.sign(snap.steer) !== Math.sign(this.lateralVel) && Math.abs(this.lateralVel) > 1.0) {
      latResponse = 36.0;
    } else {
      latResponse = isSnowboarding ? 22.0 : isSkating ? 26.0 : 24.5;
    }

    this.lateralVel += (targetLatVel - this.lateralVel) * Math.min(1, dt * latResponse);
    this.lateralOffset += this.lateralVel * dt;

    // Keep runner within snowy corridor with crisp bank clamp
    const maxLat = TRACK_HALF_WIDTH - 0.55;
    if (this.lateralOffset < -maxLat) {
      this.lateralOffset = -maxLat;
      this.lateralVel = Math.max(0, this.lateralVel);
    } else if (this.lateralOffset > maxLat) {
      this.lateralOffset = maxLat;
      this.lateralVel = Math.min(0, this.lateralVel);
    }

    // Mega-Avalanche steeper cliffside drop phase detection
    const nowInMega = isMegaAvalancheDistance(this.playerS);
    const megaBlend = getMegaAvalancheBlend(this.playerS);
    if (nowInMega && !this.wasInMegaAvalanche) {
      this.impactShake = Math.max(this.impactShake, 0.85);
      this.audio.play('megaAvalanche', 0.04);
      navigator.vibrate?.([35, 25, 50]);
      this.showCallout('GIANT ICE BOULDERS! WATCH THE CLIFFSIDE!', true);
    } else if (!nowInMega && this.wasInMegaAvalanche) {
      this.bonusScore += 60;
      this.avalancheGap = Math.min(AVALANCHE_MAX_GAP, this.avalancheGap + 2.5);
      this.audio.play('closeCall', 0.05);
      this.showCallout('CLIFFSIDE SURVIVED! +60', false, true);
    }
    this.wasInMegaAvalanche = nowInMega;

    // --- FORWARD SPRINT, SNOWBOARD CARVING, ICE SLIDE BOOST, GLIDER & TURBO SPEED (SCALED BY LEVEL) ---
    const lvlBase = this.levelConfig.baseSpeed;
    const lvlMax = this.levelConfig.maxSpeed;
    const targetCruiseSpeed =
      Math.min(lvlMax, lvlBase + (this.playerS - this.levelStartS) * 0.018) +
      megaBlend * this.levelConfig.megaSpeedBonus +
      waterfallBlend * 2.4;
    let desiredSpeed = targetCruiseSpeed;
    if (this.stumbleTimer > 0 && !isGliding) {
      desiredSpeed = targetCruiseSpeed * 0.48;
    } else if (this.turboActive) {
      desiredSpeed = targetCruiseSpeed + 20.5 + (isIceSlideBoost ? 5.0 : 0);
    } else if (isIceSlideBoost) {
      desiredSpeed = targetCruiseSpeed + 17.5 + (isBoots ? 4.0 : isSnowboarding ? 3.5 : 0);
    } else if (isBoots) {
      desiredSpeed = targetCruiseSpeed + 16.0;
    } else if (isSnowboarding) {
      desiredSpeed = targetCruiseSpeed + 14.0;
    } else if (isGliding) {
      desiredSpeed = targetCruiseSpeed + 13.0;
    } else if (isSkating) {
      desiredSpeed = targetCruiseSpeed + 11.5;
    } else if (this.iceSlideTimer > 0) {
      desiredSpeed = targetCruiseSpeed * 0.85;
    } else if (isSliding) {
      desiredSpeed = targetCruiseSpeed + 2.2;
    }

    const accelRate =
      this.turboActive || isBoots || isIceSlideBoost ? 46.0 : desiredSpeed > this.speed ? 18.0 : 26.0;
    this.speed += (desiredSpeed - this.speed) * Math.min(1, dt * (accelRate / 10));
    this.playerS += this.speed * dt;

    // Massive Chasm drop check (only fatal if runner runs off the lip on foot without launching/jumping/gliding!)
    if (isOverChasm(this.playerS) && this.jumpY <= 0.14 && !isGliding) {
      this.triggerGameOver('FELL INTO GLACIAL CHASM');
      return;
    }

    // Check 60+ Level Progression Milestone!
    if (this.playerS >= this.levelTargetS) {
      this.advanceToNextLevel();
    }

    // Cave & Frozen Waterfall transition detection, atmospheric echo reverb & callout
    const nowInCave = isCaveDistance(this.playerS);
    if (nowInCave && !this.wasInCave) {
      this.showCallout('ICY CAVE! COLLECT CRYSTALS FOR TURBO!', false);
    } else if (!nowInCave && this.wasInCave) {
      this.showCallout('BACK TO THE SLOPES!', false);
    }
    this.wasInCave = nowInCave;

    if (nowInWaterfall && !this.wasInWaterfall) {
      this.showCallout('FROZEN WATERFALL! SLIPPERY ICE & FALLING ICICLES!', false);
    }
    this.wasInWaterfall = nowInWaterfall;

    // Emit billowing icy mist rising from flanking frozen waterfall walls
    if (waterfallBlend > 0.18) {
      this.waterfallMistAccum += dt * (11.0 * waterfallBlend);
      if (this.waterfallMistAccum >= 1) {
        this.waterfallMistAccum = 0;
        const side: -1 | 1 = Math.random() < 0.5 ? -1 : 1;
        const mistS = this.playerS + 8 + Math.random() * 24;
        const mistPos = trackWorldPos(mistS, side * (TRACK_HALF_WIDTH + 0.9), 0.5);
        this.particles.emitWaterfallMist(mistPos, side);
      }
    }

    const caveBlend = getCaveBlend(this.playerS);
    this.audio.setCaveReverb(Math.max(caveBlend, waterfallBlend * 0.32));

    // Avalanche chase logic (balanced high-level scaling: intense pursuit pressure with fair clutch recovery)
    const farSurgeBonus =
      this.avalancheGap > 13.5
        ? this.levelConfig.avalancheSurgeRate * 0.52 * Math.min(1, (this.avalancheGap - 13.5) / 8.5)
        : 0;
    const clutchEaseOff =
      this.avalancheGap < 6.5 && this.stumbleTimer <= 0 && !nowInMega
        ? 0.28 * (1 - Math.max(0, this.avalancheGap) / 6.5)
        : 0;
    const avalancheSpeed =
      targetCruiseSpeed +
      this.levelConfig.avalanchePursuitDelta +
      megaBlend * this.levelConfig.megaPursuitBonus +
      farSurgeBonus -
      clutchEaseOff;
    const gapDelta = (this.speed - avalancheSpeed) * dt;
    this.avalancheGap = Math.min(AVALANCHE_MAX_GAP, this.avalancheGap + gapDelta);
    if (isGliding) {
      // Soaring high above the roaring avalanche keeps the mountaineer safely out of reach!
      this.avalancheGap = Math.max(this.avalancheGap, AVALANCHE_CATCH_GAP + 5.2);
    }

    // Tick Avalanche Surge Shockwave timers
    if (this.avalancheShockwaveTimer > 0) {
      this.avalancheShockwaveTimer = Math.max(0, this.avalancheShockwaveTimer - rawDt);
    }
    if (this.avalancheShockwaveCooldown > 0) {
      this.avalancheShockwaveCooldown = Math.max(0, this.avalancheShockwaveCooldown - rawDt);
    }

    // Update world chunks, hazards, power-ups, ramps, cave crystals & roaring Yeti
    this.track.updateTime(this.elapsedTime);
    this.track.update(this.playerS);
    this.hazards.updateTime(this.elapsedTime);
    const hazardEvents = this.hazards.update(
      dt,
      this.playerS,
      this.lateralOffset,
      this.jumpY,
      playerHeight,
      true,
      this.speed,
      this.levelConfig.hazardDensity,
      this.levelConfig.reactionWindowScale
    );
    this.megaBoulderNearby01 = hazardEvents.megaBoulderNearby01;

    const powerupEvents = this.powerups.update(
      dt,
      this.playerS,
      this.lateralOffset,
      this.jumpY,
      true,
      isSnowboarding
    );

    const wasYetiActive = this.yetiActive;
    const yetiEvents = this.yeti.update(
      dt,
      this.playerS,
      this.lateralOffset,
      this.jumpY,
      this.speed,
      true,
      this.levelConfig.yetiCooldownScale,
      this.levelConfig.reactionWindowScale,
      this.levelConfig.yetiThrowsPerAmbush,
      this.levelConfig.snowbankYetiFrequency,
      this.turboActive
    );
    this.yetiActive = yetiEvents.yetiActive;
    this.yetiSnowballsActive = yetiEvents.snowballsActive;
    this.snowbankYetisActive = yetiEvents.snowbankYetisActive;

    const runnerPos = trackWorldPos(this.playerS, this.lateralOffset, this.jumpY);

    // Roaring Yeti events & giant snowball impacts (soaring on Hang Glider clears snowballs!)
    if (yetiEvents.roared) {
      this.audio.play('yetiRoar', 0.06);
      this.impactShake = Math.max(this.impactShake, 0.58);
      if (!wasYetiActive) {
        this.showCallout('ROARING YETI! DODGE GIANT SNOWBALLS!', true);
      }
    }
    if (yetiEvents.threwSnowball) {
      this.audio.play('snowballThrow', 0.08);
    }
    if (yetiEvents.yetiLandedPos) {
      this.particles.emitBurst(yetiEvents.yetiLandedPos, 12, 6.2, 4.5);
      this.impactShake = Math.max(this.impactShake, 0.18);
    }
    if (yetiEvents.snowballTrailPos) {
      this.particles.emitBurst(yetiEvents.snowballTrailPos, 3, 2.5, 1.2);
    }
    if (yetiEvents.snowballLandedPos) {
      this.particles.emitBurst(yetiEvents.snowballLandedPos, 28, 10.5, 8.2);
      this.audio.play('boulderImpact', 0.08);
      this.impactShake = Math.max(this.impactShake, 0.52);
    }
    if (yetiEvents.hitBySnowball && this.invulnTimer <= 0 && !isGliding) {
      if (this.turboActive) {
        this.particles.emitBurst(runnerPos, 28, 10.5, 8.2);
        this.particles.emitPowerupTrail(runnerPos, 0.25, 0.96, 1.0, 18, 8.0);
        this.impactShake = Math.max(this.impactShake, 0.42);
        this.audio.play('boulderImpact', 0.1);
        this.bonusScore += 25;
        this.showCallout('TURBO SNOWBALL SMASH! +25', false, true);
      } else {
        this.particles.emitBurst(runnerPos, 32, 9.5, 7.8);
        if (this.stumbleTimer > 0 || this.avalancheGap < 5.0) {
          this.triggerGameOver('CRUSHED BY YETI SNOWBALL');
          return;
        } else {
          this.stumbleTimer = 1.0;
          this.invulnTimer = 1.25;
          this.slideTimer = 0;
          this.speed *= 0.5;
          this.avalancheGap = Math.max(AVALANCHE_CATCH_GAP + 1.8, this.avalancheGap - 5.4);
          this.impactShake = 0.95;
          this.audio.play('stumble', 0.08);
          navigator.vibrate?.(35);
          this.showCallout('YETI SNOWBALL HIT! AVALANCHE CLOSING!', true);
        }
      }
    } else if (yetiEvents.dodgedSnowball) {
      this.bonusScore += 20;
      this.avalancheGap = Math.min(AVALANCHE_MAX_GAP, this.avalancheGap + 1.1);
      this.audio.play('closeCall', 0.06);
      this.showCallout('SNOWBALL DODGE! +20', false, true);
    }

    // Aggressive Snowbank Yeti Ambush events (high-level descents: eruption, swipe, dodge, turbo smash, hit)
    if (yetiEvents.ambushEruptedPos) {
      this.particles.emitSnowbankEruption(yetiEvents.ambushEruptedPos, yetiEvents.ambushEruptedSide);
      this.impactShake = Math.max(this.impactShake, 0.42);
    }
    if (yetiEvents.ambushRoared) {
      this.audio.play('yetiRoar', 0.1);
      this.impactShake = Math.max(this.impactShake, 0.54);
      const sideText = yetiEvents.ambushEruptedSide > 0 ? 'RIGHT' : 'LEFT';
      this.showCallout(`SNOWBANK YETI (${sideText})! DODGE OR BLAST!`, true);
    }
    if (yetiEvents.ambushSwiped) {
      this.audio.playYetiSwipe();
      this.impactShake = Math.max(this.impactShake, 0.46);
    }
    if (yetiEvents.smashedAmbushPos) {
      this.particles.emitSnowbankEruption(yetiEvents.smashedAmbushPos, yetiEvents.ambushEruptedSide);
      this.particles.emitPowerupTrail(yetiEvents.smashedAmbushPos, 0.25, 0.96, 1.0, 24, 9.0);
      this.impactShake = Math.max(this.impactShake, 0.58);
      this.audio.play('boulderImpact', 0.08);
      this.bonusScore += 45;
      this.snowbankYetisDefeated += 1;
      this.avalancheGap = Math.min(AVALANCHE_MAX_GAP, this.avalancheGap + 1.8);
      navigator.vibrate?.([22, 14, 30]);
      this.showCallout('TURBO YETI SMASH! +45', false, true);
    } else if (yetiEvents.hitByAmbush && this.invulnTimer <= 0 && !isGliding) {
      this.particles.emitBurst(runnerPos, 34, 10.2, 8.2);
      if (this.stumbleTimer > 0 || this.avalancheGap < 5.5) {
        this.triggerGameOver('SWIPED BY SNOWBANK YETI');
        return;
      } else {
        this.stumbleTimer = 1.05;
        this.invulnTimer = 1.3;
        this.slideTimer = 0;
        this.speed *= 0.48;
        this.avalancheGap = Math.max(AVALANCHE_CATCH_GAP + 1.7, this.avalancheGap - 5.8);
        this.impactShake = 1.0;
        this.audio.play('stumble', 0.08);
        navigator.vibrate?.(40);
        this.showCallout('YETI SWIPE! AVALANCHE CLOSING!', true);
      }
    } else if (yetiEvents.dodgedAmbush && !isGliding) {
      this.bonusScore += 30;
      this.avalancheGap = Math.min(AVALANCHE_MAX_GAP, this.avalancheGap + 1.35);
      this.audio.play('closeCall', 0.06);
      this.showCallout('YETI SWIPE DODGE! +30', false, true);
    }

    // Update active Rescue Flare projectiles & fiery-ice obstacle detonations
    const flareEvents = this.flares.update(dt, this.hazards, this.yeti, this.elapsedTime);
    for (const trailPos of flareEvents.trailPositions) {
      this.particles.emitFlareTrail(trailPos, 3);
    }
    for (const det of flareEvents.detonations) {
      this.particles.emitFlareExplosion(det.pos);
      this.audio.playFlareExplosion();
      this.impactShake = Math.max(this.impactShake, det.kind === 'snowbankYeti' ? 0.84 : 0.72);
      const isSnowbankYeti = det.kind === 'snowbankYeti';
      this.bonusScore += isSnowbankYeti ? 50 : 35;
      if (isSnowbankYeti) {
        this.snowbankYetisDefeated += 1;
      }
      this.flaresBlasted += 1;
      this.avalancheGap = Math.min(AVALANCHE_MAX_GAP, this.avalancheGap + (isSnowbankYeti ? 1.85 : 1.4));
      navigator.vibrate?.([22, 14, 30]);
      this.showCallout(det.label, false, true);
    }

    // Power-up collection
    if (powerupEvents.collectedKind) {
      this.activatePowerup(powerupEvents.collectedKind);
      if (powerupEvents.collectedPos) {
        const k = powerupEvents.collectedKind;
        const r = k === 'flareGun' ? 1.0 : k === 'hangGlider' ? 0.18 : k === 'snowboard' ? 0.92 : k === 'iceSkates' ? 0.22 : 1.0;
        const g = k === 'flareGun' ? 0.32 : k === 'hangGlider' ? 0.95 : k === 'snowboard' ? 0.34 : k === 'iceSkates' ? 0.92 : 0.55;
        const b = k === 'flareGun' ? 0.12 : k === 'hangGlider' ? 0.72 : k === 'snowboard' ? 1.0 : k === 'iceSkates' ? 1.0 : 0.14;
        this.particles.emitPowerupTrail(powerupEvents.collectedPos, r, g, b, 24, 8.5);
      }
    }

    // Snow/Ice Ramp & Chasm/Boulder-Field Kicker Launch into Big Air!
    if (powerupEvents.hitRampPos && !isGliding) {
      const rampKind = powerupEvents.hitRampKind ?? 'standard';
      const isZoneRamp = rampKind === 'chasm' || rampKind === 'boulderField';
      this.slideTimer = 0;
      this.queuedAirSlide = false;
      this.stumbleTimer = 0;
      this.jumpY = Math.max(this.jumpY, isZoneRamp ? 1.55 : 1.15);
      this.jumpVel = isZoneRamp
        ? isSnowboarding
          ? 17.6
          : 16.0
        : isSnowboarding
          ? 15.8
          : 12.6;
      if (isZoneRamp) {
        // Forgiving forward launch boost so the mountaineer reliably clears massive chasms & boulder fields!
        this.speed = Math.max(this.speed, targetCruiseSpeed + 5.5);
      }
      this.inBigAir = true;
      this.activeBigAirKind = rampKind;
      this.trickCombo = 0;
      this.rampLaunchGrace = 0.08;
      this.impactShake = Math.max(this.impactShake, isZoneRamp ? 0.38 : 0.26);
      this.audio.playRampLaunch();
      if (isZoneRamp) {
        this.audio.playBigAirWindRush();
      }
      this.particles.emitBurst(powerupEvents.hitRampPos, isZoneRamp ? 24 : 18, isZoneRamp ? 8.2 : 6.8, isZoneRamp ? 6.4 : 5.2);
      if (isSnowboarding) {
        this.particles.emitPowerupTrail(powerupEvents.hitRampPos, 0.92, 0.35, 1.0, 18, 6.8);
        this.showCallout(
          rampKind === 'chasm'
            ? 'CHASM BIG AIR! DO TRICKS!'
            : 'BIG AIR! PRESS JUMP / L / R FOR TRICKS!',
          false,
          true
        );
      } else if (rampKind === 'chasm') {
        this.showCallout('MASSIVE CHASM LEAP!', false, true);
      } else if (rampKind === 'boulderField') {
        this.showCallout('BOULDER FIELD JUMP!', false, true);
      } else {
        this.showCallout('BIG AIR JUMP!', false, false);
      }
    }

    // Collectible Glowing Ice Crystals inside Caves -> fill Turbo Boost Meter!
    if (powerupEvents.collectedCrystals.length > 0) {
      const wasReady = this.turboCharge >= 100;
      for (const cPos of powerupEvents.collectedCrystals) {
        this.crystalsCollected += 1;
        this.bonusScore += 25;
        if (!this.turboActive) {
          this.turboCharge = Math.min(100, this.turboCharge + 20);
        }
        this.particles.emitPowerupTrail(cPos, 0.22, 0.95, 1.0, 14, 5.5);
        this.audio.playCrystalPickup(this.turboCharge / 100);
      }
      navigator.vibrate?.(12);
      if (!wasReady && this.turboCharge >= 100 && !this.turboActive) {
        const triggerHint = this.isTouchDevice ? 'TAP BOOST!' : 'PRESS SHIFT OR E!';
        this.showCallout(`TURBO READY! ${triggerHint}`, false, true);
      }
    }

    // Boulder impact burst & shake
    if (hazardEvents.boulderLandedPos) {
      this.particles.emitBurst(hazardEvents.boulderLandedPos, 24, 9.0, 7.5);
      this.audio.play('boulderImpact', 0.1);
      this.impactShake = Math.max(this.impactShake, 0.42);
    }

    // Falling icicle crack telegraph & crystalline shatter on impact
    if (hazardEvents.icicleCracked) {
      this.audio.playIcicleCrack();
    }
    if (hazardEvents.icicleShatteredPos) {
      this.particles.emitIcicleShatter(hazardEvents.icicleShatteredPos);
      this.audio.playIcicleShatter();
      this.impactShake = Math.max(this.impactShake, 0.32);
    }

    // Shimmering Blue Ice Slide Patch -> High-Speed Turbo Boost + Icy Sparks & FOV Surge!
    if (hazardEvents.hitIcePatch && !isGliding) {
      this.iceSlideBoostTimer = 2.25;
      this.iceSlideKickTimer = 0.55;
      this.iceSlideTimer = 0;
      this.stumbleTimer = 0;
      this.bonusScore += 25;
      this.speed = Math.min(MAX_SPEED + 12, Math.max(this.speed + 8.5, targetCruiseSpeed + 16.5));
      this.avalancheGap = Math.min(AVALANCHE_MAX_GAP, this.avalancheGap + 2.4);
      if (!this.turboActive) {
        this.turboCharge = Math.min(100, this.turboCharge + 8);
      }
      this.impactShake = Math.max(this.impactShake, 0.36);
      this.audio.playIceSlideBoost();
      navigator.vibrate?.([16, 12, 24]);
      this.particles.emitIceSlideSparks(runnerPos, 26, 9.5);
      this.particles.emitBurst(runnerPos, 14, 6.2, 4.4);
      this.showCallout('ICE SLIDE BOOST!', false, true);
    }

    // Obstacle collision (Hang Glider safely clears all ground hazards; Turbo Boost smashes through!)
    if (hazardEvents.hitObstacle && this.invulnTimer <= 0 && !isGliding) {
      if (this.turboActive) {
        this.particles.emitBurst(runnerPos, 24, 9.5, 7.5);
        this.particles.emitPowerupTrail(runnerPos, 0.25, 0.96, 1.0, 16, 7.5);
        this.impactShake = Math.max(this.impactShake, 0.35);
        this.audio.play('boulderImpact', 0.12);
        this.bonusScore += 20;
        this.showCallout('TURBO SMASH! +20', false, true);
      } else {
        this.particles.emitBurst(runnerPos, 28, 8.5, 7.0);
        if (this.stumbleTimer > 0 || this.avalancheGap < 5.5) {
          this.triggerGameOver(hazardEvents.hitCause);
          return;
        } else {
          this.stumbleTimer = 1.05;
          this.invulnTimer = 1.25;
          this.slideTimer = 0;
          this.speed *= 0.48;
          this.avalancheGap = Math.max(AVALANCHE_CATCH_GAP + 1.6, this.avalancheGap - 6.2);
          this.impactShake = 0.85;
          this.audio.play('stumble', 0.08);
          navigator.vibrate?.(30);
          this.showCallout('STUMBLED! AVALANCHE CLOSING!', true);
        }
      }
    }

    // Low ceiling slide-clear bonus & near-miss giant boulder slow-motion!
    if (hazardEvents.lowClear) {
      this.bonusScore += 15;
      this.avalancheGap = Math.min(AVALANCHE_MAX_GAP, this.avalancheGap + 0.9);
      this.audio.play('closeCall', 0.06);
      this.showCallout('LOW SLIDE! +15', false);
    } else if (hazardEvents.nearMiss && !isGliding) {
      const isGiantBoulder =
        hazardEvents.nearMissKind === 'megaIceBoulder' ||
        hazardEvents.nearMissKind === 'fallingBoulder';
      const isIcicle = hazardEvents.nearMissKind === 'fallingIcicle';
      const pts = isGiantBoulder ? 35 : isIcicle ? 20 : 15;
      this.bonusScore += pts;
      this.avalancheGap = Math.min(AVALANCHE_MAX_GAP, this.avalancheGap + (isGiantBoulder ? 1.8 : 1.1));
      this.audio.play('closeCall', 0.06);
      if (isGiantBoulder) {
        this.triggerDramaticCamera('boulderDodge', hazardEvents.nearMissSide);
        this.impactShake = Math.max(this.impactShake, 0.34);
        navigator.vibrate?.(16);
        this.showCallout(
          hazardEvents.nearMissKind === 'megaIceBoulder'
            ? 'GIANT BOULDER DODGE! +35'
            : 'BOULDER NEAR MISS! +35',
          false,
          true
        );
      } else if (isIcicle) {
        this.showCallout('ICICLE DODGE! +20', false, true);
      } else {
        this.showCallout('CLOSE CALL! +15', false);
      }
    }

    // Check if avalanche caught the runner
    if (this.avalancheGap <= AVALANCHE_CATCH_GAP && !isGliding) {
      this.avalancheGap = 0;
      this.triggerGameOver('ENGULFED BY AVALANCHE');
      return;
    }

    // Dynamic Alpine Weather System transition across the 60+ levels & mid-run phases
    const levelLen = Math.max(1, this.levelTargetS - this.levelStartS);
    const levelProg = Math.max(0, Math.min(1, (this.playerS - this.levelStartS) / levelLen));
    this.updateWeatherSystem(rawDt, levelProg, nowInMega);

    // Runner placement, shivering animation & frost breath / cold-air crystal particles
    const trickProgress =
      this.activeTrick && this.trickDuration > 0
        ? 1 - this.trickTimer / this.trickDuration
        : 0;
    const steerNorm = Math.max(-1, Math.min(1, this.lateralVel / steerMaxSpeed));
    this.runner.root.position.copy(runnerPos);
    this.runner.root.rotation.y = trackYaw(this.playerS);
    this.runner.update(dt, {
      isRunning: true,
      speed: this.speed,
      steer: steerNorm,
      jumpY: this.jumpY,
      isSliding,
      stumbleTimer: this.stumbleTimer,
      iceSlideTimer: this.iceSlideTimer,
      invulnTimer: this.invulnTimer,
      activePowerup: this.activePowerup,
      inBigAir: this.inBigAir,
      activeTrick: this.activeTrick,
      trickProgress,
      turboActive: this.turboActive || isIceSlideBoost,
      isGliding,
      glidePitch: this.glidePitch,
      coldIntensity: this.coldIntensity,
      shiverIntensity: this.shiverIntensity,
    });
    this.updateMountaineerColdEffects(dt, caveBlend, true);

    // Boot snow spray, slide spray & directional snowboard/dodge carving snow plumes
    const carvingIntensity = isSnowboarding
      ? 1.45 + Math.abs(this.lateralVel) * 0.16
      : isIceSlideBoost
        ? 1.65
        : isSliding
          ? 1.55
          : 0.78;
    this.bootSprayAccum += dt * (this.speed * carvingIntensity);
    if (this.bootSprayAccum >= 1 && !isGliding && this.jumpY < 0.1) {
      this.bootSprayAccum = 0;
      const steerSign = Math.abs(this.lateralVel) > 2.2 ? -Math.sign(this.lateralVel) : this.snowTrackFootSign * 0.45;
      const carveSide = isSnowboarding ? steerSign * 0.45 : steerSign * 0.22;
      const sprayOrigin = trackWorldPos(this.playerS - 0.35, this.lateralOffset + carveSide, 0.12);
      const count = isSnowboarding ? 6 : isSliding ? 5 : 3;
      const sprayPower = isSnowboarding ? 1.35 : isSliding ? 1.15 : 0.78;
      this.particles.emitCarveSpray(sprayOrigin, steerSign, count, sprayPower);
    }

    // Recessed footprints / snowboard carve trail left in the fresh snow behind the runner
    if (!isGliding && this.jumpY < 0.08 && !isCaveDistance(this.playerS) && !isOverChasm(this.playerS)) {
      this.snowTrackAccum += this.speed * dt;
      const trackSpacing = isSnowboarding || isSliding || isIceSlideBoost ? 0.55 : 0.85;
      if (this.snowTrackAccum >= trackSpacing) {
        this.snowTrackAccum = 0;
        const footLat = isSnowboarding || isSliding || isIceSlideBoost ? 0 : this.snowTrackFootSign * 0.16;
        this.snowTrackFootSign *= -1;
        this.track.stampSnowTrack(
          this.playerS - 0.25,
          this.lateralOffset + footLat,
          isSnowboarding || isSliding || isIceSlideBoost
        );
      }
    }

    // Glowing power-up / Hang Glider wingtip / Ice Slide Boost / Turbo Boost trail
    if (this.activePowerup || this.turboActive || isIceSlideBoost) {
      this.trailAccum += dt * (this.turboActive || isIceSlideBoost ? 34 : 24);
      if (this.trailAccum >= 1) {
        this.trailAccum = 0;
        if (isGliding) {
          // Twin shimmering emerald-gold wingtip slipstream ribbons
          for (const tipSide of [-1, 1] as const) {
            const tipOrigin = trackWorldPos(
              this.playerS - 0.8,
              this.lateralOffset + tipSide * 2.15,
              this.jumpY + 2.08 - steerNorm * tipSide * 0.55
            );
            this.particles.emitPowerupTrail(tipOrigin, 0.22, 0.96, 0.76, 1, 0.65);
          }
        } else if (isIceSlideBoost) {
          const sparkOrigin = trackWorldPos(
            this.playerS - 0.35,
            this.lateralOffset,
            this.jumpY + 0.1
          );
          this.particles.emitIceSlideSparks(sparkOrigin, 3, 5.2);
        } else {
          const sideOffset = (Math.random() < 0.5 ? -1 : 1) * 0.34;
          const trailOrigin = trackWorldPos(
            this.playerS - 0.55,
            this.lateralOffset + sideOffset,
            this.jumpY + 0.14
          );
          if (this.turboActive) {
            this.particles.emitPowerupTrail(trailOrigin, 0.25, 0.96, 1.0, 2, 2.2);
          } else if (this.activePowerup === 'snowboard') {
            this.particles.emitPowerupTrail(trailOrigin, 0.88, 0.28, 1.0, 2, 1.9);
          } else if (this.activePowerup === 'iceSkates') {
            this.particles.emitPowerupTrail(trailOrigin, 0.18, 0.88, 1.0, 1, 1.4);
          } else {
            this.particles.emitPowerupTrail(trailOrigin, 1.0, 0.52, 0.12, 2, 1.8);
          }
        }
      }
    }

    // Endless Chopper Supply-Drop Checkpoint approach & launch ramp trigger at end of Mega-Avalanche phase
    const escapeRampS = this.helicopter.getEscapeRampS();
    const distToEscape = escapeRampS - this.playerS;
    if (this.escapePhase === 'none' && distToEscape <= 105 && distToEscape > 6) {
      this.escapePhase = 'approaching';
      this.showCallout(`CHOPPER SUPPLY DROP AHEAD! LAP ${this.cycleIndex + 1}`, false, true);
    }
    if (
      (this.escapePhase === 'approaching' || this.escapePhase === 'none') &&
      this.playerS >= escapeRampS - 2.0 &&
      this.playerS <= escapeRampS + 14.0
    ) {
      // Launch runner dramatically off the cliffside extraction ramp into slow-motion grapple prompt!
      this.escapePhase = 'prompt';
      this.escapePromptTimer = this.escapePromptMax;
      this.slideTimer = 0;
      this.queuedAirSlide = false;
      this.stumbleTimer = 0;
      this.jumpY = Math.max(this.jumpY, 2.35);
      this.jumpVel = 13.8;
      this.inBigAir = true;
      this.impactShake = Math.max(this.impactShake, 0.48);
      this.audio.playRampLaunch();
      this.particles.emitBurst(trackWorldPos(escapeRampS, this.lateralOffset, 1.8), 22, 8.2, 6.2);
      this.elEscapePromptFill.style.width = '100%';
      this.elEscapePrompt.classList.add('visible');
    }

    // Avalanche proximity [0 = far/safe, 1 = right behind]
    const proximity01 = Math.max(
      0,
      Math.min(1, 1 - (this.avalancheGap - AVALANCHE_CATCH_GAP) / (AVALANCHE_START_GAP - AVALANCHE_CATCH_GAP))
    );

    // Dramatic Avalanche Surge Shockwave trigger when avalanche surges dangerously close behind!
    const isAvalancheCritical = this.avalancheGap <= 7.2 && !isGliding;
    if (isAvalancheCritical) {
      const surgeIntensity = Math.max(
        0.55,
        Math.min(1.25, 0.62 + Math.pow(proximity01, 1.35) * 0.55 + megaBlend * 0.16)
      );
      if ((!this.wasAvalancheCritical && this.avalancheShockwaveCooldown <= 0.35) || this.avalancheShockwaveCooldown <= 0) {
        this.triggerAvalancheShockwave(surgeIntensity);
        this.avalancheShockwaveCooldown = Math.max(
          1.35,
          2.55 - proximity01 * 0.95 - this.levelConfig.avalancheSurgeRate * 0.25
        );
      }
    }
    this.wasAvalancheCritical = isAvalancheCritical;
    const rushIntensity = Math.min(
      1,
      (this.turboActive ? 0.95 : isIceSlideBoost ? 0.82 : isGliding ? 0.48 : 0) + megaBlend * 0.65
    );
    // Keep avalanche billows safely behind the camera near plane while alive so forward sightline stays crystal clear
    const visualAvalancheS = Math.min(this.playerS - this.avalancheGap, this.playerS - 14.5);
    this.avalanche.update(dt, visualAvalancheS, proximity01, megaBlend);
    const heliStatus = this.helicopter.update(dt, this.playerS, this.escapePhase);
    this.particles.update(
      dt,
      runnerPos,
      this.speed,
      proximity01,
      rushIntensity,
      this.weatherStorm01,
      this.weatherWhiteout01
    );
    this.audio.updateAvalancheRumble(Math.min(1, proximity01 + megaBlend * 0.25), true);
    this.audio.updateOrchestra({
      isPlaying: true,
      proximity01,
      avalancheGap: this.avalancheGap,
      megaBlend,
      caveBlend,
      waterfallBlend,
      slowMoFactor,
      inBigAir: this.inBigAir,
    });

    // Dynamic High-Altitude Wind, Snowboard Carving/Scraping & Hang Glider Audio
    const speedNorm = Math.max(0, (this.speed - BASE_SPEED) / (MAX_SPEED - BASE_SPEED));
    const boostIntensity = this.turboActive
      ? 1.0
      : isIceSlideBoost
        ? 0.92
        : this.activePowerup === 'speedBoots'
          ? 0.85
          : this.activePowerup === 'snowboard'
            ? 0.72
            : isGliding
              ? 0.65
              : this.activePowerup === 'iceSkates'
                ? 0.58
                : 0;
    this.audio.updateWindAudio({
      speedNorm,
      boostIntensity,
      proximity01,
      megaBlend,
      caveBlend,
      isPlaying: true,
      slowMoFactor,
      weatherStorm01: this.weatherStorm01,
      weatherWhiteout01: this.weatherWhiteout01,
      isGliding,
    });
    this.audio.updateCarveAudio({
      isPlaying: true,
      isGrounded: !isGliding && this.jumpY <= 0.12,
      isSnowboarding,
      isSliding,
      isSkating,
      isIceSlideBoost,
      speedNorm,
      slopeIncline01: this.slopeIncline01,
      lateralCarve01: Math.min(1, Math.abs(this.lateralVel) / 14.0),
    });
    this.audio.updateGliderAudio({
      isGliding,
      speedNorm,
      bank01: Math.abs(steerNorm),
      altitude01: Math.max(0, Math.min(1, this.glideAltitude / 5.5)),
    });
    this.audio.updateHelicopterRotor(
      heliStatus.rotorProximity01,
      heliStatus.rotorProximity01 > 0.02,
      slowMoFactor
    );

    // Dynamic Screen-Edge Frost & Ice Crystal Vignetting (thickens with speed, turbo/ice slides, and blizzard whiteouts)
    const speedFrost = Math.max(0, Math.min(1, (this.speed - BASE_SPEED) / (MAX_SPEED - BASE_SPEED)));
    const boostFrost = this.turboActive ? 0.42 : isIceSlideBoost ? 0.36 : isSkating ? 0.16 : 0;
    const weatherFrost = this.weatherStorm01 * 0.42 + this.weatherWhiteout01 * 0.88;
    const coldFrost = Math.max(0, this.coldIntensity - 0.35) * 0.25;
    const targetFrost = Math.min(
      1,
      speedFrost * 0.56 + boostFrost + weatherFrost + coldFrost + caveBlend * 0.14
    );
    const shimmerBoost = Math.min(
      1,
      (this.turboActive || isIceSlideBoost ? 0.85 : 0) + this.weatherWhiteout01 * 0.9 + speedFrost * 0.45
    );
    this.frostVignetteIntensity = this.frostOverlay.update(
      rawDt,
      targetFrost,
      shimmerBoost,
      this.elapsedTime
    );

    this.updateLightsAndSky(rawDt, runnerPos, caveBlend, megaBlend);
    this.updateGameplayCamera(rawDt, dt, runnerPos, proximity01, caveBlend, megaBlend, isSliding);
    this.updateHUD(proximity01, megaBlend);
    this.syncState();
  }

  private stepEscapeCinematic(dt: number): void {
    const megaBlend = 1.0;

    if (this.escapePhase === 'missed') {
      this.missedEscapeTimer += dt;
      // Runner tumbles past the cliff edge while the helicopter pulls away and avalanche swallows them
      this.playerS += this.speed * 0.55 * dt;
      this.jumpVel -= 26.0 * dt;
      this.jumpY = Math.max(-2.5, this.jumpY + this.jumpVel * dt);
      this.avalancheGap = Math.max(0, this.avalancheGap - 22.0 * dt);

      const runnerPos = trackWorldPos(this.playerS, this.lateralOffset, Math.max(0, this.jumpY));
      this.runner.root.position.copy(runnerPos);
      this.runner.update(dt, {
        isRunning: true,
        speed: this.speed * 0.4,
        steer: 0,
        jumpY: Math.max(0.2, this.jumpY),
        isSliding: false,
        stumbleTimer: 1.0,
        iceSlideTimer: 0,
        invulnTimer: 0,
        activePowerup: null,
      });

      const heliStatus = this.helicopter.update(dt, this.playerS, 'missed');
      this.helicopter.updateGrappleCable(runnerPos, false);
      this.avalanche.update(dt, this.playerS - this.avalancheGap, 1.0, megaBlend);
      this.particles.update(dt, runnerPos, this.speed, 1.0, 0.9);
      this.audio.updateAvalancheRumble(1.0, true);
      this.audio.updateWindAudio({
        speedNorm: 1.1,
        boostIntensity: 0.4,
        proximity01: 1.0,
        megaBlend: 1.0,
        caveBlend: 0,
        isPlaying: true,
      });
      this.audio.updateHelicopterRotor(heliStatus.rotorProximity01 * 0.4, true, 1.0);
      this.updateLightsAndSky(dt, runnerPos, 0, megaBlend);

      if (this.avalancheGap <= AVALANCHE_CATCH_GAP || this.missedEscapeTimer >= 1.05) {
        this.triggerGameOver('MISSED RESCUE HELICOPTER');
        return;
      }
      this.syncState();
      return;
    }

    // --- GRAPPLING OR CELEBRATORY LIFTOFF ---
    const heliStatus = this.helicopter.update(dt, this.playerS, this.escapePhase);
    const skidPos = this.helicopter.getSkidAttachWorldPos();
    const heliPos = this.helicopter.getHelicopterWorldPos();

    if (this.escapePhase === 'grappling') {
      this.grappleProgress = Math.min(1, this.grappleProgress + dt / 0.68);
      // Smooth heroic grapple zip arc onto the helicopter's landing skids
      const t = this.grappleProgress;
      const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const arcPos = new THREE.Vector3().lerpVectors(this.grappleStartPos, skidPos, ease);
      arcPos.y += Math.sin(t * Math.PI) * 1.45;
      this.runner.root.position.copy(arcPos);
      this.runner.root.rotation.y = this.helicopter.heliGroup.rotation.y;

      // Render glowing grappling hook cable from runner's raised hands to landing skids
      const handOrigin = arcPos.clone().add(new THREE.Vector3(0, 1.25, 0));
      this.helicopter.updateGrappleCable(handOrigin, t < 0.96);

      this.runner.update(dt, {
        isRunning: true,
        speed: this.speed,
        steer: 0,
        jumpY: 2.0,
        isSliding: false,
        stumbleTimer: 0,
        iceSlideTimer: 0,
        invulnTimer: 0,
        activePowerup: null,
        isClingingSkids: t > 0.65,
      });

      if (this.grappleProgress >= 1) {
        this.escapePhase = 'liftoff';
        this.liftoffTimer = 0;
        this.helicopter.updateGrappleCable(handOrigin, false);
        this.audio.playEscapeVictory();
        this.particles.emitPowerupTrail(skidPos, 0.35, 0.98, 0.72, 28, 9.5);
        this.showCallout(`SLING BOOST! +50% TURBO • LAP ${this.cycleIndex + 2}`, false, true);
      }
    } else if (this.escapePhase === 'liftoff') {
      this.liftoffTimer += dt;
      // Runner clings heroically underneath the helicopter before sling-launching back onto the endless slope!
      this.runner.root.position.set(skidPos.x, skidPos.y - 1.38, skidPos.z);
      this.runner.root.rotation.y = this.helicopter.heliGroup.rotation.y;
      this.helicopter.updateGrappleCable(skidPos, false);

      this.runner.update(dt, {
        isRunning: true,
        speed: 0,
        steer: 0,
        jumpY: 0,
        isSliding: false,
        stumbleTimer: 0,
        iceSlideTimer: 0,
        invulnTimer: 0,
        activePowerup: null,
        isClingingSkids: true,
      });

      if (this.liftoffTimer >= 0.62) {
        // Release runner smoothly onto the faster endless slope ahead!
        const nextS = this.helicopter.getEscapeRampS() + 26;
        this.playerS = Math.max(this.playerS + 14, nextS);
        this.lateralOffset = 0;
        this.lateralVel = 0;
        this.jumpY = 2.6;
        this.jumpVel = 3.8;
        this.inBigAir = true;
        this.stumbleTimer = 0;
        this.invulnTimer = 2.4;
        this.avalancheGap = AVALANCHE_MAX_GAP;
        if (!this.turboActive) {
          this.turboCharge = Math.min(100, this.turboCharge + 50);
        }
        this.speed = Math.min(MAX_SPEED, this.speed + 6.5);
        this.cycleIndex += 1;
        this.escapePhase = 'none';
        this.helicopter.reset(getEscapeRampS(this.cycleIndex));
        this.track.update(this.playerS);
        const launchPos = trackWorldPos(this.playerS, 0, this.jumpY);
        this.runner.root.position.copy(launchPos);
        this.runner.root.rotation.y = trackYaw(this.playerS);
        this.particles.emitPowerupTrail(launchPos, 0.25, 0.96, 1.0, 24, 8.5);
        this.audio.playRampLaunch();
        this.syncState();
        return;
      }
    }

    // Keep roaring Mega-Avalanche visible below/behind the ramp without clipping into the cinematic camera
    const avalancheCrashS = this.helicopter.getEscapeRampS() - 14 + (this.liftoffTimer + this.grappleProgress) * 6;
    this.avalanche.update(dt, avalancheCrashS, 1.0, megaBlend);
    this.particles.update(dt, heliPos, 28, 0.85, 0.75, this.weatherStorm01, this.weatherWhiteout01);
    this.audio.updateAvalancheRumble(Math.max(0.25, 0.9 - this.liftoffTimer * 0.18), true);
    this.audio.updateWindAudio({
      speedNorm: 1.0,
      boostIntensity: 0.75,
      proximity01: 0.7,
      megaBlend: 0.8,
      caveBlend: 0,
      isPlaying: true,
      weatherStorm01: this.weatherStorm01,
      weatherWhiteout01: this.weatherWhiteout01,
    });
    this.audio.updateHelicopterRotor(heliStatus.rotorProximity01, true, 1.0);
    this.updateLightsAndSky(dt, heliPos, 0, Math.max(0.2, 1.0 - this.liftoffTimer * 0.25));

    // Clear speed-lines, frost vignette, and radial blur during celebratory liftoff so the 3D rescue scene shines
    this.elSpeedLines.style.opacity = '0';
    this.elRadialBlur.style.opacity = '0';
    this.elVignette.style.opacity = '0';
    this.elSlowMoVignette.style.opacity = '0';
    this.elShockwaveOverlay.style.opacity = '0';
    this.elShockwaveRing.style.opacity = '0';
    this.frostOverlay.clear();

    // Dramatic celebratory orbiting camera circling on the open abyss sky side (never clipping inland cliffs!)
    const dropSide = getMegaAvalancheDropSide(this.helicopter.getEscapeRampS());
    this.escapeOrbitAngle += dt * (this.escapePhase === 'liftoff' ? 0.52 : 0.35);
    // Sweep smoothly across the open cliffside hemisphere [0.35 .. 2.45 rad] on dropSide
    const arcPhase = 0.55 + Math.sin(this.escapeOrbitAngle * 0.8) * 0.65;
    const orbitRadius = this.escapePhase === 'liftoff' ? 14.5 + this.liftoffTimer * 1.2 : 12.5;
    const orbitHeight = this.escapePhase === 'liftoff' ? 3.8 + this.liftoffTimer * 0.65 : 2.8;
    const desiredCam = new THREE.Vector3(
      heliPos.x + dropSide * Math.abs(Math.sin(arcPhase)) * orbitRadius + dropSide * 3.5,
      Math.max(heliPos.y + orbitHeight, trackY(this.helicopter.getEscapeRampS()) + 9.5),
      heliPos.z + Math.cos(arcPhase) * orbitRadius * 0.85
    );
    const desiredTarget = new THREE.Vector3(heliPos.x, heliPos.y + 0.4, heliPos.z);
    this.smoothCamPos.lerp(desiredCam, Math.min(1, dt * 6.5));
    this.smoothLookAt.lerp(desiredTarget, Math.min(1, dt * 8.0));
    this.camera.position.copy(this.smoothCamPos);
    this.camera.lookAt(this.smoothLookAt);

    // Ease FOV back to crisp cinematic framing
    this.camFov += (62 - this.camFov) * Math.min(1, dt * 5.0);
    if (Math.abs(this.camera.fov - this.camFov) > 0.05) {
      this.camera.fov = this.camFov;
      this.camera.updateProjectionMatrix();
    }

    this.syncState();
  }

  private stepTitle(dt: number): void {
    const p = trackWorldPos(0, 0, 0);
    this.updateWeatherSystem(dt, 0, false);
    this.runner.root.position.copy(p);
    this.runner.root.rotation.y = trackYaw(0);
    this.runner.update(dt, {
      isRunning: false,
      speed: 0,
      steer: 0,
      jumpY: 0,
      isSliding: false,
      stumbleTimer: 0,
      iceSlideTimer: 0,
      invulnTimer: 0,
      activePowerup: null,
      coldIntensity: this.coldIntensity,
      shiverIntensity: this.shiverIntensity,
    });
    this.updateMountaineerColdEffects(dt, 0, false);
    this.avalanche.update(dt, -16, 0.35, 0);
    this.particles.update(dt, p, 8, 0.3, 0, this.weatherStorm01, this.weatherWhiteout01);
    this.audio.updateWindAudio({
      speedNorm: 0.1,
      boostIntensity: 0,
      proximity01: 0.2,
      megaBlend: 0,
      caveBlend: 0,
      isPlaying: false,
      weatherStorm01: this.weatherStorm01,
      weatherWhiteout01: this.weatherWhiteout01,
    });
    this.audio.updateHelicopterRotor(0, false);
    this.updateLightsAndSky(dt, p, 0, 0);

    const sway = Math.sin(this.elapsedTime * 0.45) * 0.45;
    this.camera.position.set(p.x + 2.0 + sway, p.y + 1.9, p.z - 4.2);
    this.camera.lookAt(p.x - 0.15, p.y + 1.4, p.z + 5.0);
  }

  private stepGameOver(dt: number): void {
    if (this.escaped) {
      // Keep celebratory helicopter climb & smooth orbiting camera alive behind the Victory summary!
      const heliStatus = this.helicopter.update(dt, this.playerS, 'escaped');
      const skidPos = this.helicopter.getSkidAttachWorldPos();
      const heliPos = this.helicopter.getHelicopterWorldPos();
      this.runner.root.position.set(skidPos.x, skidPos.y - 1.38, skidPos.z);
      this.runner.root.rotation.y = this.helicopter.heliGroup.rotation.y;
      this.runner.update(dt, {
        isRunning: true,
        speed: 0,
        steer: 0,
        jumpY: 0,
        isSliding: false,
        stumbleTimer: 0,
        iceSlideTimer: 0,
        invulnTimer: 0,
        activePowerup: null,
        isClingingSkids: true,
      });
      this.particles.update(dt, heliPos, 16, 0.4, 0.3, this.weatherStorm01, this.weatherWhiteout01);
      this.audio.updateAvalancheRumble(0.12, false);
      this.audio.updateWindAudio({
        speedNorm: 0.4,
        boostIntensity: 0.2,
        proximity01: 0.2,
        megaBlend: 0.2,
        caveBlend: 0,
        isPlaying: false,
        weatherStorm01: this.weatherStorm01,
        weatherWhiteout01: this.weatherWhiteout01,
      });
      this.audio.updateHelicopterRotor(heliStatus.rotorProximity01 * 0.45, true, 1.0);
      this.updateLightsAndSky(dt, heliPos, 0, 0.15);

      const dropSide = getMegaAvalancheDropSide(this.helicopter.getEscapeRampS());
      this.escapeOrbitAngle += dt * 0.38;
      const arcPhase = 0.75 + Math.sin(this.escapeOrbitAngle * 0.75) * 0.75;
      const desiredCam = new THREE.Vector3(
        heliPos.x + dropSide * Math.abs(Math.sin(arcPhase)) * 16.5 + dropSide * 3.5,
        heliPos.y + 4.2,
        heliPos.z + Math.cos(arcPhase) * 14.0
      );
      this.smoothCamPos.lerp(desiredCam, Math.min(1, dt * 3.8));
      this.smoothLookAt.lerp(heliPos, Math.min(1, dt * 4.5));
      this.camera.position.copy(this.smoothCamPos);
      this.camera.lookAt(this.smoothLookAt);
      return;
    }

    const p = trackWorldPos(this.playerS, this.lateralOffset, 0);
    const megaBlend = getMegaAvalancheBlend(this.playerS);
    this.avalancheGap = Math.max(-6, this.avalancheGap - 14 * dt);
    this.avalanche.update(dt, this.playerS - this.avalancheGap, 1.0, megaBlend);
    this.particles.update(dt, p, 6, 1.0, megaBlend * 0.5, this.weatherStorm01, this.weatherWhiteout01);
    this.audio.updateAvalancheRumble(0.25, false);
    this.audio.updateWindAudio({
      speedNorm: 0.1,
      boostIntensity: 0,
      proximity01: 0.3,
      megaBlend,
      caveBlend: getCaveBlend(this.playerS),
      isPlaying: false,
      weatherStorm01: this.weatherStorm01,
      weatherWhiteout01: this.weatherWhiteout01,
    });
    this.audio.updateHelicopterRotor(0, false);
    this.impactShake = Math.max(0, this.impactShake - dt * 1.8);
    this.updateLightsAndSky(dt, p, getCaveBlend(this.playerS), megaBlend);

    const shake = this.impactShake * 0.4;
    this.camera.position.set(
      this.smoothCamPos.x + (Math.random() - 0.5) * shake,
      this.smoothCamPos.y + (Math.random() - 0.5) * shake,
      this.smoothCamPos.z
    );
    this.camera.lookAt(this.smoothLookAt);
  }

  private updateLightsAndSky(dt: number, anchor: THREE.Vector3, caveBlend: number, megaBlend = 0): void {
    // 1. Smoothly interpolate level atmosphere palette across the 60+ levels
    const pal = this.levelConfig.palette;
    const palRate = Math.min(1, dt * 1.6);
    this.curSkyTop.lerp(this.tmpTargetColor.set(pal.skyTop), palRate);
    this.curSkyMid.lerp(this.tmpTargetColor.set(pal.skyMid), palRate);
    this.curSkyHorizon.lerp(this.tmpTargetColor.set(pal.skyHorizon), palRate);
    this.curSkyBottom.lerp(this.tmpTargetColor.set(pal.skyBottom), palRate);
    this.curSunColor.lerp(this.tmpTargetColor.set(pal.sunColor), palRate);
    this.curBeamColor.lerp(this.tmpTargetColor.set(pal.sunbeamColor), palRate);
    this.outdoorBg.lerp(this.tmpTargetColor.set(pal.fogColor), palRate);
    this.outdoorFog.lerp(this.tmpTargetColor.set(pal.fogColor), palRate);
    this.outdoorHemiSky.lerp(this.tmpTargetColor.set(pal.hemiSky), palRate);
    this.outdoorHemiGround.lerp(this.tmpTargetColor.set(pal.hemiGround), palRate);
    this.outdoorSun.lerp(this.tmpTargetColor.set(pal.sunLightColor), palRate);
    this.outdoorRim.lerp(this.tmpTargetColor.set(pal.rimColor), palRate);
    this.curFogDensity += (pal.fogDensity - this.curFogDensity) * palRate;
    this.curHemiIntensity += (pal.hemiIntensity - this.curHemiIntensity) * palRate;
    this.curSunIntensity += (pal.sunIntensity - this.curSunIntensity) * palRate;
    this.curRimIntensity += (pal.rimIntensity - this.curRimIntensity) * palRate;
    this.curBeamOpacity += (pal.sunbeamOpacity - this.curBeamOpacity) * palRate;
    this.curAurora += (pal.auroraIntensity - this.curAurora) * palRate;

    const storm = this.weatherStorm01;
    const whiteout = this.weatherWhiteout01;

    // 2. Apply weather-modulated alpine sky dome colors & volumetric sunbeams
    this.skyDome.position.copy(anchor);
    this.skyMat.uniforms.uTime.value = this.elapsedTime;

    this.tmpColorA.lerpColors(this.curSkyTop, this.stormSkyTop, storm * 0.78);
    (this.skyMat.uniforms.topColor.value as THREE.Color).lerpColors(this.tmpColorA, this.whiteoutSkyTop, whiteout);

    this.tmpColorA.lerpColors(this.curSkyMid, this.stormSkyMid, storm * 0.8);
    (this.skyMat.uniforms.midColor.value as THREE.Color).lerpColors(this.tmpColorA, this.whiteoutSkyMid, whiteout);

    this.tmpColorA.lerpColors(this.curSkyHorizon, this.stormSkyHorizon, storm * 0.72);
    (this.skyMat.uniforms.horizonColor.value as THREE.Color).lerpColors(this.tmpColorA, this.whiteoutSkyHorizon, whiteout);

    this.tmpColorA.lerpColors(this.curSkyBottom, this.stormFogColor, storm * 0.72);
    (this.skyMat.uniforms.bottomColor.value as THREE.Color).lerpColors(this.tmpColorA, this.whiteoutFogColor, whiteout);

    this.tmpColorA.lerpColors(this.curSunColor, this.stormSunColor, storm * 0.7);
    (this.skyMat.uniforms.sunColor.value as THREE.Color).lerpColors(this.tmpColorA, this.whiteoutSunColor, whiteout);
    this.skyMat.uniforms.uAurora.value = this.curAurora * Math.max(0, 1 - storm * 0.6 - whiteout * 0.95);

    this.sunbeamGroup.position.set(anchor.x, anchor.y, anchor.z);
    (this.sunbeamMat.uniforms.uColor.value as THREE.Color).copy(this.curBeamColor);
    this.sunbeamMat.uniforms.uTime.value = this.elapsedTime;
    const clearSunBoost = 1.32 - storm * 0.92 - whiteout * 1.28;
    const beamVis = Math.max(0, clearSunBoost) * Math.max(0, 1 - caveBlend * 1.4) * (1 - megaBlend * 0.65);
    this.sunbeamMat.uniforms.uOpacity.value = this.curBeamOpacity * beamVis;

    this.sunLight.position.set(anchor.x + 26, anchor.y + 36, anchor.z + 18);
    this.sunTarget.position.set(anchor.x, anchor.y, anchor.z - 14);
    this.sunTarget.updateMatrixWorld();

    // 3. Smoothly blend Clear Sunlight -> Heavy Snowstorm -> Blinding Whiteout -> Mega-Avalanche -> Icy Cave
    this.tmpColorB.lerpColors(this.outdoorBg, this.stormFogColor, storm * 0.72);
    this.tmpColorB.lerp(this.whiteoutFogColor, whiteout * 0.92);
    this.tmpColorA.lerpColors(this.tmpColorB, this.megaBg, megaBlend * (1 - whiteout * 0.55));
    (this.scene.background as THREE.Color).lerpColors(this.tmpColorA, this.caveBg, caveBlend);

    this.tmpColorB.lerpColors(this.outdoorFog, this.stormFogColor, storm * 0.76);
    this.tmpColorB.lerp(this.whiteoutFogColor, whiteout * 0.95);
    this.tmpColorA.lerpColors(this.tmpColorB, this.megaFog, megaBlend * (1 - whiteout * 0.55));
    this.fogExp.color.lerpColors(this.tmpColorA, this.caveFog, caveBlend);

    // Fog density: ultra-crisp clear alpine air -> heavy snowstorm -> dense blinding whiteout (muted inside cave)
    const outdoorFogDensity =
      this.curFogDensity * (0.86 + storm * 0.06) +
      storm * 0.0048 +
      whiteout * 0.0118 +
      megaBlend * 0.0020;
    const caveFogDensity = 0.0092;
    this.fogExp.density = outdoorFogDensity * (1 - caveBlend) + caveFogDensity * caveBlend;

    this.tmpColorB.lerpColors(this.outdoorHemiSky, this.stormHemiSky, storm * 0.7);
    this.tmpColorB.lerp(this.whiteoutHemiSky, whiteout * 0.85);
    this.tmpColorA.lerpColors(this.tmpColorB, this.megaHemiSky, megaBlend * 0.7);
    this.hemiLight.color.lerpColors(this.tmpColorA, this.caveHemiSky, caveBlend);
    this.tmpColorA.lerpColors(this.outdoorHemiGround, this.megaHemiGround, megaBlend);
    this.hemiLight.groundColor.lerpColors(this.tmpColorA, this.caveHemiGround, caveBlend);
    this.hemiLight.intensity =
      this.curHemiIntensity + whiteout * 0.34 - storm * 0.1 - caveBlend * 0.12 - megaBlend * 0.1;

    this.tmpColorB.lerpColors(this.outdoorSun, this.stormSunColor, storm * 0.68);
    this.tmpColorB.lerp(this.whiteoutSunColor, whiteout * 0.8);
    this.tmpColorA.lerpColors(this.tmpColorB, this.megaSun, megaBlend * 0.75);
    this.sunLight.color.lerpColors(this.tmpColorA, this.caveSun, caveBlend);
    const weatherSunScale = Math.max(0.45, 1.05 - storm * 0.34 - whiteout * 0.42);
    this.sunLight.intensity = Math.max(
      0.85,
      this.curSunIntensity * weatherSunScale - caveBlend * 1.45 - megaBlend * 0.38
    );

    this.tmpColorA.lerpColors(this.outdoorRim, this.megaRim, megaBlend);
    this.rimLight.color.lerpColors(this.tmpColorA, this.caveRim, caveBlend);
    // Boost rim light slightly in whiteouts so the mountaineer & obstacle silhouettes pop cleanly
    this.rimLight.intensity = this.curRimIntensity + whiteout * 0.38 + caveBlend * 0.65 + megaBlend * 0.42;
  }

  private updateGameplayCamera(
    rawDt: number,
    dt: number,
    runnerPos: THREE.Vector3,
    proximity01: number,
    caveBlend: number,
    megaBlend: number,
    isSliding: boolean
  ): void {
    const isPortrait = this.camera.aspect < 0.85;
    const baseFov = isPortrait ? 72 : 64;
    const speedNorm = Math.max(0, Math.min(1.5, (this.speed - BASE_SPEED) / (MAX_SPEED - BASE_SPEED)));
    const isGliding = this.activePowerup === 'hangGlider';
    const isIceSlideBoost = this.iceSlideBoostTimer > 0;
    const powerupFovBoost =
      this.activePowerup === 'speedBoots'
        ? 11.0
        : this.activePowerup === 'snowboard'
          ? 10.0
          : isGliding
            ? 8.5
            : this.activePowerup === 'iceSkates'
              ? 7.5
              : 0;
    // Explosive initial FOV kick on Ice Turbo or Blue Ice Slide Boost activation!
    const turboKickNorm = this.turboKickTimer > 0 ? this.turboKickTimer / 0.72 : 0;
    const turboFovBoost = this.turboActive ? 15.0 + turboKickNorm * 8.5 : 0;
    const iceSlideKickNorm = this.iceSlideKickTimer > 0 ? this.iceSlideKickTimer / 0.55 : 0;
    const iceSlideFovBoost = isIceSlideBoost ? 11.5 + iceSlideKickNorm * 6.5 : 0;
    // Dramatic FOV surge as the avalanche closes in behind the runner + shockwave pressure punch
    const proxFovBoost = Math.pow(proximity01, 1.35) * 9.0;
    const swRaw =
      this.avalancheShockwaveTimer > 0
        ? this.avalancheShockwaveTimer / this.avalancheShockwaveDuration
        : 0;
    const shockwavePulse = swRaw > 0 ? Math.sin(Math.min(1, (1 - swRaw) * 1.45) * Math.PI) * swRaw : 0;
    const shockwaveFovKick = shockwavePulse * 4.8 * this.avalancheShockwaveStrength;
    const megaFovBoost = megaBlend * 5.2;
    const airFovBoost = this.inBigAir ? 4.5 : 0;

    // Dramatic slow-motion freeze-frame camera blend (0..1)
    const dramaticBlend = this.escapePhase === 'prompt' ? 0 : this.getDramaticCameraBlend();
    const dramaticFovDip =
      dramaticBlend > 0.01
        ? (this.dramaticCamKind === 'boulderDodge' ? -10.5 : -7.5) * dramaticBlend
        : 0;

    // Subtle cinematic edge vignette during dramatic slow-motion trick jumps & boulder dodges
    this.elSlowMoVignette.style.opacity = (dramaticBlend * 0.72).toFixed(2);

    const targetFov = Math.max(
      48,
      Math.min(
        108,
        baseFov +
          speedNorm * 9.5 +
          proxFovBoost +
          shockwaveFovKick +
          megaFovBoost +
          Math.max(powerupFovBoost, turboFovBoost, iceSlideFovBoost) +
          airFovBoost +
          dramaticFovDip
      )
    );
    const camDt = dramaticBlend > 0.01 ? rawDt : dt;
    const fovLerp =
      dramaticBlend > 0.01 ? 12.0 : this.turboKickTimer > 0 || this.iceSlideKickTimer > 0 ? 14.0 : 7.5;
    this.camFov += (targetFov - this.camFov) * Math.min(1, camDt * fovLerp);
    if (Math.abs(this.camera.fov - this.camFov) > 0.05) {
      this.camera.fov = this.camFov;
      this.camera.updateProjectionMatrix();
    }

    // Pull slightly lower & tighter inside caves; frame heroically close behind & above Hang Glider!
    const camBackDist =
      (isPortrait ? 10.2 : 8.8) +
      proximity01 * 2.2 -
      caveBlend * 1.25 +
      (this.inBigAir ? 1.4 : 0) +
      (isGliding ? 0.35 : 0) +
      megaBlend * 0.9 -
      turboKickNorm * 0.85 -
      iceSlideKickNorm * 0.55;
    const camHeight =
      (isPortrait ? 5.2 : 4.5) +
      proximity01 * 0.65 -
      caveBlend * 1.05 -
      (isSliding ? 0.55 : 0) +
      megaBlend * 1.15 +
      (isGliding
        ? this.jumpY * 0.92 + 0.65
        : this.inBigAir
          ? Math.min(6.2, this.jumpY * 0.78)
          : Math.min(2.6, this.jumpY * 0.45));

    let desiredCamPos = new THREE.Vector3(
      runnerPos.x * 0.72 + trackCenterX(this.playerS - 5) * 0.28,
      trackY(this.playerS - camBackDist * 0.7) + camHeight,
      runnerPos.z + camBackDist
    );

    const lookAheadS = this.playerS + 20 + megaBlend * 4 + (isGliding ? 4 : 0);
    let desiredLookAt = new THREE.Vector3(
      trackCenterX(lookAheadS) * 0.65 + runnerPos.x * 0.35,
      trackY(lookAheadS) +
        1.1 -
        megaBlend * 0.85 -
        (isSliding ? 0.35 : 0) +
        (isGliding ? this.jumpY * 0.58 : this.jumpY * 0.35),
      -lookAheadS
    );

    let dramaticRoll = 0;

    if (this.escapePhase === 'prompt') {
      // Heroic side-behind slow-motion framing on the open cliffside sky side so both runner and hovering helicopter are crystal clear!
      const dropSide = getMegaAvalancheDropSide(this.helicopter.getEscapeRampS());
      const heliPos = this.helicopter.getHelicopterWorldPos();
      desiredCamPos = new THREE.Vector3(
        runnerPos.x + dropSide * 7.2,
        runnerPos.y + 4.0,
        runnerPos.z + 8.5
      );
      desiredLookAt = runnerPos.clone().lerp(heliPos, 0.62);
      this.smoothCamPos.lerp(desiredCamPos, Math.min(1, rawDt * 12.0));
      this.smoothLookAt.lerp(desiredLookAt, Math.min(1, rawDt * 12.0));
    } else if (dramaticBlend > 0.01) {
      // Dynamic low-angle orbit / tight close-up during snowboard trick jumps & giant boulder near-misses
      const u = 1 - this.dramaticCamTimer / Math.max(0.01, this.dramaticCamDuration);
      const side = this.dramaticCamSide;
      const dramaticPos = new THREE.Vector3();
      const dramaticLook = new THREE.Vector3();

      if (this.dramaticCamKind === 'trick') {
        // Sweeping low-angle hero orbit around the airborne snowboarder against the alpine sky
        const sweepAngle = (u - 0.5) * 0.85;
        const radius = isPortrait ? 6.2 : 5.4;
        dramaticPos.set(
          runnerPos.x + side * Math.cos(sweepAngle) * radius,
          Math.max(trackY(this.playerS) + 1.15, runnerPos.y - 0.15 + Math.sin(u * Math.PI) * 0.6),
          runnerPos.z + 4.4 + Math.sin(sweepAngle) * 2.2
        );
        dramaticLook.set(runnerPos.x, runnerPos.y + 1.1, runnerPos.z - 2.4);
        dramaticRoll = side * 0.12 * dramaticBlend;
      } else {
        // Tight dramatic low side-angle close-up as a giant boulder roars past!
        const sweepZ = 4.6 - u * 1.1;
        dramaticPos.set(
          runnerPos.x + side * (isPortrait ? 4.2 : 3.6),
          Math.max(trackY(this.playerS) + 1.35, runnerPos.y + 1.55),
          runnerPos.z + sweepZ
        );
        dramaticLook.set(runnerPos.x - side * 0.45, runnerPos.y + 1.1, runnerPos.z - 3.6);
        dramaticRoll = side * 0.10 * dramaticBlend;
      }

      desiredCamPos.lerp(dramaticPos, dramaticBlend);
      desiredLookAt.lerp(dramaticLook, dramaticBlend);
      this.smoothCamPos.lerp(desiredCamPos, Math.min(1, rawDt * 13.5));
      this.smoothLookAt.lerp(desiredLookAt, Math.min(1, rawDt * 15.0));
    } else {
      this.smoothCamPos.lerp(desiredCamPos, Math.min(1, rawDt * 10.5));
      this.smoothLookAt.lerp(desiredLookAt, Math.min(1, rawDt * 12.0));
    }

    // Intensified multi-axis screen shake scaled across high levels + Avalanche Surge Shockwave punch!
    this.impactShake = Math.max(0, this.impactShake - rawDt * 2.2);
    const lvlShakeScale = this.levelConfig.screenShakeScale;
    const proxRumble = (0.03 + Math.pow(proximity01, 1.48) * 0.62) * lvlShakeScale * (isGliding ? 0.35 : 1.0);
    const turboRumble = this.turboActive ? 0.16 + turboKickNorm * 0.34 : isIceSlideBoost ? 0.12 + iceSlideKickNorm * 0.2 : 0;
    const megaRumble = (megaBlend * 0.20 + this.megaBoulderNearby01 * 0.34) * lvlShakeScale * (isGliding ? 0.4 : 1.0);
    const shockwaveShake = swRaw * swRaw * 0.56 * this.avalancheShockwaveStrength * lvlShakeScale;
    const shakeDamp = 1.0 - dramaticBlend * 0.45;
    const totalShake = Math.min(
      1.55,
      (proxRumble + turboRumble + megaRumble + shockwaveShake + this.impactShake * 0.62) * shakeDamp
    );
    this.currentShakeIntensity = totalShake;

    const sx =
      (Math.sin(this.elapsedTime * 39.0) * 0.52 + Math.cos(this.elapsedTime * 67.0) * 0.48) *
      totalShake;
    const sy =
      (Math.cos(this.elapsedTime * 47.0) * 0.58 + Math.sin(this.elapsedTime * 79.0) * 0.42) *
      totalShake;
    const sz = Math.sin(this.elapsedTime * 53.0) * totalShake * 0.28;

    this.camera.position.set(
      this.smoothCamPos.x + sx,
      this.smoothCamPos.y + sy,
      this.smoothCamPos.z + sz
    );
    this.camera.lookAt(this.smoothLookAt);

    const bankGain = isGliding
      ? 0.145
      : this.activePowerup === 'snowboard'
        ? 0.135
        : this.activePowerup === 'iceSkates'
          ? 0.11
          : 0.085;
    const targetBank = (-this.lateralVel / 17.5) * bankGain;
    this.camBank += (targetBank - this.camBank) * Math.min(1, rawDt * 10);
    // Subtle rotational micro-tremor during intense rumble + dramatic slow-mo Dutch tilt
    const rollTremor = Math.sin(this.elapsedTime * 61.0) * Math.min(0.032, totalShake * 0.034);
    this.camera.rotation.z += this.camBank + rollTremor + dramaticRoll;
  }

  private updateHUD(proximity01: number, megaBlend: number): void {
    const dist = Math.floor(this.playerS);
    const levelLen = Math.max(1, this.levelTargetS - this.levelStartS);
    const levelProg = Math.max(0, Math.min(1, (this.playerS - this.levelStartS) / levelLen));
    this.elLevel.textContent = `LVL ${this.currentLevel}`;
    this.elLevelTier.textContent = this.levelConfig.tierName.split(' ')[0].toUpperCase();
    this.elLevelAlt.textContent = `${ytPlayables.formatNumber(this.levelConfig.altitudeMeters)}m`;
    this.elLevelFill.style.width = `${Math.round(levelProg * 100)}%`;
    this.elDistance.textContent = `${ytPlayables.formatNumber(dist)} m`;
    if (dist > this.bestDistance) {
      this.elBest.textContent = `${ytPlayables.formatNumber(dist)} m`;
    }

    const gapMeters = Math.max(0, Math.round(this.avalancheGap));
    this.elAvalancheDist.textContent = `${ytPlayables.formatNumber(gapMeters)} m ${this.strings.behindSuffix}`;
    this.elAvalancheFill.style.width = `${Math.round(Math.max(8, proximity01 * 100))}%`;
    this.elAvalancheMeter.classList.toggle('critical', proximity01 > 0.58 || megaBlend > 0.4);

    // Ice Turbo Boost Meter
    const chargePct = Math.round(Math.max(0, Math.min(100, this.turboCharge)));
    const turboReady = !this.turboActive && chargePct >= 100;
    this.elTurboFill.style.width = `${chargePct}%`;
    this.elTurboMeter.classList.toggle('ready', turboReady);
    this.elTurboMeter.classList.toggle('boosting', this.turboActive);
    if (this.turboActive) {
      this.elTurboStatus.textContent = `BOOSTING ${this.turboTimer.toFixed(1)}s`;
    } else if (turboReady) {
      this.elTurboStatus.textContent = this.isTouchDevice ? 'TAP TO BOOST!' : 'READY [SHIFT/E]';
    } else {
      this.elTurboStatus.textContent = `${chargePct}%`;
    }

    const vigOpacity =
      proximity01 > 0.32 || megaBlend > 0.2
        ? Math.min(0.95, Math.max(0, (proximity01 - 0.32) * 1.4) + megaBlend * 0.25)
        : 0;
    this.elVignette.style.opacity = vigOpacity.toFixed(2);

    // Radial optical motion blur intensity (ramps on close avalanche, Ice Turbo, Blue Ice Slide Boost & Mega-Avalanche!)
    const proxBlur = proximity01 > 0.38 ? Math.pow((proximity01 - 0.38) / 0.62, 1.25) * 0.85 : 0;
    const turboBlur = this.turboActive ? 0.78 + (this.turboKickTimer / 0.72) * 0.22 : 0;
    const iceSlideBlur =
      this.iceSlideBoostTimer > 0 ? 0.46 + (this.iceSlideKickTimer / 0.55) * 0.28 : 0;
    const megaBlur = megaBlend * 0.42;
    const swRemain =
      this.avalancheShockwaveTimer > 0
        ? this.avalancheShockwaveTimer / this.avalancheShockwaveDuration
        : 0;
    const swBlur = swRemain > 0 ? swRemain * 0.68 * this.avalancheShockwaveStrength : 0;
    this.currentMotionBlur = Math.min(1, Math.max(proxBlur, turboBlur, iceSlideBlur, megaBlur, swBlur));
    this.elRadialBlur.style.opacity = this.currentMotionBlur.toFixed(2);

    // Dramatic Avalanche Surge Shockwave radial/camera-edge distortion pulse
    if (swRemain > 0.005) {
      const swProg = 1 - swRemain; // 0 -> 1 as wave blasts outward
      const edgePulse = Math.sin(Math.min(1, swProg * 1.35) * Math.PI) * swRemain * this.avalancheShockwaveStrength;
      const edgeScale = 1.0 + edgePulse * 0.045;
      this.elShockwaveOverlay.style.opacity = Math.min(0.95, edgePulse * 1.15).toFixed(2);
      this.elShockwaveOverlay.style.transform = `scale(${edgeScale.toFixed(4)})`;

      const ringScale = 0.32 + Math.pow(swProg, 0.72) * 1.68;
      const ringOpacity = Math.max(0, (1 - swProg) * 0.92 * Math.min(1, this.avalancheShockwaveStrength));
      this.elShockwaveRing.style.opacity = ringOpacity.toFixed(2);
      this.elShockwaveRing.style.transform = `translate(-50%, -50%) scale(${ringScale.toFixed(3)})`;
    } else {
      this.elShockwaveOverlay.style.opacity = '0';
      this.elShockwaveRing.style.opacity = '0';
    }

    // Compact Phase Alert Banner (Chopper Checkpoint, Mega-Avalanche, Snowbank Yeti, or Roaring Yeti)
    if (this.escapePhase === 'approaching' || this.escapePhase === 'prompt') {
      this.elPhaseBanner.textContent = `CHOPPER CHECKPOINT — LEVEL ${this.currentLevel}`;
      this.elPhaseBanner.classList.add('yeti', 'visible');
    } else if (megaBlend > 0.15) {
      this.elPhaseBanner.textContent = 'MEGA-AVALANCHE! CLIFFSIDE DROP';
      this.elPhaseBanner.classList.remove('yeti');
      this.elPhaseBanner.classList.add('visible');
    } else if (this.snowbankYetisActive > 0) {
      this.elPhaseBanner.textContent = 'SNOWBANK YETI AMBUSH!';
      this.elPhaseBanner.classList.add('yeti', 'visible');
    } else if (this.yetiActive) {
      this.elPhaseBanner.textContent = 'ROARING YETI CHASE!';
      this.elPhaseBanner.classList.add('yeti', 'visible');
    } else {
      this.elPhaseBanner.classList.remove('visible', 'yeti');
    }

    // Active Power-Up HUD indicator (including Hang Glider countdown timer!)
    if (this.activePowerup && this.powerupTimer > 0) {
      const frac = Math.max(0, Math.min(1, this.powerupTimer / this.powerupMaxDuration));
      const isSkates = this.activePowerup === 'iceSkates';
      const isBoots = this.activePowerup === 'speedBoots';
      const isBoard = this.activePowerup === 'snowboard';
      const isGlider = this.activePowerup === 'hangGlider';
      this.elPowerupHud.classList.add('active');
      this.elPowerupHud.classList.toggle('skates', isSkates);
      this.elPowerupHud.classList.toggle('boots', isBoots);
      this.elPowerupHud.classList.toggle('snowboard', isBoard);
      this.elPowerupHud.classList.toggle('glider', isGlider);
      this.elPowerupName.textContent = isGlider
        ? 'HANG GLIDER'
        : isBoard
          ? 'SECRET SNOWBOARD'
          : isSkates
            ? 'ICE SKATES'
            : 'SPEED BOOTS';
      this.elPowerupTime.textContent = `${this.powerupTimer.toFixed(1)}s`;
      this.elPowerupFill.style.width = `${Math.round(frac * 100)}%`;
    } else {
      this.elPowerupHud.classList.remove('active', 'skates', 'boots', 'snowboard', 'glider');
    }

    // Rescue Flare Gun HUD button + charge pips
    if (this.flareCharges > 0) {
      this.elFlareBtn.classList.add('visible');
      this.elFlareTitle.textContent = `FLARE GUN (${this.flareCharges})`;
      for (let i = 0; i < this.elFlarePips.length; i++) {
        this.elFlarePips[i].classList.toggle('filled', i < this.flareCharges);
      }
    } else {
      this.elFlareBtn.classList.remove('visible');
    }

    // Intensified radial speed-lines overlay (Ice Turbo > Blue Ice Slide Boost > Power-Up > Mega-Avalanche > Close Avalanche)
    if (this.turboActive) {
      this.elSpeedLines.classList.remove('skates', 'boots', 'snowboard', 'glider', 'iceSlide', 'danger', 'mega');
      this.elSpeedLines.classList.add('turbo');
      const frac = Math.max(0, Math.min(1, this.turboTimer / this.turboMaxDuration));
      this.elSpeedLines.style.opacity = (0.64 + frac * 0.36).toFixed(2);
    } else if (this.iceSlideBoostTimer > 0) {
      this.elSpeedLines.classList.remove('skates', 'boots', 'snowboard', 'glider', 'turbo', 'danger', 'mega');
      this.elSpeedLines.classList.add('iceSlide');
      const frac = Math.max(0, Math.min(1, this.iceSlideBoostTimer / 2.25));
      this.elSpeedLines.style.opacity = (0.48 + frac * 0.44).toFixed(2);
    } else if (this.activePowerup && this.powerupTimer > 0) {
      const frac = Math.max(0, Math.min(1, this.powerupTimer / this.powerupMaxDuration));
      this.elSpeedLines.classList.remove('turbo', 'iceSlide', 'danger', 'mega');
      this.elSpeedLines.classList.toggle('skates', this.activePowerup === 'iceSkates');
      this.elSpeedLines.classList.toggle('boots', this.activePowerup === 'speedBoots');
      this.elSpeedLines.classList.toggle('snowboard', this.activePowerup === 'snowboard');
      this.elSpeedLines.classList.toggle('glider', this.activePowerup === 'hangGlider');
      this.elSpeedLines.style.opacity = (0.36 + frac * 0.44).toFixed(2);
    } else if (megaBlend > 0.2) {
      this.elSpeedLines.classList.remove('skates', 'boots', 'snowboard', 'glider', 'iceSlide', 'turbo', 'danger');
      this.elSpeedLines.classList.add('mega');
      this.elSpeedLines.style.opacity = Math.min(0.88, megaBlend * 0.55 + proximity01 * 0.35).toFixed(2);
    } else if (proximity01 > 0.42) {
      this.elSpeedLines.classList.remove('skates', 'boots', 'snowboard', 'glider', 'iceSlide', 'turbo', 'mega');
      this.elSpeedLines.classList.add('danger');
      const dangerOp = Math.min(0.88, ((proximity01 - 0.42) / 0.58) * 0.88);
      this.elSpeedLines.style.opacity = dangerOp.toFixed(2);
    } else {
      this.elSpeedLines.classList.remove('skates', 'boots', 'snowboard', 'glider', 'iceSlide', 'turbo', 'danger', 'mega');
      this.elSpeedLines.style.opacity = '0';
    }
  }

  private syncState(): void {
    const dist = Math.floor(this.playerS);
    const inCave = isCaveDistance(this.playerS);
    const inWaterfall = isWaterfallDistance(this.playerS);
    const overChasm = isOverChasm(this.playerS);
    const inMega = isMegaAvalancheDistance(this.playerS);
    const megaBlend = getMegaAvalancheBlend(this.playerS);
    const isGliding = this.activePowerup === 'hangGlider';
    const isSliding = !isGliding && this.slideTimer > 0 && this.jumpY <= 0.08;
    const levelLen = Math.max(1, this.levelTargetS - this.levelStartS);
    const levelProg = Math.max(0, Math.min(1, (this.playerS - this.levelStartS) / levelLen));
    const biomeName =
      this.escapePhase === 'approaching' || this.escapePhase === 'prompt'
        ? 'CHOPPER CHECKPOINT'
        : inMega
          ? 'MEGA-AVALANCHE'
          : inCave
            ? 'ICY CAVE'
            : inWaterfall
              ? 'FROZEN WATERFALL'
              : this.yetiActive
                ? 'YETI RIDGE'
                : 'ALPINE SLOPE';

    const orchLayers = this.audio.getOrchestraLayers();

    this.state.screen = this.screen;
    this.state.distance = dist;
    this.state.score = dist + this.bonusScore;
    this.state.bestDistance = Math.max(this.bestDistance, dist);
    this.state.lives = this.screen === 'gameover' ? 0 : this.stumbleTimer > 0 ? 1 : 2;
    this.state.avalancheGap = Number(this.avalancheGap.toFixed(2));
    this.state.speed = Number(this.speed.toFixed(2));
    this.state.muted = this.audio.isMuted();
    this.state.inCave = inCave;
    this.state.inWaterfall = inWaterfall;
    this.state.overChasm = overChasm;
    this.state.caveReverbWet = Number(this.audio.getCaveReverbWet().toFixed(2));
    this.state.windIntensity = Number(this.audio.getWindIntensity().toFixed(2));
    this.state.orchestraIntensity = Number(this.audio.getOrchestraIntensity().toFixed(2));
    this.state.orchestraLayers = {
      base: Number(orchLayers.base.toFixed(2)),
      tension: Number(orchLayers.tension.toFixed(2)),
      danger: Number(orchLayers.danger.toFixed(2)),
    };
    this.state.activePowerup = this.activePowerup;
    this.state.powerupTimer = Number(this.powerupTimer.toFixed(2));
    this.state.flareCharges = this.flareCharges;
    this.state.flaresFired = this.flaresFired;
    this.state.flaresBlasted = this.flaresBlasted;
    this.state.frostVignetteIntensity = Number(this.frostVignetteIntensity.toFixed(2));
    this.state.crystalsCollected = this.crystalsCollected;
    this.state.turboCharge = Math.round(this.turboCharge);
    this.state.turboActive = this.turboActive;
    this.state.trickCount = this.trickCount;
    this.state.yetiActive = this.yetiActive;
    this.state.yetiSnowballsActive = this.yetiSnowballsActive;
    this.state.snowbankYetisActive = this.snowbankYetisActive;
    this.state.snowbankYetisDefeated = this.snowbankYetisDefeated;
    this.state.avalancheShockwaveIntensity =
      this.avalancheShockwaveTimer > 0
        ? Number(((this.avalancheShockwaveTimer / this.avalancheShockwaveDuration) * this.avalancheShockwaveStrength).toFixed(2))
        : 0;
    this.state.avalancheShockwaveCount = this.avalancheShockwaveCount;
    this.state.megaAvalancheActive = inMega;
    this.state.megaAvalancheBlend = Number(megaBlend.toFixed(2));
    this.state.escapePhase = this.escapePhase;
    this.state.escaped = this.escaped;
    this.state.escapePromptProgress =
      this.escapePhase === 'prompt'
        ? Number(Math.max(0, Math.min(1, this.escapePromptTimer / this.escapePromptMax)).toFixed(2))
        : 0;
    this.state.lap = this.cycleIndex + 1;
    this.state.level = this.currentLevel;
    this.state.highestUnlockedLevel = this.highestUnlockedLevel;
    this.state.levelName = this.levelConfig.name;
    this.state.levelTierName = this.levelConfig.tierName;
    this.state.levelProgress = Number(levelProg.toFixed(3));
    this.state.levelRemainingMeters = Math.max(0, Math.ceil(this.levelTargetS - this.playerS));
    this.state.altitudeMeters = this.levelConfig.altitudeMeters;
    this.state.timeOfDay = this.levelConfig.timeOfDay;
    this.state.weatherPhase = this.weatherPhase;
    this.state.weatherLabel = WEATHER_LABELS[this.weatherPhase];
    this.state.weatherStorm01 = Number(this.weatherStorm01.toFixed(2));
    this.state.weatherWhiteout01 = Number(this.weatherWhiteout01.toFixed(2));
    this.state.slowMoFactor = Number(this.currentSlowMoFactor.toFixed(2));
    this.state.dramaticCamKind = this.dramaticCamKind;
    this.state.biomeName = biomeName;
    this.state.motionBlurIntensity = Number(this.currentMotionBlur.toFixed(2));
    this.state.shakeIntensity = Number(this.currentShakeIntensity.toFixed(2));
    this.state.gameOverCause = this.gameOverCause;
    this.state.player = {
      s: Number(this.playerS.toFixed(2)),
      lateralOffset: Number(this.lateralOffset.toFixed(2)),
      y: Number(this.jumpY.toFixed(2)),
      speed: Number(this.speed.toFixed(2)),
      stumbleTimer: Number(this.stumbleTimer.toFixed(2)),
      iceSlideTimer: Number(this.iceSlideTimer.toFixed(2)),
      iceSlideBoostTimer: Number(this.iceSlideBoostTimer.toFixed(2)),
      isSliding,
      slideTimer: Number(this.slideTimer.toFixed(2)),
      isGliding,
      glideAltitude: Number(this.glideAltitude.toFixed(2)),
      slopeIncline: Number(this.slopeIncline01.toFixed(2)),
      inCave,
      activePowerup: this.activePowerup,
      powerupTimer: Number(this.powerupTimer.toFixed(2)),
      flareCharges: this.flareCharges,
      avalancheGap: Number(this.avalancheGap.toFixed(2)),
      inBigAir: this.inBigAir,
      trickCombo: this.trickCombo,
      activeTrick: this.activeTrick,
      turboCharge: Math.round(this.turboCharge),
      turboActive: this.turboActive,
      turboTimer: Number(this.turboTimer.toFixed(2)),
      coldIntensity: Number(this.coldIntensity.toFixed(2)),
      shiverIntensity: Number(this.shiverIntensity.toFixed(2)),
    };
  }

  private render(): void {
    if (this.disposed) return;
    this.composer.render();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.calloutTimeout !== null) {
      window.clearTimeout(this.calloutTimeout);
      this.calloutTimeout = null;
    }
    if (this.levelUpTimeout !== null) {
      window.clearTimeout(this.levelUpTimeout);
      this.levelUpTimeout = null;
    }
    if (this.weatherBannerTimeout !== null) {
      window.clearTimeout(this.weatherBannerTimeout);
      this.weatherBannerTimeout = null;
    }
    this.unsubAudioChange();
    this.unsubPause();
    this.unsubResume();
    this.unsubAutoSave();
    ytPlayables.uninstallHealthHooks();
    this.audio.dispose();
    window.removeEventListener('resize', this.onResizeBound);
    window.removeEventListener('beforeunload', this.onBeforeUnloadBound);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLostBound);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestoredBound);
    this.input.destroy();
    this.envMap.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }

  private exposeGlobalHandle(): void {
    window.game = {
      state: this.state,
      sim: (seconds: number) => {
        const fixedDt = 1 / 60;
        let remaining = Math.max(0, seconds);
        while (remaining > 0.0001) {
          const dt = Math.min(fixedDt, remaining);
          this.step(dt);
          remaining -= dt;
        }
        this.render();
      },
      pause: () => {
        this.paused = true;
      },
      resume: () => {
        this.paused = false;
      },
      startRun: (startLevel?: number) => this.startRun(startLevel),
      restartRun: () => this.restartRun(),
      selectLevel: (level: number) => {
        const clean = Math.max(1, Math.floor(level));
        if (clean > this.highestUnlockedLevel) {
          this.highestUnlockedLevel = clean;
          saveHighestUnlockedLevel(this.highestUnlockedLevel);
        }
        this.selectedLevel = clean;
        this.currentLevel = clean;
        this.levelConfig = getLevelConfig(clean);
        this.levelStartS = this.playerS;
        this.levelTargetS = this.playerS + this.levelConfig.lengthMeters;
        this.applyAtmosphereImmediate(this.levelConfig);
        this.updateBestBadges();
        this.updateStartButtonCopy();
        this.syncState();
      },
      advanceLevel: () => {
        this.advanceToNextLevel();
        this.syncState();
      },
      unlockAllLevels: () => {
        this.highestUnlockedLevel = Math.max(this.highestUnlockedLevel, TOTAL_DEFINED_LEVELS);
        saveHighestUnlockedLevel(this.highestUnlockedLevel);
        this.updateBestBadges();
        this.updateStartButtonCopy();
        this.syncState();
      },
      teleportTo: (s: number) => {
        this.playerS = Math.max(0, s);
        this.track.reset(this.playerS);
        this.hazards.reset();
        this.powerups.reset(this.playerS);
        this.yeti.reset(this.playerS);
        const pos = trackWorldPos(this.playerS, this.lateralOffset, this.jumpY);
        this.smoothCamPos.set(pos.x, pos.y + 4.2, pos.z + 8.0);
        this.smoothLookAt.set(pos.x, pos.y + 1.0, pos.z - 20);
        this.step(1 / 60);
        this.render();
      },
      teleportToWaterfall: () => {
        const wfS = getFirstWaterfallStartS() + 4;
        this.playerS = wfS;
        this.lateralOffset = 0;
        this.lateralVel = 0;
        this.jumpY = 0;
        this.jumpVel = 0;
        this.track.reset(this.playerS);
        this.hazards.reset();
        this.powerups.reset(this.playerS);
        this.yeti.reset(this.playerS);
        this.hazards.spawnFallingIcicleAhead(this.playerS, -1.6);
        this.hazards.spawnFallingIcicleAhead(this.playerS + 8, 1.8);
        const pos = trackWorldPos(this.playerS, 0, 0);
        this.smoothCamPos.set(pos.x, pos.y + 4.5, pos.z + 8.5);
        this.smoothLookAt.set(pos.x, pos.y + 1.2, pos.z - 22);
        this.step(1 / 60);
        this.render();
      },
      teleportToChasm: () => {
        const zone = getSlopeJumpZoneAtS(44);
        const targetS = zone ? zone.rampS - 10 : 34;
        this.playerS = targetS;
        this.lateralOffset = 0;
        this.lateralVel = 0;
        this.jumpY = 0;
        this.jumpVel = 0;
        this.track.reset(this.playerS);
        this.hazards.reset();
        this.powerups.reset(this.playerS);
        this.yeti.reset(this.playerS);
        const pos = trackWorldPos(this.playerS, 0, 0);
        this.smoothCamPos.set(pos.x, pos.y + 4.6, pos.z + 8.8);
        this.smoothLookAt.set(pos.x, pos.y + 1.0, pos.z - 22);
        this.step(1 / 60);
        this.render();
      },
      teleportToBoulderField: () => {
        const zone = getSlopeJumpZoneAtS(116);
        const targetS = zone ? zone.rampS - 10 : 106;
        this.playerS = targetS;
        this.lateralOffset = 0;
        this.lateralVel = 0;
        this.jumpY = 0;
        this.jumpVel = 0;
        this.track.reset(this.playerS);
        this.hazards.reset();
        this.powerups.reset(this.playerS);
        this.yeti.reset(this.playerS);
        const pos = trackWorldPos(this.playerS, 0, 0);
        this.smoothCamPos.set(pos.x, pos.y + 4.6, pos.z + 8.8);
        this.smoothLookAt.set(pos.x, pos.y + 1.0, pos.z - 22);
        this.step(1 / 60);
        this.render();
      },
      spawnFallingIcicleAhead: () => {
        this.hazards.spawnFallingIcicleAhead(this.playerS, this.lateralOffset);
      },
      grantPowerup: (kind: PowerupKind) => {
        this.activatePowerup(kind);
        this.updateHUD(0.2, getMegaAvalancheBlend(this.playerS));
        this.syncState();
      },
      grantFlareGun: (charges = 3) => {
        this.grantFlareGun(charges);
        this.updateHUD(0.2, getMegaAvalancheBlend(this.playerS));
        this.syncState();
      },
      fireFlare: () => {
        const ok = this.tryFireFlare();
        this.updateHUD(0.2, getMegaAvalancheBlend(this.playerS));
        this.syncState();
        return ok;
      },
      spawnFlareGunAhead: () => {
        this.powerups.spawnFlareGunAhead(this.playerS, this.lateralOffset);
      },
      addTurboCharge: (amount: number) => {
        this.turboCharge = Math.max(0, Math.min(100, this.turboCharge + amount));
        this.updateHUD(0.2, getMegaAvalancheBlend(this.playerS));
        this.syncState();
      },
      triggerTurbo: () => {
        const ok = this.tryActivateTurbo();
        this.syncState();
        return ok;
      },
      spawnRampAhead: () => {
        this.powerups.spawnRampAhead(this.playerS, this.lateralOffset);
      },
      spawnIceSlidePatchAhead: () => {
        this.hazards.spawnIceSlidePatchAhead(this.playerS, this.lateralOffset);
      },
      spawnHangGliderAhead: () => {
        this.powerups.spawnHangGliderAhead(this.playerS, this.lateralOffset);
      },
      spawnYeti: () => {
        this.yeti.forceSpawn(this.playerS);
        this.yetiActive = true;
        this.syncState();
      },
      spawnSnowbankYeti: (side?: -1 | 1) => {
        this.yeti.forceSpawnSnowbankAmbush(this.playerS, side);
        this.snowbankYetisActive = this.yeti.getActiveAmbushCount();
        this.syncState();
      },
      triggerAvalancheShockwave: (intensity = 1.0) => {
        this.triggerAvalancheShockwave(intensity);
        this.syncState();
      },
      triggerMegaAvalanche: () => {
        const megaStart = getMegaAvalancheStartS(0) + 12;
        this.playerS = megaStart;
        this.wasInMegaAvalanche = false;
        this.track.reset(this.playerS);
        this.hazards.reset();
        this.powerups.reset(this.playerS);
        this.yeti.reset(this.playerS);
        const pos = trackWorldPos(this.playerS, this.lateralOffset, this.jumpY);
        this.smoothCamPos.set(pos.x, pos.y + 5.2, pos.z + 9.0);
        this.smoothLookAt.set(pos.x, pos.y + 0.4, pos.z - 22);
        this.step(1 / 60);
        this.render();
      },
      teleportToEscape: () => {
        const rampS = getEscapeRampS(0);
        this.helicopter.reset(rampS);
        this.escapePhase = 'none';
        this.escaped = false;
        this.playerS = rampS - 26;
        this.lateralOffset = 0;
        this.lateralVel = 0;
        this.wasInMegaAvalanche = true;
        this.avalancheGap = 11.0;
        this.track.reset(this.playerS);
        this.hazards.reset();
        this.powerups.reset(this.playerS);
        this.yeti.reset(this.playerS);
        const pos = trackWorldPos(this.playerS, 0, 0);
        this.smoothCamPos.set(pos.x, pos.y + 5.0, pos.z + 9.2);
        this.smoothLookAt.set(pos.x, pos.y + 2.2, pos.z - 26);
        this.step(1 / 60);
        this.render();
      },
      triggerEscapeGrapple: () => {
        return this.tryTriggerEscapeGrapple();
      },
      setAvalancheGap: (gap: number) => {
        this.avalancheGap = Math.max(AVALANCHE_CATCH_GAP + 0.5, Math.min(AVALANCHE_MAX_GAP, gap));
        this.syncState();
      },
      setWeather: (phase: WeatherPhase | null) => {
        this.weatherOverride = phase;
        if (phase) {
          this.setWeatherImmediate(phase);
          this.showWeatherBanner(phase);
        }
        this.syncState();
      },
      triggerDramaticMoment: (kind: 'trick' | 'boulderDodge', side = 1) => {
        this.dramaticCamCooldown = 0;
        if (kind === 'trick') {
          if (this.activePowerup !== 'snowboard') {
            this.activatePowerup('snowboard');
          }
          this.jumpY = Math.max(this.jumpY, 2.4);
          this.jumpVel = 9.5;
          this.inBigAir = true;
          this.triggerTrick('spin360');
        } else {
          this.triggerDramaticCamera('boulderDodge', side);
          this.showCallout('GIANT BOULDER DODGE! +35', false, true);
        }
        this.syncState();
      },
      openYTContent: (id: string, contentType: 'VIDEO' | 'PLAYABLE' = 'VIDEO') => {
        return ytPlayables.openYTContent(id, contentType);
      },
    };
  }
}

function showWebGLFallback(error?: unknown): void {
  console.warn('WebGL context could not be created; displaying fallback UI.', error);
  ytPlayables.logError();
  document.getElementById('title-overlay')?.classList.add('hidden');
  document.getElementById('gameover-overlay')?.classList.add('hidden');
  document.getElementById('hud')?.classList.remove('visible');

  const fallbackEl = document.getElementById('webgl-fallback');
  fallbackEl?.classList.remove('hidden');

  const reloadBtn = document.getElementById('btn-reload-webgl');
  if (reloadBtn) {
    reloadBtn.addEventListener('click', () => {
      try {
        window.location.reload();
      } catch {
        // Reload may be restricted in sandboxed hosts
      }
    });
  }

  ytPlayables.notifyFirstFrameReady();
  ytPlayables.notifyGameReady();

  const lvl1 = getLevelConfig(1);
  window.game = {
    state: {
      screen: 'title',
      score: 0,
      distance: 0,
      bestDistance: 0,
      lives: 0,
      avalancheGap: AVALANCHE_START_GAP,
      speed: 0,
      muted: true,
      inCave: false,
      inWaterfall: false,
      overChasm: false,
      caveReverbWet: 0,
      windIntensity: 0,
      orchestraIntensity: 0,
      orchestraLayers: { base: 0, tension: 0, danger: 0 },
      activePowerup: null,
      powerupTimer: 0,
      flareCharges: 0,
      flaresFired: 0,
      flaresBlasted: 0,
      frostVignetteIntensity: 0,
      crystalsCollected: 0,
      turboCharge: 0,
      turboActive: false,
      trickCount: 0,
      yetiActive: false,
      yetiSnowballsActive: 0,
      snowbankYetisActive: 0,
      snowbankYetisDefeated: 0,
      avalancheShockwaveIntensity: 0,
      avalancheShockwaveCount: 0,
      megaAvalancheActive: false,
      megaAvalancheBlend: 0,
      escapePhase: 'none',
      escaped: false,
      escapePromptProgress: 0,
      lap: 1,
      level: 1,
      highestUnlockedLevel: 1,
      levelName: lvl1.name,
      levelTierName: lvl1.tierName,
      levelProgress: 0,
      levelRemainingMeters: lvl1.lengthMeters,
      altitudeMeters: lvl1.altitudeMeters,
      timeOfDay: lvl1.timeOfDay,
      weatherPhase: 'clear',
      weatherLabel: WEATHER_LABELS.clear,
      weatherStorm01: 0,
      weatherWhiteout01: 0,
      slowMoFactor: 1.0,
      dramaticCamKind: 'none',
      biomeName: 'ALPINE SLOPE',
      motionBlurIntensity: 0,
      shakeIntensity: 0,
      gameOverCause: 'WebGL unavailable',
      player: {
        s: 0,
        lateralOffset: 0,
        y: 0,
        speed: 0,
        stumbleTimer: 0,
        iceSlideTimer: 0,
        iceSlideBoostTimer: 0,
        isSliding: false,
        slideTimer: 0,
        isGliding: false,
        glideAltitude: 0,
        slopeIncline: 0.3,
        inCave: false,
        activePowerup: null,
        powerupTimer: 0,
        flareCharges: 0,
        avalancheGap: AVALANCHE_START_GAP,
        inBigAir: false,
        trickCombo: 0,
        activeTrick: null,
        turboCharge: 0,
        turboActive: false,
        turboTimer: 0,
        coldIntensity: 0.25,
        shiverIntensity: 0,
      },
    },
    sim: () => {},
    pause: () => {},
    resume: () => {},
    startRun: () => {},
    restartRun: () => {},
  };
}

let activeGame: FrostfallGame | null = null;

function boot(): void {
  if (activeGame) {
    activeGame.dispose();
    activeGame = null;
  }

  let canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.id = 'game-canvas';
    document.body.prepend(canvas);
  }

  const { result, error } = createSafeWebGLRenderer(canvas);
  if (!result) {
    showWebGLFallback(error);
    return;
  }

  activeGame = new FrostfallGame(result);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
