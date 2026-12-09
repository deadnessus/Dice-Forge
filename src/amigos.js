// ============================================================
// MESA DOS AMIGOS — modo de adultos, escondido atrás da senha do grupo
// ============================================================
// - A senha do grupo é conferida no servidor (/api/forja/senha, no queres.games) e fica guardada só
//   neste navegador (localStorage "fj_senha"). "desligar" apaga.
// - Conta da mesa: o jogador escreve o próprio nome e recebe um código de 3 caracteres
//   (é separada das contas das crianças do queres.games).
// - Com a conta, os dados são sorteados no servidor e toda rolagem vai para o Registro do Grupo,
//   que todos com a senha veem.
// - "Rolar Atributos D&D": 4d6, ficam os 3 maiores; 7 rolagens, ficam as 6 maiores (ou 6 rolagens, ficam todas).
//   Durante a série a bancada trava: só o botão Rolar funciona (e arrastar na mesa / Espaço, que também rolam).
// Fora do queres.games (arquivo aberto direto), o campo de senha só responde que não deu para conferir.
(() => {
  'use strict';

  const F = window.ForjaDados;
  if (!F) return;
  const $ = (id) => document.getElementById(id);
  const CHAVE_SENHA = 'fj_senha';
  const ATUALIZAR_MS = 20000;
  const NOMES_REGRA = { normal: '', adv: 'Vantagem', dis: 'Desvantagem', dropLow: 'Descarta o menor' };

  const m = {
    senha: '',
    ativo: false,
    jogador: null,      // { nome }
    serie: null,        // série de atributos aberta/completa mostrada no painel
    emAtributos: false, // bancada travada
    salvo: null,        // bancada antes da série
    regra: '7m6',
    registro: null,
    timer: null,
    recomecarArmado: 0,
  };

  // ---------- utilidades ----------
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const mostrar = (id, sim) => $(id).classList.toggle('hidden', !sim);
  const ler = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
  const gravar = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { /* sem armazenamento */ } };
  const icones = () => { if (window.lucide) window.lucide.createIcons(); };

  function msg(texto) {
    $('fj-msg').textContent = texto || '';
    mostrar('fj-msg', !!texto);
  }

  function quando(seg) {
    const d = new Date(seg * 1000);
    const hoje = new Date();
    const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    return d.toDateString() === hoje.toDateString() ? hora : `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${hora}`;
  }

  async function api(rota, corpo, senha = m.senha) {
    const resp = await fetch(`/api/forja/${rota}`, {
      method: corpo ? 'POST' : 'GET',
      credentials: 'same-origin',
      headers: corpo ? { 'content-type': 'application/json', 'x-forja-senha': senha } : { 'x-forja-senha': senha },
      body: corpo ? JSON.stringify(corpo) : undefined,
    });
    const dados = await resp.json().catch(() => ({}));
    if (resp.status === 401 && dados.erro === 'senha') {
      desligar();
      throw Object.assign(new Error('A senha do grupo mudou. Digite de novo.'), { status: 401 });
    }
    if (!resp.ok) throw Object.assign(new Error(dados.erro || 'não deu certo agora'), { status: resp.status });
    return dados;
  }

  // ---------- senha do grupo ----------
  async function ligar(senha, silencioso) {
    $('fj-senha-msg').textContent = silencioso ? '' : 'conferindo…';
    try {
      await api('senha', { senha }, senha);
    } catch (e) {
      if (silencioso) { if (e.status === 401) gravar(CHAVE_SENHA, ''); return; }
      $('fj-senha-msg').textContent = e.status === 401 ? 'senha errada' : 'não deu para conferir agora';
      return;
    }
    m.senha = senha;
    m.ativo = true;
    gravar(CHAVE_SENHA, senha);
    $('fj-senha').value = '';
    $('fj-senha-msg').textContent = '';
    mostrar('fj-senha-form', false);
    mostrar('fj-grupo-on', true);
    mostrar('fj-mesa', true);
    mostrar('fj-registro', true);
    await carregarConta();
    await atualizarRegistro();
    clearInterval(m.timer);
    m.timer = setInterval(() => { if (!document.hidden) atualizarRegistro(); }, ATUALIZAR_MS);
    if (!silencioso) $('fj-mesa').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function desligar() {
    if (m.emAtributos) sairDosAtributos();
    m.ativo = false;
    m.senha = '';
    m.jogador = null;
    m.serie = null;
    gravar(CHAVE_SENHA, '');
    clearInterval(m.timer);
    mostrar('fj-mesa', false);
    mostrar('fj-registro', false);
    mostrar('fj-grupo-on', false);
    mostrar('fj-senha-form', true);
  }

  // ---------- conta ----------
  async function carregarConta() {
    msg('');
    try {
      const r = await api('me');
      m.jogador = r.jogador;
      m.serie = r.serie;
    } catch (e) {
      msg(e.message);
    }
    desenharConta();
  }

  function desenharConta() {
    const logado = !!m.jogador;
    mostrar('fj-quem', logado);
    mostrar('fj-login', !logado && $('fj-codigo-box').classList.contains('hidden'));
    mostrar('fj-logado', logado);
    if (logado) $('fj-nome').textContent = m.jogador.nome;
    desenharBotaoAtributos();
    desenharSerie();
  }

  function aba(qual) {
    const criar = qual === 'criar';
    mostrar('fj-form-criar', criar);
    mostrar('fj-form-entrar', !criar);
    $('fj-aba-criar').className = `fj-aba py-1.5 rounded-lg ${criar ? 'bg-violet-500 text-white' : 'text-slate-400 hover:text-slate-100'}`;
    $('fj-aba-entrar').className = `fj-aba py-1.5 rounded-lg ${!criar ? 'bg-violet-500 text-white' : 'text-slate-400 hover:text-slate-100'}`;
    msg('');
  }

  async function criarConta(ev) {
    ev.preventDefault();
    const nome = $('fj-criar-nome').value.trim();
    if (nome.length < 2) { msg('Escreva seu nome (2 letras ou mais).'); return; }
    msg('');
    try {
      const r = await api('conta/criar', { nome });
      m.jogador = { nome: r.nome };
      m.serie = null;
      $('fj-codigo').textContent = r.codigo;
      mostrar('fj-codigo-box', true);
      $('fj-criar-nome').value = '';
    } catch (e) {
      msg(e.message);
    }
    desenharConta();
  }

  async function entrar(ev) {
    ev.preventDefault();
    const nome = $('fj-entrar-nome').value.trim();
    const codigo = $('fj-entrar-codigo').value.trim();
    if (nome.length < 2 || codigo.length !== 3) { msg('Escreva seu nome e o código de 3 letras.'); return; }
    msg('');
    try {
      await api('conta/entrar', { nome, codigo });
      $('fj-entrar-codigo').value = '';
      await carregarConta();
    } catch (e) {
      msg(e.message);
    }
  }

  async function sairDaConta() {
    if (m.emAtributos) sairDosAtributos();
    try { await api('conta/sair', {}); } catch { /* sai mesmo assim */ }
    m.jogador = null;
    m.serie = null;
    mostrar('fj-codigo-box', false);
    desenharConta();
  }

  // ---------- rolar pelo servidor ----------
  F.rollProvider = (pedido) => {
    if (!m.ativo || !m.jogador) return null; // sem conta: rola aqui mesmo, sem registro
    if (F.state.rolling) {
      F.showToast('Espere os dados pararem.');
      return Promise.resolve(null);
    }
    if (m.emAtributos) {
      if (!m.serie || m.serie.estado !== 'aberta') return Promise.resolve(null);
      return api('rolar', { tipo: 'atributo', serie: m.serie.id })
        .then((r) => ({ a: r.a, serie: r.serie, label: `atributo ${r.serie.feitas} de ${r.serie.de}` }))
        .catch((e) => { F.showToast(e.message); return null; });
    }
    return api('rolar', { tipo: 'livre', dados: pedido.dice, regra: pedido.mode, mod: pedido.modifier })
      .then((r) => ({ a: r.a, b: r.b, label: 'no registro' }))
      .catch((e) => { F.showToast(e.message); return null; });
  };

  F.onRollFinished = ({ given }) => {
    if (!given) return;
    if (given.serie) {
      m.serie = given.serie;
      desenharSerie();
      desenharBotaoAtributos();
      if (m.serie.estado === 'completa') {
        travar(false);
        F.showToast('Série completa! Veja seus atributos.');
      }
    }
    atualizarRegistro();
  };

  // ---------- Rolar Atributos D&D ----------
  function desenharBotaoAtributos() {
    const s = m.serie;
    const andando = s && s.estado === 'aberta' && s.feitas > 0;
    $('fj-atributos-rotulo').textContent = andando ? `CONTINUAR ATRIBUTOS (${s.feitas} de ${s.de})` : 'ROLAR ATRIBUTOS D&D';
    $('fj-atributos-sub').textContent = m.regra === '6'
      ? '4d6, ficam os 3 maiores · 6 rolagens, ficam todas'
      : '4d6, ficam os 3 maiores · 7 rolagens, ficam as 6 maiores';
    const rolar = document.querySelector('#btn-roll span');
    if (rolar) rolar.textContent = m.emAtributos && s && s.estado === 'aberta' ? `ROLAR 4d6 (${s.feitas + 1} de ${s.de})` : 'ROLAR DADOS';
  }

  function travar(sim) {
    const s = F.state;
    if (sim && !m.emAtributos) {
      m.salvo = { pool: { ...s.pool }, mode: s.mode, modifier: s.modifier, dc: s.dc };
      for (const lados of F.DIE_TYPES) s.pool[lados] = 0;
      s.pool[6] = 4;
      s.mode = 'dropLow';
      s.modifier = 0;
      s.dc = 13;
      m.emAtributos = true;
    } else if (!sim && m.emAtributos) {
      if (m.salvo) {
        Object.assign(s.pool, m.salvo.pool);
        s.mode = m.salvo.mode;
        s.modifier = m.salvo.modifier;
        s.dc = m.salvo.dc;
      }
      m.emAtributos = false;
    } else {
      return;
    }
    s.locked = sim;
    // trava (visualmente) tudo o que muda os dados; o botão Rolar continua livre
    const bancada = $('dice-selector').closest('.glass-panel');
    const presets = document.querySelector('.preset-btn').parentElement;
    [bancada, presets, $('btn-sim-1000')].forEach((el) => el && el.classList.toggle('fj-travado', sim));
    F.recalcAndRender(true, true);
    desenharBotaoAtributos();
  }

  async function comecarAtributos() {
    msg('');
    try {
      const r = await api('serie/nova', { regra: m.regra });
      m.serie = r.serie;
      if (r.serie.regra) m.regra = r.serie.regra;
      if (r.continuando) F.showToast(`Continuando sua série: ${r.serie.feitas} de ${r.serie.de}.`);
    } catch (e) {
      msg(e.message);
      return;
    }
    travar(true);
    desenharSerie();
    desenharBotaoAtributos();
    $('arena-container').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function sairDosAtributos() {
    travar(false);
    if (m.serie && m.serie.estado !== 'aberta') m.serie = null;
    desenharSerie();
    desenharBotaoAtributos();
  }

  async function escolherRegra(regra) {
    if (!m.serie || m.serie.feitas > 0) return;
    m.regra = regra;
    try {
      const r = await api('serie/nova', { regra });
      m.serie = r.serie;
    } catch (e) {
      msg(e.message);
    }
    desenharSerie();
    desenharBotaoAtributos();
  }

  async function recomecar() {
    const agora = Date.now();
    if (agora - m.recomecarArmado > 4000) {
      m.recomecarArmado = agora;
      $('fj-recomecar').textContent = 'Toque de novo para recomeçar (a série atual fica no registro como abandonada)';
      setTimeout(() => { if (Date.now() - m.recomecarArmado >= 4000) $('fj-recomecar').textContent = 'Recomeçar do zero'; }, 4100);
      return;
    }
    m.recomecarArmado = 0;
    $('fj-recomecar').textContent = 'Recomeçar do zero';
    try {
      const r = await api('serie/nova', { regra: m.regra, abandonar: true });
      m.serie = r.serie;
    } catch (e) {
      msg(e.message);
      return;
    }
    travar(true);
    desenharSerie();
    desenharBotaoAtributos();
    atualizarRegistro();
  }

  function dadosHtml(r) {
    return r.a.map((v, i) => (i === r.caiu
      ? `<span class="text-slate-500" title="descartado">(${v})</span>`
      : `<span class="text-amber-100">${v}</span>`)).join(' ');
  }

  function desenharSerie() {
    const s = m.serie;
    const visivel = !!s && (m.emAtributos || s.estado === 'completa');
    mostrar('fj-serie', visivel);
    if (!visivel) return;

    mostrar('fj-regras', s.estado === 'aberta' && s.feitas === 0);
    document.querySelectorAll('.fj-regra').forEach((b) => {
      const ativa = b.getAttribute('data-regra') === s.regra;
      b.className = `fj-regra py-1.5 px-2 rounded-lg ${ativa ? 'bg-amber-400 text-slate-950' : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/80'}`;
    });

    const status = $('fj-serie-status');
    if (s.estado === 'completa') status.textContent = 'Série completa!';
    else status.textContent = `Rolagem ${s.feitas + 1} de ${s.de}: aperte ROLAR 4d6 (ou arraste na mesa). Os outros dados ficam travados.`;

    const fora = s.resultado ? s.resultado.fora : null;
    const slots = [];
    for (let i = 0; i < s.de; i++) {
      const r = s.rolagens[i];
      const descartada = fora === i;
      slots.push(r
        ? `<div class="rounded-lg border ${descartada ? 'border-slate-700 bg-slate-900/60' : 'border-amber-400/40 bg-amber-500/10'} px-2 py-1.5 flex items-center justify-between gap-2">
             <span class="text-[11px] font-mono">${dadosHtml(r)}</span>
             <span class="font-mono font-bold ${descartada ? 'text-slate-500 line-through' : 'text-amber-300'}">${r.total}</span>
           </div>`
        : `<div class="rounded-lg border border-dashed border-slate-700 px-2 py-1.5 text-[11px] text-slate-500 text-center">${i + 1}ª rolagem</div>`);
    }
    $('fj-slots').innerHTML = slots.join('');

    const completa = s.estado === 'completa' && s.resultado;
    mostrar('fj-resultado', !!completa);
    if (completa) {
      $('fj-atributos-finais').innerHTML = s.resultado.atributos
        .map((v) => `<span class="font-display text-2xl font-bold text-amber-200 bg-slate-900 border border-amber-400/40 rounded-xl px-3 py-1">${v}</span>`)
        .join('');
    }
    mostrar('fj-recomecar', s.estado === 'aberta' && s.feitas > 0);
    $('fj-pausar').textContent = s.estado === 'completa' ? 'Fechar' : 'Pausar e liberar a bancada';
  }

  // ---------- Registro do Grupo ----------
  async function atualizarRegistro() {
    if (!m.ativo) return;
    try {
      m.registro = await api('registro');
    } catch (e) {
      if (!m.registro) $('fj-lista').innerHTML = `<p class="text-xs text-rose-300 py-4 text-center">${esc(e.message)}</p>`;
      return;
    }
    desenharRegistro();
  }

  function desenharRegistro() {
    const reg = m.registro;
    if (!reg) return;
    const filtro = $('fj-filtro');
    const escolhido = filtro.value;
    const nomes = [...new Set([...reg.rolagens.map((r) => r.nome), ...reg.series.map((s) => s.nome)])].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    filtro.innerHTML = `<option value="">Todos</option>${nomes.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('')}`;
    filtro.value = nomes.includes(escolhido) ? escolhido : '';

    const itens = [
      ...reg.rolagens.map((r) => ({ t: r.quando, k: 'r', r })),
      ...reg.series.map((s) => ({ t: s.atualizada_em, k: 's', s })),
    ].filter((x) => !filtro.value || (x.r || x.s).nome === filtro.value)
      .sort((x, y) => y.t - x.t);

    if (!itens.length) {
      $('fj-lista').innerHTML = '<p class="text-xs text-slate-500 italic py-4 text-center">Nenhuma rolagem registrada ainda.</p>';
      return;
    }
    $('fj-lista').innerHTML = itens.map((x) => (x.k === 'r' ? itemRolagem(x.r) : itemSerie(x.s))).join('');
  }

  function itemRolagem(r) {
    let detalhe = `[${dadosHtml(r)}]`;
    if (r.b) {
      const sa = r.a.reduce((p, q) => p + q, 0);
      const sb = r.b.reduce((p, q) => p + q, 0);
      detalhe = r.ficaA ? `[${r.a.join(' + ')}] vs <span class="line-through text-slate-500">[${sb}]</span>` : `[${r.b.join(' + ')}] vs <span class="line-through text-slate-500">[${sa}]</span>`;
    }
    const regra = NOMES_REGRA[r.regra] ? ` · ${NOMES_REGRA[r.regra]}` : '';
    const d20 = r.l && r.l.length === 1 && r.l[0] === 20 ? (r.b ? (r.ficaA ? r.a[0] : r.b[0]) : r.a[0]) : 0;
    const cor = d20 === 20 ? 'bg-amber-400 text-slate-950' : d20 === 1 ? 'bg-rose-500 text-white' : 'bg-slate-800 text-slate-100 border border-slate-700';
    return `
      <div class="flex items-center justify-between gap-2 bg-slate-950/60 border border-slate-800/80 rounded-xl px-3 py-2">
        <div class="min-w-0">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="text-xs font-semibold text-violet-200">${esc(r.nome)}</span>
            <span class="text-xs font-mono text-amber-200">${esc(r.formula)}${regra}</span>
            <span class="text-[10px] text-slate-500">${quando(r.quando)}</span>
          </div>
          <p class="text-[11px] font-mono text-slate-400 truncate">${detalhe}</p>
        </div>
        <span class="shrink-0 font-mono text-sm font-bold px-2.5 py-1 rounded-lg ${cor}">${r.total}</span>
      </div>`;
  }

  function itemSerie(s) {
    const estado = s.estado === 'completa'
      ? '<span class="text-emerald-300">completa</span>'
      : s.estado === 'abandonada'
        ? `<span class="text-rose-300">abandonada em ${s.feitas} de ${s.de}</span>`
        : `<span class="text-sky-300">em andamento, ${s.feitas} de ${s.de}</span>`;
    const fora = s.resultado ? s.resultado.fora : null;
    const somas = s.rolagens.map((r, i) => `<span class="${fora === i ? 'line-through text-slate-500' : 'text-amber-200'}" title="${r.a.join(' ')}">${r.total}</span>`).join(' · ');
    const finais = s.resultado
      ? `<div class="flex flex-wrap gap-1 mt-1">${s.resultado.atributos.map((v) => `<span class="font-mono text-xs font-bold text-slate-950 bg-amber-300 rounded px-1.5">${v}</span>`).join('')}</div>`
      : '';
    return `
      <div class="bg-violet-950/30 border border-violet-400/25 rounded-xl px-3 py-2">
        <div class="flex items-center gap-2 flex-wrap">
          <span class="text-xs font-semibold text-violet-200">${esc(s.nome)}</span>
          <span class="text-xs font-semibold text-amber-200">Atributos D&amp;D</span>
          <span class="text-[10px] text-slate-400">${s.regra === '6' ? '6 rolagens' : '7 rolagens, ficam 6'} · ${estado}</span>
          <span class="text-[10px] text-slate-500">${quando(s.atualizada_em)}</span>
        </div>
        <p class="text-[11px] font-mono text-slate-400 mt-0.5">${somas}</p>
        ${finais}
      </div>`;
  }

  // ---------- ligações ----------
  function ligarEventos() {
    $('fj-senha-form').addEventListener('submit', (ev) => {
      ev.preventDefault();
      const senha = $('fj-senha').value;
      if (senha.trim()) ligar(senha, false);
    });
    $('fj-sair-grupo').addEventListener('click', desligar);
    $('fj-aba-criar').addEventListener('click', () => aba('criar'));
    $('fj-aba-entrar').addEventListener('click', () => aba('entrar'));
    $('fj-form-criar').addEventListener('submit', criarConta);
    $('fj-form-entrar').addEventListener('submit', entrar);
    $('fj-codigo-ok').addEventListener('click', () => { mostrar('fj-codigo-box', false); desenharConta(); });
    $('fj-sair').addEventListener('click', sairDaConta);
    $('fj-atributos').addEventListener('click', comecarAtributos);
    $('fj-pausar').addEventListener('click', sairDosAtributos);
    $('fj-recomecar').addEventListener('click', recomecar);
    document.querySelectorAll('.fj-regra').forEach((b) => b.addEventListener('click', () => escolherRegra(b.getAttribute('data-regra'))));
    $('fj-filtro').addEventListener('change', desenharRegistro);
    $('fj-atualizar').addEventListener('click', atualizarRegistro);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && m.ativo) atualizarRegistro(); });
  }

  window.addEventListener('load', () => {
    ligarEventos();
    aba('criar');
    icones();
    const guardada = ler(CHAVE_SENHA);
    if (guardada) ligar(guardada, true);
  });
})();
