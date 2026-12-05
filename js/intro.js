// intro.js — cutscene de abertura em tempo real (introScene separada), sincronizada com audio/intro.mp3
// (narração + efeitos já mixados). Usa os próprios modelos camera.glb e mao.glb.
//
// Roteiro: 1) tela preta + chuva/gaveta  2) close da câmera na mesa sob o abajur + bilhete
// 3) mão segura a câmera, 3 fotos reveladas passam pela mesa  4) ergue ao olho → blackout →
// visor 4:3 no escuro → flash branco total → jogo.

import * as THREE from 'three';
import { createPropMaterial, getToonGradient } from './photoShader.js';
import { createCameraRig } from './viewmodel.js';

// ───────────────────────── Constantes ─────────────────────────
export const INTRO_AUDIO_URL = './audio/intro.mp3';
export const INTRO_AUDIO_VOLUME = 1.0;

// Linha do tempo em segundos do áudio (pausas e efeitos medidos no arquivo).
export const T = {
  scene2: 13.1,        // close na câmera sob o abajur
  scene3: 21.2,        // mão pega a câmera, fotos na mesa
  raise: 26.7,         // ergue até o olho
  blackout: 27.85,     // blackout de 2 frames → visor no escuro
  flash: 28.05,        // obturador + flash branco total → jogo
  end: 31.2,           // fim da última legenda
};
export const SUBTITLES = [
  [0.15, 5.9, 'Meu avô tinha essa câmera desde antes de eu nascer. Ninguém podia encostar.'],
  [6.27, 12.85, 'Ele dizia que, quando se aposentasse, ela ia ser minha. Eu achava que era só pra me deixar quieto.'],
  [13.29, 20.94, 'Ele se aposentou numa terça. Na quarta, ela tava na minha cama, com um bilhete: “O filme ainda tem fotos. Termina pra mim.”'],
  [21.4, 26.49, 'Ele nunca me contou onde tirou essas. Não parece nenhum lugar daqui.'],
  [26.87, 28.05, 'Só uma foto. Pra ver se ainda funciona.'],
  [28.6, 31.2, '…Pera. Onde que eu fui parar?'],
];
export const BLACKOUT_FRAMES = 2;
export const SKIP_HOLD_TIME = 0.9;      // s segurando Espaço/Esc
export const SKIP_AUDIO_FADE = 0.6;     // s
const FADE_IN_SCENE2 = 1.6;             // s

const NOTE_TEXT = ['O filme ainda', 'tem fotos.', 'Termina pra mim.'];
const LAMP_COLOR = '#ffb062';
const LAMP_INTENSITY = 1.3;
const LAMP_POS = [-0.55, 0.42, -0.45];
const COLORS = { void: '#07050a', paper: '#f1e6cc', ink: '#3a2418', lampShade: '#8a3f22', lampMetal: '#6e5236' };

// ───────────────────────── Texturas desenhadas (bilhete e fotos) ─────────────────────────
function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function noteTexture() {
  return canvasTexture(512, 384, (g, w, h) => {
    g.fillStyle = COLORS.paper; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(120,150,170,0.35)'; g.lineWidth = 2;
    for (let y = 70; y < h; y += 56) { g.beginPath(); g.moveTo(20, y); g.lineTo(w - 20, y); g.stroke(); }
    g.fillStyle = COLORS.ink;
    g.font = '600 64px Caveat, "Segoe Print", cursive';
    NOTE_TEXT.forEach((line, i) => g.fillText(line, 36, 112 + i * 92));
  });
}

