// main.js — cena, controles (pointer lock), física/colisão, visor fotográfico,
// descoberta de segredos, álbum, cutscene de abertura e loop principal com delta time.

import * as THREE from 'three';
import { PhotoRegistry, photoUniforms } from './photoShader.js';
import { createWorld, COLORS, PLATFORM, WORLD_BOUNDS } from './world.js';
import { GameAudio } from './audio.js';
import { ViewModel, loadPropGeometries } from './viewmodel.js';
import { IntroCutscene } from './intro.js';
import { TouchControls, IS_TOUCH, TOUCH_LOOK_SENSITIVITY } from './touch.js';

// ───────────────────────── Constantes ─────────────────────────
// Movimento
const EYE_HEIGHT = 1.7;
const PLAYER_RADIUS = 0.45;
const WALK_SPEED = 5.2;           // m/s
const SPRINT_MULTIPLIER = 1.65;   // Shift
const VIEWFINDER_SPEED_MULT = 0.45;
const GROUND_ACCEL = 12;          // resposta (1/s)
const AIR_ACCEL = 2.5;
const GRAVITY = 24;               // m/s²
const JUMP_SPEED = 7.6;
const STEP_UP = 0.55;             // degrau máximo
const SNAP_DOWN = 0.6;            // cola no chão ao descer rampas
const MOUSE_SENSITIVITY = 0.0021;
const REVEAL_STRIDE = 1.6;        // m — lacuna máxima de chão não revelado que dá para atravessar
const STEP_LENGTH = 2.1;          // m entre passos (áudio)
const HEAD_BOB = 0.035;

// Câmera / visor
const BASE_FOV = 72;              // câmera abaixada
const VIEWFINDER_FOV = 58;        // ao erguer o visor
const MIN_FOV = 14;               // zoom máximo
const MAX_VIEWFINDER_FOV = 66;
const ZOOM_WHEEL_RATE = 0.0011;
const ZOOMED_FOV_THRESHOLD = 40;  // abaixo disso conta como "com zoom"
const FOV_SMOOTHING = 10;         // 1/s
const VIEWFINDER_RAISE_TIME = 0.22;  // s — câmera sobe do canto até o rosto
const FRAME_ASPECT = 4 / 3;
const FRAME_SCREEN_FILL = 0.8;    // fração da tela ocupada pela moldura
const CAMERA_FAR = 2000;

// Foto
const PHOTO_NEAR = 0.1;
const PHOTO_REVEAL_DEPTH = 150;   // m — profundidade do volume materializado por foto
const SHUTTER_COOLDOWN = 0.45;    // s
const FLASH_DURATION = 0.55;      // s
const SECRET_RANGE = 22;          // m
const SECRET_RANGE_ZOOM = 32;     // m
const THUMB_WIDTH = 360;
const THUMB_QUALITY = 0.75;
const TOAST_DURATION = 4.5;       // s
const VOID_HINT_DELAY = 0.7;      // s empurrando o vazio até a dica aparecer
const VOID_HINT_COOLDOWN = 14;    // s
const SHUTTER_KICK_PITCH = 0.012; // rad — recuo do disparo na visão
const SHUTTER_KICK_DECAY = 9;     // 1/s

// Transição da cutscene → jogo
const INTRO_FLASH_HOLD = 0.35;    // s de branco total
const INTRO_FLASH_FADE = 1.8;     // s até o branco baixar
const SKIP_FLASH_FADE = 0.7;      // s
const AMBIENCE_DELAY = 1.6;       // s de silêncio súbito após o flash
const HINT_DELAY = 2.0;           // s após o fim das legendas

// Celular / tablet
const MAX_PIXEL_RATIO = IS_TOUCH ? 1.5 : 2;
const SHADOW_MAP_SIZE = IS_TOUCH ? 2048 : 4096;
const ALBUM_TAP_GUARD = 0.4;      // s — ignora o "click" do mesmo toque que abriu o caderno
const TOUCH_ZOOM_RATE = 1.4;      // velocidade do zoom pelos botões −/+ (1/s, exponencial)

// ───────────────────────── Renderer / cena ─────────────────────────
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setClearColor(COLORS.void);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false; // mundo estático: só re-renderiza sombras após cada foto

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(COLORS.fog, 170, 720);

