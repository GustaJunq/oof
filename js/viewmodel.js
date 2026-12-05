// viewmodel.js — câmera vintage + mão direita em primeira pessoa (camera.glb / mao.glb).
// Renderizados numa cena sobreposta (sem recorte de foto): sempre presentes com o jogador.
// Animação por pose: descanso (canto inferior direito, bobbing) ⇄ mira (centro do rosto) + recuo do disparo.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createPropMaterial, createOutlineMaterial, getOutlineGeometry } from './photoShader.js';

// ───────────────────────── Constantes ─────────────────────────
export const CAMERA_MODEL_URL = './models/camera.glb';
export const HAND_MODEL_URL = './models/mao.glb';

// Montagem câmera + mão (espaço do "rig", em metros; −Z = para onde a lente aponta).
export const CAMERA_SCALE = 0.07;                          // modelo ≈ 1.96 de largura → ~14 cm
export const HAND_SCALE = 0.14;
export const HAND_OFFSET = [0.12, -0.015, 0.005];          // mão direita segurando a lateral/base direita
export const HAND_ROTATION = [0.25, 0.15, 0.1];
export const PROP_OUTLINE = 0.0016;                        // m (espessura mínima perto da câmera)

// Poses no espaço de visão.
const REST_POS = new THREE.Vector3(0.165, -0.145, -0.40);
const REST_ROT = new THREE.Euler(0.05, -0.25, 0.04);
const AIM_POS = new THREE.Vector3(0.0, -0.03, -0.12);       // na frente do rosto, a moldura assume daqui
const AIM_ROT = new THREE.Euler(0, 0, 0);
export const VIEWMODEL_HIDE_AT = 0.97;                      // visor praticamente erguido → só a moldura 4:3

const VIEWMODEL_FOV = 55;
const BOB_AMOUNT_X = 0.007;
const BOB_AMOUNT_Y = 0.009;
const BREATH_AMOUNT = 0.0025;
const SWAY_AMOUNT = 0.0016;     // por pixel de mouse
const SWAY_MAX = 0.07;          // rad
const SWAY_SMOOTHING = 9;       // 1/s
const MOVE_SMOOTHING = 8;       // 1/s
const RECOIL_DECAY = 7;         // 1/s
const RECOIL_BACK = 0.028;      // m
const RECOIL_PITCH = 0.11;      // rad

const LIGHT_COLOR = '#ffb070';
const HEMI_SKY = '#ffb48a';
const HEMI_GROUND = '#3a1828';

