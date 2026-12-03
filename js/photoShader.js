// photoShader.js — materiais Toon + recorte acumulado por foto (união OR de até 64 frustums).
//
// Cada foto tirada grava a matriz viewProjection da "câmera da foto" (aspect 4:3) numa
// DataTexture compartilhada. Todos os materiais revelaveis fazem, no fragment shader,
// o teste "este ponto do mundo está dentro de ALGUM frustum de foto?" e descartam o
// fragmento caso contrário. Materiais, contornos (outline) e depth (sombras) usam o
// MESMO teste, então o mundo existe apenas onde já foi fotografado.

import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

// ───────────────────────── Constantes ─────────────────────────
export const MAX_PHOTOS = 64;                 // frustums acumulados no shader
export const PHOTO_SEAM_DURATION = 1.5;       // s — linhas da pirâmide de cada foto somem por completo em 1.5 s
export const PHOTO_SEAM_WIDTH = 0.010;        // largura da borda em NDC da foto
export const PHOTO_SEAM_INTENSITY = 2.6;
export const SEAM_COLOR = '#ffe0a3';
export const OUTLINE_COLOR = '#1c0d12';
export const OUTLINE_THICKNESS = 0.0022;      // fração da profundidade em view-space (≈ espessura constante na tela)
export const OUTLINE_MAX_DEPTH = 260.0;       // limita a espessura para objetos muito distantes
export const TOON_STEPS = [62, 150, 255];
export const SKY_HORIZON_CUTOFF = -0.02;      // y da direção abaixo da qual o céu é descartado     // 3 tons chapados (Blender "Shader to RGB")

// Paleta das sequoias (coloração procedural no shader)
export const TREE_COLORS = {
  barkDark:  '#5a2a1c',   // raízes / base em sombra
  barkLight: '#a4502f',   // terracota quente
  barkStreak:'#7a3622',
  leafOlive: '#80742f',   // verde-oliva quente
  leafOrange:'#c3561f',   // laranja-queimado
  leafAmber: '#e9a636',   // âmbar dourado
};

// ───────────────────────── Textura de fotos ─────────────────────────
// Linha i = foto i. Texels 0..3 = colunas da matriz viewProjection, texel 4 = (tempo, 0, 0, 0).
const TEX_W = 5;
const photoData = new Float32Array(TEX_W * MAX_PHOTOS * 4);
const photoTexture = new THREE.DataTexture(photoData, TEX_W, MAX_PHOTOS, THREE.RGBAFormat, THREE.FloatType);
photoTexture.minFilter = THREE.NearestFilter;
photoTexture.magFilter = THREE.NearestFilter;
photoTexture.generateMipmaps = false;
photoTexture.needsUpdate = true;

// Uniforms COMPARTILHADOS por referência entre todos os materiais.
export const photoUniforms = {
  uPhotoTex:      { value: photoTexture },
  uPhotoCount:    { value: 0 },
  uTime:          { value: 0 },
  uSeamActive:    { value: 0 },   // 1 enquanto alguma foto ainda tem borda visível
  uSeamStrength:  { value: 1 },   // 0 ao capturar a miniatura
  uSeamColor:     { value: new THREE.Color(SEAM_COLOR) },
};

// ───────────────────────── Registro CPU das fotos ─────────────────────────
export class PhotoRegistry {
  constructor() {
    this.photos = []; // { matrix: Matrix4, frustum: Frustum, time: number }
  }

  get count() { return this.photos.length; }

  /**
   * Adiciona um frustum. Se já houver 64, remove a foto mais antiga que NÃO contém
   * `protectPoint` (o chão sob o jogador), para nunca "desmaterializar" onde ele está.
   */
  add(viewProjection, time, protectPoint = null) {
    if (this.photos.length >= MAX_PHOTOS) {
      let victim = 0;
      if (protectPoint) {
        const idx = this.photos.findIndex(p => !p.frustum.containsPoint(protectPoint));
        victim = idx >= 0 ? idx : 0;
      }
      this.photos.splice(victim, 1);
    }
    const matrix = viewProjection.clone();
    const frustum = new THREE.Frustum().setFromProjectionMatrix(matrix);
    this.photos.push({ matrix, frustum, time });
    this._upload();
  }

