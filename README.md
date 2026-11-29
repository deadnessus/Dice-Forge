# Forja de Dados 3D — Arena RPG & Motor de Probabilidades

Aplicativo web estático (zero build) que combina uma arena 3D interativa de dados poliedrais (`d4`, `d6`, `d8`, `d10`, `d12`, `d20`) em **Three.js**, áudio sintetizado via **Web Audio API** e um motor estatístico exato com gráficos em **Chart.js**.

## Estrutura de Pastas

```text
forja-de-dados-3d/
├── index.html              # Versão completa em arquivo único (pronta para abrir ou hospedar)
├── README.md               # Guia rápido de uso e deploy
├── docs/
│   └── ARCHITECTURE.md     # Documentação técnica para continuidade em outra IA
└── src/
    ├── index-modular.html  # HTML limpo referenciando styles.css e app.js
    ├── styles.css          # Estilos customizados e animações
    └── app.js              # Física 3D, geometria poliedral, áudio e motor estatístico
```

## Como Executar

- **Localmente:** abra `index.html` diretamente no navegador (ou sirva a pasta com `python3 -m http.server 8080`).
- **Hospedagem estática (Cloudflare Pages, GitHub Pages, Vercel, Netlify):** publique a raiz da pasta (`index.html`), sem etapa de build.