const camera = new THREE.PerspectiveCamera(BASE_FOV, window.innerWidth / window.innerHeight, 0.08, CAMERA_FAR);
const photoCamera = new THREE.PerspectiveCamera(50, FRAME_ASPECT, PHOTO_NEAR, PHOTO_REVEAL_DEPTH);
const registry = new PhotoRegistry();
const audio = new GameAudio();

// ───────────────────────── DOM ─────────────────────────
const $ = (id) => document.getElementById(id);
const ui = {
  intro: $('intro'), introStatus: $('intro-status'), introAction: $('intro-action'),
  viewfinder: $('viewfinder'), frame: $('vf-frame'), zoom: $('vf-zoom'), focal: $('vf-focal'),
  range: $('vf-range'), counter: $('vf-counter'),
  flash: $('flash'), toast: $('toast'), hint: $('hint'),
  album: $('album'), albumEntries: $('album-entries'), albumCount: $('album-count'),
  albumPhotos: $('album-photos'), albumFooter: $('album-footer'),
};

// ───────────────────────── Estado ─────────────────────────
const player = {
  pos: new THREE.Vector3(PLATFORM.x, PLATFORM.top, PLATFORM.z),
  vel: new THREE.Vector3(),
  yaw: 0,           // olhando para -Z (a floresta)
  pitch: -0.04,
  onGround: true,
  stepDist: 0,
  bobPhase: 0,
};
const keys = new Set();
const state = {
  started: false,
  locked: false,
  albumOpen: false,
  rightHeld: false,
  vfAmount: 0,          // 0..1 visor erguido
  vfWasUp: false,
  zoomFov: VIEWFINDER_FOV,
  shutterCooldown: 0,
  flash: 0,
  toastTime: 0,
  photosTaken: 0,
  found: 0,
  time: 0,
  frame: { w: 0, h: 0, left: 0, top: 0 },
  lastZoomTick: 0,
  completed: false,
  voidPush: 0,
  lastVoidHint: -999,
  albumOpenedAt: 0,
  phase: 'menu',        // 'menu' → 'intro' → 'game'
  kick: 0,
  flashHold: 0,
  flashFade: FLASH_DURATION,
  ambienceTimer: -1,
  hintTimer: -1,
};

let world = null;
let viewModel = null;
let intro = null;

// ───────────────────────── Layout da moldura 4:3 ─────────────────────────
function layoutFrame() {
  const W = window.innerWidth, H = window.innerHeight;
  let h = H * FRAME_SCREEN_FILL;
  let w = h * FRAME_ASPECT;
  if (w > W * FRAME_SCREEN_FILL) { w = W * FRAME_SCREEN_FILL; h = w / FRAME_ASPECT; }
  state.frame = { w, h, left: (W - w) / 2, top: (H - h) / 2 };
  document.documentElement.style.setProperty('--frame-w', `${w}px`);
  document.documentElement.style.setProperty('--frame-h', `${h}px`);
}

function isPortrait() { return window.innerHeight > window.innerWidth; }

function onResize() {
  if (IS_TOUCH) onOrientation();
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  viewModel?.resize();
  intro?.resize();
  layoutFrame();
}
window.addEventListener('resize', onResize);
layoutFrame();

// ───────────────────────── Entrada ─────────────────────────
function requestLock() {
  if (!world || !intro) return;
  audio.init();
  if (IS_TOUCH) {
    enterTouchPlay();
  } else {
    canvas.requestPointerLock?.();
  }
  if (state.phase === 'menu') startIntro();
}

// ── Toque: sem pointer lock; tela cheia + orientação deitada obrigatória ──
let touch = null;
function enterTouchPlay() {
  const el = document.documentElement;
  const lock = () => screen.orientation?.lock?.('landscape').catch(() => {});
  if (!document.fullscreenElement && el.requestFullscreen) el.requestFullscreen({ navigationUI: 'hide' }).then(lock).catch(lock);
  else lock();
  if (isPortrait()) return; // o aviso "gire o aparelho" fica na frente
  state.locked = true;
  ui.intro.classList.add('hidden');
}