/** Fotos antigas estilizadas: árvores gigantes, riacho, arco de pedra. */
function photoTexture(kind) {
  return canvasTexture(360, 440, (g, w, h) => {
    g.fillStyle = '#f4ecda'; g.fillRect(0, 0, w, h);
    const px = 22, py = 22, pw = w - 44, ph = h - 110;
    g.save(); g.beginPath(); g.rect(px, py, pw, ph); g.clip();
    const sky = g.createLinearGradient(0, py, 0, py + ph);
    sky.addColorStop(0, '#4a2048'); sky.addColorStop(0.45, '#d9566b'); sky.addColorStop(0.75, '#ffb347'); sky.addColorStop(1, '#ffcf7a');
    g.fillStyle = sky; g.fillRect(px, py, pw, ph);
    const ground = py + ph * 0.72;
    g.fillStyle = '#b8623a'; g.fillRect(px, ground, pw, ph);
    if (kind === 'trees') {
      for (const [x, tw, top] of [[0.18, 34, 0.0], [0.52, 48, -0.05], [0.84, 30, 0.08]]) {
        const cx = px + pw * x;
        g.fillStyle = '#6a2c1a'; g.fillRect(cx - tw / 2, py + ph * (0.25 + top), tw, ph);
        g.fillStyle = '#c3561f';
        for (let k = 0; k < 4; k++) { g.beginPath(); g.ellipse(cx, py + ph * (0.12 + top + k * 0.08), tw * 1.6, 16, 0, 0, Math.PI * 2); g.fill(); }
      }
    } else if (kind === 'stream') {
      g.fillStyle = '#9c4f6a';
      g.beginPath(); g.moveTo(px + pw * 0.45, ground);
      g.bezierCurveTo(px + pw * 0.2, ground + 60, px + pw * 0.9, ground + 90, px + pw * 0.3, py + ph);
      g.lineTo(px + pw * 0.75, py + ph);
      g.bezierCurveTo(px + pw * 1.1, ground + 80, px + pw * 0.35, ground + 50, px + pw * 0.55, ground);
      g.fill();
      g.fillStyle = '#fff0c2'; g.beginPath(); g.arc(px + pw * 0.7, ground - 30, 22, 0, Math.PI * 2); g.fill();
    } else {
      g.fillStyle = '#caa27a';
      g.fillRect(px + pw * 0.22, ground - 150, 34, 150); g.fillRect(px + pw * 0.68, ground - 150, 34, 150);
      g.lineWidth = 30; g.strokeStyle = '#caa27a';
      g.beginPath(); g.arc(px + pw * 0.5 + 8, ground - 150, pw * 0.23, Math.PI, 0); g.stroke();
      g.lineWidth = 7; g.strokeStyle = '#7a3622';
      g.beginPath(); g.moveTo(px + pw * 0.3, py); g.bezierCurveTo(px + pw * 0.2, ground - 160, px + pw * 0.35, ground - 60, px + pw * 0.25, ground + 20); g.stroke();
    }
    // grão e vinheta de foto antiga
    const vig = g.createRadialGradient(w / 2, py + ph / 2, ph * 0.2, w / 2, py + ph / 2, ph * 0.75);
    vig.addColorStop(0, 'rgba(0,0,0,0)'); vig.addColorStop(1, 'rgba(40,15,10,0.45)');
    g.fillStyle = vig; g.fillRect(px, py, pw, ph);
    for (let i = 0; i < 1400; i++) { g.fillStyle = `rgba(255,240,210,${Math.random() * 0.08})`; g.fillRect(px + Math.random() * pw, py + Math.random() * ph, 1.5, 1.5); }
    g.restore();
  });
}

// ───────────────────────── Cutscene ─────────────────────────
const ease = (x) => { const t = THREE.MathUtils.clamp(x, 0, 1); return t * t * (3 - 2 * t); };
const seg = (t, a, b) => (t - a) / (b - a);

