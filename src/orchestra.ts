export interface OrchestraParams {
  isPlaying: boolean;
  proximity01: number; // 0 (far/safe) .. 1 (right behind)
  avalancheGap: number; // meters behind player
  megaBlend: number; // 0..1 Mega-Avalanche intensity
  caveBlend: number; // 0..1 Icy cave ducking/warmth
  waterfallBlend: number; // 0..1 Frozen waterfall tension lift
  slowMoFactor: number; // 0.2..1.0 slow-motion ducking
  inBigAir: boolean; // Slight heroic brass lift in big air
}

export interface OrchestraLayerWeights {
  base: number;
  tension: number;
  danger: number;
}

// D natural minor / harmonic minor alpine cinematic scale frequencies (Hz)
const NOTE = {
  D2: 73.42,
  E2: 82.41,
  F2: 87.31,
  G2: 98.0,
  A2: 110.0,
  Bb2: 116.54,
  C3: 130.81,
  Cs3: 138.59,
  D3: 146.83,
  E3: 164.81,
  F3: 174.61,
  G3: 196.0,
  A3: 220.0,
  Bb3: 233.08,
  C4: 261.63,
  Cs4: 277.18,
  D4: 293.66,
  E4: 329.63,
  F4: 349.23,
  G4: 392.0,
  A4: 440.0,
  Bb4: 466.16,
  C5: 523.25,
  D5: 587.33,
  F5: 698.46,
  A5: 880.0,
} as const;

interface BarHarmony {
  bass: number;
  pad: [number, number, number];
  ostinato: number[];
  brass: [number, number];
  timpani: [number, number];
}

// 4-bar heroic alpine progression: Dm -> Bbmaj7 -> Gm7 -> A7sus4/A
const PROGRESSION: BarHarmony[] = [
  {
    bass: NOTE.D2,
    pad: [NOTE.D3, NOTE.F3, NOTE.A3],
    ostinato: [NOTE.D4, NOTE.A3, NOTE.F4, NOTE.A3, NOTE.D4, NOTE.E4, NOTE.F4, NOTE.A4],
    brass: [NOTE.D3, NOTE.A3],
    timpani: [NOTE.D2, NOTE.A2],
  },
  {
    bass: NOTE.Bb2,
    pad: [NOTE.Bb2 * 2, NOTE.D3 * 2, NOTE.F3 * 2],
    ostinato: [NOTE.Bb3, NOTE.F4, NOTE.D4, NOTE.F4, NOTE.Bb3, NOTE.D4, NOTE.F4, NOTE.A4],
    brass: [NOTE.Bb2, NOTE.F3],
    timpani: [NOTE.Bb2 * 0.5 * 2, NOTE.F2],
  },
  {
    bass: NOTE.G2,
    pad: [NOTE.G3, NOTE.Bb3, NOTE.D4],
    ostinato: [NOTE.G3, NOTE.D4, NOTE.Bb3, NOTE.D4, NOTE.G4, NOTE.F4, NOTE.D4, NOTE.Bb3],
    brass: [NOTE.G2, NOTE.D3],
    timpani: [NOTE.G2, NOTE.D2],
  },
  {
    bass: NOTE.A2,
    pad: [NOTE.A3, NOTE.Cs4, NOTE.E4],
    ostinato: [NOTE.A3, NOTE.E4, NOTE.G4, NOTE.E4, NOTE.A4, NOTE.G4, NOTE.E4, NOTE.Cs4],
    brass: [NOTE.A2, NOTE.E3],
    timpani: [NOTE.A2, NOTE.E2],
  },
];

/**
 * Procedural 3-Layer Dynamic Orchestral Soundtrack built on Web Audio API.
 *
 * - Layer 1 (Base/Safe): Lush alpine strings pad + steady deep cello/contrabass pulse.
 * - Layer 2 (Tension): Driving spiccato string ostinato + sweeping French horn brass swells.
 * - Layer 3 (Danger): Frantic timpani hits, percussive snare/taiko drive, and urgent brass/string stabs.
 *
 * Smoothly crossfades based on avalanche proximity, ducks during slow-motion and caves,
 * and connects directly into the shared master bus so mute/unlock work seamlessly.
 */
export class OrchestralSoundtrack {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private masterFilter: BiquadFilterNode | null = null;
  private hallReverbSend: GainNode | null = null;

  private baseGain: GainNode | null = null;
  private tensionGain: GainNode | null = null;
  private dangerGain: GainNode | null = null;