/** Em retrato o jogo pausa (aviso de girar); ao deitar a tela, retoma. */
function onOrientation() {
  const portrait = isPortrait();
  document.body.classList.toggle('portrait', portrait);
  if (state.phase === 'menu') return;
  if (portrait) {
    if (state.locked) { state.locked = false; touch?.reset(); keys.clear(); }
    intro?.pause();
  } else if (!state.albumOpen) {
    state.locked = true;
    ui.intro.classList.add('hidden');
    intro?.resume();
  }
}
document.addEventListener('fullscreenchange', () => { if (IS_TOUCH) onOrientation(); });
ui.intro.addEventListener('click', requestLock);
canvas.addEventListener('click', () => { if (!state.locked) requestLock(); });

document.addEventListener('pointerlockchange', () => {
  if (IS_TOUCH) return;
  state.locked = document.pointerLockElement === canvas;
  if (state.locked) {
    ui.intro.classList.add('hidden');
  } else {
    if (state.phase === 'intro') intro.skip(); // Esc durante a cutscene = pular
    keys.clear();
    state.rightHeld = false;
    if (!state.albumOpen) {
      ui.intro.classList.remove('hidden');
      ui.intro.classList.add('paused');
      ui.introAction.textContent = 'clique para continuar';
    }
  }
});

document.addEventListener('mousemove', (e) => {
  if (!state.locked || state.albumOpen || state.phase !== 'game') return;
  viewModel.addLook(e.movementX, e.movementY);
  // Sensibilidade menor com zoom (proporcional ao FOV).
  const k = MOUSE_SENSITIVITY * (camera.fov / BASE_FOV);
  player.yaw -= e.movementX * k;
  player.pitch -= e.movementY * k;
  player.pitch = THREE.MathUtils.clamp(player.pitch, -Math.PI / 2 + 0.02, Math.PI / 2 - 0.02);
});

document.addEventListener('contextmenu', (e) => e.preventDefault());

document.addEventListener('mousedown', (e) => {
  if (IS_TOUCH || !state.locked || state.albumOpen || state.phase !== 'game') return;
  if (e.button === 2) state.rightHeld = true;
  if (e.button === 0) tryTakePhoto();
});
document.addEventListener('mouseup', (e) => {
  if (e.button === 2) state.rightHeld = false;
});

document.addEventListener('wheel', (e) => {
  if (!state.locked || state.vfAmount < 0.5 || state.phase !== 'game') return;
  state.zoomFov = THREE.MathUtils.clamp(state.zoomFov * Math.exp(e.deltaY * ZOOM_WHEEL_RATE), MIN_FOV, MAX_VIEWFINDER_FOV);
  if (state.time - state.lastZoomTick > 0.06) { audio.zoomTick(); state.lastZoomTick = state.time; }
}, { passive: true });

// Cutscene no toque: segurar o dedo em qualquer lugar pula.
document.addEventListener('touchstart', () => { if (state.phase === 'intro' && !isPortrait()) intro.setSkipHeld(true); }, { passive: true });
document.addEventListener('touchend', (e) => { if (e.touches.length === 0) intro?.setSkipHeld(false); }, { passive: true });

