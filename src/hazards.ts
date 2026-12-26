import * as THREE from 'three';
import { TRACK_HALF_WIDTH } from './types';
import {
  CAVE_CEILING_HEIGHT,
  isCaveDistance,
  isInsideJumpZoneBuffer,
  isMegaAvalancheDistance,
  isNearEscapePoint,
  isWaterfallDistance,
  trackCenterX,
  trackSlopePitch,
  trackWorldPos,
  trackY,
  trackYaw,
} from './track';

export type HazardKind =
  | 'staticRock'
  | 'iceCrystal'
  | 'fallingBoulder'
  | 'fallingIcicle'
  | 'icePatch'
  | 'lowCeiling'
  | 'stalactitePillar'
  | 'hangingStalactite'
  | 'megaIceBoulder';

export interface HazardEntity {
  kind: HazardKind;
  s: number;
  lateral: number;
  radius: number;
  halfWidth: number; // Lateral collision half-width (for wide beams/overhangs)
  clearanceY: number; // Bottom clearance height (for duck/slide obstacles)
  mesh: THREE.Object3D;
  warningGroup?: THREE.Group;
  shadowMesh?: THREE.Mesh;
  ringMesh?: THREE.Mesh;
  // Falling / rolling boulder & falling icicle physics
  fallHeight: number;
  fallVelY: number;
  rollSpeed: number;
  crackTimer?: number;
  cracked?: boolean;
  chasing?: boolean; // True for giant cliffside ice boulders chasing from behind/avalanche edge
  bouncePhase?: number;
  landed: boolean;
  hitPlayer: boolean;
  nearMissed: boolean;
  rotAxis: THREE.Vector3;
}

export interface HazardCheckEvents {
  hitObstacle: boolean;
  hitCause: string;
  hitIcePatch: boolean;
  boulderLandedPos: THREE.Vector3 | null;
  icicleCracked: boolean;
  icicleShatteredPos: THREE.Vector3 | null;
  megaBoulderNearby01: number;
  nearMiss: boolean;
  nearMissKind: HazardKind | null;
  nearMissSide: number;
  nearMissPos: THREE.Vector3 | null;
  lowClear: boolean;
}

export class HazardManager {
  private scene: THREE.Scene;
  private hazards: HazardEntity[] = [];
  private boulderTemplate: THREE.Object3D | null = null;
  private iceCrystalTemplate: THREE.Object3D | null = null;
  private boulderMaterials: THREE.MeshStandardMaterial[] = [];
  private iceCrystalMaterials: THREE.MeshStandardMaterial[] = [];
  private readonly whiteoutBoulderEmissive = new THREE.Color('#283c54');
  private readonly whiteoutCrystalEmissive = new THREE.Color('#22b8e8');
  private readonly baseEmissiveZero = new THREE.Color('#000000');
  private readonly iceTimeUniform = { value: 0 };
  private nextSpawnS = 34;
  private megaChaseTimer = 0;

  // Shared materials & geometries for warnings, shimmering blue ice slide patches, and cave stalactites/beams
  private shadowGeo = new THREE.CircleGeometry(1.0, 20);
  private shadowMat = new THREE.MeshBasicMaterial({
    color: 0x071324,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  private ringGeo = new THREE.RingGeometry(0.85, 1.15, 24);
  private ringMat = new THREE.MeshBasicMaterial({
    color: 0xff5a36,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  private icePatchGeo = new THREE.PlaneGeometry(1.0, 1.0, 6, 12);
  private icePatchMat: THREE.MeshPhysicalMaterial;

  // Giant rolling ice boulder geometry & materials for Mega-Avalanche phase
  private megaBoulderGeo = new THREE.IcosahedronGeometry(1.0, 2);
  private megaSpikeGeo = new THREE.ConeGeometry(0.32, 0.9, 10);
  private megaIceMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#b8f1ff'),
    emissive: new THREE.Color('#1b6fa8'),
    emissiveIntensity: 0.38,
    roughness: 0.12,
    metalness: 0.14,
    clearcoat: 0.88,
    clearcoatRoughness: 0.08,
  });
  private laneStripeGeo = new THREE.PlaneGeometry(2.6, 26.0);
  private laneStripeMat = new THREE.MeshBasicMaterial({
    color: 0xff4b3e,
    transparent: true,
    opacity: 0.36,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  // Cave hazard shared geometry & materials
  private stalactiteConeGeo = new THREE.ConeGeometry(0.68, 3.2, 12);
  private pillarGeo = new THREE.CylinderGeometry(0.55, 0.85, CAVE_CEILING_HEIGHT + 0.5, 14, 4);
  private beamGeo = new THREE.BoxGeometry(1.0, 1.5, 1.45);
  private warningStripGeo = new THREE.BoxGeometry(1.0, 0.12, 0.26);

  private caveIceMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#7ee8ff'),
    emissive: new THREE.Color('#146c9e'),
    emissiveIntensity: 0.42,
    roughness: 0.14,
    metalness: 0.16,
    clearcoat: 0.85,
    clearcoatRoughness: 0.08,
  });
  private caveBeamMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#56ccf2'),
    emissive: new THREE.Color('#0f5282'),
    emissiveIntensity: 0.38,
    roughness: 0.22,
    metalness: 0.12,
    clearcoat: 0.72,
    clearcoatRoughness: 0.14,
  });
  private duckWarningMat = new THREE.MeshBasicMaterial({
    color: 0xffb703,
  });