// ───────────────────────── Carregamento ─────────────────────────
async function loadGeometry(loader, url) {
  const gltf = await loader.loadAsync(url);
  let src = null;
  gltf.scene.traverse((o) => { if (o.isMesh && !src) src = o; });
  const geo = src.geometry.clone();
  src.updateWorldMatrix(true, false);
  geo.applyMatrix4(src.matrixWorld);
  for (const name of Object.keys(geo.attributes)) if (name !== 'position') geo.deleteAttribute(name);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** Carrega e prepara as geometrias da câmera e da mão (compartilhadas por jogo e cutscene). */
export async function loadPropGeometries() {
  const loader = new GLTFLoader();
  const [camera, hand] = await Promise.all([loadGeometry(loader, CAMERA_MODEL_URL), loadGeometry(loader, HAND_MODEL_URL)]);
  return { camera, hand };
}

function propMesh(geometry, kind, { outline = true } = {}) {
  const mesh = new THREE.Mesh(geometry, createPropMaterial(kind));
  if (outline) {
    const ol = new THREE.Mesh(getOutlineGeometry(geometry), createOutlineMaterial(PROP_OUTLINE, { reveal: false, minDepth: 0.05 }));
    ol.raycast = () => {};
    mesh.add(ol);
  }
  return mesh;
}

/**
 * Cria o rig: câmera (lente para −Z) + mão direita opcional.
 * Retorna { rig, camera, hand }.
 */
export function createCameraRig(geos, { withHand = true } = {}) {
  const rig = new THREE.Group();
  const camera = propMesh(geos.camera, 'camera');
  camera.scale.setScalar(CAMERA_SCALE);
  camera.rotation.y = Math.PI; // lente para −Z (para longe do olho)
  rig.add(camera);
  let hand = null;
  if (withHand) {
    hand = propMesh(geos.hand, 'hand');
    hand.scale.setScalar(HAND_SCALE);
    hand.position.fromArray(HAND_OFFSET);
    hand.rotation.fromArray(HAND_ROTATION);
    rig.add(hand);
  }
  return { rig, camera, hand };
}

// ───────────────────────── Viewmodel do jogador ─────────────────────────
export class ViewModel {
  constructor(geos) {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(VIEWMODEL_FOV, window.innerWidth / window.innerHeight, 0.01, 5);
    this.scene.add(this.camera);

    const hemi = new THREE.HemisphereLight(HEMI_SKY, HEMI_GROUND, 1.1);
    const key = new THREE.DirectionalLight(LIGHT_COLOR, 2.4);
    key.position.set(-1.2, 1.4, 0.6);
    this.scene.add(hemi, key);

    const { rig } = createCameraRig(geos);
    this.rig = rig;
    this.camera.add(rig);

    this.visible = false;
    this.move = 0;
    this.recoil = 0;
    this.sway = new THREE.Vector2();
    this.swayTarget = new THREE.Vector2();
    this._pos = new THREE.Vector3();
    this._q0 = new THREE.Quaternion();
    this._q1 = new THREE.Quaternion();
  }

  resize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
  }

  /** Movimento do mouse (px) para o balanço com atraso. */
  addLook(dx, dy) {
    this.swayTarget.x = THREE.MathUtils.clamp(this.swayTarget.x - dx * SWAY_AMOUNT, -SWAY_MAX, SWAY_MAX);
    this.swayTarget.y = THREE.MathUtils.clamp(this.swayTarget.y - dy * SWAY_AMOUNT, -SWAY_MAX, SWAY_MAX);
  }

  /** Recuo mecânico do disparo. */
  kick() { this.recoil = 1; }

  /**
   * @param {number} dt
   * @param {{ aim:number, speed01:number, bobPhase:number, onGround:boolean, time:number, show:boolean }} s
   */
  update(dt, s) {
    this.move += ((s.onGround ? s.speed01 : 0) - this.move) * (1 - Math.exp(-MOVE_SMOOTHING * dt));
    this.recoil = Math.max(0, this.recoil - RECOIL_DECAY * dt * Math.max(this.recoil, 0.25));
    const ks = 1 - Math.exp(-SWAY_SMOOTHING * dt);
    this.sway.lerp(this.swayTarget, ks);
    this.swayTarget.multiplyScalar(1 - ks); // volta ao centro

    const a = THREE.MathUtils.smoothstep(s.aim, 0, 1);
    const rest = 1 - a;
    this._pos.lerpVectors(REST_POS, AIM_POS, a);
    // bobbing de caminhada (só em descanso) + respiração
    this._pos.x += Math.sin(s.bobPhase) * BOB_AMOUNT_X * this.move * rest;
    this._pos.y += -Math.abs(Math.cos(s.bobPhase)) * BOB_AMOUNT_Y * this.move * rest + Math.sin(s.time * 1.7) * BREATH_AMOUNT * rest;
    this._pos.z += this.recoil * this.recoil * RECOIL_BACK;
    this.rig.position.copy(this._pos);

    this._q0.setFromEuler(REST_ROT);
    this._q1.setFromEuler(AIM_ROT);
    this.rig.quaternion.slerpQuaternions(this._q0, this._q1, a);
    this.rig.rotateY(this.sway.x * rest);
    this.rig.rotateX(this.sway.y * rest + this.recoil * this.recoil * RECOIL_PITCH);

    this.visible = s.show && s.aim < VIEWMODEL_HIDE_AT;
  }

  render(renderer) {
    if (!this.visible) return;
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
    renderer.autoClear = auto;
  }
}