const SKIP_KEYS = ['Space', 'Escape'];
document.addEventListener('keydown', (e) => {
  if (state.phase === 'intro') {
    // Cutscene: só segurar Espaço/Esc (pular).
    if (SKIP_KEYS.includes(e.code)) { e.preventDefault(); intro.setSkipHeld(true); }
    if (e.code === 'Tab') e.preventDefault();
    return;
  }
  if (e.code === 'Tab') {
    e.preventDefault();
    if (state.started) toggleAlbum();
    return;
  }
  if (!state.locked) return;
  if (['Space', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
  keys.add(e.code);
  if ((e.code === 'Enter' || e.code === 'NumpadEnter') && !e.repeat && !state.albumOpen) {
    e.preventDefault();
    tryTakePhoto(); // mesmo obturador do clique esquerdo (exige o visor erguido)
  }
  if (e.code === 'Space' && player.onGround && !state.albumOpen) {
    player.vel.y = JUMP_SPEED;
    player.onGround = false;
  }
});
document.addEventListener('keyup', (e) => {
  keys.delete(e.code);
  if (SKIP_KEYS.includes(e.code)) intro?.setSkipHeld(false);
});
window.addEventListener('blur', () => { keys.clear(); state.rightHeld = false; });

// ───────────────────────── Foto ─────────────────────────
const _raycaster = new THREE.Raycaster();
const _v = new THREE.Vector3();
const _ndc = new THREE.Vector3();
const _vp = new THREE.Matrix4();
const thumbCanvas = document.createElement('canvas');
const thumbCtx = thumbCanvas.getContext('2d');

function isViewfinderUp() { return state.vfAmount > 0.9; }

function configurePhotoCamera() {
  // A moldura cobre a fração frameH/innerHeight do FOV vertical atual.
  const fh = state.frame.h / window.innerHeight;
  const halfTan = fh * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  photoCamera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(halfTan));
  photoCamera.aspect = FRAME_ASPECT;
  photoCamera.near = PHOTO_NEAR;
  photoCamera.far = PHOTO_REVEAL_DEPTH;
  photoCamera.updateProjectionMatrix();
  photoCamera.position.copy(camera.position);
  photoCamera.quaternion.copy(camera.quaternion);
  photoCamera.updateMatrixWorld(true);
  _vp.multiplyMatrices(photoCamera.projectionMatrix, photoCamera.matrixWorldInverse);
  return _vp;
}

function tryTakePhoto() {
  if (!isViewfinderUp() || state.shutterCooldown > 0 || !world) return;
  state.shutterCooldown = SHUTTER_COOLDOWN;
  state.photosTaken++;

  const vp = configurePhotoCamera();
  const groundUnderPlayer = new THREE.Vector3(player.pos.x, world.heightAt(player.pos.x, player.pos.z) + 0.1, player.pos.z);
  registry.add(vp, state.time, groundUnderPlayer);
  world.updateVisibility(registry); // sombras são estáticas: não dependem das fotos

  audio.shutter();
  viewModel.kick();
  state.kick = 1;
  state.flash = 1;
  state.flashHold = 0;
  state.flashFade = FLASH_DURATION;
  ui.hint.classList.add('hidden');
  updateCounter();

  // Descoberta de segredos.
  const zoomed = camera.fov <= ZOOMED_FOV_THRESHOLD;
  const range = zoomed ? SECRET_RANGE_ZOOM : SECRET_RANGE;
  const newlyFound = [];
  for (const s of world.secrets) {
    if (s.found) continue;
    const dist = camera.position.distanceTo(s.target);
    if (dist > range) continue;
    _ndc.copy(s.target).applyMatrix4(vp); // applyMatrix4 já divide por w
    _v.copy(s.target).applyMatrix4(photoCamera.matrixWorldInverse);
    if (_v.z >= 0 || Math.abs(_ndc.x) > 1 || Math.abs(_ndc.y) > 1) continue;
    if (!hasLineOfSight(camera.position, s)) continue;
    s.found = true;
    newlyFound.push(s);
  }

  if (newlyFound.length) {
    const thumb = captureThumbnail();
    for (const s of newlyFound) {
      s.thumbnail = thumb;
      state.found++;
      world.setSocketLit(world.secrets.indexOf(s));
    }
    audio.discovery();
    const s = newlyFound[newlyFound.length - 1];
    showToast(`${s.name} — ${state.found}/5`);
    if (state.found === world.secrets.length && !state.completed) {
      state.completed = true;
      world.lightAltar();
      setTimeout(() => {
        audio.finale();
        showToast('Algo se acendeu no alto da colina.');
      }, 1800);
    }
    if (state.albumOpen) renderAlbum();
  }
}

function hasLineOfSight(from, secret) {
  _v.subVectors(secret.target, from);
  const dist = _v.length();
  _raycaster.set(from, _v.normalize());
  _raycaster.near = 0;
  _raycaster.far = Math.max(0, dist - secret.radius * 0.6);
  const hits = _raycaster.intersectObjects(world.occluders, false);
  return hits.length === 0;
}

function captureThumbnail() {
  // Renderiza um quadro limpo (sem a borda luminosa) e recorta exatamente a moldura 4:3.
  photoUniforms.uSeamStrength.value = 0;
  renderer.render(scene, camera);
  photoUniforms.uSeamStrength.value = 1;
  const src = renderer.domElement;
  const sx = src.width / window.innerWidth;
  const sy = src.height / window.innerHeight;
  thumbCanvas.width = THUMB_WIDTH;
  thumbCanvas.height = Math.round(THUMB_WIDTH / FRAME_ASPECT);
  thumbCtx.drawImage(src, state.frame.left * sx, state.frame.top * sy, state.frame.w * sx, state.frame.h * sy, 0, 0, thumbCanvas.width, thumbCanvas.height);
  return thumbCanvas.toDataURL('image/jpeg', THUMB_QUALITY);
}

// ───────────────────────── UI ─────────────────────────
function showToast(text) {
  ui.toast.textContent = text;
  ui.toast.classList.add('visible');
  state.toastTime = TOAST_DURATION;
}

function updateCounter() {
  ui.counter.textContent = `Nº ${String(state.photosTaken).padStart(3, '0')}`;
}

function toggleAlbum() {
  state.albumOpen = !state.albumOpen;
  ui.album.classList.toggle('open', state.albumOpen);
  if (state.albumOpen) {
    state.albumOpenedAt = state.time;
    renderAlbum();
    keys.clear();
    state.rightHeld = false;
    ui.intro.classList.add('hidden');
  } else if (!state.locked && !IS_TOUCH) {
    ui.intro.classList.remove('hidden');
  }
}

function renderAlbum() {
  if (!world) return;
  ui.albumCount.textContent = `${state.found} / ${world.secrets.length}`;
  ui.albumPhotos.textContent = `${state.photosTaken} fotos tiradas`;
  ui.albumEntries.innerHTML = '';
  world.secrets.forEach((s, i) => {
    const li = document.createElement('li');
    li.className = 'entry' + (s.found ? ' found' : '');
    li.style.setProperty('--tilt', `${((i * 37) % 7) - 3}deg`);
    if (s.found) {
      li.innerHTML = `
        <figure class="print"><img alt="" src="${s.thumbnail}"><span class="tape"></span></figure>
        <div class="entry-text"><h3>${i + 1}. ${s.name}</h3><p class="hand">${s.note}</p></div>`;
    } else {
      li.innerHTML = `
        <figure class="print empty"><span>?</span></figure>
        <div class="entry-text"><h3>${i + 1}. ???</h3><p class="hand">${s.hint}</p></div>`;
    }
    ui.albumEntries.appendChild(li);
  });
  ui.albumFooter.textContent = state.completed
    ? 'Todos encontrados. Há uma luz dourada no alto da colina.'
    : 'Fotografe de perto (≤ 22 m, ou 32 m com zoom) e sem nada na frente.';
}

// ───────────────────────── Física ─────────────────────────
const _probe = new THREE.Vector3();

function isRevealedGround(x, z) {
  if (world.isOnPlatform(x, z)) return true;
  _probe.set(x, world.heightAt(x, z) + 0.1, z);
  return registry.containsPoint(_probe);
}

/** Chão revelado sob o ponto, ou logo à frente (uma passada) — o chão sob os próprios pés nunca aparece na foto. */
function isWalkable(x, z, dirX, dirZ) {
  const b = WORLD_BOUNDS;
  if (x < b.minX + 2 || x > b.maxX - 2 || z < b.minZ + 2 || z > b.maxZ - 2) return false;
  if (isRevealedGround(x, z)) return true;
  return isRevealedGround(x + dirX * REVEAL_STRIDE, z + dirZ * REVEAL_STRIDE);
}

function resolveColliders(p) {
  for (const c of world.colliders) {
    const dx = p.x - c.x, dz = p.z - c.z;
    const min = c.r + PLAYER_RADIUS;
    const d2 = dx * dx + dz * dz;
    if (d2 < min * min) {
      const d = Math.sqrt(d2) || 1e-4;
      p.x = c.x + (dx / d) * min;
      p.z = c.z + (dz / d) * min;
    }
  }
}

function tryMove(dx, dz) {
  const cand = _v.set(player.pos.x + dx, player.pos.y, player.pos.z + dz);
  resolveColliders(cand);
  const g = world.groundAt(cand.x, cand.z);
  // Degrau alto demais bloqueia.
  if (g - player.pos.y > STEP_UP && player.onGround) return false;
  const l = Math.hypot(dx, dz) || 1;
  if (!isWalkable(cand.x, cand.z, dx / l, dz / l)) { _blockedByVoid = true; return false; }
  player.pos.x = cand.x;
  player.pos.z = cand.z;
  return true;
}
let _blockedByVoid = false;

function updatePlayer(dt) {
  const canMove = state.locked && !state.albumOpen;
  let fx = 0, fz = 0;
  if (canMove) {
    if (keys.has('KeyW') || keys.has('ArrowUp')) fz -= 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) fz += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) fx -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) fx += 1;
  }
  if (canMove && touch) { fx += touch.move.x; fz += touch.move.y; }
  const len = Math.hypot(fx, fz);
  if (len > 1) { fx /= len; fz /= len; }
  const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
  const wx = fx * cos + fz * sin;
  const wz = -fx * sin + fz * cos;
  let speed = WALK_SPEED;
  if (keys.has('ShiftLeft') || keys.has('ShiftRight') || (canMove && touch?.move.sprint)) speed *= SPRINT_MULTIPLIER;
  speed *= THREE.MathUtils.lerp(1, VIEWFINDER_SPEED_MULT, state.vfAmount);

  const accel = player.onGround ? GROUND_ACCEL : AIR_ACCEL;
  const k = 1 - Math.exp(-accel * dt);
  player.vel.x += (wx * speed - player.vel.x) * k;
  player.vel.z += (wz * speed - player.vel.z) * k;
  player.vel.y -= GRAVITY * dt;

  // Movimento horizontal com deslizamento por eixo (impede cair no vazio não revelado).
  const dx = player.vel.x * dt, dz = player.vel.z * dt;
  _blockedByVoid = false;
  if (!tryMove(dx, dz)) {
    if (!tryMove(dx, 0)) player.vel.x = 0;
    if (!tryMove(0, dz)) player.vel.z = 0;
  }
  // Dica quando o jogador insiste em andar para o vazio não revelado.
  state.voidPush = _blockedByVoid && len > 0 ? state.voidPush + dt : 0;
  if (state.voidPush > VOID_HINT_DELAY && state.time - state.lastVoidHint > VOID_HINT_COOLDOWN) {
    state.lastVoidHint = state.time;
    showToast('o chão ali ainda não existe — fotografe-o');
  }

  // Vertical.
  const wasOnGround = player.onGround;
  player.pos.y += player.vel.y * dt;
  const g = world.groundAt(player.pos.x, player.pos.z);
  if (player.pos.y <= g) {
    if (!wasOnGround && player.vel.y < -6) audio.land();
    player.pos.y = g;
    player.vel.y = 0;
    player.onGround = true;
  } else if (wasOnGround && player.vel.y <= 0 && player.pos.y - g < SNAP_DOWN) {
    player.pos.y = g;
    player.vel.y = 0;
    player.onGround = true;
  } else {
    player.onGround = false;
  }

  // Passos.
  const hSpeed = Math.hypot(player.vel.x, player.vel.z);
  if (player.onGround && hSpeed > 0.6) {
    player.stepDist += hSpeed * dt;
    player.bobPhase += hSpeed * dt * (Math.PI / STEP_LENGTH);
    if (player.stepDist >= STEP_LENGTH) {
      player.stepDist = 0;
      const water = world.waterSurfaceAt(player.pos.x, player.pos.z);
      const surface = world.isOnPlatform(player.pos.x, player.pos.z) ? 'stone'
        : water !== null && player.pos.y < water ? 'water' : 'ground';
      audio.footstep(surface);
    }
  }
}