  _upload() {
    photoData.fill(0);
    this.photos.forEach((p, i) => {
      const base = i * TEX_W * 4;
      photoData.set(p.matrix.elements, base); // 16 floats em ordem column-major = 4 texels
      photoData[base + 16] = p.time;
    });
    photoTexture.needsUpdate = true;
    photoUniforms.uPhotoCount.value = this.photos.length;
  }

  containsPoint(p) {
    for (let i = this.photos.length - 1; i >= 0; i--) {
      if (this.photos[i].frustum.containsPoint(p)) return true;
    }
    return false;
  }

  intersectsSphere(s) {
    for (let i = this.photos.length - 1; i >= 0; i--) {
      if (this.photos[i].frustum.intersectsSphere(s)) return true;
    }
    return false;
  }

  /** Atualiza o tempo global e se ainda há bordas animando. */
  tick(time) {
    photoUniforms.uTime.value = time;
    const last = this.photos[this.photos.length - 1];
    photoUniforms.uSeamActive.value = last && time - last.time < PHOTO_SEAM_DURATION ? 1 : 0;
  }
}

// ───────────────────────── GLSL ─────────────────────────
const f = (n) => (Number.isInteger(n) ? n.toFixed(1) : String(n));

export const REVEAL_PARS_GLSL = /* glsl */`
uniform highp sampler2D uPhotoTex;
uniform int uPhotoCount;
uniform float uTime;
uniform float uSeamActive;
uniform float uSeamStrength;
uniform vec3 uSeamColor;

mat4 rvPhotoMatrix( int i ) {
  return mat4(
    texelFetch( uPhotoTex, ivec2( 0, i ), 0 ),
    texelFetch( uPhotoTex, ivec2( 1, i ), 0 ),
    texelFetch( uPhotoTex, ivec2( 2, i ), 0 ),
    texelFetch( uPhotoTex, ivec2( 3, i ), 0 )
  );
}

// p.w = 1 → ponto (testa profundidade near/far). p.w = 0 → direção (céu, sem profundidade).
// Retorna x = revelado (0/1), y = brilho da borda da foto (fade 3 s).
vec2 rvReveal( vec4 p, bool useDepth ) {
  float revealed = 0.0;
  float glow = 0.0;
  for ( int i = 0; i < ${MAX_PHOTOS}; i++ ) {
    if ( i >= uPhotoCount ) break;
    vec4 c = rvPhotoMatrix( i ) * p;
    if ( c.w <= 0.0 ) continue;
    vec3 n = c.xyz / c.w;
    if ( abs( n.x ) > 1.0 || abs( n.y ) > 1.0 ) continue;
    if ( useDepth && abs( n.z ) > 1.0 ) continue;
    revealed = 1.0;
    if ( uSeamActive < 0.5 ) break;
    float age = uTime - texelFetch( uPhotoTex, ivec2( 4, i ), 0 ).x;
    if ( age < ${f(PHOTO_SEAM_DURATION)} ) {
      float edge = 1.0 - max( abs( n.x ), abs( n.y ) );
      float line = 1.0 - smoothstep( 0.0, ${f(PHOTO_SEAM_WIDTH)}, edge );
      float fade = 1.0 - age / ${f(PHOTO_SEAM_DURATION)};
      glow = max( glow, line * fade * fade );
    }
  }
  return vec2( revealed, glow * uSeamStrength * ${f(PHOTO_SEAM_INTENSITY)} );
}

float rvHash( vec3 p ) {
  return fract( sin( dot( p, vec3( 12.9898, 78.233, 37.719 ) ) ) * 43758.5453 );
}
`;

const REVEAL_VERTEX_PARS = /* glsl */`
varying highp vec3 vRevealWorld;
`;

const REVEAL_VERTEX_MAIN = /* glsl */`
  vec4 rvWorldPos = vec4( transformed, 1.0 );
  #ifdef USE_BATCHING
    rvWorldPos = batchingMatrix * rvWorldPos;
  #endif
  #ifdef USE_INSTANCING
    rvWorldPos = instanceMatrix * rvWorldPos;
  #endif
  rvWorldPos = modelMatrix * rvWorldPos;
  vRevealWorld = rvWorldPos.xyz;
`;

