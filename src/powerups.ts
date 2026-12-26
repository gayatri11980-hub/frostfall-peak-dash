import * as THREE from 'three';
import { PowerupKind } from './types';
import {
  CHUNK_LENGTH,
  getSlopeJumpZoneForChunk,
  isCaveDistance,
  isInsideJumpZoneBuffer,
  isWaterfallDistance,
  trackWorldPos,
  trackYaw,
} from './track';

interface PowerupEntity {
  kind: PowerupKind;
  s: number;
  lateral: number;
  group: THREE.Group;
  modelPivot: THREE.Group;
  auraRing: THREE.Mesh;
  collected: boolean;
  phase: number;
}

interface RampEntity {
  s: number;
  lateral: number;
  halfWidth: number;
  group: THREE.Group;
  triggered: boolean;
  jumpZoneKind: 'standard' | 'chasm' | 'boulderField';
}

interface CrystalEntity {
  s: number;
  lateral: number;
  group: THREE.Group;
  shardMesh: THREE.Mesh;
  haloMesh: THREE.Mesh;
  collected: boolean;
  phase: number;
}

export interface PowerupUpdateEvents {
  collectedKind: PowerupKind | null;
  collectedPos: THREE.Vector3 | null;
  hitRampPos: THREE.Vector3 | null;
  hitRampKind: 'standard' | 'chasm' | 'boulderField' | null;
  collectedCrystals: THREE.Vector3[];
}

export class PowerupManager {
  private scene: THREE.Scene;
  private items: PowerupEntity[] = [];
  private ramps: RampEntity[] = [];
  private crystals: CrystalEntity[] = [];

  private iceSkatesTemplate: THREE.Object3D | null = null;
  private speedBootsTemplate: THREE.Object3D | null = null;
  private snowboardTemplate: THREE.Object3D | null = null;
  private hangGliderTemplate: THREE.Object3D | null = null;
  private flareGunTemplate: THREE.Object3D | null = null;

  private nextSpawnS = 62;
  private nextRampS = 95;
  private nextCrystalClusterS = 148;
  private spawnToggle = 0;
  private snowboardSpawnedOnce = false;
  private hangGliderSpawnedOnce = false;
  private flareGunSpawnedOnce = false;
  private elapsed = 0;