export class IntroCutscene {
  /**
   * @param {object} o  geos (geometrias camera/mão), ui ({ subtitle, blackout, viewfinder, flash, skip, skipBar }),
   *                    onFlash(): troca para o jogo, onEnd(): fim (legendas encerradas ou pulada)
   */
  constructor({ geos, ui, onFlash, onEnd }) {
    this.ui = ui;
    this.onFlash = onFlash;
    this.onEnd = onEnd;
    this.active = false;
    this.t = 0;
    this.flashed = false;
    this.blackoutFrames = 0;
    this.skipHeld = 0;
    this.skipping = false;
    this.subtitleIndex = -1;

    this.audio = new Audio(INTRO_AUDIO_URL);
    this.audio.preload = 'auto';
    this.audio.volume = INTRO_AUDIO_VOLUME;

    // Cena
    const scene = (this.scene = new THREE.Scene());
    scene.background = new THREE.Color(COLORS.void);
    this.camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.01, 20);
    scene.add(this.camera);

    scene.add(new THREE.HemisphereLight('#5a3040', '#120608', 0.35));
    const lamp = (this.lamp = new THREE.PointLight(LAMP_COLOR, LAMP_INTENSITY, 4, 1.8));
    lamp.position.set(...LAMP_POS);
    lamp.castShadow = true;
    lamp.shadow.mapSize.set(1024, 1024);
    lamp.shadow.bias = -0.002;
    lamp.shadow.radius = 4;
    scene.add(lamp);

