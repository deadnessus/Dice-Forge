// Monta o index.html (arquivo único, o que vai para o queres.games) a partir de src/:
// src/index-modular.html + styles.css + app.js + amigos.js, com as bibliotecas em vendor/.
// Uso (na raiz do repositório):  node tools/montar-index.mjs
// Edite SEMPRE os arquivos de src/ e rode este script; não edite o index.html à mão.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const ler = (f) => readFileSync(join(raiz, f), 'utf8');
const recuar = (texto, espacos) => texto.replace(/\s+$/, '').split('\n').map((l) => (l ? ' '.repeat(espacos) + l : l)).join('\n');

let html = ler('src/index-modular.html');
const trocar = (de, para) => {
  if (!html.includes(de)) throw new Error(`não achei no index-modular.html: ${de}`);
  html = html.replace(de, () => para);
};

html = html.replaceAll('../vendor/', 'vendor/');
trocar('  <link rel="stylesheet" href="./styles.css" />', `  <style>\n${recuar(ler('src/styles.css'), 4)}\n  </style>`);
trocar('  <script src="./app.js"></script>', `  <script>\n${recuar(ler('src/app.js'), 4)}\n  </script>`);
trocar('  <script src="./amigos.js"></script>', `  <script>\n${recuar(ler('src/amigos.js'), 4)}\n  </script>`);

writeFileSync(join(raiz, 'index.html'), html);
console.log(`index.html montado (${(html.length / 1024).toFixed(0)} KB)`);
