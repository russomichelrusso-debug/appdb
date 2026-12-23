const express = require('express');
const { esquecerCatalogo } = require('./lib/descontinuado');
const { lerComCache, esquecerTabela } = require('./lib/cacheTabela');
const { comSubfamilia } = require('./lib/subfamilias');
const { semOcultos } = require('./lib/produtosOcultos');
const router = express.Router();
const XLSX = require('@e965/xlsx');
const { pool, registrarImportacao } = require('../db');
const { avisarImportacao, quantos } = require('./lib/novidades');

// ---------------------------------------------------------------------
// Conversor da planilha "LISTA PADRÃO" (6 canais x 3 regiões, com
// tributação detalhada só pra MG/RJ/PR/SC/RS) pro catálogo completo:
// produto x canal x estado (27 UFs).
//
// Regra de preço final por estado (confirmada testando contra o cálculo
// real do Excel/LibreOffice na aba "TABELA DE PREÇOS" da planilha):
// - MG, RJ, PR, SC, RS: preço líquido (por canal+região) + IPI + ICMS-ST
//   específico do estado.
// - Todos os outros 22 estados (inclusive SP): preço líquido + IPI, sem
//   ICMS-ST adicional - é o máximo que a própria planilha original
//   calcula pra eles (ela também deixa em branco pra esses estados).
//
// Regra de "Preço Fixo" (sem desconto, só imposto): só vale pra Varejo,
// Atacado e E-commerce (confirmado na fórmula da aba TABELA DE PREÇOS -
// Moderno/Construtora/Institucional não têm essa trava).
// ---------------------------------------------------------------------

function normalizarFlagTexto(v) {
  return (v == null ? '' : String(v)).normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toUpperCase();
}

const CANAIS = ['VAREJO', 'ATACADO', 'E-COMMERCE', 'MODERNO', 'CONSTRUTORA', 'INSTITUCIONAL'];
const TODOS_ESTADOS = ['AC','AL','AM','AP','BA','CE','DF','ES','GO','MA','MG','MS','MT','PA','PB',
                       'PE','PI','PR','RJ','RN','RO','RR','RS','SC','SE','SP','TO'];
const ESTADOS_EXATOS = new Set(['MG', 'RJ', 'PR', 'SC', 'RS']);
const CODIGO_SKU_REGEX = /^[A-Za-z0-9._-]{1,30}$/;

function regiaoIndice(uf) {
  if (uf === 'SP') return 0;
  if (ESTADOS_EXATOS.has(uf)) return 1;
  return 2;
}
function colPrecificacao(canalIdx, regiaoIdx) {
  // PRECIFICAÇÃO: colunas 3,4,5 (1-based) = Varejo(SP,SULSUD,NNOCO); 6,7,8=Atacado...
  // devolve indice 0-based do array de linha
  return 2 + canalIdx * 3 + regiaoIdx;
}

function planilhaParaLinhas(sheet) {
  return XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null, raw: true });
}

// Erro de formato da planilha com mensagem escrita pra quem importa (vai pra tela).
class ErroPlanilha extends Error {}