  private noiseBuf: AudioBuffer | null = null;
  private ready = false;
  private running = false;
  private muted = false;

  // Step sequencer state (16th-note resolution, 16 steps per bar, 4-bar loop)
  private schedulerId: number | null = null;
  private nextStepTime = 0;
  private stepIndex = 0;
  private currentTempo = 114; // BPM (rises subtly from 114 -> 134 as danger mounts)

  // Smoothed telemetry weights [0..1]
  private layerWeights: OrchestraLayerWeights = { base: 0, tension: 0, danger: 0 };
  private overallIntensity = 0;
  private lastParams: OrchestraParams = {
    isPlaying: false,
    proximity01: 0,
    avalancheGap: 16,
    megaBlend: 0,
    caveBlend: 0,
    waterfallBlend: 0,
    slowMoFactor: 1,
    inBigAir: false,
  };

  public init(ctx: AudioContext, destination: AudioNode): void {
    if (this.ready && this.ctx === ctx) return;
    try {
      this.ctx = ctx;

      const masterGain = ctx.createGain();
      masterGain.gain.value = 0.0;

      const masterFilter = ctx.createBiquadFilter();
      masterFilter.type = 'lowpass';
      masterFilter.frequency.value = 7200;
      masterFilter.Q.value = 0.7;

      // Concert-hall stereo reverb send (lightweight synthetic impulse)
      const convolver = ctx.createConvolver();
      convolver.buffer = this.createHallImpulse(ctx, 1.85, 2.7);
      const reverbFilter = ctx.createBiquadFilter();
      reverbFilter.type = 'lowpass';
      reverbFilter.frequency.value = 2800;
      const reverbSend = ctx.createGain();
      reverbSend.gain.value = 0.34;

      masterFilter.connect(masterGain);
      masterGain.connect(destination);

      masterFilter.connect(reverbSend);
      reverbSend.connect(convolver);
      convolver.connect(reverbFilter);
      reverbFilter.connect(masterGain);

      // 3 distinct dynamic layer sub-buses
      const baseGain = ctx.createGain();
      baseGain.gain.value = 0.0;
      baseGain.connect(masterFilter);

      const tensionGain = ctx.createGain();
      tensionGain.gain.value = 0.0;
      tensionGain.connect(masterFilter);

      const dangerGain = ctx.createGain();
      dangerGain.gain.value = 0.0;
      dangerGain.connect(masterFilter);

      this.masterGain = masterGain;
      this.masterFilter = masterFilter;
      this.hallReverbSend = reverbSend;
      this.baseGain = baseGain;
      this.tensionGain = tensionGain;
      this.dangerGain = dangerGain;
      this.noiseBuf = this.createPercNoiseBuffer(ctx, 0.45);
      this.ready = true;
    } catch {
      // Headless or restricted Web Audio environment
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
  }

  public start(): void {
    if (!this.ready || !this.ctx) return;
    if (this.running) return;
    this.running = true;
    this.stepIndex = 0;
    this.nextStepTime = this.ctx.currentTime + 0.06;
    if (this.schedulerId === null) {
      this.schedulerId = window.setInterval(() => this.scheduleAhead(), 35);
    }
  }

  public stop(): void {
    this.running = false;
    if (this.schedulerId !== null) {
      window.clearInterval(this.schedulerId);
      this.schedulerId = null;
    }
    if (this.ready && this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(0.0, this.ctx.currentTime, 0.18);
    }
  }

  public getIntensity(): number {
    return this.overallIntensity;
  }

  public getLayerWeights(): OrchestraLayerWeights {
    return { ...this.layerWeights };
  }

  public update(params: OrchestraParams): void {
    this.lastParams = params;

    const prox = Math.max(0, Math.min(1, params.proximity01));
    const mega = Math.max(0, Math.min(1, params.megaBlend));
    const cave = Math.max(0, Math.min(1, params.caveBlend));
    const waterfall = Math.max(0, Math.min(1, params.waterfallBlend));
    const slowMo = Math.max(0.22, Math.min(1, params.slowMoFactor));

    // Danger threshold kicks in cleanly as avalanche closes within ~9.5m (prox > 0.42) or Mega-Avalanche
    const dangerFromGap = Math.max(0, Math.min(1, (9.8 - params.avalancheGap) / 6.8));
    const dangerFromProx = Math.max(0, Math.min(1, (prox - 0.42) / 0.52));

    const targetBase = params.isPlaying ? 0.82 : 0.24;
    const targetTension = params.isPlaying
      ? Math.min(1, Math.max(0, (prox - 0.14) / 0.54) * 0.92 + mega * 0.65 + waterfall * 0.35 + (params.inBigAir ? 0.22 : 0))
      : 0;
    const targetDanger = params.isPlaying
      ? Math.min(1, Math.max(dangerFromProx, dangerFromGap) * 0.95 + mega * 0.45)
      : 0;

    // Smooth crossfade weights
    this.layerWeights.base += (targetBase - this.layerWeights.base) * 0.1;
    this.layerWeights.tension += (targetTension - this.layerWeights.tension) * 0.08;
    this.layerWeights.danger += (targetDanger - this.layerWeights.danger) * 0.1;
    this.overallIntensity = Math.min(
      1,
      this.layerWeights.base * 0.22 + this.layerWeights.tension * 0.38 + this.layerWeights.danger * 0.55
    );

    // Subtle heroic tempo acceleration under avalanche danger
    const targetTempo = 114 + this.layerWeights.tension * 10 + this.layerWeights.danger * 12;
    this.currentTempo += (targetTempo - this.currentTempo) * 0.04;

    if (!this.ready || !this.ctx || !this.masterGain || !this.masterFilter) return;

    const now = this.ctx.currentTime;
    // Duck smoothly during slow-motion freeze-frames, caves, and non-playing screens
    const slowMoDuck = 0.66 + slowMo * 0.34;
    const caveDuck = 1.0 - cave * 0.16;
    const playLevel = params.isPlaying ? 0.44 : 0.14;
    const masterTarget = playLevel * slowMoDuck * caveDuck;

    this.masterGain.gain.setTargetAtTime(masterTarget, now, 0.12);

    // Filter opens brighter as tension/danger swell; softens during slow-mo or caves
    const baseCutoff = 2600 + this.layerWeights.tension * 2200 + this.layerWeights.danger * 2600;
    const cutoff = baseCutoff * (0.48 + slowMo * 0.52) * (1 - cave * 0.32);
    this.masterFilter.frequency.setTargetAtTime(Math.max(800, cutoff), now, 0.12);
    this.hallReverbSend?.gain.setTargetAtTime(0.32 + cave * 0.28 + (1 - slowMo) * 0.15, now, 0.15);

    this.baseGain?.gain.setTargetAtTime(this.layerWeights.base * 0.72, now, 0.14);
    this.tensionGain?.gain.setTargetAtTime(this.layerWeights.tension * 0.78, now, 0.12);
    this.dangerGain?.gain.setTargetAtTime(this.layerWeights.danger * 0.85, now, 0.1);
  }

  private scheduleAhead(): void {
    if (!this.running || !this.ready || !this.ctx) return;
    if (this.ctx.state !== 'running' || this.muted) {
      this.nextStepTime = this.ctx.currentTime + 0.08;
      return;
    }

    const lookaheadSec = 0.14;
    const stepDur = 60 / this.currentTempo / 4; // 16th note duration

    // Guard against huge tab-switch catch-ups
    if (this.nextStepTime < this.ctx.currentTime - 0.25) {
      this.nextStepTime = this.ctx.currentTime + 0.04;
    }

    while (this.nextStepTime < this.ctx.currentTime + lookaheadSec) {
      this.triggerStep(this.stepIndex, this.nextStepTime, stepDur);
      this.nextStepTime += stepDur;
      this.stepIndex = (this.stepIndex + 1) % 64; // 4 bars * 16 steps
    }
  }

  private triggerStep(step: number, time: number, stepDur: number): void {
    const barIdx = Math.floor(step / 16) % PROGRESSION.length;
    const stepInBar = step % 16;
    const bar = PROGRESSION[barIdx];

    // --- LAYER 1 (BASE / SAFE): Suspenseful alpine strings pad + deep low pulse ---
    if (this.layerWeights.base > 0.03 && this.baseGain) {
      if (stepInBar === 0) {
        // Lush slow-attack orchestral string chord pad spanning the whole bar
        const barDur = stepDur * 16;
        for (let i = 0; i < bar.pad.length; i++) {
          this.playStringPadVoice(bar.pad[i], time, barDur * 1.04, 0.085, this.baseGain, i === 0 ? -4 : 4);
        }
      }
      // Steady low contrabass / cello pulse on beats 1 and 3 (steps 0 and 8)
      if (stepInBar === 0 || stepInBar === 8) {
        this.playBassPulse(bar.bass, time, stepDur * 5.2, stepInBar === 0 ? 0.24 : 0.18, this.baseGain);
      }
      // Subtle alpine high-string harmonic shimmer on beat 2.5
      if (stepInBar === 6 && this.lastParams.isPlaying) {
        this.playStringPadVoice(bar.pad[2] * 2, time, stepDur * 6.0, 0.032, this.baseGain, 6);
      }
    }

    // --- LAYER 2 (TENSION): Driving spiccato string ostinato + sweeping brass swells ---
    if (this.layerWeights.tension > 0.04 && this.tensionGain) {
      // Driving 8th-note spiccato strings on every even step (and accented 16th pickup on step 15)
      if (stepInBar % 2 === 0 || stepInBar === 15) {
        const noteIdx = Math.floor(stepInBar / 2) % bar.ostinato.length;
        const accent = stepInBar % 4 === 0 ? 1.15 : stepInBar === 15 ? 0.85 : 0.82;
        this.playSpiccatoString(
          bar.ostinato[noteIdx],
          time,
          stepDur * 1.35,
          0.11 * accent,
          this.tensionGain
        );
      }

      // Sweeping French horn / brass swell on bar downbeat (and heroic lift on beat 3)
      if (stepInBar === 0) {
        this.playBrassSwell(bar.brass[0], time, stepDur * 9.5, 0.13, this.tensionGain);
        this.playBrassSwell(bar.brass[1], time, stepDur * 9.5, 0.095, this.tensionGain);
      } else if (stepInBar === 10 && (barIdx === 1 || barIdx === 3)) {
        this.playBrassSwell(bar.brass[1] * 1.5, time, stepDur * 5.5, 0.085, this.tensionGain);
      }
    }

    // --- LAYER 3 (DANGER): Frantic percussion, timpani hits, and urgent brass/strings ---
    if (this.layerWeights.danger > 0.05 && this.dangerGain) {
      // Booming orchestral timpani pattern (syncopated alpine chase rhythm)
      if (stepInBar === 0 || stepInBar === 6 || stepInBar === 8 || stepInBar === 12 || stepInBar === 14) {
        const pitch = stepInBar === 0 || stepInBar === 8 ? bar.timpani[0] : bar.timpani[1];
        const vel = stepInBar === 0 ? 0.34 : stepInBar === 8 ? 0.28 : 0.22;
        this.playTimpaniHit(pitch, time, vel, this.dangerGain);
      }

      // Frantic orchestral snare / taiko percussive drive
      if (stepInBar % 2 === 0 || stepInBar === 11 || stepInBar === 15) {
        const isAccent = stepInBar === 4 || stepInBar === 12;
        this.playPercussionStrike(time, isAccent ? 0.22 : 0.09, isAccent, this.dangerGain);
      }

      // Urgent staccato brass & high-string danger stabs on syncopated beats
      if (stepInBar === 0 || stepInBar === 3 || stepInBar === 6 || stepInBar === 10 || stepInBar === 12) {
        const stabFreq = stepInBar === 10 ? bar.brass[1] * 2 : bar.brass[0] * 2;
        this.playUrgentBrassStab(stabFreq, time, stepDur * 1.6, 0.125, this.dangerGain);
      }
      // Rapid 16th-note high-register tremolo strings when danger is high
      if (this.layerWeights.danger > 0.35) {
        const tremFreq = bar.ostinato[(stepInBar + 2) % bar.ostinato.length] * 2;
        this.playSpiccatoString(tremFreq, time, stepDur * 0.85, 0.048, this.dangerGain);
      }
    }
  }

  private playStringPadVoice(
    freq: number,
    startTime: number,
    duration: number,
    peakGain: number,
    dest: AudioNode,
    detuneCents: number
  ): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, startTime);
    osc.detune.setValueAtTime(detuneCents, startTime);

    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(freq, startTime);
    osc2.detune.setValueAtTime(-detuneCents * 1.4, startTime);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(760, startTime);
    filter.frequency.linearRampToValueAtTime(1250, startTime + duration * 0.45);
    filter.frequency.linearRampToValueAtTime(820, startTime + duration);
    filter.Q.value = 0.8;