const REVEAL_FRAGMENT_PARS = /* glsl */`
varying highp vec3 vRevealWorld;
${REVEAL_PARS_GLSL}
`;

const REVEAL_FRAGMENT_DISCARD = /* glsl */`
  vec2 rvState = rvReveal( vec4( vRevealWorld, 1.0 ), true );
  if ( rvState.x < 0.5 ) discard;
`;

function injectRevealCommon(shader) {
  Object.assign(shader.uniforms, photoUniforms);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${REVEAL_VERTEX_PARS}`)
    .replace('#include <project_vertex>', `#include <project_vertex>\n${REVEAL_VERTEX_MAIN}`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${REVEAL_FRAGMENT_PARS}`)
    .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${REVEAL_FRAGMENT_DISCARD}`);
}

// ───────────────────────── Gradiente Toon (3 tons) ─────────────────────────
let _gradientMap = null;
export function getToonGradient() {
  if (_gradientMap) return _gradientMap;
  const data = new Uint8Array(TOON_STEPS);
  _gradientMap = new THREE.DataTexture(data, TOON_STEPS.length, 1, THREE.RedFormat);
  _gradientMap.minFilter = THREE.NearestFilter;
  _gradientMap.magFilter = THREE.NearestFilter;
  _gradientMap.generateMipmaps = false;
  _gradientMap.needsUpdate = true;
  return _gradientMap;
}

// ───────────────────────── Materiais ─────────────────────────
/**
 * MeshToonMaterial com recorte por foto.
 * @param {object} opts
 *   color, variant: null | 'tree' | 'water', treeHeight (para 'tree'), reveal (default true),
 *   solidInterior (default true): DoubleSide + face interna pintada com a cor sólida do contorno,
 *   para objetos cortados pelo recorte parecerem maciços. Use false em superfícies abertas (terreno, água).
 *   vertexColors, side, emissive
 */
export function createToonMaterial(opts = {}) {
  const {
    color = '#c08040',
    variant = null,
    reveal = true,
    treeHeight = 1.0,
    waterHighlight = '#ffcf8a',
    solidInterior = true,
    ...rest
  } = opts;

  const interior = reveal && solidInterior;
  const mat = new THREE.MeshToonMaterial({
    color,
    gradientMap: getToonGradient(),
    ...(interior ? { side: THREE.DoubleSide, shadowSide: THREE.BackSide } : {}),
    ...rest,
  });

  if (!reveal) return mat;

  const extraUniforms = {};
  if (variant === 'tree') {
    extraUniforms.uTreeHeight = { value: treeHeight };
    for (const [k, v] of Object.entries(TREE_COLORS)) {
      extraUniforms['u' + k[0].toUpperCase() + k.slice(1)] = { value: new THREE.Color(v) };
    }
  } else if (variant === 'water') {
    extraUniforms.uWaterHi = { value: new THREE.Color(waterHighlight) };
  }

  if (interior) extraUniforms.uInteriorColor = { value: new THREE.Color(OUTLINE_COLOR) };

  const key = `reveal-toon-${variant || 'base'}-${interior ? 'solid' : 'open'}`; // mesmo código GLSL → mesmo programa
  mat.customProgramCacheKey = () => key;
  mat.userData.extraUniforms = extraUniforms;

  mat.onBeforeCompile = (shader) => {
    injectRevealCommon(shader);
    Object.assign(shader.uniforms, extraUniforms);

    if (variant === 'tree') {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vTreeLocal;\nvarying vec3 vTreeNormal;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>\nvTreeLocal = position;\nvTreeNormal = normal;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
varying vec3 vTreeLocal;
varying vec3 vTreeNormal;
uniform float uTreeHeight;
uniform vec3 uBarkDark, uBarkLight, uBarkStreak, uLeafOlive, uLeafOrange, uLeafAmber;`)
        .replace(REVEAL_FRAGMENT_DISCARD, `${REVEAL_FRAGMENT_DISCARD}
  {
    float th = clamp( vTreeLocal.y / uTreeHeight, 0.0, 1.0 );
    float tr = length( vTreeLocal.xz );
    float ang = atan( vTreeLocal.z, vTreeLocal.x );
    vec3 q = vTreeLocal * 26.0;
    float tn = 0.5 + 0.5 * sin( q.x + sin( q.y * 0.9 ) * 2.0 ) * sin( q.z * 1.1 + q.y * 0.7 + sin( q.x * 0.8 ) );
    // Limite tronco/copa suave (sem blocos): a copa começa em ~38% da altura do modelo.
    float canopyStart = 0.385 + 0.025 * sin( ang * 3.0 + th * 9.0 );
    float trunk = ( th < canopyStart || tr < 0.118 ) ? 1.0 : 0.0;
    // Casca: terracota, mais escura nas raízes, estrias verticais.
    float streak = step( 0.62, fract( ang * 4.77 + sin( th * 40.0 ) * 0.08 ) );
    vec3 bark = mix( uBarkDark, uBarkLight, smoothstep( 0.0, 0.22, th ) );
    bark = mix( bark, uBarkStreak, streak * 0.75 );
    // Folhagem: oliva quente embaixo → laranja-queimado → âmbar dourado no topo / faces ao céu.
    float ft = smoothstep( canopyStart, 1.0, th );
    vec3 leaf = mix( uLeafOlive, uLeafOrange, smoothstep( 0.0, 0.4, ft + ( tn - 0.5 ) * 0.5 + vTreeNormal.y * 0.15 ) );
    leaf = mix( leaf, uLeafAmber, smoothstep( 0.45, 0.85, ft * 0.6 + vTreeNormal.y * 0.4 + ( tn - 0.5 ) * 0.4 ) );
    diffuseColor.rgb = mix( leaf, bark, trunk );
  }`);
    } else if (variant === 'water') {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nuniform vec3 uWaterHi;`)
        .replace(REVEAL_FRAGMENT_DISCARD, `${REVEAL_FRAGMENT_DISCARD}
  {
    vec2 wp = vRevealWorld.xz;
    float s = sin( wp.x * 0.35 + wp.y * 0.21 + uTime * 1.3 ) * sin( wp.y * 0.47 - wp.x * 0.13 - uTime * 0.9 );
    diffuseColor.rgb = mix( diffuseColor.rgb, uWaterHi, step( 0.72, s ) * 0.85 );
  }`);
    }

    if (interior) {
      // Face interna exposta pelo corte: cor sólida do contorno, sem iluminação (só neblina).
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nuniform vec3 uInteriorColor;`)
        .replace(REVEAL_FRAGMENT_DISCARD, `${REVEAL_FRAGMENT_DISCARD}
  if ( !gl_FrontFacing ) {
    vec3 rvInterior = uInteriorColor;
    #ifdef USE_FOG
      rvInterior = mix( rvInterior, fogColor, smoothstep( fogNear, fogFar, vFogDepth ) );
    #endif
    gl_FragColor = linearToOutputTexel( vec4( rvInterior, 1.0 ) );
    return;
  }`);
    }

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>\n  totalEmissiveRadiance += uSeamColor * rvState.y;`
    );
  };

  return mat;
}

/** Contorno escuro (casco invertido BackSide) que respeita o mesmo recorte. */
export function createOutlineMaterial(thickness = OUTLINE_THICKNESS) {
  const mat = new THREE.MeshBasicMaterial({ color: OUTLINE_COLOR, side: THREE.BackSide });
  const uniforms = { uOutlineThickness: { value: thickness } };
  mat.customProgramCacheKey = () => 'reveal-outline';
  mat.onBeforeCompile = (shader) => {
    injectRevealCommon(shader);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uOutlineThickness;`)
      .replace(REVEAL_VERTEX_MAIN, `${REVEAL_VERTEX_MAIN}
  vec3 olN = normal;
  #ifdef USE_INSTANCING
    olN = mat3( instanceMatrix ) * olN;
  #endif
  vec3 olViewN = normalize( normalMatrix * olN );
  mvPosition.xyz += olViewN * uOutlineThickness * clamp( -mvPosition.z, 1.0, ${f(OUTLINE_MAX_DEPTH)} );
  gl_Position = projectionMatrix * mvPosition;`);
  };
  return mat;
}

