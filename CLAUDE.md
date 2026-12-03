# OUT OF FRAME — regras técnicas do projeto

Jogo experimental de exploração 3D em primeira pessoa: o mundo começa invisível no escuro e só
se materializa dentro do volume (frustum 4:3) de cada foto tirada.

## Stack e execução
- **Three.js r170 via ES Modules + importmap do CDN** (jsdelivr) em `index.html`. Addons via `three/addons/...`.
- **Sem build, sem bundler, sem npm no runtime.** Rodar com servidor estático: `npx serve .` (ou `python3 -m http.server`).
- Não introduzir frameworks, TypeScript, transpilers ou dependências locais. Se precisar de lib nova, importar pelo CDN no importmap.
- WebGL2 é obrigatório (o shader usa `texelFetch` em textura float).

## Arquitetura (manter a separação)
| Arquivo | Responsabilidade |
|---|---|
| `index.html` / `style.css` | DOM: tela inicial, visor 4:3, flash, toast, caderno de campo (Tab) |
| `js/main.js` | renderer, cena, câmera, pointer lock, entrada, física/colisão, visor, foto, descoberta, álbum, loop |
| `js/photoShader.js` | `PhotoRegistry`, DataTexture dos frustums, materiais Toon/outline/depth/céu com recorte |
| `js/world.js` | terreno, riacho, luz do pôr do sol, sequoias (`models/sequoia.glb`), vegetação, ruínas, 5 segredos, altar, vagalumes |
| `js/audio.js` | Web Audio procedural: obturador, passos, brisa, acordes |

- **Constantes no topo de cada arquivo** (movimento, alcance de foto, FOV, cores). Nada de números mágicos espalhados.
- `window.OOF` expõe estado para testes automatizados (Playwright); não usar na lógica do jogo.

## Regras obrigatórias
1. **Delta time em toda física e animação.** O loop calcula `dt = min(clock.getDelta(), 0.05)`; tudo que muda no tempo
   (movimento, gravidade, FOV, visor, flash, toasts, pilar de luz, vagalumes, acordes) usa `dt` ou `state.time` (soma de `dt`).
   Suavizações exponenciais: `x += (alvo - x) * (1 - exp(-k * dt))`. Nunca animar "por frame".
2. **Recorte acumulado por foto (união OR, até 64 frustums).**
   - Cada foto grava a matriz `projection * viewInverse` da câmera da foto (aspect 4:3, near 0.1, far `PHOTO_REVEAL_DEPTH`)
     em uma `DataTexture` float (linha = foto; texels 0–3 = colunas da matriz, texel 4 = tempo da foto).
   - Todo material visível do mundo passa por `onBeforeCompile` (helpers em `photoShader.js`) e descarta o fragmento se o
     ponto não está dentro de NENHUM frustum. Isso vale também para o **outline** (casco BackSide) e o **céu** (teste por
     direção, `w = 0`, sem profundidade; abaixo do horizonte o céu é descartado → vazio).
   - **Sombras NÃO são recortadas**: depth material padrão, sem `customDepthMaterial`. Todo objeto que projeta sombra
     (sequoias, rochas, ruínas, segredos) fica sempre no shadow map, então a iluminação do chão é idêntica dentro e fora
     do visor e não muda quando novas fotos são tiradas.
   - **Interior maciço**: materiais de objetos usam `side: DoubleSide` (`shadowSide: BackSide`); no fragment shader,
     `!gl_FrontFacing` pinta a face interna exposta pelo corte com a cor sólida do contorno (`OUTLINE_COLOR`, sem luz).
     Superfícies abertas (terreno, água) usam `solidInterior: false`.
   - Use sempre `createToonMaterial`, `makeRevealable(mesh)` e `createOutlineMaterial` — nunca um material "cru" para
     objetos do mundo. Exceções sem recorte: plataforma inicial, vagalumes e o pilar de luz do altar.
   - O mesmo teste existe na CPU (`registry.containsPoint`) para colisão: o jogador só anda na plataforma ou em chão revelado
     (com tolerância de uma passada `REVEAL_STRIDE`). Troncos colidem mesmo invisíveis.
   - Ao passar de 64 fotos, remove-se a mais antiga que não contém o chão sob o jogador.
   - Linhas da pirâmide de cada foto: fade completo em 1,5 s no shader (`PHOTO_SEAM_DURATION`); desligadas ao capturar miniaturas.
   - Só objetos que não projetam sombra (terreno, água, grama) ficam `visible = false` até a 1ª foto que os intersecta
     (`world.updateVisibility`). Sombras são estáticas: `shadowMap.autoUpdate = false`, renderizadas uma vez no início.
3. **Estética Toon + pôr do sol quente.**
   - `MeshToonMaterial` com gradiente `DataTexture` de 3 tons e `NearestFilter` (`TOON_STEPS`), contorno escuro fino.
   - Paleta quente: terracota, dourado, âmbar, ocre, marrom-avermelhado, coral; céu laranja-dourado → coral → roxo escuro.
   - `DirectionalLight` baixa e quente (`SUN_DIRECTION`), sombras longas `PCFSoftShadowMap`. Fundo/vazio quase preto.
   - Cores são definidas em hex nas constantes (`COLORS`, `TREE_COLORS`) e convertidas por `THREE.Color` (espaço linear).
4. **UI analógica e mínima.** Proibido `backdrop-filter`/blur e cantos arredondados genéricos. Tela limpa com a câmera
   abaixada; visor 4:3 com cantos, terços e dados em monoespaçada; caderno de campo em papel pautado.

## `models/sequoia.glb` (inspecionado)
- Malha **única** (1 primitive, sem sub-malhas), 4 922 vértices / 10 000 triângulos, **sem normais, UV ou material**.
- Y para cima; bbox ≈ 1.01 × 1.955 × 1.06; **pivô no centro** — base das raízes em `y = -0.997`.
  `world.js` translada a geometria para a base ficar em `y = 0` e recalcula normais.
- Perfil: raízes alargadas até r ≈ 0.48 na base; tronco r ≈ 0.15 entre 10 % e 37 % da altura; copa de ~38 % ao topo (r até 0.57).
- Tronco/copa não são separados: a coloração é procedural no shader (variante `'tree'`), pela altura local normalizada,
  raio a partir do eixo e normal. Colisão = círculo de raio `0.27 × escala`.

## Jogo
- Segredos: alvo dentro da moldura, ≤ 22 m (≤ 32 m com zoom, FOV ≤ 40°) e linha de visão livre (raycast contra
  `world.occluders`: troncos, rochas, ruínas, terreno). Nenhum é visível da plataforma (oclusores dedicados).
- Miniaturas: render limpo + recorte da moldura em canvas 2D → `toDataURL('image/jpeg', 0.75)`.
- 5/5 encontrados → pilar de luz dourada no altar do topo da colina.

## Testes
- Smoke test headless: servir a pasta e abrir com Playwright (Chromium com SwiftShader). Conferir console sem erros de
  shader, `window.OOF.world` carregado, e usar `OOF.takePhoto()` com `OOF.state.vfAmount = 1`.