function updateCamera(dt) {
  const bob = Math.sin(player.bobPhase * 2) * HEAD_BOB * (1 - state.vfAmount) * (player.onGround ? 1 : 0);
  camera.position.set(player.pos.x, player.pos.y + EYE_HEIGHT + bob, player.pos.z);
  camera.rotation.set(player.pitch + state.kick * state.kick * SHUTTER_KICK_PITCH, player.yaw, 0, 'YXZ');

  const targetFov = THREE.MathUtils.lerp(BASE_FOV, state.zoomFov, state.vfAmount);
  const f = camera.fov + (targetFov - camera.fov) * (1 - Math.exp(-FOV_SMOOTHING * dt));
  if (Math.abs(f - camera.fov) > 1e-3) {
    camera.fov = f;
    camera.updateProjectionMatrix();
  }
  camera.updateMatrixWorld();
}

/** Olhar e zoom pelo toque (delta time no zoom; o olhar é deslocamento do dedo). */
function updateTouch(dt) {
  if (!touch || !state.locked || state.albumOpen) { touch?.consumeLook(); return; }
  const d = touch.consumeLook();
  if (d.x || d.y) {
    viewModel.addLook(d.x, d.y);
    const k = TOUCH_LOOK_SENSITIVITY * (camera.fov / BASE_FOV);
    player.yaw -= d.x * k;
    player.pitch = THREE.MathUtils.clamp(player.pitch - d.y * k, -Math.PI / 2 + 0.02, Math.PI / 2 - 0.02);
  }
  if (touch.zoomDir && state.vfAmount > 0.5) {
    state.zoomFov = THREE.MathUtils.clamp(state.zoomFov * Math.exp(touch.zoomDir * TOUCH_ZOOM_RATE * dt), MIN_FOV, MAX_VIEWFINDER_FOV);
    if (state.time - state.lastZoomTick > 0.08) { audio.zoomTick(); state.lastZoomTick = state.time; }
  }
}

