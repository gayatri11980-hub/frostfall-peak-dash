import { Howl, Howler } from 'howler';
import { OrchestraLayerWeights, OrchestraParams, OrchestralSoundtrack } from './orchestra';
export type { OrchestraLayerWeights, OrchestraParams };

type SfxKey =
  | 'boulderImpact'
  | 'dodgeWhoosh'
  | 'stumble'
  | 'iceSlide'
  | 'footstep'
  | 'closeCall'
  | 'crashGameover'
  | 'uiClick'
  | 'powerupPickup'
  | 'yetiRoar'
  | 'snowballThrow'
  | 'megaAvalanche';

type CaveBusKey = 'footstep' | 'iceSlide' | 'avalancheRumble';

export interface WindAudioParams {
  speedNorm: number; // 0..1.6 normalized speed
  boostIntensity: number; // 0..1 (Ice Turbo, Speed Boots, Ice Skates, Snowboard)
  proximity01: number; // 0..1 avalanche proximity
  megaBlend: number; // 0..1 Mega-Avalanche cliffside blend
  caveBlend: number; // 0..1 icy cave blend
  isPlaying: boolean;
  slowMoFactor?: number; // 0.2..1.0 during extraction / dramatic slow-motion
  weatherStorm01?: number; // 0..1 heavy snowstorm intensity
  weatherWhiteout01?: number; // 0..1 blinding whiteout intensity
  isGliding?: boolean; // Subtle airy wind-rush when soaring on hang glider
}

export interface CarveAudioParams {
  isPlaying: boolean;
  isGrounded: boolean;
  isSnowboarding: boolean;
  isSliding: boolean;
  isSkating: boolean;
  isIceSlideBoost: boolean;
  speedNorm: number; // 0..1.6 normalized speed
  slopeIncline01: number; // 0..1 normalized downhill steepness
  lateralCarve01: number; // 0..1 lateral carving intensity
}

export interface GliderAudioParams {
  isGliding: boolean;
  speedNorm: number;
  bank01: number; // 0..1 abs banking intensity
  altitude01: number; // 0..1 normalized glide altitude
}

export class AudioManager {
  private unlocked = false;
  private muted = false;
  private ytAudioEnabled = true;
  private hostSuspended = false;
  private adSuspended = false;
  private bgm: Howl | null = null;
  private rumble: Howl | null = null;
  private sfx: Partial<Record<SfxKey, Howl>> = {};
  private bgmPlaying = false;
  private rumblePlaying = false;
  private currentRumbleVol = 0;
  private orchestra = new OrchestralSoundtrack();

  // Web Audio API Cave Echo Reverb Graph (convolver + damped feedback delay)
  private caveBusReady = false;
  private caveInputGain: GainNode | null = null;
  private caveDryGain: GainNode | null = null;
  private caveWetReverbGain: GainNode | null = null;
  private caveWetEchoGain: GainNode | null = null;
  private caveReverbWet = 0;

  // Procedural High-Altitude Wind & Atmospheric Blizzard Synth (routed into cave bus!)
  private windReady = false;
  private windMasterGain: GainNode | null = null;
  private blizzardFilter: BiquadFilterNode | null = null;
  private blizzardGain: GainNode | null = null;
  private howlFilter1: BiquadFilterNode | null = null;
  private howlGain1: GainNode | null = null;
  private howlLfo1: OscillatorNode | null = null;
  private howlLfo1Depth: GainNode | null = null;
  private howlFilter2: BiquadFilterNode | null = null;
  private howlGain2: GainNode | null = null;
  private howlLfo2: OscillatorNode | null = null;
  private currentWindIntensity = 0;

  // Procedural Rescue Helicopter Rotor Synth
  private heliReady = false;
  private heliGain: GainNode | null = null;
  private heliBladeLfo: OscillatorNode | null = null;
  private heliFilter: BiquadFilterNode | null = null;

  // Procedural Dynamic Snow-Cracking & Snowboard Carving/Scraping Synth
  private crackleBuffer: AudioBuffer | null = null;
  private carveReady = false;
  private carveMasterGain: GainNode | null = null;
  private carveEdgeSrc: AudioBufferSourceNode | null = null;
  private carveEdgeFilter: BiquadFilterNode | null = null;
  private carveEdgeGain: GainNode | null = null;
  private carveIceSrc: AudioBufferSourceNode | null = null;
  private carveIceFilter: BiquadFilterNode | null = null;
  private carveIceGain: GainNode | null = null;
  private carveBodySrc: AudioBufferSourceNode | null = null;
  private carveBodyFilter: BiquadFilterNode | null = null;
  private carveBodyGain: GainNode | null = null;

  // Procedural Hang Glider Soaring Wind-Rush Synth
  private gliderReady = false;
  private gliderMasterGain: GainNode | null = null;
  private gliderAirFilter: BiquadFilterNode | null = null;
  private gliderSailFilter: BiquadFilterNode | null = null;

  // Decoded AudioBuffers routed through the Cave Echo Reverb Bus
  private caveBuffers: Partial<Record<CaveBusKey, AudioBuffer>> = {};
  private caveBuffersLoading = false;
  private webAudioRumbleSource: AudioBufferSourceNode | null = null;
  private webAudioRumbleGain: GainNode | null = null;

  constructor(initialMuted = false, initialYtAudioEnabled = true) {
    this.muted = initialMuted;
    this.ytAudioEnabled = initialYtAudioEnabled;
    Howler.mute(this.isEffectivelyMuted());
    this.initHowls();
  }

  private isEffectivelyMuted(): boolean {
    return this.muted || !this.ytAudioEnabled || this.hostSuspended || this.adSuspended;
  }

  private applyMuteState(): void {
    const effective = this.isEffectivelyMuted();
    Howler.mute(effective);
    this.orchestra.setMuted(effective);
    if (Howler.ctx) {
      if (this.hostSuspended || this.adSuspended) {
        if (Howler.ctx.state === 'running') {
          void Howler.ctx.suspend().catch(() => {});
        }
      } else if (!effective && this.unlocked && Howler.ctx.state === 'suspended') {
        void Howler.ctx.resume().catch(() => {});
      }
    }
  }

  private initHowls(): void {
    this.bgm = new Howl({
      src: ['assets/audio/bgm.mp3'],
      loop: true,
      volume: 0.36,
      preload: true,
    });

    this.rumble = new Howl({
      src: ['assets/audio/avalanche_rumble.wav'],
      loop: true,
      volume: 0.0,
      preload: true,
    });

    const sfxSpecs: Record<SfxKey, { src: string; vol: number }> = {
      boulderImpact: { src: 'assets/audio/boulder_impact.wav', vol: 0.65 },
      dodgeWhoosh: { src: 'assets/audio/dodge_whoosh.wav', vol: 0.42 },
      stumble: { src: 'assets/audio/stumble.wav', vol: 0.72 },
      iceSlide: { src: 'assets/audio/ice_slide.wav', vol: 0.52 },
      footstep: { src: 'assets/audio/footstep.wav', vol: 0.24 },
      closeCall: { src: 'assets/audio/close_call.wav', vol: 0.55 },
      crashGameover: { src: 'assets/audio/crash_gameover.wav', vol: 0.85 },
      uiClick: { src: 'assets/audio/ui_click.wav', vol: 0.48 },
      powerupPickup: { src: 'assets/audio/powerup_pickup.wav', vol: 0.68 },
      yetiRoar: { src: 'assets/audio/yeti_roar.wav', vol: 0.82 },
      snowballThrow: { src: 'assets/audio/snowball_throw.wav', vol: 0.62 },
      megaAvalanche: { src: 'assets/audio/mega_avalanche.wav', vol: 0.78 },
    };

    for (const [key, spec] of Object.entries(sfxSpecs) as [SfxKey, { src: string; vol: number }][]) {
      this.sfx[key] = new Howl({
        src: [spec.src],
        volume: spec.vol,
        preload: true,
      });
    }
  }

  private ensureCaveReverbBus(): void {
    if (this.caveBusReady) return;
    const ctx = Howler.ctx;
    const master = Howler.masterGain;
    if (!ctx || !master) return;

    try {
      // Input bus for footsteps, slides, avalanche roars, and cave crystal chimes
      const input = ctx.createGain();
      input.gain.value = 1.0;

      // 1. Dry direct path
      const dryGain = ctx.createGain();
      dryGain.gain.value = 1.0;
      input.connect(dryGain);
      dryGain.connect(master);

      // 2. Convolver icy-cavern reverb path
      const convolver = ctx.createConvolver();
      convolver.buffer = this.createIcyCaveImpulse(ctx, 2.2, 2.4);
      const reverbFilter = ctx.createBiquadFilter();
      reverbFilter.type = 'bandpass';
      reverbFilter.frequency.value = 1350;
      reverbFilter.Q.value = 0.55;

      const wetReverbGain = ctx.createGain();
      wetReverbGain.gain.value = 0.0;

      input.connect(convolver);
      convolver.connect(reverbFilter);
      reverbFilter.connect(wetReverbGain);
      wetReverbGain.connect(master);

      // 3. Feedback cavern slapback echo path
      const delay = ctx.createDelay(1.0);
      delay.delayTime.value = 0.24;
      const delayFilter = ctx.createBiquadFilter();
      delayFilter.type = 'lowpass';
      delayFilter.frequency.value = 2600;
      const feedback = ctx.createGain();
      feedback.gain.value = 0.36;
      const wetEchoGain = ctx.createGain();
      wetEchoGain.gain.value = 0.0;

      input.connect(delay);
      delay.connect(delayFilter);
      delayFilter.connect(feedback);
      feedback.connect(delay);
      delayFilter.connect(wetEchoGain);
      wetEchoGain.connect(master);

      this.caveInputGain = input;
      this.caveDryGain = dryGain;
      this.caveWetReverbGain = wetReverbGain;
      this.caveWetEchoGain = wetEchoGain;
      this.caveBusReady = true;

      this.loadCaveAudioBuffers(ctx);
    } catch {
      // Gracefully fall back to Howler-only playback if Web Audio nodes fail
    }
  }

