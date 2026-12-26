import * as THREE from 'three';

interface BurstParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
}

export class SnowParticleSystem {
  private snowPoints: THREE.Points;
  private snowPositions: Float32Array;
  private snowMat: THREE.PointsMaterial;
  private snowCount = 720;

  // Secondary high-velocity blizzard streak layer that intensifies with speed/storms/whiteouts
  private blizzardPoints: THREE.Points;
  private blizzardPositions: Float32Array;
  private blizzardMat: THREE.PointsMaterial;
  private blizzardCount = 340;

  private burstPoints: THREE.Points;
  private burstPositions: Float32Array;
  private burstPool: BurstParticle[] = [];
  private burstMax = 300;
  private burstCursor = 0;

  // Dedicated tinted power-up trail (cyan frost for Ice Skates, fiery amber for Speed Boots)
  private trailPoints: THREE.Points;
  private trailPositions: Float32Array;
  private trailColors: Float32Array;
  private trailPool: BurstParticle[] = [];
  private trailMax = 200;
  private trailCursor = 0;

  // Mountaineer frost breath vapor puffs (soft rising/drifting cloud particles)
  private breathPoints: THREE.Points;
  private breathPositions: Float32Array;
  private breathMat: THREE.PointsMaterial;
  private breathPool: BurstParticle[] = [];
  private breathMax = 72;
  private breathCursor = 0;

  // Cold-air frost / ice-crystal shimmer particles around the shivering mountaineer
  private frostMotePoints: THREE.Points;
  private frostMotePositions: Float32Array;
  private frostMoteMat: THREE.PointsMaterial;
  private frostMotePool: BurstParticle[] = [];
  private frostMoteMax = 96;
  private frostMoteCursor = 0;

  // 3D high-velocity wind-streak ribbons whipping past camera at high speed / Ice Turbo / Whiteout
  private windStreakMesh: THREE.InstancedMesh;
  private windStreakMat: THREE.MeshBasicMaterial;
  private windStreakCount = 38;
  private windStreaks: Array<{ x: number; y: number; z: number; len: number; speedMul: number }> = [];
  private readonly streakDummy = new THREE.Object3D();