function converterPlanilha(buffer) {
  // cellStyles/cellHTML/cellFormula desligados: sem isso, o SheetJS guarda
  // formatação e fórmula de cada célula junto do valor - com ~250 colunas x
  // ~1800 linhas na aba TRIBUTAÇÃO, isso sozinho já estourava a memória do
  // servidor (erro "JavaScript heap out of memory" visto em produção).
  const wb = XLSX.read(buffer, {
    type: 'buffer', cellDates: false, cellStyles: false, cellHTML: false, cellFormula: false, sheetStubs: false,
  });

  const wsRef = wb.Sheets['Referência Estados'];
  const wsTrib = wb.Sheets['TRIBUTAÇÃO'];
  const wsPrec = wb.Sheets['PRECIFICAÇÃO'];
  if (!wsRef || !wsTrib || !wsPrec) {
    throw new ErroPlanilha('Planilha não tem as abas esperadas (Referência Estados, TRIBUTAÇÃO, PRECIFICAÇÃO). Confira se é o arquivo certo.');
  }

  // estado -> coluna de %ST dentro de TRIBUTAÇÃO (1-based, coluna H da tabela de referência)
  const linhasRef = planilhaParaLinhas(wsRef);
  const estadosColunas = {};
  for (let i = 3; i < 30 && i < linhasRef.length; i++) {
    const row = linhasRef[i];
    if (!row) continue;
    const uf = row[0];
    if (!ESTADOS_EXATOS.has(uf)) continue;
    estadosColunas[uf] = { colSt: row[7], linha: row };
  }
  if (Object.keys(estadosColunas).length < 5) {
    throw new ErroPlanilha('Não encontrei os 5 estados esperados (MG,RJ,PR,SC,RS) na aba "Referência Estados". A planilha pode ter mudado de formato.');
  }
  // índice 0-based de %ST por estado exato, calculado uma vez só (evita
  // reabrir esse cálculo pra cada uma das ~1800 linhas de produto abaixo)
  const idxStPorEstado = {};
  for (const uf of ESTADOS_EXATOS) idxStPorEstado[uf] = estadosColunas[uf].colSt - 1;

  // ICMS-ST em guia (12/2026): produto que saiu do protocolo de ST com SP (PR: Protocolo
  // ICMS 111/2026) vem sem ST retido, e o comprador recolhe o ICMS-ST em guia na entrada.
  // A coluna "% ST INFORMATIVO" da "Referência Estados" diz em que coluna da TRIBUTAÇÃO
  // está esse % (sobre o preço com IPI). Achada pelo título, não por posição; só o PR
  // (decisão do usuário). Sem a coluna, a importação segue e devolve um aviso.
  const idxStGuiaPr = colunaStInformativo(linhasRef, estadosColunas);

  // Tudo abaixo é lido por posição: confere os títulos antes (ver conferirColunas).
  const linhasPrec = planilhaParaLinhas(wsPrec);
  const { linhaTrib, linhaPrec } = conferirColunas(wsTrib, linhasPrec, idxStPorEstado, idxStGuiaPr);
  const { colunaCbs, vigencia } = lerCabecalhos(wb);

  // TRIBUTAÇÃO: dados a partir da linha seguinte à dos títulos.
  // Extrai só os campos que realmente precisamos de cada linha (código, nome,
  // emb, ipi, família, %ST dos 5 estados exatos) - guardar a linha inteira
  // (250 colunas) por produto era o principal consumo de memória.
  const wsTribRange = XLSX.utils.decode_range(wsTrib['!ref']);
  const tribPorCodigo = {};
  const foraDaFaixa = [];
  for (let r = linhaTrib + 1; r <= wsTribRange.e.r; r++) {
    const codigoCell = wsTrib[XLSX.utils.encode_cell({ r, c: 0 })];
    if (!codigoCell || codigoCell.v == null) continue;
    const codigo = String(codigoCell.v).trim();
    const cel = (c) => { const x = wsTrib[XLSX.utils.encode_cell({ r, c })]; return x ? x.v : null; };
    const pctStPorEstado = {};
    for (const uf of ESTADOS_EXATOS) {
      const v = cel(idxStPorEstado[uf]);
      if (typeof v === 'number') pctStPorEstado[uf] = v;
      if (typeof v === 'number' && !(v >= 0 && v < 2)) foraDaFaixa.push(`${codigo} (ST ${uf} = ${v})`);
    }
    // IPI em % (5,2 em vez de 0,052) ou em texto: multiplicava o preço ou virava 0 sem ninguém ver
    const ipiCel = cel(5);
    if (ipiCel != null && String(ipiCel).trim() !== '' && !(Number(ipiCel) >= 0 && Number(ipiCel) < 1)) foraDaFaixa.push(`${codigo} (IPI = ${ipiCel})`);
    // só quando a nota não traz ST retido no PR (as duas nunca vêm juntas na lista de 11/2026)
    let stGuia = null;
    if (idxStGuiaPr != null && !(pctStPorEstado.PR > 0)) {
      let v = cel(idxStGuiaPr);
      if (typeof v === 'number' && v >= 2 && v < 100) v /= 100; // planilha com o % escrito (32,28) em vez de fração
      if (typeof v === 'number' && v > 0 && v < 2) stGuia = { PR: Math.round(v * 1e6) / 1e6 };
    }
    tribPorCodigo[codigo] = {
      nome: cel(1), emb: cel(2) || 1, ncm: cel(4), ipi: Number(cel(5)) || 0,
      familia: cel(173), pctStPorEstado, stGuia,
    };
  }
  if (foraDaFaixa.length) {
    throw new ErroPlanilha(`IPI ou ST com valor fora do normal em ${foraDaFaixa.length} produto(s): ${foraDaFaixa.slice(0, 5).join(', ')}. O app espera a fração (0,052 = 5,2%). Nada foi alterado.`);
  }
  delete wb.Sheets['TRIBUTAÇÃO']; // libera a planilha bruta da memória assim que já extraímos o que precisava

  // PRECIFICAÇÃO: mesma ideia - só os preços por canal/região + flag de preço fixo,
  // não a linha inteira (que tem ~23 colunas, bem menos pesada, mas mantém o padrão).
  const precPorCodigo = {};
  for (let i = linhaPrec + 1; i < linhasPrec.length; i++) {
    const row = linhasPrec[i];
    if (!row || row[0] == null) continue;
    precPorCodigo[String(row[0]).trim()] = row;
  }
  delete wb.Sheets['PRECIFICAÇÃO'];

  const produtos = [];
  for (const codigo of Object.keys(tribPorCodigo)) {
    const trib = tribPorCodigo[codigo];
    const prec = precPorCodigo[codigo];
    if (!prec) continue; // produto sem precificação, ignora

    const { nome, emb, ncm, ipi, familia, pctStPorEstado, stGuia } = trib;
    // Duas colunas indicam Preço Fixo: coluna U (índice 0-based 20), marcada
    // com o texto literal "PREÇO FIXO", e coluna V (índice 21, "NOVA
    // PRECIFICAÇÃO CORTADORES"), marcada com "PF" - essa segunda também é
    // Preço Fixo (categoria de cortadores com a nova precificação), não uma
    // flag à parte. Antes só a coluna V era lida, então produtos marcados só
    // na coluna U (ex: TRENA AÇO) nunca eram reconhecidos como Preço Fixo e
    // recebiam desconto comercial indevidamente.
    const ehPrecoFixo = (prec.length > 20 && normalizarFlagTexto(prec[20]) === 'PRECO FIXO') ||
      (prec.length > 21 && normalizarFlagTexto(prec[21]) === 'PF');

    const precosPorCanal = {};
    const precosSemImpostoPorCanal = {};
    for (let ci = 0; ci < CANAIS.length; ci++) {
      const canal = CANAIS[ci];
      const precosEstado = {};
      const precosEstadoSemImposto = {};
      for (const uf of TODOS_ESTADOS) {
        const regiaoIdx = regiaoIndice(uf);
        const idxPreco = colPrecificacao(ci, regiaoIdx);
        const precoLiquido = prec[idxPreco];
        if (typeof precoLiquido !== 'number') continue;
        const precoComIpi = precoLiquido * (1 + ipi);

        let precoFinal = precoComIpi;
        const pctSt = pctStPorEstado[uf];
        if (typeof pctSt === 'number') precoFinal = precoComIpi * (1 + pctSt);
        precosEstado[uf] = Math.round(precoFinal * 10000) / 10000;
        precosEstadoSemImposto[uf] = Math.round(precoLiquido * 10000) / 10000;
      }
      precosPorCanal[canal] = precosEstado;
      precosSemImpostoPorCanal[canal] = precosEstadoSemImposto;
    }

    produtos.push({
      codigo_sku: codigo,
      nome,
      emb,
      ncm: ncm != null ? String(ncm) : null,
      ipi,
      familia: familia != null ? String(familia) : null,
      preco_fixo: ehPrecoFixo,
      canais_fx: ehPrecoFixo ? ['VAREJO', 'ATACADO', 'E-COMMERCE'] : [],
      precos: precosPorCanal,
      precos_sem_imposto: precosSemImpostoPorCanal,
      st_guia: stGuia,
    });
  }

  produtos.semStInformativo = idxStGuiaPr == null;
  produtos.colunaCbs = colunaCbs;
  produtos.vigencia = vigencia;
  return produtos;
}

