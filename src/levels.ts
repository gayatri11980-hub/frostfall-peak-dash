import { WeatherPhase } from './types';

export type TimeOfDayPhase = 'dawn' | 'midday' | 'golden' | 'dusk' | 'aurora' | 'storm';

export interface AtmospherePalette {
  phase: TimeOfDayPhase;
  tierName: string;
  skyTop: string;
  skyMid: string;
  skyHorizon: string;
  skyBottom: string;
  sunColor: string;
  fogColor: string;
  fogDensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  sunLightColor: string;
  sunIntensity: number;
  rimColor: string;
  rimIntensity: number;
  sunbeamColor: string;
  sunbeamOpacity: number;
  auroraIntensity: number;
  accentHex: string;
}

export interface LevelConfig {
  level: number;
  name: string;
  tierIndex: number;
  tierName: string;
  timeOfDay: TimeOfDayPhase;
  palette: AtmospherePalette;
  altitudeMeters: number;
  defaultWeather: WeatherPhase;
  lengthMeters: number;
  baseSpeed: number;
  maxSpeed: number;
  avalanchePursuitDelta: number; // Relative to cruise speed; closer to 0 = harder pursuit
  hazardDensity: number; // 0..1
  reactionWindowScale: number; // 1.0 (generous) -> 0.65 (tight)
  yetiCooldownScale: number; // 1.0 -> 0.46
  yetiThrowsPerAmbush: number; // 3..5
  snowbankYetiFrequency: number; // 0 (lvl 1-3) -> 1.0 (lvl 60+ aggressive snowbank lunges)
  screenShakeScale: number; // 1.0 (lvl 1) -> 1.48 (lvl 60+ thunderous high-altitude rumble)
  avalancheSurgeRate: number; // 0.0 -> 1.0 dynamic avalanche pressure surge scaling
  megaSpeedBonus: number;
  megaPursuitBonus: number;
}

export const TOTAL_DEFINED_LEVELS = 60;

export const WEATHER_LABELS: Record<WeatherPhase, string> = {
  clear: 'CLEAR ALPINE SUNLIGHT',
  snowstorm: 'HEAVY SNOWSTORM',
  whiteout: 'BLINDING WHITEOUT',
};

