export type ScreenState = 'title' | 'playing' | 'gameover';
export type PowerupKind = 'iceSkates' | 'speedBoots' | 'snowboard' | 'hangGlider' | 'flareGun';
export type TrickKind = 'spin360' | 'grab' | 'flip';
export type WeatherPhase = 'clear' | 'snowstorm' | 'whiteout';
export type DramaticCamKind = 'none' | 'trick' | 'boulderDodge';
export type EscapePhase =
  | 'none'
  | 'approaching'
  | 'prompt'
  | 'grappling'
  | 'liftoff'
  | 'escaped'
  | 'missed';

export interface PlayerDebugState {
  s: number;
  lateralOffset: number;
  y: number;
  speed: number;
  stumbleTimer: number;
  iceSlideTimer: number;
  iceSlideBoostTimer: number;
  isSliding: boolean;
  slideTimer: number;
  isGliding: boolean;
  glideAltitude: number;
  slopeIncline: number;
  inCave: boolean;
  activePowerup: PowerupKind | null;
  powerupTimer: number;
  flareCharges: number;
  avalancheGap: number;
  inBigAir: boolean;
  trickCombo: number;
  activeTrick: TrickKind | null;
  turboCharge: number;
  turboActive: boolean;
  turboTimer: number;
  coldIntensity: number;
  shiverIntensity: number;
}

export interface GameState {
  screen: ScreenState;
  score: number; // distance in meters + near-miss / trick / crystal / flare bonuses
  distance: number;
  bestDistance: number;
  lives: number;
  avalancheGap: number;
  speed: number;
  muted: boolean;
  inCave: boolean;
  inWaterfall: boolean;
  overChasm: boolean;
  caveReverbWet: number;
  windIntensity: number;
  orchestraIntensity: number;
  orchestraLayers: { base: number; tension: number; danger: number };
  activePowerup: PowerupKind | null;
  powerupTimer: number;
  flareCharges: number;
  flaresFired: number;
  flaresBlasted: number;
  frostVignetteIntensity: number;
  crystalsCollected: number;
  turboCharge: number;
  turboActive: boolean;
  trickCount: number;
  yetiActive: boolean;
  yetiSnowballsActive: number;
  snowbankYetisActive: number;
  snowbankYetisDefeated: number;
  avalancheShockwaveIntensity: number;
  avalancheShockwaveCount: number;
  megaAvalancheActive: boolean;
  megaAvalancheBlend: number;
  escapePhase: EscapePhase;
  escaped: boolean;
  escapePromptProgress: number;
  lap: number;
  level: number;
  highestUnlockedLevel: number;
  levelName: string;
  levelTierName: string;
  levelProgress: number; // 0..1 within current level
  levelRemainingMeters: number;
  altitudeMeters: number;
  timeOfDay: string;
  weatherPhase: WeatherPhase;
  weatherLabel: string;
  weatherStorm01: number;
  weatherWhiteout01: number;
  slowMoFactor: number;
  dramaticCamKind: DramaticCamKind;
  biomeName: string;
  motionBlurIntensity: number;
  shakeIntensity: number;
  gameOverCause: string;
  player: PlayerDebugState;
}

export interface GameHandle {
  state: GameState;
  sim(seconds: number): void;
  pause(): void;
  resume(): void;
  startRun(startLevel?: number): void;
  restartRun(): void;
  selectLevel?(level: number): void;
  advanceLevel?(): void;
  unlockAllLevels?(): void;
  teleportTo?(s: number): void;
  teleportToWaterfall?(): void;
  teleportToChasm?(): void;
  teleportToBoulderField?(): void;
  spawnFallingIcicleAhead?(): void;
  grantPowerup?(kind: PowerupKind): void;
  grantFlareGun?(charges?: number): void;
  fireFlare?(): boolean;
  spawnFlareGunAhead?(): void;
  addTurboCharge?(amount: number): void;
  triggerTurbo?(): boolean;
  spawnRampAhead?(): void;
  spawnIceSlidePatchAhead?(): void;
  spawnHangGliderAhead?(): void;
  spawnYeti?(): void;
  spawnSnowbankYeti?(side?: -1 | 1): void;
  triggerAvalancheShockwave?(intensity?: number): void;
  triggerMegaAvalanche?(): void;
  teleportToEscape?(): void;
  triggerEscapeGrapple?(): boolean;
  setAvalancheGap?(gap: number): void;
  setWeather?(phase: WeatherPhase | null): void;
  triggerDramaticMoment?(kind: 'trick' | 'boulderDodge', side?: number): void;
  openYTContent?(id: string, contentType?: 'VIDEO' | 'PLAYABLE'): Promise<boolean>;
}

declare global {
  interface Window {
    game?: GameHandle;
  }
}

export const TRACK_HALF_WIDTH = 5.6;
export const SLOPE_GRADE = 0.24; // Descends 0.24m per meter forward for dramatic downhill feel
export const BASE_SPEED = 21.5;
export const MAX_SPEED = 78.0;
export const AVALANCHE_START_GAP = 16.0;
export const AVALANCHE_MAX_GAP = 22.0;
export const AVALANCHE_CATCH_GAP = 1.4;
