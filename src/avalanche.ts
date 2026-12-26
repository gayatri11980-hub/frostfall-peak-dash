import * as THREE from 'three';
import { trackCenterX, trackY, trackYaw } from './track';

interface CloudBillow {
  mesh: THREE.Mesh;
  baseX: number;
  baseY: number;
  baseZ: number;
  baseScale: number;
  phase: number;
  speed: number;
}

interface DebrisChunk {
  mesh: THREE.Mesh;
  offsetX: number;
  phase: number;
  speed: number;
  rotSpeedX: number;
  rotSpeedY: number;
}

function createSculptedBillowGeometry(radius: number, detail: number, seedOffset = 0): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(radius, detail);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const dir = v.clone().normalize();
    // Multi-octave organic powder-cloud lobes so billows read as turbulent snow plumes rather than spheres
    const n1 = Math.sin(dir.x * 3.8 + seedOffset) * Math.cos(dir.y * 3.4 - seedOffset * 0.7) * Math.sin(dir.z * 3.6 + 1.1);
    const n2 = Math.sin(dir.x * 7.6 - dir.z * 6.2 + seedOffset) * Math.cos(dir.y * 8.1 + 0.5);
    const n3 = Math.cos(dir.x * 13.5 + dir.y * 12.0 - dir.z * 11.4);
    const ridge = Math.abs(n1) * 0.24 + n2 * 0.11 + n3 * 0.045;
    const disp = 0.88 + ridge;
    v.multiplyScalar(disp);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

function attachAvalanchePowderShader(mat: THREE.MeshStandardMaterial, rimColorHex: string, sssColorHex: string, cacheKey: string): void {
  const rimColor = new THREE.Color(rimColorHex);
  const sssColor = new THREE.Color(sssColorHex);
  mat.customProgramCacheKey = () => cacheKey;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uAvRimColor = { value: rimColor };
    shader.uniforms.uAvSssColor = { value: sssColor };
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform vec3 uAvRimColor;
         uniform vec3 uAvSssColor;`
      )
      .replace(
        '#include <dithering_fragment>',
        `vec3 avView = normalize(vViewPosition);
         vec3 avNorm = normalize(normal);
         float avFresnel = pow(1.0 - max(dot(avNorm, avView), 0.0), 2.4);
         float avShadowCrevice = clamp(1.0 - avNorm.y * 0.5 - 0.5, 0.0, 1.0);
         gl_FragColor.rgb = mix(gl_FragColor.rgb, gl_FragColor.rgb * 0.78 + uAvSssColor * 0.34, avShadowCrevice * 0.55);
         gl_FragColor.rgb += uAvRimColor * avFresnel * 0.42;
         #include <dithering_fragment>`
      );
  };
}

export class AvalancheWall {
  public readonly group = new THREE.Group();
  private billows: CloudBillow[] = [];
  private debris: DebrisChunk[] = [];
  private time = 0;

