import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { PowerupKind, TrickKind } from './types';

export interface RunnerAnimState {
  isRunning: boolean;
  speed: number;
  steer: number;
  jumpY: number;
  isSliding: boolean;
  stumbleTimer: number;
  iceSlideTimer: number;
  invulnTimer: number;
  activePowerup: PowerupKind | null;
  inBigAir?: boolean;
  activeTrick?: TrickKind | null;
  trickProgress?: number;
  turboActive?: boolean;
  isClingingSkids?: boolean;
  isGliding?: boolean;
  glidePitch?: number;
  coldIntensity?: number;
  shiverIntensity?: number;
}

function createContactShadowMesh(): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(1.15, 1.35);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    uniforms: {
      uOpacity: { value: 0.46 },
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
      varying vec2 vUv;
      void main() {
        float d = length((vUv - 0.5) * 2.0);
        float alpha = (1.0 - smoothstep(0.12, 1.0, d)) * uOpacity;
        gl_FragColor = vec4(0.03, 0.05, 0.11, alpha);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = 0.03;
  mesh.renderOrder = 1;
  return mesh;
}

export class RunnerCharacter {
  public readonly root = new THREE.Group();
  private model: THREE.Object3D | null = null;
  private hips: THREE.Object3D | null = null;
  private torso: THREE.Object3D | null = null;
  private head: THREE.Object3D | null = null;
  private armL: THREE.Object3D | null = null;
  private armR: THREE.Object3D | null = null;
  private forearmL: THREE.Object3D | null = null;
  private forearmR: THREE.Object3D | null = null;
  private legL: THREE.Object3D | null = null;
  private legR: THREE.Object3D | null = null;
  private shinL: THREE.Object3D | null = null;
  private shinR: THREE.Object3D | null = null;

  private contactShadow: THREE.Mesh;
  private contactShadowMat: THREE.ShaderMaterial;

  private snowboardGroup = new THREE.Group();
  private snowboardLoaded = false;

  private hangGliderGroup = new THREE.Group();
  private hangGliderLoaded = false;
  private hangGliderMeshes = new Set<THREE.Mesh>();

  // Dynamic 3D flowing alpine scarf attached behind the runner's collar
  private scarfSegments: THREE.Group[] = [];
  private scarfTime = 0;

  // Shivering micro-tremor phase & world anchor scratch vector
  private shiverPhase = 0;
  private readonly tmpWorldPos = new THREE.Vector3();

  // Jump takeoff stretch & landing squash spring physics
  private wasAirborne = false;
  private squashY = 1.0;
  private squashVel = 0;

  private runPhase = 0;
  private lastStepSign = 1;
  private currentBank = 0;
  private currentYawLean = 0;
  private currentHipY = 0.94;
  private currentModelPitch = 0;
  private meshes: THREE.Mesh[] = [];

  public onFootstep?: () => void;

  constructor() {
    this.contactShadow = createContactShadowMesh();
    this.contactShadowMat = this.contactShadow.material as THREE.ShaderMaterial;
    this.root.add(this.contactShadow);
  }

  public getMouthWorldPos(out = new THREE.Vector3()): THREE.Vector3 {
    this.root.updateMatrixWorld(true);
    if (this.head) {
      // Mouth/face area slightly forward (-Z) and lower on the head pivot
      this.tmpWorldPos.set(0, 0.06, -0.18);
      return out.copy(this.head.localToWorld(this.tmpWorldPos));
    }
    return out.copy(this.root.position).add(new THREE.Vector3(0, 1.52, -0.18));
  }

  public getTorsoWorldPos(out = new THREE.Vector3()): THREE.Vector3 {
    this.root.updateMatrixWorld(true);
    if (this.torso) {
      this.tmpWorldPos.set(0, 0.18, 0);
      return out.copy(this.torso.localToWorld(this.tmpWorldPos));
    }
    return out.copy(this.root.position).add(new THREE.Vector3(0, 1.15, 0));
  }

  private applyShiverOverlay(shiverIntensity: number): void {
    if (shiverIntensity <= 0.04) return;
    // Organic bursts of high-frequency alpine cold tremor on shoulders/torso/arms/head
    const burst = 0.55 + 0.45 * Math.sin(this.shiverPhase * 0.085);
    const amp = shiverIntensity * burst;
    const t1 = Math.sin(this.shiverPhase);
    const t2 = Math.cos(this.shiverPhase * 1.37);

    if (this.torso) {
      this.torso.rotation.x += amp * 0.055; // Subtle hunch against freezing wind
      this.torso.rotation.z += t1 * amp * 0.048;
      this.torso.rotation.y += t2 * amp * 0.032;
    }
    if (this.head) {
      this.head.rotation.z += t2 * amp * 0.052;
      this.head.rotation.y += t1 * amp * 0.036;
    }
    if (this.armL) {
      this.armL.rotation.z += amp * 0.045 + t1 * amp * 0.068;
      this.armL.rotation.x += t2 * amp * 0.04;
    }
    if (this.armR) {
      this.armR.rotation.z += -amp * 0.045 - t1 * amp * 0.068;
      this.armR.rotation.x -= t2 * amp * 0.04;
    }
  }

  private buildFlowingScarf(): THREE.Group {
    const scarfRoot = new THREE.Group();
    scarfRoot.position.set(0, 0.36, 0.14);

    const scarfMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#ff542e'),
      emissive: new THREE.Color('#5a1408'),
      emissiveIntensity: 0.18,
      roughness: 0.72,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
    const stripeMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#fff1d6'),
      roughness: 0.75,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });

    this.scarfSegments = [];
    let parent: THREE.Object3D = scarfRoot;
    const segLen = 0.21;
    for (let i = 0; i < 5; i++) {
      const segGroup = new THREE.Group();
      segGroup.position.set(0, 0, i === 0 ? 0.02 : segLen);
      const w = 0.155 - i * 0.015;
      const geo = new THREE.BoxGeometry(w, 0.026, segLen * 1.06);
      geo.translate(0, 0, segLen * 0.5);
      const mesh = new THREE.Mesh(geo, i === 2 || i === 4 ? stripeMat : scarfMat);
      mesh.castShadow = true;
      segGroup.add(mesh);
      this.meshes.push(mesh);
      parent.add(segGroup);
      this.scarfSegments.push(segGroup);
      parent = segGroup;
    }
    return scarfRoot;
  }

  public async load(loader: GLTFLoader): Promise<void> {
    const gltf = await loader.loadAsync('assets/models/runner.glb');
    const model = gltf.scene;
    const enhancedMats = new Set<THREE.Material>();
    model.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        this.meshes.push(obj);
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m instanceof THREE.MeshStandardMaterial && !enhancedMats.has(m)) {
            enhancedMats.add(m);
            m.envMapIntensity = Math.max(m.envMapIntensity || 1, 1.45);
            m.customProgramCacheKey = () => 'runner-alpine-rim-v2';
            m.onBeforeCompile = (shader) => {
              shader.fragmentShader = shader.fragmentShader.replace(
                '#include <dithering_fragment>',
                `vec3 rV = normalize(vViewPosition);
                 vec3 rN = normalize(normal);
                 float rFres = pow(1.0 - max(dot(rN, rV), 0.0), 3.0);
                 float rTop = clamp(rN.y * 0.5 + 0.5, 0.0, 1.0);
                 vec3 rTint = mix(vec3(0.42, 0.80, 1.0), vec3(1.0, 0.95, 0.86), rTop * 0.55);
                 gl_FragColor.rgb += rTint * rFres * 0.34;
                 #include <dithering_fragment>`
              );
            };
          }
        }
      }
    });

    // Normalize ground alignment just in case
    const box = new THREE.Box3().setFromObject(model);
    if (Math.abs(box.min.y) > 0.001) {
      model.position.y -= box.min.y;
    }

    this.model = model;
    this.hips = model.getObjectByName('Hips') ?? null;
    this.torso = model.getObjectByName('Torso') ?? null;
    this.head = model.getObjectByName('Head') ?? null;
    this.armL = model.getObjectByName('ArmL') ?? null;
    this.armR = model.getObjectByName('ArmR') ?? null;
    this.forearmL = model.getObjectByName('ForearmL') ?? null;
    this.forearmR = model.getObjectByName('ForearmR') ?? null;
    this.legL = model.getObjectByName('LegL') ?? null;
    this.legR = model.getObjectByName('LegR') ?? null;
    this.shinL = model.getObjectByName('ShinL') ?? null;
    this.shinR = model.getObjectByName('ShinR') ?? null;

    if (this.hips) {
      this.currentHipY = this.hips.position.y;
    }

    // Attach flowing alpine scarf to torso collar (or fallback to model)
    const scarf = this.buildFlowingScarf();
    if (this.torso) {
      this.torso.add(scarf);
    } else {
      scarf.position.set(0, 1.38, 0.14);
      model.add(scarf);
    }

    this.snowboardGroup.visible = false;
    this.snowboardGroup.position.set(0, 0.04, 0);
    model.add(this.snowboardGroup);

    this.hangGliderGroup.visible = false;
    this.hangGliderGroup.position.set(0, 1.48, -0.1);
    model.add(this.hangGliderGroup);

    this.root.add(model);
  }

  public setSnowboardModel(template: THREE.Object3D): void {
    if (this.snowboardLoaded) return;
    this.snowboardLoaded = true;
    const board = template.clone();
    board.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        this.meshes.push(obj);
      }
    });
    // Heroic third-person snowboard scale so deck & glowing colors pop clearly beneath the runner
    board.scale.set(1.42, 1.15, 1.38);
    this.snowboardGroup.add(board);
    this.snowboardGroup.visible = false;
  }

  public setHangGliderModel(template: THREE.Object3D): void {
    if (this.hangGliderLoaded) return;
    this.hangGliderLoaded = true;
    const glider = template.clone();
    glider.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = false;
        this.meshes.push(obj);
        this.hangGliderMeshes.add(obj);
      }
    });
    // Sweeping alpine delta-wing scale above the mountaineer's harness
    glider.scale.set(0.92, 0.92, 0.96);
    this.hangGliderGroup.add(glider);
    this.hangGliderGroup.visible = false;
  }

  private setLimbFlex(
    elbowL: number,
    elbowR: number,
    kneeL: number,
    kneeR: number,
    lerp: number
  ): void {
    // Positive knee rotation bends shin backward (+Z); negative elbow rotation bends forearm forward (-Z)
    if (this.forearmL) {
      this.forearmL.rotation.x += (elbowL - this.forearmL.rotation.x) * lerp;
    }
    if (this.forearmR) {
      this.forearmR.rotation.x += (elbowR - this.forearmR.rotation.x) * lerp;
    }
    if (this.shinL) {
      this.shinL.rotation.x += (kneeL - this.shinL.rotation.x) * lerp;
    }
    if (this.shinR) {
      this.shinR.rotation.x += (kneeR - this.shinR.rotation.x) * lerp;
    }
  }

  public update(dt: number, state: RunnerAnimState): void {
    if (!this.model) return;

    const isSkating = state.activePowerup === 'iceSkates';
    const isSnowboarding = state.activePowerup === 'snowboard';
    const isGliding = Boolean(state.isGliding) || state.activePowerup === 'hangGlider';
    const isTurbo = state.activePowerup === 'speedBoots' || Boolean(state.turboActive);

    // Update grounded contact shadow (shrinks and softens smoothly as runner jumps or glides)
    const airFade = Math.max(0, 1 - state.jumpY / (isGliding ? 8.5 : 3.8));
    this.contactShadow.visible = !state.isClingingSkids && airFade > 0.04;
    this.contactShadow.position.y = 0.03 - state.jumpY;
    const shadowScale = isGliding ? 1.65 + airFade * 0.55 : 0.72 + airFade * 0.35;
    this.contactShadow.scale.set(
      isGliding ? shadowScale * 1.45 : isSnowboarding ? shadowScale * 1.25 : shadowScale,
      1,
      isSnowboarding ? shadowScale * 1.35 : shadowScale
    );
    this.contactShadowMat.uniforms.uOpacity.value = (isGliding ? 0.34 : 0.44) * airFade;

    // Toggle snowboard & hang glider visibility
    this.snowboardGroup.visible = isSnowboarding;
    this.hangGliderGroup.visible = isGliding;

    const bankScale = isGliding ? 0.66 : isSnowboarding ? 0.58 : isSkating ? 0.44 : 0.34;
    const targetBank = -state.steer * bankScale;
    const targetYaw = isGliding
      ? -state.steer * 0.26
      : isSnowboarding
        ? -state.steer * 0.32
        : -state.steer * (isSkating ? 0.28 : 0.22);
    const lerpRate = Math.min(1, dt * (isGliding ? 8.5 : isSnowboarding ? 14 : 18));
    this.currentBank += (targetBank - this.currentBank) * lerpRate;
    this.currentYawLean += (targetYaw - this.currentYawLean) * lerpRate;

    const targetModelPitch = isGliding
      ? (state.glidePitch ?? 0.06)
      : state.isSliding
        ? 0.22
        : isSnowboarding && state.jumpY > 0.2
          ? -0.14
          : 0;
    this.currentModelPitch += (targetModelPitch - this.currentModelPitch) * Math.min(1, dt * (isGliding ? 10 : 20));

    // Apply trick rotations on top of carving bank/yaw when airborne on snowboard
    let trickSpinY = 0;
    let trickFlipX = 0;
    let trickRollZ = 0;
    const trick = state.activeTrick ?? null;
    const tProg = Math.max(0, Math.min(1, state.trickProgress ?? 0));
    const easeT = tProg < 0.5 ? 2 * tProg * tProg : 1 - Math.pow(-2 * tProg + 2, 2) / 2;

    if (isSnowboarding && trick && state.jumpY > 0.08) {
      if (trick === 'spin360') {
        trickSpinY = easeT * Math.PI * 2;
        trickRollZ = Math.sin(tProg * Math.PI) * 0.32;
      } else if (trick === 'flip') {
        trickFlipX = -easeT * Math.PI * 2;
      } else if (trick === 'grab') {
        const grabBell = Math.sin(tProg * Math.PI);
        trickRollZ = grabBell * 0.48;
        trickSpinY = grabBell * 0.52;
        trickFlipX = -grabBell * 0.26;
      }
    }

    // --- JUMP TAKEOFF STRETCH & LANDING SQUASH SPRING PHYSICS ---
    const isAirborne = state.jumpY > 0.12 && !state.isClingingSkids && !isGliding;
    if (isAirborne && !this.wasAirborne) {
      // Crisp takeoff stretch
      this.squashY = 1.12;
      this.squashVel = 0.6;
    } else if (!isAirborne && this.wasAirborne) {
      // Expressive landing impact squash
      this.squashY = 0.84;
      this.squashVel = -1.6;
    }
    this.wasAirborne = isAirborne;
    // Critically damped spring back to 1.0
    const springK = 140.0;
    const damp = 14.5;
    this.squashVel += ((1.0 - this.squashY) * springK - this.squashVel * damp) * dt;
    this.squashY = Math.max(0.76, Math.min(1.18, this.squashY + this.squashVel * dt));
    const invXZ = 1.0 / Math.sqrt(this.squashY);
    this.model.scale.set(invXZ, this.squashY, invXZ);

    // --- FLOWING 3D ALPINE SCARF WIND FLUTTER ---
    const windSpeed = state.isRunning ? Math.max(12, state.speed) : 5;
    this.scarfTime += dt * (4.5 + windSpeed * 0.34);
    for (let i = 0; i < this.scarfSegments.length; i++) {
      const seg = this.scarfSegments[i];
      const wave = Math.sin(this.scarfTime - i * 0.95);
      const wave2 = Math.cos(this.scarfTime * 1.35 - i * 0.7);
      const amp = (0.14 + Math.min(0.28, windSpeed * 0.006)) * (0.7 + i * 0.32);
      const lift = state.isRunning ? 0.16 + Math.min(0.24, windSpeed * 0.005) : -0.35;
      seg.rotation.x = (i === 0 ? lift : 0) + wave * amp - (state.jumpY > 0.15 ? 0.12 : 0);
      seg.rotation.y = -state.steer * (0.18 + i * 0.08) + wave2 * amp * 0.85;
      seg.rotation.z = wave * amp * 0.45;
    }

    this.model.rotation.z = this.currentBank + trickRollZ;
    this.model.rotation.y = this.currentYawLean + trickSpinY;
    this.model.rotation.x = this.currentModelPitch + trickFlipX;

    // Subtle visibility blink during brief post-stumble recovery
    const blinkHidden =
      state.invulnTimer > 0 && Math.floor(state.invulnTimer * 18) % 2 === 0;
    for (const m of this.meshes) {
      if (m.parent === this.snowboardGroup || m.parent?.parent === this.snowboardGroup) {
        m.visible = isSnowboarding && !blinkHidden;
      } else if (this.hangGliderMeshes.has(m)) {
        m.visible = isGliding && !blinkHidden;
      } else {
        m.visible = !blinkHidden;
      }
    }

    const jointLerp = Math.min(1, dt * 20);
    const shiver = Math.max(0, Math.min(1, state.shiverIntensity ?? 0));
    this.shiverPhase += dt * (36.0 + shiver * 14.0);

    // --- HANG GLIDER SOARING FLIGHT POSE ---
    if (isGliding) {
      this.runPhase += dt * 4.2;
      const airSway = Math.sin(this.runPhase) * 0.08;
      this.currentHipY += (0.88 - this.currentHipY) * Math.min(1, dt * 14);
      if (this.hips) {
        this.hips.position.y = this.currentHipY;
        this.hips.rotation.y = 0;
      }
      if (this.torso) {
        // Aerodynamic forward-leaning harness flight stance gripping the A-frame control bar
        this.torso.rotation.x = 0.56 + airSway * 0.25;
        this.torso.rotation.y = -state.steer * 0.14;
        this.torso.rotation.z = -state.steer * 0.12;
      }
      if (this.head) {
        this.head.rotation.x = -0.44;
        this.head.rotation.y = -state.steer * 0.22;
        this.head.rotation.z = 0;
      }
      if (this.armL) {
        this.armL.rotation.x = -2.25;
        this.armL.rotation.z = -0.34;
      }
      if (this.armR) {
        this.armR.rotation.x = -2.25;
        this.armR.rotation.z = 0.34;
      }
      if (this.legL) this.legL.rotation.x = 0.58 + airSway * 0.4;
      if (this.legR) this.legR.rotation.x = 0.48 - airSway * 0.4;
      this.setLimbFlex(-0.42, -0.42, 0.34 + airSway * 0.15, 0.28 - airSway * 0.15, jointLerp);
      return;
    }

    if (state.isClingingSkids) {
      // Heroic clinging pose hanging from the helicopter supply harness/skids
      this.runPhase += dt * 7.2;
      const windSway = Math.sin(this.runPhase) * 0.22;
      this.currentHipY += (0.86 - this.currentHipY) * Math.min(1, dt * 16);
      if (this.hips) {
        this.hips.position.y = this.currentHipY;
        this.hips.rotation.y = 0;
      }
      if (this.torso) {
        this.torso.rotation.x = -0.16 + windSway * 0.22;
        this.torso.rotation.y = 0;
        this.torso.rotation.z = windSway * 0.16;
      }
      if (this.head) {
        this.head.rotation.x = 0.22;
        this.head.rotation.y = Math.sin(this.runPhase * 0.4) * 0.2;
      }
      if (this.armL) {
        this.armL.rotation.x = -2.75;
        this.armL.rotation.z = -0.16;
      }
      if (this.armR) {
        this.armR.rotation.x = -2.75;
        this.armR.rotation.z = 0.16;
      }
      if (this.legL) this.legL.rotation.x = 0.26 + windSway * 0.35;
      if (this.legR) this.legR.rotation.x = 0.14 - windSway * 0.35;
      this.setLimbFlex(-0.35, -0.35, 0.55 + windSway * 0.2, 0.42 - windSway * 0.2, jointLerp);
      return;
    }

    if (!state.isRunning) {
      // Confident athletic mountaineer idle breathing stance on the mountain ridge
      this.runPhase += dt * 2.4;
      const breath = Math.sin(this.runPhase) * 0.018;
      this.currentHipY += (0.93 + breath - this.currentHipY) * Math.min(1, dt * 14);
      if (this.hips) {
        this.hips.position.y = this.currentHipY;
        this.hips.rotation.y = 0;
      }
      if (this.torso) {
        this.torso.rotation.x = 0.08 + breath * 0.6;
        this.torso.rotation.y = Math.sin(this.runPhase * 0.35) * 0.05;
        this.torso.rotation.z = 0;
      }
      if (this.head) {
        this.head.rotation.x = -0.04;
        this.head.rotation.y = Math.sin(this.runPhase * 0.45) * 0.18;
        this.head.rotation.z = 0;
      }
      if (this.legL) this.legL.rotation.x = -0.08;
      if (this.legR) this.legR.rotation.x = 0.06;
      if (this.armL) {
        this.armL.rotation.x = 0.08;
        this.armL.rotation.z = -0.12;
      }
      if (this.armR) {
        this.armR.rotation.x = -0.08;
        this.armR.rotation.z = 0.12;
      }
      this.setLimbFlex(-0.32, -0.36, 0.14, 0.12, jointLerp);
      this.applyShiverOverlay(shiver);
      return;
    }

    if (state.stumbleTimer > 0) {
      this.runPhase += dt * 18;
      this.currentHipY += (0.84 - this.currentHipY) * Math.min(1, dt * 16);
      if (this.hips) {
        this.hips.position.y = this.currentHipY + Math.abs(Math.sin(this.runPhase)) * 0.05;
        this.hips.rotation.y = 0;
      }
      if (this.torso) {
        this.torso.rotation.x = 0.44;
        this.torso.rotation.z = Math.sin(this.runPhase * 1.4) * 0.24;
      }
      if (this.armL) {
        this.armL.rotation.x = -0.75;
        this.armL.rotation.z = -0.45;
      }
      if (this.armR) {
        this.armR.rotation.x = -0.65;
        this.armR.rotation.z = 0.45;
      }
      if (this.legL) this.legL.rotation.x = Math.sin(this.runPhase) * 0.42;
      if (this.legR) this.legR.rotation.x = -Math.sin(this.runPhase) * 0.42;
      this.setLimbFlex(-0.65, -0.7, 0.55, 0.55, jointLerp);
      return;
    }

    // Dedicated sleek alpine duck / power-slide pose (drops visual silhouette well below 1.0m)
    if (state.isSliding && state.jumpY <= 0.12) {
      this.currentHipY += (0.42 - this.currentHipY) * Math.min(1, dt * 26);
      if (this.hips) {
        this.hips.position.y = this.currentHipY;
        this.hips.rotation.y = isSnowboarding ? 0.58 : -0.18;
      }
      if (this.torso) {
        this.torso.rotation.x = 0.82;
        this.torso.rotation.y = -state.steer * 0.18;
        this.torso.rotation.z = -state.steer * 0.16;
      }
      if (this.head) {
        this.head.rotation.x = -0.62;
        this.head.rotation.y = 0;
        this.head.rotation.z = 0;
      }
      if (this.legL) this.legL.rotation.x = isSnowboarding ? -0.52 : -1.05;
      if (this.legR) this.legR.rotation.x = isSnowboarding ? 0.45 : 0.42;
      if (this.armL) {
        this.armL.rotation.x = 0.72;
        this.armL.rotation.z = -0.38;
      }
      if (this.armR) {
        this.armR.rotation.x = 0.72;
        this.armR.rotation.z = 0.38;
      }
      this.setLimbFlex(-0.55, -0.55, isSnowboarding ? 1.15 : 0.28, isSnowboarding ? 1.1 : 1.48, jointLerp);
      this.applyShiverOverlay(shiver * 0.6);
      return;
    }

    // --- SNOWBOARD MODE (Athletic Carving & Mid-Air Trick Stance) ---
    if (isSnowboarding) {
      this.runPhase += dt * 4.8;
      const carveBob = Math.sin(this.runPhase) * 0.025;
      const inAir = state.jumpY > 0.08;
      const isGrab = inAir && trick === 'grab';
      const targetHip = isGrab ? 0.72 : inAir ? 0.82 : 0.84 + carveBob;
      this.currentHipY += (targetHip - this.currentHipY) * Math.min(1, dt * 20);

      if (this.hips) {
        this.hips.position.y = this.currentHipY;
        this.hips.rotation.y = 0.65;
      }
      if (this.torso) {
        this.torso.rotation.x = isGrab ? 0.58 : inAir ? 0.30 : 0.24;
        this.torso.rotation.y = -0.30 - state.steer * 0.2;
        this.torso.rotation.z = -state.steer * 0.22;
      }
      if (this.head) {
        this.head.rotation.x = -0.18;
        this.head.rotation.y = -0.34;
        this.head.rotation.z = 0;
      }
      if (this.legL) this.legL.rotation.x = inAir ? -0.55 : -0.34;
      if (this.legR) this.legR.rotation.x = inAir ? 0.22 : 0.14;
      if (this.armL) {
        this.armL.rotation.x = isGrab ? -0.45 : inAir ? -0.35 : -0.12;
        this.armL.rotation.z = isGrab ? -0.88 : -0.72 - state.steer * 0.2;
      }
      if (this.armR) {
        this.armR.rotation.x = isGrab ? 0.82 : inAir ? 0.28 : 0.18;
        this.armR.rotation.z = isGrab ? 0.16 : 0.72 - state.steer * 0.2;
      }
      this.setLimbFlex(
        isGrab ? -0.45 : -0.55,
        isGrab ? -0.22 : -0.55,
        inAir ? 0.92 : 0.56,
        inAir ? 0.82 : 0.52,
        jointLerp
      );
      this.applyShiverOverlay(inAir ? shiver * 0.25 : shiver * 0.85);
      return;
    }

    // Reset hip yaw outside snowboard mode
    if (this.hips) {
      this.hips.rotation.y = 0;
    }

    if (state.jumpY > 0.08) {
      if (state.inBigAir) {
        // Heroic alpine chasm leap pose: dramatic forward chest lift, lead knee driven high,
        // trailing leg extended far back, arms sweeping wide for mid-air balance!
        const airBob = Math.sin(this.scarfTime * 0.45) * 0.06;
        this.currentHipY += (0.98 - this.currentHipY) * Math.min(1, dt * 18);
        if (this.hips) this.hips.position.y = this.currentHipY;
        if (this.torso) {
          this.torso.rotation.x = 0.14 + airBob * 0.5;
          this.torso.rotation.y = -state.steer * 0.22 + 0.12;
          this.torso.rotation.z = -state.steer * 0.18;
        }
        if (this.head) {
          this.head.rotation.x = -0.18;
          this.head.rotation.y = -state.steer * 0.16;
          this.head.rotation.z = 0;
        }
        if (this.legL) this.legL.rotation.x = -1.08 + airBob;
        if (this.legR) this.legR.rotation.x = 0.62 - airBob;
        if (this.armL) {
          this.armL.rotation.x = -1.15;
          this.armL.rotation.z = -0.68 - state.steer * 0.15;
        }
        if (this.armR) {
          this.armR.rotation.x = 0.48;
          this.armR.rotation.z = 0.68 - state.steer * 0.15;
        }
        this.setLimbFlex(-0.62, -0.58, 1.38, 0.28, jointLerp);
        this.applyShiverOverlay(shiver * 0.25);
        return;
      }

      // Dynamic athletic alpine jump (lead knee tucked, rear leg trailing, arms balanced)
      this.currentHipY += (0.94 - this.currentHipY) * Math.min(1, dt * 22);
      if (this.hips) this.hips.position.y = this.currentHipY;
      if (this.torso) {
        this.torso.rotation.x = 0.28;
        this.torso.rotation.y = 0.08;
        this.torso.rotation.z = 0;
      }
      if (this.head) {
        this.head.rotation.x = -0.14;
        this.head.rotation.y = 0;
        this.head.rotation.z = 0;
      }
      if (this.legL) this.legL.rotation.x = -0.78;
      if (this.legR) this.legR.rotation.x = 0.34;
      if (this.armL) {
        this.armL.rotation.x = 0.42;
        this.armL.rotation.z = -0.28;
      }
      if (this.armR) {
        this.armR.rotation.x = -0.88;
        this.armR.rotation.z = 0.24;
      }
      this.setLimbFlex(-1.05, -0.85, 1.15, 0.52, jointLerp);
      this.applyShiverOverlay(shiver * 0.45);
      return;
    }

    if (state.iceSlideTimer > 0 && !isSkating) {
      // Slippery balance recovery on icy patch
      this.runPhase += dt * 12;
      this.currentHipY += (0.86 - this.currentHipY) * Math.min(1, dt * 16);
      if (this.hips) this.hips.position.y = this.currentHipY;
      if (this.torso) {
        this.torso.rotation.x = 0.22;
        this.torso.rotation.z = Math.sin(this.runPhase) * 0.20;
      }
      if (this.armL) {
        this.armL.rotation.x = -0.15;
        this.armL.rotation.z = -0.68;
      }
      if (this.armR) {
        this.armR.rotation.x = -0.15;
        this.armR.rotation.z = 0.68;
      }
      if (this.legL) this.legL.rotation.x = -0.26;
      if (this.legR) this.legR.rotation.x = 0.18;
      this.setLimbFlex(-0.45, -0.45, 0.48, 0.42, jointLerp);
      this.applyShiverOverlay(shiver * 0.7);
      return;
    }

    // Ice Skates power-up: smooth low speed-skater carving glide
    if (isSkating) {
      this.runPhase += dt * 6.8;
      const glide = Math.sin(this.runPhase);
      this.currentHipY += (0.78 - this.currentHipY) * Math.min(1, dt * 16);
      if (this.hips) this.hips.position.y = this.currentHipY + Math.abs(glide) * 0.035;
      if (this.torso) {
        this.torso.rotation.x = 0.44;
        this.torso.rotation.y = glide * 0.20;
        this.torso.rotation.z = -glide * 0.12;
      }
      if (this.head) {
        this.head.rotation.x = -0.30;
        this.head.rotation.y = -glide * 0.1;
        this.head.rotation.z = 0;
      }
      if (this.legL) this.legL.rotation.x = glide * 0.62 - 0.15;
      if (this.legR) this.legR.rotation.x = -glide * 0.62 - 0.15;
      if (this.armL) {
        this.armL.rotation.x = 0.48 - glide * 0.42;
        this.armL.rotation.z = -0.28;
      }
      if (this.armR) {
        this.armR.rotation.x = 0.48 + glide * 0.42;
        this.armR.rotation.z = 0.28;
      }
      this.setLimbFlex(
        -0.95,
        -0.95,
        0.55 + Math.max(0, -glide) * 0.55,
        0.55 + Math.max(0, glide) * 0.55,
        jointLerp
      );
      this.applyShiverOverlay(shiver * 0.75);
      return;
    }

    // --- REALISTIC BIOMECHANICAL DOWNHILL SPRINT CYCLE ---
    const strideRate = (isTurbo ? 14.2 : 9.6) + (state.speed / 38) * (isTurbo ? 8.8 : 7.0);
    this.runPhase += dt * strideRate;
    const sVal = Math.sin(this.runPhase);
    const cVal = Math.cos(this.runPhase);
    const stepSign = sVal >= 0 ? 1 : -1;
    if (stepSign !== this.lastStepSign) {
      this.lastStepSign = stepSign;
      this.onFootstep?.();
    }

    // Realistic vertical center-of-mass oscillation during sprint
    const bounce = Math.abs(cVal) * (isTurbo ? 0.095 : 0.075);
    this.currentHipY += (0.91 - this.currentHipY) * Math.min(1, dt * 20);
    if (this.hips) {
      this.hips.position.y = this.currentHipY + bounce;
    }
    if (this.torso) {
      this.torso.rotation.x = (isTurbo ? 0.36 : 0.24) + bounce * 0.25;
      this.torso.rotation.y = sVal * 0.13;
      this.torso.rotation.z = -sVal * 0.04;
    }
    if (this.head) {
      this.head.rotation.x = isTurbo ? -0.24 : -0.16;
      this.head.rotation.y = -sVal * 0.09;
      this.head.rotation.z = 0;
    }

    // Thigh swing: negative X swings thigh forward (-Z), positive X extends thigh back (+Z)
    const legAmp = isTurbo ? 0.96 : 0.80;
    const thighL = -sVal * legAmp - 0.12;
    const thighR = sVal * legAmp - 0.12;
    if (this.legL) this.legL.rotation.x = thighL;
    if (this.legR) this.legR.rotation.x = thighR;

    // Realistic knee flexion: heels kick up on trailing recovery, straighten slightly before foot strike
    const kneeL = 0.24 + Math.max(0, Math.sin(this.runPhase - 0.65)) * (isTurbo ? 1.25 : 1.05);
    const kneeR = 0.24 + Math.max(0, Math.sin(this.runPhase + Math.PI - 0.65)) * (isTurbo ? 1.25 : 1.05);

    // Opposite athletic arm pump with bent elbows
    const armAmp = isTurbo ? 0.92 : 0.76;
    if (this.armL) {
      this.armL.rotation.x = sVal * armAmp + 0.08;
      this.armL.rotation.z = -0.10;
    }
    if (this.armR) {
      this.armR.rotation.x = -sVal * armAmp + 0.08;
      this.armR.rotation.z = 0.10;
    }

    // Forearms flex deeper (~85-105 deg) as arms drive forward
    const elbowL = -1.15 - Math.max(0, -sVal) * 0.45;
    const elbowR = -1.15 - Math.max(0, sVal) * 0.45;
    this.setLimbFlex(elbowL, elbowR, kneeL, kneeR, Math.min(1, dt * 28));
    this.applyShiverOverlay(isTurbo ? shiver * 0.35 : shiver);
  }
}