const normTitulo = (v) => String(v == null ? '' : v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
// índice 0-based da coluna "% ST INFORMATIVO" do PR na TRIBUTAÇÃO, ou null
function colunaStInformativo(linhasRef, estadosColunas) {
  if (!estadosColunas.PR) return null;
  for (let i = 0; i < 4 && i < linhasRef.length; i++) {
    const row = linhasRef[i] || [];
    const j = row.findIndex(v => normTitulo(v) === '% ST INFORMATIVO');
    if (j < 0) continue;
    const col = estadosColunas.PR.linha[j];
    return typeof col === 'number' && col >= 1 ? col - 1 : null;
  }
  return null;
}

// Trava da tabela de 01/2027 (12/2026): o conversor lê IPI, família, preços e %ST por posição, e uma
// coluna nova no meio (a da CBS) deslocaria tudo e publicaria preço errado pra equipe inteira. Confere
// o título de cada coluna usada e recusa a planilha dizendo qual mudou. Devolve a linha dos títulos das
// duas abas.
const semEspaco = (v) => normTitulo(v).replace(/ /g, '');
const REGIOES_PRECIFICACAO = ['SP', 'SUL/SUD', 'NO/NE/CE'];
function conferirColunas(wsTrib, linhasPrec, idxStPorEstado, idxStGuiaPr) {
  const linhasTrib = [];
  const ultimaCol = XLSX.utils.decode_range(wsTrib['!ref']).e.c;
  for (let r = 0; r < 8; r++) {
    linhasTrib.push(Array.from({ length: ultimaCol + 1 }, (_, c) => { const x = wsTrib[XLSX.utils.encode_cell({ r, c })]; return x ? x.v : null; }));
  }
  const acharTitulos = (linhas, aba) => {
    const i = linhas.slice(0, 8).findIndex(l => /^COD(IGO)?\.?$/.test(semEspaco(l && l[0])));
    if (i < 1) throw new ErroPlanilha(`Não encontrei a linha de títulos ("Cód.") na aba ${aba}. A planilha pode ter mudado de formato.`);
    return i;
  };
  const linhaTrib = acharTitulos(linhasTrib, 'TRIBUTAÇÃO');
  const linhaPrec = acharTitulos(linhasPrec, 'PRECIFICAÇÃO');
  const erros = [];
  const conferir = (aba, titulos, c, ok, esperado) => {
    if (!ok(semEspaco(titulos[c]))) {
      erros.push(`${aba}, coluna ${XLSX.utils.encode_col(c)}: esperava "${esperado}" e veio "${titulos[c] == null ? '' : String(titulos[c]).slice(0, 40)}"`);
    }
  };

  const tTrib = linhasTrib[linhaTrib];
  const conferirTrib = (c, ok, esperado) => conferir('TRIBUTAÇÃO', tTrib, c, ok, esperado);
  conferirTrib(1, t => t.startsWith('DESCRICAO'), 'Descrição');
  conferirTrib(2, t => t.startsWith('EMB'), 'Emb.Padrão');
  conferirTrib(4, t => t.includes('NCM'), 'Classif NCM');
  conferirTrib(5, t => t === 'IPI', 'IPI');
  conferirTrib(173, t => t.startsWith('FAMILIA'), 'FAMÍLIA COMERCIAL');
  // os blocos de imposto repetem as UFs: além da UF, o título do bloco (linha de cima) tem de ser "%ST"
  const blocos = linhasTrib[linhaTrib - 1];
  for (const uf of ESTADOS_EXATOS) {
    const c = idxStPorEstado[uf];
    conferirTrib(c, t => t === uf, uf);
    let b = c;
    while (b > 0 && !semEspaco(blocos[b])) b--;
    if (semEspaco(blocos[b]) !== '%ST') erros.push(`TRIBUTAÇÃO: a coluna do ST de ${uf} não está no bloco "%ST"`);
  }
  if (idxStGuiaPr != null) conferirTrib(idxStGuiaPr, t => /^%?(ST)?PR$/.test(t), '%ST PR');

  const tPrec = linhasPrec[linhaPrec];
  CANAIS.forEach((canal, ci) => REGIOES_PRECIFICACAO.forEach((regiao, ri) => {
    const c = colPrecificacao(ci, ri);
    conferir('PRECIFICAÇÃO', linhasPrec[linhaPrec - 1] || [], c, t => t === canal, canal);
    conferir('PRECIFICAÇÃO', tPrec, c, t => t === regiao, regiao);
  }));
  conferir('PRECIFICAÇÃO', tPrec, 20, t => t === 'PRECOFIXO', 'PREÇO FIXO');
  conferir('PRECIFICAÇÃO', tPrec, 21, t => t.includes('CORTADORES'), 'NOVA PRECIFICAÇÃO CORTADORES');

  if (erros.length) {
    throw new ErroPlanilha('As colunas da Lista de Preços mudaram de lugar ou de nome, e importar assim publicaria preço errado. '
      + erros.slice(0, 3).join('; ') + (erros.length > 3 ? ` (e mais ${erros.length - 3})` : '') + '. Nada foi alterado.');
  }

  return { linhaTrib, linhaPrec };
}

// Olha o alto de todas as abas (célula por célula: a TABELA DE PREÇOS tem 1 milhão de linhas no !ref):
// 1ª menção a CBS/IBS, em título ou nome de aba (o app ainda não calcula; a alíquota é igual pra todo
// produto e pode vir só na aba de consulta), e a data de "Vigênte a partir de:" (AAAA-MM-DD).
const LINHAS_CABECALHO = 15;
function lerCabecalhos(wb) {
  const falaDeCbs = (v) => /(^|[^A-Z])(CBS|IBS)([^A-Z]|$)/.test(normTitulo(v));
  let colunaCbs = wb.SheetNames.find(falaDeCbs) || null;
  let vigencia = null;
  for (const nome of wb.SheetNames) {
    const ws = wb.Sheets[nome];
    if (!ws || !ws['!ref']) continue;
    const { e } = XLSX.utils.decode_range(ws['!ref']);
    const cel = (r, c) => { const x = ws[XLSX.utils.encode_cell({ r, c })]; return x ? x.v : null; };
    for (let r = 0; r <= Math.min(e.r, LINHAS_CABECALHO - 1); r++) {
      for (let c = 0; c <= Math.min(e.c, 300); c++) {
        const v = cel(r, c);
        if (typeof v !== 'string') continue;
        if (!colunaCbs && falaDeCbs(v)) colunaCbs = v.trim().slice(0, 40);
        if (!vigencia && /^VIG\S* A PARTIR/.test(normTitulo(v))) vigencia = diaDaCelula(cel(r, c + 1));
      }
    }
  }
  return { colunaCbs, vigencia };
}
function diaDaCelula(v) {
  const dois = (n) => String(n).padStart(2, '0');
  if (typeof v === 'number') {
    const d = XLSX.SSF.parse_date_code(v);
    return d ? `${d.y}-${dois(d.m)}-${dois(d.d)}` : null;
  }
  const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(v || ''));
  return m ? `${m[3]}-${dois(m[2])}-${dois(m[1])}` : null;
}
const hojeBrasilia = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