function updateViewfinder(dt) {
  const want = state.locked && !state.albumOpen && (state.rightHeld || keys.has('KeyC') || !!touch?.visor);
  const step = dt / VIEWFINDER_RAISE_TIME;
  state.vfAmount = THREE.MathUtils.clamp(state.vfAmount + (want ? step : -step), 0, 1);
  if (want !== state.vfWasUp) {
    audio.raise(want);
    state.vfWasUp = want;
    if (!want) state.zoomFov = VIEWFINDER_FOV;
  }
  ui.viewfinder.style.opacity = String(state.vfAmount);
  ui.viewfinder.style.setProperty('--raise', String(state.vfAmount));
  ui.viewfinder.style.setProperty('--kick', String(state.kick * state.kick));

  if (state.vfAmount > 0) {
    const zoom = VIEWFINDER_FOV / camera.fov;
    // Distância focal equivalente (35 mm, lado vertical de 24 mm).
    const focal = 12 / (Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * (state.frame.h / window.innerHeight));
    const zoomed = camera.fov <= ZOOMED_FOV_THRESHOLD;
    ui.zoom.textContent = `×${zoom.toFixed(1)}`;
    ui.focal.textContent = `${Math.round(focal)}mm`;
    ui.range.textContent = `◇ ${zoomed ? SECRET_RANGE_ZOOM : SECRET_RANGE} m`;
    ui.range.classList.toggle('zoomed', zoomed);
  }
}

