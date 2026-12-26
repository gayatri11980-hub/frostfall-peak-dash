import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  getEscapeRampS,
  getMegaAvalancheDropSide,
  trackCenterX,
  trackWorldPos,
  trackY,
  trackYaw,
} from './track';

export class RescueHelicopterSystem {
  private scene: THREE.Scene;
  public readonly heliGroup = new THREE.Group();
  public readonly rampGroup = new THREE.Group();
  private model: THREE.Object3D | null = null;
  private mainRotor: THREE.Object3D | null = null;
  private tailRotor: THREE.Object3D | null = null;

  // Volumetric searchlight cone, strobe beacon & glowing grapple target ring
  private searchlightCone: THREE.Mesh;
  private beaconGlow: THREE.Mesh;
  private beaconMat: THREE.MeshBasicMaterial;
  private targetRing: THREE.Mesh;
  private targetRingMat: THREE.MeshBasicMaterial;

  // Dynamic grappling hook cable between runner & landing skids
  private grappleCable: THREE.Mesh;
  private grappleCableMat: THREE.MeshBasicMaterial;

  // Rescue flares flanking the extraction jump ramp
  private flareFlames: THREE.Mesh[] = [];

  private escapeRampS = getEscapeRampS(0);
  private heliHoverPos = new THREE.Vector3();
  private heliCurrentPos = new THREE.Vector3();
  private heliBaseYaw = 0;
  private time = 0;
  private liftoffTime = 0;
  private missedTime = 0;

  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    // 1. Volumetric searchlight beam cone (sweeps from helicopter nose onto extraction ramp)
    const coneGeo = new THREE.ConeGeometry(3.4, 15.0, 18, 1, true);
    coneGeo.translate(0, -7.5, 0);
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0xfff3c4,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.searchlightCone = new THREE.Mesh(coneGeo, coneMat);
    this.searchlightCone.position.set(0, 0.85, -2.55);
    this.searchlightCone.rotation.x = -0.38;
    this.heliGroup.add(this.searchlightCone);

