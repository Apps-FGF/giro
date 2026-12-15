/* G+iro — app pessoal de finanças, by G./LAB. Mesma base do G/inga (apps-fgf/ginga, branch gh-pages).
 *
 * Duas formas de entrar:
 *  - Google: os dados ficam numa planilha "Giro - dados" no Google Drive da pessoa.
 *    Permissão pedida: só drive.file = o app só enxerga os arquivos que ele mesmo criou.
 *  - Sem conta (neste aparelho): nome + PIN; os dados ficam só no navegador do aparelho,
 *    com backup/restauração por arquivo .json.
 * Não existe servidor nosso: o navegador conversa direto com o Google (ou com ninguém, no modo sem conta).
 *
 * Funciona sem internet: tudo é salvo primeiro no aparelho (fila de pendências)
 * e enviado para a planilha quando houver conexão.
 *
 * IMPORTANTE: o G/inga e o G+iro moram no mesmo endereço (apps-fgf.github.io), então dividem o mesmo
 * localStorage. Por isso todas as chaves deste app começam com "giro-".
 *
 * Para criar um módulo novo: adicione a aba em TABELAS (e em CHAVES),
 * e o app cria a aba nas planilhas que já existem na próxima sincronização.
 */
(function () {
  'use strict';

  const VERSAO = '0.1.0';

  // app travado sem zoom (o iOS ignora user-scalable=no no Safari, então bloqueia o gesto de pinça aqui)
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((ev) => document.addEventListener(ev, (e) => e.preventDefault(), { passive: false }));
  document.addEventListener('touchmove', (e) => { if (e.touches.length > 1 || (e.scale !== undefined && e.scale !== 1)) e.preventDefault(); }, { passive: false });

  // ---------- Estrutura da planilha ----------
  const NOME_PLANILHA = 'Giro - dados';
  const TABELAS = {
    // contas bancárias
    Contas: ['id', 'apelido', 'banco', 'agencia', 'conta', 'registrado_em'],
    // cartões: só os 4 últimos dígitos (nunca o número inteiro). vencimento = dia do mês (1 a 31)
    Cartoes: ['id', 'apelido', 'bandeira', 'final', 'vencimento', 'registrado_em'],
    // tipo = despesa | receita
    Categorias: ['id', 'nome', 'tipo', 'registrado_em'],
    // tipo = despesa | receita; valor sempre positivo. meio = conta | cartao (qual foi usado: conta_id ou cartao_id).
    // categoria e meio_nome guardam o nome da época (apagar ou renomear o cadastro depois não muda o passado)
    Lancamentos: ['id', 'dia', 'tipo', 'descricao', 'valor', 'categoria_id', 'categoria', 'meio', 'conta_id', 'cartao_id', 'meio_nome', 'obs', 'registrado_em'],
    // escolhas da pessoa (chave/valor; vale a linha mais recente de cada chave)
    Preferencias: ['id', 'chave', 'valor', 'registrado_em'],
  };
  // nome da lista no aparelho para cada aba
  const CHAVES = { Contas: 'contas', Cartoes: 'cartoes', Categorias: 'categorias', Lancamentos: 'lancamentos', Preferencias: 'prefs' };
  const NUMEROS = { Lancamentos: ['valor'], Cartoes: ['vencimento'] };
  const TEXTOS = { Contas: ['agencia', 'conta'], Cartoes: ['final'] }; // números que precisam continuar texto (zeros à esquerda)

  const cfg = window.GIRO_CONFIG || {};
  const temGoogle = !!cfg.googleClientId; // sem ID do Google, só existe a opção "sem conta"
  // Só o Drive, e só os arquivos criados pelo app. Sem openid/email: assim o Google mostra uma tela só.
  const ESCOPOS = 'https://www.googleapis.com/auth/drive.file';

  // ---------- Utilidades ----------
  const $ = (id) => document.getElementById(id);
  const dd = (n) => String(n).padStart(2, '0');
  const iso = (d) => d.getFullYear() + '-' + dd(d.getMonth() + 1) + '-' + dd(d.getDate());
  const hoje = () => iso(new Date());
  const diaCurto = (dia) => { const [, m, d] = dia.split('-'); return d + '/' + m; };
  const NOMES_DIA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const nomeMes = (ym) => { const [a, m] = ym.split('-'); const t = MESES[Number(m) - 1]; return t.charAt(0).toUpperCase() + t.slice(1) + ' ' + a; };
  const somaMes = (ym, n) => { const [a, m] = ym.split('-').map(Number); const d = new Date(a, m - 1 + n, 1); return d.getFullYear() + '-' + dd(d.getMonth() + 1); };
  const novoId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
  const base = () => location.origin + location.pathname.replace(/index\.html$/, '');
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; return e; };
  const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const reais = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  // aceita "1.234,56", "1234,56", "1234.56" e "R$ 12"
  function lerValor(txt) {
    let t = String(txt || '').replace(/[R$\s]/g, '');
    if (t.indexOf(',') >= 0) t = t.replace(/\./g, '').replace(',', '.');
    const n = Number(t);
    return isFinite(n) ? Math.round(n * 100) / 100 : NaN;
  }
  const valorParaCampo = (v) => (v ? Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '');

  const guardar = {
    ler(k, padrao) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : padrao; } catch (e) { return padrao; } },
    gravar(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sem armazenamento */ } },
    apagar(k) { try { localStorage.removeItem(k); } catch (e) { /* */ } },
  };

  // aviso rápido (erros e dicas), logo acima do menu
  let avisoTimer;
  function avisar(txt) {
    const a = $('aviso'); a.textContent = txt; a.classList.add('ver');
    clearTimeout(avisoTimer); avisoTimer = setTimeout(() => a.classList.remove('ver'), 2600);
  }

  // ---------- Sessão: quem está usando e de que forma ----------
  // sessao = { modo: 'google' } | { modo: 'local', id }   (fica até a pessoa tocar em Sair)
  const CHAVE_TOKEN = 'giro-token';
  const CHAVE_CONTA = 'giro-conta';
  const CHAVE_LOCAIS = 'giro-locais'; // usuários sem conta deste aparelho: [{ id, nome, sal, pin }]
  let sessao = guardar.ler('giro-sessao', null);
  const ehGoogle = () => !!(sessao && sessao.modo === 'google');
  const ehLocal = () => !!(sessao && sessao.modo === 'local');
  let locais = guardar.ler(CHAVE_LOCAIS, []);
  const usuarioLocal = () => (ehLocal() ? locais.find((u) => u.id === sessao.id) : null);
  function definirSessao(s) { sessao = s; if (s) guardar.gravar('giro-sessao', s); else guardar.apagar('giro-sessao'); }

  // ---------- Dados no aparelho (cópia + fila de pendências para o Drive) ----------
  // Google: 'giro-dados'. Sem conta: 'giro-local-<id>' (um por usuário do aparelho).
  const chaveDados = () => (ehGoogle() ? 'giro-dados' : ehLocal() ? 'giro-local-' + sessao.id : null);
  const estadoVazio = () => { const e = { fila: [] }; Object.values(CHAVES).forEach((k) => { e[k] = []; }); return e; };
  let estado = estadoVazio();
  function carregarEstado() {
    estado = Object.assign(estadoVazio(), chaveDados() ? guardar.ler(chaveDados(), {}) : {});
    estado.fila = estado.fila.filter((f) => TABELAS[f.tabela]); // abas que deixaram de existir
  }
  const salvarEstado = () => { if (chaveDados()) guardar.gravar(chaveDados(), estado); };
  const listaDe = (tabela) => estado[CHAVES[tabela]];

  let emLote = false; // registrando muitos itens de uma vez: grava no aparelho só no fim
  function registrar(tabela, item) {
    listaDe(tabela).push(item);
    if (ehGoogle()) estado.fila.push({ op: 'add', tabela, item });
    if (!emLote) salvarEstado();
  }
  function emLoteDe(fn) { emLote = true; try { fn(); } finally { emLote = false; salvarEstado(); } }
  function remover(tabela, id) {
    estado[CHAVES[tabela]] = listaDe(tabela).filter((r) => r.id !== id);
    if (ehGoogle()) {
      const antes = estado.fila.length;
      // se ainda não tinha subido para a planilha, basta tirar da fila
      estado.fila = estado.fila.filter((f) => !(f.op === 'add' && f.item.id === id));
      if (estado.fila.length === antes) estado.fila.push({ op: 'del', tabela, id });
    }
    salvarEstado();
  }

  // troca vários itens (mesmo id) de uma vez: primeiro todos os "apagar", depois todos os "incluir"
  function substituirVarios(tabela, itens) {
    if (!itens.length) return;
    const ids = {}; itens.forEach((x) => { ids[x.id] = 1; });
    estado[CHAVES[tabela]] = listaDe(tabela).filter((r) => !ids[r.id]);
    if (ehGoogle()) {
      const naFila = {}; estado.fila.forEach((f) => { if (f.op === 'add' && ids[f.item.id]) naFila[f.item.id] = 1; });
      estado.fila = estado.fila.filter((f) => !(f.op === 'add' && ids[f.item.id]));
      itens.forEach((x) => { if (!naFila[x.id]) estado.fila.push({ op: 'del', tabela, id: x.id }); });
    }
    itens.forEach((x) => { listaDe(tabela).push(x); if (ehGoogle()) estado.fila.push({ op: 'add', tabela, item: x }); });
    salvarEstado();
  }

  // ---------- Preferências (aba Preferencias: vale a linha mais recente de cada chave) ----------
  function pref(chave, padrao) {
    const ps = estado.prefs.filter((x) => x.chave === chave).sort((a, b) => (a.registrado_em < b.registrado_em ? -1 : 1));
    return ps.length ? String(ps[ps.length - 1].valor) : padrao;
  }
  function definirPref(chave, valor) {
    estado.prefs.filter((x) => x.chave === chave).forEach((x) => remover('Preferencias', x.id));
    registrar('Preferencias', { id: novoId(), chave, valor: String(valor), registrado_em: new Date().toISOString() });
  }

  // ---------- Login com Google (redirecionamento, funciona no app da tela de início) ----------
  let token = guardar.ler(CHAVE_TOKEN, null);     // { valor, expira }
  let conta = guardar.ler(CHAVE_CONTA, null);     // { email }
  const tokenValido = () => token && token.expira > Date.now() + 60000;

  function irParaGoogle(silencioso) {
    const st = novoId();
    try { sessionStorage.setItem('giro-state', st); } catch (e) { /* */ }
    const p = new URLSearchParams({
      client_id: cfg.googleClientId,
      redirect_uri: base(),
      response_type: 'token',
      scope: ESCOPOS,
      state: st,
    });
    if (conta && conta.email) p.set('login_hint', conta.email);
    if (silencioso) p.set('prompt', 'none');
    else if (!conta) p.set('prompt', 'select_account');
    location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + p.toString());
  }

  // Volta do Google: o token vem depois do "#" no endereço
  function lerRetornoDoGoogle() {
    if (!location.hash || location.hash.length < 2) return null;
    const h = new URLSearchParams(location.hash.slice(1));
    if (!h.has('access_token') && !h.has('error')) return null;
    history.replaceState(null, '', base());
    let esperado = null;
    try { esperado = sessionStorage.getItem('giro-state'); sessionStorage.removeItem('giro-state'); } catch (e) { /* */ }
    if (h.get('state') !== esperado) return { erro: 'state' };
    if (h.has('error')) return { erro: h.get('error') };
    if (!String(h.get('scope') || '').includes('drive.file')) return { erro: 'sem_drive' };
    token = { valor: h.get('access_token'), expira: Date.now() + Number(h.get('expires_in') || 3600) * 1000, escopos: h.get('scope') || '' };
    guardar.gravar(CHAVE_TOKEN, token);
    return { ok: true };
  }

  function sair() {
    if (ehGoogle()) {
      if (token) fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(token.valor), { method: 'POST' }).catch(() => {});
      token = null; conta = null;
      [CHAVE_TOKEN, CHAVE_CONTA, chaveDados(), 'giro-planilha', 'giro-renovou', 'giro-sinc'].forEach(guardar.apagar);
    }
    // sem conta: os dados continuam no aparelho, só fecha a sessão
    const eraLocal = ehLocal();
    definirSessao(null);
    estado = estadoVazio();
    mostrar('login');
    if (eraLocal) abrirLoginLocal();
  }

  // ---------- Google Drive / Sheets ----------
  class ErroGoogle extends Error { constructor(status, msg) { super(msg); this.status = status; } }

  async function google(url, opcoes) {
    opcoes = opcoes || {};
    const r = await fetch(url, {
      method: opcoes.method || 'GET',
      headers: Object.assign({ Authorization: 'Bearer ' + token.valor }, opcoes.body ? { 'Content-Type': 'application/json' } : {}),
      body: opcoes.body ? JSON.stringify(opcoes.body) : undefined,
    });
    if (!r.ok) {
      let msg = r.status + '';
      try { const j = await r.json(); msg = (j.error && (j.error.message || j.error)) || msg; } catch (e) { /* */ }
      throw new ErroGoogle(r.status, msg);
    }
    return r.status === 204 ? null : r.json();
  }
  const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
  const DRIVE = 'https://www.googleapis.com/drive/v3/files';
  const faixa = (aba, resto) => encodeURIComponent("'" + aba + "'" + (resto || ''));

  let planilha = guardar.ler('giro-planilha', null); // { id, abas: {nome: sheetId} }

  async function achaOuCriaPlanilha() {
    if (planilha && planilha.id) {
      try { await carregaAbas(planilha.id); return; }
      catch (e) { if (e.status !== 404 && e.status !== 403) throw e; planilha = null; }
    }
    const q = "name='" + NOME_PLANILHA + "' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false";
    const r = await google(DRIVE + '?q=' + encodeURIComponent(q) + '&fields=files(id)&orderBy=createdTime&pageSize=1');
    if (r.files && r.files.length) { await carregaAbas(r.files[0].id); return; }

    const nova = await google(SHEETS, { method: 'POST', body: {
      properties: { title: NOME_PLANILHA, locale: 'pt_BR' },
      sheets: Object.keys(TABELAS).map((t) => ({ properties: { title: t, gridProperties: { frozenRowCount: 1 } } })),
    } });
    await google(SHEETS + '/' + nova.spreadsheetId + '/values:batchUpdate', { method: 'POST', body: {
      valueInputOption: 'RAW',
      data: Object.keys(TABELAS).map((t) => ({ range: "'" + t + "'!A1", values: [TABELAS[t]] })),
    } });
    await carregaAbas(nova.spreadsheetId);
  }

  async function carregaAbas(id) {
    const r = await google(SHEETS + '/' + id + '?fields=properties.title,sheets.properties(sheetId,title)');
    const abas = {};
    r.sheets.forEach((s) => { abas[s.properties.title] = s.properties.sheetId; });
    // módulo novo no app? cria a aba que falta
    const faltando = Object.keys(TABELAS).filter((t) => !(t in abas));
    if (faltando.length) {
      const add = await google(SHEETS + '/' + id + ':batchUpdate', { method: 'POST', body: {
        requests: faltando.map((t) => ({ addSheet: { properties: { title: t, gridProperties: { frozenRowCount: 1 } } } })),
      } });
      add.replies.forEach((rep) => { abas[rep.addSheet.properties.title] = rep.addSheet.properties.sheetId; });
      await google(SHEETS + '/' + id + '/values:batchUpdate', { method: 'POST', body: {
        valueInputOption: 'RAW', data: faltando.map((t) => ({ range: "'" + t + "'!A1", values: [TABELAS[t]] })),
      } });
    }
    // colunas novas em abas antigas: atualiza a linha de títulos (uma vez por versão do app)
    const versao = Object.keys(TABELAS).map((t) => t + ':' + TABELAS[t].length).join(',');
    if (!planilha || planilha.id !== id || planilha.cab !== versao) {
      const nomes = Object.keys(TABELAS).filter((t) => faltando.indexOf(t) < 0);
      if (nomes.length) {
        const r1 = await google(SHEETS + '/' + id + '/values:batchGet?' + nomes.map((t) => 'ranges=' + faixa(t, '!1:1')).join('&'));
        const corrigir = nomes.filter((t, i) => ((r1.valueRanges[i].values || [[]])[0] || []).join('|') !== TABELAS[t].join('|'));
        if (corrigir.length) {
          await google(SHEETS + '/' + id + '/values:batchUpdate', { method: 'POST', body: {
            valueInputOption: 'RAW', data: corrigir.map((t) => ({ range: "'" + t + "'!A1", values: [TABELAS[t]] })),
          } });
        }
      }
    }
    planilha = { id, abas, cab: versao, nome: (r.properties && r.properties.title) || NOME_PLANILHA };
    guardar.gravar('giro-planilha', planilha);
  }

  const paraLinha = (tabela, item) => TABELAS[tabela].map((c) => (item[c] === undefined ? '' : item[c]));
  function deLinha(tabela, linha) {
    const o = {};
    TABELAS[tabela].forEach((c, i) => { o[c] = linha[i] === undefined ? '' : linha[i]; });
    // se alguém editou a planilha à mão, a data pode ter virado número de série
    if (typeof o.dia === 'number') o.dia = iso(new Date(Date.UTC(1899, 11, 30) + o.dia * 86400000 + 43200000));
    (NUMEROS[tabela] || []).forEach((c) => { if (o[c] !== '') o[c] = Number(String(o[c]).replace(',', '.')) || 0; });
    (TEXTOS[tabela] || []).forEach((c) => { o[c] = String(o[c]); });
    return o;
  }

  // Envia a fila para a planilha. Registros seguidos da mesma aba vão juntos numa chamada só.
  // Agência, conta e final do cartão vão como texto ('0123'), por isso o envio é RAW.
  async function enviarFila() {
    while (estado.fila.length) {
      const f = estado.fila[0];
      let n = 1;
      while (n < estado.fila.length && n < 300 && estado.fila[n].op === f.op && estado.fila[n].tabela === f.tabela) n++;
      const lote = estado.fila.slice(0, n);
      if (f.op === 'add') {
        await google(SHEETS + '/' + planilha.id + '/values/' + faixa(f.tabela, '!A1') + ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS',
          { method: 'POST', body: { values: lote.map((x) => paraLinha(x.tabela, x.item)) } });
      } else {
        const col = await google(SHEETS + '/' + planilha.id + '/values/' + faixa(f.tabela, '!A:A'));
        const ids = (col.values || []).map((l) => l[0]);
        const linhas = lote.map((x) => ids.lastIndexOf(x.id)).filter((i) => i > 0)
          .filter((i, k, arr) => arr.indexOf(i) === k).sort((x, y) => y - x); // de baixo para cima
        if (linhas.length) {
          await google(SHEETS + '/' + planilha.id + ':batchUpdate', { method: 'POST', body: {
            requests: linhas.map((i) => ({ deleteDimension: { range: { sheetId: planilha.abas[f.tabela], dimension: 'ROWS', startIndex: i, endIndex: i + 1 } } })),
          } });
        }
      }
      estado.fila.splice(0, n);
      salvarEstado();
    }
  }

  async function baixarTudo() {
    const nomes = Object.keys(TABELAS);
    const r = await google(SHEETS + '/' + planilha.id + '/values:batchGet?valueRenderOption=UNFORMATTED_VALUE&' +
      nomes.map((t) => 'ranges=' + faixa(t, '!A2:' + String.fromCharCode(64 + TABELAS[t].length))).join('&'));
    const dados = {};
    nomes.forEach((t, i) => { dados[t] = (r.valueRanges[i].values || []).filter((l) => l[0]).map((l) => deLinha(t, l)); });
    // reaplica o que foi registrado enquanto baixava (ainda na fila)
    estado.fila.forEach((f) => {
      if (!dados[f.tabela]) return;
      if (f.op === 'add') dados[f.tabela].push(f.item);
      else dados[f.tabela] = dados[f.tabela].filter((x) => x.id !== f.id);
    });
    // mesmo id repetido (ex.: dois aparelhos criaram a mesma categoria pronta): fica só o último
    nomes.forEach((t) => {
      const vistos = {}; dados[t].forEach((x, k) => { vistos[x.id] = k; });
      estado[CHAVES[t]] = dados[t].filter((x, k) => vistos[x.id] === k);
    });
    salvarEstado();
  }

  // ---------- Sincronização ----------
  let sincronizando = false;
  let ultimoErro = '';
  async function sincronizar() {
    if (!ehGoogle() || sincronizando) return;
    if (!navigator.onLine) { atualizarStatus(); return; }
    if (!tokenValido()) {
      // renova o acesso sem perguntar nada (no máximo uma vez a cada 2 minutos)
      const ult = Number(guardar.ler('giro-renovou', 0));
      if (Date.now() - ult > 120000) { guardar.gravar('giro-renovou', Date.now()); irParaGoogle(true); }
      else { ultimoErro = 'Toque em "Sincronizar" para entrar de novo no Google.'; atualizarStatus(); }
      return;
    }
    sincronizando = true; atualizarStatus();
    try {
      if (!conta || !conta.email) {
        // e-mail e nome vêm do próprio Drive (não precisa pedir a permissão de e-mail ao Google)
        const u = await google('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)');
        conta = { email: u.user.emailAddress, nome: u.user.displayName || '' }; guardar.gravar(CHAVE_CONTA, conta);
      }
      await achaOuCriaPlanilha();
      await enviarFila();
      await baixarTudo();
      continuarMigracao(); // veio do modo sem conta: junta os dados do aparelho aos do Drive
      semearCategorias();  // primeira vez desta conta: categorias prontas (sobem na próxima volta)
      ultimoErro = '';
      guardar.gravar('giro-sinc', Date.now());
    } catch (e) {
      if (e.status === 401) { token = null; guardar.apagar(CHAVE_TOKEN); }
      ultimoErro = e.status === 403 ? 'O Google recusou o acesso à planilha.' : 'Não consegui sincronizar agora. Tento de novo depois.';
      console.error(e);
    } finally {
      sincronizando = false;
      concluirMigracao();
      desenhar(); atualizarStatus();
      if (!ultimoErro && estado.fila.length) setTimeout(sincronizar, 500);
    }
  }

  // ---------- Linha de status embaixo dos ícones do menu ----------
  let salvoTxt = '';
  let mostrandoSalvo = false;
  let salvoTimer = null;
  function salvou(txt) {
    salvoTxt = txt || ''; mostrandoSalvo = true;
    clearTimeout(salvoTimer); salvoTimer = null;
    if (!ehGoogle()) salvoTimer = setTimeout(esconderSalvo, 3200);
    desenhar(); atualizarStatus(); sincronizar();
  }
  function esconderSalvo() { mostrandoSalvo = false; salvoTimer = null; atualizarStatus(); }

  function atualizarStatus() {
    const st = $('menu-status');
    let txt = '', cls = '', acao = null;
    const pre = salvoTxt ? salvoTxt + ' · ' : '';
    if (ehGoogle()) {
      const pend = estado.fila.length;
      if (!navigator.onLine && pend) { txt = 'Sem internet · ' + pend + (pend === 1 ? ' registro guardado' : ' registros guardados') + ' no aparelho, vão para o Drive depois'; cls = 'pend'; }
      else if (ultimoErro) { txt = ultimoErro; cls = 'pend'; acao = ['Sincronizar', () => { guardar.apagar('giro-renovou'); irParaGoogle(false); }]; }
      else if (mostrandoSalvo && (sincronizando || pend)) { txt = pre + 'Salvando no seu Google Drive…'; cls = 'salvando'; }
      else if (mostrandoSalvo) {
        txt = pre + '✓ Salvo no seu Google Drive'; cls = 'ok';
        if (!salvoTimer) salvoTimer = setTimeout(esconderSalvo, 3000);
      }
    } else if (ehLocal() && mostrandoSalvo) { txt = pre + '✓ Salvo neste aparelho'; cls = 'ok'; }
    st.innerHTML = '';
    st.className = 'menu-status' + (txt ? ' ver ' + cls : '');
    if (!txt) return;
    st.appendChild(el('span', '', txt));
    if (acao) { const b = el('button', 'link', acao[0]); b.type = 'button'; b.onclick = acao[1]; st.appendChild(b); }
  }

  // ---------- Telas e menu ----------
  function mostrar(tela) {
    $('tela-login').classList.toggle('escondido', tela !== 'login');
    $('tela-boas-vindas').classList.toggle('escondido', tela !== 'boas-vindas');
    $('tela-app').classList.toggle('escondido', tela !== 'app');
    window.scrollTo(0, 0); $('conteudo').scrollTop = 0;
  }
  $('btn-google').onclick = () => { $('msg-login').className = 'msg'; $('msg-login').textContent = 'Abrindo o Google…'; irParaGoogle(false); };
  $('btn-sair').onclick = () => {
    if (ehGoogle() && estado.fila.length && !confirm('Há ' + estado.fila.length + ' registro(s) que ainda não subiram para o Drive e serão perdidos. Sair mesmo assim?')) return;
    sair();
  };

  // nome: [título, ícone, tela pai (para o botão voltar), bloco da página]
  const SECOES = {
    home: ['Giro', 'logo'],
    lancamentos: ['Lançamentos', 'lanc'],
    perfil: ['Perfil', 'perfil'],
    'cad-conta': ['Contas', 'conta', 'home', 'cadastro'],
    'cad-cartao': ['Cartões', 'cartao', 'home', 'cadastro'],
    'cad-categoria': ['Categorias', 'categoria', 'home', 'cadastro'],
  };
  // aba do menu que fica acesa em cada tela
  const MENU_DE = (n) => (SECOES[n][2] ? MENU_DE(SECOES[n][2]) : n);
  let secao = guardar.ler('giro-secao', 'home');
  if (!SECOES[secao]) secao = 'home';

  function irPara(nome) {
    fecharFolha();
    secao = SECOES[nome] ? nome : 'home';
    guardar.gravar('giro-secao', secao);
    const [titulo, icone, pai, bloco] = SECOES[secao];
    document.querySelectorAll('[data-secao]').forEach((s) => s.classList.toggle('escondido', s.dataset.secao !== (bloco || secao)));
    document.querySelectorAll('nav [data-ir]').forEach((b) => {
      const ativo = b.dataset.ir === MENU_DE(secao);
      b.classList.toggle('ativo', ativo);
      b.setAttribute('aria-current', ativo ? 'page' : 'false');
    });
    if (secao === 'home') $('titulo-secao').innerHTML = '<span class="wordmark">G<span class="simbolo">+</span>iro</span>';
    else $('titulo-secao').textContent = titulo;
    $('ic-secao').innerHTML = '<svg' + (icone === 'logo' ? ' class="logo"' : '') + '><use href="#i-' + icone + '"/></svg>';
    $('voltar').classList.toggle('escondido', !pai);
    document.title = secao === 'home' ? 'Giro' : titulo + ' · Giro';
    $('conteudo').scrollTop = 0;
    desenhar();
  }
  document.querySelectorAll('[data-ir]').forEach((b) => { b.onclick = () => irPara(b.dataset.ir); });
  $('voltar').onclick = () => irPara(SECOES[secao][2] || 'home');

  // botões (i): mostram/escondem a explicação
  document.querySelectorAll('[data-info]').forEach((b) => {
    b.setAttribute('aria-expanded', 'false');
    b.onclick = () => {
      const t = $(b.dataset.info); const abrir = t.classList.contains('escondido');
      t.classList.toggle('escondido', !abrir); b.setAttribute('aria-expanded', String(abrir));
    };
  });

  // ---------- Folha que sobe de baixo (lançamento e cadastros) ----------
  let aoFecharFolha = null;
  function abrirFolha(titulo, montar, aoFechar) {
    $('folha-titulo').textContent = titulo;
    const c = $('folha-corpo'); c.innerHTML = ''; c.scrollTop = 0;
    aoFecharFolha = aoFechar || null;
    montar(c);
    $('folha').classList.remove('escondido');
  }
  function fecharFolha() {
    if ($('folha').classList.contains('escondido')) return;
    $('folha').classList.add('escondido'); $('folha-corpo').innerHTML = '';
    const f = aoFecharFolha; aoFecharFolha = null; if (f) f();
  }
  $('folha-fechar').onclick = fecharFolha;
  $('folha-fundo').onclick = fecharFolha;
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') fecharFolha(); });

  // campos de formulário
  function campo(form, rotulo, tag, attrs, valor) {
    const l = el('label', '', rotulo); const i = el(tag);
    Object.keys(attrs || {}).forEach((k) => { if (k === 'opcoes') return; i.setAttribute(k, attrs[k]); });
    if (tag === 'select') (attrs.opcoes || []).forEach((o) => { const op = el('option', '', Array.isArray(o) ? o[1] : o); op.value = Array.isArray(o) ? o[0] : o; i.appendChild(op); });
    if (valor !== undefined && valor !== null) i.value = valor;
    l.appendChild(i); form.appendChild(l);
    return i;
  }
  function segmentado(opcoes, valor, aoMudar) {
    const box = el('div', 'segmentado');
    opcoes.forEach(([v, txt]) => {
      const b = el('button', '', txt); b.type = 'button'; b.dataset.v = v;
      b.setAttribute('aria-pressed', String(v === valor));
      b.onclick = () => { box.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); aoMudar(v); };
      box.appendChild(b);
    });
    return box;
  }

  // ---------- Cadastros: contas, cartões e categorias ----------
  const BANCOS = ['Banco do Brasil', 'Bradesco', 'BTG Pactual', 'C6 Bank', 'Caixa', 'Banco do Nordeste', 'Inter', 'Itaú', 'Mercado Pago',
    'Neon', 'Nubank', 'PagBank', 'PicPay', 'Santander', 'Sicoob', 'Sicredi', 'XP'];
  const BANDEIRAS = ['Visa', 'Mastercard', 'Elo', 'American Express', 'Hipercard', 'Diners', 'Outra'];
  const TIPOS = [['despesa', 'Despesa'], ['receita', 'Receita']];

  const nomeConta = (c) => c.apelido || c.banco || 'Conta';
  const detalheConta = (c) => [c.apelido ? c.banco : '', c.agencia ? 'ag. ' + c.agencia : '', c.conta ? 'c/c ' + c.conta : ''].filter(Boolean).join(' · ');
  const nomeCartao = (c) => (c.apelido || c.bandeira || 'Cartão') + ' •••• ' + c.final;
  const detalheCartao = (c) => [c.apelido ? c.bandeira : '', c.vencimento ? 'vence dia ' + c.vencimento : ''].filter(Boolean).join(' · ');

  // categorias que já vêm prontas (ids fixos: dois aparelhos criando ao mesmo tempo não duplicam)
  const CATEGORIAS_BASE = {
    despesa: ['Alimentação', 'Moradia', 'Transporte', 'Saúde', 'Educação', 'Lazer', 'Compras', 'Contas e serviços', 'Impostos e taxas', 'Outras despesas'],
    receita: ['Salário', 'Renda extra', 'Investimentos', 'Reembolso', 'Outras receitas'],
  };
  function semearCategorias() {
    if (pref('base_categorias', '')) return;
    const existe = {}; estado.categorias.forEach((c) => { existe[c.id] = 1; });
    const agora = new Date().toISOString();
    emLoteDe(() => {
      Object.keys(CATEGORIAS_BASE).forEach((tipo) => CATEGORIAS_BASE[tipo].forEach((nome) => {
        const id = 'cat-' + tipo + '-' + semAcento(nome).replace(/[^a-z0-9]+/g, '-');
        if (!existe[id]) registrar('Categorias', { id, nome, tipo, registrado_em: agora });
      }));
      definirPref('base_categorias', '1');
    });
  }

  const usoDe = (campoId, id) => estado.lancamentos.filter((l) => l[campoId] === id).length;
  const ordenarNome = (a, b, f) => f(a).localeCompare(f(b), 'pt-BR');

  const CADASTROS = {
    'cad-conta': {
      tabela: 'Contas', novo: 'Nova conta', lista: 'Contas', item: 'conta', uso: 'conta_id',
      legenda: 'Só para identificar a conta nos lançamentos. O app não se conecta ao banco e não pede senha.',
      nome: nomeConta, detalhe: detalheConta, ordem: (a, b) => ordenarNome(a, b, nomeConta),
      montar(f, i) {
        const banco = campo(f, 'Banco', 'input', { list: 'lista-bancos', maxlength: 40, placeholder: 'ex.: Nubank', required: '', autocomplete: 'off' }, i.banco);
        const dl = el('datalist'); dl.id = 'lista-bancos'; BANCOS.forEach((b) => { const o = el('option'); o.value = b; dl.appendChild(o); }); f.appendChild(dl);
        const duas = el('div', 'duas'); f.appendChild(duas);
        const ag = campo(duas, 'Agência', 'input', { inputmode: 'numeric', maxlength: 10, placeholder: 'ex.: 0001', autocomplete: 'off' }, i.agencia);
        const cc = campo(duas, 'Conta', 'input', { maxlength: 20, placeholder: 'ex.: 12345-6', autocomplete: 'off' }, i.conta);
        const ap = campo(f, 'Apelido (opcional)', 'input', { maxlength: 30, placeholder: 'ex.: Conta salário', autocomplete: 'off' }, i.apelido);
        return () => {
          const v = { banco: banco.value.trim(), agencia: ag.value.trim(), conta: cc.value.trim(), apelido: ap.value.trim() };
          if (!v.banco) { banco.focus(); return 'Informe o banco'; }
          return v;
        };
      },
    },
    'cad-cartao': {
      tabela: 'Cartoes', novo: 'Novo cartão', lista: 'Cartões', item: 'cartão', uso: 'cartao_id',
      legenda: 'Guarde só os 4 últimos dígitos. Nunca digite o número inteiro nem o código de segurança.',
      nome: nomeCartao, detalhe: detalheCartao, ordem: (a, b) => ordenarNome(a, b, nomeCartao),
      montar(f, i) {
        const duas = el('div', 'duas'); f.appendChild(duas);
        const fin = campo(duas, '4 últimos dígitos', 'input', { inputmode: 'numeric', maxlength: 4, pattern: '[0-9]*', placeholder: '1234', required: '', autocomplete: 'off' }, i.final);
        const ven = campo(duas, 'Dia de vencimento', 'input', { type: 'number', inputmode: 'numeric', min: 1, max: 31, placeholder: 'ex.: 10', required: '' }, i.vencimento);
        const ban = campo(f, 'Bandeira', 'select', { opcoes: [['', '—']].concat(BANDEIRAS), required: '' }, i.bandeira || '');
        const ap = campo(f, 'Apelido (opcional)', 'input', { maxlength: 30, placeholder: 'ex.: Nubank roxinho', autocomplete: 'off' }, i.apelido);
        return () => {
          const v = { final: fin.value.trim(), vencimento: Math.round(Number(ven.value)), bandeira: ban.value, apelido: ap.value.trim() };
          if (!/^\d{4}$/.test(v.final)) { fin.focus(); return 'Digite os 4 últimos dígitos'; }
          if (!(v.vencimento >= 1 && v.vencimento <= 31)) { ven.focus(); return 'Dia de vencimento entre 1 e 31'; }
          if (!v.bandeira) { ban.focus(); return 'Escolha a bandeira'; }
          return v;
        };
      },
    },
    'cad-categoria': {
      tabela: 'Categorias', novo: 'Nova categoria', lista: 'Categorias', item: 'categoria', uso: 'categoria_id',
      legenda: 'Renomear ou apagar uma categoria não muda os lançamentos que já usaram ela.',
      nome: (c) => c.nome, detalhe: () => '', grupo: (c) => (c.tipo === 'receita' ? 'Receitas' : 'Despesas'),
      ordem: (a, b) => (a.tipo === b.tipo ? 0 : a.tipo === 'despesa' ? -1 : 1) || ordenarNome(a, b, (c) => c.nome),
      montar(f, i) {
        let tipo = i.tipo || 'despesa';
        f.appendChild(segmentado(TIPOS, tipo, (v) => { tipo = v; }));
        const nm = campo(f, 'Nome', 'input', { maxlength: 30, placeholder: 'ex.: Pets', required: '', autocomplete: 'off' }, i.nome);
        return () => {
          const v = { nome: nm.value.trim().replace(/\s+/g, ' '), tipo };
          if (!v.nome) { nm.focus(); return 'Dê um nome à categoria'; }
          if (estado.categorias.some((c) => c.id !== i.id && c.tipo === tipo && semAcento(c.nome) === semAcento(v.nome))) { nm.focus(); return 'Essa categoria já existe'; }
          return v;
        };
      },
    },
  };

  function abrirCadastro(def, item) {
    const editar = !!item;
    abrirFolha(editar ? 'Editar ' + def.item : def.novo, (c) => {
      const f = el('form', 'formulario'); f.noValidate = true;
      const ler = def.montar(f, item || {});
      const botoes = el('div', 'form-botoes espaco-cima');
      if (editar) {
        const apagar = el('button', 'cinza perigo', 'Apagar'); apagar.type = 'button';
        apagar.onclick = () => {
          const n = usoDe(def.uso, item.id);
          if (!confirm('Apagar ' + def.item + ' "' + def.nome(item) + '"?' + (n ? ' ' + n + ' lançamento(s) usam ' + (def.item === 'cartão' ? 'este' : 'esta') + ' ' + def.item + ' e continuam com o nome gravado.' : ''))) return;
          remover(def.tabela, item.id); fecharFolha(); salvou(def.item.charAt(0).toUpperCase() + def.item.slice(1) + ' apagad' + (def.item === 'cartão' ? 'o' : 'a'));
        };
        botoes.appendChild(apagar);
      }
      const ok = el('button', 'primario', editar ? 'Salvar' : 'Cadastrar'); ok.type = 'submit'; botoes.appendChild(ok);
      f.appendChild(botoes);
      f.onsubmit = (e) => {
        e.preventDefault();
        const v = ler();
        if (typeof v === 'string') { avisar(v); return; }
        const novo = Object.assign({ id: editar ? item.id : novoId() }, v, { registrado_em: new Date().toISOString() });
        if (editar) substituirVarios(def.tabela, [novo]); else registrar(def.tabela, novo);
        fecharFolha(); salvou(editar ? 'Alteração salva' : def.item.charAt(0).toUpperCase() + def.item.slice(1) + ' cadastrad' + (def.item === 'cartão' ? 'o' : 'a'));
      };
      c.appendChild(f);
    });
  }
  $('cad-novo').onclick = () => abrirCadastro(CADASTROS[secao]);

  function desenharCadastro() {
    const def = CADASTROS[secao];
    const itens = listaDe(def.tabela).slice().sort(def.ordem);
    $('cad-novo-txt').textContent = def.novo;
    $('cad-rotulo-lista').textContent = def.lista + (itens.length ? ' (' + itens.length + ')' : '');
    $('cad-legenda').textContent = def.legenda;
    const ul = $('lista-cad'); ul.innerHTML = '';
    if (!itens.length) ul.appendChild(el('li', 'vazio', 'Nada cadastrado ainda.'));
    let g0 = null;
    itens.forEach((i) => {
      if (def.grupo && def.grupo(i) !== g0) { g0 = def.grupo(i); ul.appendChild(el('li', 'titulo-grupo', g0)); }
      const li = el('li', 'item-clica');
      const t = el('div', 'item-txt'); t.appendChild(el('span', 'ml', def.nome(i)));
      const d = def.detalhe(i); if (d) t.appendChild(el('small', '', d));
      const n = usoDe(def.uso, i.id);
      li.appendChild(t); li.appendChild(el('span', 'marca-escolha', (n ? n + ' lanç. ' : '') + '›'));
      li.onclick = () => abrirCadastro(def, i);
      ul.appendChild(li);
    });
  }

  // ---------- Lançamentos ----------
  const contaPorId = (id) => estado.contas.find((c) => c.id === id);
  const cartaoPorId = (id) => estado.cartoes.find((c) => c.id === id);
  const categoriaPorId = (id) => estado.categorias.find((c) => c.id === id);
  const nomeCategoria = (l) => { const c = categoriaPorId(l.categoria_id); return c ? c.nome : l.categoria || 'Sem categoria'; };
  function nomeMeio(l) {
    if (l.meio === 'cartao') { const c = cartaoPorId(l.cartao_id); return c ? nomeCartao(c) : l.meio_nome; }
    if (l.meio === 'conta') { const c = contaPorId(l.conta_id); return c ? nomeConta(c) : l.meio_nome; }
    return '';
  }
  const ordemLanc = (a, b) => (a.dia === b.dia ? (a.registrado_em < b.registrado_em ? 1 : -1) : a.dia < b.dia ? 1 : -1);
  const doMes = (ym) => estado.lancamentos.filter((l) => String(l.dia).slice(0, 7) === ym);
  function totais(lista) {
    const t = { receita: 0, despesa: 0 };
    lista.forEach((l) => { t[l.tipo === 'receita' ? 'receita' : 'despesa'] += Number(l.valor) || 0; });
    t.saldo = Math.round((t.receita - t.despesa) * 100) / 100;
    return t;
  }

  function abrirLancamento(tipoInicial, item) {
    const editar = !!item;
    item = item || {};
    let tipo = item.tipo || tipoInicial || 'despesa';
    abrirFolha(editar ? 'Editar lançamento' : 'Novo lançamento', (c) => {
      const f = el('form', 'formulario'); f.noValidate = true;
      f.appendChild(segmentado(TIPOS, tipo, (v) => { tipo = v; montarOpcoes(); }));
      const valor = campo(f, 'Valor (R$)', 'input', { inputmode: 'decimal', placeholder: '0,00', autocomplete: 'off', required: '' }, valorParaCampo(item.valor));
      const duas = el('div', 'duas'); f.appendChild(duas);
      const dia = campo(duas, 'Data', 'input', { type: 'date', required: '' }, item.dia || hoje());
      const cat = campo(duas, 'Categoria', 'select', {});
      const desc = campo(f, 'Descrição', 'input', { maxlength: 60, placeholder: 'ex.: Mercado', autocomplete: 'off' }, item.descricao);
      const meio = campo(f, 'Conta ou cartão', 'select', {});
      const obs = campo(f, 'Observação (opcional)', 'input', { maxlength: 120, autocomplete: 'off' }, item.obs);
      const dica = el('div', 'muted pequeno dica-campo'); f.appendChild(dica);

      function montarOpcoes() {
        const catAtual = cat.value || item.categoria_id || '';
        cat.innerHTML = '';
        const cats = estado.categorias.filter((x) => x.tipo === tipo).sort((a, b) => ordenarNome(a, b, (x) => x.nome));
        cat.appendChild(Object.assign(el('option', '', '—'), { value: '' }));
        cats.forEach((x) => cat.appendChild(Object.assign(el('option', '', x.nome), { value: x.id })));
        if (catAtual && !cats.some((x) => x.id === catAtual) && item.categoria_id === catAtual && item.tipo === tipo) {
          cat.appendChild(Object.assign(el('option', '', item.categoria + ' (apagada)'), { value: catAtual }));
        }
        cat.value = cats.some((x) => x.id === catAtual) || (item.categoria_id === catAtual && item.tipo === tipo) ? catAtual : '';

        const meioAtual = meio.value || (item.meio ? item.meio + ':' + (item.meio === 'cartao' ? item.cartao_id : item.conta_id) : '');
        meio.innerHTML = '';
        meio.appendChild(Object.assign(el('option', '', '—'), { value: '' }));
        const gC = el('optgroup'); gC.label = 'Contas';
        estado.contas.slice().sort(CADASTROS['cad-conta'].ordem).forEach((x) => gC.appendChild(Object.assign(el('option', '', nomeConta(x)), { value: 'conta:' + x.id })));
        if (gC.children.length) meio.appendChild(gC);
        if (tipo === 'despesa') {
          const gK = el('optgroup'); gK.label = 'Cartões';
          estado.cartoes.slice().sort(CADASTROS['cad-cartao'].ordem).forEach((x) => gK.appendChild(Object.assign(el('option', '', nomeCartao(x)), { value: 'cartao:' + x.id })));
          if (gK.children.length) meio.appendChild(gK);
        }
        if (meioAtual && !meio.querySelector('option[value="' + meioAtual + '"]') && editar && item.meio_nome) {
          meio.appendChild(Object.assign(el('option', '', item.meio_nome + ' (apagado)'), { value: meioAtual }));
        }
        meio.value = meio.querySelector('option[value="' + meioAtual + '"]') ? meioAtual : '';
        dica.textContent = !estado.contas.length && !estado.cartoes.length ? 'Dica: cadastre suas contas e cartões no Início › Cadastro para escolher aqui.' : '';
      }
      montarOpcoes();

      const botoes = el('div', 'form-botoes espaco-cima');
      if (editar) {
        const apagar = el('button', 'cinza perigo', 'Apagar'); apagar.type = 'button';
        apagar.onclick = () => {
          if (!confirm('Apagar este lançamento de ' + reais(item.valor) + '?')) return;
          remover('Lancamentos', item.id); fecharFolha(); salvou('Lançamento apagado');
        };
        botoes.appendChild(apagar);
      }
      const ok = el('button', 'primario', editar ? 'Salvar' : 'Lançar'); ok.type = 'submit'; botoes.appendChild(ok);
      f.appendChild(botoes);

      f.onsubmit = (e) => {
        e.preventDefault();
        const v = lerValor(valor.value);
        if (!(v > 0)) { avisar('Informe um valor maior que zero'); valor.focus(); return; }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dia.value)) { avisar('Informe a data'); dia.focus(); return; }
        const [m, mid] = meio.value ? meio.value.split(':') : ['', ''];
        const ct = categoriaPorId(cat.value);
        const novo = {
          id: editar ? item.id : novoId(), dia: dia.value, tipo, descricao: desc.value.trim(), valor: v,
          categoria_id: cat.value, categoria: ct ? ct.nome : (cat.value === item.categoria_id ? item.categoria : ''),
          meio: m, conta_id: m === 'conta' ? mid : '', cartao_id: m === 'cartao' ? mid : '', meio_nome: '',
          obs: obs.value.trim(), registrado_em: new Date().toISOString(),
        };
        novo.meio_nome = nomeMeio(novo) || '';
        if (editar) substituirVarios('Lancamentos', [novo]); else registrar('Lancamentos', novo);
        if (secao === 'lancamentos') mesTela = novo.dia.slice(0, 7);
        fecharFolha();
        salvou((tipo === 'receita' ? 'Receita ' : 'Despesa ') + reais(v) + (editar ? ' salva' : ' lançada'));
      };
      c.appendChild(f);
      if (!editar) setTimeout(() => valor.focus(), 80);
    });
  }
  $('h-despesa').onclick = () => abrirLancamento('despesa');
  $('h-receita').onclick = () => abrirLancamento('receita');
  $('l-novo').onclick = () => abrirLancamento(filtroTipo || 'despesa');

  function itemLancamento(l, comData) {
    const li = el('li', 'item-clica');
    const t = el('div', 'item-txt');
    t.appendChild(el('span', 'ml', l.descricao || nomeCategoria(l)));
    const det = [comData ? diaCurto(l.dia) : '', l.descricao ? nomeCategoria(l) : '', nomeMeio(l)].filter(Boolean).join(' · ');
    if (det) t.appendChild(el('small', '', det));
    li.appendChild(t);
    li.appendChild(el('span', 'valor ' + (l.tipo === 'receita' ? 'receita' : 'despesa'), (l.tipo === 'receita' ? '+ ' : '− ') + reais(l.valor)));
    li.onclick = () => abrirLancamento(l.tipo, l);
    return li;
  }

  function resumo(box, t) {
    box.innerHTML = '';
    [['Receitas', t.receita, 'receita'], ['Despesas', t.despesa, 'despesa'], ['Saldo do mês', t.saldo, t.saldo < 0 ? 'negativo' : 'saldo']].forEach(([rot, v, cls]) => {
      const d = el('div', 'rm ' + cls); d.appendChild(el('small', '', rot)); d.appendChild(el('b', '', reais(v))); box.appendChild(d);
    });
  }

  // ---------- Início ----------
  function desenharHome() {
    const ym = hoje().slice(0, 7);
    $('h-rot-mes').textContent = nomeMes(ym);
    resumo($('h-resumo'), totais(doMes(ym)));
    const ul = $('h-ultimos'); ul.innerHTML = '';
    const ult = estado.lancamentos.slice().sort(ordemLanc).slice(0, 5);
    if (!ult.length) ul.appendChild(el('li', 'vazio', 'Nenhum lançamento ainda. Toque em Despesa ou Receita para começar.'));
    ult.forEach((l) => ul.appendChild(itemLancamento(l, true)));
  }

  // ---------- Tela de lançamentos (por mês) ----------
  let mesTela = hoje().slice(0, 7);
  let filtroTipo = '';
  $('l-mes-ant').onclick = () => { mesTela = somaMes(mesTela, -1); desenhar(); };
  $('l-mes-prox').onclick = () => { mesTela = somaMes(mesTela, 1); desenhar(); };
  document.querySelectorAll('#l-filtro button').forEach((b) => {
    b.onclick = () => { filtroTipo = b.dataset.f; document.querySelectorAll('#l-filtro button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); desenhar(); };
  });

  function desenharLancamentos() {
    $('l-mes').textContent = nomeMes(mesTela);
    const doM = doMes(mesTela);
    resumo($('l-resumo'), totais(doM));
    const lista = doM.filter((l) => !filtroTipo || l.tipo === filtroTipo).sort(ordemLanc);
    const box = $('l-lista'); box.innerHTML = '';
    if (!lista.length) {
      const s = el('section', 'card vazio-card', filtroTipo ? 'Nenhuma ' + filtroTipo + ' neste mês.' : 'Nenhum lançamento neste mês.');
      box.appendChild(s);
    }
    let d0 = null, ul = null;
    lista.forEach((l) => {
      if (l.dia !== d0) {
        d0 = l.dia;
        const dt = new Date(l.dia + 'T12:00:00');
        const r = el('div', 'rotulo'); r.appendChild(el('span', '', diaCurto(l.dia) + ' · ' + NOMES_DIA[dt.getDay()]));
        const doDia = totais(lista.filter((x) => x.dia === l.dia));
        r.appendChild(el('span', 'rot-extra', filtroTipo === 'receita' ? reais(doDia.receita) : filtroTipo === 'despesa' ? reais(doDia.despesa) : 'saldo ' + reais(doDia.saldo)));
        box.appendChild(r);
        const s = el('section', 'card card-lista'); ul = el('ul'); s.appendChild(ul); box.appendChild(s);
      }
      ul.appendChild(itemLancamento(l, false));
    });
    // despesas por categoria no mês
    const desp = doM.filter((l) => l.tipo !== 'receita');
    const porCat = {};
    desp.forEach((l) => { const n = nomeCategoria(l); porCat[n] = (porCat[n] || 0) + (Number(l.valor) || 0); });
    const cats = Object.keys(porCat).sort((a, b) => porCat[b] - porCat[a]);
    const mostrarCats = cats.length > 0 && filtroTipo !== 'receita';
    $('l-rot-cat').classList.toggle('escondido', !mostrarCats);
    $('l-cats').classList.toggle('escondido', !mostrarCats);
    const cb = $('l-cats'); cb.innerHTML = '';
    const total = cats.reduce((t, k) => t + porCat[k], 0);
    cats.forEach((k) => {
      const linha = el('div', 'cat-linha');
      const topo = el('div', 'cat-topo'); topo.appendChild(el('span', '', k));
      topo.appendChild(el('b', '', reais(porCat[k]) + ' · ' + Math.round((porCat[k] / total) * 100) + '%'));
      linha.appendChild(topo);
      const barra = el('i', 'mini-barra larga'); const enche = el('i'); enche.style.width = ((porCat[k] / porCat[cats[0]]) * 100) + '%'; barra.appendChild(enche);
      linha.appendChild(barra); cb.appendChild(linha);
    });
  }

  // ---------- Perfil ----------
  function desenharPerfil() {
    const u = usuarioLocal();
    if (ehGoogle()) {
      $('conta-email').textContent = (conta && conta.email) || 'Conta Google';
      $('conta-onde').textContent = 'Seus dados ficam na planilha "' + (planilha && planilha.nome ? planilha.nome : NOME_PLANILHA) + '" do seu Google Drive.';
      $('btn-backup').textContent = 'Baixar cópia dos dados (.csv)';
      $('backup-info').textContent = 'Os dados já ficam salvos no seu Drive. A cópia abre no Excel ou no Google Planilhas.';
    } else {
      $('conta-email').textContent = (u ? u.nome : 'Usuário') + ' · sem conta';
      $('conta-onde').textContent = 'Seus dados ficam só neste aparelho. Se apagar o app ou os dados do navegador, eles se perdem: faça backup.';
      $('btn-backup').textContent = 'Fazer backup (.json)';
      const ult = Number(guardar.ler('giro-backup-' + sessao.id, 0));
      $('backup-info').textContent = ult ? 'Último backup: ' + new Date(ult).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) + '.'
        : 'Você ainda não fez backup. Guarde o arquivo no iCloud, Google Drive ou mande para o seu e-mail.';
    }
    $('btn-restaurar').classList.toggle('escondido', !ehLocal());
    $('btn-apagar-local').classList.toggle('escondido', !ehLocal());
    $('btn-sair').textContent = ehLocal() ? 'Sair (trocar de usuário)' : 'Sair';
    $('versao-app').textContent = 'Versão ' + VERSAO;
    dicaInstalar($('perfil-instalar'), ehLocal());
  }

  // ---------- Backup ----------
  // Google: os dados já estão no Drive; o botão baixa uma cópia .csv (separada por ";" para abrir no Excel em português).
  // Sem conta: backup completo em .json, que pode ser restaurado aqui ou em outro aparelho.
  function montarCsv() {
    const cel = (v) => { const t = v === undefined || v === null ? '' : String(v); return /[;"\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
    const linhas = ['Giro - backup de ' + new Date().toLocaleString('pt-BR')];
    Object.keys(TABELAS).forEach((t) => {
      linhas.push('', '[' + t + ']', TABELAS[t].map(cel).join(';'));
      listaDe(t).forEach((i) => linhas.push(TABELAS[t].map((c) => cel(typeof i[c] === 'number' ? String(i[c]).replace('.', ',') : i[c])).join(';')));
    });
    return '﻿' + linhas.join('\r\n');
  }
  function montarJson() {
    const dados = {};
    Object.keys(TABELAS).forEach((t) => { dados[t] = listaDe(t); });
    const u = usuarioLocal();
    return JSON.stringify({ app: 'Giro', formato: 1, versao: VERSAO, criado_em: new Date().toISOString(), nome: u ? u.nome : '', dados });
  }
  // lê um backup .json e devolve o estado (ou null se o arquivo não for do app)
  function lerBackup(txt) {
    let o; try { o = JSON.parse(txt); } catch (e) { return null; }
    if (!o || o.app !== 'Giro' || !o.dados || typeof o.dados !== 'object') return null;
    const e = estadoVazio();
    Object.keys(TABELAS).forEach((t) => {
      const l = o.dados[t];
      if (Array.isArray(l)) e[CHAVES[t]] = l.filter((x) => x && typeof x === 'object' && x.id).map((x) => {
        const r = {}; TABELAS[t].forEach((c) => { r[c] = x[c] === undefined || x[c] === null ? '' : x[c]; }); return r;
      });
    });
    return { nome: String(o.nome || '').slice(0, 40), estado: e };
  }

  async function compartilharArquivo(conteudo, nome, tipo) {
    const arq = new File([conteudo], nome, { type: tipo });
    if (navigator.canShare && navigator.canShare({ files: [arq] })) {
      try { await navigator.share({ files: [arq], title: 'Backup Giro' }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
    }
    const a = el('a'); a.href = URL.createObjectURL(arq); a.download = arq.name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    return true;
  }

  async function fazerBackup() {
    if (ehGoogle()) {
      if (await compartilharArquivo(montarCsv(), 'giro-dados-' + hoje() + '.csv', 'text/csv')) avisar('Cópia dos dados pronta');
      return;
    }
    const ok = await compartilharArquivo(montarJson(), 'giro-backup-' + hoje() + '.json', 'application/json');
    if (ok) { guardar.gravar('giro-backup-' + sessao.id, Date.now()); avisar('Backup pronto'); desenhar(); atualizarStatus(); }
  }
  $('btn-backup').onclick = fazerBackup;

  // restaurar: no Perfil (troca os dados do usuário atual) ou na tela de entrar (cria um usuário com os dados)
  let destinoImportar = null;
  function escolherArquivo(destino) { destinoImportar = destino; $('arq-importar').value = ''; $('arq-importar').click(); }
  $('arq-importar').addEventListener('change', async () => {
    const f = $('arq-importar').files[0]; if (!f) return;
    const b = lerBackup(await f.text());
    if (!b) { avisar('Esse arquivo não é um backup do Giro'); return; }
    if (destinoImportar === 'login') { prepararImportacaoNoLogin(b); return; }
    const n = Object.keys(CHAVES).reduce((t, k) => t + b.estado[CHAVES[k]].length, 0);
    if (!confirm('Restaurar este backup (' + n + ' registros)? Os dados atuais deste usuário serão substituídos.')) return;
    estado = b.estado; salvarEstado();
    desenhar(); atualizarStatus(); avisar('Backup restaurado');
  });
  $('btn-restaurar').onclick = () => escolherArquivo('perfil');
  $('btn-apagar-local').onclick = () => {
    const u = usuarioLocal(); if (!u) return;
    if (!confirm('Apagar TODOS os dados de ' + u.nome + ' deste aparelho? Isso não pode ser desfeito.')) return;
    if (!confirm('Tem certeza? Se não tiver backup, os dados serão perdidos.')) return;
    guardar.apagar(chaveDados()); guardar.apagar('giro-backup-' + u.id);
    locais = locais.filter((x) => x.id !== u.id); guardar.gravar(CHAVE_LOCAIS, locais);
    sair(); avisar('Dados apagados deste aparelho');
  };

  // ---------- Modo sem conta: lembrete de backup e dica de instalar ----------
  function desenharAlertaBackup() {
    const box = $('alerta-backup');
    let atrasado = false, ult = 0;
    if (ehLocal() && secao === 'home') {
      ult = Number(guardar.ler('giro-backup-' + sessao.id, 0));
      const u = usuarioLocal();
      const desde = ult || (u && u.criado_em ? Date.parse(u.criado_em) : Date.now());
      atrasado = Date.now() - desde > 7 * 86400000;
    }
    box.classList.toggle('escondido', !atrasado);
    if (!atrasado) return;
    box.innerHTML = '';
    box.appendChild(el('span', '', ult ? 'Seu último backup tem mais de 7 dias.' : 'Você ainda não fez backup dos seus dados.'));
    const b = el('button', 'link', 'Fazer backup'); b.type = 'button'; b.onclick = fazerBackup; box.appendChild(b);
  }
  const instalado = () => !!(navigator.standalone || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches));
  function dicaInstalar(box, mostrarSe) {
    if (!mostrarSe || instalado()) { box.classList.add('escondido'); return; }
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    box.innerHTML = '<b>Instale o app na tela de início.</b> Assim ele abre como um app e o aparelho guarda seus dados com mais segurança. ' +
      (ios ? 'No Safari, toque em <b>Compartilhar</b> e depois em <b>Adicionar à Tela de Início</b>.'
        : 'No Chrome, abra o menu <b>⋮</b> e toque em <b>Instalar app</b> (ou <b>Adicionar à tela inicial</b>).');
    box.classList.remove('escondido');
  }

  // ---------- Desenho geral ----------
  function desenhar() {
    if ($('tela-app').classList.contains('escondido')) return;
    desenharAlertaBackup();
    if (secao === 'home') desenharHome();
    else if (secao === 'lancamentos') desenharLancamentos();
    else if (secao === 'perfil') desenharPerfil();
    else if (CADASTROS[secao]) desenharCadastro();
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden || $('tela-app').classList.contains('escondido')) return;
    desenhar(); sincronizar();
  });
  window.addEventListener('online', sincronizar);
  window.addEventListener('offline', atualizarStatus);

  // ---------- Entrar sem conta (nome + PIN, dados só neste aparelho) ----------
  // O PIN só tranca a entrada neste aparelho (não criptografa os dados). Guardamos um resumo (hash) dele, nunca o PIN.
  async function resumoPin(sal, pin) {
    const txt = 'giro:' + sal + ':' + pin;
    if (window.crypto && crypto.subtle) {
      const b = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt)));
      return Array.from(b).map((x) => x.toString(16).padStart(2, '0')).join('');
    }
    let h = 5381; for (let i = 0; i < txt.length; i++) h = ((h * 33) ^ txt.charCodeAt(i)) >>> 0;
    return 'x' + h.toString(16);
  }
  let llModo = 'criar';       // 'criar' | 'entrar'
  let llEscolhido = null;     // usuário escolhido para entrar
  let importando = null;      // backup carregado na tela de entrar, esperando nome + PIN
  const msgLocal = (t, erro) => { $('msg-local').className = 'msg' + (erro ? ' erro' : ''); $('msg-local').textContent = t || ''; };

  function abrirLoginLocal(modo) {
    $('login-escolha').classList.add('escondido'); $('login-local').classList.remove('escondido');
    llModo = modo || (locais.length ? 'entrar' : 'criar');
    if (llModo === 'entrar' && !llEscolhido && locais.length === 1) llEscolhido = locais[0];
    desenharLoginLocal();
  }
  function desenharLoginLocal() {
    const criar = llModo === 'criar';
    $('ll-titulo').textContent = importando ? 'Restaurar backup' : criar ? 'Criar usuário neste aparelho' : 'Quem está usando?';
    const box = $('ll-contas'); box.innerHTML = '';
    box.classList.toggle('escondido', criar);
    if (!criar) locais.forEach((u) => {
      const b = el('button', '', u.nome); b.type = 'button'; b.setAttribute('aria-pressed', String(!!llEscolhido && llEscolhido.id === u.id));
      b.onclick = () => { llEscolhido = u; desenharLoginLocal(); $('ll-pin').focus(); };
      box.appendChild(b);
    });
    $('ll-rot-nome').classList.toggle('escondido', !criar);
    $('ll-rot-pin2').classList.toggle('escondido', !criar);
    $('ll-pin').closest('label').classList.toggle('escondido', !criar && !llEscolhido);
    $('ll-entrar').classList.toggle('escondido', !criar && !llEscolhido);
    $('ll-entrar').textContent = criar ? (importando ? 'Restaurar e entrar' : 'Criar e entrar') : 'Entrar';
    $('ll-alternar').classList.toggle('escondido', !!importando || (criar && !locais.length));
    $('ll-alternar').textContent = criar ? 'Já tenho usuário neste aparelho' : 'Criar outro usuário';
    $('ll-importar').classList.toggle('escondido', !!importando);
    $('ll-pin').value = ''; $('ll-pin2').value = '';
    dicaInstalar($('ll-instalar'), true);
  }
  function prepararImportacaoNoLogin(b) {
    importando = b; llModo = 'criar'; desenharLoginLocal();
    $('ll-nome').value = b.nome;
    msgLocal('Backup carregado' + (b.nome ? ' (' + b.nome + ')' : '') + '. Confirme o nome e crie um PIN para entrar.');
  }
  $('btn-local').onclick = () => { msgLocal(''); abrirLoginLocal(); };
  $('ll-alternar').onclick = () => { msgLocal(''); llEscolhido = null; abrirLoginLocal(llModo === 'criar' ? 'entrar' : 'criar'); };
  $('ll-importar').onclick = () => escolherArquivo('login');
  $('ll-voltar').onclick = () => {
    importando = null; llEscolhido = null; msgLocal('');
    $('login-local').classList.add('escondido'); $('login-escolha').classList.remove('escondido');
  };
  $('form-local').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin = $('ll-pin').value.trim();
    if (!/^\d{4,6}$/.test(pin)) { msgLocal('O PIN deve ter de 4 a 6 números.', true); $('ll-pin').focus(); return; }
    if (llModo === 'entrar') {
      if (!llEscolhido) return;
      if (await resumoPin(llEscolhido.sal, pin) !== llEscolhido.pin) { msgLocal('PIN incorreto.', true); $('ll-pin').value = ''; $('ll-pin').focus(); return; }
      entrarLocal(llEscolhido); return;
    }
    const nome = $('ll-nome').value.trim().replace(/\s+/g, ' ');
    if (nome.length < 2) { msgLocal('Digite seu nome.', true); $('ll-nome').focus(); return; }
    if (locais.some((u) => u.nome.toLowerCase() === nome.toLowerCase())) { msgLocal('Já existe um usuário com esse nome neste aparelho.', true); return; }
    if (pin !== $('ll-pin2').value.trim()) { msgLocal('Os dois PINs não são iguais.', true); $('ll-pin2').focus(); return; }
    const u = { id: novoId(), nome, sal: novoId(), criado_em: new Date().toISOString() };
    u.pin = await resumoPin(u.sal, pin);
    locais.push(u); guardar.gravar(CHAVE_LOCAIS, locais);
    if (importando) guardar.gravar('giro-local-' + u.id, importando.estado);
    importando = null;
    entrarLocal(u);
  });
  function entrarLocal(u) {
    definirSessao({ modo: 'local', id: u.id });
    llEscolhido = null; msgLocal(''); $('ll-nome').value = '';
    // pede ao navegador para não apagar os dados do app quando faltar espaço
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* */ }
    abrirApp();
  }

  // ---------- Mudar a forma de acesso (sem conta ↔ Google), a qualquer momento ----------
  // Sem conta → Google: confirma o PIN, entra no Google e o app junta os dados do aparelho aos do Drive.
  //   Depois que tudo subiu para o Drive, o usuário sem conta é apagado do aparelho.
  // Google → sem conta: o acesso ao Google tem de estar válido e sincronizado; a pessoa cria nome + PIN,
  //   os dados são copiados para o aparelho e o app sai do Google. A planilha continua no Drive.
  const CHAVE_MIGRAR = 'giro-migrar'; // { de: 'local', id, fase: 'copiar'|'enviar' } | { de: 'google', fase: 'confirmar' }
  const migracao = () => guardar.ler(CHAVE_MIGRAR, null);

  function continuarMigracao() {
    const m = migracao();
    if (!m || m.de !== 'local' || m.fase !== 'copiar' || !ehGoogle()) return;
    const dados = guardar.ler('giro-local-' + m.id, null);
    if (dados) {
      // junta por id: o que só existe no aparelho sobe; o que existe nos dois fica com a versão mais recente
      emLoteDe(() => Object.keys(TABELAS).forEach((t) => {
        const lista = dados[CHAVES[t]] || [];
        const atuais = {}; listaDe(t).forEach((x) => { atuais[x.id] = x; });
        const trocar = [];
        lista.forEach((x) => {
          if (!x || !x.id) return;
          const y = atuais[x.id];
          if (!y) registrar(t, x);
          else if (String(x.registrado_em || '') > String(y.registrado_em || '')) trocar.push(x);
        });
        if (trocar.length) substituirVarios(t, trocar);
      }));
    }
    guardar.gravar(CHAVE_MIGRAR, Object.assign({}, m, { fase: 'enviar' }));
  }
  // chamado depois de cada sincronização: quando a fila esvazia, os dados do aparelho já estão no Drive
  function concluirMigracao() {
    const m = migracao();
    if (!m || m.de !== 'local' || m.fase !== 'enviar' || !ehGoogle() || ultimoErro || estado.fila.length) return;
    guardar.apagar('giro-local-' + m.id); guardar.apagar('giro-backup-' + m.id);
    locais = locais.filter((x) => x.id !== m.id); guardar.gravar(CHAVE_LOCAIS, locais);
    guardar.apagar(CHAVE_MIGRAR);
    avisar('Pronto! Seus dados agora ficam no seu Google Drive.');
  }

  function abrirTrocaAcesso() {
    abrirFolha('Forma de acesso', (c) => {
      const u = usuarioLocal();
      const atual = el('div', 'acesso-atual');
      atual.appendChild(el('small', 'muted', 'Hoje você usa'));
      atual.appendChild(el('b', '', ehGoogle() ? 'Conta Google' + (conta && conta.email ? ' · ' + conta.email : '') : 'Sem conta, neste aparelho' + (u ? ' · ' + u.nome : '')));
      atual.appendChild(el('small', 'muted', ehGoogle() ? 'Dados na planilha do seu Google Drive, em qualquer aparelho.' : 'Dados só neste aparelho, protegidos pelo seu PIN.'));
      c.appendChild(atual);
      if (ehLocal()) montarLocalParaGoogle(c, u); else montarGoogleParaLocal(c);
      if (emBoasVindas) {
        // ainda no primeiro acesso: dá para desistir e voltar à tela de entrar
        const v = el('button', 'link centro-bloco espaco-cima', ehLocal() ? 'Desistir deste usuário e voltar à tela de entrar' : 'Sair e voltar à tela de entrar'); v.type = 'button';
        v.onclick = () => {
          if (ehLocal()) {
            if (!confirm('Apagar o usuário ' + (u ? u.nome : '') + ' que você acabou de criar e voltar à tela de entrar?')) return;
            guardar.apagar(chaveDados()); locais = locais.filter((x) => !u || x.id !== u.id); guardar.gravar(CHAVE_LOCAIS, locais);
          }
          fecharFolha(); emBoasVindas = false; sair();
        };
        c.appendChild(v);
      }
    });
  }

  const ICONE_GOOGLE = '<svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.8 6C12.3 13.6 17.6 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 7l7.5 5.8c4.4-4 6.8-10 6.8-17.3z"/><path fill="#FBBC05" d="M10.4 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.2.8-4.7l-7.8-6C1 16.6 0 20.2 0 24s1 7.4 2.6 10.7l7.8-6z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.8 2.3-8.4 2.3-6.4 0-11.7-4.1-13.6-9.8l-7.8 6C6.6 42.6 14.6 48 24 48z"/></svg>';

  function montarLocalParaGoogle(c, u) {
    c.appendChild(el('div', 'sub-rotulo', 'Passar para a conta Google'));
    if (!temGoogle) { c.appendChild(el('p', 'muted pequeno', 'Esta instalação do app não tem a entrada com Google configurada.')); return; }
    c.appendChild(el('p', 'muted pequeno', 'Seus dados vão para uma planilha no seu Google Drive e você passa a entrar de qualquer aparelho. ' +
      'O que você já registrou aqui é levado junto; depois que tudo chegar ao Drive, o usuário sem conta sai deste aparelho.'));
    const f = el('form', 'formulario');
    const l = el('label', '', 'Para confirmar, digite seu PIN'); const i = el('input'); i.type = 'password'; i.inputMode = 'numeric'; i.maxLength = 6; i.autocomplete = 'off'; i.placeholder = '••••';
    l.appendChild(i); f.appendChild(l);
    const msg = el('p', 'msg erro'); f.appendChild(msg);
    const b = el('button', 'google'); b.type = 'submit';
    b.innerHTML = ICONE_GOOGLE + ' Confirmar e entrar com Google';
    f.appendChild(b);
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (!u) return;
      if (!navigator.onLine) { msg.textContent = 'Precisa de internet para entrar no Google.'; return; }
      if (await resumoPin(u.sal, i.value.trim()) !== u.pin) { msg.textContent = 'PIN incorreto.'; i.value = ''; i.focus(); return; }
      salvarEstado();
      guardar.gravar(CHAVE_MIGRAR, { de: 'local', id: u.id, fase: 'copiar', em: Date.now() });
      // começa limpo do lado do Google neste aparelho
      token = null; conta = null; [CHAVE_TOKEN, CHAVE_CONTA, 'giro-dados', 'giro-planilha', 'giro-renovou', 'giro-sinc'].forEach(guardar.apagar);
      msg.className = 'msg'; msg.textContent = 'Abrindo o Google…';
      irParaGoogle(false);
    };
    c.appendChild(f);
    setTimeout(() => i.focus(), 80);
  }

  function montarGoogleParaLocal(c) {
    c.appendChild(el('div', 'sub-rotulo', 'Passar a usar sem conta, só neste aparelho'));
    c.appendChild(el('p', 'muted pequeno', 'Seus dados são copiados para este aparelho e o app sai da sua conta Google. ' +
      'A planilha continua no seu Drive (você pode apagá-la lá, se quiser). Sem conta, os dados ficam só neste aparelho: faça backups.'));
    const box = el('div'); c.appendChild(box);
    const pronto = () => ehGoogle() && tokenValido() && navigator.onLine && !estado.fila.length && !ultimoErro && !sincronizando;
    function desenharPasso() {
      box.innerHTML = '';
      if (!navigator.onLine) { box.appendChild(el('p', 'msg erro', 'Conecte-se à internet: antes de trocar, o app confere que tudo está no Drive.')); return; }
      if (!tokenValido()) {
        box.appendChild(el('p', 'muted pequeno', 'Para sua segurança, confirme que é você entrando no Google de novo.'));
        const b = el('button', 'google', 'Confirmar no Google'); b.type = 'button';
        b.onclick = () => { guardar.gravar(CHAVE_MIGRAR, { de: 'google', fase: 'confirmar', em: Date.now() }); guardar.apagar('giro-renovou'); irParaGoogle(false); };
        box.appendChild(b); return;
      }
      if (!pronto()) {
        const aberta = () => !$('folha').classList.contains('escondido') && box.isConnected;
        if (ultimoErro && !sincronizando) {
          box.appendChild(el('p', 'msg erro', ultimoErro));
          const b = el('button', 'cinza largo', 'Tentar de novo'); b.type = 'button';
          b.onclick = () => { ultimoErro = ''; box.innerHTML = ''; box.appendChild(el('p', 'muted pequeno', 'Conferindo se está tudo salvo no Drive…')); sincronizar().then(() => { if (aberta()) desenharPasso(); }); };
          box.appendChild(b); return;
        }
        box.appendChild(el('p', 'muted pequeno', 'Conferindo se está tudo salvo no Drive…'));
        if (sincronizando) setTimeout(() => { if (aberta()) desenharPasso(); }, 700);
        else sincronizar().then(() => { if (aberta()) desenharPasso(); });
        return;
      }
      const f = el('form', 'formulario');
      const ln = el('label', '', 'Seu nome'); const n = el('input'); n.maxLength = 40; n.value = ((conta && conta.nome) || '').split(' ')[0]; n.autocomplete = 'off'; ln.appendChild(n); f.appendChild(ln);
      const lp = el('label', '', 'Crie um PIN (4 a 6 números)'); const p1 = el('input'); p1.type = 'password'; p1.inputMode = 'numeric'; p1.maxLength = 6; p1.autocomplete = 'off'; p1.placeholder = '••••'; lp.appendChild(p1); f.appendChild(lp);
      const lp2 = el('label', '', 'Repita o PIN'); const p2 = el('input'); p2.type = 'password'; p2.inputMode = 'numeric'; p2.maxLength = 6; p2.autocomplete = 'off'; p2.placeholder = '••••'; lp2.appendChild(p2); f.appendChild(lp2);
      const msg = el('p', 'msg erro'); f.appendChild(msg);
      const b = el('button', 'primario largo', 'Copiar para este aparelho e sair do Google'); b.type = 'submit'; f.appendChild(b);
      f.onsubmit = async (e) => {
        e.preventDefault();
        const nome = n.value.trim().replace(/\s+/g, ' ');
        if (nome.length < 2) { msg.textContent = 'Digite seu nome.'; n.focus(); return; }
        if (locais.some((x) => x.nome.toLowerCase() === nome.toLowerCase())) { msg.textContent = 'Já existe um usuário com esse nome neste aparelho.'; n.focus(); return; }
        if (!/^\d{4,6}$/.test(p1.value.trim())) { msg.textContent = 'O PIN deve ter de 4 a 6 números.'; p1.focus(); return; }
        if (p1.value.trim() !== p2.value.trim()) { msg.textContent = 'Os dois PINs não são iguais.'; p2.focus(); return; }
        if (!pronto()) { desenharPasso(); return; }
        const u = { id: novoId(), nome, sal: novoId(), criado_em: new Date().toISOString() };
        u.pin = await resumoPin(u.sal, p1.value.trim());
        const copia = estadoVazio();
        Object.values(CHAVES).forEach((k) => { copia[k] = JSON.parse(JSON.stringify(estado[k] || [])); });
        guardar.gravar('giro-local-' + u.id, copia);
        locais.push(u); guardar.gravar(CHAVE_LOCAIS, locais);
        // sai do Google (revoga o acesso e apaga a cópia do Google deste aparelho)
        if (token) fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(token.valor), { method: 'POST' }).catch(() => {});
        token = null; conta = null; planilha = null;
        [CHAVE_TOKEN, CHAVE_CONTA, 'giro-dados', 'giro-planilha', 'giro-renovou', 'giro-sinc', CHAVE_MIGRAR].forEach(guardar.apagar);
        fecharFolha(); emBoasVindas = false;
        entrarLocal(u);
        avisar('Pronto! Agora seus dados ficam só neste aparelho.');
      };
      box.appendChild(f);
    }
    desenharPasso();
  }
  $('btn-acesso').onclick = abrirTrocaAcesso;
  $('bv-acesso').onclick = abrirTrocaAcesso;

  // ---------- Boas-vindas (só no primeiro acesso) ----------
  let emBoasVindas = false;
  function abrirBoasVindas() {
    emBoasVindas = true;
    const u = usuarioLocal();
    const nome = ((u ? u.nome : (conta && conta.nome)) || '').split(' ')[0];
    $('bv-ola').textContent = nome ? 'Boas-vindas, ' + nome + '!' : 'Boas-vindas!';
    mostrar('boas-vindas');
  }
  $('bv-continuar').onclick = () => {
    definirPref('boas_vindas', new Date().toISOString());
    emBoasVindas = false;
    secao = 'home';
    entrarNoApp();
    avisar('Tudo pronto!');
  };

  // ---------- Abrir o app ----------
  async function abrirApp() {
    carregarEstado();
    const t = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'short' });
    $('data-hoje').textContent = t.charAt(0).toUpperCase() + t.slice(1);
    $('tela-app').classList.remove('carregando');
    // Google, primeira vez neste aparelho: traz os dados do Drive antes (a pessoa pode já ter usado em outro aparelho)
    const m = migracao();
    if (ehGoogle() && ((!pref('boas_vindas', '') && !guardar.ler('giro-sinc', 0)) || (m && m.de === 'local' && m.fase === 'copiar')) && navigator.onLine && tokenValido()) {
      mostrar('login');
      $('login-escolha').classList.remove('escondido'); $('login-local').classList.add('escondido');
      $('msg-login').className = 'msg'; $('msg-login').textContent = 'Carregando seus dados do Drive…';
      await sincronizar();
      $('msg-login').textContent = '';
    }
    if (!pref('boas_vindas', '')) { abrirBoasVindas(); return; }
    entrarNoApp();
    // voltou do Google para confirmar a troca para "sem conta": continua de onde parou
    if (ehGoogle() && m && m.de === 'google') { guardar.apagar(CHAVE_MIGRAR); irPara('perfil'); abrirTrocaAcesso(); }
  }
  function entrarNoApp() {
    if (ehLocal()) semearCategorias();
    mostrar('app');
    irPara(secao); atualizarStatus(); sincronizar();
  }

  // ---------- Início ----------
  (function iniciar() {
    if (!temGoogle) { ['btn-google', 'txt-google', 'ou-google'].forEach((id) => $(id).classList.add('escondido')); }
    const ret = temGoogle ? lerRetornoDoGoogle() : null;
    if (ret && ret.ok) { definirSessao({ modo: 'google' }); guardar.apagar('giro-renovou'); }
    if (ret && ret.erro) {
      const mg = migracao();
      if (mg && mg.de === 'local' && locais.some((x) => x.id === mg.id)) {
        // desistiu de passar para o Google: continua sem conta, como estava
        guardar.apagar(CHAVE_MIGRAR); definirSessao({ modo: 'local', id: mg.id }); abrirApp();
        avisar('Você continua sem conta, neste aparelho.'); return;
      }
      if (mg && mg.de === 'google') guardar.apagar(CHAVE_MIGRAR);
      const jaEntrou = ehGoogle() && !!conta;
      if (jaEntrou && (ret.erro === 'interaction_required' || ret.erro === 'login_required' || ret.erro === 'consent_required')) {
        ultimoErro = 'Toque em "Sincronizar" para entrar de novo no Google.';
        abrirApp(); return;
      }
      if (jaEntrou && ret.erro === 'access_denied') { abrirApp(); return; }
      if (!jaEntrou) definirSessao(null);
      mostrar('login');
      $('msg-login').className = 'msg erro';
      $('msg-login').textContent = ret.erro === 'access_denied' ? 'Você cancelou a entrada com o Google.'
        : ret.erro === 'sem_drive' ? 'Para guardar seus dados, marque a permissão do Google Drive ao entrar.'
        : 'Não foi possível entrar (' + ret.erro + '). Tente de novo.';
      return;
    }
    if (ehLocal() && !usuarioLocal()) definirSessao(null); // usuário apagado
    if (ehGoogle() && !temGoogle) definirSessao(null);
    if (ehLocal() || (ehGoogle() && (tokenValido() || conta))) { abrirApp(); return; }
    definirSessao(null);
    mostrar('login');
  })();

  // Menu de baixo: é um componente só, fora da área que rola, com a mesma altura em todas as páginas.
  // No app instalado do iPhone, o iOS às vezes deixa uma faixa no fim da tela fora da página.
  // Quando a faixa existe, o menu tira o espaço extra de baixo (conta feita só ao abrir ou girar a tela).
  function colarMenu() {
    const menu = document.querySelector('.menu');
    if (!menu) return;
    let faixa = 0;
    if (navigator.standalone && window.innerWidth < 820) {
      const retrato = window.matchMedia('(orientation: portrait)').matches;
      faixa = Math.round((retrato ? screen.height : screen.width) - window.innerHeight);
    }
    menu.classList.toggle('sem-folga', faixa > 1 && faixa < 120);
  }
  ['resize', 'orientationchange', 'pageshow', 'load'].forEach((ev) => window.addEventListener(ev, () => setTimeout(colarMenu, 60)));
  colarMenu();

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    // Atualização automática: procura versão nova ao abrir/voltar para o app e a cada 30 min.
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
      const procurar = () => reg.update().catch(() => {});
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') procurar(); });
      window.addEventListener('focus', procurar);
      setInterval(procurar, 30 * 60 * 1000);
    }).catch(() => {});
    let jaTinhaVersao = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (jaTinhaVersao) $('nova-versao').classList.remove('escondido');
      jaTinhaVersao = true;
    });
    $('nv-atualizar').addEventListener('click', () => location.reload());
  }
})();
