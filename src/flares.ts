import * as THREE from 'three';
import { trackCenterX, trackWorldPos, trackY } from './track';
import type { HazardKind, HazardManager } from './hazards';
import type { YetiHazardSystem } from './yeti';

interface ActiveFlare {
  s: number;
  lateral: number;
  heightOffset: number;
  speed: number;
  life: number;
  maxLife: number;
  group: THREE.Group;
  halo: THREE.Mesh;
  fins: THREE.Mesh;
  trailAccum: number;
}

export interface FlareDetonation {
  pos: THREE.Vector3;
  kind: HazardKind | 'yetiSnowball' | 'snowbankYeti';
  label: string;
}

export interface FlareUpdateEvents {
  trailPositions: THREE.Vector3[];
  detonations: FlareDetonation[];
}

/**
 * Manages fired Rescue Flare Gun projectiles, their blazing core/halo visuals,
 * a single pooled dynamic PointLight (toggled via intensity so WebGL2 never recompiles),
 * gentle lane homing onto incoming boulders/obstacles, and fiery-ice detonations.
 */
export class FlareGunSystem {
  private scene: THREE.Scene;
  private flares: ActiveFlare[] = [];
  private flareLight: THREE.PointLight;
  private explosionFlashTimer = 0;
  private explosionFlashPos = new THREE.Vector3();

  // Shared geometries & materials (pooled across all shots, zero runtime allocations)
  private coreGeo = new THREE.IcosahedronGeometry(0.24, 1);
  private haloGeo = new THREE.SphereGeometry(0.68, 12, 10);
  private finGeo = new THREE.OctahedronGeometry(0.38, 0);