    // 2. Pulsing red strobe beacon halo
    const beaconGeo = new THREE.SphereGeometry(0.32, 10, 8);
    this.beaconMat = new THREE.MeshBasicMaterial({
      color: 0xff2a1a,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.beaconGlow = new THREE.Mesh(beaconGeo, this.beaconMat);
    this.beaconGlow.position.set(0, 2.75, 1.0);
    this.heliGroup.add(this.beaconGlow);

    // 3. Glowing cyan/gold grapple target ring right under the landing skids
    const ringGeo = new THREE.TorusGeometry(1.15, 0.09, 8, 28);
    this.targetRingMat = new THREE.MeshBasicMaterial({
      color: 0x38f2ff,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.targetRing = new THREE.Mesh(ringGeo, this.targetRingMat);
    this.targetRing.position.set(0, -0.35, -0.35);
    this.targetRing.rotation.x = Math.PI / 2;
    this.heliGroup.add(this.targetRing);

    this.heliGroup.visible = false;
    this.scene.add(this.heliGroup);

    // 4. Build the cliffside extraction jump ramp with rescue flares & chevron markings
    this.buildExtractionRamp();
    this.rampGroup.visible = false;
    this.scene.add(this.rampGroup);

    // 5. Dynamic grappling hook cable
    const cableGeo = new THREE.CylinderGeometry(0.045, 0.045, 1.0, 6);
    this.grappleCableMat = new THREE.MeshBasicMaterial({
      color: 0x7ef9ff,
    });
    this.grappleCable = new THREE.Mesh(cableGeo, this.grappleCableMat);
    this.grappleCable.visible = false;
    this.scene.add(this.grappleCable);
  }

  private buildExtractionRamp(): void {
    // Wide, dramatic icy cliffside launch ramp spanning the center-to-sides of the track
    const rampW = 7.4;
    const rampLen = 9.5;
    const rampH = 2.65;

    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.lineTo(rampLen, 0);
    shape.lineTo(rampLen, rampH);
    shape.lineTo(0, 0.12);
    shape.closePath();

    const extrudeGeo = new THREE.ExtrudeGeometry(shape, {
      depth: rampW,
      bevelEnabled: false,
    });
    // Center width along X, align length along -Z (ascending toward -Z)
    extrudeGeo.translate(-rampLen * 0.5, 0, -rampW * 0.5);
    extrudeGeo.rotateY(Math.PI / 2);

    const rampMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#cceeff'),
      emissive: new THREE.Color('#134b70'),
      emissiveIntensity: 0.35,
      roughness: 0.28,
      metalness: 0.12,
      flatShading: true,
    });
    const rampMesh = new THREE.Mesh(extrudeGeo, rampMat);
    rampMesh.receiveShadow = true;
    rampMesh.castShadow = true;
    this.rampGroup.add(rampMesh);

    // Glowing rescue extraction chevron strips on the ramp surface
    const stripeMat = new THREE.MeshBasicMaterial({ color: 0xffb703 });
    const cyanStripeMat = new THREE.MeshBasicMaterial({ color: 0x38f2ff });
    const slopeAngle = Math.atan2(rampH - 0.12, rampLen);
    for (let i = 0; i < 4; i++) {
      const frac = 0.22 + i * 0.22;
      const z = rampLen * 0.5 - frac * rampLen;
      const y = 0.12 + frac * (rampH - 0.12) + 0.08;
      const stripe = new THREE.Mesh(
        new THREE.BoxGeometry(rampW * 0.78, 0.08, 0.55),
        i % 2 === 0 ? stripeMat : cyanStripeMat
      );
      stripe.position.set(0, y, z);
      stripe.rotation.x = slopeAngle;
      this.rampGroup.add(stripe);
    }

    // Twin alpine rescue signal flares flanking the launch lip
    const flarePoleGeo = new THREE.CylinderGeometry(0.11, 0.14, 0.9, 8);
    const flarePoleMat = new THREE.MeshStandardMaterial({
      color: 0xe63922,
      roughness: 0.45,
      metalness: 0.2,
    });
    const flameGeo = new THREE.ConeGeometry(0.32, 1.35, 7);
    const flameMat = new THREE.MeshBasicMaterial({
      color: 0xff6b35,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    for (const side of [-1, 1] as const) {
      const pole = new THREE.Mesh(flarePoleGeo, flarePoleMat);
      pole.position.set(side * (rampW * 0.5 + 0.45), rampH + 0.35, -rampLen * 0.48);
      this.rampGroup.add(pole);

      const flame = new THREE.Mesh(flameGeo, flameMat);
      flame.position.set(side * (rampW * 0.5 + 0.45), rampH + 1.35, -rampLen * 0.48);
      this.rampGroup.add(flame);
      this.flareFlames.push(flame);
    }
  }

  public async load(loader: GLTFLoader): Promise<void> {
    const gltf = await loader.loadAsync('assets/models/helicopter.glb');
    const model = gltf.scene;
    model.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });
    // Heroic rescue chopper scale
    model.scale.setScalar(1.22);

    this.model = model;
    this.mainRotor = model.getObjectByName('MainRotor') ?? null;
    this.tailRotor = model.getObjectByName('TailRotor') ?? null;
    this.heliGroup.add(model);
  }

  public getEscapeRampS(): number {
    return this.escapeRampS;
  }

  public reset(rampS = getEscapeRampS(0)): void {
    this.escapeRampS = rampS;
    this.liftoffTime = 0;
    this.missedTime = 0;
    this.grappleCable.visible = false;

    // Position cliffside extraction ramp flush on the track at escapeRampS
    const rampPos = trackWorldPos(this.escapeRampS, 0, 0);
    this.rampGroup.position.copy(rampPos);
    this.rampGroup.rotation.y = trackYaw(this.escapeRampS);
    this.rampGroup.visible = false;

    // Hover helicopter 15m beyond the ramp lip, shifted slightly toward the open cliffside sky so it never clips inland cliffs
    const heliS = this.escapeRampS + 15.0;
    const dropSide = getMegaAvalancheDropSide(this.escapeRampS);
    this.heliHoverPos.set(
      trackCenterX(heliS) + dropSide * 1.8,
      trackY(this.escapeRampS) + 6.8,
      -heliS
    );
    this.heliCurrentPos.copy(this.heliHoverPos);
    this.heliBaseYaw = trackYaw(heliS) + dropSide * Math.PI * 0.72; // Three-quarter heroic profile showing skids, nose & rescue emblem!

    this.heliGroup.position.copy(this.heliCurrentPos);
    this.heliGroup.rotation.set(0.06, this.heliBaseYaw, 0);
    this.heliGroup.visible = false;
    this.targetRing.visible = true;
  }

  public getSkidAttachWorldPos(out = new THREE.Vector3()): THREE.Vector3 {
    // Grapple bar sits directly below the fuselage center between the landing skids
    return out.set(
      this.heliCurrentPos.x,
      this.heliCurrentPos.y + 0.18,
      this.heliCurrentPos.z
    );
  }

  public getHelicopterWorldPos(out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(this.heliCurrentPos);
  }

  public updateGrappleCable(fromWorld: THREE.Vector3, visible: boolean): void {
    this.grappleCable.visible = visible;
    if (!visible) return;
    const toWorld = this.getSkidAttachWorldPos(this.tmpVecA);
    const diff = this.tmpVecB.subVectors(toWorld, fromWorld);
    const len = diff.length();
    if (len < 0.05) {
      this.grappleCable.visible = false;
      return;
    }
    this.grappleCable.position.copy(fromWorld).addScaledVector(diff, 0.5);
    this.grappleCable.scale.set(1, len, 1);
    this.grappleCable.quaternion.setFromUnitVectors(this.tmpUp, diff.normalize());
  }

  public update(
    dt: number,
    playerS: number,
    phase: 'none' | 'approaching' | 'prompt' | 'grappling' | 'liftoff' | 'escaped' | 'missed'
  ): { rotorProximity01: number } {
    this.time += dt;

    const distToRamp = this.escapeRampS - playerS;
    const shouldShow =
      phase !== 'none' || (distToRamp < 135 && distToRamp > -65);

    this.rampGroup.visible = shouldShow;
    this.heliGroup.visible = shouldShow;

    if (!shouldShow) {
      this.grappleCable.visible = false;
      return { rotorProximity01: 0 };
    }

    // Spin main and tail rotors briskly (slower visually during slow-mo since dt is scaled, or keep fast!)
    if (this.mainRotor) {
      this.mainRotor.rotation.y += dt * 26.0;
    }
    if (this.tailRotor) {
      this.tailRotor.rotation.x += dt * 34.0;
    }

    // Pulse red strobe beacon & rescue flares
    const strobe = Math.sin(this.time * 12.0) > 0.35 ? 1.0 : 0.2;
    this.beaconMat.opacity = strobe * 0.95;
    this.beaconGlow.scale.setScalar(0.85 + strobe * 0.45);

    for (let i = 0; i < this.flareFlames.length; i++) {
      const f = this.flareFlames[i];
      const flicker = 0.82 + Math.sin(this.time * 24.0 + i * 2.1) * 0.22;
      f.scale.set(0.9 + flicker * 0.15, flicker, 0.9 + flicker * 0.15);
    }

    // Sweeping searchlight beam
    this.searchlightCone.rotation.z = Math.sin(this.time * 1.9) * 0.22;

    // Pulse grapple target ring intensely during prompt!
    const ringActive = phase === 'approaching' || phase === 'prompt';
    this.targetRing.visible = ringActive;
    if (ringActive) {
      const pulse = 1.0 + Math.sin(this.time * (phase === 'prompt' ? 16.0 : 6.0)) * 0.22;
      this.targetRing.scale.setScalar(pulse);
      this.targetRingMat.color.setHex(phase === 'prompt' ? 0xffe066 : 0x38f2ff);
      this.targetRingMat.opacity = phase === 'prompt' ? 0.98 : 0.65;
    }

    // Helicopter hover / liftoff / pull-away motion
    if (phase === 'liftoff' || phase === 'escaped') {
      this.liftoffTime += dt;
      const climbT = this.liftoffTime;
      // Dramatic heroic climb upward and slightly forward away from the roaring avalanche below
      const liftY = Math.pow(Math.min(climbT, 6.0), 1.32) * 3.8;
      const forwardZ = -climbT * 5.2;
      const driftX = Math.sin(climbT * 0.7) * 2.5;
      this.heliCurrentPos.set(
        this.heliHoverPos.x + driftX,
        this.heliHoverPos.y + liftY,
        this.heliHoverPos.z + forwardZ
      );
      // Slight forward pitch and celebratory bank as it lifts off
      const bank = Math.sin(climbT * 1.1) * 0.14;
      this.heliGroup.rotation.set(0.16, this.heliBaseYaw - climbT * 0.12, bank);
    } else if (phase === 'missed') {
      this.missedTime += dt;
      // Helicopter pulls up and away when player misses the skids
      this.heliCurrentPos.set(
        this.heliHoverPos.x + this.missedTime * 4.5,
        this.heliHoverPos.y + this.missedTime * 6.5,
        this.heliHoverPos.z - this.missedTime * 8.0
      );
      this.heliGroup.rotation.set(0.22, this.heliBaseYaw - 0.3, -0.18);
    } else {
      // Hovering over cliffside extraction point in alpine crosswind
      const bobY = Math.sin(this.time * 2.4) * 0.35;
      const swayX = Math.cos(this.time * 1.6) * 0.42;
      this.heliCurrentPos.set(
        this.heliHoverPos.x + swayX,
        this.heliHoverPos.y + bobY,
        this.heliHoverPos.z
      );
      this.heliGroup.rotation.set(
        0.05 + Math.sin(this.time * 1.9) * 0.04,
        this.heliBaseYaw + Math.sin(this.time * 1.1) * 0.05,
        Math.cos(this.time * 1.7) * 0.06
      );
    }

    this.heliGroup.position.copy(this.heliCurrentPos);

    // Rotor audio proximity [0..1]
    if (phase === 'grappling' || phase === 'liftoff' || phase === 'escaped') {
      return { rotorProximity01: phase === 'escaped' ? 0.55 : 1.0 };
    }
    const prox = Math.max(0, Math.min(1, 1 - Math.abs(distToRamp) / 115));
    return { rotorProximity01: prox };
  }
}