/** Geometria com normais suavizadas para o casco de contorno (evita rachaduras em faces chapadas). */
const _outlineGeoCache = new WeakMap();
export function getOutlineGeometry(geometry) {
  if (_outlineGeoCache.has(geometry)) return _outlineGeoCache.get(geometry);
  let g = geometry.clone();
  for (const name of Object.keys(g.attributes)) if (name !== 'position') g.deleteAttribute(name);
  g = mergeVertices(g, 1e-4);
  g.computeVertexNormals();
  _outlineGeoCache.set(geometry, g);
  return g;
}

/**
 * Prepara um Mesh/InstancedMesh revelável: sombras + contorno opcional.
 * As sombras usam o depth material padrão (SEM recorte): todo objeto projeta sombra o tempo
 * todo, então a iluminação do chão revelado é idêntica dentro e fora do visor e não muda a cada foto.
 * Retorna o mesh de contorno (ou null).
 */
export function makeRevealable(mesh, { outline = true, outlineThickness, castShadow = true, receiveShadow = true } = {}) {
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  if (!outline) return null;

  const olGeo = getOutlineGeometry(mesh.geometry);
  const olMat = createOutlineMaterial(outlineThickness);
  let ol;
  if (mesh.isInstancedMesh) {
    ol = new THREE.InstancedMesh(olGeo, olMat, mesh.count);
    ol.instanceMatrix = mesh.instanceMatrix; // compartilha transformações
    ol.frustumCulled = false;
  } else {
    ol = new THREE.Mesh(olGeo, olMat);
  }
  ol.castShadow = false;
  ol.receiveShadow = false;
  ol.raycast = () => {};       // contorno nunca bloqueia raycasts
  ol.userData.isOutline = true;
  mesh.add(ol);                // herda transformação do pai
  if (mesh.isInstancedMesh) {  // instâncias já são em espaço do pai: zera a transformação herdada
    ol.matrixAutoUpdate = false;
    ol.matrix.identity();
  }
  return ol;
}