function updateEffects(dt) {
  state.shutterCooldown = Math.max(0, state.shutterCooldown - dt);
  state.kick = Math.max(0, state.kick - SHUTTER_KICK_DECAY * dt * Math.max(state.kick, 0.3));
  if (state.flashHold > 0) {
    state.flashHold -= dt;
    ui.flash.style.opacity = '1';
  } else if (state.flash > 0) {
    state.flash = Math.max(0, state.flash - dt / state.flashFade);
    ui.flash.style.opacity = String(state.flash * state.flash);
  }
  if (state.ambienceTimer > 0) {
    state.ambienceTimer -= dt;
    if (state.ambienceTimer <= 0) audio.startAmbience();
  }
  if (state.hintTimer > 0) {
    state.hintTimer -= dt;
    if (state.hintTimer <= 0 && state.photosTaken === 0) ui.hint.classList.remove('hidden');
  }
  if (state.toastTime > 0) {
    state.toastTime -= dt;
    if (state.toastTime <= 0) ui.toast.classList.remove('visible');
  }
}

// ───────────────────────── Loop ─────────────────────────
const clock = new THREE.Clock();

function frame() {
  const dt = Math.min(clock.getDelta(), 0.05); // delta time limitado (evita saltos após pausas)
  state.time += dt;
  registry.tick(state.time);

  // Cutscene: continua rodando (legenda final) mesmo depois do flash, quando o jogo já começou.
  const introRendering = intro?.active ? intro.update(dt) : false;
  if (introRendering && state.phase === 'intro') {
    intro.render(renderer);
    return;
  }

  if (world && state.phase === 'game') {
    updateTouch(dt);
    updateViewfinder(dt);
    updatePlayer(dt);
    updateCamera(dt);
    updateEffects(dt);
    world.update(dt, state.time, camera);
    audio.update(dt, Math.min(1, registry.count / 12));
    const hSpeed = Math.hypot(player.vel.x, player.vel.z);
    viewModel.update(dt, {
      aim: state.vfAmount,
      speed01: Math.min(1, hSpeed / WALK_SPEED),
      bobPhase: player.bobPhase,
      onGround: player.onGround,
      time: state.time,
      show: !state.albumOpen,
    });
  }
  renderer.render(scene, camera);
  if (state.phase === 'game') viewModel.render(renderer);
}

