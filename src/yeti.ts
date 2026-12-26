import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { TRACK_HALF_WIDTH } from './types';
import { getSlopeJumpZoneAtS, isCaveDistance, isOverChasm, trackCenterX, trackWorldPos, trackY, trackYaw } from './track';

type YetiPhase = 'dormant' | 'entering' | 'bounding' | 'windup' | 'throwing' | 'retreating';
type SnowbankAmbushPhase = 'inactive' | 'dormant' | 'telegraph' | 'lunging' | 'blasted';

interface SnowbankYetiSlot {
  root: THREE.Group;
  yetiHolder: THREE.Group;
  snowbankMesh: THREE.Mesh;
  warningZoneMesh: THREE.Mesh;
  swipeArcMesh: THREE.Mesh;
  torso: THREE.Object3D | null;
  head: THREE.Object3D | null;
  jaw: THREE.Object3D | null;
  armL: THREE.Object3D | null;
  armR: THREE.Object3D | null;
  legL: THREE.Object3D | null;
  legR: THREE.Object3D | null;
  phase: SnowbankAmbushPhase;
  s: number;
  side: -1 | 1;
  currentLateral: number;
  swipeReach: number;
  lungeProgress: number;
  blastTimer: number;
  hitPlayer: boolean;
  dodgedPlayer: boolean;
  roared: boolean;
  swiped: boolean;
}

interface ThrownSnowball {
  mesh: THREE.Mesh;
  warningGroup: THREE.Group;
  shadowMesh: THREE.Mesh;
  ringMesh: THREE.Mesh;
  arcBeads: THREE.Mesh[];
  startPos: THREE.Vector3;
  targetS: number;
  targetLateral: number;
  elapsed: number;
  duration: number;
  peakHeight: number;
  landed: boolean;
  rollTimer: number;
  rollS: number;
  rollSpeed: number;
  radius: number;
  hitPlayer: boolean;
  dodgedPlayer: boolean;
}

export interface YetiEvents {
  roared: boolean;
  threwSnowball: boolean;
  snowballLandedPos: THREE.Vector3 | null;
  yetiLandedPos: THREE.Vector3 | null;
  snowballTrailPos: THREE.Vector3 | null;
  hitBySnowball: boolean;
  dodgedSnowball: boolean;
  yetiActive: boolean;
  snowballsActive: number;
  // Aggressive Snowbank Yeti Ambush events
  ambushEruptedPos: THREE.Vector3 | null;
  ambushEruptedSide: -1 | 1;
  ambushRoared: boolean;
  ambushSwiped: boolean;
  hitByAmbush: boolean;
  smashedAmbushPos: THREE.Vector3 | null;
  dodgedAmbush: boolean;
  snowbankYetisActive: number;
}

export class YetiHazardSystem {
  private scene: THREE.Scene;
  private yetiRoot = new THREE.Group();
  private model: THREE.Object3D | null = null;
  private hips: THREE.Object3D | null = null;
  private torso: THREE.Object3D | null = null;
  private head: THREE.Object3D | null = null;
  private jaw: THREE.Object3D | null = null;
  private armL: THREE.Object3D | null = null;
  private armR: THREE.Object3D | null = null;
  private legL: THREE.Object3D | null = null;
  private legR: THREE.Object3D | null = null;
  private handSnowball: THREE.Mesh;

  private phase: YetiPhase = 'dormant';
  private flankSide: -1 | 1 = 1;
  private yetiS = 0;
  private yetiLateral = TRACK_HALF_WIDTH + 2.2;
  private leapPhase = 0;
  private prevLeapSin = 0;
  private phaseTimer = 0;
  private encounterTimer = 0;
  private throwsRemaining = 0;
  private nextSpawnS = 84;
  private roarAnimTimer = 0;

  // Pooled Aggressive Snowbank Yeti Ambush Obstacles (High-Level Descents, Level 4+)
  private ambushSlots: SnowbankYetiSlot[] = [];
  private nextAmbushSpawnS = 62;
  private snowbankGeo: THREE.BufferGeometry;
  private snowbankMat: THREE.MeshStandardMaterial;
  private swipeZoneGeo: THREE.PlaneGeometry;
  private swipeZoneMat: THREE.MeshBasicMaterial;
  private swipeArcGeo: THREE.RingGeometry;
  private swipeArcMat: THREE.MeshBasicMaterial;

  // Pending throw target (telegraphed during windup)
  private pendingTargetS = 0;
  private pendingTargetLat = 0;
  private windupWarningGroup: THREE.Group;
  private windupRing: THREE.Mesh;
  private windupShadow: THREE.Mesh;
  private windupArcBeads: THREE.Mesh[] = [];

  private snowballs: ThrownSnowball[] = [];