  constructor(scene: THREE.Scene, snowNormal?: THREE.Texture) {
    const cloudGeoA = createSculptedBillowGeometry(1.0, 3, 0.4);
    const cloudGeoB = createSculptedBillowGeometry(1.0, 3, 2.7);
    const brightSnowMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#f7fbff'),
      emissive: new THREE.Color('#355e82'),
      emissiveIntensity: 0.16,
      normalMap: snowNormal ?? null,
      normalScale: new THREE.Vector2(0.92, 0.92),
      roughness: 0.78,
      metalness: 0.02,
    });
    attachAvalanchePowderShader(brightSnowMat, '#e8f7ff', '#5898c8', 'avalanche-powder-bright-v2');

    const shadowSnowMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#bedcf5'),
      emissive: new THREE.Color('#1e3a58'),
      emissiveIntensity: 0.20,
      normalMap: snowNormal ?? null,
      normalScale: new THREE.Vector2(0.88, 0.88),
      roughness: 0.86,
      metalness: 0.02,
    });
    attachAvalanchePowderShader(shadowSnowMat, '#b8e4ff', '#285680', 'avalanche-powder-shadow-v2');

    const iceChunkMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#86e0ff'),
      emissive: new THREE.Color('#124a72'),
      emissiveIntensity: 0.24,
      roughness: 0.12,
      metalness: 0.14,
      clearcoat: 0.92,
      clearcoatRoughness: 0.08,
    });

    // Multi-layered towering wall of churning sculpted snow clouds spanning the chute width
    const rows = [
      { count: 12, yBase: 1.5, zOff: -1.8, spreadX: 16.8, scaleMin: 2.2, scaleMax: 3.3, mat: brightSnowMat },
      { count: 10, yBase: 4.8, zOff: 1.2, spreadX: 18.8, scaleMin: 3.1, scaleMax: 4.6, mat: brightSnowMat },
      { count: 9, yBase: 8.6, zOff: 4.4, spreadX: 20.8, scaleMin: 3.9, scaleMax: 5.5, mat: shadowSnowMat },
      { count: 7, yBase: 12.5, zOff: 8.0, spreadX: 22.5, scaleMin: 4.7, scaleMax: 6.4, mat: shadowSnowMat },
    ];

    let seed = 1337;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) | 0;
      return ((seed >>> 0) % 10000) / 10000;
    };

    for (const row of rows) {
      for (let i = 0; i < row.count; i++) {
        const frac = row.count === 1 ? 0 : (i / (row.count - 1)) * 2 - 1;
        const bx = frac * row.spreadX * 0.5 + (rand() - 0.5) * 1.5;
        const by = row.yBase + (rand() - 0.5) * 1.2 + (1 - Math.abs(frac)) * 1.6;
        const bz = row.zOff + Math.abs(frac) * 1.6 + (rand() - 0.5) * 1.2;
        const sc = row.scaleMin + rand() * (row.scaleMax - row.scaleMin);

        const mesh = new THREE.Mesh(i % 2 === 0 ? cloudGeoA : cloudGeoB, row.mat);
        mesh.position.set(bx, by, bz);
        mesh.scale.set(sc * 1.18, sc * 0.90, sc * 1.04);
        mesh.rotation.set(rand() * 3, rand() * 3, rand() * 3);
        this.group.add(mesh);

        this.billows.push({
          mesh,
          baseX: bx,
          baseY: by,
          baseZ: bz,
          baseScale: sc,
          phase: rand() * Math.PI * 2,
          speed: 2.5 + rand() * 2.2,
        });
      }
    }

    // Jagged tumbling ice & compacted snow boulders cascading down the leading crest
    const debrisGeo = createSculptedBillowGeometry(0.55, 1, 5.1);
    for (let i = 0; i < 24; i++) {
      const mat = i % 3 === 0 ? iceChunkMat : brightSnowMat;
      const mesh = new THREE.Mesh(debrisGeo, mat);
      const sc = 0.48 + rand() * 0.92;
      mesh.scale.set(sc * 1.15, sc * 0.88, sc);
      this.group.add(mesh);
      this.debris.push({
        mesh,
        offsetX: (rand() - 0.5) * 14.5,
        phase: rand() * Math.PI * 2,
        speed: 2.2 + rand() * 2.0,
        rotSpeedX: 2.5 + rand() * 4.0,
        rotSpeedY: 2.0 + rand() * 3.5,
      });
    }

    // Volumetric-style drifting snow-mist crest clouds & low ground powder-front surge
    const mistCanvas = document.createElement('canvas');
    mistCanvas.width = 128;
    mistCanvas.height = 128;
    const mCtx = mistCanvas.getContext('2d')!;
    const mGrad = mCtx.createRadialGradient(64, 64, 4, 64, 64, 64);
    mGrad.addColorStop(0, 'rgba(250, 253, 255, 0.78)');
    mGrad.addColorStop(0.42, 'rgba(220, 240, 255, 0.40)');
    mGrad.addColorStop(1, 'rgba(200, 228, 255, 0.0)');
    mCtx.fillStyle = mGrad;
    mCtx.fillRect(0, 0, 128, 128);
    const mistTex = new THREE.CanvasTexture(mistCanvas);
    mistTex.colorSpace = THREE.SRGBColorSpace;
    const mistMat = new THREE.MeshBasicMaterial({
      map: mistTex,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mistGeo = new THREE.PlaneGeometry(11.2, 8.4);
    for (let i = 0; i < 12; i++) {
      const frac = (i / 11) * 2 - 1;
      const mist = new THREE.Mesh(mistGeo, mistMat);
      const bx = frac * 12.0 + (rand() - 0.5) * 1.6;
      const by = i < 4 ? 1.8 + rand() * 1.6 : 4.6 + (i % 3) * 3.4;
      const bz = i < 4 ? -3.8 - rand() * 1.2 : -2.6 - (i % 2) * 1.4;
      mist.position.set(bx, by, bz);
      const sc = 0.9 + rand() * 0.58;
      mist.scale.set(sc, sc * 0.85, 1);
      this.group.add(mist);
      this.billows.push({
        mesh: mist,
        baseX: bx,
        baseY: by,
        baseZ: bz,
        baseScale: sc,
        phase: rand() * Math.PI * 2,
        speed: 1.7 + rand() * 1.5,
      });
    }

    scene.add(this.group);
  }

  public update(dt: number, avalancheS: number, proximity01: number, megaBlend = 0): void {
    this.time += dt * (1.0 + proximity01 * 0.75 + megaBlend * 0.75);

    const cx = trackCenterX(avalancheS);
    const cy = trackY(avalancheS);
    const yaw = trackYaw(avalancheS);

    this.group.position.set(cx, cy - 0.4, -avalancheS);
    this.group.rotation.y = yaw;

    // Swell the avalanche wall dramatically taller & wider during Mega-Avalanche without clipping camera Z
    const wallScaleX = 1.0 + megaBlend * 0.2;
    const wallScaleY = 1.0 + megaBlend * 0.34;
    const wallScaleZ = 1.0 + megaBlend * 0.08;
    this.group.scale.set(wallScaleX, wallScaleY, wallScaleZ);

    // Churning rolling wave animation on the snow billows & mist planes
    for (const b of this.billows) {
      const p = this.time * b.speed + b.phase;
      const amp = 1.0 + megaBlend * 0.45;
      const pulse = 1.0 + Math.sin(p) * 0.14 * amp;
      const isPlane = b.mesh.geometry instanceof THREE.PlaneGeometry;
      if (isPlane) {
        b.mesh.scale.set(b.baseScale * pulse, b.baseScale * 0.85 * (1 + Math.cos(p * 0.9) * 0.12), 1);
        b.mesh.position.set(
          b.baseX + Math.sin(p * 0.65) * 0.9 * amp,
          b.baseY + Math.cos(p * 0.85) * 0.65 * amp,
          b.baseZ - Math.sin(p * 0.75) * 0.55 * amp
        );
      } else {
        b.mesh.scale.set(
          b.baseScale * 1.15 * pulse,
          b.baseScale * 0.92 * (1.0 + Math.cos(p * 1.1) * 0.12 * amp),
          b.baseScale * pulse
        );
        b.mesh.position.set(
          b.baseX + Math.sin(p * 0.7) * 0.45 * amp,
          b.baseY + Math.cos(p) * 0.55 * amp,
          b.baseZ - Math.sin(p) * 0.75 * amp
        );
        b.mesh.rotation.x -= dt * (1.8 + megaBlend * 1.5);
      }
    }

    // Cascading tumbling debris chunks at the leading edge
    for (const d of this.debris) {
      const cycle = ((this.time * d.speed * 0.35 + d.phase) % 1 + 1) % 1;
      const y = (1 - cycle * cycle) * (7.2 + megaBlend * 3.2) + 0.35;
      const z = -2.2 - cycle * (4.4 + megaBlend * 2.2);
      d.mesh.position.set(d.offsetX, y, z);
      d.mesh.rotation.x -= dt * d.rotSpeedX * (1 + megaBlend * 0.6);
      d.mesh.rotation.y += dt * d.rotSpeedY * (1 + megaBlend * 0.6);
    }
  }
}
