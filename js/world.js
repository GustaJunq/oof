// world.js — floresta invisível: terreno com relevo, riacho, sequoias (sequoia.glb),
// vegetação, ruínas, 5 segredos, altar, luz de pôr do sol, céu e vagalumes.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  createToonMaterial, createSkyMaterial, makeRevealable, photoUniforms,
} from './photoShader.js';

// ───────────────────────── Constantes ─────────────────────────
export const WORLD_BOUNDS = { minX: -180, maxX: 180, minZ: -390, maxZ: 40 };
export const TERRAIN_CELL = 2.5;                // m por célula do grid
export const PLATFORM = { x: 0, z: 0, radius: 4.6, top: 0.35 };
export const START_CLEARING_RADIUS = 34;        // terreno achatado ao redor da plataforma
export const ALTAR = { x: 0, z: -338, top: 24, plateau: 15, slope: 70, daisRadius: 7.5, daisHeight: 0.45 };

export const SEQUOIA_URL = './models/sequoia.glb';
// Medido em models/sequoia.glb: malha única, pivô no centro, base das raízes em y = -0.9971.
export const SEQUOIA_MODEL = {
  baseY: -0.9971157,
  height: 1.9548206,
  trunkRadius: 0.15,         // raio do tronco (10%–37% da altura)
  collisionRadius: 0.27,     // raio do alargamento das raízes na altura do jogador
  rootRadius: 0.48,          // ponta das raízes na base
};
export const TREE_COUNT = 28;
export const TREE_HEIGHT_MIN = 46;  // m
export const TREE_HEIGHT_MAX = 92;  // m
export const OCCLUDER_TREE_HEIGHT = 84;

export const STREAM_HALF_WIDTH = 6.0;
export const STREAM_CARVE_INNER = 3.0;
export const STREAM_CARVE_OUTER = 8.5;
export const STREAM_CONTROL_POINTS = [
  [-215, -32], [-170, -48], [-125, -60], [-88, -80], [-50, -112], [-8, -132], [38, -140],
  [78, -165], [102, -205], [124, -238], [150, -268], [178, -300], [215, -322],
];

export const SUN_DIRECTION = new THREE.Vector3(-0.62, 0.17, -0.77).normalize(); // sol baixo, à frente-esquerda
export const COLORS = {
  void:        '#07050a',
  fog:         '#4a2430',
  sunLight:    '#ffae6b',
  hemiSky:     '#ffb48a',
  hemiGround:  '#4a2030',
  skyHorizon:  '#ffb347',   // laranja-dourado
  skyMid:      '#ff7a4d',
  skyUpper:    '#d9536b',   // coral
  skyTop:      '#3a1846',   // roxo escuro
  sun:         '#fff0c2',
  terrainLow:  '#7a3826',
  terrain:     '#b8623a',   // terracota
  terrainOchre:'#c98a45',   // ocre
  terrainGold: '#dcaa58',   // dourado
  terrainSlope:'#8e4330',   // marrom-avermelhado
  water:       '#9c4f6a',
  waterHi:     '#ffc98a',
  rock:        ['#9a5638', '#b07a52', '#7d4430', '#a8683f'],
  grass:       ['#d9a441', '#c97a2e', '#e3b65c', '#a8682a', '#b98a3a'],
  bush:        ['#a04a26', '#8a6a2a', '#c4672e', '#7f5a24'],
  stone:       '#caa27a',
  stoneDark:   '#a37a58',
  platform:    '#7d5040',
  lantern:     '#ffcf7a',
  gold:        '#f2c14e',
  firefly:     '#ffe9a0',
  pillar:      '#ffd27a',
};

export const FIREFLY_SIZE = 26;
export const FIREFLY_FADE_TIME = 3.5; // s — vagalumes surgindo após o flash da abertura
export const PILLAR_FADE_TIME = 3.5; // s