// ───────────────────────── Cutscene → jogo ─────────────────────────
function startIntro() {
  state.phase = 'intro';
  ui.hint.classList.add('hidden');
  intro.start();
}

/** Chamado no flash da cutscene (ou ao pular): o jogador já está na plataforma no escuro. */
function startGame({ skipped }) {
  state.phase = 'game';
  state.started = true;
  document.body.classList.add('playing');
  touch?.setVisor(false);
  player.pos.set(PLATFORM.x, PLATFORM.top, PLATFORM.z);
  player.vel.set(0, 0, 0);
  player.yaw = 0;
  player.pitch = -0.04;
  state.vfAmount = 0;
  state.vfWasUp = false;
  keys.clear();
  renderer.setClearColor(COLORS.void);
  renderer.shadowMap.needsUpdate = true; // a cutscene usou o shadow map
  world.fadeInFireflies();
  state.flash = 1;
  state.flashHold = skipped ? 0 : INTRO_FLASH_HOLD;
  state.flashFade = skipped ? SKIP_FLASH_FADE : INTRO_FLASH_FADE;
  ui.flash.style.opacity = '1';
  state.ambienceTimer = skipped ? 0.2 : AMBIENCE_DELAY; // silêncio súbito, depois a brisa
}

function onIntroEnd() {
  state.hintTimer = HINT_DELAY;
}

// ───────────────────────── Início ─────────────────────────
(async function init() {
  updateCounter();
  try {
    const [w, geos] = await Promise.all([
      createWorld(scene, { onProgress: (t) => { ui.introStatus.textContent = t; }, shadowMapSize: SHADOW_MAP_SIZE }),
      loadPropGeometries(),
    ]);
    world = w;
    if (IS_TOUCH) {
      document.body.classList.add('touch');
      touch = new TouchControls($('touch-ui'), {
        onShutter: () => { if (!state.albumOpen) tryTakePhoto(); },
        onJump: () => {
          if (state.locked && player.onGround && !state.albumOpen) { player.vel.y = JUMP_SPEED; player.onGround = false; }
        },
        onAlbum: () => { if (state.started) toggleAlbum(); },
      });
      ui.album.addEventListener('click', () => { if (state.albumOpen && state.time - state.albumOpenedAt > ALBUM_TAP_GUARD) toggleAlbum(); });
      document.querySelector('.close-hint').textContent = 'toque para fechar';
      ui.hint.innerHTML = 'toque em <kbd>visor</kbd> para erguer a câmera · <kbd>●</kbd> para fotografar';
      onOrientation();
    }
    viewModel = new ViewModel(geos);
    intro = new IntroCutscene({
      geos,
      ui: { subtitle: $('subtitle'), blackout: $('blackout'), viewfinder: ui.viewfinder, flash: ui.flash, skip: $('skip'), skipBar: $('skip-bar') },
      onFlash: startGame,
      onEnd: onIntroEnd,
    });
  } catch (err) {
    console.error(err);
    ui.introStatus.textContent = 'erro ao carregar o mundo — veja o console';
    return;
  }
  // Compila shaders e sombras antes de entrar.
  renderer.compile(scene, camera);
  renderer.compile(intro.scene, intro.camera);
  renderer.compile(viewModel.scene, viewModel.camera);
  renderer.shadowMap.needsUpdate = true;
  ui.introStatus.textContent = '';
  ui.introAction.textContent = IS_TOUCH ? 'toque para começar' : 'clique para começar';
  ui.intro.classList.add('ready');
  renderer.setAnimationLoop(frame);

  // Gancho de depuração para testes automatizados (não interfere no jogo).
  window.OOF = { THREE, scene, camera, player, state, world, registry, takePhoto: tryTakePhoto, configurePhotoCamera, renderer, viewModel, intro, startIntro, get touch() { return touch; } };
})();