    const attack = Math.min(0.42, duration * 0.32);
    const release = Math.min(0.45, duration * 0.3);
    gain.gain.setValueAtTime(0.0005, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + attack);
    gain.gain.setValueAtTime(peakGain * 0.86, startTime + Math.max(attack, duration - release));
    gain.gain.exponentialRampToValueAtTime(0.0005, startTime + duration);

    osc.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(dest);

    osc.start(startTime);
    osc2.start(startTime);
    osc.stop(startTime + duration + 0.04);
    osc2.stop(startTime + duration + 0.04);
  }

  private playBassPulse(
    freq: number,
    startTime: number,
    duration: number,
    peakGain: number,
    dest: AudioNode
  ): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const sub = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, startTime);
    sub.type = 'sine';
    sub.frequency.setValueAtTime(freq, startTime);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(360, startTime);
    filter.frequency.exponentialRampToValueAtTime(160, startTime + duration);

    gain.gain.setValueAtTime(0.0005, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.045);
    gain.gain.exponentialRampToValueAtTime(0.0008, startTime + duration);

    osc.connect(filter);
    sub.connect(filter);
    filter.connect(gain);
    gain.connect(dest);

    osc.start(startTime);
    sub.start(startTime);
    osc.stop(startTime + duration + 0.03);
    sub.stop(startTime + duration + 0.03);
  }

  private playSpiccatoString(
    freq: number,
    startTime: number,
    duration: number,
    peakGain: number,
    dest: AudioNode
  ): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, startTime);

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(Math.min(3400, freq * 2.4), startTime);
    filter.Q.value = 1.6;

    gain.gain.setValueAtTime(0.0005, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0008, startTime + duration);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(dest);

    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  private playBrassSwell(
    freq: number,
    startTime: number,
    duration: number,
    peakGain: number,
    dest: AudioNode
  ): void {
    const ctx = this.ctx!;
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc1.type = 'sawtooth';
    osc1.frequency.setValueAtTime(freq, startTime);
    osc1.detune.setValueAtTime(-5, startTime);

    osc2.type = 'sawtooth';
    osc2.frequency.setValueAtTime(freq, startTime);
    osc2.detune.setValueAtTime(5, startTime);

    // Classic brass filter bloom: starts warm and opens dramatically mid-swell
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(420, startTime);
    filter.frequency.exponentialRampToValueAtTime(1950, startTime + duration * 0.52);
    filter.frequency.exponentialRampToValueAtTime(620, startTime + duration);
    filter.Q.value = 1.3;

    const swellPeak = startTime + duration * 0.48;
    gain.gain.setValueAtTime(0.0005, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, swellPeak);
    gain.gain.exponentialRampToValueAtTime(0.0008, startTime + duration);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(dest);

    osc1.start(startTime);
    osc2.start(startTime);
    osc1.stop(startTime + duration + 0.03);
    osc2.stop(startTime + duration + 0.03);
  }

  private playUrgentBrassStab(
    freq: number,
    startTime: number,
    duration: number,
    peakGain: number,
    dest: AudioNode
  ): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, startTime);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2400, startTime);
    filter.frequency.exponentialRampToValueAtTime(680, startTime + duration);
    filter.Q.value = 1.5;

    gain.gain.setValueAtTime(0.0005, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0008, startTime + duration);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(dest);

    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  private playTimpaniHit(
    freq: number,
    startTime: number,
    peakGain: number,
    dest: AudioNode
  ): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    // Classic timpani membrane pitch drop on mallet strike
    osc.frequency.setValueAtTime(freq * 1.48, startTime);
    osc.frequency.exponentialRampToValueAtTime(freq, startTime + 0.065);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.94, startTime + 0.42);

    gain.gain.setValueAtTime(0.001, startTime);
    gain.gain.exponentialRampToValueAtTime(peakGain, startTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0008, startTime + 0.46);

    osc.connect(gain);
    gain.connect(dest);

    osc.start(startTime);
    osc.stop(startTime + 0.48);
  }

  private playPercussionStrike(
    startTime: number,
    peakGain: number,
    accent: boolean,
    dest: AudioNode
  ): void {
    const ctx = this.ctx!;
    if (!this.noiseBuf) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(accent ? 1450 : 2200, startTime);
    filter.Q.value = accent ? 1.2 : 2.1;

    const gain = ctx.createGain();
    const dur = accent ? 0.14 : 0.065;
    gain.gain.setValueAtTime(0.001, startTime);
    gain.gain.exponentialRampToValueAtTime(peakGain, startTime + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0008, startTime + dur);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);

    src.start(startTime, 0, dur + 0.02);
  }

  private createHallImpulse(ctx: AudioContext, durationSec: number, decay: number): AudioBuffer {
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * durationSec);
    const buf = ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const env = Math.pow(1 - i / len, decay);
        data[i] = (Math.random() * 2 - 1) * env * 0.35;
      }
    }
    return buf;
  }

  private createPercNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * durationSec);
    const buf = ctx.createBuffer(1, len, rate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }
}
