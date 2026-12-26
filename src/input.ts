export interface InputSnapshot {
  steer: number; // -1 (left) to +1 (right)
  dodgeImpulse: number; // transient burst on quick swipe or crisp key tap (-1, 0, or +1)
  jumpPressed: boolean;
  slidePressed: boolean;
  slideHeld: boolean;
  turboPressed: boolean;
  flarePressed: boolean;
}

export class InputManager {
  private keys = new Set<string>();
  private pointerDown = false;
  private pointerId = -1;
  private pointerStartX = 0;
  private pointerStartY = 0;
  private pointerLastX = 0;
  private pointerDownTime = 0;
  private lastTapTime = 0;
  private dragSteer = 0;
  private pendingDodge = 0;
  private pendingJump = false;
  private pendingSlide = false;
  private pendingTurbo = false;
  private pendingFlare = false;
  private swipeTriggered = false;
  private canvas: HTMLCanvasElement;

  private onKeyDownBound: (e: KeyboardEvent) => void;
  private onKeyUpBound: (e: KeyboardEvent) => void;
  private onPointerDownBound: (e: PointerEvent) => void;
  private onPointerMoveBound: (e: PointerEvent) => void;
  private onPointerUpBound: (e: PointerEvent) => void;

  public onMuteHotkey?: () => void;
  public onPrimaryActionHotkey?: () => void;
  public onFirstGesture?: () => void;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;

    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onKeyUpBound = this.handleKeyUp.bind(this);
    this.onPointerDownBound = this.handlePointerDown.bind(this);
    this.onPointerMoveBound = this.handlePointerMove.bind(this);
    this.onPointerUpBound = this.handlePointerUp.bind(this);

    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    canvas.addEventListener('pointerdown', this.onPointerDownBound);
    window.addEventListener('pointermove', this.onPointerMoveBound);
    window.addEventListener('pointerup', this.onPointerUpBound);
    window.addEventListener('pointercancel', this.onPointerUpBound);
  }

  private handleKeyDown(e: KeyboardEvent): void {
    this.onFirstGesture?.();
    const code = e.code;
    if (
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'Space'
    ) {
      e.preventDefault();
    }

    if (!this.keys.has(code)) {
      if (code === 'Space' || code === 'ArrowUp' || code === 'KeyW') {
        this.pendingJump = true;
      }
      if (code === 'ArrowDown' || code === 'KeyS') {
        this.pendingSlide = true;
      }
      if (code === 'ArrowLeft' || code === 'KeyA') {
        this.pendingDodge = -0.65;
      }
      if (code === 'ArrowRight' || code === 'KeyD') {
        this.pendingDodge = 0.65;
      }
      if (code === 'ShiftLeft' || code === 'ShiftRight' || code === 'KeyE') {
        this.pendingTurbo = true;
      }
      if (code === 'KeyF' || code === 'Enter') {
        this.pendingFlare = true;
      }
      if (code === 'KeyM') {
        this.onMuteHotkey?.();
      }
      if (code === 'Enter' || code === 'Space') {
        this.onPrimaryActionHotkey?.();
      }
    }
    this.keys.add(code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
  }

  private handlePointerDown(e: PointerEvent): void {
    this.onFirstGesture?.();
    if (this.pointerDown) return;
    this.pointerDown = true;
    this.pointerId = e.pointerId;
    this.pointerStartX = e.clientX;
    this.pointerStartY = e.clientY;
    this.pointerLastX = e.clientX;
    this.pointerDownTime = performance.now();
    this.dragSteer = 0;
    this.swipeTriggered = false;
  }

  private handlePointerMove(e: PointerEvent): void {
    if (!this.pointerDown || e.pointerId !== this.pointerId) return;
    const dxTotal = e.clientX - this.pointerStartX;
    const dyTotal = e.clientY - this.pointerStartY;
    const dxFrame = e.clientX - this.pointerLastX;
    this.pointerLastX = e.clientX;

    // Continuous drag steering normalized to viewport width (snappier response)
    const steerScale = Math.max(96, window.innerWidth * 0.13);
    const framePush = (dxFrame / steerScale) * 6.0;
    const offsetPush = Math.max(-1, Math.min(1, dxTotal / steerScale));
    this.dragSteer = Math.max(-1, Math.min(1, offsetPush * 0.76 + framePush * 0.9));

    // Quick swipe detection for snappy lane dodge, jump, or slide
    const elapsed = performance.now() - this.pointerDownTime;
    if (!this.swipeTriggered && elapsed < 260) {
      if (Math.abs(dxTotal) > 28 && Math.abs(dxTotal) > Math.abs(dyTotal) * 1.15) {
        this.pendingDodge = dxTotal > 0 ? 1 : -1;
        this.swipeTriggered = true;
      } else if (dyTotal < -36 && Math.abs(dyTotal) > Math.abs(dxTotal) * 1.15) {
        this.pendingJump = true;
        this.swipeTriggered = true;
      } else if (dyTotal > 36 && Math.abs(dyTotal) > Math.abs(dxTotal) * 1.15) {
        this.pendingSlide = true;
        this.swipeTriggered = true;
      }
    }
  }

  private handlePointerUp(e: PointerEvent): void {
    if (!this.pointerDown || e.pointerId !== this.pointerId) return;
    const now = performance.now();
    const dx = Math.abs(e.clientX - this.pointerStartX);
    const dy = Math.abs(e.clientY - this.pointerStartY);
    if (!this.swipeTriggered && dx < 18 && dy < 18 && now - this.pointerDownTime < 220) {
      if (now - this.lastTapTime < 300) {
        this.pendingTurbo = true;
        this.lastTapTime = 0;
      } else {
        this.lastTapTime = now;
      }
    }
    this.pointerDown = false;
    this.pointerId = -1;
    this.dragSteer = 0;
  }

  private readGamepad(): { steer: number; jump: boolean; slide: boolean; turbo: boolean; flare: boolean } {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) {
      return { steer: 0, jump: false, slide: false, turbo: false, flare: false };
    }
    const pads = navigator.getGamepads();
    for (let i = 0; i < pads.length; i++) {
      const pad = pads[i];
      if (!pad || !pad.connected) continue;
      let steer = 0;
      const ax = pad.axes[0] ?? 0;
      if (Math.abs(ax) > 0.18) steer = ax;
      if (pad.buttons[14]?.pressed) steer = -1;
      if (pad.buttons[15]?.pressed) steer = 1;
      const jump = Boolean(pad.buttons[0]?.pressed || pad.buttons[12]?.pressed);
      const slide = Boolean(pad.buttons[1]?.pressed || pad.buttons[13]?.pressed);
      const turbo = Boolean(pad.buttons[2]?.pressed || pad.buttons[5]?.pressed);
      const flare = Boolean(pad.buttons[3]?.pressed || pad.buttons[7]?.pressed);
      if (steer !== 0 || jump || slide || turbo || flare) {
        return { steer: Math.max(-1, Math.min(1, steer)), jump, slide, turbo, flare };
      }
    }
    return { steer: 0, jump: false, slide: false, turbo: false, flare: false };
  }

  public sample(): InputSnapshot {
    let keySteer = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) keySteer -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) keySteer += 1;

    const gp = this.readGamepad();
    let steer = keySteer;
    if (steer === 0 && Math.abs(this.dragSteer) > 0.04) {
      steer = this.dragSteer;
    }
    if (steer === 0 && gp.steer !== 0) {
      steer = gp.steer;
    }

    // Decay drag steer slightly if finger holds still
    if (this.pointerDown) {
      this.dragSteer *= 0.88;
    }

    const dodgeImpulse = this.pendingDodge;
    this.pendingDodge = 0;

    const jumpPressed = this.pendingJump || gp.jump;
    this.pendingJump = false;

    const keySlideHeld = this.keys.has('ArrowDown') || this.keys.has('KeyS');
    const slidePressed = this.pendingSlide || gp.slide;
    const slideHeld = keySlideHeld || gp.slide;
    this.pendingSlide = false;

    const turboPressed = this.pendingTurbo || gp.turbo;
    this.pendingTurbo = false;

    const flarePressed = this.pendingFlare || gp.flare;
    this.pendingFlare = false;

    return { steer, dodgeImpulse, jumpPressed, slidePressed, slideHeld, turboPressed, flarePressed };
  }

  public reset(): void {
    this.pendingDodge = 0;
    this.pendingJump = false;
    this.pendingSlide = false;
    this.pendingTurbo = false;
    this.pendingFlare = false;
    this.dragSteer = 0;
  }

  public destroy(): void {
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    this.canvas.removeEventListener('pointerdown', this.onPointerDownBound);
    window.removeEventListener('pointermove', this.onPointerMoveBound);
    window.removeEventListener('pointerup', this.onPointerUpBound);
    window.removeEventListener('pointercancel', this.onPointerUpBound);
  }
}