// Quantos produtos tiveram o preço sem imposto (Varejo, uma UF por região) mudado em mais de 30%
// contra o catálogo de agora - coluna certa com valor errado passa pela conferência dos títulos - e em
// que estados o ICMS-ST retido sumiu de mais da metade dos produtos (bloco vazio ou sem valor calculado).
const VARIACAO_MAXIMA = 0.3;
const FRACAO_MAXIMA_VARIADOS = 0.1;
async function precosQueVariaramDemais(client, produtos) {
  const novos = new Map(produtos.map(p => [p.codigo_sku, p.precos_sem_imposto.VAREJO]));
  const { rows } = await client.query(
    `/* catalogo-precos:conferir-variacao */
     SELECT codigo_sku, precos_sem_imposto->'VAREJO'->'SP' AS "SP", precos_sem_imposto->'VAREJO'->'PR' AS "PR",
            precos_sem_imposto->'VAREJO'->'BA' AS "BA",
            ipi, precos_sem_imposto->'VAREJO'->'MG' AS sul_sem, precos->'VAREJO' AS com
     FROM catalogo_precos`);
  const temSt = (com, sem, ipi) => Number(com) > Number(sem) * (1 + (Number(ipi) || 0)) * 1.005;
  const novosPorCodigo = new Map(produtos.map(p => [p.codigo_sku, p]));
  const st = Object.fromEntries([...ESTADOS_EXATOS].map(uf => [uf, { antes: 0, agora: 0 }]));
  let comparados = 0;
  const variados = [];
  for (const r of rows) {
    const novo = novos.get(r.codigo_sku);
    const ufs = ['SP', 'PR', 'BA'].filter(uf => Number(r[uf]) > 0);
    if (!novo || !ufs.length) continue;
    comparados++;
    if (r.com && Number(r.sul_sem) > 0) {
      const p = novosPorCodigo.get(r.codigo_sku); // MG vale pelos 5: a região SUL/SUD tem o mesmo preço líquido
      for (const uf of ESTADOS_EXATOS) {
        if (!temSt(r.com[uf], r.sul_sem, r.ipi)) continue;
        st[uf].antes++;
        if (temSt(p.precos.VAREJO[uf], p.precos_sem_imposto.VAREJO[uf], p.ipi)) st[uf].agora++;
      }
    }
    if (ufs.some(uf => !(Math.abs((Number(novo[uf]) || 0) / Number(r[uf]) - 1) <= VARIACAO_MAXIMA))) variados.push(r.codigo_sku);
  }
  const semSt = Object.keys(st).filter(uf => st[uf].antes >= 20 && st[uf].agora < st[uf].antes / 2);
  return { comparados, variados, semSt, demais: comparados > 0 && variados.length / comparados > FRACAO_MAXIMA_VARIADOS };
}