  private createIcyCaveImpulse(ctx: AudioContext, durationSec: number, decay: number): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const length = Math.floor(sampleRate * durationSec);
    const impulse = ctx.createBuffer(2, length, sampleRate);

    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      // Early discrete ice-wall reflections
      const taps = ch === 0 ? [0.028, 0.067, 0.118, 0.195] : [0.034, 0.079, 0.132, 0.214];
      for (let t = 0; t < taps.length; t++) {
        const idx = Math.floor(taps[t] * sampleRate);
        if (idx < length) {
          data[idx] += 0.42 * Math.pow(0.74, t);
        }
      }
      // Diffuse decaying cavern tail
      for (let i = 0; i < length; i++) {
        const env = Math.pow(1 - i / length, decay);
        data[i] += (Math.random() * 2 - 1) * env * 0.48;
      }
    }
    return impulse;
  }

  private loadCaveAudioBuffers(ctx: AudioContext): void {
    if (this.caveBuffersLoading) return;
    this.caveBuffersLoading = true;

    const files: Record<CaveBusKey, string> = {
      footstep: 'assets/audio/footstep.wav',
      iceSlide: 'assets/audio/ice_slide.wav',
      avalancheRumble: 'assets/audio/avalanche_rumble.wav',
    };

    for (const [key, url] of Object.entries(files) as [CaveBusKey, string][]) {
      fetch(url)
        .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error('HTTP ' + res.status))))
        .then((buf) => ctx.decodeAudioData(buf))
        .then((decoded) => {
          this.caveBuffers[key] = decoded;
          if (key === 'avalancheRumble' && this.rumblePlaying) {
            this.startWebAudioRumble();
          }
        })
        .catch(() => {
          // Keep Howler fallback if fetch/decode fails
        });
    }
  }

  private startWebAudioRumble(): void {
    if (this.webAudioRumbleSource || !this.caveBusReady || !this.caveInputGain) return;
    const ctx = Howler.ctx;
    const buf = this.caveBuffers.avalancheRumble;
    if (!ctx || !buf) return;

    try {
      // Silence Howler's dry rumble so only the cave-bus-routed Web Audio rumble plays
      if (this.rumble) {
        this.rumble.stop();
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;

      const gain = ctx.createGain();
      gain.gain.value = Math.max(0, Math.min(0.9, this.currentRumbleVol));

      src.connect(gain);
      gain.connect(this.caveInputGain);
      src.start(0);

      this.webAudioRumbleSource = src;
      this.webAudioRumbleGain = gain;
    } catch {
      // Ignore in restricted environments
    }
  }

  public unlock(): void {
    if (this.unlocked) {
      if (!this.isEffectivelyMuted() && Howler.ctx && Howler.ctx.state === 'suspended') {
        void Howler.ctx.resume().catch(() => {});
      }
      return;
    }
    this.unlocked = true;
    try {
      if (!this.isEffectivelyMuted() && Howler.ctx && Howler.ctx.state === 'suspended') {
        void Howler.ctx.resume().catch(() => {});
      }
      this.ensureCaveReverbBus();
      this.ensureWindSynth();
      this.ensureHelicopterSynth();
      this.ensureCarveSynth();
      this.ensureGliderSynth();
      if (Howler.ctx && Howler.masterGain) {
        this.orchestra.init(Howler.ctx, Howler.masterGain);
        this.orchestra.setMuted(this.isEffectivelyMuted());
      }
    } catch {
      // Ignore in headless environments
    }
  }

  public isMuted(): boolean {
    return this.isEffectivelyMuted();
  }

  public getUserMuted(): boolean {
    return this.muted;
  }

  public isYtAudioEnabled(): boolean {
    return this.ytAudioEnabled;
  }

  public setYtAudioEnabled(enabled: boolean): void {
    this.ytAudioEnabled = enabled;
    if (enabled) {
      // Honor YouTube system toggle turning audio back on immediately.
      this.muted = false;
    }
    this.applyMuteState();
  }

  public setHostSuspended(suspended: boolean): void {
    this.hostSuspended = suspended;
    this.applyMuteState();
  }

  public setAdSuspended(suspended: boolean): void {
    this.adSuspended = suspended;
    this.applyMuteState();
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyMuteState();
  }

  public toggleMute(): boolean {
    if (!this.ytAudioEnabled) {
      this.applyMuteState();
      return true;
    }
    this.setMuted(!this.muted);
    if (!this.isEffectivelyMuted()) {
      this.play('uiClick');
    }
    return this.isEffectivelyMuted();
  }

  public dispose(): void {
    this.orchestra.stop();
    try {
      this.webAudioRumbleSource?.stop();
    } catch {
      // Ignore already-stopped source
    }
    this.webAudioRumbleSource = null;
    this.webAudioRumbleGain = null;
    try {
      this.bgm?.stop();
      this.rumble?.stop();
    } catch {
      // Ignore teardown errors
    }
    Howler.mute(true);
  }

  public getCaveReverbWet(): number {
    return this.caveReverbWet;
  }

  public setCaveReverb(caveBlend: number): void {
    const clamped = Math.max(0, Math.min(1, caveBlend));
    this.caveReverbWet = clamped;
    if (!this.caveBusReady || !Howler.ctx) return;

    const now = Howler.ctx.currentTime;
    const dryTarget = 1.0 - clamped * 0.24;
    const reverbTarget = clamped * 0.72;
    const echoTarget = clamped * 0.36;

    this.caveDryGain?.gain.setTargetAtTime(dryTarget, now, 0.08);
    this.caveWetReverbGain?.gain.setTargetAtTime(reverbTarget, now, 0.08);
    this.caveWetEchoGain?.gain.setTargetAtTime(echoTarget, now, 0.08);
  }

  public startRunAudio(): void {
    this.unlock();
    this.ensureCaveReverbBus();
    this.ensureWindSynth();
    this.ensureHelicopterSynth();
    this.ensureCarveSynth();
    this.ensureGliderSynth();
    if (Howler.ctx && Howler.masterGain) {
      this.orchestra.init(Howler.ctx, Howler.masterGain);
      this.orchestra.setMuted(this.isEffectivelyMuted());
      this.orchestra.start();
      // Keep static BGM quiet/stopped so the procedural dynamic orchestral soundtrack leads cleanly
      if (this.bgm && this.bgmPlaying) {
        this.bgm.stop();
        this.bgmPlaying = false;
      }
    } else if (this.bgm && !this.bgmPlaying) {
      this.bgm.volume(0.32);
      this.bgm.play();
      this.bgmPlaying = true;
    }

    if (!this.rumblePlaying) {
      this.rumblePlaying = true;
      this.currentRumbleVol = 0.18;
      if (this.caveBusReady && this.caveBuffers.avalancheRumble) {
        this.startWebAudioRumble();
      } else if (this.rumble) {
        this.rumble.volume(0.18);
        this.rumble.play();
      }
    }
  }

  public updateOrchestra(params: OrchestraParams): void {
    this.orchestra.update(params);
  }

  public getOrchestraIntensity(): number {
    return this.orchestra.getIntensity();
  }

  public getOrchestraLayers(): OrchestraLayerWeights {
    return this.orchestra.getLayerWeights();
  }

  public updateAvalancheRumble(proximity01: number, isPlaying: boolean): void {
    if (!this.rumblePlaying) return;
    const targetVol = isPlaying ? 0.14 + Math.pow(proximity01, 1.35) * 0.72 : 0.04;
    this.currentRumbleVol += (targetVol - this.currentRumbleVol) * 0.12;
    const clampedVol = Math.max(0, Math.min(0.9, this.currentRumbleVol));
    // Slight pitch rise as avalanche looms right behind
    const rate = isPlaying ? 0.88 + proximity01 * 0.28 : 0.85;

    if (this.webAudioRumbleSource && this.webAudioRumbleGain && Howler.ctx) {
      const now = Howler.ctx.currentTime;
      this.webAudioRumbleGain.gain.setTargetAtTime(clampedVol, now, 0.04);
      this.webAudioRumbleSource.playbackRate.setTargetAtTime(rate, now, 0.05);
    } else if (this.rumble) {
      this.rumble.volume(clampedVol);
      this.rumble.rate(rate);
    }
  }

  public onGameOver(): void {
    this.play('crashGameover');
    if (this.bgm && this.bgmPlaying) {
      this.bgm.volume(0.12);
    }
    this.orchestra.update({
      isPlaying: false,
      proximity01: 0,
      avalancheGap: 16,
      megaBlend: 0,
      caveBlend: 0,
      waterfallBlend: 0,
      slowMoFactor: 1,
      inBigAir: false,
    });
  }

  private playThroughCaveBus(key: 'footstep' | 'iceSlide', baseVol: number, pitchJitter: number): boolean {
    if (!this.caveBusReady || !this.caveInputGain || !Howler.ctx) return false;
    const buf = this.caveBuffers[key];
    if (!buf) return false;
    try {
      const ctx = Howler.ctx;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      if (pitchJitter > 0) {
        src.playbackRate.value = 1.0 + (Math.random() * 2 - 1) * pitchJitter;
      }
      const gain = ctx.createGain();
      gain.gain.value = baseVol;
      src.connect(gain);
      gain.connect(this.caveInputGain);
      src.start(0);
      return true;
    } catch {
      return false;
    }
  }

  public play(key: SfxKey, pitchJitter = 0.08): void {
    if (!this.unlocked || this.isEffectivelyMuted()) return;

    // Route footsteps and slides through the Web Audio cave echo reverb bus
    if (key === 'footstep' && this.playThroughCaveBus('footstep', 0.28, pitchJitter)) {
      return;
    }
    if (key === 'iceSlide' && this.playThroughCaveBus('iceSlide', 0.56, pitchJitter)) {
      return;
    }

    const howl = this.sfx[key];
    if (!howl) return;
    const id = howl.play();
    if (pitchJitter > 0) {
      const rate = 1.0 + (Math.random() * 2 - 1) * pitchJitter;
      howl.rate(rate, id);
    }
  }

  public playCrystalPickup(charge01: number): void {
    if (!this.unlocked || this.isEffectivelyMuted()) return;
    this.ensureCaveReverbBus();
    const ctx = Howler.ctx;
    const dest = this.caveInputGain ?? Howler.masterGain;
    if (!ctx || !dest) return;

    try {
      const now = ctx.currentTime;
      const baseFreq = 680 + charge01 * 420;
      const notes = [baseFreq, baseFreq * 1.25, baseFreq * 1.5];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = idx === 2 ? 'triangle' : 'sine';
        const t0 = now + idx * 0.038;
        osc.frequency.setValueAtTime(freq, t0);
        gain.gain.setValueAtTime(0.001, t0);
        gain.gain.exponentialRampToValueAtTime(0.14, t0 + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.28);
        osc.connect(gain);
        gain.connect(dest);
        osc.start(t0);
        osc.stop(t0 + 0.3);
      });
    } catch {
      this.play('closeCall', 0.06);
    }
  }

  public playTurboBoost(): void {
    if (!this.unlocked || this.isEffectivelyMuted()) return;
    this.ensureCaveReverbBus();
    const ctx = Howler.ctx;
    const dest = this.caveInputGain ?? Howler.masterGain;
    if (!ctx || !dest) return;

    try {
      const now = ctx.currentTime;
      // Rising turbine synth sweep
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(140, now);
      osc.frequency.exponentialRampToValueAtTime(720, now + 0.35);
      osc.frequency.exponentialRampToValueAtTime(340, now + 0.85);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1800, now);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.22, now + 0.06);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.9);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(dest);
      osc.start(now);
      osc.stop(now + 0.92);
    } catch {
      this.play('powerupPickup', 0.05);
    }
  }

  public playRampLaunch(): void {
    if (!this.unlocked || this.isEffectivelyMuted()) return;
    this.ensureCaveReverbBus();
    const ctx = Howler.ctx;
    const dest = this.caveInputGain ?? Howler.masterGain;
    if (!ctx || !dest) return;

    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.exponentialRampToValueAtTime(640, now + 0.24);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.18, now + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(now);
      osc.stop(now + 0.3);
    } catch {
      this.play('dodgeWhoosh', 0.05);
    }
  }

  public playTrickSuccess(combo: number): void {
    if (!this.unlocked || this.isEffectivelyMuted()) return;
    this.ensureCaveReverbBus();
    const ctx = Howler.ctx;
    const dest = Howler.masterGain;
    if (!ctx || !dest) return;

    try {
      const now = ctx.currentTime;
      const root = 523.25 * Math.pow(1.12, Math.min(combo - 1, 5));
      const chord = [root, root * 1.25, root * 1.5, root * 2.0];
      chord.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        const t0 = now + i * 0.035;
        osc.frequency.setValueAtTime(freq, t0);
        gain.gain.setValueAtTime(0.001, t0);
        gain.gain.exponentialRampToValueAtTime(0.14, t0 + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.26);
        osc.connect(gain);
        gain.connect(dest);
        osc.start(t0);
        osc.stop(t0 + 0.28);
      });
    } catch {
      this.play('closeCall', 0.05);
    }
  }

  private createNoiseBuffer(ctx: AudioContext, durationSec = 4.0): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const length = Math.floor(sampleRate * durationSec);
    const buffer = ctx.createBuffer(2, length, sampleRate);
    // Warm pink-tinted noise (Paul Kellet's filter) for rich organic alpine blizzard & howling wind
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
        data[i] = Math.max(-1, Math.min(1, pink * 0.78 + white * 0.22));
      }
    }
    return buffer;
  }

  private ensureWindSynth(): void {
    if (this.windReady) return;
    const ctx = Howler.ctx;
    const dest = this.caveInputGain ?? Howler.masterGain;
    if (!ctx || !dest) return;

    try {
      const noiseBuf = this.createNoiseBuffer(ctx, 4.0);
      const windMaster = ctx.createGain();
      windMaster.gain.value = 0.0;
      // Route into caveInputGain so icy caves naturally muffle & echo the mountain draft!
      windMaster.connect(dest);

      // Layer 1: Wide atmospheric blizzard snow-rush (lowpass-filtered noise)
      const blizSrc = ctx.createBufferSource();
      blizSrc.buffer = noiseBuf;
      blizSrc.loop = true;
      const blizFilter = ctx.createBiquadFilter();
      blizFilter.type = 'lowpass';
      blizFilter.frequency.value = 520;
      blizFilter.Q.value = 0.9;
      const blizGain = ctx.createGain();
      blizGain.gain.value = 0.28;
      blizSrc.connect(blizFilter);
      blizFilter.connect(blizGain);
      blizGain.connect(windMaster);
      blizSrc.start(0);

      // Layer 2: Primary high-altitude wind howl (resonant sweeping bandpass)
      const howlSrc1 = ctx.createBufferSource();
      howlSrc1.buffer = noiseBuf;
      howlSrc1.loop = true;
      const howlFilter1 = ctx.createBiquadFilter();
      howlFilter1.type = 'bandpass';
      howlFilter1.frequency.value = 340;
      howlFilter1.Q.value = 9.5;
      const howlGain1 = ctx.createGain();
      howlGain1.gain.value = 0.26;
      howlSrc1.connect(howlFilter1);
      howlFilter1.connect(howlGain1);
      howlGain1.connect(windMaster);
      howlSrc1.start(0, 1.1);

      const lfo1 = ctx.createOscillator();
      lfo1.type = 'sine';
      lfo1.frequency.value = 0.26;
      const lfo1Depth = ctx.createGain();
      lfo1Depth.gain.value = 95;
      lfo1.connect(lfo1Depth);
      lfo1Depth.connect(howlFilter1.frequency);
      lfo1.start(0);

      // Layer 3: Upper gale shriek harmonic (kicks in during turbo boosts & Mega-Avalanche)
      const howlSrc2 = ctx.createBufferSource();
      howlSrc2.buffer = noiseBuf;
      howlSrc2.loop = true;
      const howlFilter2 = ctx.createBiquadFilter();
      howlFilter2.type = 'bandpass';
      howlFilter2.frequency.value = 680;
      howlFilter2.Q.value = 13.5;
      const howlGain2 = ctx.createGain();
      howlGain2.gain.value = 0.0;
      howlSrc2.connect(howlFilter2);
      howlFilter2.connect(howlGain2);
      howlGain2.connect(windMaster);
      howlSrc2.start(0, 2.3);

      const lfo2 = ctx.createOscillator();
      lfo2.type = 'sine';
      lfo2.frequency.value = 0.41;
      const lfo2Depth = ctx.createGain();
      lfo2Depth.gain.value = 140;
      lfo2.connect(lfo2Depth);
      lfo2Depth.connect(howlFilter2.frequency);
      lfo2.start(0);

      this.windMasterGain = windMaster;
      this.blizzardFilter = blizFilter;
      this.blizzardGain = blizGain;
      this.howlFilter1 = howlFilter1;
      this.howlGain1 = howlGain1;
      this.howlLfo1 = lfo1;
      this.howlLfo1Depth = lfo1Depth;
      this.howlFilter2 = howlFilter2;
      this.howlGain2 = howlGain2;
      this.howlLfo2 = lfo2;
      this.windReady = true;
    } catch {
      // Ignore in restricted environments
    }
  }

  public getWindIntensity(): number {
    return this.currentWindIntensity;
  }

  public updateWindAudio(params: WindAudioParams): void {
    const speedClamped = Math.max(0, Math.min(1.6, params.speedNorm));
    const boostClamped = Math.max(0, Math.min(1, params.boostIntensity));
    const proxClamped = Math.max(0, Math.min(1, params.proximity01));
    const megaClamped = Math.max(0, Math.min(1, params.megaBlend));
    const caveClamped = Math.max(0, Math.min(1, params.caveBlend));
    const stormClamped = Math.max(0, Math.min(1, params.weatherStorm01 ?? 0));
    const whiteoutClamped = Math.max(0, Math.min(1, params.weatherWhiteout01 ?? 0));
    const weatherWindBoost = stormClamped * 0.28 + whiteoutClamped * 0.44;
    const slowMo = Math.max(0.25, Math.min(1, params.slowMoFactor ?? 1));

    // Composite normalized wind intensity [0..1]
    const rawIntensity = params.isPlaying
      ? Math.min(
          1,
          0.16 +
            speedClamped * 0.30 +
            boostClamped * 0.32 +
            proxClamped * 0.20 +
            megaClamped * 0.26 +
            weatherWindBoost
        )
      : Math.min(0.65, 0.14 + weatherWindBoost * 0.5);
    this.currentWindIntensity += (rawIntensity - this.currentWindIntensity) * 0.14;

    if (!this.windReady || !Howler.ctx || !this.windMasterGain) return;
    const now = Howler.ctx.currentTime;
    const w = this.currentWindIntensity;

    // Master wind volume (subtle atmospheric breeze on title/gameover, roaring gale at high speed/storm/whiteout)
    const masterTarget = params.isPlaying
      ? (0.12 + w * 0.44 + whiteoutClamped * 0.12) * (1 - caveClamped * 0.26)
      : 0.06 + weatherWindBoost * 0.14;
    this.windMasterGain.gain.setTargetAtTime(masterTarget, now, 0.08);

    // Blizzard lowpass opens sharply with speed/turbo/mega/blizzard, muffles deeply inside icy caves
    const outdoorBlizFreq =
      (480 + w * 1850 + boostClamped * 750 + whiteoutClamped * 680) * (0.65 + slowMo * 0.35);
    const blizFreq = outdoorBlizFreq * (1 - caveClamped * 0.72) + 290 * caveClamped;
    this.blizzardFilter?.frequency.setTargetAtTime(blizFreq, now, 0.08);
    this.blizzardGain?.gain.setTargetAtTime(
      (0.24 + w * 0.44 + stormClamped * 0.14 + whiteoutClamped * 0.22) * (1 - caveClamped * 0.55),
      now,
      0.08
    );

    // Primary howl rises in pitch & resonance with speed, storm, and proximity; becomes hollow & echoing in caves
    const howlFreq1 =
      (280 + w * 460 + boostClamped * 240 + whiteoutClamped * 180) *
      (0.72 + slowMo * 0.28) *
      (1 - caveClamped * 0.22);
    this.howlFilter1?.frequency.setTargetAtTime(howlFreq1, now, 0.09);
    this.howlFilter1?.Q.setTargetAtTime(8.5 + w * 4.5 + caveClamped * 3.5, now, 0.1);
    this.howlGain1?.gain.setTargetAtTime(
      0.2 + w * 0.48 + stormClamped * 0.14 + whiteoutClamped * 0.22 + caveClamped * 0.14,
      now,
      0.08
    );
    this.howlLfo1?.frequency.setTargetAtTime(0.22 + w * 0.38 + whiteoutClamped * 0.24, now, 0.12);
    this.howlLfo1Depth?.gain.setTargetAtTime(75 + w * 115 + whiteoutClamped * 60, now, 0.12);

    // High-altitude gale whistle harmonic surges during Turbo Boosts, Mega-Avalanche, Heavy Storms & Whiteouts
    const highGale = Math.max(
      boostClamped,
      megaClamped * 0.85,
      stormClamped * 0.58,
      whiteoutClamped * 0.95,
      Math.max(0, w - 0.52) * 1.6
    );
    const howlFreq2 = (640 + w * 680 + boostClamped * 360 + whiteoutClamped * 260) * (0.72 + slowMo * 0.28);
    this.howlFilter2?.frequency.setTargetAtTime(howlFreq2, now, 0.09);
    this.howlGain2?.gain.setTargetAtTime(highGale * 0.36 * (1 - caveClamped * 0.65), now, 0.08);
    this.howlLfo2?.frequency.setTargetAtTime(0.35 + w * 0.52 + whiteoutClamped * 0.28, now, 0.12);
  }

  private ensureHelicopterSynth(): void {
    if (this.heliReady) return;
    const ctx = Howler.ctx;
    const master = Howler.masterGain;
    if (!ctx || !master) return;

    try {
      const noiseBuf = this.createNoiseBuffer(ctx, 2.5);
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      src.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 210;
      filter.Q.value = 1.6;

      // Amplitude modulation at ~15 Hz simulates rhythmic twin-turbine helicopter rotor blades!
      const chopperAmp = ctx.createGain();
      chopperAmp.gain.value = 0.55;
      const bladeLfo = ctx.createOscillator();
      bladeLfo.type = 'sine';
      bladeLfo.frequency.value = 14.5;
      const bladeDepth = ctx.createGain();
      bladeDepth.gain.value = 0.44;
      bladeLfo.connect(bladeDepth);
      bladeDepth.connect(chopperAmp.gain);
      bladeLfo.start(0);

      const heliGain = ctx.createGain();
      heliGain.gain.value = 0.0;

      src.connect(filter);
      filter.connect(chopperAmp);
      chopperAmp.connect(heliGain);
      heliGain.connect(master);
      src.start(0);

      this.heliFilter = filter;
      this.heliBladeLfo = bladeLfo;
      this.heliGain = heliGain;
      this.heliReady = true;
    } catch {
      // Ignore in restricted environments
    }
  }

  public updateHelicopterRotor(proximity01: number, active: boolean, slowMoFactor = 1.0): void {
    if (!this.heliReady || !Howler.ctx || !this.heliGain) return;
    const now = Howler.ctx.currentTime;
    const prox = Math.max(0, Math.min(1, proximity01));
    const targetGain = active ? prox * 0.52 : 0.0;
    this.heliGain.gain.setTargetAtTime(targetGain, now, 0.07);
    const bladeHz = (13.5 + prox * 3.8) * (0.45 + slowMoFactor * 0.55);
    this.heliBladeLfo?.frequency.setTargetAtTime(bladeHz, now, 0.06);
    this.heliFilter?.frequency.setTargetAtTime(160 + prox * 150, now, 0.08);
  }

  public playGrappleFire(): void {
    if (!this.unlocked || this.isEffectivelyMuted()) return;
    const ctx = Howler.ctx;
    const dest = Howler.masterGain;
    if (!ctx || !dest) return;

    try {
      const now = ctx.currentTime;
      // 1. Metallic grappling hook launch zip
      const zipOsc = ctx.createOscillator();
      const zipGain = ctx.createGain();
      zipOsc.type = 'sawtooth';
      zipOsc.frequency.setValueAtTime(320, now);
      zipOsc.frequency.exponentialRampToValueAtTime(1480, now + 0.16);
      zipOsc.frequency.exponentialRampToValueAtTime(920, now + 0.34);
      zipGain.gain.setValueAtTime(0.001, now);
      zipGain.gain.exponentialRampToValueAtTime(0.22, now + 0.02);
      zipGain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1200, now);
      filter.Q.value = 2.0;

      zipOsc.connect(filter);
      filter.connect(zipGain);
      zipGain.connect(dest);
      zipOsc.start(now);
      zipOsc.stop(now + 0.38);

      // 2. Crisp metallic skid latch clank
      const clank = ctx.createOscillator();
      const clankGain = ctx.createGain();
      clank.type = 'triangle';
      const tClank = now + 0.16;
      clank.frequency.setValueAtTime(1850, tClank);
      clank.frequency.exponentialRampToValueAtTime(520, tClank + 0.12);
      clankGain.gain.setValueAtTime(0.001, tClank);
      clankGain.gain.exponentialRampToValueAtTime(0.26, tClank + 0.01);
      clankGain.gain.exponentialRampToValueAtTime(0.001, tClank + 0.18);
      clank.connect(clankGain);
      clankGain.connect(dest);
      clank.start(tClank);
      clank.stop(tClank + 0.2);
    } catch {
      this.play('powerupPickup', 0.04);
    }
  }

  public playEscapeVictory(): void {
    if (!this.unlocked || this.isEffectivelyMuted()) return;
    const ctx = Howler.ctx;
    const dest = Howler.masterGain;
    if (!ctx || !dest) return;

    try {
      const now = ctx.currentTime;
      // Triumphant alpine brass/synth fanfare chord progression
      const notes = [392.0, 493.88, 587.33, 783.99, 987.77]; // G4, B4, D5, G5, B5
      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = i >= 3 ? 'triangle' : 'sawtooth';
        const lpf = ctx.createBiquadFilter();
        lpf.type = 'lowpass';
        lpf.frequency.value = 2400;

        const t0 = now + i * 0.09;
        osc.frequency.setValueAtTime(freq, t0);
        gain.gain.setValueAtTime(0.001, t0);
        gain.gain.exponentialRampToValueAtTime(0.16, t0 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0008, t0 + 1.15);

        osc.connect(lpf);
        lpf.connect(gain);
        gain.connect(dest);
        osc.start(t0);
        osc.stop(t0 + 1.2);
      });
    } catch {
      this.play('closeCall', 0.04);
    }
  }

  private getOrCreateCrackleBuffer(ctx: AudioContext): AudioBuffer {
    if (this.crackleBuffer && this.crackleBuffer.sampleRate === ctx.sampleRate) {
      return this.crackleBuffer;
    }
    const sampleRate = ctx.sampleRate;
    const length = Math.floor(sampleRate * 1.6);
    const buffer = ctx.createBuffer(2, length, sampleRate);
    // Crisp high-frequency snow-crust noise with micro ice-crystal crackle impulses
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let prev = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        // Differentiate slightly for extra crystalline crispness
        const crisp = (white - prev * 0.65) * 0.55;
        prev = white;
        // Sparse frozen crust snap spikes
        const spike = Math.random() > 0.992 ? (Math.random() * 2 - 1) * 1.45 : 0;
        data[i] = Math.max(-1, Math.min(1, crisp + spike));
      }
    }
    this.crackleBuffer = buffer;
    return buffer;
  }

  /**
   * Crisp procedural snow-cracking footstep synthesized via Web Audio API.
   * Dynamically shifts pitch, filter brightness, and crunch crispness based on
   * runner speed and slope incline (steeper slopes + higher speeds = crisper, higher pitch).
   */
  public playSnowFootstep(speedNorm: number, slopeIncline01: number, onIceBoost = false): void {
    if (!this.unlocked || this.isEffectivelyMuted()) return;
    this.ensureCaveReverbBus();
    const ctx = Howler.ctx;
    const dest = this.caveInputGain ?? Howler.masterGain;
    if (!ctx || !dest) {
      this.play('footstep', 0.14);
      return;
    }

    try {
      const now = ctx.currentTime;
      const spd = Math.max(0, Math.min(1.6, speedNorm));
      const inc = Math.max(0, Math.min(1, slopeIncline01));
      const pitchShift = 0.84 + spd * 0.42 + inc * 0.36 + (onIceBoost ? 0.2 : 0);
      const jitter = 0.94 + Math.random() * 0.12;
      const rate = pitchShift * jitter;
      const intensity = 0.72 + spd * 0.24 + inc * 0.24;
      const crackleBuf = this.getOrCreateCrackleBuffer(ctx);
      const offset = Math.random() * Math.max(0.1, crackleBuf.duration - 0.14);

      // Layer 1: Crisp frozen snow-crust crackle (high-frequency crystalline snap)
      const crackSrc = ctx.createBufferSource();
      crackSrc.buffer = crackleBuf;
      crackSrc.playbackRate.value = rate * 1.18;
      const crackHp = ctx.createBiquadFilter();
      crackHp.type = 'bandpass';
      crackHp.frequency.setValueAtTime(Math.min(7200, (onIceBoost ? 3500 : 2400) * rate), now);
      crackHp.Q.value = (onIceBoost ? 2.6 : 1.65) + inc * 0.65;
      const crackGain = ctx.createGain();
      crackGain.gain.setValueAtTime(0.001, now);
      crackGain.gain.exponentialRampToValueAtTime(0.19 * intensity, now + 0.007);
      crackGain.gain.exponentialRampToValueAtTime(0.001, now + (onIceBoost ? 0.046 : 0.064));
      crackSrc.connect(crackHp);
      crackHp.connect(crackGain);
      crackGain.connect(dest);
      crackSrc.start(now, offset, 0.08);

      // Layer 1b: Micro frozen-crust fracture snap (scales crisply with slope steepness & speed)
      const snapSrc = ctx.createBufferSource();
      snapSrc.buffer = crackleBuf;
      snapSrc.playbackRate.value = rate * 1.38;
      const snapBp = ctx.createBiquadFilter();
      snapBp.type = 'bandpass';
      snapBp.frequency.setValueAtTime(Math.min(7800, (3600 + spd * 1100 + inc * 1200) * jitter), now);
      snapBp.Q.value = 3.2 + inc * 1.2;
      const snapGain = ctx.createGain();
      snapGain.gain.setValueAtTime(0.001, now);
      snapGain.gain.exponentialRampToValueAtTime(0.12 * intensity, now + 0.004);
      snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.024);
      snapSrc.connect(snapBp);
      snapBp.connect(snapGain);
      snapGain.connect(dest);
      snapSrc.start(now, (offset + 0.19) % (crackleBuf.duration - 0.14), 0.032);

      // Layer 2: Packed alpine snow crunch body (double-envelope heel + toe crunch)
      const crunchSrc = ctx.createBufferSource();
      crunchSrc.buffer = crackleBuf;
      crunchSrc.playbackRate.value = rate * 0.92;
      const crunchBp = ctx.createBiquadFilter();
      crunchBp.type = 'bandpass';
      crunchBp.frequency.setValueAtTime((820 + spd * 420 + inc * 460) * jitter, now);
      crunchBp.Q.value = 1.25 + inc * 0.7;
      const crunchGain = ctx.createGain();
      crunchGain.gain.setValueAtTime(0.001, now);
      crunchGain.gain.exponentialRampToValueAtTime(0.14 * intensity, now + 0.012);
      crunchGain.gain.exponentialRampToValueAtTime(0.06 * intensity, now + 0.032);
      crunchGain.gain.exponentialRampToValueAtTime(0.11 * intensity, now + 0.046);
      crunchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
      crunchSrc.connect(crunchBp);
      crunchBp.connect(crunchGain);
      crunchGain.connect(dest);
      crunchSrc.start(now, (offset + 0.35) % (crackleBuf.duration - 0.14), 0.11);

      // Layer 3: Grounded boot impact thud
      const thudOsc = ctx.createOscillator();
      const thudGain = ctx.createGain();
      thudOsc.type = 'triangle';
      const thudFreq = (106 + spd * 38 + inc * 32) * jitter;
      thudOsc.frequency.setValueAtTime(thudFreq, now);
      thudOsc.frequency.exponentialRampToValueAtTime(48, now + 0.042);
      thudGain.gain.setValueAtTime(0.001, now);
      thudGain.gain.exponentialRampToValueAtTime(0.11 * intensity, now + 0.005);
      thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.048);
      thudOsc.connect(thudGain);
      thudGain.connect(dest);
      thudOsc.start(now);
      thudOsc.stop(now + 0.052);
    } catch {
      this.play('footstep', 0.14);
    }
  }

  /**
   * Sharp one-shot snowboard / ice-edge carve burst triggered on hard lateral carves,
   * shifting pitch and sharpness dynamically with speed and slope incline.
   */
  public playCarveEdgeBurst(speedNorm: number, slopeIncline01: number, isSnowboard: boolean): void {
    if (!this.unlocked || this.isEffectivelyMuted()) return;
    this.ensureCaveReverbBus();
    const ctx = Howler.ctx;
    const dest = this.caveInputGain ?? Howler.masterGain;
    if (!ctx || !dest) return;

    try {
      const now = ctx.currentTime;
      const spd = Math.max(0, Math.min(1.6, speedNorm));
      const inc = Math.max(0, Math.min(1, slopeIncline01));
      const pitchFactor = 0.85 + spd * 0.45 + inc * 0.4;
      const crackleBuf = this.getOrCreateCrackleBuffer(ctx);
      const offset = Math.random() * Math.max(0.1, crackleBuf.duration - 0.28);

      const src = ctx.createBufferSource();
      src.buffer = crackleBuf;
      src.playbackRate.value = pitchFactor;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      const startFreq = Math.min(5400, (isSnowboard ? 1650 : 2100) * pitchFactor);
      bp.frequency.setValueAtTime(startFreq, now);
      bp.frequency.exponentialRampToValueAtTime(Math.min(7600, startFreq * 1.48), now + 0.09);
      bp.frequency.exponentialRampToValueAtTime(startFreq * 0.78, now + 0.22);
      bp.Q.value = (isSnowboard ? 2.6 : 3.2) + inc * 0.85;

      const gain = ctx.createGain();
      const peak = (isSnowboard ? 0.22 : 0.16) * (0.75 + spd * 0.25 + inc * 0.2);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(peak, now + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

      src.connect(bp);
      bp.connect(gain);
      gain.connect(dest);
      src.start(now, offset, 0.26);
    } catch {
      // Fallback silently
    }
  }

  private ensureCarveSynth(): void {
    if (this.carveReady) return;
    const ctx = Howler.ctx;
    const dest = this.caveInputGain ?? Howler.masterGain;
    if (!ctx || !dest) return;

    try {
      const crackleBuf = this.getOrCreateCrackleBuffer(ctx);
      const master = ctx.createGain();
      master.gain.value = 0.0;
      master.connect(dest);

      // Layer A: Razor snowboard / skate edge snow-scrape (resonant sweeping bandpass)
      const edgeSrc = ctx.createBufferSource();
      edgeSrc.buffer = crackleBuf;
      edgeSrc.loop = true;
      const edgeFilter = ctx.createBiquadFilter();
      edgeFilter.type = 'bandpass';
      edgeFilter.frequency.value = 1800;
      edgeFilter.Q.value = 2.8;
      const edgeGain = ctx.createGain();
      edgeGain.gain.value = 0.0;
      edgeSrc.connect(edgeFilter);
      edgeFilter.connect(edgeGain);
      edgeGain.connect(master);
      edgeSrc.start(0);

      // Layer B: High-frequency crystalline ice-scrape hiss (blue ice slide & steep carves)
      const iceSrc = ctx.createBufferSource();
      iceSrc.buffer = crackleBuf;
      iceSrc.loop = true;
      const iceFilter = ctx.createBiquadFilter();
      iceFilter.type = 'highpass';
      iceFilter.frequency.value = 3200;
      iceFilter.Q.value = 1.6;
      const iceGain = ctx.createGain();
      iceGain.gain.value = 0.0;
      iceSrc.connect(iceFilter);
      iceFilter.connect(iceGain);
      iceGain.connect(master);
      iceSrc.start(0, 0.45);

      // Layer C: Packed snow-carve body resonance
      const bodySrc = ctx.createBufferSource();
      bodySrc.buffer = crackleBuf;
      bodySrc.loop = true;
      const bodyFilter = ctx.createBiquadFilter();
      bodyFilter.type = 'bandpass';
      bodyFilter.frequency.value = 520;
      bodyFilter.Q.value = 1.4;
      const bodyGain = ctx.createGain();
      bodyGain.gain.value = 0.0;
      bodySrc.connect(bodyFilter);
      bodyFilter.connect(bodyGain);
      bodyGain.connect(master);
      bodySrc.start(0, 0.9);

      this.carveMasterGain = master;
      this.carveEdgeSrc = edgeSrc;
      this.carveEdgeFilter = edgeFilter;
      this.carveEdgeGain = edgeGain;
      this.carveIceSrc = iceSrc;
      this.carveIceFilter = iceFilter;
      this.carveIceGain = iceGain;
      this.carveBodySrc = bodySrc;
      this.carveBodyFilter = bodyFilter;
      this.carveBodyGain = bodyGain;
      this.carveReady = true;
    } catch {
      // Ignore in restricted environments
    }
  }

  /**
   * Continuously modulates snowboard carving, skating, and ice-sliding scrape audio
   * (both playbackRate pitch and filter resonance) based on runner speed, slope incline, and lateral carving angle.
   */
  public updateCarveAudio(params: CarveAudioParams): void {
    if (!this.carveReady || !Howler.ctx || !this.carveMasterGain) return;
    const now = Howler.ctx.currentTime;
    const active =
      params.isPlaying &&
      params.isGrounded &&
      (params.isSnowboarding || params.isSliding || params.isSkating || params.isIceSlideBoost);

    if (!active) {
      this.carveMasterGain.gain.setTargetAtTime(0.0, now, 0.04);
      return;
    }

    const spd = Math.max(0, Math.min(1.6, params.speedNorm));
    const inc = Math.max(0, Math.min(1, params.slopeIncline01));
    const carve = Math.max(0, Math.min(1, params.lateralCarve01));
    const pitchScale = 0.80 + spd * 0.50 + inc * 0.44 + carve * 0.16;

    // Dynamically shift playbackRate of all 3 carving grain layers with speed & incline!
    const clampedRate = Math.max(0.65, Math.min(2.2, pitchScale));
    this.carveEdgeSrc?.playbackRate.setTargetAtTime(clampedRate, now, 0.04);
    this.carveIceSrc?.playbackRate.setTargetAtTime(Math.min(2.4, clampedRate * 1.12), now, 0.04);
    this.carveBodySrc?.playbackRate.setTargetAtTime(Math.max(0.7, clampedRate * 0.9), now, 0.04);

    const baseMaster =
      (params.isSnowboarding ? 0.24 : params.isIceSlideBoost ? 0.26 : params.isSliding ? 0.20 : 0.16) *
      (0.65 + spd * 0.3 + inc * 0.25 + carve * 0.45);
    this.carveMasterGain.gain.setTargetAtTime(Math.min(0.42, baseMaster), now, 0.04);

    // Edge scrape rises sharply in pitch & resonance with speed, incline, and hard carving
    const edgeFreq = (1350 + carve * 1250 + (params.isIceSlideBoost ? 650 : 0)) * pitchScale;
    this.carveEdgeFilter?.frequency.setTargetAtTime(Math.min(6800, edgeFreq), now, 0.045);
    this.carveEdgeFilter?.Q.setTargetAtTime(2.2 + carve * 2.8 + inc * 1.4, now, 0.05);
    this.carveEdgeGain?.gain.setTargetAtTime(0.45 + carve * 0.55, now, 0.04);

    // Crystalline high-frequency ice bite
    const iceFreq = (2800 + spd * 1150 + inc * 1150) * (params.isIceSlideBoost ? 1.15 : 1.0);
    this.carveIceFilter?.frequency.setTargetAtTime(Math.min(7600, iceFreq), now, 0.05);
    const iceAmt = params.isIceSlideBoost
      ? 0.85
      : params.isSkating
        ? 0.55 + carve * 0.35
        : params.isSnowboarding
          ? 0.28 + carve * 0.48
          : 0.22 + carve * 0.3;
    this.carveIceGain?.gain.setTargetAtTime(iceAmt, now, 0.045);

    // Packed snow body
    const bodyFreq = (380 + spd * 230 + inc * 190) * (1 + carve * 0.25);
    this.carveBodyFilter?.frequency.setTargetAtTime(bodyFreq, now, 0.05);
    this.carveBodyGain?.gain.setTargetAtTime(
      params.isIceSlideBoost ? 0.22 : 0.42 + carve * 0.32,
      now,
      0.045
    );
  }

  /**
   * Punchy Rescue Flare Gun launch pop + sizzling magnesium rocket hiss.
   */
  public playFlareFire(): void {
    if (!this.unlocked || this.isEffectivelyMuted()) return;
    this.ensureCaveReverbBus();
    const ctx = Howler.ctx;
    const dest = this.caveInputGain ?? Howler.masterGain;
    if (!ctx || !dest) {
      this.play('dodgeWhoosh', 0.08);
      return;
    }

    try {
      const now = ctx.currentTime;
      // 1. Hollow flare-pistol breech pop
      const popOsc = ctx.createOscillator();
      const popGain = ctx.createGain();
      popOsc.type = 'triangle';
      popOsc.frequency.setValueAtTime(210, now);
      popOsc.frequency.exponentialRampToValueAtTime(58, now + 0.11);
      popGain.gain.setValueAtTime(0.001, now);
      popGain.gain.exponentialRampToValueAtTime(0.32, now + 0.008);
      popGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      popOsc.connect(popGain);
      popGain.connect(dest);
      popOsc.start(now);
      popOsc.stop(now + 0.15);

      // 2. Sizzling magnesium flare propulsion hiss
      const crackleBuf = this.getOrCreateCrackleBuffer(ctx);
      const hissSrc = ctx.createBufferSource();
      hissSrc.buffer = crackleBuf;
      hissSrc.playbackRate.value = 1.25;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1100, now);
      bp.frequency.exponentialRampToValueAtTime(3800, now + 0.32);
      bp.Q.value = 1.8;
      const hissGain = ctx.createGain();
      hissGain.gain.setValueAtTime(0.001, now);
      hissGain.gain.exponentialRampToValueAtTime(0.24, now + 0.025);
      hissGain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
      hissSrc.connect(bp);
      bp.connect(hissGain);
      hissGain.connect(dest);
      hissSrc.start(now, 0.1, 0.44);
    } catch {
      this.play('dodgeWhoosh', 0.08);
    }
  }

  /**
   * Dramatic fiery-ice explosion when a Rescue Flare blasts a boulder or obstacle.
   */
  public playFlareExplosion(): void {
    if (!this.unlocked || this.isEffectivelyMuted()) return;
    this.ensureCaveReverbBus();
    const ctx = Howler.ctx;
    const dest = this.caveInputGain ?? Howler.masterGain;
    if (!ctx || !dest) {
      this.play('boulderImpact', 0.08);
      return;
    }

    try {
      const now = ctx.currentTime;
      // 1. Sub-bass concussion thump
      const boomOsc = ctx.createOscillator();
      const boomGain = ctx.createGain();
      boomOsc.type = 'sine';
      boomOsc.frequency.setValueAtTime(135, now);
      boomOsc.frequency.exponentialRampToValueAtTime(32, now + 0.34);
      boomGain.gain.setValueAtTime(0.001, now);
      boomGain.gain.exponentialRampToValueAtTime(0.42, now + 0.012);
      boomGain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      boomOsc.connect(boomGain);
      boomGain.connect(dest);
      boomOsc.start(now);
      boomOsc.stop(now + 0.4);

      // 2. Fiery blast shockwave noise
      const crackleBuf = this.getOrCreateCrackleBuffer(ctx);
      const blastSrc = ctx.createBufferSource();
      blastSrc.buffer = crackleBuf;
      blastSrc.playbackRate.value = 0.72;
      const lpf = ctx.createBiquadFilter();
      lpf.type = 'lowpass';
      lpf.frequency.setValueAtTime(2800, now);
      lpf.frequency.exponentialRampToValueAtTime(280, now + 0.42);
      const blastGain = ctx.createGain();
      blastGain.gain.setValueAtTime(0.001, now);
      blastGain.gain.exponentialRampToValueAtTime(0.32, now + 0.015);
      blastGain.gain.exponentialRampToValueAtTime(0.001, now + 0.46);
      blastSrc.connect(lpf);
      lpf.connect(blastGain);
      blastGain.connect(dest);
      blastSrc.start(now, 0.25, 0.48);

      // 3. Crystalline shattered-ice shimmer chime burst
      const shards = [2450, 3280, 4420];
      shards.forEach((f, idx) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        const t0 = now + 0.02 + idx * 0.024;
        osc.frequency.setValueAtTime(f, t0);
        osc.frequency.exponentialRampToValueAtTime(f * 0.72, t0 + 0.16);
        g.gain.setValueAtTime(0.001, t0);
        g.gain.exponentialRampToValueAtTime(0.09, t0 + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.18);
        osc.connect(g);
        g.connect(dest);
        osc.start(t0);
        osc.stop(t0 + 0.2);
      });
    } catch {
      this.play('boulderImpact', 0.08);
    }
  }

  /**
   * Shimmering crystalline turbo whoosh & harmonic ice-chime when hitting a blue ice slide patch.
   */
  public playIceSlideBoost(): void {
    if (!this.unlocked || this.isEffectivelyMuted()) return;
    this.ensureCaveReverbBus();
    const ctx = Howler.ctx;
    const dest = this.caveInputGain ?? Howler.masterGain;
    if (!ctx || !dest) {
      this.play('iceSlide', 0.06);
      return;
    }

    try {
      const now = ctx.currentTime;
      // 1. Bright glacial chord shimmer (A5 -> C#6 -> E6 -> A6)
      const freqs = [880, 1108.7, 1318.5, 1760];
      freqs.forEach((f, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = idx % 2 === 0 ? 'sine' : 'triangle';
        const t0 = now + idx * 0.028;
        osc.frequency.setValueAtTime(f, t0);
        osc.frequency.exponentialRampToValueAtTime(f * 1.12, t0 + 0.26);
        gain.gain.setValueAtTime(0.001, t0);
        gain.gain.exponentialRampToValueAtTime(0.11, t0 + 0.014);
        gain.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.32);
        osc.connect(gain);
        gain.connect(dest);
        osc.start(t0);
        osc.stop(t0 + 0.34);
      });

      // 2. Crisp rising icy air-slip sweep
      const crackleBuf = this.getOrCreateCrackleBuffer(ctx);
      const src = ctx.createBufferSource();
      src.buffer = crackleBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1400, now);
      bp.frequency.exponentialRampToValueAtTime(4800, now + 0.28);
      bp.Q.value = 3.2;
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.exponentialRampToValueAtTime(0.22, now + 0.03);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      src.connect(bp);
      bp.connect(nGain);
      nGain.connect(dest);
      src.start(now, 0, 0.42);
    } catch {
      this.play('iceSlide', 0.06);
    }
  }

  private ensureGliderSynth(): void {
    if (this.gliderReady) return;
    const ctx = Howler.ctx;
    const dest = Howler.masterGain;
    if (!ctx || !dest) return;

    try {
      const noiseBuf = this.createNoiseBuffer(ctx, 3.0);
      const master = ctx.createGain();
      master.gain.value = 0.0;
      master.connect(dest);

      // Smooth high-altitude soaring airflow rush
      const airSrc = ctx.createBufferSource();
      airSrc.buffer = noiseBuf;
      airSrc.loop = true;
      const airFilter = ctx.createBiquadFilter();
      airFilter.type = 'bandpass';
      airFilter.frequency.value = 620;
      airFilter.Q.value = 1.6;
      const airGain = ctx.createGain();
      airGain.gain.value = 0.55;
      airSrc.connect(airFilter);
      airFilter.connect(airGain);
      airGain.connect(master);
      airSrc.start(0);

      // Subtle taut delta-wing sail hum
      const sailSrc = ctx.createBufferSource();
      sailSrc.buffer = noiseBuf;
      sailSrc.loop = true;
      const sailFilter = ctx.createBiquadFilter();
      sailFilter.type = 'bandpass';
      sailFilter.frequency.value = 1180;
      sailFilter.Q.value = 6.5;
      const sailGain = ctx.createGain();
      sailGain.gain.value = 0.22;
      sailSrc.connect(sailFilter);
      sailFilter.connect(sailGain);
      sailGain.connect(master);
      sailSrc.start(0, 1.2);

      this.gliderMasterGain = master;
      this.gliderAirFilter = airFilter;
      this.gliderSailFilter = sailFilter;
      this.gliderReady = true;
    } catch {
      // Ignore in restricted environments
    }
  }

  /**
   * Subtle airy wind-rush sound while soaring on the Hang Glider,
   * gently shifting frequency as the mountaineer banks left/right.
   */
  public updateGliderAudio(params: GliderAudioParams): void {
    if (!this.gliderReady || !Howler.ctx || !this.gliderMasterGain) return;
    const now = Howler.ctx.currentTime;
    if (!params.isGliding) {
      this.gliderMasterGain.gain.setTargetAtTime(0.0, now, 0.12);
      return;
    }
    const spd = Math.max(0, Math.min(1.5, params.speedNorm));
    const bank = Math.max(0, Math.min(1, params.bank01));
    const alt = Math.max(0, Math.min(1, params.altitude01));

    const targetGain = 0.16 + alt * 0.14 + bank * 0.08 + spd * 0.05;
    this.gliderMasterGain.gain.setTargetAtTime(targetGain, now, 0.08);
    this.gliderAirFilter?.frequency.setTargetAtTime(520 + spd * 340 + bank * 260, now, 0.09);
    this.gliderSailFilter?.frequency.setTargetAtTime(980 + spd * 420 + bank * 380, now, 0.09);
  }

  /**
   * Crisp aerodynamic wing-deploy snap + uplifting soaring chime.
   */
  public playGliderDeploy(): void {
    if (!this.unlocked || this.isEffectivelyMuted()) return;
    const ctx = Howler.ctx;
    const dest = Howler.masterGain;
    if (!ctx || !dest) {
      this.play('powerupPickup', 0.05);
      return;
    }

    try {
      const now = ctx.currentTime;
      // 1. Taut canopy snap + lift whoosh
      const noiseBuf = this.createNoiseBuffer(ctx, 1.0);
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(320, now);
      bp.frequency.exponentialRampToValueAtTime(1650, now + 0.34);
      bp.Q.value = 1.8;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.28, now + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      src.connect(bp);
      bp.connect(gain);
      gain.connect(dest);
      src.start(now, 0, 0.48);

      // 2. Uplifting soaring fifth arpeggio
      const notes = [440, 659.25, 880, 1318.5];
      notes.forEach((f, i) => {
        const osc = ctx.createOscillator();
        const oGain = ctx.createGain();
        osc.type = 'triangle';
        const t0 = now + i * 0.045;
        osc.frequency.setValueAtTime(f, t0);
        oGain.gain.setValueAtTime(0.001, t0);
        oGain.gain.exponentialRampToValueAtTime(0.13, t0 + 0.02);
        oGain.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.42);
        osc.connect(oGain);
        oGain.connect(dest);
        osc.start(t0);
        osc.stop(t0 + 0.45);
      });
    } catch {
      this.play('powerupPickup', 0.05);
    }
  }

  /**
   * Sharp crystalline fracture crack telegraphing an overhead falling icicle.
   */
  public playIcicleCrack(): void {
    if (!this.unlocked || this.isEffectivelyMuted()) return;
    this.ensureCaveReverbBus();
    const ctx = Howler.ctx;
    const dest = this.caveInputGain ?? Howler.masterGain;
    if (!ctx || !dest) return;

    try {
      const now = ctx.currentTime;
      const crackleBuf = this.getOrCreateCrackleBuffer(ctx);

      // 1. Crisp high-frequency ice-fracture snap
      const snapSrc = ctx.createBufferSource();
      snapSrc.buffer = crackleBuf;
      snapSrc.playbackRate.value = 1.65;
      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime(4200, now);
      hp.Q.value = 3.6;
      const snapGain = ctx.createGain();
      snapGain.gain.setValueAtTime(0.001, now);
      snapGain.gain.exponentialRampToValueAtTime(0.28, now + 0.005);
      snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
      snapSrc.connect(hp);
      hp.connect(snapGain);
      snapGain.connect(dest);
      snapSrc.start(now, Math.random() * 0.5, 0.1);

      // 2. Piercing glassy ice-ring ping
      const ping = ctx.createOscillator();
      const pingGain = ctx.createGain();
      ping.type = 'triangle';
      ping.frequency.setValueAtTime(3150 + Math.random() * 450, now);
      ping.frequency.exponentialRampToValueAtTime(1920, now + 0.11);
      pingGain.gain.setValueAtTime(0.001, now);
      pingGain.gain.exponentialRampToValueAtTime(0.11, now + 0.006);
      pingGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.13);
      ping.connect(pingGain);
      pingGain.connect(dest);
      ping.start(now);
      ping.stop(now + 0.14);
    } catch {
      // Ignore silently
    }
  }

  /**
   * Glassy crystalline shatter when a falling icicle slams into the frozen slope.
   */
  public playIcicleShatter(): void {
    if (!this.unlocked || this.isEffectivelyMuted()) return;
    this.ensureCaveReverbBus();
    const ctx = Howler.ctx;
    const dest = this.caveInputGain ?? Howler.masterGain;
    if (!ctx || !dest) {
      this.play('boulderImpact', 0.12);
      return;
    }

    try {
      const now = ctx.currentTime;
      const crackleBuf = this.getOrCreateCrackleBuffer(ctx);

      // 1. Shattering ice burst noise
      const src = ctx.createBufferSource();
      src.buffer = crackleBuf;
      src.playbackRate.value = 1.35;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(3400, now);
      bp.frequency.exponentialRampToValueAtTime(1600, now + 0.24);
      bp.Q.value = 1.5;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.32, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      src.connect(bp);
      bp.connect(gain);
      gain.connect(dest);
      src.start(now, Math.random() * 0.4, 0.3);

      // 2. Cascading crystal shard chimes
      const freqs = [2640, 3520, 4690, 5280];
      freqs.forEach((f, idx) => {
        const osc = ctx.createOscillator();
        const oGain = ctx.createGain();
        osc.type = 'sine';
        const t0 = now + idx * 0.018;
        osc.frequency.setValueAtTime(f * (0.94 + Math.random() * 0.12), t0);
        osc.frequency.exponentialRampToValueAtTime(f * 0.68, t0 + 0.14);
        oGain.gain.setValueAtTime(0.001, t0);
        oGain.gain.exponentialRampToValueAtTime(0.085, t0 + 0.006);
        oGain.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.16);
        osc.connect(oGain);
        oGain.connect(dest);
        osc.start(t0);
        osc.stop(t0 + 0.18);
      });
    } catch {
      this.play('boulderImpact', 0.12);
    }
  }

  /**
   * Dramatic sweeping alpine wind-rush whoosh when launching high over a chasm or boulder field.
   */
  public playBigAirWindRush(): void {
    if (!this.unlocked || this.isEffectivelyMuted()) return;
    const ctx = Howler.ctx;
    const dest = Howler.masterGain;
    if (!ctx || !dest) {
      this.play('dodgeWhoosh', 0.06);
      return;
    }

    try {
      const now = ctx.currentTime;
      const noiseBuf = this.createNoiseBuffer(ctx, 1.5);
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(280, now);
      bp.frequency.exponentialRampToValueAtTime(1450, now + 0.42);
      bp.frequency.exponentialRampToValueAtTime(520, now + 1.15);
      bp.Q.value = 1.6;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.30, now + 0.16);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 1.25);

      src.connect(bp);
      bp.connect(gain);
      gain.connect(dest);
      src.start(now, 0, 1.3);
    } catch {
      this.play('dodgeWhoosh', 0.06);
    }
  }

  /**
   * Heavy powder snow-burst impact thump on landing from a massive chasm/boulder-field ramp jump.
   */
  public playBigAirLanding(): void {
    if (!this.unlocked || this.isEffectivelyMuted()) return;
    this.ensureCaveReverbBus();
    const ctx = Howler.ctx;
    const dest = this.caveInputGain ?? Howler.masterGain;
    if (!ctx || !dest) return;

    try {
      const now = ctx.currentTime;
      // 1. Deep snow-pack landing thud
      const thud = ctx.createOscillator();
      const thudGain = ctx.createGain();
      thud.type = 'sine';
      thud.frequency.setValueAtTime(125, now);
      thud.frequency.exponentialRampToValueAtTime(38, now + 0.18);
      thudGain.gain.setValueAtTime(0.001, now);
      thudGain.gain.exponentialRampToValueAtTime(0.32, now + 0.01);
      thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      thud.connect(thudGain);
      thudGain.connect(dest);
      thud.start(now);
      thud.stop(now + 0.24);

      // 2. Powder snow spray burst
      const crackleBuf = this.getOrCreateCrackleBuffer(ctx);
      const src = ctx.createBufferSource();
      src.buffer = crackleBuf;
      src.playbackRate.value = 0.85;
      const lpf = ctx.createBiquadFilter();
      lpf.type = 'lowpass';
      lpf.frequency.setValueAtTime(1900, now);
      lpf.frequency.exponentialRampToValueAtTime(420, now + 0.28);
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.exponentialRampToValueAtTime(0.24, now + 0.015);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      src.connect(lpf);
      lpf.connect(nGain);
      nGain.connect(dest);
      src.start(now, 0.2, 0.32);
    } catch {
      // Ignore silently
    }
  }

  /**
   * Deep sub-bass concussive shockwave boom + roaring powder blast when the avalanche surges dangerously close.
   */
  public playAvalancheShockwave(intensity = 1.0): void {
    if (!this.unlocked || this.isEffectivelyMuted()) return;
    this.ensureCaveReverbBus();
    const ctx = Howler.ctx;
    const dest = this.caveInputGain ?? Howler.masterGain;
    if (!ctx || !dest) {
      this.play('megaAvalanche', 0.08);
      return;
    }

    try {
      const now = ctx.currentTime;
      const power = Math.max(0.45, Math.min(1.25, intensity));

      // 1. Sub-bass seismic pressure boom (88 Hz -> 26 Hz)
      const subOsc = ctx.createOscillator();
      const subGain = ctx.createGain();
      subOsc.type = 'sine';
      subOsc.frequency.setValueAtTime(88 + power * 14, now);
      subOsc.frequency.exponentialRampToValueAtTime(26, now + 0.56);
      subGain.gain.setValueAtTime(0.001, now);
      subGain.gain.exponentialRampToValueAtTime(0.46 * power, now + 0.025);
      subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.64);
      subOsc.connect(subGain);
      subGain.connect(dest);
      subOsc.start(now);
      subOsc.stop(now + 0.66);

      // 2. Low-end growling pressure harmonic
      const growl = ctx.createOscillator();
      const growlFilter = ctx.createBiquadFilter();
      const growlGain = ctx.createGain();
      growl.type = 'sawtooth';
      growl.frequency.setValueAtTime(62, now);
      growl.frequency.exponentialRampToValueAtTime(32, now + 0.48);
      growlFilter.type = 'lowpass';
      growlFilter.frequency.setValueAtTime(260, now);
      growlFilter.frequency.exponentialRampToValueAtTime(95, now + 0.5);
      growlGain.gain.setValueAtTime(0.001, now);
      growlGain.gain.exponentialRampToValueAtTime(0.24 * power, now + 0.03);
      growlGain.gain.exponentialRampToValueAtTime(0.001, now + 0.52);
      growl.connect(growlFilter);
      growlFilter.connect(growlGain);
      growlGain.connect(dest);
      growl.start(now);
      growl.stop(now + 0.54);

      // 3. Sweeping concussive snow-wall surge rush
      const noiseBuf = this.createNoiseBuffer(ctx, 1.0);
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      const lpf = ctx.createBiquadFilter();
      lpf.type = 'lowpass';
      lpf.frequency.setValueAtTime(1200 * power, now);
      lpf.frequency.exponentialRampToValueAtTime(240, now + 0.68);
      lpf.Q.value = 1.4;
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.exponentialRampToValueAtTime(0.32 * power, now + 0.04);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
      src.connect(lpf);
      lpf.connect(nGain);
      nGain.connect(dest);
      src.start(now, 0, 0.74);
    } catch {
      this.play('megaAvalanche', 0.08);
    }
  }

  /**
   * Heavy claw-swipe air tear + snowbank burst thump when a Snowbank Yeti lunges across the slope.
   */
  public playYetiSwipe(): void {
    if (!this.unlocked || this.isEffectivelyMuted()) return;
    this.ensureCaveReverbBus();
    const ctx = Howler.ctx;
    const dest = this.caveInputGain ?? Howler.masterGain;
    if (!ctx || !dest) {
      this.play('dodgeWhoosh', 0.14);
      return;
    }

    try {
      const now = ctx.currentTime;
      const noiseBuf = this.createNoiseBuffer(ctx, 0.8);
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(980, now);
      bp.frequency.exponentialRampToValueAtTime(260, now + 0.24);
      bp.Q.value = 2.2;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.34, now + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      src.connect(bp);
      bp.connect(gain);
      gain.connect(dest);
      src.start(now, 0.1, 0.3);

      // Heavy snowbank lunge thump
      const thump = ctx.createOscillator();
      const thumpGain = ctx.createGain();
      thump.type = 'triangle';
      thump.frequency.setValueAtTime(115, now);
      thump.frequency.exponentialRampToValueAtTime(42, now + 0.16);
      thumpGain.gain.setValueAtTime(0.001, now);
      thumpGain.gain.exponentialRampToValueAtTime(0.28, now + 0.012);
      thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      thump.connect(thumpGain);
      thumpGain.connect(dest);
      thump.start(now);
      thump.stop(now + 0.2);
    } catch {
      this.play('dodgeWhoosh', 0.14);
    }
  }
}