  private coreMat = new THREE.MeshBasicMaterial({
    color: 0xfff3c4,
  });
  private haloMat = new THREE.MeshBasicMaterial({
    color: 0xff4518,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private finMat = new THREE.MeshBasicMaterial({
    color: 0xff8a24,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  private readonly tmpPos = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    // Keep pooled PointLight permanently visible = true under scene, modulated via intensity only
    this.flareLight = new THREE.PointLight(0xff5220, 0, 22, 1.8);
    this.flareLight.visible = true;
    this.flareLight.position.set(0, -100, 0);
    this.scene.add(this.flareLight);
  }

  public getActiveCount(): number {
    return this.flares.length;
  }

  public fire(playerS: number, playerLateral: number, playerJumpY: number, runnerSpeed: number): void {
    const startS = playerS + 1.4;
    const heightOffset = Math.max(1.15, playerJumpY + 1.25);

    const group = new THREE.Group();
    const core = new THREE.Mesh(this.coreGeo, this.coreMat);
    const halo = new THREE.Mesh(this.haloGeo, this.haloMat);
    const fins = new THREE.Mesh(this.finGeo, this.finMat);
    fins.scale.set(0.75, 0.75, 2.2);
    group.add(core, halo, fins);

    const pos = trackWorldPos(startS, playerLateral, heightOffset);
    group.position.copy(pos);
    this.scene.add(group);

    this.flares.push({
      s: startS,
      lateral: playerLateral,
      heightOffset,
      speed: Math.max(76, runnerSpeed + 66),
      life: 0,
      maxLife: 1.55,
      group,
      halo,
      fins,
      trailAccum: 0,
    });
  }

  public update(
    dt: number,
    hazards: HazardManager,
    yeti: YetiHazardSystem,
    elapsedTime: number
  ): FlareUpdateEvents {
    const events: FlareUpdateEvents = {
      trailPositions: [],
      detonations: [],
    };

    if (this.explosionFlashTimer > 0) {
      this.explosionFlashTimer = Math.max(0, this.explosionFlashTimer - dt);
    }

    for (let i = this.flares.length - 1; i >= 0; i--) {
      const f = this.flares[i];
      f.life += dt;

      if (f.life >= f.maxLife) {
        this.scene.remove(f.group);
        this.flares.splice(i, 1);
        continue;
      }

      // Gentle homing assist toward the nearest active Snowbank Yeti or blastable hazard ahead
      const yetiTarget = yeti.findNearestAmbushTarget(f.s, f.lateral, 52, 3.2);
      const hazTarget = hazards.findNearestBlastTarget(f.s, f.lateral, 48, 2.8);
      const target = yetiTarget ?? hazTarget;
      if (target) {
        const latErr = target.lateral - f.lateral;
        f.lateral += Math.max(-14 * dt, Math.min(14 * dt, latErr * 7.5 * dt));
        const desiredH = Math.max(0.95, Math.min(4.2, target.heightOffset));
        f.heightOffset += (desiredH - f.heightOffset) * Math.min(1, dt * 8.0);
      }

      // Sub-step forward sweep so high-speed flares never tunnel past boulders, snowballs, or Snowbank Yetis
      const stepDist = f.speed * dt;
      const subSteps = Math.max(1, Math.ceil(stepDist / 2.2));
      const ds = stepDist / subSteps;
      let detonated = false;

      for (let sub = 0; sub < subSteps; sub++) {
        f.s += ds;
        const wx = trackCenterX(f.s) + f.lateral;
        const wy = trackY(f.s) + f.heightOffset;
        const wz = -f.s;
        this.tmpPos.set(wx, wy, wz);

        // 1. Check against hazards (falling boulders, rolling mega ice boulders, rocks, crystals, cave obstacles)
        const hazHit = hazards.blastObstacleAt(f.s, f.lateral, f.heightOffset, 2.35);
        if (hazHit) {
          detonated = true;
          this.triggerExplosionLight(hazHit.pos);
          events.detonations.push({
            pos: hazHit.pos,
            kind: hazHit.kind,
            label: this.labelForHazard(hazHit.kind),
          });
          break;
        }

        // 2. Check against aggressive Snowbank Yeti Ambushes
        const ambushHit = yeti.blastAmbushAt(this.tmpPos, 2.6);
        if (ambushHit) {
          detonated = true;
          this.triggerExplosionLight(ambushHit);
          events.detonations.push({
            pos: ambushHit,
            kind: 'snowbankYeti',
            label: 'SNOWBANK YETI BLASTED! +50',
          });
          break;
        }

        // 3. Check against airborne or rolling Yeti snowballs
        const yetiHit = yeti.blastSnowballAt(this.tmpPos, 2.65);
        if (yetiHit) {
          detonated = true;
          this.triggerExplosionLight(yetiHit);
          events.detonations.push({
            pos: yetiHit,
            kind: 'yetiSnowball',
            label: 'SNOWBALL BLASTED! +35',
          });
          break;
        }
      }

      if (detonated) {
        this.scene.remove(f.group);
        this.flares.splice(i, 1);
        continue;
      }

      const pos = trackWorldPos(f.s, f.lateral, f.heightOffset);
      f.group.position.copy(pos);
      const pulse = 1.0 + Math.sin(elapsedTime * 34.0 + i * 2.1) * 0.24;
      f.halo.scale.setScalar(pulse);
      f.fins.rotation.z += dt * 16.0;

      f.trailAccum += dt * 75;
      if (f.trailAccum >= 1) {
        f.trailAccum = 0;
        events.trailPositions.push(pos.clone());
      }
    }

    // Update pooled dynamic PointLight (explosion flash takes priority over in-flight glow)
    if (this.explosionFlashTimer > 0) {
      const frac = this.explosionFlashTimer / 0.28;
      this.flareLight.position.copy(this.explosionFlashPos);
      this.flareLight.color.setHex(0xff7230);
      this.flareLight.intensity = 24.0 * frac * frac;
    } else if (this.flares.length > 0) {
      const lead = this.flares[this.flares.length - 1];
      this.flareLight.position.copy(lead.group.position);
      this.flareLight.color.setHex(0xff3e18);
      this.flareLight.intensity = 13.5 + Math.sin(elapsedTime * 38.0) * 2.5;
    } else {
      this.flareLight.intensity = 0;
    }

    return events;
  }

  private triggerExplosionLight(pos: THREE.Vector3): void {
    this.explosionFlashPos.copy(pos);
    this.explosionFlashTimer = 0.28;
  }

  private labelForHazard(kind: HazardKind): string {
    if (kind === 'megaIceBoulder') return 'MEGA BOULDER BLASTED! +35';
    if (kind === 'fallingBoulder') return 'BOULDER BLASTED! +35';
    if (kind === 'fallingIcicle') return 'ICICLE SHATTERED! +35';
    if (kind === 'stalactitePillar' || kind === 'hangingStalactite' || kind === 'lowCeiling') {
      return 'ICE OBSTACLE BLASTED! +35';
    }
    return 'FLARE BLAST! +35';
  }

  public reset(): void {
    for (const f of this.flares) {
      this.scene.remove(f.group);
    }
    this.flares = [];
    this.explosionFlashTimer = 0;
    this.flareLight.intensity = 0;
  }
}