export const ATMOSPHERE_PALETTES: Record<TimeOfDayPhase, AtmospherePalette> = {
  dawn: {
    phase: 'dawn',
    tierName: 'Alpine Dawn',
    skyTop: '#102a56',
    skyMid: '#4f8dc4',
    skyHorizon: '#ffcfb0',
    skyBottom: '#c2d8ee',
    sunColor: '#ffe7c4',
    fogColor: '#d2dbe8',
    fogDensity: 0.0052,
    hemiSky: '#ffe4d4',
    hemiGround: '#3d5678',
    hemiIntensity: 1.42,
    sunLightColor: '#ffe6c7',
    sunIntensity: 2.95,
    rimColor: '#90d8ff',
    rimIntensity: 0.92,
    sunbeamColor: '#ffe4bd',
    sunbeamOpacity: 0.13,
    auroraIntensity: 0.0,
    accentHex: '#ffb07c',
  },
  midday: {
    phase: 'midday',
    tierName: 'Highland Crest',
    skyTop: '#0a2550',
    skyMid: '#3a86cc',
    skyHorizon: '#d8f0ff',
    skyBottom: '#b0d4ef',
    sunColor: '#fff9eb',
    fogColor: '#b9d8f0',
    fogDensity: 0.0049,
    hemiSky: '#d8eeff',
    hemiGround: '#3b5a7c',
    hemiIntensity: 1.48,
    sunLightColor: '#fff5e4',
    sunIntensity: 3.15,
    rimColor: '#7ad4ff',
    rimIntensity: 0.96,
    sunbeamColor: '#fff4dc',
    sunbeamOpacity: 0.11,
    auroraIntensity: 0.0,
    accentHex: '#38bdf8',
  },
  golden: {
    phase: 'golden',
    tierName: 'Alpenglow Pass',
    skyTop: '#18244d',
    skyMid: '#6e5c8e',
    skyHorizon: '#ff9d6c',
    skyBottom: '#b58d94',
    sunColor: '#ffc884',
    fogColor: '#d6a49a',
    fogDensity: 0.0056,
    hemiSky: '#ffd2b2',
    hemiGround: '#4a3d5c',
    hemiIntensity: 1.36,
    sunLightColor: '#ffc48a',
    sunIntensity: 2.85,
    rimColor: '#ff9b6a',
    rimIntensity: 1.05,
    sunbeamColor: '#ffbe7d',
    sunbeamOpacity: 0.15,
    auroraIntensity: 0.0,
    accentHex: '#fb923c',
  },
  dusk: {
    phase: 'dusk',
    tierName: 'Cobalt Dusk',
    skyTop: '#08122b',
    skyMid: '#1e3866',
    skyHorizon: '#7089b8',
    skyBottom: '#2d456b',
    sunColor: '#b8d6ff',
    fogColor: '#415b85',
    fogDensity: 0.0061,
    hemiSky: '#8cb8eb',
    hemiGround: '#243857',
    hemiIntensity: 1.32,
    sunLightColor: '#b9dcff',
    sunIntensity: 2.45,
    rimColor: '#4de8ff',
    rimIntensity: 1.22,
    sunbeamColor: '#98d8ff',
    sunbeamOpacity: 0.09,
    auroraIntensity: 0.25,
    accentHex: '#60a5fa',
  },
  aurora: {
    phase: 'aurora',
    tierName: 'Aurora Ridge',
    skyTop: '#061529',
    skyMid: '#123e54',
    skyHorizon: '#4e96a8',
    skyBottom: '#1c3b52',
    sunColor: '#a8ffe8',
    fogColor: '#2d5c72',
    fogDensity: 0.0062,
    hemiSky: '#7ef2df',
    hemiGround: '#1e3c54',
    hemiIntensity: 1.35,
    sunLightColor: '#c2f7ff',
    sunIntensity: 2.35,
    rimColor: '#3ef5c8',
    rimIntensity: 1.32,
    sunbeamColor: '#7cf5e0',
    sunbeamOpacity: 0.08,
    auroraIntensity: 0.95,
    accentHex: '#34d399',
  },
  storm: {
    phase: 'storm',
    tierName: 'Apex Blizzard',
    skyTop: '#162336',
    skyMid: '#374d68',
    skyHorizon: '#7c94ae',
    skyBottom: '#42566e',
    sunColor: '#dce9f7',
    fogColor: '#5c7490',
    fogDensity: 0.0072,
    hemiSky: '#b4cde6',
    hemiGround: '#2b3e56',
    hemiIntensity: 1.34,
    sunLightColor: '#d9ecff',
    sunIntensity: 2.35,
    rimColor: '#ff7d63',
    rimIntensity: 1.28,
    sunbeamColor: '#cfe4ff',
    sunbeamOpacity: 0.05,
    auroraIntensity: 0.15,
    accentHex: '#f87171',
  },
};

const TIER_PHASES: TimeOfDayPhase[] = ['dawn', 'midday', 'golden', 'dusk', 'aurora', 'storm'];

const STAGE_PREFIXES = [
  'Frostpine',
  'Glacier',
  'Avalanche',
  'Crystal',
  'Timberline',
  'Serac',
  'Whiteout',
  'Crevasse',
  'Icefall',
  'Summit',
];

const STAGE_SUFFIXES = [
  'Ridge',
  'Chute',
  'Gorge',
  'Spire',
  'Run',
  'Drop',
  'Traverse',
  'Basin',
  'Col',
  'Peak',
];

export function getLevelTierIndex(level: number): number {
  const clamped = Math.max(1, Math.floor(level));
  return Math.floor((clamped - 1) / 10) % TIER_PHASES.length;
}

