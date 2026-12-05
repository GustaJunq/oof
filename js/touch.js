// touch.js — controles de toque para celular/tablet (tela deitada obrigatória).
// Metade esquerda: joystick dinâmico (andar; empurrar até a borda = correr).
// Metade direita: arrastar para olhar. Botões: visor (alterna), disparador, zoom −/+, pular, caderno.

// ───────────────────────── Constantes ─────────────────────────
export const IS_TOUCH = typeof window !== 'undefined'
  && (window.matchMedia?.('(pointer: coarse)').matches || (navigator.maxTouchPoints > 0 && 'ontouchstart' in window));
export const TOUCH_LOOK_SENSITIVITY = 0.0048;  // rad por px (escalado pelo FOV em main.js)
export const STICK_RADIUS = 56;                // px
export const STICK_DEADZONE = 0.12;
export const STICK_SPRINT = 0.92;              // fração do raio que ativa a corrida
export const STICK_ZONE = 0.45;                // fração esquerda da tela para o joystick

export class TouchControls {
  /**
   * @param {HTMLElement} root  camada #touch-ui (recebe os toques fora dos botões)
   * @param {{ onShutter, onJump, onAlbum, onVisorToggle }} handlers
   */
  constructor(root, handlers) {
    this.root = root;
    this.h = handlers;
    this.move = { x: 0, y: 0, sprint: false };
    this.lookDX = 0;
    this.lookDY = 0;
    this.visor = false;
    this.zoomDir = 0;
    this.stickId = null;
    this.lookId = null;
    this.stickOrigin = { x: 0, y: 0 };
    this.lookLast = { x: 0, y: 0 };
    this.stickEl = root.querySelector('#t-stick');
    this.knobEl = root.querySelector('#t-knob');

    root.addEventListener('pointerdown', (e) => this._down(e));
    root.addEventListener('pointermove', (e) => this._moveEv(e));
    root.addEventListener('pointerup', (e) => this._up(e));
    root.addEventListener('pointercancel', (e) => this._up(e));

    const tap = (id, fn) => {
      const el = root.querySelector(id);
      el.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); el.classList.add('down'); fn(); });
      const release = () => el.classList.remove('down');
      el.addEventListener('pointerup', release);
      el.addEventListener('pointercancel', release);
      el.addEventListener('pointerleave', release);
    };
    const hold = (id, onDown, onUp) => {
      const el = root.querySelector(id);
      el.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); el.classList.add('down'); onDown(); });
      for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(ev, () => { el.classList.remove('down'); onUp(); });
    };
    this.visorEl = root.querySelector('#t-visor');
    tap('#t-visor', () => { this.setVisor(!this.visor); handlers.onVisorToggle?.(this.visor); });
    tap('#t-shutter', () => handlers.onShutter?.());
    tap('#t-jump', () => handlers.onJump?.());
    tap('#t-album', () => handlers.onAlbum?.());
    hold('#t-zoom-in', () => { this.zoomDir = -1; }, () => { if (this.zoomDir === -1) this.zoomDir = 0; });
    hold('#t-zoom-out', () => { this.zoomDir = 1; }, () => { if (this.zoomDir === 1) this.zoomDir = 0; });
  }

  setVisor(on) {
    this.visor = on;
    this.visorEl.classList.toggle('active', on);
    this.root.classList.toggle('aiming', on);
  }

  /** Movimento acumulado do dedo de "olhar" desde a última leitura (px). */
  consumeLook() {
    const d = { x: this.lookDX, y: this.lookDY };
    this.lookDX = 0;
    this.lookDY = 0;
    return d;
  }

  reset() {
    this.stickId = null;
    this.lookId = null;
    this.move.x = 0; this.move.y = 0; this.move.sprint = false;
    this.zoomDir = 0;
    this.lookDX = 0; this.lookDY = 0;
    this.stickEl.classList.remove('visible');
  }

  _down(e) {
    e.preventDefault();
    if (e.clientX < window.innerWidth * STICK_ZONE && this.stickId === null) {
      this.stickId = e.pointerId;
      this.stickOrigin = { x: e.clientX, y: e.clientY };
      this.stickEl.style.left = `${e.clientX}px`;
      this.stickEl.style.top = `${e.clientY}px`;
      this.knobEl.style.transform = 'translate(-50%, -50%)';
      this.stickEl.classList.add('visible');
    } else if (this.lookId === null) {
      this.lookId = e.pointerId;
      this.lookLast = { x: e.clientX, y: e.clientY };
    } else {
      return;
    }
    this.root.setPointerCapture?.(e.pointerId);
  }

  _moveEv(e) {
    if (e.pointerId === this.stickId) {
      let dx = e.clientX - this.stickOrigin.x;
      let dy = e.clientY - this.stickOrigin.y;
      const len = Math.hypot(dx, dy);
      if (len > STICK_RADIUS) { dx *= STICK_RADIUS / len; dy *= STICK_RADIUS / len; }
      this.knobEl.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
      const m = Math.min(1, len / STICK_RADIUS);                       // 0..1
      const mag = m < STICK_DEADZONE ? 0 : (m - STICK_DEADZONE) / (1 - STICK_DEADZONE);
      const inv = len > 0 ? 1 / len : 0;                                 // direção unitária
      this.move.x = dx * inv * mag;
      this.move.y = dy * inv * mag;
      this.move.sprint = m >= STICK_SPRINT;
    } else if (e.pointerId === this.lookId) {
      this.lookDX += e.clientX - this.lookLast.x;
      this.lookDY += e.clientY - this.lookLast.y;
      this.lookLast = { x: e.clientX, y: e.clientY };
    }
  }

  _up(e) {
    if (e.pointerId === this.stickId) {
      this.stickId = null;
      this.move.x = 0; this.move.y = 0; this.move.sprint = false;
      this.stickEl.classList.remove('visible');
    } else if (e.pointerId === this.lookId) {
      this.lookId = null;
    }
  }
}