  // Shared geometries & materials
  private snowballGeo = new THREE.IcosahedronGeometry(1.15, 1);
  private snowballMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#f0f8ff'),
    emissive: new THREE.Color('#2c6b9e'),
    emissiveIntensity: 0.25,
    roughness: 0.72,
    metalness: 0.04,
    flatShading: true,
  });
  private shadowGeo = new THREE.CircleGeometry(1.0, 20);
  private shadowMat = new THREE.MeshBasicMaterial({
    color: 0x071324,
    transparent: true,
    opacity: 0.58,
    depthWrite: false,
  });
  private ringGeo = new THREE.RingGeometry(0.82, 1.18, 24);
  private ringMat = new THREE.MeshBasicMaterial({
    color: 0xff4d36,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  private arcBeadGeo = new THREE.OctahedronGeometry(0.22, 0);
  private arcBeadMat = new THREE.MeshBasicMaterial({
    color: 0x67f3ff,
    transparent: true,
    opacity: 0.78,
  });

  private tmpVec = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.shadowGeo.rotateX(-Math.PI / 2);
    this.ringGeo.rotateX(-Math.PI / 2);

    // Sculpted low-poly alpine snowbank drift geometry for Snowbank Yeti ambushes
    this.snowbankGeo = new THREE.IcosahedronGeometry(2.35, 1);
    const sbPos = this.snowbankGeo.attributes.position;
    for (let i = 0; i < sbPos.count; i++) {
      const vx = sbPos.getX(i);
      const vy = sbPos.getY(i);
      const vz = sbPos.getZ(i);
      const flatY = vy < 0 ? vy * 0.25 : vy * 0.78;
      sbPos.setXYZ(i, vx * 1.12, flatY + 0.35, vz * 1.48);
    }
    this.snowbankGeo.computeVertexNormals();
    this.snowbankMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#eef7ff'),
      emissive: new THREE.Color('#22496e'),
      emissiveIntensity: 0.14,
      roughness: 0.84,
      metalness: 0.02,
      flatShading: true,
    });

    this.swipeZoneGeo = new THREE.PlaneGeometry(4.8, 3.6);
    this.swipeZoneGeo.rotateX(-Math.PI / 2);
    this.swipeZoneMat = new THREE.MeshBasicMaterial({
      color: 0xff4733,
      transparent: true,
      opacity: 0.44,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this.swipeArcGeo = new THREE.RingGeometry(2.1, 4.4, 18, 1, -Math.PI * 0.35, Math.PI * 0.7);
    this.swipeArcGeo.rotateX(-Math.PI / 2);
    this.swipeArcMat = new THREE.MeshBasicMaterial({
      color: 0xc2f6ff,
      transparent: true,
      opacity: 0.82,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.handSnowball = new THREE.Mesh(this.snowballGeo, this.snowballMat);
    this.handSnowball.scale.setScalar(0.88);
    this.handSnowball.visible = false;
    this.handSnowball.castShadow = true;

    this.yetiRoot.visible = false;
    this.scene.add(this.yetiRoot);

    // Pre-built telegraph group for windup targeting
    this.windupWarningGroup = new THREE.Group();
    this.windupShadow = new THREE.Mesh(this.shadowGeo, this.shadowMat);
    this.windupRing = new THREE.Mesh(this.ringGeo, this.ringMat);
    this.windupRing.position.y = 0.05;
    this.windupWarningGroup.add(this.windupShadow, this.windupRing);
    this.windupWarningGroup.visible = false;
    this.scene.add(this.windupWarningGroup);

    for (let i = 0; i < 5; i++) {
      const bead = new THREE.Mesh(this.arcBeadGeo, this.arcBeadMat);
      bead.visible = false;
      this.scene.add(bead);
      this.windupArcBeads.push(bead);
    }
  }

  public async load(loader: GLTFLoader): Promise<void> {
    const gltf = await loader.loadAsync('assets/models/yeti.glb');
    const model = gltf.scene;
    model.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });

    const box = new THREE.Box3().setFromObject(model);
    if (Math.abs(box.min.y) > 0.001) {
      model.position.y -= box.min.y;
    }

    // Clone 2 pooled Snowbank Yeti Ambush rigs BEFORE mutating the flank Yeti
    for (let i = 0; i < 2; i++) {
      const ambushModel = model.clone(true);
      ambushModel.scale.setScalar(1.18);
      ambushModel.rotation.y = Math.PI;

      const root = new THREE.Group();
      root.visible = false;

      const yetiHolder = new THREE.Group();
      yetiHolder.add(ambushModel);

      const snowbankMesh = new THREE.Mesh(this.snowbankGeo, this.snowbankMat);
      snowbankMesh.castShadow = true;
      snowbankMesh.receiveShadow = true;

      const warningZoneMesh = new THREE.Mesh(this.swipeZoneGeo, this.swipeZoneMat);
      warningZoneMesh.position.y = 0.14;
      warningZoneMesh.visible = false;

      const swipeArcMesh = new THREE.Mesh(this.swipeArcGeo, this.swipeArcMat);
      swipeArcMesh.position.y = 1.45;
      swipeArcMesh.visible = false;

      root.add(snowbankMesh, yetiHolder, warningZoneMesh, swipeArcMesh);
      this.scene.add(root);

      this.ambushSlots.push({
        root,
        yetiHolder,
        snowbankMesh,
        warningZoneMesh,
        swipeArcMesh,
        torso: ambushModel.getObjectByName('Torso') ?? null,
        head: ambushModel.getObjectByName('Head') ?? null,
        jaw: ambushModel.getObjectByName('Jaw') ?? null,
        armL: ambushModel.getObjectByName('ArmL') ?? null,
        armR: ambushModel.getObjectByName('ArmR') ?? null,
        legL: ambushModel.getObjectByName('LegL') ?? null,
        legR: ambushModel.getObjectByName('LegR') ?? null,
        phase: 'inactive',
        s: 0,
        side: 1,
        currentLateral: TRACK_HALF_WIDTH + 1.0,
        swipeReach: 4.75,
        lungeProgress: 0,
        blastTimer: 0,
        hitPlayer: false,
        dodgedPlayer: false,
        roared: false,
        swiped: false,
      });
    }

    // Yeti model faces +Z in local glTF space; rotate PI so it faces -Z downhill
    model.rotation.y = Math.PI;
    model.scale.setScalar(1.22); // Towering ~4.8m alpine mini-boss!

    this.model = model;
    this.hips = model.getObjectByName('Hips') ?? null;
    this.torso = model.getObjectByName('Torso') ?? null;
    this.head = model.getObjectByName('Head') ?? null;
    this.jaw = model.getObjectByName('Jaw') ?? null;
    this.armL = model.getObjectByName('ArmL') ?? null;
    this.armR = model.getObjectByName('ArmR') ?? null;
    this.legL = model.getObjectByName('LegL') ?? null;
    this.legR = model.getObjectByName('LegR') ?? null;

    if (this.armR) {
      this.handSnowball.position.set(0.25, -1.75, 0.35);
      this.armR.add(this.handSnowball);
    }

    this.yetiRoot.add(model);
  }

  public reset(startS = 0): void {
    this.phase = 'dormant';
    this.yetiRoot.visible = false;
    this.handSnowball.visible = false;
    this.windupWarningGroup.visible = false;
    for (const b of this.windupArcBeads) b.visible = false;
    this.roarAnimTimer = 0;
    this.phaseTimer = 0;
    this.encounterTimer = 0;
    this.throwsRemaining = 0;
    this.nextSpawnS = Math.max(84, startS + 84);
    this.nextAmbushSpawnS = Math.max(58, startS + 58);

    for (const slot of this.ambushSlots) {
      slot.phase = 'inactive';
      slot.root.visible = false;
      slot.warningZoneMesh.visible = false;
      slot.swipeArcMesh.visible = false;
    }

    for (const sb of this.snowballs) {
      this.scene.remove(sb.mesh);
      this.scene.remove(sb.warningGroup);
      for (const bead of sb.arcBeads) this.scene.remove(bead);
    }
    this.snowballs = [];
  }

  public forceSpawn(playerS: number): void {
    if (this.phase !== 'dormant') return;
    this.beginEncounter(playerS);
  }

  /**
   * Immediately spawns an aggressive Snowbank Yeti Ambush ahead of the mountaineer.
   */
  public forceSpawnSnowbankAmbush(playerS: number, side?: -1 | 1): boolean {
    const slot = this.ambushSlots.find((s) => s.phase === 'inactive') ?? this.ambushSlots[0];
    if (!slot) return false;
    const chosenSide: -1 | 1 = side ?? (Math.random() < 0.5 ? -1 : 1);
    this.activateAmbushSlot(slot, playerS + 44, chosenSide);
    return true;
  }

  public isActive(): boolean {
    return this.phase !== 'dormant';
  }

  public getActiveAmbushCount(): number {
    let count = 0;
    for (const slot of this.ambushSlots) {
      if (slot.phase === 'dormant' || slot.phase === 'telegraph' || slot.phase === 'lunging') {
        count++;
      }
    }
    return count;
  }

  /**
   * Returns the nearest active Snowbank Yeti Ambush ahead for Rescue Flare Gun homing assist.
   */
  public findNearestAmbushTarget(
    s: number,
    lateral: number,
    maxDist: number,
    maxLat: number
  ): { s: number; lateral: number; heightOffset: number } | null {
    let best: { s: number; lateral: number; heightOffset: number } | null = null;
    let bestDist = Infinity;
    for (const slot of this.ambushSlots) {
      if (slot.phase !== 'telegraph' && slot.phase !== 'lunging') continue;
      const ds = slot.s - s;
      if (ds <= 0 || ds > maxDist) continue;
      const dl = Math.abs(slot.currentLateral - lateral);
      if (dl > maxLat + 2.2) continue;
      if (ds < bestDist) {
        bestDist = ds;
        best = { s: slot.s, lateral: slot.currentLateral, heightOffset: 1.85 };
      }
    }
    return best;
  }

  /**
   * Blasts the first active Snowbank Yeti Ambush within blastRadius of flarePos, knocking it out of the slope.
   */
  public blastAmbushAt(flarePos: THREE.Vector3, blastRadius: number): THREE.Vector3 | null {
    for (const slot of this.ambushSlots) {
      if (slot.phase !== 'telegraph' && slot.phase !== 'lunging') continue;
      const yetiPos = trackWorldPos(slot.s, slot.currentLateral, 1.75, this.tmpVec);
      if (yetiPos.distanceTo(flarePos) <= blastRadius + 2.25) {
        slot.phase = 'blasted';
        slot.blastTimer = 0.72;
        slot.warningZoneMesh.visible = false;
        slot.swipeArcMesh.visible = false;
        return yetiPos.clone();
      }
    }
    return null;
  }

  /**
   * Blasts the first Yeti snowball within blastRadius of flarePos, removing it from the scene.
   */
  public blastSnowballAt(flarePos: THREE.Vector3, blastRadius: number): THREE.Vector3 | null {
    for (let i = this.snowballs.length - 1; i >= 0; i--) {
      const sb = this.snowballs[i];
      const hitDist = blastRadius + sb.radius;
      if (sb.mesh.position.distanceTo(flarePos) <= hitDist) {
        const hitPos = sb.mesh.position.clone();
        this.scene.remove(sb.mesh);
        this.scene.remove(sb.warningGroup);
        for (const bead of sb.arcBeads) this.scene.remove(bead);
        this.snowballs.splice(i, 1);
        return hitPos;
      }
    }
    return null;
  }

  private beginEncounter(playerS: number, throwsPerAmbush = 3): void {
    this.phase = 'entering';
    this.flankSide = Math.random() < 0.5 ? -1 : 1;
    this.yetiS = playerS - 6;
    this.yetiLateral = this.flankSide * (TRACK_HALF_WIDTH + 4.8);
    this.leapPhase = 0;
    this.prevLeapSin = 0;
    this.phaseTimer = 1.45;
    this.encounterTimer = 0;
    this.throwsRemaining = Math.max(3, Math.min(6, throwsPerAmbush));
    this.roarAnimTimer = 1.35;
    this.yetiRoot.visible = true;
    this.handSnowball.visible = false;
  }

  private activateAmbushSlot(slot: SnowbankYetiSlot, targetS: number, side: -1 | 1): void {
    slot.phase = 'dormant';
    slot.s = targetS;
    slot.side = side;
    slot.currentLateral = side * (TRACK_HALF_WIDTH + 0.95);
    slot.swipeReach = 4.75;
    slot.lungeProgress = 0;
    slot.blastTimer = 0;
    slot.hitPlayer = false;
    slot.dodgedPlayer = false;
    slot.roared = false;
    slot.swiped = false;

    const bankPos = trackWorldPos(targetS, side * (TRACK_HALF_WIDTH + 0.95), 0);
    slot.root.position.copy(bankPos);
    slot.root.rotation.y = trackYaw(targetS);
    slot.root.visible = true;

    slot.snowbankMesh.position.set(0, 0, 0);
    slot.snowbankMesh.scale.set(1, 1, 1);
    slot.snowbankMesh.visible = true;

    slot.yetiHolder.position.set(0, -2.55, 0);
    slot.yetiHolder.rotation.set(0, -side * (Math.PI * 0.5), 0);

    // Position the swipe danger zone extending inward from the snowbank edge across 1-2 lanes
    const inwardDir = -side;
    slot.warningZoneMesh.position.set(inwardDir * (slot.swipeReach * 0.5 + 0.65), 0.14, 0);
    slot.warningZoneMesh.visible = false;

    slot.swipeArcMesh.position.set(inwardDir * 2.0, 1.45, 0);
    slot.swipeArcMesh.rotation.z = 0;
    slot.swipeArcMesh.visible = false;
  }

  public update(
    dt: number,
    playerS: number,
    playerLateral: number,
    playerJumpY: number,
    runnerSpeed: number,
    isPlaying: boolean,
    yetiCooldownScale = 1.0,
    reactionWindowScale = 1.0,
    throwsPerAmbush = 3,
    snowbankYetiFrequency = 0,
    turboActive = false
  ): YetiEvents {
    const events: YetiEvents = {
      roared: false,
      threwSnowball: false,
      snowballLandedPos: null,
      yetiLandedPos: null,
      snowballTrailPos: null,
      hitBySnowball: false,
      dodgedSnowball: false,
      yetiActive: this.phase !== 'dormant',
      snowballsActive: this.snowballs.length,
      ambushEruptedPos: null,
      ambushEruptedSide: 1,
      ambushRoared: false,
      ambushSwiped: false,
      hitByAmbush: false,
      smashedAmbushPos: null,
      dodgedAmbush: false,
      snowbankYetisActive: 0,
    };

    if (!isPlaying) {
      this.updateSnowballs(dt, playerS, playerLateral, playerJumpY, false, events);
      events.snowballsActive = this.snowballs.length;
      events.snowbankYetisActive = this.getActiveAmbushCount();
      return events;
    }

    const clampedReaction = Math.max(0.62, Math.min(1.0, reactionWindowScale));
    const clampedCooldown = Math.max(0.42, Math.min(1.0, yetiCooldownScale));

    // Trigger periodic Yeti encounters on open slopes (avoid caves & cave entrances)
    const nearCave = isCaveDistance(playerS) || isCaveDistance(playerS + 32);
    if (this.phase === 'dormant' && !nearCave && playerS >= this.nextSpawnS) {
      this.beginEncounter(playerS, throwsPerAmbush);
      events.roared = true;
    }

    // Retreat cleanly if runner enters an icy cave
    if (this.phase !== 'dormant' && this.phase !== 'retreating' && nearCave) {
      this.phase = 'retreating';
      this.phaseTimer = 1.5;
      this.handSnowball.visible = false;
      this.windupWarningGroup.visible = false;
      for (const b of this.windupArcBeads) b.visible = false;
    }

    if (this.phase !== 'dormant') {
      this.encounterTimer += dt;
      this.phaseTimer -= dt;
      if (this.roarAnimTimer > 0) this.roarAnimTimer = Math.max(0, this.roarAnimTimer - dt);

      const targetFlankLat = this.flankSide * (TRACK_HALF_WIDTH + 1.45);
      let targetYetiS = playerS + 4.5 + Math.sin(this.encounterTimer * 1.1) * 2.5;

      if (this.phase === 'entering') {
        targetYetiS = playerS + 5.5;
        this.yetiLateral += (targetFlankLat - this.yetiLateral) * Math.min(1, dt * 3.8);
        if (this.phaseTimer <= 0) {
          this.phase = 'bounding';
          this.phaseTimer = 1.15 * clampedReaction;
        }
      } else if (this.phase === 'bounding') {
        this.yetiLateral += (targetFlankLat - this.yetiLateral) * Math.min(1, dt * 5.0);
        if (this.phaseTimer <= 0) {
          if (this.throwsRemaining > 0) {
            this.phase = 'windup';
            this.phaseTimer = 0.88 * clampedReaction;
            this.roarAnimTimer = 0.72 * clampedReaction;
            this.handSnowball.visible = true;
            events.roared = true;
            // Lock target ahead on the runner's path
            this.pendingTargetS = playerS + Math.max(22, runnerSpeed * (1.15 + 0.25 * clampedReaction));
            const jitter = (Math.random() - 0.5) * (1.4 + 0.8 * clampedReaction);
            this.pendingTargetLat = Math.max(
              -(TRACK_HALF_WIDTH - 1.3),
              Math.min(TRACK_HALF_WIDTH - 1.3, playerLateral + jitter)
            );
          } else {
            this.phase = 'retreating';
            this.phaseTimer = 1.8;
          }
        }
      } else if (this.phase === 'windup') {
        targetYetiS = playerS + 7.2;
        this.yetiLateral += (targetFlankLat - this.yetiLateral) * Math.min(1, dt * 6.0);
        this.updateWindupTelegraph();

        if (this.phaseTimer <= 0) {
          this.launchSnowball(clampedReaction);
          this.throwsRemaining--;
          this.handSnowball.visible = false;
          this.windupWarningGroup.visible = false;
          for (const b of this.windupArcBeads) b.visible = false;
          this.phase = 'throwing';
          this.phaseTimer = 0.52 * clampedReaction;
          events.threwSnowball = true;
        }
      } else if (this.phase === 'throwing') {
        targetYetiS = playerS + 5.0;
        if (this.phaseTimer <= 0) {
          if (this.throwsRemaining > 0) {
            this.phase = 'bounding';
            this.phaseTimer = 1.75 * clampedReaction;
          } else {
            this.phase = 'retreating';
            this.phaseTimer = 1.8;
          }
        }
      } else if (this.phase === 'retreating') {
        targetYetiS = playerS - 14;
        const retreatLat = this.flankSide * (TRACK_HALF_WIDTH + 9.5);
        this.yetiLateral += (retreatLat - this.yetiLateral) * Math.min(1, dt * 2.4);
        if (this.phaseTimer <= 0) {
          this.phase = 'dormant';
          this.yetiRoot.visible = false;
          this.nextSpawnS = playerS + (155 + Math.random() * 45) * clampedCooldown;
        }
      }

      // Smoothly pace along the track flank
      this.yetiS += (targetYetiS - this.yetiS) * Math.min(1, dt * 4.5);

      // Dramatic bounding leaps alongside the slope
      const leapRate = this.phase === 'windup' ? 3.2 : 5.4;
      this.leapPhase += dt * leapRate;
      const leapSin = Math.sin(this.leapPhase);
      const jumpH = Math.abs(leapSin) * (this.phase === 'windup' ? 0.65 : 2.15);

      // Emit snow burst on every heavy Yeti foot-stomp landing
      if (this.prevLeapSin * leapSin <= 0 && this.phase !== 'retreating') {
        events.yetiLandedPos = trackWorldPos(this.yetiS, this.yetiLateral, 0.25, new THREE.Vector3());
      }
      this.prevLeapSin = leapSin;

      const basePos = trackWorldPos(this.yetiS, this.yetiLateral, 0.5 + jumpH, this.tmpVec);
      this.yetiRoot.position.copy(basePos);

      // Angle slightly inward toward the track so the player sees the Yeti's fierce profile & arms
      const inwardTurn = this.flankSide * (this.phase === 'windup' || this.phase === 'throwing' ? 0.68 : 0.36);
      this.yetiRoot.rotation.y = trackYaw(this.yetiS) + inwardTurn;

      this.animateYetiLimbs(dt, leapSin, jumpH);
    }

    this.updateSnowballs(dt, playerS, playerLateral, playerJumpY, true, events);
    this.updateSnowbankAmbushes(
      dt,
      playerS,
      playerLateral,
      playerJumpY,
      runnerSpeed,
      snowbankYetiFrequency,
      clampedReaction,
      turboActive,
      events
    );
    events.yetiActive = this.phase !== 'dormant';
    events.snowballsActive = this.snowballs.length;
    events.snowbankYetisActive = this.getActiveAmbushCount();
    return events;
  }

  private updateSnowbankAmbushes(
    dt: number,
    playerS: number,
    playerLateral: number,
    playerJumpY: number,
    runnerSpeed: number,
    frequency: number,
    reactionScale: number,
    turboActive: boolean,
    events: YetiEvents
  ): void {
    // 1. Spawn periodic Snowbank Yeti ambushes on open slopes during high-level descents (Level 4+)
    if (frequency > 0.01 && playerS >= this.nextAmbushSpawnS) {
      const lookAheadS = playerS + Math.max(54, runnerSpeed * 1.95);
      const unsafeZone =
        isCaveDistance(lookAheadS) ||
        isCaveDistance(lookAheadS - 12) ||
        isCaveDistance(lookAheadS + 12) ||
        isOverChasm(lookAheadS) ||
        isOverChasm(lookAheadS - 10) ||
        isOverChasm(lookAheadS + 10) ||
        getSlopeJumpZoneAtS(lookAheadS) !== null;

      if (!unsafeZone) {
        const freeSlot = this.ambushSlots.find((slot) => slot.phase === 'inactive');
        if (freeSlot) {
          // Bias slightly toward the side the mountaineer is currently favoring for exciting dodges
          const side: -1 | 1 =
            Math.abs(playerLateral) > 1.2 && Math.random() < 0.65
              ? playerLateral > 0
                ? 1
                : -1
              : Math.random() < 0.5
                ? -1
                : 1;
          this.activateAmbushSlot(freeSlot, lookAheadS, side);
          // Spacing scales from ~115m at Level 4 down to ~52m at Level 60+
          const baseSpacing = 128 - frequency * 72;
          this.nextAmbushSpawnS = lookAheadS + baseSpacing + Math.random() * 28;
        }
      } else {
        this.nextAmbushSpawnS = playerS + 18;
      }
    }

    const nowMs = performance.now();
    const telegraphDist = Math.max(40, runnerSpeed * (1.15 + 0.35 * reactionScale));
    const lungeDist = Math.max(19, runnerSpeed * (0.56 + 0.16 * reactionScale));

    for (const slot of this.ambushSlots) {
      if (slot.phase === 'inactive') continue;

      const distAhead = slot.s - playerS;
      const inwardDir = -slot.side;

      if (slot.phase === 'blasted') {
        slot.blastTimer -= dt;
        // Dramatic knockback tumble away from the slope when blasted by Flare Gun or Ice Turbo!
        slot.yetiHolder.position.x -= inwardDir * dt * 11.5;
        slot.yetiHolder.position.y += dt * (4.5 - (0.72 - slot.blastTimer) * 12.0);
        slot.yetiHolder.rotation.z += slot.side * dt * 7.5;
        slot.yetiHolder.rotation.x -= dt * 5.0;
        if (slot.blastTimer <= 0 || distAhead < -24) {
          slot.phase = 'inactive';
          slot.root.visible = false;
        }
        continue;
      }

      // Recycle once well behind the mountaineer
      if (distAhead < -22) {
        slot.phase = 'inactive';
        slot.root.visible = false;
        slot.warningZoneMesh.visible = false;
        slot.swipeArcMesh.visible = false;
        continue;
      }

      // Transition dormant -> telegraph (snowbank trembles, erupts, roars, lights up lane danger zone)
      if (slot.phase === 'dormant' && distAhead <= telegraphDist) {
        slot.phase = 'telegraph';
        slot.warningZoneMesh.visible = true;
        if (!slot.roared) {
          slot.roared = true;
          events.ambushRoared = true;
          events.ambushEruptedPos = trackWorldPos(slot.s, slot.side * (TRACK_HALF_WIDTH + 0.4), 0.7, new THREE.Vector3());
          events.ambushEruptedSide = slot.side;
        }
      }

      // Transition telegraph -> lunging (bursts out of snowbank & swipes across 1-2 lanes!)
      if (slot.phase === 'telegraph' && distAhead <= lungeDist) {
        slot.phase = 'lunging';
        slot.lungeProgress = 0;
        if (!slot.swiped) {
          slot.swiped = true;
          events.ambushSwiped = true;
          events.ambushEruptedPos = trackWorldPos(slot.s, slot.side * (TRACK_HALF_WIDTH - 0.6), 0.9, new THREE.Vector3());
          events.ambushEruptedSide = slot.side;
        }
      }

      if (slot.phase === 'telegraph') {
        // Snowbank trembles & cracks as the giant Yeti rises out of the drift
        const tremor = Math.sin(nowMs * 0.045) * 0.16;
        slot.snowbankMesh.position.set(tremor, 0, Math.cos(nowMs * 0.05) * 0.12);
        slot.yetiHolder.position.y += (-0.35 - slot.yetiHolder.position.y) * Math.min(1, dt * 8.5);
        slot.yetiHolder.position.x += (inwardDir * 0.75 - slot.yetiHolder.position.x) * Math.min(1, dt * 5.0);
        slot.currentLateral = slot.side * (TRACK_HALF_WIDTH + 0.95) + slot.yetiHolder.position.x;

        // Pulsing crimson-orange danger strip across the 1-2 lanes about to be swiped
        const pulse = 0.34 + (0.5 + 0.5 * Math.sin(nowMs * 0.024)) * 0.34;
        this.swipeZoneMat.opacity = pulse;
        slot.warningZoneMesh.scale.set(1.0 + Math.sin(nowMs * 0.02) * 0.05, 1, 1);

        // Telegraph roar pose: wide open jaw, arms cocked back ready to swipe
        if (slot.torso) {
          slot.torso.rotation.x = -0.18;
          slot.torso.rotation.y = slot.side * 0.55;
        }
        if (slot.head) slot.head.rotation.x = -0.32;
        if (slot.jaw) slot.jaw.rotation.x = 0.68 + Math.sin(nowMs * 0.04) * 0.1;
        if (slot.armR) {
          slot.armR.rotation.x = -2.15;
          slot.armR.rotation.z = 0.65;
        }
        if (slot.armL) {
          slot.armL.rotation.x = -1.75;
          slot.armL.rotation.z = -0.65;
        }
      } else if (slot.phase === 'lunging') {
        slot.lungeProgress = Math.min(1, slot.lungeProgress + dt * 3.8);
        const easeOut = 1 - Math.pow(1 - slot.lungeProgress, 3);

        // Snowbank bursts flatter behind the lunging Yeti
        slot.snowbankMesh.scale.set(1.18, 0.52, 1.15);
        slot.snowbankMesh.position.set(0, -0.15, 0);

        // Lunge inward 3.2m from the bank edge so the Yeti aggressively occupies 1-2 lanes
        const lungeOffset = inwardDir * (0.75 + easeOut * 2.55);
        slot.yetiHolder.position.x = lungeOffset;
        slot.yetiHolder.position.y = Math.sin(easeOut * Math.PI) * 0.65;
        slot.currentLateral = slot.side * (TRACK_HALF_WIDTH + 0.95) + lungeOffset;

        // Sweeping glowing claw-slash arc visual
        slot.swipeArcMesh.visible = slot.lungeProgress > 0.1 && slot.lungeProgress < 0.88;
        const arcSweep = (slot.lungeProgress - 0.1) / 0.78;
        slot.swipeArcMesh.rotation.y = slot.side * (1.2 - arcSweep * 2.4);
        slot.swipeArcMesh.scale.setScalar(0.8 + Math.sin(Math.min(1, arcSweep) * Math.PI) * 0.42);
        this.swipeArcMat.opacity = Math.max(0, Math.sin(Math.min(1, arcSweep) * Math.PI) * 0.85);

        // Keep warning zone glowing intensely during active swipe
        slot.warningZoneMesh.visible = true;
        this.swipeZoneMat.opacity = 0.58;

        // Ferocious claw-swipe limb animation
        const swing = Math.sin(easeOut * Math.PI);
        if (slot.torso) {
          slot.torso.rotation.x = 0.34;
          slot.torso.rotation.y = -slot.side * (0.65 * easeOut);
        }
        if (slot.head) slot.head.rotation.x = -0.12;
        if (slot.jaw) slot.jaw.rotation.x = 0.56;
        if (slot.armR) {
          slot.armR.rotation.x = -2.1 + easeOut * 3.05;
          slot.armR.rotation.z = 0.45 + swing * 0.55;
        }
        if (slot.armL) {
          slot.armL.rotation.x = -1.6 + easeOut * 2.55;
          slot.armL.rotation.z = -0.45 - swing * 0.45;
        }
        if (slot.legL) slot.legL.rotation.x = -0.45 * easeOut;
        if (slot.legR) slot.legR.rotation.x = 0.55 * easeOut;
      }

      // Collision & Clean Dodge detection (jumping high >= 2.25m or Hang Glider clears right over!)
      if (slot.phase === 'telegraph' || slot.phase === 'lunging') {
        const ds = Math.abs(slot.s - playerS);
        const swipeInnerEdge = TRACK_HALF_WIDTH - slot.swipeReach; // ~0.85m from center
        const inSwipeLane =
          slot.side === 1 ? playerLateral >= swipeInnerEdge : playerLateral <= -swipeInnerEdge;

        if (!slot.hitPlayer && ds < 2.05 && inSwipeLane && playerJumpY < 2.25) {
          slot.hitPlayer = true;
          if (turboActive) {
            // Ice Turbo smashes straight through the Snowbank Yeti!
            slot.phase = 'blasted';
            slot.blastTimer = 0.72;
            slot.warningZoneMesh.visible = false;
            slot.swipeArcMesh.visible = false;
            events.smashedAmbushPos = trackWorldPos(slot.s, slot.currentLateral, 1.5, new THREE.Vector3());
          } else {
            events.hitByAmbush = true;
          }
        } else if (
          !slot.hitPlayer &&
          !slot.dodgedPlayer &&
          slot.s < playerS - 1.4 &&
          slot.s > playerS - 5.5
        ) {
          slot.dodgedPlayer = true;
          events.dodgedAmbush = true;
        }
      }
    }
  }

  private getHandWorldPos(out = new THREE.Vector3()): THREE.Vector3 {
    this.yetiRoot.updateMatrixWorld(true);
    if (this.handSnowball.parent) {
      this.handSnowball.getWorldPosition(out);
      return out;
    }
    return trackWorldPos(this.yetiS, this.yetiLateral, 3.8, out);
  }

  private updateWindupTelegraph(): void {
    const cx = trackCenterX(this.pendingTargetS);
    const cy = trackY(this.pendingTargetS);
    this.windupWarningGroup.visible = true;
    this.windupWarningGroup.position.set(cx + this.pendingTargetLat, cy + 0.16, -this.pendingTargetS);

    const pulse = 1.0 + Math.sin(performance.now() * 0.022) * 0.18;
    this.windupShadow.scale.setScalar(1.35);
    this.windupRing.scale.setScalar(1.65 * pulse);

    // Dotted glowing arc trajectory from Yeti hand to landing target
    const start = this.getHandWorldPos(new THREE.Vector3());
    const end = new THREE.Vector3(cx + this.pendingTargetLat, cy + 0.5, -this.pendingTargetS);
    const peakH = 8.5;
    for (let i = 0; i < this.windupArcBeads.length; i++) {
      const u = (i + 1) / (this.windupArcBeads.length + 1);
      const bx = start.x + (end.x - start.x) * u;
      const bz = start.z + (end.z - start.z) * u;
      const by = start.y + (end.y - start.y) * u + 4 * peakH * u * (1 - u);
      const bead = this.windupArcBeads[i];
      bead.position.set(bx, by, bz);
      bead.visible = true;
      bead.rotation.y += 0.08;
    }
  }

  private launchSnowball(reactionWindowScale = 1.0): void {
    const startPos = this.getHandWorldPos(new THREE.Vector3());
    const mesh = new THREE.Mesh(this.snowballGeo, this.snowballMat);
    const radius = 1.18;
    mesh.scale.setScalar(radius / 1.15);
    mesh.position.copy(startPos);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);

    const warningGroup = new THREE.Group();
    const shadowMesh = new THREE.Mesh(this.shadowGeo, this.shadowMat);
    const ringMesh = new THREE.Mesh(this.ringGeo, this.ringMat);
    ringMesh.position.y = 0.05;
    warningGroup.add(shadowMesh, ringMesh);
    warningGroup.position.copy(trackWorldPos(this.pendingTargetS, this.pendingTargetLat, 0.16));
    this.scene.add(warningGroup);

    const clampedR = Math.max(0.62, Math.min(1.0, reactionWindowScale));
    this.snowballs.push({
      mesh,
      warningGroup,
      shadowMesh,
      ringMesh,
      arcBeads: [],
      startPos,
      targetS: this.pendingTargetS,
      targetLateral: this.pendingTargetLat,
      elapsed: 0,
      duration: 0.76 + 0.26 * clampedR,
      peakHeight: 8.5,
      landed: false,
      rollTimer: 0.9,
      rollS: this.pendingTargetS,
      rollSpeed: 10.5 + (1.0 - clampedR) * 8.0,
      radius,
      hitPlayer: false,
      dodgedPlayer: false,
    });
  }

  private animateYetiLimbs(_dt: number, leapSin: number, jumpH: number): void {
    if (!this.model) return;
    const isRoaring = this.roarAnimTimer > 0;
    const isWindup = this.phase === 'windup';
    const isThrow = this.phase === 'throwing';

    if (this.torso) {
      this.torso.rotation.x = isWindup ? -0.22 : isThrow ? 0.42 : 0.24 + jumpH * 0.05;
      this.torso.rotation.y = isWindup ? -0.45 : isThrow ? 0.55 : leapSin * 0.18;
    }
    if (this.head) {
      this.head.rotation.x = isRoaring ? -0.35 : 0.08;
      this.head.rotation.y = isRoaring ? Math.sin(performance.now() * 0.03) * 0.14 : 0;
    }
    if (this.jaw) {
      // Open jaw wide when roaring!
      this.jaw.rotation.x = isRoaring ? 0.62 + Math.sin(performance.now() * 0.04) * 0.12 : 0.08;
    }
    if (this.armR) {
      if (isWindup) {
        this.armR.rotation.x = -2.45; // Raised high overhead holding giant snowball
        this.armR.rotation.z = 0.35;
      } else if (isThrow) {
        this.armR.rotation.x = 0.95; // Follow-through hurl
        this.armR.rotation.z = 0.1;
      } else {
        this.armR.rotation.x = -leapSin * 0.95 - (isRoaring ? 1.1 : 0);
        this.armR.rotation.z = isRoaring ? 0.65 : 0.22;
      }
    }
    if (this.armL) {
      this.armL.rotation.x = leapSin * 0.95 - (isRoaring ? 1.15 : 0);
      this.armL.rotation.z = isRoaring ? -0.65 : -0.22;
    }
    if (this.legL) {
      this.legL.rotation.x = leapSin * 0.78;
    }
    if (this.legR) {
      this.legR.rotation.x = -leapSin * 0.78;
    }
  }

  private updateSnowballs(
    dt: number,
    playerS: number,
    playerLateral: number,
    playerJumpY: number,
    isPlaying: boolean,
    events: YetiEvents
  ): void {
    for (let i = this.snowballs.length - 1; i >= 0; i--) {
      const sb = this.snowballs[i];

      if (!sb.landed) {
        sb.elapsed += dt;
        const u = Math.min(1, sb.elapsed / sb.duration);
        const targetPos = trackWorldPos(sb.targetS, sb.targetLateral, sb.radius * 0.75, this.tmpVec);
        const x = sb.startPos.x + (targetPos.x - sb.startPos.x) * u;
        const z = sb.startPos.z + (targetPos.z - sb.startPos.z) * u;
        const y = sb.startPos.y + (targetPos.y - sb.startPos.y) * u + 4 * sb.peakHeight * u * (1 - u);

        sb.mesh.position.set(x, y, z);
        sb.mesh.rotation.x -= dt * 7.5;
        sb.mesh.rotation.z += dt * 4.2;

        // Emit snow trail occasionally
        if (Math.random() < 0.45) {
          events.snowballTrailPos = sb.mesh.position.clone();
        }

        // Update pulsing ground target ring
        const cy = trackY(sb.targetS);
        const cx = trackCenterX(sb.targetS);
        sb.warningGroup.position.set(cx + sb.targetLateral, cy + 0.16, -sb.targetS);
        const pulse = 1.0 + Math.sin(performance.now() * 0.025) * 0.16;
        sb.shadowMesh.scale.setScalar((0.55 + u * 0.85) * sb.radius);
        sb.ringMesh.scale.setScalar((1.85 - u * 0.72) * sb.radius * pulse);

        if (u >= 1) {
          sb.landed = true;
          sb.warningGroup.visible = false;
          sb.rollS = sb.targetS;
          events.snowballLandedPos = trackWorldPos(sb.targetS, sb.targetLateral, 0.5, new THREE.Vector3());
        }
      } else {
        sb.rollTimer -= dt;
        sb.rollS += sb.rollSpeed * dt;
        sb.rollSpeed *= Math.max(0, 1 - dt * 1.2);
        const bounce = Math.abs(Math.sin(sb.rollTimer * 8.5)) * 0.45 * Math.max(0, sb.rollTimer);
        const pos = trackWorldPos(sb.rollS, sb.targetLateral, sb.radius * 0.65 + bounce, this.tmpVec);
        sb.mesh.position.copy(pos);
        sb.mesh.rotation.x -= dt * sb.rollSpeed * 0.9;
        // Shrink right at end before shattering
        if (sb.rollTimer < 0.25) {
          sb.mesh.scale.setScalar(Math.max(0.05, sb.rollTimer / 0.25));
        }
      }

      // Collision & clean-dodge check
      if (isPlaying) {
        const curS = sb.landed ? sb.rollS : -sb.mesh.position.z;
        const curLat = sb.mesh.position.x - trackCenterX(curS);
        const heightAboveTrack = sb.mesh.position.y - trackY(curS);
        const ds = Math.abs(curS - playerS);
        const dl = Math.abs(curLat - playerLateral);

        if (
          !sb.hitPlayer &&
          heightAboveTrack < 2.25 &&
          ds < sb.radius * 0.92 + 0.35 &&
          dl < sb.radius * 0.88 + 0.35 &&
          playerJumpY < 1.35
        ) {
          sb.hitPlayer = true;
          events.hitBySnowball = true;
          sb.rollTimer = 0; // Shatter on impact
        } else if (
          !sb.hitPlayer &&
          !sb.dodgedPlayer &&
          curS < playerS - 0.5 &&
          curS > playerS - 4.0 &&
          dl < sb.radius + 1.85 &&
          dl >= sb.radius * 0.85
        ) {
          sb.dodgedPlayer = true;
          events.dodgedSnowball = true;
        }
      }

      if ((sb.landed && sb.rollTimer <= 0) || -sb.mesh.position.z < playerS - 30) {
        this.scene.remove(sb.mesh);
        this.scene.remove(sb.warningGroup);
        for (const bead of sb.arcBeads) this.scene.remove(bead);
        this.snowballs.splice(i, 1);
      }
    }
  }
}