    // Mesa de madeira
    const table = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.06, 1.1), createPropMaterial('wood'));
    table.position.set(0, -0.03, 0);
    table.receiveShadow = true;
    scene.add(table);

    // Abajur
    const metal = new THREE.MeshToonMaterial({ color: COLORS.lampMetal, gradientMap: getToonGradient() });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.02, 24), metal);
    base.position.set(LAMP_POS[0], 0.01, LAMP_POS[2]);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.36, 8), metal);
    stem.position.set(LAMP_POS[0], 0.19, LAMP_POS[2]);
    const shade = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.13, 0.13, 24, 1, true),
      new THREE.MeshToonMaterial({ color: COLORS.lampShade, gradientMap: getToonGradient(), side: THREE.DoubleSide, emissive: '#5a1c08' }),
    );
    shade.position.set(LAMP_POS[0], 0.44, LAMP_POS[2]);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.025, 12, 8), new THREE.MeshBasicMaterial({ color: '#ffe2b0' }));
    bulb.position.set(...LAMP_POS);
    for (const m of [base, stem]) m.castShadow = true;
    scene.add(base, stem, shade, bulb);

    // Câmera sobre a mesa (sem mão) e rig com mão (cena 3/4)
    const tableCam = createCameraRig(geos, { withHand: false });
    this.tableCam = tableCam.rig;
    this.tableCam.position.set(0.02, 0.0374, 0);
    this.tableCam.rotation.y = -0.5;
    tableCam.camera.castShadow = true;
    scene.add(this.tableCam);

    const held = createCameraRig(geos);
    this.held = held.rig;
    held.camera.castShadow = true;
    held.hand.castShadow = true;
    this.held.visible = false;
    scene.add(this.held);

    // Bilhete
    const note = new THREE.Mesh(new THREE.PlaneGeometry(0.13, 0.0975), new THREE.MeshToonMaterial({ map: noteTexture(), gradientMap: getToonGradient() }));
    note.rotation.set(-Math.PI / 2, 0, 0.22);
    note.position.set(0.19, 0.0015, 0.09);
    note.receiveShadow = true;
    scene.add(note);

    // Fotos reveladas
    this.photos = ['trees', 'stream', 'arch'].map((kind, i) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(0.09, 0.11), new THREE.MeshToonMaterial({ map: photoTexture(kind), gradientMap: getToonGradient() }));
      m.rotation.x = -Math.PI / 2;
      m.receiveShadow = true;
      m.visible = false;
      m.userData = {
        from: new THREE.Vector3(-0.75, 0.002 + i * 0.0006, 0.16 - i * 0.02),
        to: new THREE.Vector3(-0.16 + i * 0.1, 0.002 + i * 0.0006, 0.13 - (i % 2) * 0.04),
        rotFrom: 0.9, rotTo: [0.18, -0.08, 0.12][i],
        start: T.scene3 + 0.5 + i * 1.35,
      };
      scene.add(m);
      return m;
    });

    // Poses do rig com mão relativas à câmera da cena (espaço de visão).
    this.inspectPos = new THREE.Vector3(0.035, -0.075, -0.44);
    this.inspectRot = new THREE.Euler(0.3, -0.4, 0.06);
    this.enterPos = new THREE.Vector3(0.42, -0.36, -0.3);
    this.eyePos = new THREE.Vector3(0, -0.01, -0.075);
    this._v = new THREE.Vector3();
    this._q = new THREE.Quaternion();
    this._q2 = new THREE.Quaternion();
    this._m = new THREE.Matrix4();
  }

  resize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
  }

  start() {
    this.active = true;
    this.t = 0;
    this.audioOk = false;
    const p = this.audio.play();
    if (p && p.then) p.then(() => { this.audioOk = true; }).catch(() => { this.audioOk = false; });
    this.ui.blackout.style.opacity = '1';
    this.ui.skip.classList.add('visible');
  }

  /** Pausa/retoma (celular em retrato). */
  pause() {
    if (!this.active || this.paused) return;
    this.paused = true;
    this.audio.pause();
  }

  resume() {
    if (!this.active || !this.paused) return;
    this.paused = false;
    if (!this.skipping) this.audio.play().catch(() => {});
  }

  /** Mantém Espaço/Esc pressionado para pular. */
  setSkipHeld(held) { this.skipKey = held; }

  skip() {
    if (!this.active || this.skipping) return;
    this.skipping = true;
    this.fadeOut = SKIP_AUDIO_FADE;
    this._finishVisuals();
    if (!this.flashed) { this.flashed = true; this.onFlash?.({ skipped: true }); }
  }

  _finishVisuals() {
    this.ui.blackout.style.opacity = '0';
    this.ui.viewfinder.style.opacity = '0';
    this.ui.skip.classList.remove('visible');
    this._subtitle(-1);
  }

  _subtitle(i) {
    if (i === this.subtitleIndex) return;
    this.subtitleIndex = i;
    const el = this.ui.subtitle;
    if (i < 0) { el.classList.remove('visible'); return; }
    el.textContent = SUBTITLES[i][2];
    el.classList.add('visible');
  }

  /** @returns {boolean} true enquanto a cena da cutscene deve ser renderizada (antes do flash) */
  update(dt) {
    if (!this.active) return false;

    // Pular (dt): segurar ~0.9 s
    if (!this.skipping) {
      this.skipHeld = this.skipKey ? this.skipHeld + dt : Math.max(0, this.skipHeld - dt * 2);
      this.ui.skipBar.style.transform = `scaleX(${Math.min(1, this.skipHeld / SKIP_HOLD_TIME)})`;
      if (this.skipHeld >= SKIP_HOLD_TIME) this.skip();
    }
    if (this.skipping) {
      this.fadeOut -= dt;
      this.audio.volume = Math.max(0, INTRO_AUDIO_VOLUME * this.fadeOut / SKIP_AUDIO_FADE);
      if (this.fadeOut <= 0) this._end();
      return false;
    }

    if (this.paused) return !this.flashed;
    // Relógio: o áudio manda; sem áudio (bloqueado/erro), relógio próprio com dt.
    if (this.audioOk && !this.audio.paused && this.audio.currentTime > 0) this.t = this.audio.currentTime;
    else this.t += dt;
    const t = this.t;

    // Legendas
    const si = SUBTITLES.findIndex(([a, b]) => t >= a && t < b);
    this._subtitle(si);

    if (t >= T.flash) {
      if (!this.flashed) {
        this.flashed = true;
        this.ui.viewfinder.style.opacity = '0';
        this.ui.skip.classList.remove('visible');
        this.onFlash?.({ skipped: false });
      }
      if (t >= T.end) this._end();
      return false;
    }

    this._animate(t, dt);
    return true;
  }

  _end() {
    if (!this.active) return;
    this.active = false;
    this.audio.pause();
    this._subtitle(-1);
    this.onEnd?.();
  }

  _poseHeld(pos, quat) {
    // pos/quat no espaço de visão da câmera da cena → mundo
    this.held.position.copy(pos).applyMatrix4(this.camera.matrixWorld);
    this.held.quaternion.copy(this.camera.quaternion).multiply(quat);
  }

  _animate(t, dt) {
    const ui = this.ui;
    const cam = this.camera;
    this.lamp.intensity = LAMP_INTENSITY * (1 + Math.sin(t * 9.0) * 0.02 + Math.sin(t * 23.0) * 0.012);

    if (t < T.scene2) {
      ui.blackout.style.opacity = '1';
      this.visible = false;
      return;
    }

    if (t < T.scene3) {
      // Cena 2: traveling lento ao redor da câmera sobre a mesa.
      const k = ease(seg(t, T.scene2, T.scene3));
      ui.blackout.style.opacity = String(1 - ease(seg(t, T.scene2, T.scene2 + FADE_IN_SCENE2)));
      const ang = THREE.MathUtils.lerp(0.95, 0.45, k);
      const r = THREE.MathUtils.lerp(0.62, 0.42, k);
      cam.position.set(Math.sin(ang) * r, THREE.MathUtils.lerp(0.26, 0.15, k), Math.cos(ang) * r);
      cam.lookAt(0.06, 0.03, 0.02);
      cam.updateMatrixWorld();
      this.tableCam.visible = true;
      this.held.visible = false;
      return;
    }

    ui.blackout.style.opacity = '0';
    // Cena 3/4: ponto de vista de quem está sentado à mesa.
    cam.position.set(0, 0.36, 0.42);
    cam.lookAt(0, 0.02, 0.0);
    cam.position.y += Math.sin(t * 1.3) * 0.002;
    cam.updateMatrixWorld();
    this.tableCam.visible = false;
    this.held.visible = true;

    // Fotos deslizando pela mesa
    for (const p of this.photos) {
      const u = p.userData;
      const k = ease(seg(t, u.start, u.start + 0.9));
      p.visible = t >= u.start;
      p.position.lerpVectors(u.from, u.to, k);
      p.rotation.z = THREE.MathUtils.lerp(u.rotFrom, u.rotTo, k);
    }

    if (t < T.raise) {
      // Mão entra pela direita e segura a câmera para examinar.
      const k = ease(seg(t, T.scene3, T.scene3 + 1.1));
      this._v.lerpVectors(this.enterPos, this.inspectPos, k);
      this._v.y += Math.sin(t * 1.9) * 0.004;
      this._q.setFromEuler(this.inspectRot);
      this._poseHeld(this._v, this._q);
      return;
    }

    if (t < T.blackout) {
      // Cena 4: ergue até o olho.
      const k = ease(seg(t, T.raise, T.blackout));
      this._v.lerpVectors(this.inspectPos, this.eyePos, k);
      this._q.setFromEuler(this.inspectRot);
      this._q2.identity();
      this._q.slerp(this._q2, k);
      this._poseHeld(this._v, this._q);
      return;
    }

    // Blackout de 2 frames → visor 4:3 mirando na escuridão.
    if (this.blackoutFrames < BLACKOUT_FRAMES) {
      this.blackoutFrames++;
      ui.blackout.style.opacity = '1';
      return;
    }
    ui.blackout.style.opacity = '0';
    ui.viewfinder.style.opacity = '1';
    this.held.visible = false;
    for (const p of this.photos) p.visible = false;
    this.darkFrame = true;
  }

  render(renderer) {
    renderer.shadowMap.needsUpdate = true; // objetos se movem na cutscene
    if (this.darkFrame) { renderer.setClearColor(COLORS.void); renderer.clear(); return; }
    renderer.render(this.scene, this.camera);
  }
}
