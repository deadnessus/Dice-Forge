# Arquitetura & Guia de Handoff (Forja de Dados 3D)

Este documento descreve a arquitetura interna do projeto para facilitar edições, refatorações ou novas funcionalidades por outra IA ou desenvolvedor.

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

## 3. Pontos Comuns de Evolução
- Adicionar novos temas de materiais em `THEMES` (`src/app.js`).
- Adicionar suporte a expressões de texto (parser `2d20kh1 + 1d4 + 5`).
- Persistir histórico e presets favoritos em `localStorage`.
- Exportar histórico da sessão em CSV/JSON.
