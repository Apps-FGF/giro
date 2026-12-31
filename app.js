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

  const VERSAO = '0.6.1';

  // app travado sem zoom (o iOS ignora user-scalable=no no Safari, então bloqueia o gesto de pinça aqui)
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((ev) => document.addEventListener(ev, (e) => e.preventDefault(), { passive: false }));
  document.addEventListener('touchmove', (e) => { if (e.touches.length > 1 || (e.scale !== undefined && e.scale !== 1)) e.preventDefault(); }, { passive: false });

  // ---------- Estrutura da planilha ----------
  const NOME_PLANILHA = 'Giro - dados';
  const TABELAS = {
    // contas bancárias. saldo_inicial = saldo da conta no dia saldo_desde (o app soma o que acontece a partir dele)
    // tipo = corrente (vazio nas linhas antigas) | investimento
    Contas: ['id', 'apelido', 'banco', 'agencia', 'conta', 'registrado_em', 'saldo_inicial', 'saldo_desde', 'tipo'],
    // cartões: só os 4 últimos dígitos (nunca o número inteiro). vencimento = dia do mês (1 a 31). conta_id = conta onde a fatura é debitada
    Cartoes: ['id', 'apelido', 'bandeira', 'final', 'vencimento', 'registrado_em', 'conta_id'],
    // tipo = despesa | receita
    Categorias: ['id', 'nome', 'tipo', 'registrado_em'],
    // tipo = despesa | receita; valor sempre positivo. meio = conta | cartao (qual foi usado: conta_id ou cartao_id).
    // categoria e meio_nome guardam o nome da época (apagar ou renomear o cadastro depois não muda o passado).
    // status: fora do cartão, pago (debitou/recebeu) ou previsto (a pagar/receber); no cartão, confirmado ou previsto
    //   (parcela futura que ainda precisa aparecer na fatura). Linhas antigas sem status contam como pagas/confirmadas.
    // dia = data da compra (cartão) ou vencimento/data prevista (fora do cartão). pago_em = data em que debitou/recebeu.
    // valor_previsto = valor estimado antes de confirmar. fatura = mês do vencimento da fatura (AAAA-MM).
    // compra_id junta as parcelas de uma compra (parcela de parcelas). serie_id junta os meses de uma despesa que se repete.
    Lancamentos: ['id', 'dia', 'tipo', 'descricao', 'valor', 'categoria_id', 'categoria', 'meio', 'conta_id', 'cartao_id', 'meio_nome', 'obs', 'registrado_em',
      'status', 'pago_em', 'valor_previsto', 'fatura', 'compra_id', 'parcela', 'parcelas', 'serie_id',
      // natureza: vazio = despesa/receita comum | investimento (sai de conta_id e entra em destino_id) | financiamento (parcela de financiamento_id)
      'natureza', 'destino_id', 'financiamento_id',
      // tags: palavras livres separadas por espaço (minúsculas, sem #), para análises além da categoria. obs = campo antigo (até 0.3.0)
      // descricao_banco = texto original da fatura importada (para achar duplicados e lembrar a categoria)
      'tags', 'descricao_banco',
      // juros: parte de um saldo de fatura (natureza saldo_fatura) que é gasto de verdade; o resto é a dívida que passou de uma fatura para outra
      'juros'],
    // uma linha por fatura fechada ou paga (id = fat-<cartão>-<mês>); fatura sem linha = aberta.
    // status = fechada | paga. valor_banco = valor que a pessoa viu no app do banco (para comparar)
    Faturas: ['id', 'cartao_id', 'mes', 'status', 'valor_fechado', 'valor_banco', 'fechada_em', 'valor_pago', 'conta_id', 'pago_em', 'registrado_em',
      // pagamento parcial: restante = o que ficou para as próximas faturas; modo_restante = rotativo | parcelado
      'restante', 'modo_restante'],
    // empréstimos, financiamentos e consórcios. saldo_inicial = saldo devedor no dia saldo_desde, quando a parcela parcela_inicial ainda estava por pagar.
    // saldo devedor = saldo_inicial − parcelas pagas (validadas) a partir de parcela_inicial
    Financiamentos: ['id', 'nome', 'tipo', 'credor', 'saldo_inicial', 'saldo_desde', 'parcela_inicial', 'parcelas', 'valor_parcela', 'vencimento', 'conta_id', 'registrado_em'],
    // escolhas da pessoa (chave/valor; vale a linha mais recente de cada chave)
    Preferencias: ['id', 'chave', 'valor', 'registrado_em'],
  };
  // nome da lista no aparelho para cada aba
  const CHAVES = { Contas: 'contas', Cartoes: 'cartoes', Categorias: 'categorias', Lancamentos: 'lancamentos', Faturas: 'faturas', Financiamentos: 'financiamentos', Preferencias: 'prefs' };
  const NUMEROS = { Lancamentos: ['valor', 'valor_previsto', 'parcela', 'parcelas', 'juros'], Cartoes: ['vencimento'], Contas: ['saldo_inicial'],
    Faturas: ['valor_fechado', 'valor_banco', 'valor_pago', 'restante'], Financiamentos: ['saldo_inicial', 'parcela_inicial', 'parcelas', 'valor_parcela', 'vencimento'] };
  const TEXTOS = { Contas: ['agencia', 'conta'], Cartoes: ['final'] }; // números que precisam continuar texto (zeros à esquerda)
  const DATAS = ['dia', 'pago_em', 'saldo_desde', 'fechada_em'];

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
    gravar(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; /* sem armazenamento */ } },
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
  // espaço do navegador cheio (ele é dividido com os outros apps da família): avisa, uma vez por abertura, em vez de falhar calado
  let avisouEspaco = false;
  let naoCoube = false; // a última gravação no aparelho falhou
  const salvarEstado = () => {
    if (!chaveDados()) return;
    naoCoube = !guardar.gravar(chaveDados(), estado);
    if (!naoCoube || avisouEspaco) return;
    avisouEspaco = true;
    setTimeout(() => alert('O espaço deste navegador está cheio e o Giro não conseguiu salvar no aparelho. ' +
      (ehGoogle() ? 'Mantenha o app aberto, com internet, até os registros subirem para o Drive.' : 'Faça um backup no Perfil antes de fechar o app.')), 0);
  };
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
      // se ainda não saiu para a planilha, basta tirar da fila. Se já saiu (f.enviado), pode ter chegado lá: precisa do "apagar"
      estado.fila = estado.fila.filter((f) => !(f.op === 'add' && !f.enviado && f.item.id === id));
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
      const naFila = {}; estado.fila.forEach((f) => { if (f.op === 'add' && !f.enviado && ids[f.item.id]) naFila[f.item.id] = 1; });
      estado.fila = estado.fila.filter((f) => !(f.op === 'add' && !f.enviado && ids[f.item.id]));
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
      sheets: Object.keys(TABELAS).map((t) => ({ properties: { title: t, gridProperties: { frozenRowCount: 1, columnCount: Math.max(26, TABELAS[t].length) } } })),
    } });
    await google(SHEETS + '/' + nova.spreadsheetId + '/values:batchUpdate', { method: 'POST', body: {
      valueInputOption: 'RAW',
      data: Object.keys(TABELAS).map((t) => ({ range: "'" + t + "'!A1", values: [TABELAS[t]] })),
    } });
    await carregaAbas(nova.spreadsheetId);
  }

  async function carregaAbas(id) {
    const r = await google(SHEETS + '/' + id + '?fields=properties.title,sheets.properties(sheetId,title,gridProperties.columnCount)');
    const abas = {};
    r.sheets.forEach((s) => { abas[s.properties.title] = s.properties.sheetId; });
    // módulo novo no app? cria a aba que falta
    const faltando = Object.keys(TABELAS).filter((t) => !(t in abas));
    if (faltando.length) {
      const add = await google(SHEETS + '/' + id + ':batchUpdate', { method: 'POST', body: {
        requests: faltando.map((t) => ({ addSheet: { properties: { title: t, gridProperties: { frozenRowCount: 1, columnCount: Math.max(26, TABELAS[t].length) } } } })),
      } });
      add.replies.forEach((rep) => { abas[rep.addSheet.properties.title] = rep.addSheet.properties.sheetId; });
      await google(SHEETS + '/' + id + '/values:batchUpdate', { method: 'POST', body: {
        valueInputOption: 'RAW', data: faltando.map((t) => ({ range: "'" + t + "'!A1", values: [TABELAS[t]] })),
      } });
    }
    // aba nova do Google vem com 26 colunas (A a Z): abre espaço antes de escrever numa aba com mais colunas do que isso
    const estreitas = r.sheets.map((s) => s.properties).filter((p) => TABELAS[p.title] && p.gridProperties && p.gridProperties.columnCount < TABELAS[p.title].length);
    if (estreitas.length) {
      await google(SHEETS + '/' + id + ':batchUpdate', { method: 'POST', body: {
        requests: estreitas.map((p) => ({ appendDimension: { sheetId: p.sheetId, dimension: 'COLUMNS', length: TABELAS[p.title].length - p.gridProperties.columnCount } })),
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

  // letra da coluna: 1 = A, 26 = Z, 27 = AA
  const letraColuna = (n) => (n > 26 ? letraColuna(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + (n - 1) % 26);
  const paraLinha = (tabela, item) => TABELAS[tabela].map((c) => (item[c] === undefined ? '' : item[c]));
  function deLinha(tabela, linha) {
    const o = {};
    TABELAS[tabela].forEach((c, i) => { o[c] = linha[i] === undefined ? '' : linha[i]; });
    // se alguém editou a planilha à mão, a data pode ter virado número de série
    DATAS.forEach((c) => { if (typeof o[c] === 'number') o[c] = iso(new Date(Date.UTC(1899, 11, 30) + o[c] * 86400000 + 43200000)); });
    if (typeof o.fatura === 'number') o.fatura = String(o.fatura);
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
      const lerIds = async () => ((await google(SHEETS + '/' + planilha.id + '/values/' + faixa(f.tabela, '!A:A'))).values || []).map((l) => l[0]);
      if (f.op === 'add') {
        // já tentou enviar antes e ficou sem resposta? A linha pode ter chegado: confere para não gravar duas vezes
        let novos = lote;
        if (lote.some((x) => x.enviado)) { const ids = await lerIds(); novos = lote.filter((x) => !x.enviado || ids.indexOf(x.item.id) < 0); }
        // a conferência levou um tempo: o que a pessoa desfez nesse meio-tempo não sobe
        novos = novos.filter((x) => estado.fila.indexOf(x) >= 0);
        if (novos.length) {
          novos.forEach((x) => { x.enviado = true; });
          salvarEstado();
          await google(SHEETS + '/' + planilha.id + '/values/' + faixa(f.tabela, '!A1') + ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS',
            { method: 'POST', body: { values: novos.map((x) => paraLinha(x.tabela, x.item)) } });
        }
      } else {
        // apaga todas as linhas com o id (uma falha antiga de conexão pode ter deixado cópias)
        const apagar = {}; lote.forEach((x) => { apagar[x.id] = 1; });
        const linhas = (await lerIds()).map((id, i) => (i > 0 && apagar[id] ? i : 0)).filter(Boolean).reverse(); // de baixo para cima
        if (linhas.length) {
          await google(SHEETS + '/' + planilha.id + ':batchUpdate', { method: 'POST', body: {
            requests: linhas.map((i) => ({ deleteDimension: { range: { sheetId: planilha.abas[f.tabela], dimension: 'ROWS', startIndex: i, endIndex: i + 1 } } })),
          } });
        }
      }
      // tira da fila exatamente o que foi enviado: a pessoa pode ter mexido na fila durante o envio
      estado.fila = estado.fila.filter((x) => lote.indexOf(x) < 0);
      salvarEstado();
    }
  }

  async function baixarTudo() {
    const nomes = Object.keys(TABELAS);
    const r = await google(SHEETS + '/' + planilha.id + '/values:batchGet?valueRenderOption=UNFORMATTED_VALUE&' +
      nomes.map((t) => 'ranges=' + faixa(t, '!A2:' + letraColuna(TABELAS[t].length))).join('&'));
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
  let editando = false;      // a pessoa digitou algo que ainda não salvou
  let renovarDepois = false; // o acesso venceu com um formulário em uso
  ['input', 'change'].forEach((ev) => document.addEventListener(ev, () => { editando = true; }));
  function terminouEdicao() {
    editando = false;
    if (renovarDepois) { renovarDepois = false; setTimeout(sincronizar, 0); }
  }
  let ultimoErro = '';
  async function sincronizar() {
    if (!ehGoogle() || sincronizando) return;
    if (!navigator.onLine) { atualizarStatus(); return; }
    if (!tokenValido()) {
      // renovar sai desta página: com um formulário em uso, espera a pessoa salvar ou fechar, para não perder o que foi digitado
      if (editando || !$('folha').classList.contains('escondido')) { renovarDepois = true; return; }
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
    terminouEdicao();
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
    } else if (ehLocal() && naoCoube) { txt = 'Não foi salvo: o espaço do navegador está cheio. Faça um backup no Perfil.'; cls = 'pend'; }
    else if (ehLocal() && mostrandoSalvo) { txt = pre + '✓ Salvo neste aparelho'; cls = 'ok'; }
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
    faturas: ['Faturas', 'cartao'],
    importar: ['Importar fatura', 'importar', 'faturas'],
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
    terminouEdicao();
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
    terminouEdicao();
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


  // ---------- Tags ----------
  // Guardadas como texto "mercado viagem-sp" (separadas por espaço). Digitar espaço, vírgula ou Enter vira tag.
  function normTag(t) { return String(t || '').toLowerCase().replace(/^#+/, '').replace(/[,;\s#]+/g, '').slice(0, 30); }
  function tagsDe(l) { return String((l && l.tags) || '').split(/[\s,;]+/).map(normTag).filter(Boolean).filter((t, i, a) => a.indexOf(t) === i); }
  function tagsUsadas() {
    const n = {};
    estado.lancamentos.forEach((l) => tagsDe(l).forEach((t) => { n[t] = (n[t] || 0) + 1; }));
    return Object.keys(n).sort((a, b) => n[b] - n[a] || (a < b ? -1 : 1));
  }
  function campoTags(form, iniciais, antes, aoMudar) {
    const l = el('label', '', 'Tags (opcional)');
    const caixa = el('div', 'tags-campo');
    const inp = el('input'); inp.setAttribute('autocomplete', 'off'); inp.setAttribute('autocapitalize', 'none'); inp.setAttribute('enterkeyhint', 'done');
    inp.placeholder = 'ex.: viagem mercado (espaço separa)';
    l.appendChild(caixa); caixa.appendChild(inp);
    const sug = el('div', 'tags-sug');
    if (antes) form.insertBefore(l, antes); else form.appendChild(l);
    l.after(sug);
    let tags = [];
    function desenharTags() {
      caixa.querySelectorAll('.chip').forEach((x) => x.remove());
      tags.forEach((t) => {
        const ch = el('button', 'chip', '#' + t); ch.type = 'button'; ch.setAttribute('aria-label', 'Tirar a tag ' + t);
        ch.appendChild(el('span', 'chip-x', '×'));
        ch.onpointerdown = (e) => e.preventDefault();
        ch.onclick = (e) => { e.preventDefault(); tags = tags.filter((x) => x !== t); desenharTags(); };
        caixa.insertBefore(ch, inp);
      });
      inp.placeholder = tags.length ? '' : 'ex.: viagem mercado (espaço separa)';
      if (aoMudar) aoMudar(tags.join(' '));
      sug.innerHTML = '';
      const q = normTag(inp.value);
      const op = tagsUsadas().filter((t) => tags.indexOf(t) < 0 && (!q || t.indexOf(q) === 0)).slice(0, 8);
      op.forEach((t) => {
        const b = el('button', 'chip leve', '#' + t); b.type = 'button';
        b.onpointerdown = (e) => e.preventDefault();
        b.onclick = () => { inp.value = ''; add(t); inp.focus(); };
        sug.appendChild(b);
      });
    }
    function add(t) { t = normTag(t); if (t && tags.indexOf(t) < 0) tags.push(t); desenharTags(); }
    function consumir(final) {
      const v = inp.value; const partes = v.split(/[\s,;]+/);
      const resto = final ? '' : partes.pop();
      partes.forEach(add); inp.value = resto; desenharTags();
    }
    inp.addEventListener('input', () => { if (/[\s,;]/.test(inp.value)) consumir(false); else desenharTags(); });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); consumir(true); }
      else if (e.key === 'Backspace' && !inp.value && tags.length) { tags.pop(); desenharTags(); }
    });
    inp.addEventListener('blur', () => consumir(true));
    caixa.onclick = (e) => { if (e.target === caixa) inp.focus(); };
    (Array.isArray(iniciais) ? iniciais : tagsDe({ tags: iniciais })).forEach(add);
    desenharTags();
    return { valor: () => { consumir(true); return tags.join(' '); }, label: l };
  }

  // ---------- Cadastros: contas, cartões e categorias ----------
  const BANCOS = ['Banco do Brasil', 'Bradesco', 'BTG Pactual', 'C6 Bank', 'Caixa', 'Banco do Nordeste', 'Inter', 'Itaú', 'Mercado Pago',
    'Neon', 'Nubank', 'PagBank', 'PicPay', 'Santander', 'Sicoob', 'Sicredi', 'XP'];
  const BANDEIRAS = ['Visa', 'Mastercard', 'Elo', 'American Express', 'Hipercard', 'Diners', 'Outra'];
  const TIPOS = [['despesa', 'Despesa'], ['receita', 'Receita']];
  const MES_CURTO = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const mesCurto = (ym) => { const [a, m] = ym.split('-'); return MES_CURTO[Number(m) - 1] + '/' + a.slice(2); };
  const ultimoDia = (ym) => { const [a, m] = ym.split('-').map(Number); return new Date(a, m, 0).getDate(); };
  const diaNoMes = (ym, d) => ym + '-' + dd(Math.min(Number(d) || 1, ultimoDia(ym)));

  const nomeConta = (c) => c.apelido || c.banco || 'Conta';
  const detalheConta = (c) => [c.apelido ? c.banco : '', c.agencia ? 'ag. ' + c.agencia : '', c.conta ? 'c/c ' + c.conta : ''].filter(Boolean).join(' · ');
  const nomeCartao = (c) => (c.apelido || c.bandeira || 'Cartão') + ' •••• ' + c.final;
  const detalheCartao = (c) => {
    const ct = contaPorId(c.conta_id);
    return [c.apelido ? c.bandeira : '', c.vencimento ? 'vence dia ' + c.vencimento : '', ct ? 'débito em ' + nomeConta(ct) : ''].filter(Boolean).join(' · ');
  };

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
  const contaPorId = (id) => estado.contas.find((c) => c.id === id);
  const cartaoPorId = (id) => estado.cartoes.find((c) => c.id === id);
  const categoriaPorId = (id) => estado.categorias.find((c) => c.id === id);
  const ehInvest = (c) => !!c && c.tipo === 'investimento';
  const contasOrdenadas = () => estado.contas.slice().sort((a, b) => (ehInvest(a) - ehInvest(b)) || ordenarNome(a, b, nomeConta));
  const cartoesOrdenados = () => estado.cartoes.slice().sort((a, b) => ordenarNome(a, b, nomeCartao));
  function opcoesContas(sel, atual, vazio, filtro) {
    sel.innerHTML = '';
    if (vazio !== null) sel.appendChild(Object.assign(el('option', '', vazio || '—'), { value: '' }));
    contasOrdenadas().filter(filtro || (() => true)).forEach((x) => sel.appendChild(Object.assign(el('option', '', nomeConta(x)), { value: x.id })));
    sel.value = Array.from(sel.options).some((o) => o.value === atual) ? atual : (sel.options[0] ? sel.options[0].value : '');
  }

  const CADASTROS = {
    'cad-conta': {
      tabela: 'Contas', novo: 'Nova conta', lista: 'Contas', item: 'conta', uso: 'conta_id',
      legenda: 'Cada conta tem uma data de corte: o saldo no início desse dia. A partir dela o app soma o que entrou e tira o que saiu, inclusive as faturas pagas. O que é mais antigo (ex.: faturas retroativas) fica no histórico sem mudar o saldo. O app não se conecta ao banco e não pede senha.',
      nome: nomeConta, detalhe: (c) => [ehInvest(c) ? 'investimento' : '', detalheConta(c), 'saldo ' + reais(saldoConta(c))].filter(Boolean).join(' · '),
      ordem: (a, b) => ordenarNome(a, b, nomeConta),
      montar(f, i) {
        const banco = campo(f, 'Banco', 'input', { list: 'lista-bancos', maxlength: 40, placeholder: 'ex.: Nubank', required: '', autocomplete: 'off' }, i.banco);
        const dl = el('datalist'); dl.id = 'lista-bancos'; BANCOS.forEach((b) => { const o = el('option'); o.value = b; dl.appendChild(o); }); f.appendChild(dl);
        const duas = el('div', 'duas'); f.appendChild(duas);
        const ag = campo(duas, 'Agência', 'input', { inputmode: 'numeric', maxlength: 10, placeholder: 'ex.: 0001', autocomplete: 'off' }, i.agencia);
        const cc = campo(duas, 'Conta', 'input', { maxlength: 20, placeholder: 'ex.: 12345-6', autocomplete: 'off' }, i.conta);
        const ap = campo(f, 'Apelido (opcional)', 'input', { maxlength: 30, placeholder: 'ex.: Conta salário', autocomplete: 'off' }, i.apelido);
        const tp = campo(f, 'Tipo', 'select', { opcoes: [['corrente', 'Conta corrente / pagamento'], ['investimento', 'Investimento (CDB, Tesouro, poupança…)']] }, i.tipo || 'corrente');
        const duas2 = el('div', 'duas'); f.appendChild(duas2);
        const si = campo(duas2, 'Saldo no início do dia (R$)', 'input', { inputmode: 'decimal', placeholder: '0,00', autocomplete: 'off' }, i.saldo_inicial ? valorParaCampo(i.saldo_inicial) : '');
        const sd = campo(duas2, 'Acompanhar a partir de', 'input', { type: 'date' }, i.saldo_desde || hoje());
        f.appendChild(el('div', 'muted pequeno dica-campo', 'Data de corte: informe o saldo do início desse dia (o fechamento do dia anterior, como aparece no app do banco). Só o que acontecer a partir dela mexe no saldo: lançamentos e faturas mais antigos ficam no histórico. Saldo negativo: use o sinal de menos.'));
        return () => {
          const neg = /^\s*-/.test(si.value);
          const sv = si.value.trim() ? lerValor(si.value.replace('-', '')) : 0;
          const v = { banco: banco.value.trim(), agencia: ag.value.trim(), conta: cc.value.trim(), apelido: ap.value.trim(),
            saldo_inicial: neg ? -sv : sv, saldo_desde: sd.value || hoje(), tipo: tp.value === 'investimento' ? 'investimento' : '' };
          if (!v.banco) { banco.focus(); return 'Informe o banco'; }
          if (isNaN(sv)) { si.focus(); return 'Saldo inicial inválido'; }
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
        const ct = campo(f, 'Conta onde a fatura é debitada', 'select', {}); opcoesContas(ct, i.conta_id, 'Nenhuma (pago à parte)');
        const ap = campo(f, 'Apelido (opcional)', 'input', { maxlength: 30, placeholder: 'ex.: Nubank roxinho', autocomplete: 'off' }, i.apelido);
        return () => {
          const v = { final: fin.value.trim(), vencimento: Math.round(Number(ven.value)), bandeira: ban.value, apelido: ap.value.trim(), conta_id: ct.value };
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

  // ---------- Regras: o que já aconteceu, o que está previsto, faturas e saldos ----------
  const ehCartao = (l) => l.meio === 'cartao';
  const previsto = (l) => l.status === 'previsto';
  // mês em que o lançamento pesa no bolso: no cartão, o mês da fatura; fora dele, o mês da data
  const mesDe = (l) => (ehCartao(l) && l.fatura ? String(l.fatura) : String(l.dia).slice(0, 7));
  const dataReal = (l) => l.pago_em || l.dia;
  const nomeCategoria = (l) => { const c = categoriaPorId(l.categoria_id); return c ? c.nome : l.categoria || 'Sem categoria'; };
  function nomeMeio(l) {
    if (l.natureza === 'investimento') { const a = contaPorId(l.conta_id), b = contaPorId(l.destino_id); return a && b ? nomeConta(a) + ' → ' + nomeConta(b) : l.meio_nome; }
    if (ehCartao(l)) { const c = cartaoPorId(l.cartao_id); return c ? nomeCartao(c) : l.meio_nome; }
    if (l.meio === 'conta') { const c = contaPorId(l.conta_id); return c ? nomeConta(c) : l.meio_nome; }
    return '';
  }
  const ordemLanc = (a, b) => (a.dia === b.dia ? (a.registrado_em < b.registrado_em ? 1 : -1) : a.dia < b.dia ? 1 : -1);
  const doMes = (ym) => estado.lancamentos.filter((l) => mesDe(l) === ym);
  // quanto do lançamento é gasto (ou ganho) do mês. Saldo de fatura (o que ficou de uma fatura paga em parte) já foi
  // contado como gasto nas compras; só os juros dele são gasto novo. (Pagamento de fatura, natureza fatura, só aparece filtrando por conta: lá é saída.)
  const valorGasto = (l) => (l.natureza === 'saldo_fatura' ? Number(l.juros) || 0 : Number(l.valor) || 0);
  // totais: realizado (pago/confirmado) e previsto (a pagar/receber, parcelas a validar)
  function totais(lista) {
    const t = { receita: 0, despesa: 0, receitaPrev: 0, despesaPrev: 0, investido: 0 };
    lista.forEach((l) => {
      if (l.natureza === 'investimento') { // aplicação ou resgate: não é gasto nem ganho, só muda de conta
        if (!previsto(l)) t.investido += (ehInvest(contaPorId(l.destino_id)) ? 1 : -1) * (Number(l.valor) || 0);
        return;
      }
      const k = (l.tipo === 'receita' ? 'receita' : 'despesa') + (previsto(l) ? 'Prev' : '');
      t[k] += valorGasto(l);
    });
    Object.keys(t).forEach((k) => { t[k] = Math.round(t[k] * 100) / 100; });
    t.saldo = Math.round((t.receita - t.despesa) * 100) / 100;
    t.saldoPrev = Math.round((t.receita + t.receitaPrev - t.despesa - t.despesaPrev) * 100) / 100;
    return t;
  }

  // Faturas: cada fatura é o mês do vencimento. Sem linha na aba Faturas = aberta.
  const idFatura = (cartaoId, mes) => 'fat-' + cartaoId + '-' + mes;
  const faturaReg = (cartaoId, mes) => estado.faturas.find((f) => f.id === idFatura(cartaoId, mes));
  const statusFatura = (cartaoId, mes) => { const f = faturaReg(cartaoId, mes); return f ? f.status : 'aberta'; };
  const vencimentoFatura = (cartao, mes) => diaNoMes(mes, cartao.vencimento);
  // fatura em aberto = a seguinte à última fechada; sem nenhuma fechada, a próxima a vencer
  function faturaAberta(cartao) {
    const fechadas = estado.faturas.filter((f) => f.cartao_id === cartao.id).map((f) => f.mes).sort();
    const ym = hoje().slice(0, 7);
    const pelaData = hoje() <= vencimentoFatura(cartao, ym) ? ym : somaMes(ym, 1);
    if (!fechadas.length) return pelaData;
    return somaMes(fechadas[fechadas.length - 1], 1);
  }
  const itensFatura = (cartaoId, mes) => estado.lancamentos.filter((l) => ehCartao(l) && l.cartao_id === cartaoId && mesDe(l) === mes);
  function totalFatura(cartaoId, mes) {
    const t = { confirmado: 0, previsto: 0, n: 0, nPrev: 0 };
    itensFatura(cartaoId, mes).forEach((l) => {
      const v = (Number(l.valor) || 0) * (l.tipo === 'receita' ? -1 : 1); // estorno no cartão abate da fatura
      if (previsto(l)) { t.previsto += v; t.nPrev++; } else { t.confirmado += v; t.n++; }
    });
    t.confirmado = Math.round(t.confirmado * 100) / 100; t.previsto = Math.round(t.previsto * 100) / 100;
    return t;
  }

  // saldo de uma conta: saldo inicial + o que entrou − o que saiu (só o que já aconteceu, a partir do dia do saldo inicial)
  function saldoConta(c) {
    const desde = c.saldo_desde || '';
    let s = Number(c.saldo_inicial) || 0;
    estado.lancamentos.forEach((l) => {
      if (l.conta_id !== c.id || ehCartao(l) || previsto(l) || dataReal(l) < desde) return;
      s += (l.tipo === 'receita' ? 1 : -1) * (Number(l.valor) || 0);
    });
    // investimento: o que saiu de outra conta e entrou nesta
    estado.lancamentos.forEach((l) => { if (l.natureza === 'investimento' && l.destino_id === c.id && !previsto(l) && dataReal(l) >= desde) s += Number(l.valor) || 0; });
    estado.faturas.forEach((f) => { if (f.status === 'paga' && f.conta_id === c.id && (f.pago_em || '') >= desde) s -= Number(f.valor_pago) || 0; });
    return Math.round(s * 100) / 100;
  }

  // ---------- Lançar despesa ou receita (conta, dinheiro, pix…) ----------
  function abrirLancamento(tipoInicial, item, pre) {
    if (item && ehCartao(item)) { abrirCompraCartao(item.cartao_id, item); return; }
    if (item && item.natureza === 'investimento') { abrirInvestimento(item); return; }
    const editar = !!item;
    item = item || pre || {};
    let tipo = item.tipo || tipoInicial || 'despesa';
    let aPagar = editar ? previsto(item) : false;
    abrirFolha(editar ? 'Editar lançamento' : (tipo === 'receita' ? 'Nova receita' : 'Nova despesa'), (c) => {
      const f = el('form', 'formulario'); f.noValidate = true;
      f.appendChild(segmentado(TIPOS, tipo, (v) => { tipo = v; montar(); }));
      const sit = el('div'); f.appendChild(sit);
      const valor = campo(f, 'Valor (R$)', 'input', { inputmode: 'decimal', placeholder: '0,00', autocomplete: 'off', required: '' }, valorParaCampo(item.valor));
      const duas = el('div', 'duas'); f.appendChild(duas);
      const dia = campo(duas, 'Data', 'input', { type: 'date', required: '' }, item.dia || hoje());
      const cat = campo(duas, 'Categoria', 'select', {});
      const desc = campo(f, 'Descrição', 'input', { maxlength: 60, placeholder: 'ex.: Conta de luz', autocomplete: 'off' }, item.descricao);
      const conta = campo(f, 'Conta', 'select', {});
      const repetir = campo(f, 'Repetir nos próximos meses', 'select', { opcoes: [['0', 'Não repetir']].concat([2, 3, 4, 6, 12].map((n) => [String(n - 1), 'Por ' + n + ' meses (este e mais ' + (n - 1) + ')'])) });
      const tg = campoTags(f, item.tags);
      if (item.obs) f.appendChild(el('div', 'muted pequeno obs-antiga', 'Observação antiga: ' + item.obs));
      const dica = el('div', 'muted pequeno dica-campo'); f.appendChild(dica);

      function montar() {
        sit.innerHTML = '';
        sit.appendChild(segmentado(tipo === 'receita' ? [['0', 'Já recebida'], ['1', 'A receber']] : [['0', 'Já paga'], ['1', 'A pagar']], aPagar ? '1' : '0', (v) => { aPagar = v === '1'; montar(); }));
        valor.previousSibling.textContent = aPagar ? 'Valor previsto (R$)' : 'Valor (R$)';
        dia.previousSibling.textContent = aPagar ? 'Vencimento' : 'Data';
        conta.previousSibling.textContent = aPagar ? (tipo === 'receita' ? 'Conta onde vai cair (se souber)' : 'Conta do débito (se souber)') : (tipo === 'receita' ? 'Conta onde caiu' : 'Conta de onde saiu');
        repetir.closest('label').classList.toggle('escondido', editar || !aPagar);
        const catAtual = cat.value || item.categoria_id || '';
        cat.innerHTML = '';
        const cats = estado.categorias.filter((x) => x.tipo === tipo).sort((a, b) => ordenarNome(a, b, (x) => x.nome));
        cat.appendChild(Object.assign(el('option', '', '—'), { value: '' }));
        cats.forEach((x) => cat.appendChild(Object.assign(el('option', '', x.nome), { value: x.id })));
        const antiga = editar && item.categoria_id === catAtual && item.tipo === tipo && !cats.some((x) => x.id === catAtual) && catAtual;
        if (antiga) cat.appendChild(Object.assign(el('option', '', (item.categoria || 'Categoria') + ' (apagada)'), { value: catAtual }));
        cat.value = cats.some((x) => x.id === catAtual) || antiga ? catAtual : '';
        opcoesContas(conta, conta.value || item.conta_id || (aPagar ? '' : pref('ultima_conta', '')), aPagar ? 'Ainda não sei' : 'Dinheiro / nenhuma conta');
        dica.textContent = aPagar ? 'Quando debitar (ou cair), toque no lançamento e em Confirmar para ajustar o valor e a conta. Só então ele mexe no saldo.'
          : !estado.contas.length ? 'Dica: cadastre suas contas no Início › Cadastro para acompanhar o saldo.' : '';
      }
      montar();

      const botoes = el('div', 'form-botoes espaco-cima');
      if (editar) {
        const apagar = el('button', 'cinza perigo', 'Apagar'); apagar.type = 'button';
        apagar.onclick = () => {
          const futuros = item.serie_id ? estado.lancamentos.filter((x) => x.serie_id === item.serie_id && x.id !== item.id && previsto(x) && x.dia > item.dia) : [];
          if (futuros.length && confirm('Apagar também os ' + futuros.length + ' próximos meses previstos desta despesa? (Cancelar = apagar só este)')) {
            emLoteDe(() => futuros.forEach((x) => remover('Lancamentos', x.id)));
          } else if (!futuros.length && !confirm('Apagar este lançamento de ' + reais(item.valor) + '?')) return;
          remover('Lancamentos', item.id); fecharFolha(); salvou('Lançamento apagado');
        };
        botoes.appendChild(apagar);
        if (previsto(item)) {
          const conf = el('button', 'cinza', 'Confirmar'); conf.type = 'button';
          conf.onclick = () => abrirConfirmar(item);
          botoes.appendChild(conf);
        }
      }
      const ok = el('button', 'primario', editar ? 'Salvar' : 'Lançar'); ok.type = 'submit'; botoes.appendChild(ok);
      f.appendChild(botoes);

      f.onsubmit = (e) => {
        e.preventDefault();
        const v = lerValor(valor.value);
        if (!(v > 0)) { avisar('Informe um valor maior que zero'); valor.focus(); return; }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dia.value)) { avisar('Informe a data'); dia.focus(); return; }
        const ct = categoriaPorId(cat.value);
        const base = {
          tipo, descricao: desc.value.trim(), valor: v,
          categoria_id: cat.value, categoria: ct ? ct.nome : (cat.value === item.categoria_id ? item.categoria : ''),
          meio: conta.value ? 'conta' : '', conta_id: conta.value, cartao_id: '', obs: item.obs || '', tags: tg.valor(),
          status: aPagar ? 'previsto' : 'pago', pago_em: aPagar ? '' : (editar && item.pago_em ? item.pago_em : dia.value),
          valor_previsto: aPagar ? v : (item.valor_previsto || ''), fatura: '', compra_id: '', parcela: '', parcelas: '',
          serie_id: item.serie_id || '', registrado_em: new Date().toISOString(),
        };
        if (!aPagar && base.pago_em !== dia.value) base.pago_em = dia.value;
        const novo = Object.assign({}, editar ? item : {}, { id: editar ? item.id : novoId(), dia: dia.value }, base);
        novo.meio_nome = nomeMeio(novo) || '';
        if (!aPagar && conta.value) definirPref('ultima_conta', conta.value);
        const extras = Number(repetir.value) || 0;
        if (editar) substituirVarios('Lancamentos', [novo]);
        else if (extras) {
          novo.serie_id = novoId();
          emLoteDe(() => {
            registrar('Lancamentos', novo);
            for (let i = 1; i <= extras; i++) {
              const ym = somaMes(dia.value.slice(0, 7), i);
              registrar('Lancamentos', Object.assign({}, novo, { id: novoId(), dia: diaNoMes(ym, dia.value.slice(8, 10)) }));
            }
          });
        } else registrar('Lancamentos', novo);
        if (secao === 'lancamentos') mesTela = novo.dia.slice(0, 7);
        fecharFolha();
        salvou((tipo === 'receita' ? 'Receita ' : 'Despesa ') + reais(v) + (editar ? ' salva' : aPagar ? ' prevista' + (extras ? ' por ' + (extras + 1) + ' meses' : '') : ' lançada'));
      };
      c.appendChild(f);
      if (!editar) setTimeout(() => valor.focus(), 80);
    });
  }

  // confirmar um previsto: o valor certo, a data e a conta em que debitou (ou caiu). A partir daí entra no saldo.
  function abrirConfirmar(l) {
    const rec = l.tipo === 'receita';
    abrirFolha(rec ? 'Confirmar recebimento' : 'Confirmar pagamento', (c) => {
      c.appendChild(el('p', 'muted pequeno', (l.descricao || nomeCategoria(l)) + ' · previsto ' + reais(l.valor_previsto || l.valor) + ' para ' + diaCurto(l.dia) + '.'));
      const f = el('form', 'formulario'); f.noValidate = true;
      const valor = campo(f, rec ? 'Valor recebido (R$)' : 'Valor debitado (R$)', 'input', { inputmode: 'decimal', autocomplete: 'off' }, valorParaCampo(l.valor));
      const data = campo(f, rec ? 'Data em que caiu' : 'Data do débito', 'input', { type: 'date' }, l.dia <= hoje() ? l.dia : hoje());
      const conta = campo(f, rec ? 'Conta onde caiu' : 'Conta do débito', 'select', {});
      opcoesContas(conta, l.conta_id || pref('ultima_conta', ''), 'Dinheiro / nenhuma conta');
      const ok = el('button', 'primario largo espaco-cima', 'Confirmar'); ok.type = 'submit'; f.appendChild(ok);
      f.onsubmit = (e) => {
        e.preventDefault();
        const v = lerValor(valor.value);
        if (!(v > 0)) { avisar('Informe o valor'); valor.focus(); return; }
        const novo = Object.assign({}, l, { valor: v, valor_previsto: l.valor_previsto || l.valor, pago_em: data.value || hoje(), status: 'pago',
          meio: conta.value ? 'conta' : '', conta_id: conta.value, registrado_em: new Date().toISOString() });
        novo.meio_nome = nomeMeio(novo) || '';
        if (conta.value) definirPref('ultima_conta', conta.value);
        substituirVarios('Lancamentos', [novo]);
        fecharFolha(); salvou((rec ? 'Recebimento' : 'Pagamento') + ' de ' + reais(v) + ' confirmado');
      };
      c.appendChild(f);
    });
  }

  // ---------- Compra no cartão (com parcelas) ----------
  // Parcela "3 de 4" na fatura escolhida: as parcelas 1 e 2 vão para as duas faturas anteriores (já confirmadas)
  // e a 4 para a fatura seguinte, como prevista (para conferir quando a fatura fechar).
  function opcoesFatura(sel, cartao, atual) {
    sel.innerHTML = '';
    if (!cartao) { sel.appendChild(Object.assign(el('option', '', 'Escolha o cartão'), { value: '' })); return; }
    const ab = faturaAberta(cartao);
    const meses = []; for (let i = -6; i <= 3; i++) meses.push(somaMes(ab, i));
    if (atual && meses.indexOf(atual) < 0) {
      // fatura antiga (ex.: PDF importado): mostra os meses em volta dela também
      for (let x = somaMes(atual < ab ? atual : somaMes(ab, 3), atual < ab ? -2 : 1); x <= somaMes(atual > ab ? atual : somaMes(ab, -6), 2) && meses.length < 40; x = somaMes(x, 1)) if (meses.indexOf(x) < 0) meses.push(x);
    }
    meses.sort().forEach((m) => {
      const st = statusFatura(cartao.id, m);
      const txt = mesCurto(m) + ' · vence ' + diaCurto(vencimentoFatura(cartao, m)) + (m === ab ? ' · em aberto' : st === 'fechada' ? ' · fechada' : st === 'paga' ? ' · paga' : '');
      sel.appendChild(Object.assign(el('option', '', txt), { value: m }));
    });
    sel.value = atual && meses.indexOf(atual) >= 0 ? atual : ab;
  }

  function abrirCompraCartao(cartaoId, item, pre) {
    const editar = !!item;
    item = item || pre || {};
    if (!estado.cartoes.length) { avisar('Cadastre um cartão primeiro'); irPara('cad-cartao'); return; }
    let tipo = item.tipo || 'despesa';
    let comoTotal = false;
    abrirFolha(editar ? 'Editar compra no cartão' : 'Compra no cartão', (c) => {
      const f = el('form', 'formulario'); f.noValidate = true;
      const cart = campo(f, 'Cartão', 'select', { opcoes: cartoesOrdenados().map((x) => [x.id, nomeCartao(x)]) },
        item.cartao_id || cartaoId || pref('ultimo_cartao', '') || cartoesOrdenados()[0].id);
      if (!cartaoPorId(cart.value)) cart.value = cartoesOrdenados()[0].id;
      const duas = el('div', 'duas'); f.appendChild(duas);
      const dia = campo(duas, 'Data da compra', 'input', { type: 'date', required: '' }, item.dia || hoje());
      const cat = campo(duas, 'Categoria', 'select', {});
      const desc = campo(f, 'Descrição', 'input', { maxlength: 60, placeholder: 'ex.: Farmácia', autocomplete: 'off' }, item.descricao);
      // parcela atual / total
      const parc = el('div', 'duas'); f.appendChild(parc);
      const pAt = campo(parc, 'Parcela atual', 'input', { type: 'number', inputmode: 'numeric', min: 1, max: 48 }, item.parcela || 1);
      const pTot = campo(parc, 'Total de parcelas', 'input', { type: 'number', inputmode: 'numeric', min: 1, max: 48 }, item.parcelas || 1);
      const segValor = el('div'); f.appendChild(segValor);
      const valor = campo(f, 'Valor da parcela (R$)', 'input', { inputmode: 'decimal', placeholder: '0,00', autocomplete: 'off', required: '' }, valorParaCampo(item.valor));
      const fat = campo(f, 'Fatura desta parcela', 'select', {});
      const tg = campoTags(f, item.tags);
      const obs = tg.label;
      if (item.obs) f.appendChild(el('div', 'muted pequeno obs-antiga', 'Observação antiga: ' + item.obs));
      const resumoBox = el('div', 'resumo-parcelas'); f.appendChild(resumoBox);
      let est = null;
      if (editar) {
        const lbl = el('label', 'marcar'); est = el('input'); est.type = 'checkbox'; est.checked = !previsto(item);
        lbl.appendChild(est); lbl.appendChild(document.createTextNode(' Já apareceu na fatura (confirmada)')); f.insertBefore(lbl, obs.closest('label'));
        [pAt, pTot].forEach((x) => { x.disabled = true; });
      }
      const tipoBox = el('label', 'marcar'); const estorno = el('input'); estorno.type = 'checkbox'; estorno.checked = tipo === 'receita';
      tipoBox.appendChild(estorno); tipoBox.appendChild(document.createTextNode(' É estorno ou crédito (abate da fatura)')); f.insertBefore(tipoBox, obs.closest('label'));
      estorno.onchange = () => { tipo = estorno.checked ? 'receita' : 'despesa'; montarCats(); atualizar(); };

      function montarCats() {
        const catAtual = cat.value || item.categoria_id || '';
        cat.innerHTML = '';
        const cats = estado.categorias.filter((x) => x.tipo === tipo).sort((a, b) => ordenarNome(a, b, (x) => x.nome));
        cat.appendChild(Object.assign(el('option', '', '—'), { value: '' }));
        cats.forEach((x) => cat.appendChild(Object.assign(el('option', '', x.nome), { value: x.id })));
        cat.value = cats.some((x) => x.id === catAtual) ? catAtual : '';
      }
      montarCats();
      opcoesFatura(fat, cartaoPorId(cart.value), item.fatura || '');
      cart.onchange = () => { opcoesFatura(fat, cartaoPorId(cart.value), ''); atualizar(); };

      const nAt = () => Math.max(1, Math.round(Number(pAt.value) || 1));
      const nTot = () => Math.max(nAt(), Math.round(Number(pTot.value) || 1));
      function valores() {
        const v = lerValor(valor.value); const n = nTot();
        if (!(v > 0)) return null;
        if (!comoTotal || editar) return Array(n).fill(v);
        const cent = Math.round(v * 100); const b = Math.floor(cent / n);
        return Array.from({ length: n }, (x, i) => (b + (i < cent - b * n ? 1 : 0)) / 100); // os centavos que sobram vão nas primeiras
      }
      function atualizar() {
        const n = nTot();
        segValor.innerHTML = '';
        if (n > 1 && !editar) segValor.appendChild(segmentado([['p', 'Valor da parcela'], ['t', 'Valor total']], comoTotal ? 't' : 'p', (v) => { comoTotal = v === 't'; atualizar(); }));
        valor.previousSibling.textContent = n > 1 && comoTotal && !editar ? 'Valor total da compra (R$)' : 'Valor da parcela (R$)';
        resumoBox.innerHTML = '';
        const vs = valores(); const F = fat.value;
        if (editar || n < 2 || !vs || !F) return;
        const k = nAt();
        const linhas = [];
        for (let i = 1; i <= n; i++) {
          const m = somaMes(F, i - k);
          linhas.push([i + '/' + n, mesCurto(m), reais(vs[i - 1]), i > k ? 'prevista' : i === k ? 'esta fatura' : 'já confirmada']);
        }
        const t = el('table', 'tabela'); const tb = el('tbody');
        linhas.forEach((r) => { const tr = el('tr'); r.forEach((x, j) => tr.appendChild(el('td', j === 2 ? 'num' : j === 3 ? 'muted' : '', x))); tb.appendChild(tr); });
        t.appendChild(tb);
        resumoBox.appendChild(el('div', 'sub-rotulo', 'Como fica'));
        resumoBox.appendChild(t);
        resumoBox.appendChild(el('div', 'muted pequeno', 'Parcelas anteriores entram nas faturas passadas. As próximas ficam previstas até você conferir a fatura.'));
      }
      [pAt, pTot, valor].forEach((x) => x.addEventListener('input', atualizar));
      fat.addEventListener('change', atualizar);
      atualizar();

      const botoes = el('div', 'form-botoes espaco-cima');
      if (editar) {
        const apagar = el('button', 'cinza perigo', 'Apagar'); apagar.type = 'button';
        apagar.onclick = () => {
          const irmas = item.compra_id ? estado.lancamentos.filter((x) => x.compra_id === item.compra_id && x.id !== item.id) : [];
          if (irmas.length && confirm('Apagar a compra inteira (' + (irmas.length + 1) + ' parcelas)? Cancelar = escolher apagar só esta parcela.')) {
            emLoteDe(() => irmas.forEach((x) => remover('Lancamentos', x.id)));
          } else if (!confirm('Apagar ' + (item.parcelas > 1 ? 'só a parcela ' + item.parcela + '/' + item.parcelas : 'esta compra') + ' de ' + reais(item.valor) + '?')) return;
          remover('Lancamentos', item.id); fecharFolha(); salvou('Compra apagada');
        };
        botoes.appendChild(apagar);
      }
      const ok = el('button', 'primario', editar ? 'Salvar' : 'Lançar'); ok.type = 'submit'; botoes.appendChild(ok);
      f.appendChild(botoes);

      f.onsubmit = (e) => {
        e.preventDefault();
        const vs = valores();
        if (!vs) { avisar('Informe um valor maior que zero'); valor.focus(); return; }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dia.value)) { avisar('Informe a data da compra'); dia.focus(); return; }
        if (!fat.value) { avisar('Escolha a fatura'); return; }
        const cartao = cartaoPorId(cart.value);
        const ct = categoriaPorId(cat.value);
        const agora = new Date().toISOString();
        const comum = {
          dia: dia.value, tipo, descricao: desc.value.trim(), categoria_id: cat.value, categoria: ct ? ct.nome : (cat.value === item.categoria_id ? item.categoria : ''),
          meio: 'cartao', conta_id: '', cartao_id: cartao.id, meio_nome: nomeCartao(cartao), obs: item.obs || '', tags: tg.valor(), pago_em: '', valor_previsto: '', serie_id: '', registrado_em: agora,
        };
        definirPref('ultimo_cartao', cartao.id);
        if (editar) {
          const novo = Object.assign({}, item, comum, { valor: vs[0], fatura: fat.value, status: est.checked ? 'confirmado' : 'previsto' });
          // descrição, categoria e cartão valem para todas as parcelas da compra
          const irmas = item.compra_id ? estado.lancamentos.filter((x) => x.compra_id === item.compra_id && x.id !== item.id)
            .map((x) => Object.assign({}, x, { descricao: comum.descricao, categoria_id: comum.categoria_id, categoria: comum.categoria, cartao_id: comum.cartao_id, meio_nome: comum.meio_nome, tags: comum.tags, tipo, registrado_em: agora })) : [];
          substituirVarios('Lancamentos', [novo].concat(irmas));
          fecharFolha(); salvou('Compra salva'); return;
        }
        const n = nTot(), k = nAt(), compra = novoId();
        emLoteDe(() => {
          for (let i = 1; i <= n; i++) {
            registrar('Lancamentos', Object.assign({}, comum, {
              id: novoId(), valor: vs[i - 1], fatura: somaMes(fat.value, i - k), status: i > k ? 'previsto' : 'confirmado',
              compra_id: n > 1 ? compra : '', parcela: n > 1 ? i : '', parcelas: n > 1 ? n : '',
            }));
          }
        });
        fecharFolha();
        salvou('Compra de ' + reais(vs.reduce((a, b) => a + b, 0)) + (n > 1 ? ' em ' + n + 'x' : '') + ' lançada');
      };
      c.appendChild(f);
      if (!editar) setTimeout(() => valor.focus(), 80);
    });
  }
  $('h-despesa').onclick = () => abrirEscolhaDespesa();
  $('h-receita').onclick = () => abrirLancamento('receita');
  $('l-novo').onclick = () => abrirEscolhaDespesa();
  $('l-novo-receita').onclick = () => abrirLancamento('receita');

  // ---------- Despesa: escolher o tipo ----------
  const TIPOS_DESPESA = [
    ['debito', 'conta', 'Débito', 'Pix, pagamento, transferência ou saque. Sai do saldo da conta.'],
    ['cartao', 'cartao', 'Cartão de crédito', 'Compra à vista ou parcelada, na fatura do cartão.'],
    ['investimento', 'invest', 'Investimento', 'Sai da conta e entra na sua conta de investimento.'],
    ['financiamento', 'financ', 'Empréstimos e financiamentos', 'Parcelas de empréstimo, financiamento ou consórcio, com o saldo devedor.'],
  ];
  function abrirEscolhaDespesa() {
    abrirFolha('Nova despesa', (c) => {
      const box = el('div', 'lista-modulos escolha-despesa');
      TIPOS_DESPESA.forEach(([id, ic, nome, desc]) => {
        const b = el('button', 'modulo'); b.type = 'button';
        b.innerHTML = '<svg><use href="#i-' + ic + '"/></svg>';
        const t = el('div', 'mod-txt'); t.appendChild(el('b', '', nome)); t.appendChild(el('small', '', desc)); b.appendChild(t);
        b.appendChild(el('span', 'marca-escolha', '›'));
        b.onclick = () => {
          fecharFolha();
          if (id === 'debito') abrirLancamento('despesa');
          else if (id === 'cartao') abrirCompraCartao();
          else if (id === 'investimento') abrirInvestimento();
          else abrirFinanciamentos();
        };
        box.appendChild(b);
      });
      c.appendChild(box);
    });
  }

  // ---------- Investimento: aplicação (conta → investimento) ou resgate (investimento → conta) ----------
  function abrirInvestimento(item) {
    const editar = !!item;
    item = item || {};
    const invs = estado.contas.filter(ehInvest), corr = estado.contas.filter((x) => !ehInvest(x));
    if (!invs.length || !corr.length) {
      abrirFolha('Investimento', (c) => {
        c.appendChild(el('p', 'muted', !invs.length ? 'Cadastre primeiro a conta de investimento (em Contas, escolha o tipo Investimento). O saldo dela mostra quanto você tem investido.'
          : 'Cadastre primeiro a conta corrente de onde sai o dinheiro.'));
        const b = el('button', 'primario largo', 'Cadastrar conta'); b.type = 'button';
        b.onclick = () => { fecharFolha(); irPara('cad-conta'); abrirCadastro(CADASTROS['cad-conta']); };
        c.appendChild(b);
      });
      return;
    }
    let resgate = editar ? ehInvest(contaPorId(item.conta_id)) : false;
    abrirFolha(editar ? 'Editar investimento' : 'Investimento', (c) => {
      const f = el('form', 'formulario'); f.noValidate = true;
      f.appendChild(segmentado([['0', 'Aplicar'], ['1', 'Resgatar']], resgate ? '1' : '0', (v) => { resgate = v === '1'; montar(); }));
      const valor = campo(f, 'Valor (R$)', 'input', { inputmode: 'decimal', placeholder: '0,00', autocomplete: 'off' }, valorParaCampo(item.valor));
      const dia = campo(f, 'Data', 'input', { type: 'date' }, item.dia || hoje());
      const de = campo(f, 'Sai de', 'select', {});
      const para = campo(f, 'Entra em', 'select', {});
      const desc = campo(f, 'Descrição (opcional)', 'input', { maxlength: 60, placeholder: 'ex.: CDB 110%', autocomplete: 'off' }, item.descricao);
      function montar() {
        opcoesContas(de, item.conta_id || pref(resgate ? 'ultimo_invest' : 'ultima_conta', ''), null, (x) => ehInvest(x) === resgate);
        opcoesContas(para, item.destino_id || pref(resgate ? 'ultima_conta' : 'ultimo_invest', ''), null, (x) => ehInvest(x) !== resgate);
      }
      montar();
      const botoes = el('div', 'form-botoes espaco-cima');
      if (editar) {
        const ap = el('button', 'cinza perigo', 'Apagar'); ap.type = 'button';
        ap.onclick = () => { if (!confirm('Apagar este investimento de ' + reais(item.valor) + '?')) return; remover('Lancamentos', item.id); fecharFolha(); salvou('Investimento apagado'); };
        botoes.appendChild(ap);
      }
      const ok = el('button', 'primario', editar ? 'Salvar' : (resgate ? 'Resgatar' : 'Aplicar')); ok.type = 'submit'; botoes.appendChild(ok);
      f.appendChild(botoes);
      f.onsubmit = (e) => {
        e.preventDefault();
        const v = lerValor(valor.value);
        if (!(v > 0)) { avisar('Informe o valor'); valor.focus(); return; }
        if (!de.value || !para.value || de.value === para.value) { avisar('Escolha as duas contas'); return; }
        const novo = Object.assign({}, item, {
          id: editar ? item.id : novoId(), dia: dia.value || hoje(), tipo: 'despesa', descricao: desc.value.trim(), valor: v,
          categoria_id: '', categoria: resgate ? 'Resgate' : 'Investimento', meio: 'conta', conta_id: de.value, cartao_id: '', obs: '',
          status: 'pago', pago_em: dia.value || hoje(), valor_previsto: '', fatura: '', compra_id: '', parcela: '', parcelas: '', serie_id: '',
          natureza: 'investimento', destino_id: para.value, financiamento_id: '', registrado_em: new Date().toISOString(),
        });
        novo.meio_nome = nomeConta(contaPorId(de.value)) + ' → ' + nomeConta(contaPorId(para.value));
        definirPref(resgate ? 'ultimo_invest' : 'ultima_conta', de.value);
        definirPref(resgate ? 'ultima_conta' : 'ultimo_invest', para.value);
        if (editar) substituirVarios('Lancamentos', [novo]); else registrar('Lancamentos', novo);
        fecharFolha(); salvou((resgate ? 'Resgate de ' : 'Aplicação de ') + reais(v));
      };
      c.appendChild(f);
      if (!editar) setTimeout(() => valor.focus(), 80);
    });
  }

  // ---------- Empréstimos e financiamentos ----------
  const TIPOS_FIN = ['Financiamento', 'Empréstimo', 'Consórcio', 'Outro'];
  const finPorId = (id) => estado.financiamentos.find((x) => x.id === id);
  const parcelasFin = (fin) => estado.lancamentos.filter((l) => l.financiamento_id === fin.id).sort((a, b) => (Number(a.parcela) || 0) - (Number(b.parcela) || 0));
  function saldoDevedor(fin) {
    let s = Number(fin.saldo_inicial) || 0;
    parcelasFin(fin).forEach((l) => { if (!previsto(l) && (Number(l.parcela) || 0) >= (Number(fin.parcela_inicial) || 1)) s -= Number(l.valor) || 0; });
    return Math.max(0, Math.round(s * 100) / 100);
  }
  const proximaParcela = (fin) => parcelasFin(fin).find(previsto);
  const nomeFin = (fin) => fin.nome || fin.tipo || 'Financiamento';

  function abrirFinanciamentos() {
    abrirFolha('Empréstimos e financiamentos', (c) => {
      const lista = estado.financiamentos.slice().sort((a, b) => ordenarNome(a, b, nomeFin));
      if (lista.length) {
        c.appendChild(el('div', 'sub-rotulo', 'Escolha para validar uma parcela'));
        const ul = el('ul');
        lista.forEach((fin) => {
          const px = proximaParcela(fin);
          const li = el('li', 'item-clica'); const t = el('div', 'item-txt');
          t.appendChild(el('span', 'ml', nomeFin(fin)));
          t.appendChild(el('small', '', 'saldo devedor ' + reais(saldoDevedor(fin)) + (px ? ' · próxima ' + px.parcela + '/' + px.parcelas + ' em ' + diaCurto(px.dia) : ' · quitado')));
          li.appendChild(t); li.appendChild(el('span', 'marca-escolha', '›'));
          li.onclick = () => abrirFinanciamento(fin);
          ul.appendChild(li);
        });
        c.appendChild(ul);
      } else c.appendChild(el('p', 'muted pequeno', 'Cadastre o empréstimo ou financiamento uma vez: o app lança as parcelas que já foram pagas e as próximas, para você validar no vencimento.'));
      const b = el('button', 'primario largo com-icone espaco-cima', ''); b.type = 'button';
      b.innerHTML = '<svg><use href="#i-mais"/></svg>Novo empréstimo ou financiamento';
      b.onclick = () => abrirFormFinanciamento();
      c.appendChild(b);
    });
  }

  function abrirFormFinanciamento(fin) {
    const editar = !!fin;
    fin = fin || {};
    abrirFolha(editar ? 'Editar ' + nomeFin(fin).toLowerCase() : 'Novo empréstimo ou financiamento', (c) => {
      const f = el('form', 'formulario'); f.noValidate = true;
      const nome = campo(f, 'Nome', 'input', { maxlength: 40, placeholder: 'ex.: Financiamento do carro', autocomplete: 'off' }, fin.nome);
      const duas = el('div', 'duas'); f.appendChild(duas);
      const tipo = campo(duas, 'Tipo', 'select', { opcoes: TIPOS_FIN }, fin.tipo || 'Financiamento');
      const credor = campo(duas, 'Banco ou empresa', 'input', { list: 'lista-bancos-fin', maxlength: 40, autocomplete: 'off' }, fin.credor);
      const dl = el('datalist'); dl.id = 'lista-bancos-fin'; BANCOS.forEach((x) => { const o = el('option'); o.value = x; dl.appendChild(o); }); f.appendChild(dl);
      const saldo = campo(f, 'Saldo devedor hoje (R$)', 'input', { inputmode: 'decimal', placeholder: '0,00', autocomplete: 'off' }, editar ? valorParaCampo(saldoDevedor(fin)) : '');
      f.appendChild(el('div', 'muted pequeno dica-campo', 'O valor que falta pagar, como aparece no app do banco. As parcelas que você validar daqui para frente são descontadas dele.'));
      let pAt, pTot, valor, venc, primeira;
      if (!editar) {
        const d2 = el('div', 'duas'); f.appendChild(d2);
        pAt = campo(d2, 'Próxima parcela a pagar', 'input', { type: 'number', inputmode: 'numeric', min: 1, max: 600, placeholder: 'ex.: 6' }, 1);
        pTot = campo(d2, 'Total de parcelas', 'input', { type: 'number', inputmode: 'numeric', min: 1, max: 600, placeholder: 'ex.: 10' }, '');
        const d3 = el('div', 'duas'); f.appendChild(d3);
        valor = campo(d3, 'Valor da parcela (R$)', 'input', { inputmode: 'decimal', placeholder: '0,00', autocomplete: 'off' });
        venc = campo(d3, 'Dia de vencimento', 'input', { type: 'number', inputmode: 'numeric', min: 1, max: 31, placeholder: 'ex.: 5' });
        primeira = campo(f, 'Vencimento da próxima parcela', 'input', { type: 'date' });
        venc.addEventListener('input', () => {
          const d = Math.round(Number(venc.value)); if (!(d >= 1 && d <= 31)) return;
          const ym = hoje().slice(0, 7); const v = diaNoMes(ym, d);
          primeira.value = v >= hoje() ? v : diaNoMes(somaMes(ym, 1), d);
        });
      }
      const conta = campo(f, 'Conta do débito', 'select', {}); opcoesContas(conta, fin.conta_id || pref('ultima_conta', ''), 'Ainda não sei', (x) => !ehInvest(x));
      const resumoBox = el('div', 'muted pequeno'); f.appendChild(resumoBox);
      if (!editar) {
        const atualizar = () => {
          const k = Math.round(Number(pAt.value)) || 1, n = Math.round(Number(pTot.value)) || 0;
          resumoBox.textContent = n >= k ? (k > 1 ? 'As parcelas 1 a ' + (k - 1) + ' entram como já pagas (histórico, sem mexer no saldo devedor). ' : '') +
            'As parcelas ' + k + ' a ' + n + ' ficam a pagar, uma por mês, para você validar no vencimento.' : '';
        };
        [pAt, pTot].forEach((x) => x.addEventListener('input', atualizar));
      }
      const botoes = el('div', 'form-botoes espaco-cima');
      if (editar) {
        const ap = el('button', 'cinza perigo', 'Apagar'); ap.type = 'button';
        ap.onclick = () => {
          if (!confirm('Apagar ' + nomeFin(fin) + ' e todas as suas parcelas?')) return;
          emLoteDe(() => parcelasFin(fin).forEach((l) => remover('Lancamentos', l.id)));
          remover('Financiamentos', fin.id); fecharFolha(); salvou('Apagado');
        };
        botoes.appendChild(ap);
      }
      const ok = el('button', 'primario', editar ? 'Salvar' : 'Cadastrar'); ok.type = 'submit'; botoes.appendChild(ok);
      f.appendChild(botoes);
      f.onsubmit = (e) => {
        e.preventDefault();
        const sd = lerValor(saldo.value);
        if (!(sd >= 0) || !saldo.value.trim()) { avisar('Informe o saldo devedor'); saldo.focus(); return; }
        const agora = new Date().toISOString();
        if (editar) {
          // corrigir o saldo devedor: passa a contar a partir de hoje, a partir da próxima parcela a pagar
          const px = proximaParcela(fin);
          const novo = Object.assign({}, fin, { nome: nome.value.trim(), tipo: tipo.value, credor: credor.value.trim(), conta_id: conta.value, registrado_em: agora });
          if (sd !== saldoDevedor(fin)) Object.assign(novo, { saldo_inicial: sd, saldo_desde: hoje(), parcela_inicial: px ? Number(px.parcela) : (Number(fin.parcelas) || 0) + 1 });
          substituirVarios('Financiamentos', [novo]);
          // parcelas ainda a pagar passam a usar a conta escolhida
          const prev = parcelasFin(fin).filter(previsto).map((l) => Object.assign({}, l, { conta_id: conta.value, meio: conta.value ? 'conta' : '', descricao: novo.nome || l.descricao, registrado_em: agora }));
          prev.forEach((l) => { l.meio_nome = nomeMeio(l) || ''; });
          if (prev.length) substituirVarios('Lancamentos', prev);
          fecharFolha(); salvou('Alteração salva'); return;
        }
        const k = Math.round(Number(pAt.value)) || 1, n = Math.round(Number(pTot.value)) || 0;
        const vp = lerValor(valor.value), dv = Math.round(Number(venc.value));
        if (!(n >= k)) { avisar('O total de parcelas deve ser maior ou igual à próxima'); pTot.focus(); return; }
        if (!(vp > 0)) { avisar('Informe o valor da parcela'); valor.focus(); return; }
        if (!(dv >= 1 && dv <= 31)) { avisar('Dia de vencimento entre 1 e 31'); venc.focus(); return; }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(primeira.value)) { avisar('Informe o vencimento da próxima parcela'); primeira.focus(); return; }
        const novo = { id: novoId(), nome: nome.value.trim() || tipo.value, tipo: tipo.value, credor: credor.value.trim(), saldo_inicial: sd, saldo_desde: hoje(),
          parcela_inicial: k, parcelas: n, valor_parcela: vp, vencimento: dv, conta_id: conta.value, registrado_em: agora };
        if (conta.value) definirPref('ultima_conta', conta.value);
        emLoteDe(() => {
          registrar('Financiamentos', novo);
          const ym0 = primeira.value.slice(0, 7);
          for (let i = 1; i <= n; i++) {
            const dia = i === k ? primeira.value : diaNoMes(somaMes(ym0, i - k), dv);
            const l = { id: novoId(), dia, tipo: 'despesa', descricao: novo.nome, valor: vp, categoria_id: '', categoria: 'Empréstimos e financiamentos',
              meio: i < k ? '' : (conta.value ? 'conta' : ''), conta_id: i < k ? '' : conta.value, cartao_id: '', obs: i < k ? 'já paga antes do cadastro' : '',
              status: i < k ? 'pago' : 'previsto', pago_em: i < k ? dia : '', valor_previsto: vp, fatura: '', compra_id: '', parcela: i, parcelas: n, serie_id: '',
              natureza: 'financiamento', destino_id: '', financiamento_id: novo.id, registrado_em: agora };
            l.meio_nome = nomeMeio(l) || '';
            registrar('Lancamentos', l);
          }
        });
        fecharFolha(); salvou(novo.nome + ' cadastrado');
      };
      c.appendChild(f);
    });
  }

  function abrirFinanciamento(fin) {
    abrirFolha(nomeFin(fin), (c) => {
      const topo = el('div', 'fatura-total'); topo.appendChild(el('small', 'muted', 'Saldo devedor')); topo.appendChild(el('b', '', reais(saldoDevedor(fin))));
      c.appendChild(topo);
      const pagas = parcelasFin(fin).filter((l) => !previsto(l)).length;
      c.appendChild(el('p', 'muted pequeno', [fin.tipo, fin.credor, pagas + ' de ' + fin.parcelas + ' parcelas pagas', 'vence dia ' + fin.vencimento].filter(Boolean).join(' · ')));
      const ed = el('button', 'cinza largo', 'Editar ou corrigir o saldo devedor'); ed.type = 'button'; ed.onclick = () => abrirFormFinanciamento(fin); c.appendChild(ed);
      const ul = el('ul', 'espaco-cima');
      const ps = parcelasFin(fin);
      ps.filter(previsto).concat(ps.filter((l) => !previsto(l)).reverse()).forEach((l) => {
        const li = itemLancamento(l, true);
        if (previsto(l)) {
          const b = el('button', 'cinza pequeno-btn', 'Validar'); b.type = 'button';
          b.onclick = (e) => { e.stopPropagation(); abrirConfirmar(l); };
          li.appendChild(b);
        }
        ul.appendChild(li);
      });
      c.appendChild(ul);
      c.appendChild(el('div', 'muted pequeno legenda', 'Toque em Validar quando a parcela debitar. Dá para mudar o valor (ex.: uma entrada diferente) e a conta. Só as parcelas validadas descontam do saldo devedor e da conta.'));
    });
  }

  function desenharFinanciamentosHome() {
    const box = $('h-financ'); box.innerHTML = '';
    const lista = estado.financiamentos.slice().sort((a, b) => ordenarNome(a, b, nomeFin));
    $('h-rot-financ').classList.toggle('escondido', !lista.length);
    box.classList.toggle('escondido', !lista.length);
    const ul = el('ul');
    lista.forEach((fin) => {
      const px = proximaParcela(fin);
      const li = el('li', 'item-clica'); const t = el('div', 'item-txt'); t.appendChild(el('span', 'ml', nomeFin(fin)));
      t.appendChild(el('small', '', px ? 'próxima ' + px.parcela + '/' + px.parcelas + ' · ' + reais(px.valor) + ' em ' + diaCurto(px.dia) : 'quitado'));
      li.appendChild(t); li.appendChild(el('span', 'valor', reais(saldoDevedor(fin))));
      li.onclick = () => abrirFinanciamento(fin);
      ul.appendChild(li);
    });
    box.appendChild(ul);
  }

  // ---------- Atalho do iPhone: o endereço traz o lançamento pronto ----------
  // ?lancar=despesa|receita|cartao&valor=35,90&cat=Alimentação&desc=Mercado&conta=Nubank&cartao=4321
  // O app guarda os dados (sobrevivem à entrada no Google), limpa o endereço e abre o formulário preenchido.
  function guardarAtalho() {
    const q = new URLSearchParams(location.search);
    if (!q.has('lancar') && !q.has('valor')) return;
    const d = {}; ['lancar', 'valor', 'cat', 'desc', 'conta', 'cartao', 'tags'].forEach((k) => { if (q.get(k)) d[k] = String(q.get(k)).slice(0, 80); });
    try { sessionStorage.setItem('giro-atalho', JSON.stringify(d)); } catch (e) { /* */ }
    history.replaceState(null, '', base() + location.hash);
  }
  function abrirAtalhoPendente() {
    let d = null;
    try { d = JSON.parse(sessionStorage.getItem('giro-atalho') || 'null'); sessionStorage.removeItem('giro-atalho'); } catch (e) { /* */ }
    if (!d) return;
    const tipo = d.lancar === 'receita' ? 'receita' : 'despesa';
    const parecido = (a, b) => { const x = semAcento(a).trim(), y = semAcento(b).trim(); return !!x && !!y && (x === y || x.indexOf(y) === 0 || y.indexOf(x) === 0); };
    const cat = d.cat ? estado.categorias.find((c) => c.tipo === tipo && semAcento(c.nome) === semAcento(d.cat)) || estado.categorias.find((c) => c.tipo === tipo && parecido(c.nome, d.cat)) : null;
    const v = lerValor(d.valor);
    const pre = { tipo, valor: v > 0 ? v : '', descricao: d.desc || (d.cat && !cat ? d.cat : ''), categoria_id: cat ? cat.id : '', tags: d.tags ? tagsDe({ tags: d.tags }).join(' ') : '' };
    if (d.conta) { const ct = estado.contas.find((c) => parecido(nomeConta(c), d.conta) || parecido(c.banco, d.conta)); if (ct) pre.conta_id = ct.id; }
    if (d.lancar === 'cartao' || d.cartao) {
      const k = d.cartao ? estado.cartoes.find((c) => c.final === d.cartao || parecido(nomeCartao(c), d.cartao) || parecido(c.apelido, d.cartao)) : null;
      setTimeout(() => abrirCompraCartao(k ? k.id : '', null, pre), 150);
    } else setTimeout(() => abrirLancamento(tipo, null, pre), 150);
  }

  // pagamentos de fatura de uma conta num mês, como linhas da lista (não são lançamentos guardados)
  function pagamentosDeFatura(contaId, ym) {
    return estado.faturas.filter((f) => f.status === 'paga' && f.conta_id === contaId && String(f.pago_em || '').slice(0, 7) === ym).map((f) => {
      const c = cartaoPorId(f.cartao_id);
      return { id: 'pg-' + f.id, virtual: f, dia: f.pago_em, tipo: 'despesa', natureza: 'fatura', status: 'pago', valor: Number(f.valor_pago) || 0, conta_id: contaId,
        descricao: 'Fatura cartão ' + (c ? '•••• ' + c.final : ''), categoria: 'Fatura de ' + mesCurto(f.mes) + (Number(f.restante) > 0 ? ' (paga em parte)' : ''), meio: 'conta', tags: '' };
    });
  }
  function itemLancamento(l, comData) {
    const li = el('li', 'item-clica');
    const t = el('div', 'item-txt');
    const nome = t.appendChild(el('span', 'ml', l.descricao || nomeCategoria(l)));
    if (l.parcelas > 1) nome.appendChild(el('span', 'parcela', ' ' + l.parcela + '/' + l.parcelas));
    if (previsto(l)) nome.appendChild(el('span', 'tag', ehCartao(l) ? 'prevista' : l.tipo === 'receita' ? 'a receber' : 'a pagar'));
    const det = [comData || previsto(l) ? diaCurto(l.dia) : '', l.descricao ? nomeCategoria(l) : '', nomeMeio(l) + (ehCartao(l) && l.fatura ? ' (fatura ' + mesCurto(l.fatura) + ')' : '')].filter(Boolean).join(' · ');
    if (det) t.appendChild(el('small', '', det));
    const tl = tagsDe(l);
    if (tl.length) { const tb = el('small', 'tags-item'); tl.forEach((x) => tb.appendChild(el('span', 'tag-item', '#' + x))); t.appendChild(tb); }
    li.appendChild(t);
    li.appendChild(el('span', 'valor ' + (l.tipo === 'receita' ? 'receita' : 'despesa') + (previsto(l) ? ' prev' : ''), (l.tipo === 'receita' ? '+ ' : '− ') + reais(l.valor)));
    li.onclick = () => { if (l.virtual) { faturaTela = { cartao: l.virtual.cartao_id, mes: l.virtual.mes }; irPara('faturas'); } else abrirLancamento(l.tipo, l); };
    return li;
  }

  function resumo(box, t) {
    box.innerHTML = '';
    const cel = (rot, v, cls, prev) => {
      const d = el('div', 'rm ' + cls); d.appendChild(el('small', '', rot)); d.appendChild(el('b', '', reais(v)));
      if (prev) d.appendChild(el('small', 'rm-prev', prev));
      box.appendChild(d);
    };
    cel('Receitas', t.receita, 'receita', t.receitaPrev ? '+ ' + reais(t.receitaPrev) + ' a receber' : '');
    cel('Despesas', t.despesa, 'despesa', t.despesaPrev ? '+ ' + reais(t.despesaPrev) + ' a pagar' : '');
    if (t.investido) cel('Investido no mês', t.investido, 'investido', '');
    cel('Saldo do mês', t.saldo, t.saldo < 0 ? 'negativo' : 'saldo', t.saldoPrev !== t.saldo ? 'previsto no fim do mês: ' + reais(t.saldoPrev) : '');
  }

  // ---------- Início ----------
  function desenharHome() {
    const ym = hoje().slice(0, 7);
    // saldo nas contas
    const cb = $('h-contas'); cb.innerHTML = '';
    $('h-rot-contas').classList.toggle('escondido', !estado.contas.length);
    cb.classList.toggle('escondido', !estado.contas.length);
    let soma = 0;
    const ul = el('ul');
    contasOrdenadas().forEach((c) => {
      const s = saldoConta(c); soma += s;
      const li = el('li', 'item-clica'); const t = el('div', 'item-txt'); t.appendChild(el('span', 'ml', nomeConta(c)));
      if (ehInvest(c)) t.appendChild(el('small', '', 'investimento'));
      li.appendChild(t); li.appendChild(el('span', 'valor' + (s < 0 ? ' negativo' : ''), reais(s)));
      li.onclick = () => { contaFiltro = c.id; irPara('lancamentos'); };
      ul.appendChild(li);
    });
    const totalDe = (inv) => estado.contas.filter((c) => ehInvest(c) === inv).reduce((t, c) => t + saldoConta(c), 0);
    const nInv = estado.contas.filter(ehInvest).length;
    const linhaTotal = (rot, v) => { const li = el('li', 'total-linha'); li.appendChild(el('span', '', rot)); li.appendChild(el('b', 'valor' + (v < 0 ? ' negativo' : ''), reais(v))); ul.appendChild(li); };
    if (nInv && nInv < estado.contas.length) { linhaTotal('Nas contas', totalDe(false)); linhaTotal('Investido', totalDe(true)); }
    else if (estado.contas.length > 1) linhaTotal('Total', soma);
    cb.appendChild(ul);
    desenharFinanciamentosHome();

    // a pagar, a receber e faturas para conferir (vencidos e dos próximos 10 dias)
    const lim = iso(new Date(Date.now() + 10 * 86400000));
    const pend = estado.lancamentos.filter((l) => !ehCartao(l) && previsto(l) && l.dia <= lim).sort((a, b) => (a.dia < b.dia ? -1 : 1));
    const pb = $('h-pendentes'); pb.innerHTML = '';
    const pul = el('ul');
    estado.cartoes.forEach((c) => {
      // faturas fechadas sem pagamento
      estado.faturas.filter((f) => f.cartao_id === c.id && f.status === 'fechada').forEach((f) => {
        const li = el('li', 'item-clica'); const t = el('div', 'item-txt');
        const nm = t.appendChild(el('span', 'ml', 'Fatura ' + nomeCartao(c))); nm.appendChild(el('span', 'tag', 'a pagar'));
        t.appendChild(el('small', '', mesCurto(f.mes) + ' · vence ' + diaCurto(vencimentoFatura(c, f.mes))));
        li.appendChild(t); li.appendChild(el('span', 'valor prev', '− ' + reais(f.valor_fechado)));
        li.onclick = () => { faturaTela = { cartao: c.id, mes: f.mes }; irPara('faturas'); };
        pul.appendChild(li);
      });
      // fatura em aberto que já venceu: hora de fechar
      const ab = faturaAberta(c);
      if (vencimentoFatura(c, ab) <= lim) {
        const tf = totalFatura(c.id, ab);
        const li = el('li', 'item-clica'); const t = el('div', 'item-txt');
        const nm = t.appendChild(el('span', 'ml', 'Fatura ' + nomeCartao(c))); nm.appendChild(el('span', 'tag', 'conferir'));
        t.appendChild(el('small', '', mesCurto(ab) + ' · vence ' + diaCurto(vencimentoFatura(c, ab)) + ' · feche quando o banco fechar'));
        li.appendChild(t); li.appendChild(el('span', 'valor prev', '− ' + reais(tf.confirmado + tf.previsto)));
        li.onclick = () => { faturaTela = { cartao: c.id, mes: ab }; irPara('faturas'); };
        pul.appendChild(li);
      }
    });
    pend.forEach((l) => {
      const li = itemLancamento(l, true);
      if (l.dia < hoje()) li.classList.add('atrasado');
      li.onclick = () => abrirConfirmar(l);
      pul.appendChild(li);
    });
    $('h-rot-pend').classList.toggle('escondido', !pul.children.length);
    pb.classList.toggle('escondido', !pul.children.length);
    pb.appendChild(pul);
    if (pend.length) pb.appendChild(el('div', 'muted pequeno legenda', 'Toque num item para confirmar o valor e a conta quando debitar ou cair.'));

    // cartões: fatura em aberto
    const kb = $('h-cartoes'); kb.innerHTML = '';
    $('h-rot-cartoes').classList.toggle('escondido', !estado.cartoes.length);
    kb.classList.toggle('escondido', !estado.cartoes.length);
    const kul = el('ul');
    cartoesOrdenados().forEach((c) => {
      const ab = faturaAberta(c); const tf = totalFatura(c.id, ab);
      const li = el('li', 'item-clica'); const t = el('div', 'item-txt'); t.appendChild(el('span', 'ml', nomeCartao(c)));
      t.appendChild(el('small', '', 'Fatura ' + mesCurto(ab) + ' em aberto · vence ' + diaCurto(vencimentoFatura(c, ab)) + (tf.previsto ? ' · ' + reais(tf.previsto) + ' previstos' : '')));
      li.appendChild(t); li.appendChild(el('span', 'valor', reais(tf.confirmado)));
      li.onclick = () => { faturaTela = { cartao: c.id, mes: ab }; irPara('faturas'); };
      kul.appendChild(li);
    });
    kb.appendChild(kul);

    $('h-rot-mes').textContent = nomeMes(ym);
    resumo($('h-resumo'), totais(doMes(ym)));
    const ulu = $('h-ultimos'); ulu.innerHTML = '';
    const ult = estado.lancamentos.filter((l) => !previsto(l)).sort((a, b) => (a.registrado_em < b.registrado_em ? 1 : -1))
      .filter((l, i, a) => !l.compra_id || a.findIndex((x) => x.compra_id === l.compra_id) === i).slice(0, 5);
    if (!ult.length) ulu.appendChild(el('li', 'vazio', 'Nenhum lançamento ainda. Toque em Despesa, Cartão ou Receita para começar.'));
    ult.forEach((l) => ulu.appendChild(itemLancamento(l, true)));
  }

  // ---------- Tela de lançamentos (por mês) ----------
  let mesTela = hoje().slice(0, 7);
  let filtroTipo = '';
  let contaFiltro = '';
  let tagFiltro = '';
  $('l-mes-ant').onclick = () => { mesTela = somaMes(mesTela, -1); desenhar(); };
  $('l-mes-prox').onclick = () => { mesTela = somaMes(mesTela, 1); desenhar(); };
  document.querySelectorAll('#l-filtro button').forEach((b) => {
    b.onclick = () => { filtroTipo = b.dataset.f; document.querySelectorAll('#l-filtro button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); desenhar(); };
  });

  function desenharLancamentos() {
    $('l-mes').textContent = nomeMes(mesTela);
    const cf = contaPorId(contaFiltro); if (!cf) contaFiltro = '';
    const fb = $('l-conta-filtro'); fb.innerHTML = ''; fb.classList.toggle('escondido', !cf);
    if (cf) {
      fb.appendChild(el('span', '', 'Só ' + nomeConta(cf) + ' · saldo ' + reais(saldoConta(cf))));
      const x = el('button', 'link', 'Ver tudo'); x.type = 'button'; x.onclick = () => { contaFiltro = ''; desenhar(); }; fb.appendChild(x);
    }
    const doMC = doMes(mesTela).filter((l) => !contaFiltro || (l.conta_id === contaFiltro && !ehCartao(l)));
    // na conta, a fatura paga aparece como uma saída só: "Fatura cartão ••••"
    if (contaFiltro) pagamentosDeFatura(contaFiltro, mesTela).forEach((x) => doMC.push(x));
    // tags do mês: tocar numa filtra a lista e o resumo
    const nTag = {};
    doMC.forEach((l) => tagsDe(l).forEach((t) => { nTag[t] = (nTag[t] || 0) + 1; }));
    const tagsMes = Object.keys(nTag).sort((a, b) => nTag[b] - nTag[a] || (a < b ? -1 : 1));
    if (tagFiltro && !nTag[tagFiltro]) tagFiltro = '';
    const tb = $('l-tags'); tb.innerHTML = ''; tb.classList.toggle('escondido', !tagsMes.length);
    tagsMes.forEach((t) => {
      const b = el('button', '', '#' + t); b.type = 'button'; b.setAttribute('aria-pressed', String(t === tagFiltro));
      b.onclick = () => { tagFiltro = tagFiltro === t ? '' : t; desenhar(); };
      tb.appendChild(b);
    });
    const doM = doMC.filter((l) => !tagFiltro || tagsDe(l).indexOf(tagFiltro) >= 0);
    resumo($('l-resumo'), totais(doM));
    const lista = doM.filter((l) => !filtroTipo || l.tipo === filtroTipo).sort(ordemLanc);
    const box = $('l-lista'); box.innerHTML = '';
    if (!lista.length) box.appendChild(el('section', 'card vazio-card', filtroTipo ? 'Nenhuma ' + filtroTipo + (tagFiltro ? ' com #' + tagFiltro : '') + ' neste mês.' : 'Nenhum lançamento' + (tagFiltro ? ' com #' + tagFiltro : '') + ' neste mês.'));
    let d0 = null, ul = null;
    lista.forEach((l) => {
      if (l.dia !== d0) {
        d0 = l.dia;
        const dt = new Date(l.dia + 'T12:00:00');
        const r = el('div', 'rotulo'); r.appendChild(el('span', '', diaCurto(l.dia) + ' · ' + NOMES_DIA[dt.getDay()]));
        const doDia = totais(lista.filter((x) => x.dia === l.dia));
        const sd = doDia.receita + doDia.receitaPrev - doDia.despesa - doDia.despesaPrev;
        r.appendChild(el('span', 'rot-extra', filtroTipo === 'receita' ? reais(doDia.receita + doDia.receitaPrev) : filtroTipo === 'despesa' ? reais(doDia.despesa + doDia.despesaPrev) : 'saldo ' + reais(sd)));
        box.appendChild(r);
        const s = el('section', 'card card-lista'); ul = el('ul'); s.appendChild(ul); box.appendChild(s);
      }
      ul.appendChild(itemLancamento(l, false));
    });
    // despesas por categoria no mês (pagas e previstas)
    const desp = doM.filter((l) => l.tipo !== 'receita');
    const porCat = {};
    desp.forEach((l) => { const v = valorGasto(l); if (!v) return; const n = l.natureza === 'saldo_fatura' ? 'Juros e encargos do cartão' : nomeCategoria(l); porCat[n] = (porCat[n] || 0) + v; });
    const cats = Object.keys(porCat).sort((a, b) => porCat[b] - porCat[a]);
    const mostrarCats = cats.length > 0 && filtroTipo !== 'receita';
    $('l-rot-cat').classList.toggle('escondido', !mostrarCats);
    $('l-cats').classList.toggle('escondido', !mostrarCats);
    barras($('l-cats'), cats, porCat, cats.reduce((t, k) => t + porCat[k], 0));
    // despesas por tag (um lançamento com 2 tags conta nas duas; % sobre o total de despesas do mês)
    const porTag = {};
    desp.forEach((l) => tagsDe(l).forEach((t) => { porTag['#' + t] = (porTag['#' + t] || 0) + valorGasto(l); }));
    const tgs = Object.keys(porTag).sort((a, b) => porTag[b] - porTag[a]);
    const mostrarTags = tgs.length > 0 && filtroTipo !== 'receita' && !tagFiltro;
    $('l-rot-tag').classList.toggle('escondido', !mostrarTags);
    $('l-tagsum').classList.toggle('escondido', !mostrarTags);
    barras($('l-tagsum'), tgs, porTag, desp.reduce((t, l) => t + valorGasto(l), 0));
  }
  function barras(cb, chaves, por, total) {
    cb.innerHTML = '';
    chaves.forEach((k) => {
      const linha = el('div', 'cat-linha');
      const topo = el('div', 'cat-topo'); topo.appendChild(el('span', '', k));
      topo.appendChild(el('b', '', reais(por[k]) + ' · ' + Math.round((por[k] / (total || 1)) * 100) + '%'));
      linha.appendChild(topo);
      const barra = el('i', 'mini-barra larga'); const enche = el('i'); enche.style.width = ((por[k] / por[chaves[0]]) * 100) + '%'; barra.appendChild(enche);
      linha.appendChild(barra); cb.appendChild(linha);
    });
  }

  // ---------- Faturas do cartão ----------
  // Aberta → (você confere com o app do banco) Fechada → (no vencimento, confirma o débito) Paga.
  let faturaTela = null; // { cartao, mes }
  function desenharFaturas() {
    const box = $('f-corpo'); box.innerHTML = '';
    if (!estado.cartoes.length) {
      box.appendChild(el('section', 'card vazio-card', 'Nenhum cartão cadastrado.'));
      const b = el('button', 'primario largo com-icone', 'Cadastrar cartão'); b.type = 'button'; b.onclick = () => irPara('cad-cartao'); box.appendChild(b);
      return;
    }
    let c = faturaTela && cartaoPorId(faturaTela.cartao);
    if (!c) { c = cartoesOrdenados()[0]; faturaTela = { cartao: c.id, mes: faturaAberta(c) }; }
    const mes = faturaTela.mes;
    // escolher cartão
    if (estado.cartoes.length > 1) {
      const ch = el('div', 'escolhas filtros');
      cartoesOrdenados().forEach((x) => {
        const b = el('button', '', nomeCartao(x)); b.type = 'button'; b.setAttribute('aria-pressed', String(x.id === c.id));
        b.onclick = () => { faturaTela = { cartao: x.id, mes: faturaAberta(x) }; desenhar(); };
        ch.appendChild(b);
      });
      box.appendChild(ch);
    }
    // mês
    const sel = el('div', 'seletor-dia');
    const ant = el('button', 'cinza quadradinho', '‹'); ant.type = 'button'; ant.onclick = () => { faturaTela.mes = somaMes(mes, -1); desenhar(); };
    const prox = el('button', 'cinza quadradinho', '›'); prox.type = 'button'; prox.onclick = () => { faturaTela.mes = somaMes(mes, 1); desenhar(); };
    const meio = el('div', 'dia-meio'); meio.appendChild(el('b', '', 'Fatura de ' + nomeMes(mes).toLowerCase()));
    sel.appendChild(ant); sel.appendChild(meio); sel.appendChild(prox); box.appendChild(sel);

    const st = statusFatura(c.id, mes); const reg = faturaReg(c.id, mes); const tf = totalFatura(c.id, mes);
    const ab = faturaAberta(c);
    const card = el('section', 'card fatura-topo');
    const linha1 = el('div', 'fatura-status');
    linha1.appendChild(el('span', 'tag ' + st, st === 'aberta' ? (mes === ab ? 'em aberto' : mes > ab ? 'futura' : 'aberta') : st));
    linha1.appendChild(el('span', 'muted', nomeCartao(c) + ' · vence ' + diaCurto(vencimentoFatura(c, mes))));
    card.appendChild(linha1);
    const tot = el('div', 'fatura-total'); tot.appendChild(el('b', '', reais(st === 'aberta' ? tf.confirmado + tf.previsto : (reg.valor_fechado || tf.confirmado)))); card.appendChild(tot);
    const det = [];
    if (tf.previsto) det.push(reais(tf.confirmado) + ' confirmados + ' + reais(tf.previsto) + ' previstos (' + tf.nPrev + ')');
    if (st !== 'aberta' && reg.valor_banco) det.push('no banco: ' + reais(reg.valor_banco));
    if (st === 'paga') { const ct = contaPorId(reg.conta_id); det.push('paga em ' + diaCurto(reg.pago_em) + ' · ' + reais(reg.valor_pago) + (ct ? ' · ' + nomeConta(ct) : '')); if (Number(reg.restante) > 0) det.push('em parte: ' + reais(reg.restante) + (reg.modo_restante === 'parcelado' ? ' parcelados nas próximas faturas' : ' na fatura de ' + mesCurto(somaMes(mes, 1)))); }
    if (det.length) card.appendChild(el('div', 'muted pequeno', det.join(' · ')));
    const bts = el('div', 'form-botoes espaco-cima');
    const botao = (txt, cls, fn) => { const b = el('button', cls, txt); b.type = 'button'; b.onclick = fn; bts.appendChild(b); };
    if (st === 'aberta') botao('Fechar fatura', 'primario', () => abrirFecharFatura(c, mes));
    if (st === 'fechada') { botao('Reabrir', 'cinza', () => { remover('Faturas', reg.id); salvou('Fatura reaberta'); }); botao('Confirmar pagamento', 'primario', () => abrirPagarFatura(c, mes)); }
    if (st === 'paga') botao('Desfazer pagamento', 'cinza', () => {
      const saldoItens = estado.lancamentos.filter((l) => l.natureza === 'saldo_fatura' && l.serie_id === reg.id);
      if (!confirm('Desfazer o pagamento desta fatura? O valor volta para o saldo da conta.' + (saldoItens.length ? ' O restante lançado nas próximas faturas (' + saldoItens.length + ') também é apagado.' : ''))) return;
      emLoteDe(() => {
        saldoItens.forEach((l) => remover('Lancamentos', l.id));
        substituirVarios('Faturas', [Object.assign({}, reg, { status: 'fechada', valor_pago: '', conta_id: '', pago_em: '', restante: '', modo_restante: '', registrado_em: new Date().toISOString() })]);
      });
      salvou('Pagamento desfeito');
    });
    card.appendChild(bts);
    box.appendChild(card);

    const nova = el('button', 'cinza largo com-icone', ''); nova.type = 'button';
    nova.innerHTML = '<svg><use href="#i-mais"/></svg>Compra neste cartão'; nova.onclick = () => abrirCompraCartao(c.id);
    box.appendChild(nova);
    const impb = el('button', 'cinza largo com-icone espaco-cima', ''); impb.type = 'button';
    impb.innerHTML = '<svg><use href="#i-importar"/></svg>Importar fatura (PDF)';
    impb.onclick = () => { faturaTela = { cartao: c.id, mes }; if (imp && confirm('Há uma importação em revisão. Continuar nela? (Cancelar = escolher outro PDF)')) irPara('importar'); else { imp = null; guardarImp(); escolherPdf(); } };
    box.appendChild(impb);

    const itens = itensFatura(c.id, mes).sort((a, b) => (previsto(a) === previsto(b) ? (a.dia < b.dia ? 1 : -1) : previsto(a) ? -1 : 1));
    box.appendChild(el('div', 'rotulo', 'Itens (' + itens.length + ')'));
    const s = el('section', 'card card-lista'); const ul = el('ul'); s.appendChild(ul); box.appendChild(s);
    if (!itens.length) ul.appendChild(el('li', 'vazio', 'Nenhuma compra nesta fatura.'));
    itens.forEach((l) => {
      const li = itemLancamento(l, true);
      if (previsto(l)) {
        const ok = el('button', 'cinza pequeno-btn', 'Veio'); ok.type = 'button'; ok.title = 'Confirmar que apareceu na fatura';
        ok.onclick = (e) => { e.stopPropagation(); substituirVarios('Lancamentos', [Object.assign({}, l, { status: 'confirmado', registrado_em: new Date().toISOString() })]); salvou('Parcela confirmada'); };
        li.appendChild(ok);
      }
      ul.appendChild(li);
    });
    box.appendChild(el('div', 'muted pequeno legenda', 'Lance as compras ao longo do mês. Quando o banco fechar a fatura, compare o total com o app do banco e toque em Fechar fatura. ' +
      'Itens previstos (parcelas futuras) precisam ser conferidos: toque em Veio quando aparecerem. No vencimento, confirme o débito na conta.'));
  }

  function abrirFecharFatura(c, mes) {
    const itens = itensFatura(c.id, mes);
    const prev = itens.filter(previsto);
    const tf = totalFatura(c.id, mes);
    abrirFolha('Fechar fatura de ' + mesCurto(mes), (box) => {
      box.appendChild(el('p', 'muted pequeno', 'Compare com o total que o app do banco mostra. Se faltar algo, lance antes de fechar.'));
      const f = el('form', 'formulario'); f.noValidate = true;
      const marcas = [];
      if (prev.length) {
        f.appendChild(el('div', 'sub-rotulo', 'Previstos: vieram nesta fatura?'));
        prev.forEach((l) => {
          const lb = el('label', 'marcar'); const ch = el('input'); ch.type = 'checkbox'; ch.checked = true;
          lb.appendChild(ch); lb.appendChild(document.createTextNode(' ' + (l.descricao || nomeCategoria(l)) + (l.parcelas > 1 ? ' ' + l.parcela + '/' + l.parcelas : '') + ' · ' + reais(l.valor)));
          f.appendChild(lb); marcas.push([ch, l]); ch.onchange = calc;
        });
        f.appendChild(el('div', 'muted pequeno', 'Os desmarcados passam para a próxima fatura, ainda previstos.'));
      }
      const totBox = el('div', 'fatura-total espaco-cima'); f.appendChild(totBox);
      let doPdf = null; try { doPdf = JSON.parse(sessionStorage.getItem('giro-total-banco') || 'null'); } catch (e) { /* */ }
      const pdfOk = doPdf && doPdf.cartao === c.id && doPdf.mes === mes;
      const banco = campo(f, pdfOk ? 'Total da fatura (do PDF importado)' : 'Total no app do banco (opcional)', 'input', { inputmode: 'decimal', placeholder: '0,00', autocomplete: 'off' }, pdfOk ? valorParaCampo(doPdf.total) : undefined);
      const dif = el('div', 'muted pequeno'); f.appendChild(dif);
      function total() {
        let t = tf.confirmado;
        marcas.forEach(([ch, l]) => { if (ch.checked) t += (Number(l.valor) || 0) * (l.tipo === 'receita' ? -1 : 1); });
        return Math.round(t * 100) / 100;
      }
      function calc() {
        const t = total();
        totBox.innerHTML = ''; totBox.appendChild(el('small', 'muted', 'Total no G+iro')); totBox.appendChild(el('b', '', reais(t)));
        const vb = lerValor(banco.value);
        dif.className = 'muted pequeno';
        if (banco.value.trim() && vb >= 0) {
          const d = Math.round((vb - t) * 100) / 100;
          dif.textContent = d === 0 ? '✓ Bateu com o banco.' : d > 0 ? 'Faltam ' + reais(d) + ' no G+iro: procure o que não foi lançado.' : 'O G+iro tem ' + reais(-d) + ' a mais que o banco.';
          if (d !== 0) dif.className = 'pequeno alerta-dif';
        } else dif.textContent = '';
      }
      banco.addEventListener('input', calc); calc();
      const ok = el('button', 'primario largo espaco-cima', 'Fechar fatura'); ok.type = 'submit'; f.appendChild(ok);
      f.onsubmit = (e) => {
        e.preventDefault();
        const t = total(); const vb = banco.value.trim() ? lerValor(banco.value) : '';
        if (vb !== '' && vb !== t && !confirm('O total do G+iro (' + reais(t) + ') é diferente do banco (' + reais(vb) + '). Fechar mesmo assim?')) return;
        const agora = new Date().toISOString();
        const mudar = marcas.map(([ch, l]) => (ch.checked ? Object.assign({}, l, { status: 'confirmado', registrado_em: agora }) : Object.assign({}, l, { fatura: somaMes(mes, 1), registrado_em: agora })));
        if (mudar.length) substituirVarios('Lancamentos', mudar);
        registrar('Faturas', { id: idFatura(c.id, mes), cartao_id: c.id, mes, status: 'fechada', valor_fechado: t, valor_banco: vb, fechada_em: hoje(),
          valor_pago: '', conta_id: '', pago_em: '', registrado_em: agora });
        fecharFolha(); salvou('Fatura de ' + mesCurto(mes) + ' fechada: ' + reais(t));
      };
      box.appendChild(f);
    });
  }

  function abrirPagarFatura(c, mes) {
    const reg = faturaReg(c.id, mes);
    const total = Number(reg.valor_fechado) || 0;
    abrirFolha('Pagamento da fatura de ' + mesCurto(mes), (box) => {
      box.appendChild(el('p', 'muted pequeno', 'Confira no extrato se o débito aconteceu e em qual conta. Na conta, ele aparece como uma saída só: Fatura cartão •••• ' + c.final + '.'));
      const f = el('form', 'formulario'); f.noValidate = true;
      const valor = campo(f, 'Valor pago (R$)', 'input', { inputmode: 'decimal', autocomplete: 'off' }, valorParaCampo(total));
      const venc = vencimentoFatura(c, mes);
      const data = campo(f, 'Data do débito', 'input', { type: 'date' }, venc <= hoje() ? venc : hoje());
      const conta = campo(f, 'Conta do débito', 'select', {}); opcoesContas(conta, c.conta_id, 'Nenhuma conta cadastrada');
      const aviso = el('div', 'muted pequeno'); f.appendChild(aviso);
      // pagamento parcial: o que fica para as próximas faturas
      const parcial = el('div', 'pagamento-parcial'); f.appendChild(parcial);
      let modo = 'rotativo';
      let nParc = null, vParc = null;
      function restante() { const v = lerValor(valor.value); return v >= 0 ? Math.round((total - v) * 100) / 100 : 0; }
      function desenharParcial() {
        parcial.innerHTML = '';
        const r = restante();
        if (!(r > 0.004)) { nParc = vParc = null; return; }
        parcial.appendChild(el('div', 'sub-rotulo', 'Pagamento parcial: faltam ' + reais(r)));
        parcial.appendChild(segmentado([['rotativo', 'Próxima fatura'], ['parcelado', 'Parcelar']], modo, (v) => { modo = v; desenharParcial(); }));
        if (modo === 'rotativo') {
          parcial.appendChild(el('div', 'muted pequeno', reais(r) + ' entram na fatura de ' + mesCurto(somaMes(mes, 1)) + ' como "Saldo da fatura de ' + mesCurto(mes) + '". ' +
            'Os juros do rotativo vêm na próxima fatura: lance ou importe quando ela chegar.'));
        } else {
          const duas = el('div', 'duas'); parcial.appendChild(duas);
          const nAnt = nParc ? nParc.value : '3', vAnt = vParc ? vParc.value : '';
          nParc = campo(duas, 'Parcelas', 'input', { type: 'number', inputmode: 'numeric', min: 2, max: 24 }, nAnt);
          vParc = campo(duas, 'Valor de cada (R$)', 'input', { inputmode: 'decimal', autocomplete: 'off', placeholder: valorParaCampo(r / (Number(nAnt) || 3)) }, vAnt);
          const info = el('div', 'muted pequeno'); parcial.appendChild(info);
          const calc = () => {
            const n = Math.max(2, Math.round(Number(nParc.value) || 2)); const v = lerValor(vParc.value) > 0 ? lerValor(vParc.value) : r / n;
            const j = Math.round((v * n - r) * 100) / 100;
            vParc.placeholder = valorParaCampo(r / n);
            info.textContent = n + 'x de ' + reais(v) + ' a partir da fatura de ' + mesCurto(somaMes(mes, 1)) + ' (previstas, para conferir em cada fatura). ' +
              (j > 0 ? 'Juros e encargos: ' + reais(j) + ' no total, que contam como gasto.' : 'Sem juros.');
          };
          nParc.addEventListener('input', calc); vParc.addEventListener('input', calc); calc();
        }
      }
      function atualizar() {
        const ct = contaPorId(conta.value); const d = data.value || hoje();
        aviso.textContent = ct && ct.saldo_desde && d < ct.saldo_desde ? 'Esta data é antes do início do acompanhamento da conta (' + diaCurto(ct.saldo_desde) + '/' + ct.saldo_desde.slice(0, 4) + '): o pagamento fica no histórico e não muda o saldo.' : '';
        desenharParcial();
      }
      valor.addEventListener('input', atualizar); data.addEventListener('change', atualizar); conta.addEventListener('change', atualizar); atualizar();
      const ok = el('button', 'primario largo espaco-cima', 'Confirmar pagamento'); ok.type = 'submit'; f.appendChild(ok);
      f.onsubmit = (e) => {
        e.preventDefault();
        const v = lerValor(valor.value);
        if (!(v >= 0)) { avisar('Informe o valor pago'); valor.focus(); return; }
        if (v - total > 0.004 && !confirm('O valor pago (' + reais(v) + ') é maior que a fatura (' + reais(total) + '). Confirmar mesmo assim?')) return;
        const r = restante(); const agora = new Date().toISOString(); const pago = data.value || hoje();
        const itens = [];
        if (r > 0.004) {
          const base = { tipo: 'despesa', descricao: 'Saldo da fatura de ' + mesCurto(mes), categoria_id: '', categoria: 'Saldo de fatura', meio: 'cartao', conta_id: '',
            cartao_id: c.id, meio_nome: nomeCartao(c), obs: '', tags: '', pago_em: '', valor_previsto: '', compra_id: '', serie_id: reg.id, natureza: 'saldo_fatura',
            destino_id: '', financiamento_id: '', descricao_banco: '', registrado_em: agora, dia: pago };
          if (modo === 'parcelado') {
            const n = Math.max(2, Math.round(Number(nParc.value) || 2));
            const vp = lerValor(vParc.value) > 0 ? lerValor(vParc.value) : 0;
            const cent = Math.round(r * 100), b = Math.floor(cent / n);
            for (let i = 1; i <= n; i++) {
              const principal = (b + (i <= cent - b * n ? 1 : 0)) / 100;
              const vi = vp || principal;
              itens.push(Object.assign({}, base, { id: novoId(), descricao: 'Parcelamento da fatura de ' + mesCurto(mes), valor: vi, juros: Math.max(0, Math.round((vi - principal) * 100) / 100),
                fatura: somaMes(mes, i), status: 'previsto', parcela: i, parcelas: n }));
            }
          } else itens.push(Object.assign({}, base, { id: novoId(), valor: r, juros: 0, fatura: somaMes(mes, 1), status: 'confirmado', parcela: '', parcelas: '' }));
        }
        emLoteDe(() => {
          itens.forEach((x) => registrar('Lancamentos', x));
          substituirVarios('Faturas', [Object.assign({}, reg, { status: 'paga', valor_pago: v, conta_id: conta.value, pago_em: pago, restante: r > 0.004 ? r : '',
            modo_restante: r > 0.004 ? modo : '', registrado_em: agora })]);
        });
        fecharFolha(); salvou('Fatura paga: ' + reais(v) + (r > 0.004 ? (modo === 'parcelado' ? ' · restante parcelado' : ' · ' + reais(r) + ' para a próxima fatura') : ''));
      };
      box.appendChild(f);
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

  // ---------- Importar fatura em PDF ----------
  // O PDF é lido aqui no aparelho (importar.js + pdf.js). Nada é salvo antes de você revisar e tocar em Validar e salvar.
  // Cada item vem com uma ação: novo (lança), confirmar (um previsto que já estava no app: confirma com o valor do PDF),
  // pular (já está no app) ou pagamento (pagamento da fatura anterior: não entra, ele é registrado na tela Faturas).
  const CHAVE_IMP = 'giro-importacao';
  let imp = null;
  try { imp = JSON.parse(sessionStorage.getItem(CHAVE_IMP) || 'null'); } catch (e) { imp = null; }
  const guardarImp = () => { try { if (imp) sessionStorage.setItem(CHAVE_IMP, JSON.stringify(imp)); else sessionStorage.removeItem(CHAVE_IMP); } catch (e) { /* */ } };
  const normDesc = (t) => semAcento(t).replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim();
  function diaDoItem(it, fatura) {
    const [fa, fm] = fatura.split('-').map(Number);
    const y = it.y || (it.m > fm ? fa - 1 : fa);
    return y + '-' + dd(it.m) + '-' + dd(it.d);
  }
  const diasEntre = (a, b) => Math.abs((new Date(a + 'T12:00:00') - new Date(b + 'T12:00:00')) / 864e5);
  function parecidos(a, b) {
    const x = normDesc(a), y = normDesc(b);
    if (!x || !y) return false;
    if (x === y || x.indexOf(y) === 0 || y.indexOf(x) === 0) return true;
    const px = x.split(' ').filter((w) => w.length >= 3), py = y.split(' ').filter((w) => w.length >= 3);
    return px.some((w) => py.indexOf(w) >= 0);
  }
  // categoria que você já usou para a mesma descrição do banco
  function categoriaSugerida(it) {
    const n = normDesc(it.descricao_banco);
    if (!n) return '';
    const tipo = it.credito ? 'receita' : 'despesa';
    const l = estado.lancamentos.filter((x) => x.categoria_id && x.tipo === tipo && (normDesc(x.descricao_banco) === n || normDesc(x.descricao) === n))
      .sort((a, b) => (a.registrado_em < b.registrado_em ? 1 : -1))[0];
    return l ? l.categoria_id : '';
  }
  // procura no app um lançamento do mesmo cartão que seja o mesmo item do PDF
  function marcarDuplicados() {
    const usados = {};
    const cand = estado.lancamentos.filter((l) => l.cartao_id === imp.cartao_id && ehCartao(l));
    imp.itens.forEach((it) => {
      it.match_id = '';
      if (it.pagamento) { it.acao = 'pagamento'; return; }
      const dia = diaDoItem(it, imp.fatura);
      let melhor = null, nota = 0;
      cand.forEach((l) => {
        if (usados[l.id] || (l.tipo === 'receita') !== !!it.credito) return;
        const mesmoValor = Math.abs((Number(l.valor) || 0) - it.valor) < 0.005;
        const dist = diasEntre(l.dia, dia);
        const desc = parecidos(l.descricao_banco || l.descricao, it.descricao_banco) || parecidos(l.descricao, it.descricao);
        let s = 0;
        if (it.parcelas > 1 && Number(l.parcelas) === it.parcelas && Number(l.parcela) === it.parcela && dist <= 5) s = 3 + (mesmoValor ? 1 : 0) + (desc ? 0.5 : 0);
        else if (mesmoValor && dist <= 3 && !(it.parcelas > 1 && Number(l.parcelas) > 1 && Number(l.parcela) !== it.parcela)) s = 2 + (desc ? 1 : 0) - dist * 0.1;
        else if (mesmoValor && l.fatura === imp.fatura && desc) s = 1.5;
        if (s > nota) { nota = s; melhor = l; }
      });
      if (melhor) { usados[melhor.id] = 1; it.match_id = melhor.id; }
      if (!it.acaoManual) it.acao = melhor ? (previsto(melhor) ? 'confirmar' : 'pular') : 'novo';
    });
  }
  // fatura sem data de vencimento no PDF: a primeira que vence depois da compra mais recente
  function adivinharFatura(itens, cartao) {
    const com = itens.filter((it) => !it.pagamento);
    if (!com.length) return faturaAberta(cartao);
    let ult;
    if (com.every((it) => it.y)) ult = com.map((it) => it.y + '-' + dd(it.m) + '-' + dd(it.d)).sort().pop();
    else {
      // sem ano: a compra mais recente (dezembro antes de janeiro) cai no último ano que já passou
      const doAno = (it) => (it.m - 1) * 31 + it.d;
      const v = com.map(doAno); const vira = Math.max(...v) - Math.min(...v) > 180;
      const mais = com.slice().sort((a, b) => (doAno(a) + (vira && doAno(a) < 180 ? 400 : 0)) - (doAno(b) + (vira && doAno(b) < 180 ? 400 : 0))).pop();
      const h = hoje(); let y = Number(h.slice(0, 4));
      if (dd(mais.m) + '-' + dd(mais.d) > h.slice(5)) y--;
      ult = y + '-' + dd(mais.m) + '-' + dd(mais.d);
    }
    let m = ult.slice(0, 7);
    for (let i = 0; i < 3 && vencimentoFatura(cartao, m) <= ult; i++) m = somaMes(m, 1);
    return m;
  }
  function prepararImportacao(r, nome) {
    const porFinal = r.final ? estado.cartoes.find((c) => c.final === r.final) : null;
    const cartao = porFinal || cartaoPorId(pref('ultimo_cartao', '')) || cartoesOrdenados()[0];
    imp = {
      arquivo: nome, banco: r.banco, final: r.final, total: r.total, vencimento: r.vencimento, cartaoAchado: !!porFinal,
      cartao_id: cartao.id, fatura: r.vencimento ? r.vencimento.slice(0, 7) : adivinharFatura(r.itens, cartao), faturaAdivinhada: !r.vencimento, aberto: -1,
      itens: r.itens.map((it, i) => Object.assign({}, it, {
        n: i, descricao_banco: it.descricao, incluir: true, acao: 'novo', acaoManual: false, tags: '', categoria_id: '',
      })),
    };
    imp.itens.forEach((it) => { it.categoria_id = categoriaSugerida(it); });
    marcarDuplicados(); guardarImp();
  }

  function escolherPdf() {
    if (!estado.cartoes.length) { avisar('Cadastre o cartão primeiro'); irPara('cad-cartao'); return; }
    const inp = $('i-arquivo'); inp.value = ''; inp.click();
  }
  $('i-arquivo').onchange = async () => {
    const f = $('i-arquivo').files[0];
    if (!f) return;
    avisar('Lendo ' + f.name + '…');
    try {
      const buf = await f.arrayBuffer();
      let linhas = null, senha = '';
      for (let t = 0; t < 3 && !linhas; t++) {
        try { linhas = await window.GiroImport.linhasDoPdf(buf.slice(0), senha); } catch (e) {
          if (e && e.name === 'PasswordException') {
            senha = prompt(t ? 'Senha errada. Digite a senha do PDF:' : 'Este PDF tem senha (muitos bancos usam parte do CPF). Digite a senha:') || '';
            if (!senha) return;
          } else throw e;
        }
      }
      if (!linhas) { avisar('Não consegui abrir o PDF'); return; }
      const r = window.GiroImport.lerFatura(linhas);
      if (!r.itens.length) { avisar('Não achei lançamentos neste PDF. Ele é a fatura do cartão?'); return; }
      prepararImportacao(r, f.name);
      irPara('importar');
    } catch (e) {
      console.error(e); avisar('Não consegui ler o PDF (' + ((e && e.message) || 'erro') + ')');
    }
  };

  const ROT_ACAO = { novo: 'novo', confirmar: 'confirma previsto', pular: 'já está no app', pagamento: 'pagamento' };
  function somaItens(lista) { return Math.round(lista.reduce((t, it) => t + (it.credito ? -it.valor : it.valor), 0) * 100) / 100; }

  function desenharImportar() {
    const box = $('i-corpo'); box.innerHTML = '';
    if (!imp || !cartaoPorId(imp.cartao_id)) {
      imp = null; guardarImp();
      box.appendChild(el('section', 'card vazio-card', 'Escolha o PDF da fatura do cartão. Ele é lido aqui no aparelho; nada é enviado para fora.'));
      const b = el('button', 'primario largo com-icone', 'Escolher PDF da fatura'); b.type = 'button'; b.onclick = escolherPdf; box.appendChild(b);
      return;
    }
    const cartao = cartaoPorId(imp.cartao_id);
    // topo: arquivo, cartão e fatura
    const topo = el('section', 'card');
    topo.appendChild(el('div', 'muted pequeno', (imp.banco || 'Banco não reconhecido') + ' · ' + imp.arquivo + (imp.final ? ' · final ' + imp.final : '')));
    if (!imp.banco) topo.appendChild(el('div', 'pequeno alerta-dif', 'Não conheço o modelo desta fatura: li as linhas com data e valor. Confira com atenção.'));
    const f = el('div', 'formulario');
    const cart = campo(f, 'Cartão', 'select', { opcoes: cartoesOrdenados().map((x) => [x.id, nomeCartao(x)]) }, imp.cartao_id);
    const fat = campo(f, 'Fatura', 'select', {});
    opcoesFatura(fat, cartao, imp.fatura);
    if (imp.faturaAdivinhada) f.appendChild(el('div', 'pequeno alerta-dif', 'O PDF não mostra o vencimento: escolhi a fatura pela data das compras. Confira se é a certa.'));
    if (imp.final && !imp.cartaoAchado) f.appendChild(el('div', 'pequeno alerta-dif', 'Nenhum cartão cadastrado com final ' + imp.final + '. Escolha o cartão certo acima.'));
    cart.onchange = () => { imp.cartao_id = cart.value; imp.fatura = imp.vencimento ? imp.vencimento.slice(0, 7) : adivinharFatura(imp.itens, cartaoPorId(cart.value)); marcarDuplicados(); guardarImp(); desenharImportar(); };
    fat.onchange = () => { imp.fatura = fat.value; imp.faturaAdivinhada = false; marcarDuplicados(); guardarImp(); desenharImportar(); };
    topo.appendChild(f);
    // conferência: soma do PDF x total do PDF
    const doPdf = imp.itens.filter((it) => !it.pagamento);
    const soma = somaItens(doPdf);
    const conf = el('div', 'fatura-total'); conf.appendChild(el('small', 'muted', 'Total da fatura no PDF')); conf.appendChild(el('b', '', imp.total !== null && imp.total !== undefined ? reais(imp.total) : reais(soma)));
    topo.appendChild(conf);
    if (imp.total !== null && imp.total !== undefined) {
      const d = Math.round((imp.total - soma) * 100) / 100;
      topo.appendChild(el('div', d === 0 ? 'muted pequeno' : 'pequeno alerta-dif', d === 0 ? '✓ A soma dos ' + doPdf.length + ' itens lidos bate com o total do PDF.'
        : 'A soma dos itens lidos (' + reais(soma) + ') não bate com o total do PDF: diferença de ' + reais(Math.abs(d)) + '. Pode faltar algum item.'));
    }
    const conta = { novo: 0, confirmar: 0, pular: 0, pagamento: 0 };
    imp.itens.forEach((it) => { if (it.incluir || it.acao === 'pagamento') conta[it.acao]++; });
    const res = [conta.novo + ' novos', conta.confirmar ? conta.confirmar + ' confirmam previstos' : '', conta.pular ? conta.pular + ' já estavam no app (não entram)' : '', conta.pagamento ? conta.pagamento + ' pagamento da fatura anterior (não entra)' : ''].filter(Boolean);
    topo.appendChild(el('div', 'muted pequeno', res.join(' · ')));
    box.appendChild(topo);

    // tag para todos os novos
    const lote = el('section', 'card');
    const fl = el('div', 'formulario');
    const tgTodos = campoTags(fl, '');
    tgTodos.label.firstChild.textContent = 'Tags para todos os itens que vão entrar';
    const aplicar = el('button', 'cinza largo', 'Aplicar tags'); aplicar.type = 'button';
    aplicar.onclick = () => {
      const t = tgTodos.valor(); if (!t) { avisar('Digite uma tag'); return; }
      imp.itens.forEach((it) => { if (it.incluir && (it.acao === 'novo' || it.acao === 'confirmar')) it.tags = tagsDe({ tags: it.tags + ' ' + t }).join(' '); });
      guardarImp(); desenharImportar(); avisar('Tags aplicadas');
    };
    fl.appendChild(aplicar); lote.appendChild(fl); box.appendChild(lote);

    box.appendChild(el('div', 'rotulo', 'Itens da fatura (' + imp.itens.length + ') · toque para editar'));
    const s = el('section', 'card card-lista'); const ul = el('ul'); s.appendChild(ul); box.appendChild(s);
    imp.itens.forEach((it) => ul.appendChild(linhaImport(it)));

    const vao = imp.itens.filter((it) => it.incluir && (it.acao === 'novo' || it.acao === 'confirmar'));
    const bts = el('div', 'form-botoes espaco-cima barra-import');
    const canc = el('button', 'cinza', 'Descartar'); canc.type = 'button';
    canc.onclick = () => { if (!confirm('Descartar esta importação? Nada foi salvo.')) return; imp = null; guardarImp(); irPara('faturas'); };
    const ok = el('button', 'primario', 'Validar e salvar (' + vao.length + ')'); ok.type = 'button'; ok.disabled = !vao.length;
    ok.onclick = salvarImportacao;
    bts.appendChild(canc); bts.appendChild(ok); box.appendChild(bts);
    box.appendChild(el('div', 'muted pequeno legenda', 'Os itens marcados como "já está no app" não entram de novo. Se não for duplicado, toque no item e escolha "Lançar como novo". ' +
      'Compras parceladas (ex.: 2/6) entram como no lançamento manual: as parcelas anteriores nas faturas passadas e as próximas previstas. Depois de salvar, feche a fatura conferindo o total.'));
  }

  function linhaImport(it) {
    const li = el('li', 'imp-item' + (it.incluir && it.acao !== 'pular' && it.acao !== 'pagamento' ? '' : ' imp-fora'));
    const topo = el('div', 'imp-linha');
    const ch = el('input'); ch.type = 'checkbox'; ch.className = 'imp-check';
    ch.checked = it.incluir && (it.acao === 'novo' || it.acao === 'confirmar'); ch.disabled = it.acao === 'pagamento';
    ch.setAttribute('aria-label', 'Incluir ' + it.descricao);
    ch.onclick = (e) => e.stopPropagation();
    ch.onchange = () => {
      if (ch.checked && it.acao === 'pular') { it.acao = 'novo'; it.acaoManual = true; }
      it.incluir = ch.checked; guardarImp(); desenharImportar();
    };
    topo.appendChild(ch);
    const t = el('div', 'item-txt');
    const nome = t.appendChild(el('span', 'ml', it.descricao || it.descricao_banco));
    if (it.parcelas > 1) nome.appendChild(el('span', 'parcela', ' ' + it.parcela + '/' + it.parcelas));
    nome.appendChild(el('span', 'tag imp-' + it.acao, ROT_ACAO[it.acao]));
    const ct = categoriaPorId(it.categoria_id);
    t.appendChild(el('small', '', [diaCurto(diaDoItem(it, imp.fatura)), ct ? ct.nome : 'sem categoria'].join(' · ')));
    const tl = tagsDe(it);
    if (tl.length) { const tb = el('small', 'tags-item'); tl.forEach((x) => tb.appendChild(el('span', 'tag-item', '#' + x))); t.appendChild(tb); }
    const m = it.match_id && estado.lancamentos.find((x) => x.id === it.match_id);
    if (m && it.acao !== 'novo') t.appendChild(el('small', 'imp-match', 'No app: ' + (m.descricao || nomeCategoria(m)) + (m.parcelas > 1 ? ' ' + m.parcela + '/' + m.parcelas : '') + ' · ' + diaCurto(m.dia) + ' · ' + reais(m.valor) + (previsto(m) ? ' (previsto)' : '')));
    topo.appendChild(t);
    topo.appendChild(el('span', 'valor ' + (it.credito ? 'receita' : 'despesa'), (it.credito ? '+ ' : '− ') + reais(it.valor)));
    topo.onclick = () => { imp.aberto = imp.aberto === it.n ? -1 : it.n; guardarImp(); desenharImportar(); };
    li.appendChild(topo);
    if (imp.aberto === it.n) li.appendChild(editorImport(it));
    return li;
  }

  function editorImport(it) {
    const f = el('div', 'formulario imp-editor');
    if (it.acao === 'pagamento') {
      f.appendChild(el('div', 'muted pequeno', 'Pagamento da fatura anterior. Ele não entra como lançamento: o pagamento é confirmado na tela Faturas.'));
      return f;
    }
    if (it.match_id) {
      const op = [['pular', 'Já está no app: não lançar'], ['novo', 'Não é o mesmo: lançar como novo']];
      const m = estado.lancamentos.find((x) => x.id === it.match_id);
      if (m && previsto(m)) op.unshift(['confirmar', 'Confirmar o previsto com os dados do PDF']);
      const ac = campo(f, 'O que fazer', 'select', { opcoes: op }, it.acao);
      ac.onchange = () => { it.acao = ac.value; it.acaoManual = true; it.incluir = true; guardarImp(); desenharImportar(); };
    }
    const desc = campo(f, 'Descrição', 'input', { maxlength: 60, autocomplete: 'off' }, it.descricao);
    desc.oninput = () => { it.descricao = desc.value; guardarImp(); };
    if (it.descricao !== it.descricao_banco) f.appendChild(el('div', 'muted pequeno', 'No PDF: ' + it.descricao_banco));
    const duas = el('div', 'duas'); f.appendChild(duas);
    const valor = campo(duas, 'Valor (R$)', 'input', { inputmode: 'decimal', autocomplete: 'off' }, valorParaCampo(it.valor));
    valor.oninput = () => { const v = lerValor(valor.value); if (v > 0) { it.valor = v; guardarImp(); } };
    const cat = campo(duas, 'Categoria', 'select', {});
    const tipo = it.credito ? 'receita' : 'despesa';
    cat.appendChild(Object.assign(el('option', '', '—'), { value: '' }));
    estado.categorias.filter((x) => x.tipo === tipo).sort((a, b) => ordenarNome(a, b, (x) => x.nome))
      .forEach((x) => cat.appendChild(Object.assign(el('option', '', x.nome), { value: x.id })));
    cat.value = it.categoria_id || '';
    cat.onchange = () => { it.categoria_id = cat.value; guardarImp(); };
    campoTags(f, it.tags, null, (t) => { it.tags = t; guardarImp(); });
    const lb = el('label', 'marcar'); const est = el('input'); est.type = 'checkbox'; est.checked = !!it.credito;
    lb.appendChild(est); lb.appendChild(document.createTextNode(' É estorno ou crédito (abate da fatura)')); f.appendChild(lb);
    est.onchange = () => { it.credito = est.checked; it.categoria_id = ''; guardarImp(); desenharImportar(); };
    const pronto = el('button', 'cinza largo', 'Pronto'); pronto.type = 'button';
    pronto.onclick = () => { imp.aberto = -1; guardarImp(); desenharImportar(); };
    f.appendChild(pronto);
    return f;
  }

  function salvarImportacao() {
    const cartao = cartaoPorId(imp.cartao_id); const F = imp.fatura;
    const vao = imp.itens.filter((it) => it.incluir && (it.acao === 'novo' || it.acao === 'confirmar'));
    const nNovo = vao.filter((it) => it.acao === 'novo').length, nConf = vao.length - nNovo;
    if (!confirm('Salvar na fatura de ' + mesCurto(F) + ' do ' + nomeCartao(cartao) + ': ' + nNovo + ' novos' + (nConf ? ' e ' + nConf + ' previstos confirmados' : '') + '?')) return;
    const agora = new Date().toISOString();
    const trocas = [];
    let nParc = 0;
    emLoteDe(() => {
      vao.forEach((it) => {
        const ct = categoriaPorId(it.categoria_id);
        const tipo = it.credito ? 'receita' : 'despesa';
        const campos = { tipo, descricao: (it.descricao || '').trim() || it.descricao_banco, descricao_banco: it.descricao_banco, categoria_id: it.categoria_id,
          categoria: ct ? ct.nome : '', tags: it.tags || '', registrado_em: agora };
        const m = it.acao === 'confirmar' && estado.lancamentos.find((x) => x.id === it.match_id);
        if (m) { trocas.push(Object.assign({}, m, campos, { status: 'confirmado', valor: it.valor, fatura: F })); return; }
        const n = it.parcelas > 1 ? it.parcelas : 1, k = it.parcelas > 1 ? it.parcela : 1, compra = n > 1 ? novoId() : '';
        for (let i = 1; i <= n; i++) {
          registrar('Lancamentos', Object.assign({
            id: novoId(), dia: diaDoItem(it, F), meio: 'cartao', conta_id: '', cartao_id: cartao.id, meio_nome: nomeCartao(cartao), obs: '',
            pago_em: '', valor_previsto: '', serie_id: '', natureza: '', destino_id: '', financiamento_id: '',
          }, campos, { valor: it.valor, fatura: somaMes(F, i - k), status: i > k ? 'previsto' : 'confirmado', compra_id: compra, parcela: n > 1 ? i : '', parcelas: n > 1 ? n : '' }));
          if (i !== k) nParc++;
        }
      });
      if (trocas.length) substituirVarios('Lancamentos', trocas);
    });
    try { if (imp.total !== null && imp.total !== undefined) sessionStorage.setItem('giro-total-banco', JSON.stringify({ cartao: cartao.id, mes: F, total: imp.total })); } catch (e) { /* */ }
    definirPref('ultimo_cartao', cartao.id);
    imp = null; guardarImp();
    faturaTela = { cartao: cartao.id, mes: F };
    irPara('faturas');
    salvou(vao.length + ' itens da fatura salvos' + (nParc ? ' (+' + nParc + ' parcelas em outras faturas)' : '') + '. Agora feche a fatura.');
  }

  // ---------- Desenho geral ----------
  function desenhar() {
    if ($('tela-app').classList.contains('escondido')) return;
    desenharAlertaBackup();
    if (secao === 'home') desenharHome();
    else if (secao === 'lancamentos') desenharLancamentos();
    else if (secao === 'faturas') desenharFaturas();
    else if (secao === 'importar') desenharImportar();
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
    abrirAtalhoPendente();
  }

  // ---------- Início ----------
  (function iniciar() {
    guardarAtalho();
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