export function getLevelConfig(level: number): LevelConfig {
  const lvl = Math.max(1, Math.floor(level));
  const tierIndex = getLevelTierIndex(lvl);
  const timeOfDay = TIER_PHASES[tierIndex];
  const palette = ATMOSPHERE_PALETTES[timeOfDay];

  const prefix = STAGE_PREFIXES[(lvl - 1) % STAGE_PREFIXES.length];
  const suffix = STAGE_SUFFIXES[(Math.floor((lvl - 1) / 10) * 3 + ((lvl - 1) % 10)) % STAGE_SUFFIXES.length];
  const name = lvl <= TOTAL_DEFINED_LEVELS ? `${prefix} ${suffix}` : `Endless Apex ${lvl}`;

  // Smoothly escalating progression across Levels 1..60 (and endless beyond 60)
  const prog55 = Math.min(1, (lvl - 1) / 54);
  const prog60 = Math.min(1, (lvl - 1) / 59);
  const endlessExtra = Math.max(0, lvl - 60);

  // Level distance: ~300m on Level 1, growing gradually to ~680m by Level 60+
  const lengthMeters = Math.round(300 + prog55 * 360 + Math.min(140, endlessExtra * 12));

  // Progressive base & max run speed
  const baseSpeed = Number((21.5 + prog55 * 19.5 + Math.min(8.0, endlessExtra * 0.45)).toFixed(2));
  const maxSpeed = Number((46.0 + prog55 * 28.0 + Math.min(12.0, endlessExtra * 0.6)).toFixed(2));

  // Balanced high-level avalanche pursuit scaling: intense pressure on later levels with a fair asymptotic cap
  const pursuitCurve = Math.pow(prog60, 0.78);
  const avalanchePursuitDelta = Number(
    Math.min(-0.08, -1.08 + pursuitCurve * 0.92 + Math.min(0.08, endlessExtra * 0.005)).toFixed(3)
  );

  // Denser hazard waves & tighter reaction windows
  const hazardDensity = Math.min(1.0, prog55 * 0.92 + Math.min(0.08, endlessExtra * 0.01));
  const reactionWindowScale = Math.max(0.62, 1.0 - prog55 * 0.34 - Math.min(0.04, endlessExtra * 0.005));

  // More frequent Yeti snowball ambushes with more throws per ambush at higher levels
  const yetiCooldownScale = Math.max(0.42, 1.0 - prog55 * 0.52 - Math.min(0.06, endlessExtra * 0.008));
  const yetiThrowsPerAmbush = lvl >= 40 ? 5 : lvl >= 18 ? 4 : 3;

  // Aggressive Snowbank Yeti lunge obstacles begin at Level 4+ and escalate smoothly through Level 60+
  const snowbankYetiFrequency =
    lvl < 4
      ? 0
      : Number(
          Math.min(1.0, 0.32 + Math.min(1, (lvl - 4) / 48) * 0.62 + Math.min(0.06, endlessExtra * 0.008)).toFixed(3)
        );

  // Thunderous screen-shake scaling across later levels (capped cleanly to keep hazard visibility crisp)
  const screenShakeScale = Number(
    Math.min(1.52, 1.0 + Math.pow(prog60, 0.85) * 0.44 + Math.min(0.08, endlessExtra * 0.008)).toFixed(3)
  );

  // Dynamic avalanche surge pressure scaling across later levels
  const avalancheSurgeRate = Number(
    Math.min(1.0, Math.max(0, (lvl - 2) / 52) * 0.9 + Math.min(0.1, endlessExtra * 0.01)).toFixed(3)
  );

  // Faster / more intense Mega-Avalanche cliffside drops (capped fairly so high-level escapes stay winnable)
  const megaSpeedBonus = Number((4.2 + prog55 * 6.8 + Math.min(3.5, endlessExtra * 0.25)).toFixed(2));
  const megaPursuitBonus = Number(
    Math.min(1.42, 0.72 + Math.pow(prog60, 0.85) * 0.62 + Math.min(0.08, endlessExtra * 0.008)).toFixed(2)
  );

  // Climbing alpine altitude across levels: 2,400m (Level 1) -> 6,800m+ (Level 60+)
  const altitudeMeters = Math.round(2400 + prog55 * 4100 + Math.min(1800, endlessExtra * 90));

  // Default opening weather escalates across tiers while preserving variety across all 60+ levels
  const defaultWeather: WeatherPhase =
    lvl >= 51
      ? lvl % 3 === 0
        ? 'snowstorm'
        : 'whiteout'
      : lvl >= 36
        ? lvl % 3 === 0
          ? 'whiteout'
          : 'snowstorm'
        : lvl >= 18
          ? lvl % 3 === 0
            ? 'clear'
            : 'snowstorm'
          : lvl >= 7 && lvl % 3 === 0
            ? 'snowstorm'
            : 'clear';

  return {
    level: lvl,
    name,
    tierIndex,
    tierName: palette.tierName,
    timeOfDay,
    palette,
    altitudeMeters,
    defaultWeather,
    lengthMeters,
    baseSpeed,
    maxSpeed,
    avalanchePursuitDelta,
    hazardDensity,
    reactionWindowScale,
    yetiCooldownScale,
    yetiThrowsPerAmbush,
    snowbankYetiFrequency,
    screenShakeScale,
    avalancheSurgeRate,
    megaSpeedBonus,
    megaPursuitBonus,
  };
}