  private createSoftSnowTexture(): THREE.CanvasTexture {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.32, 'rgba(244, 251, 255, 0.92)');
    grad.addColorStop(0.68, 'rgba(218, 240, 255, 0.36)');
    grad.addColorStop(1, 'rgba(205, 232, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createBreathVaporTexture(): THREE.CanvasTexture {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(240, 250, 255, 0.72)');
    grad.addColorStop(0.45, 'rgba(218, 242, 255, 0.36)');
    grad.addColorStop(0.8, 'rgba(195, 230, 255, 0.12)');
    grad.addColorStop(1, 'rgba(190, 226, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createBlizzardStreakTexture(): THREE.CanvasTexture {
    const w = 96;
    const h = 32;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, h / 2, w, h / 2);
    grad.addColorStop(0, 'rgba(220, 242, 255, 0.0)');
    grad.addColorStop(0.35, 'rgba(240, 250, 255, 0.65)');
    grad.addColorStop(0.7, 'rgba(255, 255, 255, 0.95)');
    grad.addColorStop(1, 'rgba(220, 242, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(w / 2, h / 2, w * 0.46, h * 0.26, 0, 0, Math.PI * 2);
    ctx.fill();
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  constructor(scene: THREE.Scene) {
    const softMap = this.createSoftSnowTexture();
    const vaporMap = this.createBreathVaporTexture();
    const streakMap = this.createBlizzardStreakTexture();

    // 1. Crisp alpine snowfall swirling around the camera/runner
    this.snowPositions = new Float32Array(this.snowCount * 3);
    for (let i = 0; i < this.snowCount; i++) {
      this.snowPositions[i * 3] = (Math.random() - 0.5) * 46;
      this.snowPositions[i * 3 + 1] = Math.random() * 22 - 4;
      this.snowPositions[i * 3 + 2] = (Math.random() - 0.5) * 54;
    }
    const snowGeo = new THREE.BufferGeometry();
    snowGeo.setAttribute('position', new THREE.BufferAttribute(this.snowPositions, 3));
    this.snowMat = new THREE.PointsMaterial({
      color: new THREE.Color('#f7fbff'),
      map: softMap,
      size: 0.34,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    this.snowPoints = new THREE.Points(snowGeo, this.snowMat);
    this.snowPoints.frustumCulled = false;
    scene.add(this.snowPoints);

    // 1b. Secondary high-velocity blizzard gust streaks
    this.blizzardPositions = new Float32Array(this.blizzardCount * 3);
    for (let i = 0; i < this.blizzardCount; i++) {
      this.blizzardPositions[i * 3] = (Math.random() - 0.5) * 38;
      this.blizzardPositions[i * 3 + 1] = Math.random() * 16 - 2;
      this.blizzardPositions[i * 3 + 2] = (Math.random() - 0.5) * 44;
    }
    const blizzardGeo = new THREE.BufferGeometry();
    blizzardGeo.setAttribute('position', new THREE.BufferAttribute(this.blizzardPositions, 3));
    this.blizzardMat = new THREE.PointsMaterial({
      color: new THREE.Color('#e2f3ff'),
      map: streakMap,
      size: 0.68,
      transparent: true,
      opacity: 0.25,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.blizzardPoints = new THREE.Points(blizzardGeo, this.blizzardMat);
    this.blizzardPoints.frustumCulled = false;
    scene.add(this.blizzardPoints);

    // 2. Pooled burst snow spray (boot kicks, slide spray, boulder impacts)
    this.burstPositions = new Float32Array(this.burstMax * 3);
    for (let i = 0; i < this.burstMax; i++) {
      this.burstPool.push({
        x: 0,
        y: -9999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
      });
      this.burstPositions[i * 3 + 1] = -9999;
    }
    const burstGeo = new THREE.BufferGeometry();
    burstGeo.setAttribute('position', new THREE.BufferAttribute(this.burstPositions, 3));
    const burstMat = new THREE.PointsMaterial({
      color: new THREE.Color('#ffffff'),
      map: softMap,
      size: 0.68,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    this.burstPoints = new THREE.Points(burstGeo, burstMat);
    this.burstPoints.frustumCulled = false;
    scene.add(this.burstPoints);

    // 3. Additive glowing power-up trail (Ice Skates frost / Speed Boots sparks)
    this.trailPositions = new Float32Array(this.trailMax * 3);
    this.trailColors = new Float32Array(this.trailMax * 3);
    for (let i = 0; i < this.trailMax; i++) {
      this.trailPool.push({
        x: 0,
        y: -9999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
      });
      this.trailPositions[i * 3 + 1] = -9999;
      this.trailColors[i * 3] = 0.25;
      this.trailColors[i * 3 + 1] = 0.9;
      this.trailColors[i * 3 + 2] = 1.0;
    }
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.BufferAttribute(this.trailPositions, 3));
    trailGeo.setAttribute('color', new THREE.BufferAttribute(this.trailColors, 3));
    const trailMat = new THREE.PointsMaterial({
      vertexColors: true,
      map: softMap,
      size: 0.44,
      transparent: true,
      opacity: 0.64,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.trailPoints = new THREE.Points(trailGeo, trailMat);
    this.trailPoints.frustumCulled = false;
    scene.add(this.trailPoints);

    // 3b. Mountaineer frost breath vapor puffs
    this.breathPositions = new Float32Array(this.breathMax * 3);
    for (let i = 0; i < this.breathMax; i++) {
      this.breathPool.push({
        x: 0,
        y: -9999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
      });
      this.breathPositions[i * 3 + 1] = -9999;
    }
    const breathGeo = new THREE.BufferGeometry();
    breathGeo.setAttribute('position', new THREE.BufferAttribute(this.breathPositions, 3));
    this.breathMat = new THREE.PointsMaterial({
      color: new THREE.Color('#e6f6ff'),
      map: vaporMap,
      size: 0.56,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });
    this.breathPoints = new THREE.Points(breathGeo, this.breathMat);
    this.breathPoints.frustumCulled = false;
    scene.add(this.breathPoints);

    // 3c. Cold-air frost / ice-crystal motes shimmering around the mountaineer
    this.frostMotePositions = new Float32Array(this.frostMoteMax * 3);
    for (let i = 0; i < this.frostMoteMax; i++) {
      this.frostMotePool.push({
        x: 0,
        y: -9999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
      });
      this.frostMotePositions[i * 3 + 1] = -9999;
    }
    const frostMoteGeo = new THREE.BufferGeometry();
    frostMoteGeo.setAttribute('position', new THREE.BufferAttribute(this.frostMotePositions, 3));
    this.frostMoteMat = new THREE.PointsMaterial({
      color: new THREE.Color('#c2f0ff'),
      map: softMap,
      size: 0.19,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.frostMotePoints = new THREE.Points(frostMoteGeo, this.frostMoteMat);
    this.frostMotePoints.frustumCulled = false;
    scene.add(this.frostMotePoints);

    // 4. 3D Velocity Wind-Streak Needles (elongated translucent lines flying past the runner)
    const windGeo = new THREE.BoxGeometry(0.032, 0.032, 3.2);
    this.windStreakMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#d8f4ff'),
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.windStreakMesh = new THREE.InstancedMesh(windGeo, this.windStreakMat, this.windStreakCount);
    this.windStreakMesh.frustumCulled = false;
    for (let i = 0; i < this.windStreakCount; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      this.windStreaks.push({
        x: side * (2.6 + Math.random() * 8.5),
        y: 0.6 + Math.random() * 6.5,
        z: -Math.random() * 44,
        len: 0.65 + Math.random() * 1.15,
        speedMul: 0.85 + Math.random() * 0.55,
      });
    }
    scene.add(this.windStreakMesh);
  }

  public emitBurst(
    origin: THREE.Vector3,
    count: number,
    spreadSpeed: number,
    upSpeed: number
  ): void {
    for (let i = 0; i < count; i++) {
      const p = this.burstPool[this.burstCursor];
      this.burstCursor = (this.burstCursor + 1) % this.burstMax;
      p.x = origin.x + (Math.random() - 0.5) * 0.5;
      p.y = origin.y + Math.random() * 0.4;
      p.z = origin.z + (Math.random() - 0.5) * 0.5;
      p.vx = (Math.random() - 0.5) * spreadSpeed;
      p.vy = upSpeed * (0.45 + Math.random() * 0.85);
      p.vz = (Math.random() - 0.5) * spreadSpeed;
      p.maxLife = 0.35 + Math.random() * 0.45;
      p.life = p.maxLife;
    }
  }

  public emitCarveSpray(
    origin: THREE.Vector3,
    sprayDirX: number,
    count: number,
    intensity = 1.0
  ): void {
    for (let i = 0; i < count; i++) {
      const p = this.burstPool[this.burstCursor];
      this.burstCursor = (this.burstCursor + 1) % this.burstMax;
      p.x = origin.x + (Math.random() - 0.5) * 0.32;
      p.y = origin.y + Math.random() * 0.25;
      p.z = origin.z + (Math.random() - 0.5) * 0.32;
      p.vx = sprayDirX * (3.2 + Math.random() * 3.8) * intensity + (Math.random() - 0.5) * 1.6;
      p.vy = (1.6 + Math.random() * 2.8) * intensity;
      p.vz = (2.8 + Math.random() * 4.2) * intensity;
      p.maxLife = 0.28 + Math.random() * 0.36;
      p.life = p.maxLife;
    }
  }

  public emitPowerupTrail(
    origin: THREE.Vector3,
    r: number,
    g: number,
    b: number,
    count = 3,
    spread = 2.6
  ): void {
    for (let i = 0; i < count; i++) {
      const idx = this.trailCursor;
      this.trailCursor = (this.trailCursor + 1) % this.trailMax;
      const p = this.trailPool[idx];
      p.x = origin.x + (Math.random() - 0.5) * 0.65;
      p.y = origin.y + 0.15 + Math.random() * 0.55;
      p.z = origin.z + (Math.random() - 0.5) * 0.45;
      p.vx = (Math.random() - 0.5) * spread;
      p.vy = 0.8 + Math.random() * 2.2;
      p.vz = 2.0 + Math.random() * 3.5;
      p.maxLife = 0.32 + Math.random() * 0.28;
      p.life = p.maxLife;

      this.trailColors[idx * 3] = r;
      this.trailColors[idx * 3 + 1] = g;
      this.trailColors[idx * 3 + 2] = b;
    }
    this.trailPoints.geometry.attributes.color.needsUpdate = true;
  }

  /**
   * Emits crisp electric-cyan & crystalline white icy spark/spray particles
   * when sliding or boosting across shimmering blue ice patches.
   */
  public emitIceSlideSparks(
    origin: THREE.Vector3,
    count = 14,
    spreadSpeed = 7.2
  ): void {
    for (let i = 0; i < count; i++) {
      const idx = this.trailCursor;
      this.trailCursor = (this.trailCursor + 1) % this.trailMax;
      const p = this.trailPool[idx];
      p.x = origin.x + (Math.random() - 0.5) * 0.85;
      p.y = origin.y + 0.08 + Math.random() * 0.35;
      p.z = origin.z + (Math.random() - 0.5) * 0.65;
      p.vx = (Math.random() - 0.5) * spreadSpeed;
      p.vy = 1.8 + Math.random() * 4.2;
      p.vz = 3.2 + Math.random() * 5.2;
      p.maxLife = 0.28 + Math.random() * 0.32;
      p.life = p.maxLife;

      // Alternate vibrant glacial cyan and dazzling white ice-crystal sparks
      const isWhiteSpark = i % 3 === 0;
      this.trailColors[idx * 3] = isWhiteSpark ? 0.92 : 0.18;
      this.trailColors[idx * 3 + 1] = isWhiteSpark ? 0.98 : 0.88;
      this.trailColors[idx * 3 + 2] = 1.0;
    }
    this.trailPoints.geometry.attributes.color.needsUpdate = true;
  }

  /**
   * Emits blazing crimson/orange magnesium sparks trailing behind a fired Rescue Flare.
   */
  public emitFlareTrail(origin: THREE.Vector3, count = 4): void {
    for (let i = 0; i < count; i++) {
      const idx = this.trailCursor;
      this.trailCursor = (this.trailCursor + 1) % this.trailMax;
      const p = this.trailPool[idx];
      p.x = origin.x + (Math.random() - 0.5) * 0.28;
      p.y = origin.y + (Math.random() - 0.5) * 0.28;
      p.z = origin.z + (Math.random() - 0.5) * 0.28;
      p.vx = (Math.random() - 0.5) * 3.4;
      p.vy = 0.6 + Math.random() * 2.2;
      p.vz = 3.5 + Math.random() * 4.5;
      p.maxLife = 0.24 + Math.random() * 0.22;
      p.life = p.maxLife;

      const hotCore = i % 3 === 0;
      this.trailColors[idx * 3] = 1.0;
      this.trailColors[idx * 3 + 1] = hotCore ? 0.84 : 0.26 + Math.random() * 0.26;
      this.trailColors[idx * 3 + 2] = hotCore ? 0.42 : 0.08;
    }
    this.trailPoints.geometry.attributes.color.needsUpdate = true;
  }

  /**
   * Dramatic fiery-ice explosion when a rescue flare blasts a boulder, snowball, or ice obstacle.
   */
  public emitFlareExplosion(origin: THREE.Vector3): void {
    // 1. Vibrant crimson/orange fireballs mixed with electric cyan/white shattered ice sparks
    const sparkCount = 44;
    for (let i = 0; i < sparkCount; i++) {
      const idx = this.trailCursor;
      this.trailCursor = (this.trailCursor + 1) % this.trailMax;
      const p = this.trailPool[idx];
      const theta = Math.random() * Math.PI * 2;
      const phi = (Math.random() - 0.35) * Math.PI;
      const spd = 6.5 + Math.random() * 14.0;
      p.x = origin.x + (Math.random() - 0.5) * 0.6;
      p.y = origin.y + (Math.random() - 0.5) * 0.6;
      p.z = origin.z + (Math.random() - 0.5) * 0.6;
      p.vx = Math.cos(theta) * Math.cos(phi) * spd;
      p.vy = Math.abs(Math.sin(phi)) * spd * 0.85 + 2.8;
      p.vz = Math.sin(theta) * Math.cos(phi) * spd;
      p.maxLife = 0.36 + Math.random() * 0.38;
      p.life = p.maxLife;

      if (i % 3 === 0) {
        // Shattered ice crystal spark (electric cyan-white)
        this.trailColors[idx * 3] = 0.45;
        this.trailColors[idx * 3 + 1] = 0.94;
        this.trailColors[idx * 3 + 2] = 1.0;
      } else if (i % 3 === 1) {
        // Blazing flare orange-gold ember
        this.trailColors[idx * 3] = 1.0;
        this.trailColors[idx * 3 + 1] = 0.68;
        this.trailColors[idx * 3 + 2] = 0.16;
      } else {
        // Rescue crimson core spark
        this.trailColors[idx * 3] = 1.0;
        this.trailColors[idx * 3 + 1] = 0.22;
        this.trailColors[idx * 3 + 2] = 0.08;
      }
    }
    this.trailPoints.geometry.attributes.color.needsUpdate = true;

    // 2. Concussive snow & vapor shockwave cloud
    this.emitBurst(origin, 30, 12.5, 9.2);
  }

  /**
   * Emits soft frost-breath vapor puffs from the mountaineer's mouth/face area,
   * scaling in puff volume and opacity with altitude & blizzard intensity.
   */
  public emitFrostBreath(
    origin: THREE.Vector3,
    coldIntensity: number,
    isRunning: boolean
  ): void {
    const clamped = Math.max(0.15, Math.min(1, coldIntensity));
    const count = Math.max(2, Math.round(2 + clamped * 5));
    this.breathMat.opacity = 0.36 + clamped * 0.44;
    this.breathMat.size = 0.42 + clamped * 0.28;

    for (let i = 0; i < count; i++) {
      const p = this.breathPool[this.breathCursor];
      this.breathCursor = (this.breathCursor + 1) % this.breathMax;
      p.x = origin.x + (Math.random() - 0.5) * 0.14;
      p.y = origin.y + (Math.random() - 0.5) * 0.08;
      p.z = origin.z + (Math.random() - 0.5) * 0.12;
      // Gently billow upward & drift back over the mountaineer's shoulder in the alpine wind
      p.vx = (Math.random() - 0.32) * (0.9 + clamped * 1.4);
      p.vy = 0.55 + Math.random() * 0.75;
      p.vz = (isRunning ? 1.8 : -0.55) + Math.random() * 1.1;
      p.maxLife = 0.52 + Math.random() * 0.44;
      p.life = p.maxLife;
    }
  }

  /**
   * Emits tiny sparkling cold-air frost/ice-crystal motes around the mountaineer
   * when altitude and blizzard/whiteout intensity make them shiver.
   */
  public emitBodyFrost(
    torsoOrigin: THREE.Vector3,
    shiverIntensity: number
  ): void {
    const clamped = Math.max(0, Math.min(1, shiverIntensity));
    if (clamped <= 0.08) return;
    const count = Math.max(1, Math.round(1 + clamped * 3));
    this.frostMoteMat.opacity = 0.35 + clamped * 0.52;

    for (let i = 0; i < count; i++) {
      const p = this.frostMotePool[this.frostMoteCursor];
      this.frostMoteCursor = (this.frostMoteCursor + 1) % this.frostMoteMax;
      const angle = Math.random() * Math.PI * 2;
      const rad = 0.26 + Math.random() * 0.48;
      p.x = torsoOrigin.x + Math.cos(angle) * rad;
      p.y = torsoOrigin.y + (Math.random() - 0.4) * 0.85;
      p.z = torsoOrigin.z + Math.sin(angle) * rad;
      p.vx = (Math.random() - 0.35) * (1.6 + clamped * 2.2);
      p.vy = 0.2 + Math.random() * 0.9;
      p.vz = 1.2 + Math.random() * 2.2;
      p.maxLife = 0.38 + Math.random() * 0.38;
      p.life = p.maxLife;
    }
  }

  /**
   * Emits billowing icy waterfall mist rising from the base of flanking frozen ice walls.
   */
  public emitWaterfallMist(origin: THREE.Vector3, side: -1 | 1): void {
    const count = 4;
    for (let i = 0; i < count; i++) {
      const p = this.breathPool[this.breathCursor];
      this.breathCursor = (this.breathCursor + 1) % this.breathMax;
      p.x = origin.x + (Math.random() - 0.5) * 1.4;
      p.y = origin.y + Math.random() * 2.4;
      p.z = origin.z + (Math.random() - 0.5) * 3.5;
      // Billow inward slightly from the waterfall wall and lift upward
      p.vx = -side * (0.9 + Math.random() * 1.6);
      p.vy = 1.1 + Math.random() * 1.8;
      p.vz = 1.2 + Math.random() * 2.0;
      p.maxLife = 0.72 + Math.random() * 0.52;
      p.life = p.maxLife;
    }
  }

  /**
   * Crisp crystalline ice-shard burst when a falling icicle shatters on impact.
   */
  public emitIcicleShatter(origin: THREE.Vector3): void {
    this.emitIceSlideSparks(origin, 22, 10.5);
    this.emitBurst(origin, 14, 7.2, 5.8);
  }

  /**
   * 3D expanding radial snow-powder shockwave ring on jump or big-air landings.
   */
  public emitLandingRing(origin: THREE.Vector3, intensity = 1.0): void {
    const count = Math.round(14 + intensity * 12);
    for (let i = 0; i < count; i++) {
      const p = this.burstPool[this.burstCursor];
      this.burstCursor = (this.burstCursor + 1) % this.burstMax;
      const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.2;
      const spd = (3.8 + Math.random() * 2.8) * (0.85 + intensity * 0.55);
      p.x = origin.x + Math.cos(angle) * 0.35;
      p.y = origin.y + 0.08 + Math.random() * 0.14;
      p.z = origin.z + Math.sin(angle) * 0.35;
      p.vx = Math.cos(angle) * spd;
      p.vy = (1.6 + Math.random() * 2.2) * (0.7 + intensity * 0.45);
      p.vz = Math.sin(angle) * spd;
      p.maxLife = 0.32 + Math.random() * 0.28;
      p.life = p.maxLife;
    }
  }

  /**
   * Celebratory 3D golden-cyan alpine aurora spark fountain on every Level-Up milestone!
   */
  public emitLevelUpBurst(origin: THREE.Vector3): void {
    const count = 42;
    for (let i = 0; i < count; i++) {
      const idx = this.trailCursor;
      this.trailCursor = (this.trailCursor + 1) % this.trailMax;
      const p = this.trailPool[idx];
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.25;
      const radial = 4.2 + Math.random() * 6.8;
      p.x = origin.x + Math.cos(angle) * 0.45;
      p.y = origin.y + 0.35 + Math.random() * 0.8;
      p.z = origin.z + Math.sin(angle) * 0.45;
      p.vx = Math.cos(angle) * radial;
      p.vy = 4.5 + Math.random() * 6.5;
      p.vz = Math.sin(angle) * radial;
      p.maxLife = 0.48 + Math.random() * 0.42;
      p.life = p.maxLife;

      if (i % 3 === 0) {
        // Radiant alpine gold
        this.trailColors[idx * 3] = 1.0;
        this.trailColors[idx * 3 + 1] = 0.84;
        this.trailColors[idx * 3 + 2] = 0.28;
      } else if (i % 3 === 1) {
        // Electric glacial cyan
        this.trailColors[idx * 3] = 0.28;
        this.trailColors[idx * 3 + 1] = 0.94;
        this.trailColors[idx * 3 + 2] = 1.0;
      } else {
        // Pure crystalline white sparkle
        this.trailColors[idx * 3] = 0.96;
        this.trailColors[idx * 3 + 1] = 0.99;
        this.trailColors[idx * 3 + 2] = 1.0;
      }
    }
    this.trailPoints.geometry.attributes.color.needsUpdate = true;
    this.emitLandingRing(origin, 1.25);
  }

  /**
   * Explosive directional snowbank powder eruption when an aggressive Yeti bursts out of a snowdrift.
   */
  public emitSnowbankEruption(origin: THREE.Vector3, bankSide: -1 | 1): void {
    const inward = -bankSide;
    // Heavy snow chunks & powder plumes blasting inward onto the slope
    for (let i = 0; i < 36; i++) {
      const p = this.burstPool[this.burstCursor];
      this.burstCursor = (this.burstCursor + 1) % this.burstMax;
      p.x = origin.x + (Math.random() - 0.5) * 1.4;
      p.y = origin.y + 0.25 + Math.random() * 1.6;
      p.z = origin.z + (Math.random() - 0.5) * 1.8;
      p.vx = inward * (5.2 + Math.random() * 8.5) + (Math.random() - 0.5) * 3.0;
      p.vy = 4.2 + Math.random() * 7.8;
      p.vz = (Math.random() - 0.5) * 6.5;
      p.maxLife = 0.48 + Math.random() * 0.42;
      p.life = p.maxLife;
    }

    // Frosty cyan-white ice mist sparks signaling the ambush burst
    for (let i = 0; i < 18; i++) {
      const idx = this.trailCursor;
      this.trailCursor = (this.trailCursor + 1) % this.trailMax;
      const p = this.trailPool[idx];
      p.x = origin.x + (Math.random() - 0.5) * 1.1;
      p.y = origin.y + 0.5 + Math.random() * 1.8;
      p.z = origin.z + (Math.random() - 0.5) * 1.2;
      p.vx = inward * (4.0 + Math.random() * 6.2);
      p.vy = 2.6 + Math.random() * 4.8;
      p.vz = (Math.random() - 0.5) * 4.2;
      p.maxLife = 0.36 + Math.random() * 0.32;
      p.life = p.maxLife;

      const isAmber = i % 4 === 0;
      this.trailColors[idx * 3] = isAmber ? 1.0 : 0.72;
      this.trailColors[idx * 3 + 1] = isAmber ? 0.52 : 0.94;
      this.trailColors[idx * 3 + 2] = isAmber ? 0.26 : 1.0;
    }
    this.trailPoints.geometry.attributes.color.needsUpdate = true;
  }

  /**
   * Dramatic sweeping snow-burst shockwave rushing forward from behind when the avalanche surges dangerously close.
   */
  public emitAvalancheShockwave(runnerPos: THREE.Vector3, intensity = 1.0): void {
    const power = Math.max(0.45, Math.min(1.4, intensity));
    const snowCount = Math.round(32 * power);
    for (let i = 0; i < snowCount; i++) {
      const p = this.burstPool[this.burstCursor];
      this.burstCursor = (this.burstCursor + 1) % this.burstMax;
      const spreadX = (Math.random() - 0.5) * 13.5;
      p.x = runnerPos.x + spreadX;
      p.y = runnerPos.y + 0.3 + Math.random() * 3.8;
      p.z = runnerPos.z + 2.6 + Math.random() * 5.2;
      p.vx = spreadX * 0.45 + (Math.random() - 0.5) * 4.5;
      p.vy = (2.8 + Math.random() * 5.2) * power;
      // Blast forward (-Z) past the mountaineer & camera like a concussive powder front!
      p.vz = -(14.0 + Math.random() * 16.0) * power;
      p.maxLife = 0.42 + Math.random() * 0.34;
      p.life = p.maxLife;
    }

    // Crisp glacial-crimson pressure mist motes framing the shockwave surge
    const sparkCount = Math.round(20 * power);
    for (let i = 0; i < sparkCount; i++) {
      const idx = this.trailCursor;
      this.trailCursor = (this.trailCursor + 1) % this.trailMax;
      const p = this.trailPool[idx];
      const side = i % 2 === 0 ? 1 : -1;
      p.x = runnerPos.x + side * (2.2 + Math.random() * 5.2);
      p.y = runnerPos.y + 0.6 + Math.random() * 3.6;
      p.z = runnerPos.z + 1.8 + Math.random() * 4.0;
      p.vx = side * (2.2 + Math.random() * 3.5);
      p.vy = 1.8 + Math.random() * 3.4;
      p.vz = -(16.0 + Math.random() * 14.0) * power;
      p.maxLife = 0.32 + Math.random() * 0.28;
      p.life = p.maxLife;

      const isDangerTint = i % 3 === 0;
      this.trailColors[idx * 3] = isDangerTint ? 1.0 : 0.78;
      this.trailColors[idx * 3 + 1] = isDangerTint ? 0.42 : 0.94;
      this.trailColors[idx * 3 + 2] = isDangerTint ? 0.32 : 1.0;
    }
    this.trailPoints.geometry.attributes.color.needsUpdate = true;
  }

  public update(
    dt: number,
    anchor: THREE.Vector3,
    runnerSpeed: number,
    proximity01: number,
    rushIntensity = 0,
    weatherStorm01 = 0,
    weatherWhiteout01 = 0
  ): void {
    const storm = Math.max(0, Math.min(1, weatherStorm01));
    const whiteout = Math.max(0, Math.min(1, weatherWhiteout01));
    const weatherTotal = Math.min(1, storm * 0.65 + whiteout);

    // Dynamic snow particle density/scale: crisp light diamond-dust in clear sunlight -> thick blizzard -> intense whiteout
    this.snowMat.size = 0.28 + storm * 0.14 + whiteout * 0.22;
    this.snowMat.opacity = Math.min(0.96, 0.56 + storm * 0.22 + whiteout * 0.28);

    const windX = 4.2 + proximity01 * 11.0 + rushIntensity * 12.5 + storm * 12.0 + whiteout * 22.0;
    const fallY = 5.4 + proximity01 * 4.4 + rushIntensity * 3.8 + storm * 4.2 + whiteout * 3.2;
    const sweepZ =
      runnerSpeed * (0.34 + rushIntensity * 0.44 + weatherTotal * 0.22) +
      proximity01 * 16.0 +
      rushIntensity * 15.0 +
      storm * 8.0 +
      whiteout * 18.0;

    for (let i = 0; i < this.snowCount; i++) {
      const idx = i * 3;
      let x = this.snowPositions[idx] + windX * dt;
      let y = this.snowPositions[idx + 1] - fallY * dt;
      let z = this.snowPositions[idx + 2] + sweepZ * dt;

      if (x - anchor.x > 23) x -= 46;
      if (x - anchor.x < -23) x += 46;
      if (y - anchor.y < -5) y += 22;
      if (y - anchor.y > 17) y -= 22;
      if (z - anchor.z > 21) z -= 54;
      if (z - anchor.z < -33) z += 54;

      this.snowPositions[idx] = x;
      this.snowPositions[idx + 1] = y;
      this.snowPositions[idx + 2] = z;
    }
    this.snowPoints.geometry.attributes.position.needsUpdate = true;

    // Fast horizontal blizzard gust streaks (barely visible in clear sun, roaring sheets in whiteout!)
    const bWindX = windX * (1.85 + whiteout * 0.9) + 5.0 + whiteout * 16.0;
    const bFallY = fallY * (0.62 - whiteout * 0.25);
    const bSweepZ = sweepZ * 1.45 + 10.0 + whiteout * 14.0;
    this.blizzardMat.size = 0.56 + storm * 0.24 + whiteout * 0.46;
    this.blizzardMat.opacity = Math.min(
      0.92,
      0.12 + proximity01 * 0.26 + rushIntensity * 0.28 + storm * 0.34 + whiteout * 0.54
    );

    for (let i = 0; i < this.blizzardCount; i++) {
      const idx = i * 3;
      let x = this.blizzardPositions[idx] + bWindX * dt;
      let y = this.blizzardPositions[idx + 1] - bFallY * dt;
      let z = this.blizzardPositions[idx + 2] + bSweepZ * dt;

      if (x - anchor.x > 19) x -= 38;
      if (x - anchor.x < -19) x += 38;
      if (y - anchor.y < -3) y += 16;
      if (y - anchor.y > 13) y -= 16;
      if (z - anchor.z > 16) z -= 44;
      if (z - anchor.z < -28) z += 44;

      this.blizzardPositions[idx] = x;
      this.blizzardPositions[idx + 1] = y;
      this.blizzardPositions[idx + 2] = z;
    }
    this.blizzardPoints.geometry.attributes.position.needsUpdate = true;

    for (let i = 0; i < this.burstMax; i++) {
      const p = this.burstPool[i];
      const idx = i * 3;
      if (p.life > 0) {
        p.life -= dt;
        p.vy -= 14.5 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        this.burstPositions[idx] = p.x;
        this.burstPositions[idx + 1] = p.y;
        this.burstPositions[idx + 2] = p.z;
      } else {
        this.burstPositions[idx + 1] = -9999;
      }
    }
    this.burstPoints.geometry.attributes.position.needsUpdate = true;

    for (let i = 0; i < this.trailMax; i++) {
      const p = this.trailPool[i];
      const idx = i * 3;
      if (p.life > 0) {
        p.life -= dt;
        p.vy -= 4.0 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        this.trailPositions[idx] = p.x;
        this.trailPositions[idx + 1] = p.y;
        this.trailPositions[idx + 2] = p.z;
      } else {
        this.trailPositions[idx + 1] = -9999;
      }
    }
    this.trailPoints.geometry.attributes.position.needsUpdate = true;

    // Update frost breath vapor puffs
    for (let i = 0; i < this.breathMax; i++) {
      const p = this.breathPool[i];
      const idx = i * 3;
      if (p.life > 0) {
        p.life -= dt;
        p.vx += (storm * 2.2 + whiteout * 4.5) * dt;
        p.vy *= Math.max(0, 1 - dt * 1.1);
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        this.breathPositions[idx] = p.x;
        this.breathPositions[idx + 1] = p.y;
        this.breathPositions[idx + 2] = p.z;
      } else {
        this.breathPositions[idx + 1] = -9999;
      }
    }
    this.breathPoints.geometry.attributes.position.needsUpdate = true;

    // Update shivering cold-air frost crystal motes
    for (let i = 0; i < this.frostMoteMax; i++) {
      const p = this.frostMotePool[i];
      const idx = i * 3;
      if (p.life > 0) {
        p.life -= dt;
        p.vx += (storm * 3.0 + whiteout * 5.2) * dt;
        p.vy -= 1.6 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        this.frostMotePositions[idx] = p.x;
        this.frostMotePositions[idx + 1] = p.y;
        this.frostMotePositions[idx + 2] = p.z;
      } else {
        this.frostMotePositions[idx + 1] = -9999;
      }
    }
    this.frostMotePoints.geometry.attributes.position.needsUpdate = true;

    // 4. 3D Velocity Wind-Streak Needles flying past the runner at high speed / Turbo / Whiteout
    const speedFactor = Math.max(0, Math.min(1, (runnerSpeed - 22) / 30));
    const streakVis = Math.min(
      0.72,
      speedFactor * 0.30 + rushIntensity * 0.42 + proximity01 * 0.12 + storm * 0.14 + whiteout * 0.38
    );
    this.windStreakMat.opacity = streakVis;
    this.windStreakMesh.visible = streakVis > 0.03;
    if (this.windStreakMesh.visible) {
      const streakVel = runnerSpeed * 1.45 + rushIntensity * 42.0 + whiteout * 24.0;
      for (let i = 0; i < this.windStreakCount; i++) {
        const ws = this.windStreaks[i];
        ws.z += streakVel * ws.speedMul * dt;
        if (ws.z > 10) {
          ws.z -= 54;
          const side = i % 2 === 0 ? 1 : -1;
          ws.x = side * (2.6 + Math.random() * 8.5);
          ws.y = 0.6 + Math.random() * 6.5;
        }
        this.streakDummy.position.set(anchor.x + ws.x, anchor.y + ws.y, anchor.z + ws.z);
        this.streakDummy.rotation.set(0.14, whiteout * 0.22, 0);
        this.streakDummy.scale.set(
          1,
          1,
          ws.len * (0.85 + speedFactor * 0.9 + rushIntensity * 0.9 + whiteout * 0.65)
        );
        this.streakDummy.updateMatrix();
        this.windStreakMesh.setMatrixAt(i, this.streakDummy.matrix);
      }
      this.windStreakMesh.instanceMatrix.needsUpdate = true;
    }
  }

  public reset(anchor: THREE.Vector3): void {
    for (let i = 0; i < this.snowCount; i++) {
      this.snowPositions[i * 3] = anchor.x + (Math.random() - 0.5) * 46;
      this.snowPositions[i * 3 + 1] = anchor.y + Math.random() * 20 - 3;
      this.snowPositions[i * 3 + 2] = anchor.z + (Math.random() - 0.5) * 54;
    }
    this.snowPoints.geometry.attributes.position.needsUpdate = true;

    for (let i = 0; i < this.blizzardCount; i++) {
      this.blizzardPositions[i * 3] = anchor.x + (Math.random() - 0.5) * 38;
      this.blizzardPositions[i * 3 + 1] = anchor.y + Math.random() * 14 - 2;
      this.blizzardPositions[i * 3 + 2] = anchor.z + (Math.random() - 0.5) * 44;
    }
    this.blizzardPoints.geometry.attributes.position.needsUpdate = true;

    for (let i = 0; i < this.burstMax; i++) {
      this.burstPool[i].life = 0;
      this.burstPositions[i * 3 + 1] = -9999;
    }
    this.burstPoints.geometry.attributes.position.needsUpdate = true;

    for (let i = 0; i < this.trailMax; i++) {
      this.trailPool[i].life = 0;
      this.trailPositions[i * 3 + 1] = -9999;
    }
    this.trailPoints.geometry.attributes.position.needsUpdate = true;

    for (let i = 0; i < this.breathMax; i++) {
      this.breathPool[i].life = 0;
      this.breathPositions[i * 3 + 1] = -9999;
    }
    this.breathPoints.geometry.attributes.position.needsUpdate = true;

    for (let i = 0; i < this.frostMoteMax; i++) {
      this.frostMotePool[i].life = 0;
      this.frostMotePositions[i * 3 + 1] = -9999;
    }
    this.frostMotePoints.geometry.attributes.position.needsUpdate = true;

    this.windStreakMat.opacity = 0;
    this.windStreakMesh.visible = false;
  }
}