  // Falling Icicle shared geometry & high-sheen PBR glacial ice material + bright warning ring
  private fallingIcicleGeo = new THREE.ConeGeometry(0.46, 3.3, 10);
  private waterfallIcicleMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#c8f6ff'),
    emissive: new THREE.Color('#1da8e8'),
    emissiveIntensity: 0.52,
    roughness: 0.05,
    metalness: 0.22,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    envMapIntensity: 2.0,
  });
  private icicleRingMat = new THREE.MeshBasicMaterial({
    color: 0x38f2ff,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.shadowGeo.rotateX(-Math.PI / 2);
    this.ringGeo.rotateX(-Math.PI / 2);
    this.icePatchGeo.rotateX(-Math.PI / 2);
    this.laneStripeGeo.rotateX(-Math.PI / 2);
    this.stalactiteConeGeo.rotateX(Math.PI); // Point downward
    this.fallingIcicleGeo.rotateX(Math.PI); // Razor tip pointing straight downward

    // Reflective, shimmering blue glacial ice slide patch with animated specular sheen & forward boost chevrons
    this.icePatchMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#0096f0'),
      emissive: new THREE.Color('#065a9e'),
      emissiveIntensity: 0.62,
      roughness: 0.04,
      metalness: 0.32,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      envMapIntensity: 2.0,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    this.icePatchMat.customProgramCacheKey = () => 'shimmer-blue-ice-slide-v2';
    this.icePatchMat.onBeforeCompile = (shader) => {
      shader.uniforms.uIceTime = this.iceTimeUniform;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           varying vec2 vIceUv;
           varying vec3 vIceWorldPos;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vIceUv = uv;`
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
           vIceWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uIceTime;
           varying vec2 vIceUv;
           varying vec3 vIceWorldPos;
           vec2 iceHash22(vec2 p) {
             vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
             p3 += dot(p3, p3.yzx + 33.33);
             return fract((p3.xx + p3.yz) * p3.zy);
           }`
        )
        .replace(
          '#include <dithering_fragment>',
          `vec2 centered = (vIceUv - 0.5) * 2.0;
           // Organic elongated ice-sheet silhouette with softly feathered crystalline edges
           float shapeDist = length(vec2(centered.x * 1.05, centered.y * 0.96))
             + sin(vIceUv.y * 14.0 + vIceUv.x * 5.0) * 0.055;
           float edgeMask = 1.0 - smoothstep(0.76, 1.0, shapeDist);
           if (edgeMask <= 0.02) discard;

           // Travelling specular shimmer waves gliding downhill along the blue ice
           float shimmerWave = 0.5 + 0.5 * sin(vIceUv.y * 18.0 - uIceTime * 6.5 + sin(vIceUv.x * 8.0));
           float frostRim = smoothstep(0.56, 0.88, shapeDist) * edgeMask;

           // Crisp forward-pointing glowing boost chevrons down the center lane
           float chevCoord = fract(vIceUv.y * 3.5 + uIceTime * 1.45 - abs(centered.x) * 0.72);
           float chevron = smoothstep(0.68, 0.80, chevCoord) * (1.0 - smoothstep(0.84, 0.95, chevCoord))
             * (1.0 - smoothstep(0.45, 0.78, abs(centered.x)));

           // Crisp pinpoint non-blocky crystalline diamond-ice micro sparkles
           vec2 spP = vIceWorldPos.xz * 18.0;
           vec2 spId = floor(spP);
           vec2 spGv = fract(spP);
           vec2 spRnd = iceHash22(spId);
           float spDot = smoothstep(0.20, 0.0, length(spGv - (0.2 + 0.6 * spRnd)));
           float glint = step(0.86, spRnd.x) * spDot * spDot * (0.5 + 0.5 * sin(uIceTime * 8.5 + spRnd.y * 48.0));

           vec3 sheenCol = vec3(0.58, 0.96, 1.0) * (pow(shimmerWave, 2.4) * 0.42 + frostRim * 0.55);
           vec3 chevCol = vec3(0.72, 0.98, 1.0) * chevron * 0.62;
           vec3 glintCol = vec3(0.96, 1.0, 1.0) * glint * 0.95;

           gl_FragColor.rgb += sheenCol + chevCol + glintCol;
           gl_FragColor.a *= edgeMask;
           #include <dithering_fragment>`
        );
    };
  }

  public updateTime(elapsedTime: number): void {
    this.iceTimeUniform.value = elapsedTime;
  }

  public setTemplates(boulder: THREE.Object3D, iceCrystal: THREE.Object3D): void {
    this.boulderTemplate = boulder;
    this.iceCrystalTemplate = iceCrystal;
    this.boulderMaterials = [];
    this.iceCrystalMaterials = [];

    const collectMats = (root: THREE.Object3D, out: THREE.MeshStandardMaterial[]) => {
      const seen = new Set<THREE.Material>();
      root.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m instanceof THREE.MeshStandardMaterial && !seen.has(m)) {
            seen.add(m);
            out.push(m);
          }
        }
      });
    };
    collectMats(boulder, this.boulderMaterials);
    collectMats(iceCrystal, this.iceCrystalMaterials);
  }

  /**
   * Subtle silhouette & glow boost during Blinding Whiteouts so obstacles remain
   * fair and readable through dense swirling snow without recompiling shaders.
   */
  public setWeatherVisibility(whiteout01: number): void {
    const w = Math.max(0, Math.min(1, whiteout01));
    this.megaIceMat.emissiveIntensity = 0.38 + w * 0.42;
    this.caveIceMat.emissiveIntensity = 0.42 + w * 0.32;
    this.icePatchMat.emissiveIntensity = 0.35 + w * 0.38;
    this.ringMat.opacity = Math.min(1.0, 0.85 + w * 0.15);
    this.laneStripeMat.opacity = Math.min(0.72, 0.36 + w * 0.28);

    for (const m of this.boulderMaterials) {
      m.emissive.lerpColors(this.baseEmissiveZero, this.whiteoutBoulderEmissive, w);
      m.emissiveIntensity = w * 0.65;
    }
    for (const m of this.iceCrystalMaterials) {
      m.emissive.lerpColors(this.baseEmissiveZero, this.whiteoutCrystalEmissive, w);
      m.emissiveIntensity = 0.12 + w * 0.68;
    }
  }

  public reset(): void {
    for (const h of this.hazards) {
      this.scene.remove(h.mesh);
      if (h.warningGroup) this.scene.remove(h.warningGroup);
    }
    this.hazards = [];
    this.nextSpawnS = 34;
    this.megaChaseTimer = 0.8;
  }

  public clearRange(minS: number, maxS: number): void {
    const remaining: HazardEntity[] = [];
    for (const h of this.hazards) {
      if (h.s >= minS && h.s <= maxS) {
        this.scene.remove(h.mesh);
        if (h.warningGroup) this.scene.remove(h.warningGroup);
      } else {
        remaining.push(h);
      }
    }
    this.hazards = remaining;
    if (this.nextSpawnS < maxS) {
      this.nextSpawnS = maxS;
    }
  }

  public update(
    dt: number,
    playerS: number,
    playerLateral: number,
    playerJumpY: number,
    playerHeight: number,
    isPlaying: boolean,
    runnerSpeed = 24,
    levelHazardDensity = 0,
    reactionWindowScale = 1.0
  ): HazardCheckEvents {
    const events: HazardCheckEvents = {
      hitObstacle: false,
      hitCause: 'FATAL ROCK IMPACT',
      hitIcePatch: false,
      boulderLandedPos: null,
      icicleCracked: false,
      icicleShatteredPos: null,
      megaBoulderNearby01: 0,
      nearMiss: false,
      nearMissKind: null,
      nearMissSide: 1,
      nearMissPos: null,
      lowClear: false,
    };

    const clampedDensity = Math.max(0, Math.min(1, levelHazardDensity));
    const clampedReaction = Math.max(0.6, Math.min(1.0, reactionWindowScale));

    // Spawn ahead up to 145m
    const spawnHorizon = playerS + 145;
    while (this.nextSpawnS < spawnHorizon) {
      if (!isNearEscapePoint(this.nextSpawnS) && !isInsideJumpZoneBuffer(this.nextSpawnS)) {
        this.spawnWave(this.nextSpawnS, clampedDensity);
      }
      const distDifficulty = Math.min(1, this.nextSpawnS / 900);
      const difficulty = Math.min(1, Math.max(distDifficulty, clampedDensity * 0.85 + distDifficulty * 0.25));
      const inWf = isWaterfallDistance(this.nextSpawnS);
      const minGap = (inWf ? 11.5 : 15.8) - difficulty * (inWf ? 3.5 : 5.6);
      const maxGap = (inWf ? 16.5 : 22.8) - difficulty * (inWf ? 4.5 : 7.2);
      this.nextSpawnS += minGap + Math.random() * Math.max(2.5, maxGap - minGap);
    }

    // During Mega-Avalanche cliffside phase, periodically launch giant chasing ice boulders from the avalanche crest!
    if (isPlaying && isMegaAvalancheDistance(playerS) && !isNearEscapePoint(playerS) && !isInsideJumpZoneBuffer(playerS)) {
      this.megaChaseTimer -= dt;
      if (this.megaChaseTimer <= 0) {
        this.spawnChasingMegaBoulder(playerS, playerLateral, runnerSpeed, clampedDensity);
        const cycleEscalation = Math.min(0.85, playerS / 1200 + clampedDensity * 0.55);
        this.megaChaseTimer = Math.max(1.05, (2.55 - cycleEscalation) * clampedReaction) + Math.random() * 0.85;
      }
    }

    const playerTopY = playerJumpY + playerHeight;

    for (let i = this.hazards.length - 1; i >= 0; i--) {
      const h = this.hazards[i];

      if (h.s < playerS - 36 || (h.chasing && h.s > playerS + 85)) {
        this.scene.remove(h.mesh);
        if (h.warningGroup) this.scene.remove(h.warningGroup);
        this.hazards.splice(i, 1);
        continue;
      }

      // Giant rolling ice boulder kinematics (Mega-Avalanche phase)
      if (h.kind === 'megaIceBoulder') {
        h.s += h.rollSpeed * dt;
        h.bouncePhase = (h.bouncePhase ?? 0) + dt * 7.5;
        const bounceY = Math.abs(Math.sin(h.bouncePhase)) * 0.65;
        const cx = trackCenterX(h.s);
        const cy = trackY(h.s);
        h.mesh.position.set(cx + h.lateral, cy + h.radius * 0.85 + bounceY, -h.s);
        h.mesh.rotation.x -= dt * (h.rollSpeed * 0.58);
        h.mesh.rotation.z += dt * 1.6;

        // Track rumble proximity for camera shake when giant boulder rolls past!
        const distToPlayer = Math.abs(h.s - playerS);
        if (distToPlayer < 24) {
          const prox = Math.max(0, 1 - distToPlayer / 24);
          events.megaBoulderNearby01 = Math.max(events.megaBoulderNearby01, prox);
        }

        // Update lane danger stripe ahead of chasing boulder
        if (h.warningGroup) {
          const warnS = Math.max(h.s + 12, playerS + 10);
          h.warningGroup.position.set(trackCenterX(warnS) + h.lateral, trackY(warnS) + 0.16, -warnS);
          h.warningGroup.rotation.y = trackYaw(warnS);
          h.warningGroup.visible = h.s < playerS + 6;
        }
      }

      // Falling Icicle kinematics: crisp crack & tremble telegraph -> rapid plummet -> crystalline shatter/embed!
      if (h.kind === 'fallingIcicle') {
        const distAhead = h.s - playerS;
        const triggerDist = 52 * (0.8 + clampedReaction * 0.2);
        const cx = trackCenterX(h.s);
        const cy = trackY(h.s);

        if (!h.landed && distAhead < triggerDist) {
          if (!h.cracked) {
            h.cracked = true;
            h.crackTimer = 0.38 * clampedReaction;
            if (distAhead > 0 && distAhead < 56) {
              events.icicleCracked = true;
            }
          }
          if ((h.crackTimer ?? 0) > 0) {
            // Brief tremble telegraph right before breaking free
            h.crackTimer = Math.max(0, (h.crackTimer ?? 0) - dt);
            const jitterX = Math.sin(performance.now() * 0.09) * 0.12;
            h.mesh.position.set(cx + h.lateral + jitterX, cy + h.fallHeight + 1.65, -h.s);
          } else {
            // Rapid vertical plummet
            const icicleGravity = 46.0 / Math.max(0.7, clampedReaction);
            h.fallVelY += icicleGravity * dt;
            h.fallHeight -= h.fallVelY * dt;
            if (h.fallHeight <= 0) {
              h.fallHeight = 0;
              h.landed = true;
              if (h.warningGroup) {
                h.warningGroup.visible = false;
              }
              if (distAhead > -6 && distAhead < 48) {
                events.icicleShatteredPos = trackWorldPos(h.s, h.lateral, 0.4, new THREE.Vector3());
              }
            }
            h.mesh.position.set(cx + h.lateral, cy + h.fallHeight + (h.landed ? 1.1 : 1.65), -h.s);
          }
        } else {
          h.mesh.position.set(cx + h.lateral, cy + h.fallHeight + (h.landed ? 1.1 : 1.65), -h.s);
        }

        if (h.warningGroup && !h.landed) {
          h.warningGroup.position.set(cx + h.lateral, cy + 0.14, -h.s);
          const heightFrac = Math.max(0, Math.min(1, 1 - h.fallHeight / 19));
          const shadowScale = (0.4 + heightFrac * 0.9) * (h.radius * 1.15);
          if (h.shadowMesh) {
            h.shadowMesh.scale.setScalar(shadowScale);
          }
          if (h.ringMesh) {
            const pulse = 1.0 + Math.sin(performance.now() * 0.024) * 0.16;
            h.ringMesh.scale.setScalar((1.85 - heightFrac * 0.85) * h.radius * pulse);
          }
        }
      }

      // Falling boulder kinematics + pulsing warning shadow
      if (h.kind === 'fallingBoulder') {
        const distAhead = h.s - playerS;
        const triggerDist = 56 * (0.78 + clampedReaction * 0.22);
        const fallGravity = 32.0 / Math.max(0.68, clampedReaction);
        if (!h.landed && distAhead < triggerDist) {
          h.fallVelY += fallGravity * dt;
          h.fallHeight -= h.fallVelY * dt;
          h.mesh.rotation.x -= dt * 3.8;
          h.mesh.rotation.z += dt * 2.1;

          if (h.fallHeight <= 0) {
            h.fallHeight = 0;
            h.landed = true;
            h.rollSpeed = 4.5 + clampedDensity * 4.0 + Math.random() * 2.5;
            if (h.warningGroup) {
              h.warningGroup.visible = false;
            }
            if (distAhead > -6 && distAhead < 48) {
              events.boulderLandedPos = trackWorldPos(h.s, h.lateral, 0.3, new THREE.Vector3());
            }
          }
        } else if (h.landed) {
          h.s += h.rollSpeed * dt;
          h.rollSpeed *= Math.max(0, 1 - dt * 1.4);
          h.mesh.rotation.x -= h.rollSpeed * dt * 0.7;
        }

        const cx = trackCenterX(h.s);
        const cy = trackY(h.s);
        h.mesh.position.set(cx + h.lateral, cy + h.fallHeight, -h.s);

        if (h.warningGroup && !h.landed) {
          h.warningGroup.position.set(cx + h.lateral, cy + 0.14, -h.s);
          const heightFrac = Math.max(0, Math.min(1, 1 - h.fallHeight / 28));
          const shadowScale = (0.45 + heightFrac * 0.85) * h.radius;
          if (h.shadowMesh) {
            h.shadowMesh.scale.setScalar(shadowScale);
          }
          if (h.ringMesh) {
            const pulse = 1.0 + Math.sin(performance.now() * 0.018) * 0.14;
            h.ringMesh.scale.setScalar((1.65 - heightFrac * 0.65) * h.radius * pulse);
          }
        }
      }

      if (!isPlaying) continue;

      const ds = Math.abs(h.s - playerS);
      const dl = Math.abs(h.lateral - playerLateral);

      if (h.kind === 'megaIceBoulder') {
        const hitDistS = h.radius * 0.84 + 0.35;
        const hitDistL = h.radius * 0.8 + 0.32;
        if (!h.hitPlayer && ds < hitDistS && dl < hitDistL && playerJumpY < 1.85) {
          h.hitPlayer = true;
          events.hitObstacle = true;
          events.hitCause = 'CRUSHED BY MEGA ICE BOULDER';
        } else if (
          !h.hitPlayer &&
          !h.nearMissed &&
          ((!h.chasing && h.s < playerS - 0.5 && h.s > playerS - 4.0) ||
            (h.chasing && h.s > playerS + 0.8 && h.s < playerS + 4.5)) &&
          dl < hitDistL + 1.45 &&
          dl >= hitDistL - 0.1
        ) {
          h.nearMissed = true;
          events.nearMiss = true;
          events.nearMissKind = h.kind;
          events.nearMissSide = playerLateral >= h.lateral ? 1 : -1;
          events.nearMissPos = h.mesh.position.clone();
        }
      } else if (h.kind === 'icePatch') {
        if (!h.hitPlayer && ds < h.radius * 0.96 && dl < h.halfWidth * 0.95 && playerJumpY < 0.45) {
          h.hitPlayer = true;
          events.hitIcePatch = true;
        }
      } else if (h.kind === 'lowCeiling' || h.kind === 'hangingStalactite') {
        // Overhead obstacle: duck/slide clears cleanly when playerTopY <= clearanceY!
        const hitDistS = h.radius * 0.72 + 0.32;
        const hitDistL = h.halfWidth + 0.25;
        if (!h.hitPlayer && ds < hitDistS && dl < hitDistL) {
          if (playerTopY > h.clearanceY) {
            h.hitPlayer = true;
            events.hitObstacle = true;
            events.hitCause =
              h.kind === 'lowCeiling' ? 'CLIPPED LOW ICE CEILING' : 'STRUCK HANGING STALACTITE';
          } else if (!h.nearMissed && h.s < playerS - 0.15) {
            // Rewarded for ducking right under the overhang!
            h.nearMissed = true;
            events.lowClear = true;
          }
        }
      } else if (h.kind === 'stalactitePillar') {
        // Full-height floor-to-ceiling pillar: must weave left/right around
        const hitDistS = h.radius * 0.82 + 0.32;
        const hitDistL = h.radius * 0.8 + 0.32;
        if (!h.hitPlayer && ds < hitDistS && dl < hitDistL) {
          h.hitPlayer = true;
          events.hitObstacle = true;
          events.hitCause = 'SMASHED INTO ICE PILLAR';
        } else if (
          !h.hitPlayer &&
          !h.nearMissed &&
          h.s < playerS - 0.4 &&
          h.s > playerS - 3.5 &&
          dl < hitDistL + 1.15 &&
          dl >= hitDistL - 0.1
        ) {
          h.nearMissed = true;
          events.nearMiss = true;
          events.nearMissKind = h.kind;
          events.nearMissSide = playerLateral >= h.lateral ? 1 : -1;
          events.nearMissPos = h.mesh.position.clone();
        }
      } else if (h.kind === 'fallingIcicle') {
        // Falling icicle: fair snappy dodge window while falling or embedded in the ice
        const heightClear = h.fallHeight > 2.35;
        const hitDistS = h.radius * 0.82 + 0.32;
        const hitDistL = h.radius * 0.82 + 0.3;
        if (!heightClear && !h.hitPlayer && ds < hitDistS && dl < hitDistL && playerJumpY < 1.4) {
          h.hitPlayer = true;
          events.hitObstacle = true;
          events.hitCause = 'STRUCK BY FALLING ICICLE';
        } else if (
          !h.hitPlayer &&
          !h.nearMissed &&
          !heightClear &&
          h.s < playerS - 0.35 &&
          h.s > playerS - 3.5 &&
          dl < hitDistL + 1.25 &&
          dl >= hitDistL - 0.1
        ) {
          h.nearMissed = true;
          events.nearMiss = true;
          events.nearMissKind = h.kind;
          events.nearMissSide = playerLateral >= h.lateral ? 1 : -1;
          events.nearMissPos = h.mesh.position.clone();
        }
      } else {
        // Ground-level rocks, ice crystals, and falling boulders
        const heightClear = h.kind === 'fallingBoulder' && h.fallHeight > 2.2;
        const hitDistS = h.radius * 0.82 + 0.35;
        const hitDistL = h.radius * 0.78 + 0.34;

        if (!heightClear && !h.hitPlayer && ds < hitDistS && dl < hitDistL && playerJumpY < 1.25) {
          h.hitPlayer = true;
          events.hitObstacle = true;
          events.hitCause = 'FATAL ROCK IMPACT';
        } else if (
          !h.hitPlayer &&
          !h.nearMissed &&
          !heightClear &&
          h.s < playerS - 0.4 &&
          h.s > playerS - 3.5 &&
          dl < hitDistL + 1.15 &&
          dl >= hitDistL - 0.1
        ) {
          h.nearMissed = true;
          events.nearMiss = true;
          events.nearMissKind = h.kind;
          events.nearMissSide = playerLateral >= h.lateral ? 1 : -1;
          events.nearMissPos = h.mesh.position.clone();
        }
      }
    }

    return events;
  }

  private spawnWave(s: number, levelDensity = 0): void {
    if (!this.boulderTemplate || !this.iceCrystalTemplate) return;

    // Check if this wave falls inside an icy cave section
    if (isCaveDistance(s)) {
      this.spawnCaveWave(s, levelDensity);
      return;
    }

    // Check if this wave falls inside a Frozen Waterfall Gorge section
    if (isWaterfallDistance(s)) {
      this.spawnWaterfallWave(s, levelDensity);
      return;
    }

    // During Mega-Avalanche cliffside drops, spawn tumbling giant ice boulders + crisp dodgeable hazards!
    if (isMegaAvalancheDistance(s)) {
      const lanes = [-3.4, -1.1, 1.1, 3.4];
      const roll = Math.random();
      if (roll < 0.56 + levelDensity * 0.14) {
        const lat = lanes[Math.floor(Math.random() * lanes.length)];
        this.spawnRollingMegaBoulder(s, lat);
        if (levelDensity > 0.35 && Math.random() < levelDensity * 0.45) {
          const otherLat = lat > 0 ? -3.2 : 3.2;
          this.spawnStaticObstacle(s + 4.5, otherLat, 'iceCrystal');
        }
      } else if (roll < 0.85) {
        const lat = (Math.random() * 2 - 1) * (TRACK_HALF_WIDTH - 1.6);
        this.spawnFallingBoulder(s, lat);
      } else {
        const side = Math.random() < 0.5 ? -1 : 1;
        this.spawnStaticObstacle(s, side * 3.1, 'iceCrystal');
      }
      return;
    }

    const lanes = [-3.6, -1.2, 1.2, 3.6];
    const roll = Math.random();

    if (roll < 0.34) {
      const lateral = (Math.random() * 2 - 1) * (TRACK_HALF_WIDTH - 1.5);
      this.spawnFallingBoulder(s, lateral);
      if (levelDensity > 0.25 && Math.random() < levelDensity * 0.55) {
        const sideLat = lateral > 0 ? -3.1 : 3.1;
        this.spawnStaticObstacle(s + 3.8, sideLat, Math.random() < 0.5 ? 'staticRock' : 'iceCrystal');
      }
    } else if (roll < 0.56) {
      const lateral = (Math.random() * 2 - 1) * (TRACK_HALF_WIDTH - 2.0);
      this.spawnIcePatch(s, lateral);
      if (Math.random() < 0.55 + levelDensity * 0.32) {
        const rockLat = lateral > 0 ? -3.1 : 3.1;
        this.spawnStaticObstacle(s + 3.5, rockLat, Math.random() < 0.5 ? 'staticRock' : 'iceCrystal');
      }
    } else if (roll < 0.84) {
      const idx1 = Math.floor(Math.random() * lanes.length);
      const lat1 = lanes[idx1] + (Math.random() - 0.5) * 0.7;
      this.spawnStaticObstacle(s, lat1, Math.random() < 0.6 ? 'staticRock' : 'iceCrystal');

      const doubleChance = s > 90 || levelDensity > 0.15 ? 0.52 + levelDensity * 0.36 : 0;
      if (Math.random() < doubleChance) {
        const candidates = lanes.filter((_, idx) => Math.abs(idx - idx1) >= 2);
        const lat2 = candidates[Math.floor(Math.random() * candidates.length)] + (Math.random() - 0.5) * 0.6;
        this.spawnStaticObstacle(s + (Math.random() - 0.5) * 3.0, lat2, Math.random() < 0.55 ? 'staticRock' : 'iceCrystal');
      }
    } else {
      const side = Math.random() < 0.5 ? -1 : 1;
      this.spawnStaticObstacle(s, side * 3.2, 'iceCrystal');
      this.spawnFallingBoulder(s + 6.5 - levelDensity * 1.4, -side * 1.4);
    }
  }

  private spawnCaveWave(s: number, levelDensity = 0): void {
    const lanes = [-3.4, -1.15, 1.15, 3.4];
    const roll = Math.random();

    if (roll < 0.38) {
      // Full-corridor low ice ceiling arch with hanging stalactites — MUST duck/slide under!
      this.spawnLowCeiling(s);
    } else if (roll < 0.70) {
      // One or two tall floor-to-ceiling stalactite pillars — weave left/right around!
      const idx1 = Math.floor(Math.random() * lanes.length);
      this.spawnStalactitePillar(s, lanes[idx1]);
      if (Math.random() < 0.58 + levelDensity * 0.32) {
        const candidates = lanes.filter((_, idx) => Math.abs(idx - idx1) >= 2);
        const lat2 = candidates[Math.floor(Math.random() * candidates.length)];
        this.spawnStalactitePillar(s + (Math.random() - 0.5) * 2.4, lat2);
      }
    } else {
      // Combo: hanging stalactite overhang on one side + stalactite pillar on the opposite side
      const side = Math.random() < 0.5 ? -1 : 1;
      this.spawnHangingStalactite(s, side * 1.9, 2.8);
      this.spawnStalactitePillar(s + 3.5 - levelDensity * 0.8, -side * 2.8);
    }
  }

  private spawnLowCeiling(s: number): void {
    const group = new THREE.Group();
    const spanWidth = TRACK_HALF_WIDTH * 2 + 1.8;
    const clearanceY = 1.24;

    // Massive overhead crystalline ice beam spanning the cave
    const beam = new THREE.Mesh(this.beamGeo, this.caveBeamMat);
    beam.scale.set(spanWidth, 1.5, 1.15);
    beam.position.set(0, clearanceY + 1.85, 0);
    group.add(beam);

    // Bright amber-frost underside warning trim on front edge of beam
    const strip = new THREE.Mesh(this.warningStripGeo, this.duckWarningMat);
    strip.scale.set(spanWidth - 1.2, 1.0, 1.0);
    strip.position.set(0, clearanceY + 1.12, 0.78);
    group.add(strip);

    // Row of jagged hanging stalactites descending from the beam to clearanceY
    const count = 7;
    for (let i = 0; i < count; i++) {
      const frac = (i / (count - 1)) * 2 - 1;
      const x = frac * (TRACK_HALF_WIDTH - 0.5);
      const icicle = new THREE.Mesh(this.stalactiteConeGeo, this.caveIceMat);
      const hScale = 0.62 + (i % 2) * 0.14;
      icicle.scale.set(0.85, hScale, 0.85);
      icicle.position.set(x, clearanceY + 1.05, (i % 2 === 0 ? 0.2 : -0.2));
      group.add(icicle);
    }

    // Side anchor pillars framing the low ceiling
    for (const side of [-1, 1] as const) {
      const anchor = new THREE.Mesh(this.pillarGeo, this.caveBeamMat);
      anchor.scale.set(1.2, 1.0, 1.2);
      anchor.position.set(side * (TRACK_HALF_WIDTH + 0.7), CAVE_CEILING_HEIGHT * 0.5, 0);
      group.add(anchor);
    }

    const pos = trackWorldPos(s, 0, 0);
    group.position.copy(pos);
    group.rotation.y = trackYaw(s);
    this.scene.add(group);

    this.hazards.push({
      kind: 'lowCeiling',
      s,
      lateral: 0,
      radius: 1.05,
      halfWidth: TRACK_HALF_WIDTH + 0.4,
      clearanceY,
      mesh: group,
      fallHeight: 0,
      fallVelY: 0,
      rollSpeed: 0,
      landed: true,
      hitPlayer: false,
      nearMissed: false,
      rotAxis: new THREE.Vector3(0, 1, 0),
    });
  }

  private spawnHangingStalactite(s: number, lateral: number, halfWidth: number): void {
    const group = new THREE.Group();
    const clearanceY = 1.24;

    // Cluster of 3 large stalactites hanging from the cave roof down to clearanceY
    const offsets = [-halfWidth * 0.6, 0, halfWidth * 0.6];
    for (let i = 0; i < offsets.length; i++) {
      const cone = new THREE.Mesh(this.stalactiteConeGeo, this.caveIceMat);
      const scaleY = i === 1 ? 1.85 : 1.55;
      cone.scale.set(1.15, scaleY, 1.15);
      cone.position.set(offsets[i], clearanceY + 2.9, (i - 1) * 0.2);
      group.add(cone);
    }

    const pos = trackWorldPos(s, lateral, 0);
    group.position.copy(pos);
    group.rotation.y = trackYaw(s);
    this.scene.add(group);

    this.hazards.push({
      kind: 'hangingStalactite',
      s,
      lateral,
      radius: 1.0,
      halfWidth,
      clearanceY,
      mesh: group,
      fallHeight: 0,
      fallVelY: 0,
      rollSpeed: 0,
      landed: true,
      hitPlayer: false,
      nearMissed: false,
      rotAxis: new THREE.Vector3(0, 1, 0),
    });
  }

  private spawnStalactitePillar(s: number, lateral: number): void {
    const group = new THREE.Group();
    const scale = 0.85 + Math.random() * 0.28;

    // Tall crystalline floor-to-ceiling ice column
    const mainPillar = new THREE.Mesh(this.pillarGeo, this.caveIceMat);
    mainPillar.position.y = CAVE_CEILING_HEIGHT * 0.5;
    mainPillar.scale.set(scale, 1.0, scale);
    mainPillar.rotation.y = Math.random() * Math.PI;
    mainPillar.castShadow = true;
    mainPillar.receiveShadow = true;
    group.add(mainPillar);

    // Jagged base crystal collar so floor contact is super readable
    const baseSpike = new THREE.Mesh(this.stalactiteConeGeo, this.caveBeamMat);
    baseSpike.rotation.x = Math.PI; // Flip upright as stalagmite base
    baseSpike.scale.set(scale * 1.45, 0.72, scale * 1.45);
    baseSpike.position.y = 1.05;
    group.add(baseSpike);

    const pos = trackWorldPos(s, lateral, -0.05);
    group.position.copy(pos);
    this.scene.add(group);

    this.hazards.push({
      kind: 'stalactitePillar',
      s,
      lateral,
      radius: 0.85 * scale,
      halfWidth: 0.85 * scale,
      clearanceY: 0,
      mesh: group,
      fallHeight: 0,
      fallVelY: 0,
      rollSpeed: 0,
      landed: true,
      hitPlayer: false,
      nearMissed: false,
      rotAxis: new THREE.Vector3(0, 1, 0),
    });
  }

  private spawnStaticObstacle(s: number, lateral: number, kind: 'staticRock' | 'iceCrystal'): void {
    const template = kind === 'staticRock' ? this.boulderTemplate! : this.iceCrystalTemplate!;
    const mesh = template.clone();
    const scale = kind === 'staticRock' ? 0.78 + Math.random() * 0.36 : 0.85 + Math.random() * 0.35;
    mesh.scale.setScalar(scale);
    mesh.rotation.y = Math.random() * Math.PI * 2;
    const pos = trackWorldPos(s, lateral, -0.08);
    mesh.position.copy(pos);
    this.scene.add(mesh);

    const r = (kind === 'staticRock' ? 0.95 : 0.82) * scale;
    this.hazards.push({
      kind,
      s,
      lateral,
      radius: r,
      halfWidth: r,
      clearanceY: 0,
      mesh,
      fallHeight: 0,
      fallVelY: 0,
      rollSpeed: 0,
      landed: true,
      hitPlayer: false,
      nearMissed: false,
      rotAxis: new THREE.Vector3(1, 0, 0),
    });
  }

  private spawnFallingBoulder(s: number, lateral: number): void {
    const mesh = this.boulderTemplate!.clone();
    const scale = 0.88 + Math.random() * 0.34;
    mesh.scale.setScalar(scale);
    const startHeight = 26 + Math.random() * 5;
    const pos = trackWorldPos(s, lateral, startHeight);
    mesh.position.copy(pos);
    this.scene.add(mesh);

    const warningGroup = new THREE.Group();
    const shadowMesh = new THREE.Mesh(this.shadowGeo, this.shadowMat);
    const ringMesh = new THREE.Mesh(this.ringGeo, this.ringMat);
    ringMesh.position.y = 0.04;
    warningGroup.add(shadowMesh);
    warningGroup.add(ringMesh);
    warningGroup.position.copy(trackWorldPos(s, lateral, 0.14));
    this.scene.add(warningGroup);

    const r = 1.0 * scale;
    this.hazards.push({
      kind: 'fallingBoulder',
      s,
      lateral,
      radius: r,
      halfWidth: r,
      clearanceY: 0,
      mesh,
      warningGroup,
      shadowMesh,
      ringMesh,
      fallHeight: startHeight,
      fallVelY: 3.0,
      rollSpeed: 0,
      landed: false,
      hitPlayer: false,
      nearMissed: false,
      rotAxis: new THREE.Vector3(1, 0, 0.4).normalize(),
    });
  }

  private spawnWaterfallWave(s: number, levelDensity = 0): void {
    const lanes = [-3.5, -1.25, 1.25, 3.5];
    const idx1 = Math.floor(Math.random() * lanes.length);
    const lat1 = lanes[idx1] + (Math.random() - 0.5) * 0.6;
    this.spawnFallingIcicle(s, lat1);

    // Pair with a staggered second falling icicle or shimmering blue ice patch on another lane
    const roll = Math.random();
    if (roll < 0.62 + levelDensity * 0.25) {
      const candidates = lanes.filter((_, idx) => Math.abs(idx - idx1) >= 2);
      const lat2 = candidates[Math.floor(Math.random() * candidates.length)] + (Math.random() - 0.5) * 0.5;
      this.spawnFallingIcicle(s + 3.2 + Math.random() * 2.5, lat2);
    } else {
      const otherSide = lat1 > 0 ? -2.6 : 2.6;
      this.spawnIcePatch(s + 2.5, otherSide);
    }
  }

  public spawnFallingIcicleAhead(playerS: number, lateral = 0): void {
    this.spawnFallingIcicle(playerS + 34, lateral);
  }

  private spawnFallingIcicle(s: number, lateral: number): void {
    const group = new THREE.Group();
    const scale = 0.92 + Math.random() * 0.36;

    // Main gleaming razor icicle spike
    const mainCone = new THREE.Mesh(this.fallingIcicleGeo, this.waterfallIcicleMat);
    mainCone.scale.set(scale, scale, scale);
    mainCone.castShadow = true;
    group.add(mainCone);

    // Faceted crystal crown collar at top of icicle for extra silhouette glint
    const collar = new THREE.Mesh(this.fallingIcicleGeo, this.caveIceMat);
    collar.scale.set(scale * 1.35, scale * 0.36, scale * 1.35);
    collar.position.y = 1.05 * scale;
    collar.rotation.y = Math.PI * 0.25;
    group.add(collar);

    const startHeight = 18.5 + Math.random() * 3.5;
    group.position.copy(trackWorldPos(s, lateral, startHeight + 1.65));
    this.scene.add(group);

    // Crisp dark shadow + pulsing glacial cyan warning ring on the ice below
    const warningGroup = new THREE.Group();
    const shadowMesh = new THREE.Mesh(this.shadowGeo, this.shadowMat);
    const ringMesh = new THREE.Mesh(this.ringGeo, this.icicleRingMat);
    ringMesh.position.y = 0.05;
    warningGroup.add(shadowMesh);
    warningGroup.add(ringMesh);
    warningGroup.position.copy(trackWorldPos(s, lateral, 0.14));
    this.scene.add(warningGroup);

    const r = 0.78 * scale;
    this.hazards.push({
      kind: 'fallingIcicle',
      s,
      lateral,
      radius: r,
      halfWidth: r,
      clearanceY: 0,
      mesh: group,
      warningGroup,
      shadowMesh,
      ringMesh,
      fallHeight: startHeight,
      fallVelY: 1.5,
      rollSpeed: 0,
      crackTimer: 0,
      cracked: false,
      landed: false,
      hitPlayer: false,
      nearMissed: false,
      rotAxis: new THREE.Vector3(0, 1, 0),
    });
  }

  public spawnIceSlidePatchAhead(playerS: number, lateral = 0): void {
    this.spawnIcePatch(playerS + 20, lateral);
  }

  private spawnIcePatch(s: number, lateral: number): void {
    const mesh = new THREE.Mesh(this.icePatchGeo, this.icePatchMat);
    const halfWidth = 1.45 + Math.random() * 0.35;
    const halfLength = 4.6 + Math.random() * 1.6;
    mesh.scale.set(halfWidth * 2.0, 1, halfLength * 2.0);
    const pos = trackWorldPos(s, lateral, 0.08);
    mesh.position.copy(pos);
    mesh.rotation.order = 'YXZ';
    mesh.rotation.y = trackYaw(s);
    mesh.rotation.x = trackSlopePitch(s);
    mesh.renderOrder = 2;
    this.scene.add(mesh);

    this.hazards.push({
      kind: 'icePatch',
      s,
      lateral,
      radius: halfLength,
      halfWidth,
      clearanceY: 0,
      mesh,
      fallHeight: 0,
      fallVelY: 0,
      rollSpeed: 0,
      landed: true,
      hitPlayer: false,
      nearMissed: false,
      rotAxis: new THREE.Vector3(0, 1, 0),
    });
  }

  private buildMegaIceBoulderMesh(radius: number): THREE.Group {
    const group = new THREE.Group();
    const core = new THREE.Mesh(this.megaBoulderGeo, this.megaIceMat);
    core.scale.setScalar(radius);
    core.castShadow = true;
    core.receiveShadow = true;
    group.add(core);

    // Protruding glacial crystal spikes so the rolling spin is dramatically readable
    const dirs: [number, number, number][] = [
      [1, 0.2, 0],
      [-1, -0.1, 0.2],
      [0, 1, 0.1],
      [0, -1, -0.1],
      [0.2, 0, 1],
      [-0.2, 0.1, -1],
    ];
    for (const [dx, dy, dz] of dirs) {
      const spike = new THREE.Mesh(this.megaSpikeGeo, this.caveIceMat);
      const dir = new THREE.Vector3(dx, dy, dz).normalize();
      spike.position.copy(dir).multiplyScalar(radius * 0.85);
      spike.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      spike.scale.setScalar(radius * 0.65);
      group.add(spike);
    }
    return group;
  }

  private spawnRollingMegaBoulder(s: number, lateral: number): void {
    const radius = 1.55 + Math.random() * 0.35;
    const mesh = this.buildMegaIceBoulderMesh(radius);
    mesh.position.copy(trackWorldPos(s, lateral, radius * 0.85));
    this.scene.add(mesh);

    this.hazards.push({
      kind: 'megaIceBoulder',
      s,
      lateral,
      radius,
      halfWidth: radius,
      clearanceY: 0,
      mesh,
      fallHeight: 0,
      fallVelY: 0,
      rollSpeed: 9.5 + Math.random() * 4.5,
      chasing: false,
      bouncePhase: Math.random() * Math.PI * 2,
      landed: true,
      hitPlayer: false,
      nearMissed: false,
      rotAxis: new THREE.Vector3(1, 0, 0),
    });
  }

  private spawnChasingMegaBoulder(
    playerS: number,
    playerLateral: number,
    runnerSpeed: number,
    levelDensity = 0
  ): void {
    const radius = 1.65 + Math.random() * 0.32;
    const mesh = this.buildMegaIceBoulderMesh(radius);
    const startS = playerS - 13.5;

    // Pick a lane near the player (fair, clearly telegraphed by crimson danger lane ahead)
    const clampedLat = Math.max(
      -(TRACK_HALF_WIDTH - 1.6),
      Math.min(TRACK_HALF_WIDTH - 1.6, playerLateral + (Math.random() - 0.5) * 2.4)
    );

    mesh.position.copy(trackWorldPos(startS, clampedLat, radius * 0.85));
    this.scene.add(mesh);

    const warningGroup = new THREE.Group();
    const stripe = new THREE.Mesh(this.laneStripeGeo, this.laneStripeMat);
    warningGroup.add(stripe);
    const warnS = playerS + 10;
    warningGroup.position.set(trackCenterX(warnS) + clampedLat, trackY(warnS) + 0.16, -warnS);
    warningGroup.rotation.y = trackYaw(warnS);
    this.scene.add(warningGroup);

    this.hazards.push({
      kind: 'megaIceBoulder',
      s: startS,
      lateral: clampedLat,
      radius,
      halfWidth: radius,
      clearanceY: 0,
      mesh,
      warningGroup,
      fallHeight: 0,
      fallVelY: 0,
      rollSpeed: runnerSpeed + 12.5 + levelDensity * 5.5 + Math.random() * 3.0,
      chasing: true,
      bouncePhase: Math.random() * Math.PI * 2,
      landed: true,
      hitPlayer: false,
      nearMissed: false,
      rotAxis: new THREE.Vector3(1, 0, 0),
    });
  }

  /**
   * Finds the nearest blastable hazard ahead of a flare projectile for gentle homing assist.
   */
  public findNearestBlastTarget(
    flareS: number,
    flareLat: number,
    maxRangeS = 48,
    maxLatDiff = 2.8
  ): { lateral: number; heightOffset: number } | null {
    let bestDist = maxRangeS;
    let best: { lateral: number; heightOffset: number } | null = null;
    for (let i = 0; i < this.hazards.length; i++) {
      const h = this.hazards[i];
      if (h.kind === 'icePatch') continue;
      const ds = h.s - flareS;
      if (ds < -1.0 || ds > bestDist) continue;
      const dl = Math.abs(h.lateral - flareLat);
      const latLimit = h.kind === 'lowCeiling' ? TRACK_HALF_WIDTH : maxLatDiff + h.halfWidth * 0.5;
      if (dl > latLimit) continue;
      bestDist = ds;
      const hOff =
        h.kind === 'fallingBoulder'
          ? Math.max(1.0, Math.min(4.5, h.fallHeight + 0.8))
          : h.kind === 'lowCeiling' || h.kind === 'hangingStalactite'
            ? h.clearanceY + 0.9
            : Math.max(1.0, h.radius * 0.85);
      best = { lateral: h.kind === 'lowCeiling' ? flareLat : h.lateral, heightOffset: hOff };
    }
    return best;
  }

  /**
   * Blasts the first solid hazard hit by a Rescue Flare projectile and removes it from the slope.
   */
  public blastObstacleAt(
    flareS: number,
    flareLat: number,
    flareHeight: number,
    blastRadius: number
  ): { pos: THREE.Vector3; kind: HazardKind } | null {
    for (let i = this.hazards.length - 1; i >= 0; i--) {
      const h = this.hazards[i];
      if (h.kind === 'icePatch') continue;

      const ds = Math.abs(h.s - flareS);
      const dl = Math.abs(h.lateral - flareLat);
      const hitS = blastRadius + h.radius;
      const hitL = h.kind === 'lowCeiling' ? h.halfWidth + 1.0 : blastRadius + h.halfWidth;
      if (ds > hitS || dl > hitL) continue;

      // For falling boulders, allow blasting both on the ground and while plummeting through the air
      if (h.kind === 'fallingBoulder' && Math.abs(h.fallHeight + 0.8 - flareHeight) > 6.5) {
        continue;
      }

      const pos =
        h.kind === 'lowCeiling'
          ? trackWorldPos(h.s, flareLat, h.clearanceY + 1.0)
          : h.mesh.position.clone().add(new THREE.Vector3(0, 0.65, 0));
      const kind = h.kind;

      this.scene.remove(h.mesh);
      if (h.warningGroup) this.scene.remove(h.warningGroup);
      this.hazards.splice(i, 1);
      return { pos, kind };
    }
    return null;
  }
}
