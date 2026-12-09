# Arquitetura & Guia de Handoff (Forja de Dados 3D)

Este documento descreve a arquitetura interna do projeto para facilitar edições, refatorações ou novas funcionalidades por outra IA ou desenvolvedor.

## 0. Onde editar
- **Os fontes são os de `src/`** (`index-modular.html`, `styles.css`, `app.js`, `amigos.js`). O `index.html` da raiz é **gerado**: depois de mudar `src/`, rode `node tools/montar-index.mjs` (junta tudo num arquivo só) e, se usou classe nova do Tailwind, gere o `vendor/tailwind.css` (seção 1). Não edite o `index.html` à mão.
- Para publicar no queres.games: copie `index.html` e `vendor/` para `public/jogar/forja-de-dados-3d/` do repositório `deadnessus/queres-games` (skill `publicar-no-queres-games` de lá).

## 1. Dependências (guardadas em `vendor/`, sem sites externos)
Desde a publicação no queres.games, as bibliotecas ficam dentro do projeto (o site é para crianças e não chama CDNs: CDN externa entrega o IP de quem joga).
- **Tailwind CSS** `3.4.17`: compilado em `vendor/tailwind.css` (só as classes usadas). **Se usar uma classe nova**, gere de novo:
  `npx tailwindcss@3.4.17 -i tools/tailwind-entrada.css -o vendor/tailwind.css --content "index.html,src/**/*.{html,js}" --minify`
- **Three.js** `r128` (`vendor/three.min.js`, do pacote npm `three@0.128.0`)
- **Chart.js** `4.4.1` (`vendor/chart.umd.min.js`)
- **Lucide Icons** `0.460.0` (`vendor/lucide.min.js`)
- **Web Audio API** nativa (sem arquivos `.mp3`/`.wav` externos)
- Licenças em `vendor/LICENSE-*`.

## 2. Módulos em `src/app.js`
1. **State & Constants**: estado reativo central (`pool`, `modifier`, `mode`, `theme`, `cameraIdx`, `soundEnabled`, `dc`, `history`, `empiricalCounts`, acumuladores de Z-Score da sessão).
2. **Web Audio Synthesizer**: `playDiceBounce(intensity, isWood)` gera impacto filtrado em feltro/madeira + clique de resina; `playCritSound(isNat20)` toca acorde triunfante no 20 natural ou acorde grave no 1 natural.
3. **Exact Probability Engine**:
   - `convolvePMF`: convolução discreta exata para somas arbitrárias de dados.
   - `computeDropLowestPMF`: programação dinâmica exata sobre `(soma, mínimo atual)` para regras como `4d6k3`.
   - Vantagem / Desvantagem: cálculo exato via função distribuição acumulada (`F(k)^2 - F(k-1)^2` e complementar).
   - `sampleOnceFromPool`: amostragem Monte Carlo para o botão `Simular +1.000`.
4. **Three.js 3D Engine & Procedural Polyhedra**:
   - `createFaceTexture`: gera texturas `CanvasTexture` marmorizadas com numeração e sublinhado em `6`/`9`.
   - `buildPolyhedronData`: constrói geometrias e UVs planares para `d4` (vértice superior com 3 números nos cantos), `d6`, `d8`, `d10` (trapezoedro pentagonal procedural), `d12` (agrupamento de triângulos coplanares em pentágonos) e `d20`, mapeando o vetor-alvo de cada valor (`targets[val]`).
   - Física de bandeja octogonal com gravidade, restituição no feltro, colisões com paredes e entre dados, e `quaternion.slerp` suave na desaceleração para garantir leitura exata da face sorteada.
5. **Chart.js Visualizer & UI**: histograma de probabilidade exata destacado por `X >= CD` + linha empírica sobreposta, medidor de Z-Score da sessão e histórico de rolagens.

## 3. Mesa dos Amigos (`src/amigos.js` + servidor no queres.games)
Modo de adultos pedido pelo dono (o Pai) em 09/12/2026 para rolar personagens de D&D com os amigos. Para quem não tem a senha, o jogo é igual ao de sempre (só aparece o campinho "senha do grupo" no rodapé).
- **Senha do grupo**: conferida no servidor (`POST /api/forja/senha`); fica no `localStorage` (`fj_senha`) do aparelho e vai no cabeçalho `x-forja-senha` de toda chamada. O hash da senha fica em `functions/_lib/forja.js` do queres.games (ou a variável `FORJA_SENHA` do Cloudflare, se existir). Maiúsculas/minúsculas e espaços nas pontas não importam.
- **Conta da mesa**: nome escrito pelo jogador (2 a 24 letras, números, espaço) + código de 3 caracteres, como no site; separada das contas das crianças. Cookie `fj_sessao` (só em `/api/forja/`).
- **Dados sorteados no servidor**: com a conta, `app.js` pede os valores ao `ForjaDados.rollProvider` (definido no `amigos.js`) e a física 3D só anima o resultado. Sem conta, rola no aparelho, sem registro.
- **Rolar Atributos D&D**: série de 4d6 (ficam os 3 maiores), 7 rolagens com as 6 maiores (padrão) ou 6 rolagens. Durante a série, `state.locked` trava a bancada (só Rolar, arrastar e Espaço funcionam). A série fica guardada no servidor: recarregar a página continua de onde parou; "Recomeçar do zero" deixa a série velha no registro como abandonada.
- **Registro do Grupo**: todos com a senha veem as rolagens e séries de todos (atualiza a cada 20 s).
- Ponte entre os arquivos: `window.ForjaDados` (no fim do `app.js`) com `state`, `recalcAndRender`, `showToast`, `rollProvider` e `onRollFinished`.

## 4. Pontos Comuns de Evolução
- Adicionar novos temas de materiais em `THEMES` (`src/app.js`).
- Adicionar suporte a expressões de texto (parser `2d20kh1 + 1d4 + 5`).
- Persistir histórico e presets favoritos em `localStorage`.
- Exportar histórico da sessão em CSV/JSON.