// Importa a planilha inteira (base64) e substitui o catálogo completo no
// banco. Só admin (auditoria de segurança 12/2026: troca o preço de todos os
// aparelhos - um token roubado ou um arquivo errado de vendedor publicava preço
// errado pra equipe inteira). A importação por e-mail chama importarCatalogoPrecos direto.
const TAMANHO_MAX_PLANILHA_BYTES = 10 * 1024 * 1024; // 10MB

router.post('/importar', async (req, res) => {
  if (!req.usuario?.is_admin) return res.status(403).json({ erro: 'Só administrador pode importar a Lista de Preços.' });
  const { arquivoBase64 } = req.body;
  if (!arquivoBase64) return res.status(400).json({ erro: 'Envie { arquivoBase64: "..." } com o arquivo .xlsx em base64.' });
  if (arquivoBase64.length > TAMANHO_MAX_PLANILHA_BYTES * 4 / 3) {
    return res.status(413).json({ erro: 'Arquivo muito grande. O limite é 10MB.' });
  }
  const r = await importarCatalogoPrecos(Buffer.from(arquivoBase64, 'base64'), req.usuario);
  res.status(r.status).json(r.json);
});

// Também chamada pela importação automática por e-mail (routes/importacaoEmail.js)
// - devolve { status, json } em vez de responder direto.
// opcoes.maxFracaoRemovida (só o caminho do e-mail, decisão do usuário): recusa
// (422) a planilha que tiraria do catálogo mais que essa fração dos códigos que
// ele tem hoje - uma lista cortada/errada publicada sem ninguém olhar esvaziava
// o catálogo de todos os aparelhos. A importação manual pelo Painel não tem trava.
// O mesmo vale pra lista com CBS/IBS (o app ainda não soma), com vigência futura e com
// preço que variou demais ou ST que sumiu: o e-mail recusa, o Painel importa e avisa.
// Coluna fora do lugar e IPI/ST fora da faixa são recusados nos dois.
async function importarCatalogoPrecos(buffer, usuario, opcoes = {}) {
  if (buffer.length > TAMANHO_MAX_PLANILHA_BYTES) return { status: 413, json: { erro: 'Arquivo muito grande. O limite é 10MB.' } };
  let produtos;
  try {
    produtos = converterPlanilha(buffer);
  } catch (e) {
    console.error('Erro ao converter planilha:', e);
    // só a nossa mensagem (aba/estado faltando) vai pra tela; erro de dentro do leitor de planilha
    // fica no log (auditoria de segurança 12/2026: o texto cru do SheetJS ia pro app)
    const msg = e instanceof ErroPlanilha ? e.message
      : 'O arquivo não pôde ser lido como planilha .xlsx. Confira se é a LISTA PADRÃO original (sem abrir e salvar em outro programa).';
    return { status: 400, json: { erro: 'Erro ao ler a planilha: ' + msg } };
  }

  if (produtos.length === 0) {
    return { status: 400, json: { erro: 'Nenhum produto encontrado na planilha - confira se é o arquivo certo.' } };
  }

  const codigosInvalidos = produtos.filter(p => !CODIGO_SKU_REGEX.test(p.codigo_sku)).map(p => p.codigo_sku);
  if (codigosInvalidos.length > 0) {
    return { status: 400, json: {
      erro: 'Códigos de produto em formato inválido na planilha: ' + codigosInvalidos.slice(0, 10).join(', '),
    } };
  }

  const automatica = opcoes.maxFracaoRemovida != null;
  const avisos = [];
  if (produtos.colunaCbs) {
    const msg = `A planilha tem coluna de CBS/IBS ("${produtos.colunaCbs}"), que o app ainda não soma no preço.`;
    if (automatica) return { status: 422, json: { erro: msg + ' Não foi importada - para publicar mesmo assim, importe pelo Painel.' } };
    avisos.push(msg);
  }
  // o preço vale na hora em todos os aparelhos: tabela de janeiro que chega em dezembro não pode entrar sozinha
  if (produtos.vigencia && produtos.vigencia > hojeBrasilia()) {
    const msg = `A Lista de Preços só vale a partir de ${produtos.vigencia.split('-').reverse().join('/')}.`;
    if (automatica) return { status: 422, json: { erro: msg + ' Não foi importada - importe pelo Painel nesse dia.' } };
    avisos.push(msg + ' Os preços novos já estão valendo no app.');
  }

  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    if (opcoes.maxFracaoRemovida != null) {
      // dentro da transação, antes de gravar: conta contra o catálogo de agora
      const conf = await client.query(
        `/* catalogo-precos:conferir-remocao */
         SELECT count(*)::int AS total, count(*) FILTER (WHERE codigo_sku <> ALL($1::text[]))::int AS sairiam FROM catalogo_precos`,
        [produtos.map(p => p.codigo_sku)]
      );
      const { total, sairiam } = conf.rows[0];
      if (total > 0 && sairiam / total > opcoes.maxFracaoRemovida) {
        await client.query('ROLLBACK');
        const pct = (n) => (n * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
        return { status: 422, json: {
          erro: `A planilha tiraria ${sairiam} de ${total} produtos do catálogo (${pct(sairiam / total)}%, o limite da importação automática é ${pct(opcoes.maxFracaoRemovida)}%). `
            + 'Não foi importada - confira o arquivo e, se estiver certo, importe pelo Painel.',
          produtosQueSairiam: sairiam, produtosNoCatalogo: total,
        } };
      }
    }
    const variacao = await precosQueVariaramDemais(client, produtos);
    if (variacao.demais || variacao.semSt.length) {
      const partes = [];
      if (variacao.demais) partes.push(`O preço sem imposto de ${variacao.variados.length} de ${variacao.comparados} produtos mudou mais de ${VARIACAO_MAXIMA * 100}% (ex.: ${variacao.variados.slice(0, 5).join(', ')}).`);
      if (variacao.semSt.length) partes.push(`O ICMS-ST retido sumiu de mais da metade dos produtos em ${variacao.semSt.join(', ')}.`);
      const msg = partes.join(' ');
      if (automatica) {
        await client.query('ROLLBACK');
        return { status: 422, json: { erro: msg + ' Não foi importada - confira o arquivo e, se estiver certo, importe pelo Painel.' } };
      }
      avisos.push(msg + ' Confira os preços.');
    }
    await client.query(
      `INSERT INTO catalogo_precos (codigo_sku, nome, emb, ncm, ipi, familia, preco_fixo, canais_fx, precos, precos_sem_imposto, atualizado_em, st_guia)
       SELECT * FROM UNNEST(
         $1::text[], $2::text[], $3::int[], $4::text[], $5::numeric[], $6::text[], $7::boolean[], $8::jsonb[], $9::jsonb[], $10::jsonb[], $11::timestamptz[], $12::jsonb[]
       )
       ON CONFLICT (codigo_sku) DO UPDATE SET
         nome = EXCLUDED.nome, emb = EXCLUDED.emb, ncm = EXCLUDED.ncm, ipi = EXCLUDED.ipi,
         familia = EXCLUDED.familia, preco_fixo = EXCLUDED.preco_fixo, canais_fx = EXCLUDED.canais_fx,
         precos = EXCLUDED.precos, precos_sem_imposto = EXCLUDED.precos_sem_imposto, atualizado_em = EXCLUDED.atualizado_em,
         st_guia = EXCLUDED.st_guia`,
      [
        produtos.map(p => p.codigo_sku),
        produtos.map(p => p.nome),
        // Math.round(Number(...)) || 1: a planilha às vezes traz "emb" como
        // decimal ou texto - um valor assim quebrava o cast ::int[] inteiro
        // e derrubava a importação inteira por causa de UM produto.
        produtos.map(p => Math.round(Number(p.emb)) || 1),
        produtos.map(p => p.ncm),
        produtos.map(p => p.ipi),
        produtos.map(p => p.familia),
        produtos.map(p => p.preco_fixo),
        produtos.map(p => JSON.stringify(p.canais_fx)),
        produtos.map(p => JSON.stringify(p.precos)),
        produtos.map(p => JSON.stringify(p.precos_sem_imposto)),
        produtos.map(() => new Date()),
        produtos.map(p => (p.st_guia ? JSON.stringify(p.st_guia) : null)),
      ]
    );
    // Produto novo da lista entra também no cadastro de produtos (o que pedido e
    // levantamento referenciam) - antes só o /api/produtos/sync (admin abrindo o
    // Painel) fazia isso, e o pedido com o produto novo era recusado. Só os que
    // ainda não existem: nome/categoria dos que já estão lá ficam como o sync pôs.
    const produtosCriados = await client.query(
      `/* catalogo-precos:produtos-novos */
       INSERT INTO produtos (codigo_sku, nome, categoria)
       SELECT codigo_sku, COALESCE(NULLIF(trim(nome), ''), codigo_sku), familia
       FROM UNNEST($1::text[], $2::text[], $3::text[]) AS t(codigo_sku, nome, familia)
       ON CONFLICT (codigo_sku) DO NOTHING`,
      [produtos.map(p => p.codigo_sku), produtos.map(p => (p.nome == null ? null : String(p.nome))), produtos.map(p => p.familia)]
    );
    // A planilha é a fonte completa do catálogo (não um lote parcial) - um
    // produto que saiu dela deve sair do catálogo também, senão fica com
    // preço desatualizado pra sempre (o comentário da rota já dizia
    // "substitui o catálogo completo", mas só fazia upsert até aqui).
    const removidos = await client.query(
      'DELETE FROM catalogo_precos WHERE codigo_sku <> ALL($1::text[]) RETURNING codigo_sku',
      [produtos.map(p => p.codigo_sku)]
    );
    await client.query('COMMIT');
    if (removidos.rowCount > 0) {
      console.log(`Catálogo de preços: ${removidos.rowCount} produto(s) removido(s) por não estarem mais na planilha.`);
    }
    esquecerTabela('catalogo_precos');
    esquecerTabela('produtos'); // a importação também cria produto novo no cadastro
    esquecerCatalogo(); // "Descontinuado" passa a valer pelo catálogo novo na próxima consulta
    await registrarImportacao(usuario?.id, 'catalogo-precos/importar', produtos.length);
    await avisarImportacao('catalogo-precos', quantos(produtos.length, 'produto', 'produtos'));
    const json = { ok: true, produtosImportados: produtos.length, produtosRemovidos: removidos.rowCount, produtosNovos: produtosCriados.rowCount || 0,
      produtosComStGuia: produtos.filter(p => p.st_guia).length };
    if (produtos.semStInformativo) {
      avisos.push('A planilha não tem a coluna "% ST INFORMATIVO" do PR (aba Referência Estados): o ICMS-ST em guia dos itens sem ST retido não vai aparecer nos preços do PR.');
    } else if (json.produtosComStGuia === 0) {
      avisos.push('A coluna "% ST INFORMATIVO" do PR veio sem nenhum % (aba TRIBUTAÇÃO): nenhum preço do PR vai mostrar ICMS-ST em guia.');
    }
    if (avisos.length) json.aviso = avisos.join(' ');
    return { status: 200, json };
  } catch (e) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch (rollbackErr) { console.error('Erro no rollback:', rollbackErr); }
    }
    console.error(e);
    return { status: 500, json: { erro: 'Erro ao salvar catálogo no banco.' } };
  } finally {
    if (client) client.release();
  }
}