/** Material do céu de pôr do sol: degradê + sol, visível só dentro das fotos (teste por direção). */
export function createSkyMaterial({ horizon, mid, upper, top, sunColor, sunDirection }) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      ...photoUniforms,
      uHorizon: { value: new THREE.Color(horizon) },
      uMid:     { value: new THREE.Color(mid) },
      uUpper:   { value: new THREE.Color(upper) },
      uTop:     { value: new THREE.Color(top) },
      uSunColor:{ value: new THREE.Color(sunColor) },
      uSunDir:  { value: sunDirection.clone().normalize() },
    },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = normalize( position );
        vec4 p = modelViewMatrix * vec4( position, 1.0 );
        gl_Position = projectionMatrix * p;
        gl_Position.z = gl_Position.w; // sempre no fundo
      }`,
    fragmentShader: /* glsl */`
      ${REVEAL_PARS_GLSL}
      varying vec3 vDir;
      uniform vec3 uHorizon, uMid, uUpper, uTop, uSunColor, uSunDir;
      void main() {
        vec3 d = normalize( vDir );
        vec2 rv = rvReveal( vec4( d, 0.0 ), false );
        if ( rv.x < 0.5 ) discard;
        float h = d.y;
        // Faixas levemente "posterizadas" para casar com o Toon.
        float t = clamp( h, -0.2, 1.0 );
        vec3 col = mix( uHorizon, uMid, smoothstep( 0.0, 0.16, t ) );
        col = mix( col, uUpper, smoothstep( 0.12, 0.42, t ) );
        col = mix( col, uTop, smoothstep( 0.38, 0.95, t ) );
        // Abaixo do horizonte não há céu: é o vazio (evita um "chão" falso e chapado fora do visor).
        if ( h < ${f(SKY_HORIZON_CUTOFF)} ) discard;
        float sd = dot( d, uSunDir );
        col = mix( col, uSunColor, smoothstep( 0.9975, 0.9985, sd ) );          // disco do sol
        col += uSunColor * 0.35 * smoothstep( 0.93, 1.0, sd );                 // halo
        col += uSeamColor * rv.y;
        gl_FragColor = vec4( col, 1.0 );
        #include <colorspace_fragment>
      }`,
  });
}
