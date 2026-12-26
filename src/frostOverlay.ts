interface CrystalGlint {
  x: number;
  y: number;
  size: number;
  phase: number;
  speed: number;
}

/**
 * Procedural 2D Canvas screen-edge frost & ice-crystal vignetting overlay.
 * Pre-bakes layered frosted rime and branching dendritic ice crystals on resize
 * so per-frame updates stay ultra-lightweight while dynamically scaling opacity,
 * inward thickness, and crystalline shimmer with speed, boosts, and blizzard whiteouts.
 * Always keeps the center viewport completely clear for crisp hazard visibility.
 */
export class FrostVignetteOverlay {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private rimeCanvas: HTMLCanvasElement;
  private crystalCanvas: HTMLCanvasElement;
  private glints: CrystalGlint[] = [];
  private width = 0;
  private height = 0;
  private displayIntensity = 0;
  private cleared = true;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.rimeCanvas = document.createElement('canvas');
    this.crystalCanvas = document.createElement('canvas');
    this.resize(window.innerWidth, window.innerHeight);
  }

  public resize(viewportW: number, viewportH: number): void {
    const w = Math.max(1, Math.floor(viewportW));
    const h = Math.max(1, Math.floor(viewportH));
    // Cap overlay backing resolution at 1x CSS pixels (max 1280px wide) for silky mobile & desktop fill-rate
    const scale = Math.min(1, 1280 / Math.max(w, h));
    const bw = Math.max(240, Math.floor(w * scale));
    const bh = Math.max(180, Math.floor(h * scale));

    if (bw === this.width && bh === this.height) return;
    this.width = bw;
    this.height = bh;
    this.canvas.width = bw;
    this.canvas.height = bh;
    this.rimeCanvas.width = bw;
    this.rimeCanvas.height = bh;
    this.crystalCanvas.width = bw;
    this.crystalCanvas.height = bh;

    this.bakeFrostLayers(bw, bh);
    this.cleared = false;
  }

  private bakeFrostLayers(w: number, h: number): void {
    const rCtx = this.rimeCanvas.getContext('2d');
    const cCtx = this.crystalCanvas.getContext('2d');
    if (!rCtx || !cCtx) return;

    rCtx.clearRect(0, 0, w, h);
    cCtx.clearRect(0, 0, w, h);
    this.glints = [];

    const cx = w * 0.5;
    const cy = h * 0.5;
    const maxR = Math.hypot(cx, cy);
    const minDim = Math.min(w, h);

    // Deterministic pseudo-random helper so crystal pattern looks artfully balanced on every viewport
    let seed = 0x4f1bbcdc;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) | 0;
      return ((seed >>> 0) % 10000) / 10000;
    };

    // 1. Outer Frosted Rime Layer (soft glacial mist + frozen glass condensation around edges only)
    rCtx.save();
    rCtx.translate(cx, cy);
    rCtx.scale(w / maxR * 0.52, h / maxR * 0.52);
    const rimeGrad = rCtx.createRadialGradient(0, 0, maxR * 0.58, 0, 0, maxR * 1.12);
    rimeGrad.addColorStop(0.0, 'rgba(220, 244, 255, 0.0)');
    rimeGrad.addColorStop(0.42, 'rgba(186, 232, 255, 0.0)');
    rimeGrad.addColorStop(0.72, 'rgba(196, 238, 255, 0.24)');
    rimeGrad.addColorStop(0.88, 'rgba(218, 246, 255, 0.52)');
    rimeGrad.addColorStop(1.0, 'rgba(242, 252, 255, 0.78)');
    rCtx.fillStyle = rimeGrad;
    rCtx.fillRect(-maxR * 1.4, -maxR * 1.4, maxR * 2.8, maxR * 2.8);
    rCtx.restore();

    // Soft frost puffs clinging to the 4 corners and perimeter edges
    const edgeClusters = 52;
    for (let i = 0; i < edgeClusters; i++) {
      const t = (i / edgeClusters) * Math.PI * 2;
      const cosT = Math.cos(t);
      const sinT = Math.sin(t);
      // Project onto viewport rectangle perimeter
      const sx = Math.abs(cosT) > 1e-4 ? (w * 0.5) / Math.abs(cosT) : 1e9;
      const sy = Math.abs(sinT) > 1e-4 ? (h * 0.5) / Math.abs(sinT) : 1e9;
      const dist = Math.min(sx, sy);
      const px = cx + cosT * dist;
      const py = cy + sinT * dist;
      // Deeper frost in corners than mid-edges
      const cornerWeight = Math.min(1, (Math.abs(cosT) * Math.abs(sinT)) * 2.4);
      const radius = minDim * (0.08 + cornerWeight * 0.14 + rand() * 0.06);

      const g = rCtx.createRadialGradient(px, py, 2, px, py, radius);
      g.addColorStop(0.0, `rgba(236, 250, 255, ${0.34 + cornerWeight * 0.2})`);
      g.addColorStop(0.55, `rgba(176, 228, 255, ${0.14 + cornerWeight * 0.1})`);
      g.addColorStop(1.0, 'rgba(160, 220, 255, 0.0)');
      rCtx.fillStyle = g;
      rCtx.beginPath();
      rCtx.arc(px, py, radius, 0, Math.PI * 2);
      rCtx.fill();
    }

    // 2. Branching Dendritic Ice Crystal Fronds Layer (growing inward from corners & edges)
    const drawCrystalBranch = (
      ctx: CanvasRenderingContext2D,
      x: number,
      y: number,
      angle: number,
      length: number,
      depth: number,
      alpha: number
    ) => {
      if (depth <= 0 || length < 5) return;
      const ex = x + Math.cos(angle) * length;
      const ey = y + Math.sin(angle) * length;

      ctx.strokeStyle = `rgba(232, 248, 255, ${alpha.toFixed(3)})`;
      ctx.lineWidth = Math.max(0.75, depth * 0.85);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(ex, ey);
      ctx.stroke();

      // Translucent crystalline ice facet diamond along main stem
      if (depth >= 2 && length > 16) {
        const mx = (x + ex) * 0.5;
        const my = (y + ey) * 0.5;
        const perp = angle + Math.PI * 0.5;
        const fw = length * 0.16;
        ctx.fillStyle = `rgba(182, 236, 255, ${(alpha * 0.28).toFixed(3)})`;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(mx + Math.cos(perp) * fw, my + Math.sin(perp) * fw);
        ctx.lineTo(ex, ey);
        ctx.lineTo(mx - Math.cos(perp) * fw, my - Math.sin(perp) * fw);
        ctx.closePath();
        ctx.fill();
      }

      // Hexagonal 60-degree dendritic side-branches
      const subCount = depth >= 3 ? 3 : 2;
      for (let s = 1; s <= subCount; s++) {
        const u = s / (subCount + 0.45);
        const bx = x + (ex - x) * u;
        const by = y + (ey - y) * u;
        const subLen = length * (0.56 - u * 0.22);
        const branchSpread = Math.PI / 3; // 60° ice crystal angle
        drawCrystalBranch(ctx, bx, by, angle + branchSpread, subLen, depth - 1, alpha * 0.78);
        drawCrystalBranch(ctx, bx, by, angle - branchSpread, subLen, depth - 1, alpha * 0.78);
      }
    };

    cCtx.lineCap = 'round';
    cCtx.lineJoin = 'round';

    // Dense hero crystal ferns anchored in all 4 viewport corners
    const corners = [
      { x: 0, y: 0, baseAngle: Math.atan2(h, w) },
      { x: w, y: 0, baseAngle: Math.atan2(h, -w) },
      { x: 0, y: h, baseAngle: Math.atan2(-h, w) },
      { x: w, y: h, baseAngle: Math.atan2(-h, -w) },
    ];

    for (const corner of corners) {
      const fronds = 5;
      for (let f = 0; f < fronds; f++) {
        const spread = ((f / (fronds - 1)) - 0.5) * 1.15;
        const angle = corner.baseAngle + spread + (rand() - 0.5) * 0.14;
        const len = minDim * (0.14 + (1 - Math.abs(spread) * 0.6) * 0.13 + rand() * 0.05);
        drawCrystalBranch(cCtx, corner.x, corner.y, angle, len, 3, 0.62);

        // Register a shimmering crystal glint near the tip of each major frond
        const tipU = 0.55 + rand() * 0.38;
        this.glints.push({
          x: corner.x + Math.cos(angle) * len * tipU,
          y: corner.y + Math.sin(angle) * len * tipU,
          size: 2.4 + rand() * 3.2,
          phase: rand() * Math.PI * 2,
          speed: 2.8 + rand() * 3.6,
        });
      }
    }

    // Shorter frost needles framing top, bottom, left, and right edges (never intruding near center)
    const edgeFronds = 28;
    for (let i = 0; i < edgeFronds; i++) {
      const side = i % 4;
      const frac = 0.14 + ((Math.floor(i / 4) + 0.5) / (edgeFronds / 4)) * 0.72;
      let sx = 0;
      let sy = 0;
      let baseAngle = 0;
      if (side === 0) {
        sx = frac * w;
        sy = 0;
        baseAngle = Math.PI * 0.5;
      } else if (side === 1) {
        sx = frac * w;
        sy = h;
        baseAngle = -Math.PI * 0.5;
      } else if (side === 2) {
        sx = 0;
        sy = frac * h;
        baseAngle = 0;
      } else {
        sx = w;
        sy = frac * h;
        baseAngle = Math.PI;
      }
      const angle = baseAngle + (rand() - 0.5) * 0.7;
      const len = minDim * (0.055 + rand() * 0.065);
      drawCrystalBranch(cCtx, sx, sy, angle, len, 2, 0.46);

      if (i % 2 === 0) {
        this.glints.push({
          x: sx + Math.cos(angle) * len * 0.72,
          y: sy + Math.sin(angle) * len * 0.72,
          size: 1.8 + rand() * 2.4,
          phase: rand() * Math.PI * 2,
          speed: 3.2 + rand() * 3.8,
        });
      }
    }

    // Punch a guaranteed crystal-clear center ellipse mask on both layers so gameplay sightlines stay spotless
    const applyClearCenter = (ctx: CanvasRenderingContext2D, innerFrac: number, outerFrac: number) => {
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.translate(cx, cy);
      ctx.scale(w * 0.5, h * 0.5);
      const maskGrad = ctx.createRadialGradient(0, 0, innerFrac, 0, 0, outerFrac);
      maskGrad.addColorStop(0.0, 'rgba(0, 0, 0, 1.0)');
      maskGrad.addColorStop(0.7, 'rgba(0, 0, 0, 0.92)');
      maskGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
      ctx.fillStyle = maskGrad;
      ctx.beginPath();
      ctx.arc(0, 0, outerFrac, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    applyClearCenter(rCtx, 0.56, 0.88);
    applyClearCenter(cCtx, 0.58, 0.90);
  }

  public update(
    dt: number,
    targetIntensity01: number,
    shimmerBoost01: number,
    elapsedTime: number
  ): number {
    const clampedTarget = Math.max(0, Math.min(1, targetIntensity01));
    const lerpRate = clampedTarget > this.displayIntensity ? 4.5 : 3.2;
    this.displayIntensity += (clampedTarget - this.displayIntensity) * Math.min(1, dt * lerpRate);

    const ctx = this.ctx;
    if (!ctx) return this.displayIntensity;

    if (this.displayIntensity <= 0.008) {
      if (!this.cleared) {
        ctx.clearRect(0, 0, this.width, this.height);
        this.cleared = true;
      }
      return 0;
    }

    this.cleared = false;
    const w = this.width;
    const h = this.height;
    const v = this.displayIntensity;

    ctx.clearRect(0, 0, w, h);

    // 1. Outer frosted rime layer — thickens inward slightly as speed or whiteout climbs
    const rimeScale = 1.06 - v * 0.09;
    ctx.save();
    ctx.globalAlpha = Math.min(0.92, v * 0.92);
    ctx.translate(w * 0.5, h * 0.5);
    ctx.scale(rimeScale, rimeScale);
    ctx.drawImage(this.rimeCanvas, -w * 0.5, -h * 0.5);
    ctx.restore();

    // 2. Branching dendritic ice crystal layer — crystallizes prominently at high speed & blizzard whiteouts
    if (v > 0.12) {
      const crystalAlpha = Math.min(0.96, ((v - 0.12) / 0.88) * 1.05);
      const crystalScale = 1.10 - v * 0.13;
      ctx.save();
      ctx.globalAlpha = crystalAlpha;
      ctx.translate(w * 0.5, h * 0.5);
      ctx.scale(crystalScale, crystalScale);
      ctx.drawImage(this.crystalCanvas, -w * 0.5, -h * 0.5);
      ctx.restore();

      // 3. Animated crystalline diamond-star shimmer glints along perimeter frost fronds
      const shimmerStrength = Math.min(1, crystalAlpha * (0.55 + shimmerBoost01 * 0.65));
      if (shimmerStrength > 0.08) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (let i = 0; i < this.glints.length; i++) {
          const g = this.glints[i];
          const pulse = 0.5 + 0.5 * Math.sin(elapsedTime * g.speed + g.phase);
          if (pulse < 0.45) continue;
          const a = ((pulse - 0.45) / 0.55) * shimmerStrength * 0.82;
          // Transform glint coordinate to match crystalScale inward creep
          const gx = w * 0.5 + (g.x - w * 0.5) * crystalScale;
          const gy = h * 0.5 + (g.y - h * 0.5) * crystalScale;
          const r = g.size * (0.75 + pulse * 0.55);

          ctx.fillStyle = `rgba(224, 248, 255, ${a.toFixed(3)})`;
          ctx.beginPath();
          ctx.moveTo(gx, gy - r);
          ctx.lineTo(gx + r * 0.34, gy - r * 0.34);
          ctx.lineTo(gx + r, gy);
          ctx.lineTo(gx + r * 0.34, gy + r * 0.34);
          ctx.lineTo(gx, gy + r);
          ctx.lineTo(gx - r * 0.34, gy + r * 0.34);
          ctx.lineTo(gx - r, gy);
          ctx.lineTo(gx - r * 0.34, gy - r * 0.34);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      }
    }

    return this.displayIntensity;
  }

  public clear(): void {
    this.displayIntensity = 0;
    if (this.ctx && !this.cleared) {
      this.ctx.clearRect(0, 0, this.width, this.height);
      this.cleared = true;
    }
  }
}