// Devolve o catálogo completo, no formato que o app usa como "fonte
// automática" (substitui o precos.json estático do GitHub Pages - agora
// todo aparelho busca direto do servidor).
// Resposta pronta por versão da tabela (lote 2 da auditoria, 11/2026): até aqui o corpo levava a hora do pedido
// (generatedAt), o ETag mudava a cada abertura e o celular baixava os ~1,25 MB toda vez, mesmo com o catálogo igual.
// Agora o JSON é montado uma vez por leitura do cache (lerComCache devolve as mesmas linhas enquanto a tabela não
// muda), com ETag do conteúdo; o navegador manda If-None-Match sozinho e recebe 304 sem corpo. generatedAt = quando
// essa versão foi montada (o app não usa).
const crypto = require('crypto');
const respostaPronta = new WeakMap(); // linhas do cache -> { corpo, etag }
function respostaDoCatalogo(rows) {
  let r = respostaPronta.get(rows);
  if (!r) {
    const corpo = JSON.stringify({
      version: 'Catálogo do servidor',
      generatedAt: new Date().toISOString(),
      canais: CANAIS,
      // subfamília de marketing (routes/lib/subfamilias.js) por cima da linha do
      // cache, sem mexer nela
      // sem os produtos ocultos (routes/lib/produtosOcultos.js)
      produtos: comSubfamilia(semOcultos(rows)),
    });
    const conteudo = corpo.replace(/"generatedAt":"[^"]*",/, '');
    r = { corpo, etag: 'W/"cat-' + crypto.createHash('sha1').update(conteudo).digest('base64url') + '"' };
    respostaPronta.set(rows, r);
  }
  return r;
}

router.get('/', async (req, res) => {
  try {
    // do cache enquanto a tabela não mudar (routes/lib/cacheTabela.js: ~1,25 MB
    // por leitura era o maior gasto de egress do Supabase)
    const rows = await lerComCache('catalogo_precos', 'catalogo_precos',
      'SELECT codigo_sku, nome, emb, ncm, ipi, familia, preco_fixo, canais_fx, precos, precos_sem_imposto, st_guia FROM catalogo_precos ORDER BY codigo_sku');
    const { corpo, etag } = respostaDoCatalogo(rows);
    // no-cache = o navegador guarda, mas pergunta toda vez (If-None-Match); o res.send responde 304 quando bate
    res.set('Cache-Control', 'private, no-cache');
    res.set('ETag', etag);
    res.type('json').send(corpo);
  } catch (e) {
    console.error(e);
    res.status(500).json({ erro: 'Erro ao buscar catálogo.' });
  }
});

module.exports = router;
module.exports.importarCatalogoPrecos = importarCatalogoPrecos;
module.exports.converterPlanilha = converterPlanilha; // exposto só pra teste da conversão sem precisar subir o servidor inteiro