// ───────────────────────── Ruído determinístico ─────────────────────────
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash2(ix, iz) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iz, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}
function vnoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1;
}
function fbm(x, z, oct = 4) {
  let s = 0, a = 0.5, fq = 1;
  for (let i = 0; i < oct; i++) { s += a * vnoise(x * fq, z * fq); fq *= 2.03; a *= 0.5; }
  return s;
}
const smoothstep = (e0, e1, x) => { const t = THREE.MathUtils.clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
const lerp = THREE.MathUtils.lerp;

// ───────────────────────── Relevo ─────────────────────────
function baseHeight(x, z) {
  let h = fbm(x * 0.011 + 3.1, z * 0.011 - 7.7) * 11 + fbm(x * 0.045, z * 0.045 + 11) * 2.0;
  // Bordas: cristas que emolduram a floresta.
  const b = WORLD_BOUNDS;
  const edge = Math.min(x - b.minX, b.maxX - x, z - b.minZ, b.maxZ - z);
  h += smoothstep(38, 0, edge) * 22;
  // Clareira da plataforma inicial.
  const ds = Math.hypot(x - PLATFORM.x, z - PLATFORM.z);
  h = lerp(0, h, smoothstep(PLATFORM.radius + 3, START_CLEARING_RADIUS, ds));
  // Colina do altar (platô).
  const da = Math.hypot(x - ALTAR.x, z - ALTAR.z);
  h = lerp(h, ALTAR.top, smoothstep(ALTAR.slope, ALTAR.plateau, da));
  return h;
}

// ───────────────────────── Riacho ─────────────────────────
function buildStream() {
  const pts = STREAM_CONTROL_POINTS.map(([x, z]) => new THREE.Vector3(x, 0, z));
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  const n = Math.ceil(curve.getLength() / 1.0);
  const samples = curve.getSpacedPoints(n);
  // Nível da água = abaixo do ponto mais baixo das margens, suavizado ao longo do curso.
  const raw = samples.map((p, i) => {
    const t = curve.getTangentAt(i / n);
    const nx = -t.z, nz = t.x;
    let m = Infinity;
    for (let k = -STREAM_CARVE_OUTER; k <= STREAM_CARVE_OUTER; k += 1.5) m = Math.min(m, baseHeight(p.x + nx * k, p.z + nz * k));
    return m - 0.55;
  });
  const waterY = raw.map((_, i) => {
    let s = 0, c = 0;
    for (let k = -10; k <= 10; k++) { const j = i + k; if (j >= 0 && j < raw.length) { s += raw[j]; c++; } }
    return Math.min(s / c, raw[i]);
  });
  return { curve, samples, waterY, n };
}

function nearestStream(stream, x, z) {
  let best = Infinity, bi = 0;
  const s = stream.samples;
  for (let i = 0; i < s.length; i += 4) { // passo grosso
    const d = (s[i].x - x) ** 2 + (s[i].z - z) ** 2;
    if (d < best) { best = d; bi = i; }
  }
  for (let i = Math.max(0, bi - 4); i <= Math.min(s.length - 1, bi + 4); i++) { // refino
    const d = (s[i].x - x) ** 2 + (s[i].z - z) ** 2;
    if (d < best) { best = d; bi = i; }
  }
  return { dist: Math.sqrt(best), index: bi };
}

// ───────────────────────── Segredos (definição) ─────────────────────────
export const SECRETS = [
  {
    id: 'camera', name: 'A Câmera Esquecida', x: -128, z: -98, occluder: 'tree',
    hint: 'Alguém esqueceu de onde estava olhando. A oeste, escondida atrás de um gigante.',
    note: 'Um tripé de madeira ainda apontado para o vazio. O filme dentro dela já foi revelado?',
  },
  {
    id: 'sundial', name: 'O Relógio de Sol Partido', x: 134, z: -150, occluder: 'tree',
    hint: 'Uma sombra que não marca mais hora nenhuma. A leste, além do riacho.',
    note: 'O ponteiro caiu. Aqui é sempre o fim da tarde.',
  },
  {
    id: 'deer', name: 'O Cervo de Pedra', x: 112, z: -276, occluder: 'rock',
    hint: 'Ele bebe do riacho há séculos sem nunca matar a sede. Bem ao fundo, a leste.',
    note: 'Pedra quente ao toque, como se tivesse acabado de se mover.',
  },
  {
    id: 'arch', name: 'O Arco das Raízes', x: -136, z: -262, occluder: 'tree',
    hint: 'Uma porta que as árvores decidiram guardar. Longe, no canto oeste.',
    note: 'As raízes atravessam a pedra como se ela fosse água.',
  },
  {
    id: 'nest', name: 'O Ninho Dourado', x: -38, z: -204, occluder: 'wall',
    hint: 'No alto de uma coluna quebrada, atrás de um muro em ruínas, no coração da floresta.',
    note: 'Três ovos dourados. Quem os deixou aqui confia muito em quem passa.',
  },
];

// ───────────────────────── Construção do mundo ─────────────────────────
export async function createWorld(scene, { onProgress, shadowMapSize = 4096 } = {}) {
  const rng = mulberry32(1337);
  const rand = (a, b) => a + (b - a) * rng();

  const revealables = [];   // objetos escondidos até uma foto intersectar o bounding sphere
  const occluders = [];     // bloqueiam a linha de visão dos segredos (raycast)
  const colliders = [];     // círculos {x, z, r}
  const updaters = [];      // fn(dt, time)

  // Objetos que projetam sombra ficam sempre "visíveis" para o shadow map (o recorte acontece só no
  // fragment shader da passada principal). Os demais só entram em cena após a 1ª foto que os intersecta.
  const reg = (obj) => {
    if (!obj.castShadow) { obj.visible = false; revealables.push(obj); }
    return obj;
  };

  // ── Luzes ──
  const hemi = new THREE.HemisphereLight(COLORS.hemiSky, COLORS.hemiGround, 1.05);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(COLORS.sunLight, 2.9);
  const mapCenter = new THREE.Vector3(0, 0, (WORLD_BOUNDS.minZ + WORLD_BOUNDS.maxZ) / 2);
  sun.position.copy(mapCenter).addScaledVector(SUN_DIRECTION, 420);
  sun.target.position.copy(mapCenter);
  sun.castShadow = true;
  sun.shadow.mapSize.set(shadowMapSize, shadowMapSize);
  const sc = sun.shadow.camera;
  sc.left = -270; sc.right = 270; sc.top = 270; sc.bottom = -270;
  sc.near = 10; sc.far = 900;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.6;
  scene.add(sun, sun.target);

  // ── Céu (sky dome que acompanha a câmera, recortado por direção) ──
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(1200, 48, 24),
    createSkyMaterial({
      horizon: COLORS.skyHorizon, mid: COLORS.skyMid, upper: COLORS.skyUpper, top: COLORS.skyTop,
      sunColor: COLORS.sun, sunDirection: SUN_DIRECTION,
    }),
  );
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  sky.raycast = () => {};
  sky.visible = false;
  scene.add(sky);

  // ── Riacho + terreno ──
  const stream = buildStream();
  const B = WORLD_BOUNDS;
  const nx = Math.round((B.maxX - B.minX) / TERRAIN_CELL);
  const nz = Math.round((B.maxZ - B.minZ) / TERRAIN_CELL);
  const heights = new Float32Array((nx + 1) * (nz + 1));
  const streamDist = new Float32Array((nx + 1) * (nz + 1));

  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) {
      const x = B.minX + i * TERRAIN_CELL, z = B.minZ + j * TERRAIN_CELL;
      let h = baseHeight(x, z);
      const ns = nearestStream(stream, x, z);
      const wy = stream.waterY[ns.index];
      const carve = 1 - smoothstep(STREAM_CARVE_INNER, STREAM_CARVE_OUTER, ns.dist);
      h = lerp(h, Math.min(h, wy - 0.65), carve);
      heights[j * (nx + 1) + i] = h;
      streamDist[j * (nx + 1) + i] = ns.dist;
    }
  }

  /** Altura exata do terreno (mesma triangulação da malha). */
  function heightAt(x, z) {
    const fx = THREE.MathUtils.clamp((x - B.minX) / TERRAIN_CELL, 0, nx - 1e-4);
    const fz = THREE.MathUtils.clamp((z - B.minZ) / TERRAIN_CELL, 0, nz - 1e-4);
    const i = Math.floor(fx), j = Math.floor(fz);
    const u = fx - i, v = fz - j;
    const w = nx + 1;
    const h00 = heights[j * w + i], h10 = heights[j * w + i + 1];
    const h01 = heights[(j + 1) * w + i], h11 = heights[(j + 1) * w + i + 1];
    if (u + v <= 1) return h00 + u * (h10 - h00) + v * (h01 - h00);
    return h11 + (1 - u) * (h01 - h11) + (1 - v) * (h10 - h11);
  }

  {
    const pos = new Float32Array((nx + 1) * (nz + 1) * 3);
    const col = new Float32Array((nx + 1) * (nz + 1) * 3);
    const c = new THREE.Color();
    const cLow = new THREE.Color(COLORS.terrainLow), cBase = new THREE.Color(COLORS.terrain);
    const cOchre = new THREE.Color(COLORS.terrainOchre), cGold = new THREE.Color(COLORS.terrainGold);
    const cSlope = new THREE.Color(COLORS.terrainSlope);
    for (let j = 0; j <= nz; j++) {
      for (let i = 0; i <= nx; i++) {
        const k = j * (nx + 1) + i;
        const x = B.minX + i * TERRAIN_CELL, z = B.minZ + j * TERRAIN_CELL;
        pos[k * 3] = x; pos[k * 3 + 1] = heights[k]; pos[k * 3 + 2] = z;
        // inclinação aproximada
        const hx = heightAt(x + 1, z) - heightAt(x - 1, z);
        const hz = heightAt(x, z + 1) - heightAt(x, z - 1);
        const slope = Math.hypot(hx, hz) / 2;
        const n1 = fbm(x * 0.03 + 50, z * 0.03, 3);
        c.copy(cBase).lerp(cOchre, smoothstep(-0.25, 0.35, n1));
        c.lerp(cGold, smoothstep(0.25, 0.55, n1 + heights[k] * 0.01));
        c.lerp(cSlope, smoothstep(0.35, 0.8, slope));
        c.lerp(cLow, 1 - smoothstep(2.5, 6.5, streamDist[k]));
        col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b;
      }
    }
    const idx = [];
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const a = j * (nx + 1) + i, b = a + 1, cc = a + (nx + 1), d = cc + 1;
        idx.push(a, cc, b, b, cc, d); // CCW visto de cima (+Y)
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    const terrain = new THREE.Mesh(geo, createToonMaterial({ color: '#ffffff', vertexColors: true, solidInterior: false }));
    makeRevealable(terrain, { outline: false, castShadow: false });
    terrain.name = 'terrain';
    scene.add(reg(terrain));
    occluders.push(terrain);
  }

  // Água: faixa ao longo da curva.
  {
    const s = stream.samples, n = s.length;
    const pos = new Float32Array(n * 2 * 3);
    for (let i = 0; i < n; i++) {
      const t = stream.curve.getTangentAt(Math.min(i / (n - 1), 1));
      const px = -t.z, pz = t.x;
      const y = stream.waterY[i];
      pos.set([s[i].x + px * STREAM_HALF_WIDTH, y, s[i].z + pz * STREAM_HALF_WIDTH,
               s[i].x - px * STREAM_HALF_WIDTH, y, s[i].z - pz * STREAM_HALF_WIDTH], i * 6);
    }
    const idx = [];
    for (let i = 0; i < n - 1; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      idx.push(a, b, c, b, d, c);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    // Garante normal para cima independente do sentido da curva.
    const nrm = geo.attributes.normal;
    for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, 0, 1, 0);
    geo.computeBoundingSphere();
    const water = new THREE.Mesh(geo, createToonMaterial({
      color: COLORS.water, variant: 'water', waterHighlight: COLORS.waterHi, side: THREE.DoubleSide, solidInterior: false,
    }));
    makeRevealable(water, { outline: false, castShadow: false });
    water.raycast = () => {};
    scene.add(reg(water));
  }

  function waterSurfaceAt(x, z) {
    const ns = nearestStream(stream, x, z);
    if (ns.dist > STREAM_HALF_WIDTH) return null;
    return stream.waterY[ns.index];
  }

  // ── Plataforma inicial (sempre visível, sem recorte) ──
  {
    const g = new THREE.Group();
    const stoneMat = createToonMaterial({ color: COLORS.platform, reveal: false });
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(PLATFORM.radius, PLATFORM.radius + 0.4, 1.2, 40), stoneMat);
    disc.position.y = PLATFORM.top - 0.6;
    disc.receiveShadow = true;
    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(PLATFORM.radius - 0.25, 0.05, 6, 64),
      new THREE.MeshBasicMaterial({ color: '#b07a3e' }),
    );
    rim.rotation.x = Math.PI / 2;
    rim.position.y = PLATFORM.top + 0.01;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 2.2, 8), createToonMaterial({ color: '#3a2420', reveal: false }));
    post.position.set(PLATFORM.radius - 0.9, PLATFORM.top + 1.1, 1.2);
    const lamp = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), new THREE.MeshBasicMaterial({ color: COLORS.lantern }));
    lamp.position.set(post.position.x, PLATFORM.top + 2.3, post.position.z);
    const light = new THREE.PointLight(COLORS.lantern, 22, 18, 1.6);
    light.position.copy(lamp.position);
    g.add(disc, rim, post, lamp, light);
    g.position.set(PLATFORM.x, 0, PLATFORM.z);
    scene.add(g);
    colliders.push({ x: post.position.x, z: post.position.z, r: 0.15 });
    updaters.push((dt, t) => { light.intensity = 20 + Math.sin(t * 2.3) * 1.2 + Math.sin(t * 7.1) * 0.6; });
  }

  // ── Sequoias ──
  onProgress?.('carregando sequoias…');
  let treeGeo;
  try {
    const gltf = await new GLTFLoader().loadAsync(SEQUOIA_URL);
    let src = null;
    gltf.scene.traverse((o) => { if (o.isMesh && !src) src = o; });
    treeGeo = src.geometry.clone();
    src.updateWorldMatrix(true, false);
    treeGeo.applyMatrix4(src.matrixWorld);
    treeGeo.computeBoundingBox();
    treeGeo.translate(0, -treeGeo.boundingBox.min.y, 0); // pivô → base das raízes
  } catch (err) {
    console.warn('[OUT OF FRAME] sequoia.glb não carregou, usando árvore procedural.', err);
    treeGeo = proceduralTreeGeometry();
  }
  for (const name of Object.keys(treeGeo.attributes)) if (name !== 'position') treeGeo.deleteAttribute(name);
  treeGeo.computeVertexNormals();
  treeGeo.computeBoundingBox();
  treeGeo.computeBoundingSphere();
  const modelH = treeGeo.boundingBox.max.y - treeGeo.boundingBox.min.y;
  const treeMat = createToonMaterial({ variant: 'tree', treeHeight: modelH });

  const trees = [];
  function placeTree(x, z, height, rotY) {
    const s = height / modelH;
    // Encaixa a base: menor altura sob o anel das raízes, levemente enterrada.
    let base = heightAt(x, z);
    for (const rr of [0.2, 0.34, SEQUOIA_MODEL.rootRadius]) {
      for (let a = 0; a < 8; a++) {
        const ang = (a / 8) * Math.PI * 2;
        base = Math.min(base, heightAt(x + Math.cos(ang) * rr * s, z + Math.sin(ang) * rr * s));
      }
    }
    const tree = new THREE.Mesh(treeGeo, treeMat);
    tree.position.set(x, base - 0.012 * s, z);
    tree.rotation.y = rotY;
    tree.scale.setScalar(s);
    tree.name = 'sequoia';
    makeRevealable(tree, { outline: true });
    scene.add(reg(tree));
    occluders.push(tree);
    const r = SEQUOIA_MODEL.collisionRadius * s;
    colliders.push({ x, z, r });
    trees.push({ x, z, r, canopy: 0.5 * s, mesh: tree });
    return tree;
  }

  // Direção do jogador (início) para cada segredo e posição dos oclusores.
  const secretBase = SECRETS.map((s) => {
    const dir = new THREE.Vector2(s.x - PLATFORM.x, s.z - PLATFORM.z).normalize();
    return { ...s, dir };
  });

  // Oclusores dedicados: garantem que nenhum segredo seja visível da plataforma.
  for (const s of secretBase) {
    if (s.occluder !== 'tree') continue;
    const sScale = OCCLUDER_TREE_HEIGHT / modelH;
    const d = SEQUOIA_MODEL.rootRadius * sScale + 4;
    placeTree(s.x - s.dir.x * d, s.z - s.dir.y * d, OCCLUDER_TREE_HEIGHT, rand(0, Math.PI * 2));
  }

  // Demais sequoias com regras de espaçamento.
  let attempts = 0;
  while (trees.length < TREE_COUNT && attempts < 6000) {
    attempts++;
    const height = rand(TREE_HEIGHT_MIN, TREE_HEIGHT_MAX);
    const s = height / modelH;
    const r = SEQUOIA_MODEL.collisionRadius * s;
    const x = rand(B.minX + 22, B.maxX - 22);
    const z = rand(B.minZ + 22, B.maxZ - 30);
    if (Math.hypot(x - PLATFORM.x, z - PLATFORM.z) < 46 + r) continue;
    if (Math.hypot(x - ALTAR.x, z - ALTAR.z) < ALTAR.slope + r * 0.5) continue;
    if (nearestStream(stream, x, z).dist < r + STREAM_CARVE_OUTER) continue;
    if (secretBase.some((sb) => Math.hypot(x - sb.x, z - sb.z) < SEQUOIA_MODEL.rootRadius * s + 10)) continue;
    if (trees.some((t) => Math.hypot(x - t.x, z - t.z) < (t.canopy + 0.5 * s) * 0.85)) continue;
    placeTree(x, z, height, rand(0, Math.PI * 2));
  }

  // ── Rochas (instanciadas) ──
  {
    const geo = new THREE.DodecahedronGeometry(1, 0);
    const count = 110;
    const mat = createToonMaterial({ color: '#ffffff' });
    const rocks = new THREE.InstancedMesh(geo, mat, count);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    const p = new THREE.Vector3(), sc3 = new THREE.Vector3(), c = new THREE.Color();
    let placed = 0, tries = 0;
    while (placed < count && tries < 4000) {
      tries++;
      const x = rand(B.minX + 10, B.maxX - 10), z = rand(B.minZ + 10, B.maxZ - 10);
      if (Math.hypot(x - PLATFORM.x, z - PLATFORM.z) < 14) continue;
      if (Math.hypot(x - ALTAR.x, z - ALTAR.z) < 16) continue;
      if (nearestStream(stream, x, z).dist < 4 && rng() < 0.7) continue;
      if (trees.some((t) => Math.hypot(x - t.x, z - t.z) < t.r + 2)) continue;
      if (secretBase.some((sb) => Math.hypot(x - sb.x, z - sb.z) < 9)) continue;
      const big = rng() < 0.22;
      const k = big ? rand(2.6, 5.5) : rand(0.5, 1.8);
      sc3.set(k * rand(0.8, 1.4), k * rand(0.45, 0.9), k * rand(0.8, 1.4));
      e.set(rand(-0.3, 0.3), rand(0, Math.PI * 2), rand(-0.3, 0.3));
      q.setFromEuler(e);
      p.set(x, heightAt(x, z) + sc3.y * 0.25, z);
      m.compose(p, q, sc3);
      rocks.setMatrixAt(placed, m);
      rocks.setColorAt(placed, c.set(COLORS.rock[Math.floor(rng() * COLORS.rock.length)]));
      if (big) colliders.push({ x, z, r: Math.max(sc3.x, sc3.z) * 0.85 });
      placed++;
    }
    rocks.count = placed;
    rocks.instanceMatrix.needsUpdate = true;
    rocks.computeBoundingSphere();
    makeRevealable(rocks, { outline: true });
    rocks.children[0].count = placed;
    scene.add(reg(rocks));
    occluders.push(rocks);
  }

  // ── Vegetação rasteira: tufos de grama e arbustos (tons quentes) ──
  {
    const tuftGeo = new THREE.ConeGeometry(0.28, 1.0, 4, 1);
    tuftGeo.translate(0, 0.5, 0);
    const count = 3800;
    const grass = new THREE.InstancedMesh(tuftGeo, createToonMaterial({ color: '#ffffff' }), count);
    const bushGeo = new THREE.IcosahedronGeometry(1, 0);
    const bushCount = 320;
    const bushes = new THREE.InstancedMesh(bushGeo, createToonMaterial({ color: '#ffffff' }), bushCount);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), c = new THREE.Color();
    const up = new THREE.Vector3(0, 1, 0);
    let gi = 0, bi = 0, tries = 0;
    while ((gi < count || bi < bushCount) && tries < 40000) {
      tries++;
      const x = rand(B.minX + 4, B.maxX - 4), z = rand(B.minZ + 4, B.maxZ - 4);
      if (Math.hypot(x - PLATFORM.x, z - PLATFORM.z) < PLATFORM.radius + 1.5) continue;
      if (Math.hypot(x - ALTAR.x, z - ALTAR.z) < ALTAR.daisRadius + 1) continue;
      const sd = nearestStream(stream, x, z).dist;
      if (sd < STREAM_HALF_WIDTH + 0.5) continue;
      // Grama se adensa perto da água e em manchas.
      const patch = fbm(x * 0.05, z * 0.05 + 30, 2) + (sd < 14 ? 0.35 : 0);
      if (patch < -0.1 && rng() < 0.8) continue;
      if (trees.some((t) => Math.hypot(x - t.x, z - t.z) < t.r * 0.8)) continue;
      const y = heightAt(x, z);
      q.setFromAxisAngle(up, rand(0, Math.PI * 2));
      if (bi < bushCount && rng() < 0.08) {
        const k = rand(0.8, 2.2);
        s.set(k * rand(1, 1.4), k * rand(0.6, 0.9), k * rand(1, 1.4));
        p.set(x, y + s.y * 0.35, z);
        bushes.setMatrixAt(bi, m.compose(p, q, s));
        bushes.setColorAt(bi, c.set(COLORS.bush[Math.floor(rng() * COLORS.bush.length)]));
        bi++;
      } else if (gi < count) {
        const k = rand(0.6, 1.4);
        s.set(k, k * rand(0.7, 1.6), k);
        p.set(x, y - 0.05, z);
        grass.setMatrixAt(gi, m.compose(p, q, s));
        grass.setColorAt(gi, c.set(COLORS.grass[Math.floor(rng() * COLORS.grass.length)]));
        gi++;
      }
    }
    grass.count = gi; bushes.count = bi;
    grass.computeBoundingSphere(); bushes.computeBoundingSphere();
    makeRevealable(grass, { outline: false, castShadow: false });
    grass.raycast = () => {};
    makeRevealable(bushes, { outline: true });
    bushes.children[0].count = bi;
    bushes.raycast = () => {};
    scene.add(reg(grass), reg(bushes));
  }

  // ── Materiais de pedra/ruína compartilhados ──
  const stoneMat = createToonMaterial({ color: COLORS.stone });
  const stoneDarkMat = createToonMaterial({ color: COLORS.stoneDark });

  function addPiece(geo, mat, x, y, z, { rotY = 0, rotX = 0, rotZ = 0, collider = 0, parent = scene, outline = true, occlude = true } = {}) {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rotX, rotY, rotZ);
    makeRevealable(mesh, { outline });
    parent.add(reg(mesh));
    if (occlude) occluders.push(mesh);
    if (collider > 0) {
      const wp = new THREE.Vector3();
      mesh.updateWorldMatrix(true, false);
      mesh.getWorldPosition(wp);
      colliders.push({ x: wp.x, z: wp.z, r: collider });
    }
    return mesh;
  }

  // ── Ruínas espalhadas ──
  {
    let placed = 0, tries = 0;
    while (placed < 18 && tries < 2000) {
      tries++;
      const x = rand(B.minX + 25, B.maxX - 25), z = rand(B.minZ + 25, -40);
      if (Math.hypot(x - ALTAR.x, z - ALTAR.z) < 30) continue;
      if (nearestStream(stream, x, z).dist < 10) continue;
      if (trees.some((t) => Math.hypot(x - t.x, z - t.z) < t.r + 6)) continue;
      if (secretBase.some((sb) => Math.hypot(x - sb.x, z - sb.z) < 14)) continue;
      const y = heightAt(x, z);
      const kind = rng();
      if (kind < 0.5) {
        const h = rand(2, 7.5);
        addPiece(new THREE.CylinderGeometry(0.85, 1.0, h, 10), rng() < 0.5 ? stoneMat : stoneDarkMat, x, y + h / 2 - 0.2, z, { rotY: rand(0, 6), collider: 1.2 });
        addPiece(new THREE.BoxGeometry(2.4, 0.6, 2.4), stoneDarkMat, x, y + 0.1, z, { rotY: rand(0, 6), outline: true });
      } else if (kind < 0.75) {
        const l = rand(3, 6);
        addPiece(new THREE.CylinderGeometry(0.8, 0.8, l, 10), stoneMat, x, y + 0.6, z, { rotZ: Math.PI / 2, rotY: rand(0, 6), collider: 0 });
      } else {
        const w = rand(4, 8), h = rand(2, 4.5);
        const rotY = rand(0, Math.PI);
        addPiece(new THREE.BoxGeometry(w, h, 1.1), stoneDarkMat, x, y + h / 2 - 0.3, z, { rotY });
        for (let k = -w / 2 + 0.8; k <= w / 2 - 0.8; k += 1.4) {
          colliders.push({ x: x + Math.cos(rotY) * k, z: z - Math.sin(rotY) * k, r: 0.9 });
        }
      }
      placed++;
    }
  }

  // ── Segredos ──
  const secrets = [];
  for (const sb of secretBase) {
    const y = heightAt(sb.x, sb.z);
    const group = new THREE.Group();
    group.position.set(sb.x, y, sb.z);
    group.rotation.y = Math.atan2(-sb.dir.x, -sb.dir.y) + Math.PI; // de costas para a plataforma
    scene.add(group);
    const meshes = [];
    const add = (geo, mat, px, py, pz, rx = 0, ry = 0, rz = 0, outline = true) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(px, py, pz);
      m.rotation.set(rx, ry, rz);
      makeRevealable(m, { outline });
      group.add(reg(m));
      meshes.push(m);
      return m;
    };
    let targetY = 1.2, radius = 1.5;
    const wood = createToonMaterial({ color: '#7a3e22' });
    const leather = createToonMaterial({ color: '#3e1f17' });
    const brass = createToonMaterial({ color: COLORS.gold, emissive: '#3a2000' });

    if (sb.id === 'camera') {
      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * Math.PI * 2;
        add(new THREE.CylinderGeometry(0.05, 0.07, 2.0, 6), wood, Math.cos(a) * 0.45, 0.95, Math.sin(a) * 0.45, Math.sin(a) * 0.25, 0, -Math.cos(a) * 0.25);
      }
      add(new THREE.BoxGeometry(0.75, 0.6, 0.55), leather, 0, 2.15, 0);
      add(new THREE.BoxGeometry(0.55, 0.5, 0.5), createToonMaterial({ color: '#5a2c1c' }), 0, 2.15, -0.5);
      add(new THREE.CylinderGeometry(0.2, 0.22, 0.35, 14), brass, 0, 2.15, -0.9, Math.PI / 2);
      add(new THREE.BoxGeometry(0.2, 0.12, 0.2), brass, 0.22, 2.5, 0.05);
      targetY = 2.0; radius = 1.0;
    } else if (sb.id === 'sundial') {
      add(new THREE.CylinderGeometry(1.4, 1.7, 1.0, 10), stoneDarkMat, 0, 0.45, 0);
      add(new THREE.CylinderGeometry(1.5, 1.5, 0.14, 24), createToonMaterial({ color: '#e0b67a' }), 0, 1.0, 0);
      const shape = new THREE.Shape();
      shape.moveTo(0, 0); shape.lineTo(1.1, 0); shape.lineTo(0, 0.95); shape.lineTo(0, 0);
      const gnomon = new THREE.ExtrudeGeometry(shape, { depth: 0.08, bevelEnabled: false });
      add(gnomon, brass, -0.3, 1.07, -0.04, 0, 0, 0);
      add(gnomon, brass, 1.9, 0.2, 0.6, Math.PI / 2, 0.6, 0.4); // pedaço caído
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2;
        add(new THREE.BoxGeometry(0.05, 0.03, 0.3), leather, Math.cos(a) * 1.25, 1.09, Math.sin(a) * 1.25, 0, -a, 0, false);
      }
      targetY = 1.2; radius = 1.7;
    } else if (sb.id === 'deer') {
      const deerMat = createToonMaterial({ color: '#c99a68' });
      add(new THREE.BoxGeometry(3.2, 0.5, 1.6), stoneDarkMat, 0, 0.25, 0);
      add(new THREE.CapsuleGeometry(0.42, 1.3, 4, 8), deerMat, 0, 1.75, 0, 0, 0, Math.PI / 2);
      for (const [lx, lz] of [[-0.6, -0.25], [-0.6, 0.25], [0.6, -0.25], [0.6, 0.25]]) {
        add(new THREE.CylinderGeometry(0.08, 0.1, 1.3, 6), deerMat, lx, 1.0, lz);
      }
      add(new THREE.CylinderGeometry(0.14, 0.2, 1.0, 6), deerMat, -1.05, 1.55, 0, 0, 0, -0.9); // pescoço baixo, bebendo
      add(new THREE.ConeGeometry(0.22, 0.6, 6), deerMat, -1.55, 1.05, 0, 0, 0, 2.3);
      for (const side of [-1, 1]) {
        add(new THREE.CylinderGeometry(0.03, 0.05, 0.9, 5), brass, -1.4, 1.6, side * 0.22, side * 0.4, 0, 0.5);
        add(new THREE.CylinderGeometry(0.025, 0.04, 0.5, 5), brass, -1.55, 1.95, side * 0.42, side * 0.9, 0, 0.2);
      }
      targetY = 1.4; radius = 1.8;
    } else if (sb.id === 'arch') {
      add(new THREE.BoxGeometry(1.1, 4.2, 1.1), stoneMat, -2.6, 2.1, 0);
      add(new THREE.BoxGeometry(1.1, 4.2, 1.1), stoneMat, 2.6, 2.1, 0);
      add(new THREE.TorusGeometry(2.6, 0.55, 6, 18, Math.PI), stoneMat, 0, 4.2, 0);
      const rootMat = createToonMaterial({ color: '#8a3e22' });
      for (let k = 0; k < 5; k++) {
        const sx = rand(-3.2, 3.2);
        const curve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(sx + rand(-1, 1), 7.5, rand(-0.8, 0.8)),
          new THREE.Vector3(sx * 0.8, 5.0, rand(-0.6, 0.6)),
          new THREE.Vector3(sx * 1.1, 2.5, rand(-0.9, 0.9)),
          new THREE.Vector3(sx * 1.3 + rand(-1, 1), -0.2, rand(-1.5, 1.5)),
        ]);
        add(new THREE.TubeGeometry(curve, 20, rand(0.12, 0.25), 6, false), rootMat, 0, 0, 0);
      }
      targetY = 3.0; radius = 3.2;
      colliders.push({ x: sb.x + Math.cos(group.rotation.y) * 2.6, z: sb.z - Math.sin(group.rotation.y) * 2.6, r: 0.9 });
      colliders.push({ x: sb.x - Math.cos(group.rotation.y) * 2.6, z: sb.z + Math.sin(group.rotation.y) * 2.6, r: 0.9 });
    } else if (sb.id === 'nest') {
      add(new THREE.CylinderGeometry(0.95, 1.1, 3.4, 10), stoneMat, 0, 1.6, 0);
      add(new THREE.CylinderGeometry(1.2, 1.05, 0.35, 10), stoneDarkMat, 0, 3.4, 0, 0.08, 0, 0.05);
      add(new THREE.TorusGeometry(0.62, 0.26, 6, 14), createToonMaterial({ color: '#8a5a24' }), 0, 3.75, 0, Math.PI / 2);
      const eggMat = createToonMaterial({ color: COLORS.gold, emissive: '#5a3200' });
      for (let k = 0; k < 3; k++) {
        const egg = add(new THREE.SphereGeometry(0.2, 12, 10), eggMat, Math.cos(k * 2.1) * 0.25, 3.8, Math.sin(k * 2.1) * 0.25, 0.3 * k, 0, 0.2);
        egg.scale.set(1, 1.3, 1);
      }
      targetY = 3.4; radius = 1.3;
    }

    if (!['arch'].includes(sb.id)) colliders.push({ x: sb.x, z: sb.z, r: radius });

    // Oclusor não-árvore.
    const occDist = sb.occluder === 'rock' ? 15 : 9;
    const ox = sb.x - sb.dir.x * occDist, oz = sb.z - sb.dir.y * occDist;
    if (sb.occluder === 'rock') {
      const rockGeo = new THREE.DodecahedronGeometry(1, 1);
      const rock = addPiece(rockGeo, createToonMaterial({ color: COLORS.rock[0] }), ox, heightAt(ox, oz) + 3.0, oz, { rotY: rand(0, 6), collider: 8.5 });
      rock.scale.set(10, 7.5, 9);
      rock.updateMatrixWorld();
    } else if (sb.occluder === 'wall') {
      const rotY = Math.atan2(sb.dir.x, sb.dir.y) + Math.PI / 2;
      const oy = heightAt(ox, oz);
      addPiece(new THREE.BoxGeometry(16, 8, 1.8), stoneDarkMat, ox, oy + 3.6, oz, { rotY: rotY - Math.PI / 2 });
      addPiece(new THREE.BoxGeometry(5, 2.2, 1.9), stoneMat, ox + sb.dir.y * 4, oy + 8.4, oz - sb.dir.x * 4, { rotY: rotY - Math.PI / 2, rotZ: 0.12 });
      for (let k = -7; k <= 7; k += 1.5) colliders.push({ x: ox + sb.dir.y * k, z: oz - sb.dir.x * k, r: 1.1 });
    }

    secrets.push({
      ...sb,
      group,
      meshes,
      target: new THREE.Vector3(sb.x, y + targetY, sb.z),
      radius,
      found: false,
      thumbnail: null,
    });
  }

  // ── Altar no topo da colina ──
  const sockets = [];
  let pillar, pillarLight, pillarAmount = 0, pillarOn = false;
  {
    const ay = ALTAR.top;
    addPiece(new THREE.CylinderGeometry(ALTAR.daisRadius, ALTAR.daisRadius + 0.6, ALTAR.daisHeight + 0.6, 24), stoneMat, ALTAR.x, ay + ALTAR.daisHeight / 2 - 0.3, ALTAR.z, { outline: true });
    addPiece(new THREE.CylinderGeometry(0.9, 1.2, 1.3, 8), stoneDarkMat, ALTAR.x, ay + ALTAR.daisHeight + 0.65, ALTAR.z, { collider: 1.2 });
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * Math.PI * 2 + 0.3;
      const h = rand(3.2, 5.5);
      addPiece(new THREE.BoxGeometry(1.2, h, 0.8), k % 2 ? stoneMat : stoneDarkMat, ALTAR.x + Math.cos(a) * 10, ay + h / 2 - 0.3, ALTAR.z + Math.sin(a) * 10, { rotY: -a, collider: 0.9 });
    }
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2 - Math.PI / 2;
      const mat = createToonMaterial({ color: '#4a3028', emissive: '#000000' });
      const socket = addPiece(new THREE.OctahedronGeometry(0.22, 0), mat, ALTAR.x + Math.cos(a) * 0.65, ay + ALTAR.daisHeight + 1.45, ALTAR.z + Math.sin(a) * 0.65, { outline: true, occlude: false });
      sockets.push(socket);
    }

    // Pilar de luz dourada (sem recorte: visível de qualquer lugar ao ser aceso).
    const pillarMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uTime: photoUniforms.uTime, uAmount: { value: 0 }, uColor: { value: new THREE.Color(COLORS.pillar) } },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `
        varying vec2 vUv; uniform float uTime, uAmount; uniform vec3 uColor;
        void main(){
          float h = vUv.y;
          float band = 0.75 + 0.25 * sin( h * 140.0 - uTime * 3.0 );
          float a = uAmount * ( 1.0 - smoothstep( 0.0, 1.0, h ) ) * band * 0.55;
          gl_FragColor = vec4( uColor * a, a );
        }`,
    });
    pillar = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.8, 520, 24, 1, true), pillarMat);
    pillar.position.set(ALTAR.x, ay + 260, ALTAR.z);
    pillar.visible = false;
    pillar.raycast = () => {};
    pillar.frustumCulled = false;
    scene.add(pillar);
    pillarLight = new THREE.PointLight(COLORS.pillar, 0, 80, 1.2);
    pillarLight.position.set(ALTAR.x, ay + 6, ALTAR.z);
    scene.add(pillarLight);
  }

  function setSocketLit(index) {
    const s = sockets[index];
    if (!s) return;
    s.material.color.set(COLORS.gold);
    s.material.emissive.set('#ff9a2a');
  }

  function lightAltar() { pillarOn = true; pillar.visible = true; }

  updaters.push((dt) => {
    if (!pillarOn) return;
    pillarAmount = Math.min(1, pillarAmount + dt / PILLAR_FADE_TIME);
    pillar.material.uniforms.uAmount.value = pillarAmount;
    pillarLight.intensity = pillarAmount * 600;
  });

  // ── Vagalumes (sempre visíveis no vazio, guiam a curiosidade) ──
  const fireflyFade = { value: 1 };
  let fireflyFading = false;
  function fadeInFireflies() { fireflyFade.value = 0; fireflyFading = true; }
  updaters.push((dt) => {
    if (!fireflyFading) return;
    fireflyFade.value = Math.min(1, fireflyFade.value + dt / FIREFLY_FADE_TIME);
    if (fireflyFade.value >= 1) fireflyFading = false;
  });
  {
    const clusters = [];
    for (const s of secrets) {
      clusters.push({ x: s.x, z: s.z, n: 16, spread: 5, lift: 2.5 });
      // ponto de desvio ao lado do oclusor
      const side = new THREE.Vector2(-s.dir.y, s.dir.x);
      const mid = 0.55;
      clusters.push({ x: s.x * mid + side.x * 24, z: s.z * mid + side.y * 24, n: 10, spread: 6, lift: 2 });
    }
    clusters.push({ x: ALTAR.x, z: ALTAR.z, n: 24, spread: 12, lift: 4 });
    clusters.push({ x: 0, z: -24, n: 12, spread: 8, lift: 1.8 });
    for (let k = 0; k < 6; k++) clusters.push({ x: rand(-140, 140), z: rand(-320, -40), n: 8, spread: 7, lift: 2.5 });

    const total = clusters.reduce((a, c) => a + c.n, 0);
    const pos = new Float32Array(total * 3), phase = new Float32Array(total);
    let o = 0;
    for (const c of clusters) {
      for (let k = 0; k < c.n; k++) {
        const x = c.x + rand(-c.spread, c.spread), z = c.z + rand(-c.spread, c.spread);
        pos.set([x, heightAt(x, z) + c.lift + rand(0, 2.5), z], o * 3);
        phase[o] = rng() * 100;
        o++;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uTime: photoUniforms.uTime, uFade: fireflyFade, uColor: { value: new THREE.Color(COLORS.firefly) }, uSize: { value: FIREFLY_SIZE }, uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) } },
      vertexShader: `
        attribute float aPhase; uniform float uTime, uSize, uPixelRatio; varying float vBlink;
        void main(){
          vec3 p = position;
          p += vec3( sin( uTime * 0.37 + aPhase ) * 1.4, sin( uTime * 0.53 + aPhase * 1.7 ) * 0.7, cos( uTime * 0.29 + aPhase * 0.8 ) * 1.4 );
          vec4 mv = modelViewMatrix * vec4( p, 1.0 );
          gl_Position = projectionMatrix * mv;
          vBlink = smoothstep( -0.2, 0.9, sin( uTime * ( 0.8 + fract( aPhase ) * 1.2 ) + aPhase ) );
          gl_PointSize = clamp( uSize * uPixelRatio / -mv.z, 1.5 * uPixelRatio, 10.0 * uPixelRatio );
        }`,
      fragmentShader: `
        uniform vec3 uColor; uniform float uFade; varying float vBlink;
        void main(){
          float d = length( gl_PointCoord - 0.5 );
          float a = smoothstep( 0.5, 0.0, d ) * ( 0.15 + 0.85 * vBlink ) * uFade;
          gl_FragColor = vec4( uColor * a, a );
        }`,
    });
    const fireflies = new THREE.Points(geo, mat);
    fireflies.frustumCulled = false;
    fireflies.raycast = () => {};
    scene.add(fireflies);
  }

  // ── Visibilidade incremental (otimização: objetos nunca fotografados nem são desenhados) ──
  const _sphere = new THREE.Sphere();
  function updateVisibility(registry) {
    if (registry.count > 0) sky.visible = true;
    for (const obj of revealables) {
      if (obj.visible) continue;
      obj.updateWorldMatrix(true, false);
      const geo = obj.geometry;
      if (obj.isInstancedMesh) {
        if (!obj.boundingSphere) obj.computeBoundingSphere();
        _sphere.copy(obj.boundingSphere).applyMatrix4(obj.matrixWorld);
      } else {
        if (!geo.boundingSphere) geo.computeBoundingSphere();
        _sphere.copy(geo.boundingSphere).applyMatrix4(obj.matrixWorld);
      }
      if (registry.intersectsSphere(_sphere)) obj.visible = true;
    }
  }

  function isOnPlatform(x, z) {
    return Math.hypot(x - PLATFORM.x, z - PLATFORM.z) <= PLATFORM.radius;
  }

  function groundAt(x, z) {
    let g = heightAt(x, z);
    if (isOnPlatform(x, z)) g = Math.max(g, PLATFORM.top);
    if (Math.hypot(x - ALTAR.x, z - ALTAR.z) <= ALTAR.daisRadius) g = Math.max(g, ALTAR.top + ALTAR.daisHeight);
    return g;
  }

  function update(dt, time, camera) {
    sky.position.copy(camera.position);
    for (const fn of updaters) fn(dt, time);
  }

  return {
    scene, sun, sky, trees, secrets, occluders, colliders, revealables,
    heightAt, groundAt, isOnPlatform, waterSurfaceAt, updateVisibility,
    setSocketLit, lightAltar, update, fadeInFireflies,
    get pillarAmount() { return pillarAmount; },
  };
}

// Árvore de reserva caso o .glb não carregue (mesmas proporções do modelo).
function proceduralTreeGeometry() {
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.1, 0.3, 1.0, 12, 4);
  trunk.translate(0, 0.5, 0);
  parts.push(trunk);
  for (let k = 0; k < 5; k++) {
    const cone = new THREE.ConeGeometry(0.55 - k * 0.08, 0.45, 10);
    cone.translate(0, 0.9 + k * 0.22, 0);
    parts.push(cone);
  }
  const merged = new THREE.BufferGeometry();
  const pos = [];
  const idx = [];
  let off = 0;
  for (const p of parts) {
    const g = p;
    const a = g.attributes.position;
    for (let i = 0; i < a.count; i++) pos.push(a.getX(i), a.getY(i), a.getZ(i));
    for (let i = 0; i < g.index.count; i++) idx.push(g.index.getX(i) + off);
    off += a.count;
  }
  merged.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  merged.setIndex(idx);
  return merged;
}
