// G+iro · leitura de faturas de cartão em PDF.
// Tudo roda no aparelho: o PDF é lido pelo pdf.js (pasta vendor/pdfjs) e nada é enviado para fora.
// Um leitor por banco (Inter, Bradesco) e um leitor genérico para os outros (linhas com data e valor).
// Saída de lerFatura: { banco, final, vencimento ('AAAA-MM-DD' ou ''), total (número ou null),
//   itens: [{ d, m, y (ou null), descricao, valor, credito, pagamento, parcela, parcelas, final }] }
(function () {
  'use strict';

  const MESES = { jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12 };
  // valor numa célula: "1.669,19", "R$ 62,66", "+ R$ 594,75", "126,23 -", "-R$ 10,00"
  const RE_VALOR = /^([+-])?\s*(?:R\$\s*)?([+-])?\s*(\d{1,3}(?:\.\d{3})*,\s*\d\s*\d)\s*(-)?$/;

  function lerNumero(txt) { return Number(String(txt).replace(/\s/g, '').replace(/\./g, '').replace(',', '.')); }
  function valorDe(cel) {
    const m = RE_VALOR.exec(String(cel || '').trim());
    if (!m) return null;
    const sinal = m[1] || m[2] || (m[4] ? '-' : '');
    return { valor: lerNumero(m[3]), sinal };
  }

  // Junta os pedaços de texto do pdf.js em linhas (mesma altura) e células (espaço grande entre pedaços).
  // paginas: [[{ s, x, y, w }]] (x, y = posição do pedaço; w = largura)
  function montarLinhas(paginas) {
    const linhas = [];
    paginas.forEach((itens) => {
      const vis = itens.filter((i) => String(i.s).trim()).slice().sort((a, b) => b.y - a.y || a.x - b.x);
      const grupos = [];
      vis.forEach((i) => {
        const g = grupos.find((x) => Math.abs(x.y - i.y) <= 2);
        if (g) g.itens.push(i); else grupos.push({ y: i.y, itens: [i] });
      });
      grupos.sort((a, b) => b.y - a.y).forEach((g) => {
        const its = g.itens.sort((a, b) => a.x - b.x);
        const cels = []; let fim = null;
        its.forEach((i) => {
          const gap = fim === null ? 99 : i.x - fim;
          if (fim === null || gap > 5) cels.push(String(i.s).trim());
          else cels[cels.length - 1] += (gap < 0.3 ? '' : ' ') + String(i.s).trim();
          fim = Math.max(fim === null ? -1e9 : fim, i.x + (i.w || 0));
        });
        linhas.push(cels.map((c) => c.replace(/\s+/g, ' ')));
      });
    });
    return linhas;
  }

  function parcelaDe(txt) {
    let m = /\(?\s*parcela\s+(\d{1,2})\s+de\s+(\d{1,2})\s*\)?/i.exec(txt);
    if (m) return { parcela: +m[1], parcelas: +m[2], resto: txt.replace(m[0], '').trim() };
    m = /\s(\d{2})\/(\d{2})$/.exec(txt);
    if (m && +m[1] >= 1 && +m[1] <= +m[2] && +m[2] > 1) return { parcela: +m[1], parcelas: +m[2], resto: txt.slice(0, m.index).trim() };
    return null;
  }
  const ehPagamento = (desc) => /\bPAGTO\b|PAGAMENTO|PGTO/i.test(desc);
  const dataBr = (txt) => { const m = /(\d{2})\/(\d{2})\/(\d{4})/.exec(txt || ''); return m ? m[3] + '-' + m[2] + '-' + m[1] : ''; };

  // ---------- Inter ----------
  function lerInter(linhas) {
    const r = { banco: 'Inter', final: '', vencimento: '', total: null, itens: [] };
    let final = '';
    linhas.forEach((cels) => {
      const txt = cels.join(' ');
      const mc = /\d{4}\*{4}(\d{4})/.exec(txt);
      if (mc && !r.final) { r.final = mc[1]; final = mc[1]; if (!r.vencimento) r.vencimento = dataBr(txt); }
      if (/^CART[ÃA]O\s/i.test(cels[0] || '') && mc) final = mc[1];
      if (/^Total CART[ÃA]O/i.test(txt)) {
        const mv = /R\$\s*([\d.]+,\d{2})\s*$/.exec(txt);
        if (mv) r.total = Math.round(((r.total || 0) + lerNumero(mv[1])) * 100) / 100;
        return;
      }
      const md = /^(\d{1,2}) de ([a-zç]{3})\.? (\d{4})$/i.exec(cels[0] || '');
      if (!md || !MESES[md[2].toLowerCase()]) return;
      const v = valorDe(cels[cels.length - 1]);
      if (!v) return;
      let desc = (cels[1] || '').trim();
      const p = parcelaDe(desc);
      if (p) desc = p.resto;
      const credito = v.sinal === '+' || v.sinal === '-';
      r.itens.push({ d: +md[1], m: MESES[md[2].toLowerCase()], y: +md[3], descricao: desc, valor: v.valor, credito,
        pagamento: credito && ehPagamento(desc), parcela: p ? p.parcela : 0, parcelas: p ? p.parcelas : 0, final });
    });
    return r;
  }

  // ---------- Bradesco ----------
  function lerBradesco(linhas) {
    const r = { banco: 'Bradesco', final: '', vencimento: '', total: null, itens: [] };
    let final = '';
    linhas.forEach((cels, idx) => {
      const txt = cels.join(' ');
      const mc = /(?:N[úu]mero do Cart[ãa]o|Cart[ãa]o)\s+\d{4}\s+X{4}\s+X{4}\s+(\d{4})/i.exec(txt);
      if (mc) { final = mc[1]; if (!r.final) r.final = mc[1]; }
      if (!r.vencimento && /vencimento/i.test(txt)) {
        r.vencimento = dataBr(txt) || dataBr((linhas[idx + 1] || []).join(' '));
      }
      if (/Total da fatura em real/i.test(txt)) {
        const i = cels.findIndex((c) => /Total da fatura em real/i.test(c));
        const v = cels.slice(i + 1).map(valorDe).find(Boolean);
        if (v) r.total = v.valor;
        return;
      }
      if (!/^\d{2}\/\d{2}$/.test(cels[0] || '')) return;
      const ai = cels.findIndex((c, i) => i >= 2 && valorDe(c));
      if (ai < 0) return;
      let desc = cels[1] || '';
      let p = null;
      if (/^\d{2}\/\d{2}$/.test(cels[2] || '') && ai > 2) { const a = cels[2].split('/'); if (+a[0] >= 1 && +a[0] <= +a[1] && +a[1] > 1) p = { parcela: +a[0], parcelas: +a[1] }; }
      if (!p) { const pp = parcelaDe(desc); if (pp) { p = pp; desc = pp.resto; } }
      const v = valorDe(cels[ai]);
      const [d, m] = cels[0].split('/').map(Number);
      const credito = v.sinal === '-';
      r.itens.push({ d, m, y: null, descricao: desc.trim(), valor: v.valor, credito,
        pagamento: credito && ehPagamento(desc), parcela: p ? p.parcela : 0, parcelas: p ? p.parcelas : 0, final });
    });
    return r;
  }

  // ---------- Genérico: linha que começa com data (dd/mm ou dd/mm/aaaa) e tem um valor ----------
  function lerGenerico(linhas) {
    const r = { banco: '', final: '', vencimento: '', total: null, itens: [] };
    linhas.forEach((cels) => {
      const txt = cels.join(' ');
      if (!r.final) { const mc = /(?:\d{4}|X{4}|\*{4})[\s.*X]+(\d{4})\b/.exec(txt); if (mc && /cart/i.test(txt)) r.final = mc[1]; }
      if (!r.vencimento && /vencimento/i.test(txt)) r.vencimento = dataBr(txt);
      if (r.total === null && /total (da|desta) fatura/i.test(txt)) { const v = cels.map(valorDe).filter(Boolean).pop(); if (v) r.total = v.valor; }
      const md = /^(\d{2})\/(\d{2})(?:\/(\d{2,4}))?$/.exec(cels[0] || '');
      if (!md || cels.length < 3) return;
      const v = valorDe(cels[cels.length - 1]) || cels.slice(2).map(valorDe).find(Boolean);
      if (!v) return;
      let desc = cels[1];
      const p = parcelaDe(desc); if (p) desc = p.resto;
      const y = md[3] ? (md[3].length === 2 ? 2000 + +md[3] : +md[3]) : null;
      const credito = v.sinal === '-' || v.sinal === '+';
      r.itens.push({ d: +md[1], m: +md[2], y, descricao: desc.trim(), valor: v.valor, credito,
        pagamento: credito && ehPagamento(desc), parcela: p ? p.parcela : 0, parcelas: p ? p.parcelas : 0, final: '' });
    });
    return r;
  }

  function lerFatura(linhas) {
    const tudo = linhas.map((c) => c.join(' ')).join('\n');
    let r;
    if (/banco ?inter|bancointer|inter\.co\b/i.test(tudo)) r = lerInter(linhas);
    else if (/bradesco/i.test(tudo)) r = lerBradesco(linhas);
    else r = lerGenerico(linhas);
    if (!r.itens.length && r.banco) { const g = lerGenerico(linhas); if (g.itens.length) r = Object.assign(g, { banco: r.banco + ' (leitura genérica)' }); }
    return r;
  }

  // Lê um arquivo PDF (ArrayBuffer) com o pdf.js e devolve as linhas.
  let pdfjs = null;
  async function carregarPdfjs() {
    if (pdfjs) return pdfjs;
    const base = new URL('vendor/pdfjs/', document.baseURI);
    pdfjs = await import(new URL('pdf.min.mjs', base).href);
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', base).href;
    return pdfjs;
  }
  async function linhasDoPdf(buffer, senha) {
    const lib = await carregarPdfjs();
    const tarefa = lib.getDocument({ data: new Uint8Array(buffer), password: senha || undefined, isEvalSupported: false });
    const doc = await tarefa.promise;
    const paginas = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const pg = await doc.getPage(n);
      const tc = await pg.getTextContent();
      paginas.push(tc.items.filter((i) => typeof i.str === 'string').map((i) => ({ s: i.str, x: i.transform[4], y: i.transform[5], w: i.width })));
    }
    try { await tarefa.destroy(); } catch (e) { /* */ }
    return montarLinhas(paginas);
  }

  const api = { montarLinhas, lerFatura, linhasDoPdf, valorDe };
  if (typeof window !== 'undefined') window.GiroImport = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