/**
 * Computes the dynamic target alpine weather phase from level progression,
 * mid-run phase, and Mega-Avalanche surges so runs smoothly shift between
 * Clear Alpine Sunlight, Heavy Snowstorms, and Blinding Whiteouts.
 */
export function computeTargetWeather(
  level: number,
  levelProgress: number,
  inMegaAvalanche: boolean
): WeatherPhase {
  const lvl = Math.max(1, Math.floor(level));
  const prog = Math.max(0, Math.min(1, levelProgress));

  // Mega-Avalanche cliffside drops intensify weather by one step on mid/high levels
  if (inMegaAvalanche) {
    if (lvl >= 12) return 'whiteout';
    if (lvl >= 3) return 'snowstorm';
  }

  // Tier 1 (Levels 1-10): Crisp Alpine Sunlight opening, mid-to-late snowstorm squall on lvl 2+, brief whiteout teaser on lvl 8-10
  if (lvl <= 10) {
    if (lvl >= 8 && prog > 0.72) return 'whiteout';
    if (lvl >= 2 && prog > 0.54 && prog < 0.88) return 'snowstorm';
    if (lvl % 4 === 0 && prog > 0.25 && prog < 0.65) return 'snowstorm';
    return 'clear';
  }

  // Tier 2 (Levels 11-20): Alternating Clear Sunlight & Heavy Snowstorms with late-level Whiteout gusts
  if (lvl <= 20) {
    if (prog > 0.68 && prog < 0.92) return 'whiteout';
    if (prog > 0.26 || lvl % 2 === 0) return 'snowstorm';
    return 'clear';
  }

  // Tier 3 (Levels 21-35): Snowstorm dominant, dramatic Whiteout surges mid-run, brief clearings
  if (lvl <= 35) {
    if ((prog > 0.34 && prog < 0.62) || prog > 0.82) return 'whiteout';
    if (lvl % 3 === 1 && prog < 0.22) return 'clear';
    return 'snowstorm';
  }

  // Tier 4-5 (Levels 36-50): Relentless Snowstorms & Blinding Whiteouts with crisp Aurora/Golden breaks
  if (lvl <= 50) {
    if ((prog > 0.22 && prog < 0.56) || prog > 0.74) return 'whiteout';
    if (prog >= 0.56 && prog <= 0.66 && lvl % 2 === 1) return 'clear';
    return 'snowstorm';
  }

  // Tier 6 & Endless (Levels 51-60+): Apex Blizzard — frequent Blinding Whiteouts & Heavy Snowstorms
  if (prog > 0.14 && prog < 0.54) return 'whiteout';
  if (prog > 0.68) return 'whiteout';
  if (prog >= 0.54 && prog <= 0.62 && lvl % 4 === 0) return 'clear';
  return 'snowstorm';
}