  // Shared glowing aura geometries & materials
  private ringGeo = new THREE.RingGeometry(0.68, 1.05, 24);
  private beamGeo = new THREE.CylinderGeometry(0.58, 0.88, 2.4, 12, 1, true);
  private skateRingMat = new THREE.MeshBasicMaterial({
    color: 0x38e8ff,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private skateBeamMat = new THREE.MeshBasicMaterial({
    color: 0x38e8ff,
    transparent: true,
    opacity: 0.22,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private bootsRingMat = new THREE.MeshBasicMaterial({
    color: 0xff8c24,
    transparent: true,
    opacity: 0.88,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private bootsBeamMat = new THREE.MeshBasicMaterial({
    color: 0xff7b29,
    transparent: true,
    opacity: 0.24,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private boardRingMat = new THREE.MeshBasicMaterial({
    color: 0xd946ef,
    transparent: true,
    opacity: 0.92,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private boardBeamMat = new THREE.MeshBasicMaterial({
    color: 0xc026d3,
    transparent: true,
    opacity: 0.28,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private gliderRingMat = new THREE.MeshBasicMaterial({
    color: 0x2ef2b8,
    transparent: true,
    opacity: 0.95,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private gliderBeamMat = new THREE.MeshBasicMaterial({
    color: 0xffd166,
    transparent: true,
    opacity: 0.34,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private flareRingMat = new THREE.MeshBasicMaterial({
    color: 0xff3b1f,
    transparent: true,
    opacity: 0.95,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private flareBeamMat = new THREE.MeshBasicMaterial({
    color: 0xff7a29,
    transparent: true,
    opacity: 0.36,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // Snow/ice ramp & wide chasm/boulder-field launch kicker geometries & materials
  private rampWedgeGeo: THREE.BufferGeometry;
  private wideRampWedgeGeo: THREE.BufferGeometry;
  private rampSnowMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#eef8ff'),
    roughness: 0.28,
    metalness: 0.08,
    clearcoat: 0.72,
    clearcoatRoughness: 0.12,
    flatShading: true,
  });
  private rampIceMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#8be8ff'),
    emissive: new THREE.Color('#0c5480'),
    emissiveIntensity: 0.35,
    roughness: 0.12,
    metalness: 0.22,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    flatShading: true,
  });
  private rampStripeMat = new THREE.MeshBasicMaterial({
    color: 0xe879f9,
  });
  private rampCyanMat = new THREE.MeshBasicMaterial({
    color: 0x38e8ff,
  });
  private rampAmberMat = new THREE.MeshBasicMaterial({
    color: 0xffb703,
  });
  private rampPoleGeo = new THREE.CylinderGeometry(0.06, 0.06, 2.5, 6);
  private rampFlagGeo = new THREE.ConeGeometry(0.32, 0.82, 4);
  private rampStripeGeo = new THREE.BoxGeometry(2.6, 0.08, 0.32);
  private wideRampStripeGeo = new THREE.BoxGeometry(7.2, 0.09, 0.38);
  private spawnedZoneChunks = new Set<number>();

  // Collectible Cave Ice Crystal shared geometries & materials
  private crystalGeo = new THREE.OctahedronGeometry(0.52, 0);
  private crystalHaloGeo = new THREE.RingGeometry(0.42, 0.68, 16);
  private crystalMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#7cf6ff'),
    emissive: new THREE.Color('#00e5ff'),
    emissiveIntensity: 1.45,
    roughness: 0.12,
    metalness: 0.25,
    flatShading: true,
  });
  private crystalHaloMat = new THREE.MeshBasicMaterial({
    color: 0x38f2ff,
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.ringGeo.rotateX(-Math.PI / 2);
    this.crystalHaloGeo.rotateX(-Math.PI / 2);
    this.rampWedgeGeo = this.createRampWedgeGeometry(3.4, 1.35, 5.4);
    this.wideRampWedgeGeo = this.createRampWedgeGeometry(8.4, 1.65, 6.2);
  }

  private createRampWedgeGeometry(width: number, height: number, length: number): THREE.BufferGeometry {
    const hw = width * 0.5;
    const hl = length * 0.5;
    // Front low lip at +hl (player approaches from +Z toward -Z), tall launch lip at -hl
    const verts = new Float32Array([
      // Bottom quad (y = 0)
      -hw, 0, hl,
       hw, 0, hl,
       hw, 0, -hl,
      -hw, 0, -hl,
      // Top launch edge (y = height at -hl)
      -hw, height, -hl,
       hw, height, -hl,
    ]);
    const indices = [
      // Sloped top deck
      0, 1, 5,
      0, 5, 4,
      // Back vertical face (at -hl)
      3, 4, 5,
      3, 5, 2,
      // Left side triangle
      0, 4, 3,
      // Right side triangle
      1, 2, 5,
    ];
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  public setTemplates(
    iceSkates: THREE.Object3D,
    speedBoots: THREE.Object3D,
    snowboard?: THREE.Object3D,
    hangGlider?: THREE.Object3D,
    flareGun?: THREE.Object3D
  ): void {
    this.iceSkatesTemplate = this.normalizeTemplate(iceSkates, 1.25);
    this.speedBootsTemplate = this.normalizeTemplate(speedBoots, 1.25);
    if (snowboard) {
      this.snowboardTemplate = this.normalizeTemplate(snowboard, 1.65);
    }
    if (hangGlider) {
      this.hangGliderTemplate = this.normalizeTemplate(hangGlider, 2.35);
    }
    if (flareGun) {
      this.flareGunTemplate = this.normalizeTemplate(flareGun, 1.55);
    }
  }

  private normalizeTemplate(src: THREE.Object3D, targetSize: number): THREE.Group {
    const wrapper = new THREE.Group();
    const clone = src.clone();
    clone.traverse((c) => {
      if (c instanceof THREE.Mesh) {
        c.castShadow = true;
        c.receiveShadow = false;
      }
    });
    const box = new THREE.Box3().setFromObject(clone);
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);
    const maxDim = Math.max(size.x, size.y, size.z, 0.01);
    const scale = targetSize / maxDim;
    clone.position.sub(center);
    wrapper.add(clone);
    wrapper.scale.setScalar(scale);
    return wrapper;
  }

  public reset(startS = 0): void {
    for (const item of this.items) {
      this.scene.remove(item.group);
    }
    this.items = [];

    for (const r of this.ramps) {
      this.scene.remove(r.group);
    }
    this.ramps = [];

    for (const c of this.crystals) {
      this.scene.remove(c.group);
    }
    this.crystals = [];

    this.nextSpawnS = Math.max(62, startS + 42);
    this.nextRampS = Math.max(95, startS + 55);
    this.nextCrystalClusterS = Math.max(148, startS + 14);
    this.spawnToggle = 0;
    this.snowboardSpawnedOnce = false;
    this.hangGliderSpawnedOnce = false;
    this.flareGunSpawnedOnce = false;
    this.spawnedZoneChunks.clear();
  }

  public spawnRampAhead(playerS: number, lateral = 0): void {
    const s = playerS + 22;
    this.spawnRampAt(s, lateral, 'standard');
  }

  public spawnHangGliderAhead(playerS: number, lateral = 0): void {
    this.spawnKindAt(playerS + 24, lateral, 'hangGlider');
  }

  public spawnFlareGunAhead(playerS: number, lateral = 0): void {
    this.spawnKindAt(playerS + 22, lateral, 'flareGun');
  }

  public update(
    dt: number,
    playerS: number,
    playerLateral: number,
    playerJumpY: number,
    isPlaying: boolean,
    isSnowboarding = false
  ): PowerupUpdateEvents {
    this.elapsed += dt;
    let collectedKind: PowerupKind | null = null;
    let collectedPos: THREE.Vector3 | null = null;
    let hitRampPos: THREE.Vector3 | null = null;
    let hitRampKind: 'standard' | 'chasm' | 'boulderField' | null = null;
    const collectedCrystals: THREE.Vector3[] = [];

    // 1. Spawn power-ups ahead up to 140m (avoid placing directly over an open chasm)
    const horizon = playerS + 140;
    while (this.nextSpawnS < horizon) {
      if (!isInsideJumpZoneBuffer(this.nextSpawnS)) {
        this.spawnAt(this.nextSpawnS);
      }
      this.nextSpawnS += 64 + Math.random() * 26;
    }

    // 2a. Deterministically spawn wide forgiving snow/ice launch ramps for every Chasm & Boulder-Field Jump Zone
    const minChunk = Math.max(1, Math.floor((playerS - 18) / CHUNK_LENGTH));
    const maxChunk = Math.floor(horizon / CHUNK_LENGTH);
    for (let c = minChunk; c <= maxChunk; c++) {
      if (this.spawnedZoneChunks.has(c)) continue;
      const zone = getSlopeJumpZoneForChunk(c);
      if (zone && zone.rampS >= playerS - 12) {
        this.spawnedZoneChunks.add(c);
        this.spawnRampAt(zone.rampS, 0, zone.kind);
      }
    }

    // 2b. Spawn optional bonus snow ramps/kickers on open slopes (more frequent during Snowboard mode)
    if (isSnowboarding) {
      const hasUpcomingRamp = this.ramps.some((r) => r.s > playerS + 6 && r.s < playerS + 52);
      if (!hasUpcomingRamp && this.nextRampS > playerS + 46) {
        this.nextRampS = playerS + 34;
      }
    }
    while (this.nextRampS < horizon) {
      if (
        !isCaveDistance(this.nextRampS) &&
        !isCaveDistance(this.nextRampS + 14) &&
        !isWaterfallDistance(this.nextRampS) &&
        !isInsideJumpZoneBuffer(this.nextRampS)
      ) {
        const lanes = [-2.4, 0, 2.4];
        const lat = lanes[Math.floor(Math.random() * lanes.length)];
        this.spawnRampAt(this.nextRampS, lat, 'standard');
      }
      this.nextRampS += isSnowboarding
        ? 40 + Math.random() * 14
        : 86 + Math.random() * 34;
    }

    // 3. Spawn collectible glowing ice crystal arcs exclusively inside icy cave sections!
    while (this.nextCrystalClusterS < horizon) {
      if (isCaveDistance(this.nextCrystalClusterS) && isCaveDistance(this.nextCrystalClusterS + 12)) {
        this.spawnCaveCrystalArc(this.nextCrystalClusterS);
        this.nextCrystalClusterS += 24 + Math.random() * 8;
      } else {
        // Step forward cleanly until we reach the next cave
        this.nextCrystalClusterS += 14;
      }
    }

    // Update power-up pickups
    for (let i = this.items.length - 1; i >= 0; i--) {
      const item = this.items[i];
      if (item.collected || item.s < playerS - 28) {
        this.scene.remove(item.group);
        this.items.splice(i, 1);
        continue;
      }

      // Floating bob + crisp rotation (hang glider hovers higher; flare gun pulses briskly)
      const isGlider = item.kind === 'hangGlider';
      const isFlare = item.kind === 'flareGun';
      const bob = Math.sin(this.elapsed * (isGlider ? 3.2 : isFlare ? 4.4 : 3.8) + item.phase) * (isGlider ? 0.32 : 0.24);
      item.modelPivot.position.y = (isGlider ? 1.58 : isFlare ? 1.28 : 1.15) + bob;
      item.modelPivot.rotation.y += dt * (isGlider ? 1.65 : isFlare ? 2.6 : item.kind === 'snowboard' ? 2.8 : 2.4);
      if (isGlider) {
        item.modelPivot.rotation.z = Math.sin(this.elapsed * 2.4 + item.phase) * 0.22;
      }

      // Pulsing glowing ground halo
      const pulse = 1.0 + Math.sin(this.elapsed * (isFlare ? 6.4 : 5.2) + item.phase) * (isGlider || isFlare ? 0.2 : 0.14);
      item.auraRing.scale.setScalar(isGlider ? pulse * 1.28 : isFlare ? pulse * 1.15 : pulse);

      if (!isPlaying) continue;

      const ds = Math.abs(item.s - playerS);
      const dl = Math.abs(item.lateral - playerLateral);
      if (ds < (isGlider ? 2.6 : 2.25) && dl < (isGlider ? 1.85 : 1.55) && playerJumpY < 3.0) {
        item.collected = true;
        collectedKind = item.kind;
        collectedPos = item.group.position.clone().add(new THREE.Vector3(0, 1.2, 0));
        this.scene.remove(item.group);
        this.items.splice(i, 1);
      }
    }

    // Update snow/ice ramps & chasm kickers
    for (let i = this.ramps.length - 1; i >= 0; i--) {
      const ramp = this.ramps[i];
      if (ramp.s < playerS - 30) {
        this.scene.remove(ramp.group);
        this.ramps.splice(i, 1);
        continue;
      }

      if (!isPlaying || ramp.triggered) continue;

      const isWide = ramp.jumpZoneKind !== 'standard';
      const ds = Math.abs(ramp.s - playerS);
      const dl = Math.abs(ramp.lateral - playerLateral);
      if (ds < (isWide ? 3.2 : 2.5) && dl < ramp.halfWidth + (isWide ? 0.65 : 0.35) && playerJumpY < 1.5) {
        ramp.triggered = true;
        hitRampPos = trackWorldPos(ramp.s, playerLateral, isWide ? 1.55 : 1.15);
        hitRampKind = ramp.jumpZoneKind;
      }
    }

    // Update collectible cave ice crystals
    for (let i = this.crystals.length - 1; i >= 0; i--) {
      const c = this.crystals[i];
      if (c.collected || c.s < playerS - 24) {
        this.scene.remove(c.group);
        this.crystals.splice(i, 1);
        continue;
      }

      const bob = Math.sin(this.elapsed * 4.4 + c.phase) * 0.18;
      c.shardMesh.position.y = 1.05 + bob;
      c.shardMesh.rotation.y += dt * 3.1;
      const haloScale = 0.92 + Math.sin(this.elapsed * 6.0 + c.phase) * 0.16;
      c.haloMesh.scale.setScalar(haloScale);

      if (!isPlaying) continue;

      const ds = Math.abs(c.s - playerS);
      const dl = Math.abs(c.lateral - playerLateral);
      if (ds < 1.95 && dl < 1.48 && playerJumpY < 2.3) {
        c.collected = true;
        collectedCrystals.push(c.group.position.clone().add(new THREE.Vector3(0, 1.0, 0)));
        this.scene.remove(c.group);
        this.crystals.splice(i, 1);
      }
    }

    return { collectedKind, collectedPos, hitRampPos, hitRampKind, collectedCrystals };
  }

  private spawnAt(s: number): void {
    if (!this.iceSkatesTemplate || !this.speedBootsTemplate) return;

    const inCave = isCaveDistance(s);
    const approachingCave = isCaveDistance(s + 32);
    let kind: PowerupKind;

    // Rare Rescue Flare Gun pickup (guaranteed once around 4th spawn, ~14% rare roll thereafter)
    if (
      this.flareGunTemplate &&
      ((!this.flareGunSpawnedOnce && this.spawnToggle >= 3) || (this.spawnToggle >= 2 && Math.random() < 0.14))
    ) {
      kind = 'flareGun';
      this.flareGunSpawnedOnce = true;
    } else if (
      // Rare Hang Glider pickup exclusively on open mountain slopes with clear airspace ahead
      !inCave &&
      !approachingCave &&
      this.hangGliderTemplate &&
      ((!this.hangGliderSpawnedOnce && this.spawnToggle >= 4) || (this.spawnToggle >= 3 && Math.random() < 0.13))
    ) {
      kind = 'hangGlider';
      this.hangGliderSpawnedOnce = true;
    } else if (
      // Rare Secret Snowboard power-up on open slopes (guaranteed on 3rd open spawn if not yet seen)
      !inCave &&
      this.snowboardTemplate &&
      ((!this.snowboardSpawnedOnce && this.spawnToggle >= 2) || Math.random() < 0.22)
    ) {
      kind = 'snowboard';
      this.snowboardSpawnedOnce = true;
    } else {
      kind =
        this.spawnToggle % 2 === 0
          ? Math.random() < 0.85
            ? 'iceSkates'
            : 'speedBoots'
          : Math.random() < 0.85
            ? 'speedBoots'
            : 'iceSkates';
    }
    this.spawnToggle++;

    // Place rare pickups slightly toward the outer ridge for a rewarding pickup feel
    const lanes =
      kind === 'hangGlider' || kind === 'flareGun'
        ? [-2.6, 0, 2.6]
        : kind === 'snowboard'
          ? [-3.5, 3.5, -2.4, 2.4]
          : [-3.2, -1.1, 1.1, 3.2];
    const lateral = lanes[Math.floor(Math.random() * lanes.length)];
    this.spawnKindAt(s, lateral, kind);
  }

  private spawnKindAt(s: number, lateral: number, kind: PowerupKind): void {
    const template =
      kind === 'flareGun' && this.flareGunTemplate
        ? this.flareGunTemplate
        : kind === 'hangGlider' && this.hangGliderTemplate
          ? this.hangGliderTemplate
          : kind === 'snowboard' && this.snowboardTemplate
            ? this.snowboardTemplate
            : kind === 'iceSkates'
              ? this.iceSkatesTemplate
              : this.speedBootsTemplate;
    if (!template) return;

    const group = new THREE.Group();
    const pos = trackWorldPos(s, lateral, 0.08);
    group.position.copy(pos);

    const ringMat =
      kind === 'flareGun'
        ? this.flareRingMat
        : kind === 'hangGlider'
          ? this.gliderRingMat
          : kind === 'snowboard'
            ? this.boardRingMat
            : kind === 'iceSkates'
              ? this.skateRingMat
              : this.bootsRingMat;
    const beamMat =
      kind === 'flareGun'
        ? this.flareBeamMat
        : kind === 'hangGlider'
          ? this.gliderBeamMat
          : kind === 'snowboard'
            ? this.boardBeamMat
            : kind === 'iceSkates'
              ? this.skateBeamMat
              : this.bootsBeamMat;

    const auraRing = new THREE.Mesh(this.ringGeo, ringMat);
    auraRing.position.y = 0.08;
    auraRing.rotation.x = 0.22; // Match downhill slope slightly
    group.add(auraRing);

    const auraBeam = new THREE.Mesh(this.beamGeo, beamMat);
    auraBeam.position.y = kind === 'hangGlider' ? 1.7 : kind === 'flareGun' ? 1.55 : 1.2;
    if (kind === 'hangGlider') {
      auraBeam.scale.set(1.25, 1.45, 1.25);
    } else if (kind === 'flareGun') {
      auraBeam.scale.set(1.12, 1.32, 1.12);
    }
    group.add(auraBeam);

    const modelPivot = new THREE.Group();
    const clone = template.clone();
    if (kind === 'snowboard') {
      // Tilt the floating snowboard at an iconic hero angle so it reads unmistakably from afar
      clone.rotation.x = 0.42;
      clone.rotation.z = 0.22;
    } else if (kind === 'hangGlider') {
      // Pitch nose slightly upward so the glowing delta wing reads clearly from downhill approach
      clone.rotation.x = 0.24;
    } else if (kind === 'flareGun') {
      // Hero tilted silhouette so the crimson flare barrel & yellow grip pop cleanly
      clone.rotation.z = 0.26;
      clone.rotation.x = -0.18;
    }
    modelPivot.add(clone);
    modelPivot.position.y = kind === 'hangGlider' ? 1.58 : kind === 'flareGun' ? 1.28 : 1.15;
    group.add(modelPivot);

    this.scene.add(group);
    this.items.push({
      kind,
      s,
      lateral,
      group,
      modelPivot,
      auraRing,
      collected: false,
      phase: Math.random() * Math.PI * 2,
    });
  }

  private spawnRampAt(
    s: number,
    lateral: number,
    jumpZoneKind: 'standard' | 'chasm' | 'boulderField' = 'standard'
  ): void {
    const isWide = jumpZoneKind !== 'standard';
    const group = new THREE.Group();
    const pos = trackWorldPos(s, lateral, -0.05);
    group.position.copy(pos);
    group.rotation.y = trackYaw(s);

    const wedge = new THREE.Mesh(
      isWide ? this.wideRampWedgeGeo : this.rampWedgeGeo,
      jumpZoneKind === 'chasm' ? this.rampIceMat : this.rampSnowMat
    );
    wedge.castShadow = true;
    wedge.receiveShadow = true;
    group.add(wedge);

    const rampH = isWide ? 1.65 : 1.35;
    const rampL = isWide ? 6.2 : 5.4;
    const halfW = isWide ? 4.2 : 1.85;
    const stripeGeo = isWide ? this.wideRampStripeGeo : this.rampStripeGeo;

    // High-contrast glowing chevron stripes along the sloped launch face
    for (let i = 0; i < 3; i++) {
      const t = (i + 0.6) / 3.2;
      const stripeMat = isWide
        ? i % 2 === 0
          ? this.rampAmberMat
          : this.rampCyanMat
        : i % 2 === 0
          ? this.rampStripeMat
          : this.rampCyanMat;
      const stripe = new THREE.Mesh(stripeGeo, stripeMat);
      stripe.position.set(0, t * rampH + 0.06, rampL * 0.5 - t * rampL);
      stripe.rotation.x = Math.atan2(rampH, rampL);
      group.add(stripe);
    }

    // Twin alpine launch beacons framing the ramp lip
    const flagMat = isWide ? this.rampAmberMat : this.rampStripeMat;
    for (const side of [-1, 1] as const) {
      const pole = new THREE.Mesh(this.rampPoleGeo, this.rampSnowMat);
      pole.position.set(side * (halfW + 0.1), isWide ? 1.45 : 1.1, -(rampL * 0.5 - 0.25));
      group.add(pole);

      const flag = new THREE.Mesh(this.rampFlagGeo, flagMat);
      flag.position.set(side * (halfW + 0.1), isWide ? 2.75 : 2.25, -(rampL * 0.5 - 0.25));
      flag.rotation.z = -side * Math.PI * 0.45;
      group.add(flag);
    }

    this.scene.add(group);
    this.ramps.push({
      s,
      lateral,
      halfWidth: halfW,
      group,
      triggered: false,
      jumpZoneKind,
    });
  }

  private spawnCaveCrystalArc(startS: number): void {
    const lanes = [-3.0, -1.0, 1.0, 3.0];
    const baseLane = lanes[Math.floor(Math.random() * lanes.length)];
    const count = 4;

    for (let i = 0; i < count; i++) {
      const s = startS + i * 3.4;
      if (!isCaveDistance(s)) break;
      const group = new THREE.Group();
      const pos = trackWorldPos(s, baseLane, 0.04);
      group.position.copy(pos);

      const shardMesh = new THREE.Mesh(this.crystalGeo, this.crystalMat);
      shardMesh.scale.set(0.75, 1.48, 0.75);
      shardMesh.position.y = 1.05;
      group.add(shardMesh);

      const haloMesh = new THREE.Mesh(this.crystalHaloGeo, this.crystalHaloMat);
      haloMesh.position.y = 0.12;
      haloMesh.rotation.x = 0.22;
      group.add(haloMesh);

      this.scene.add(group);
      this.crystals.push({
        s,
        lateral: baseLane,
        group,
        shardMesh,
        haloMesh,
        collected: false,
        phase: i * 0.55,
      });
    }
  }
}
