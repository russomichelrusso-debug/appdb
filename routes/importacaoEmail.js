// Importação automática por e-mail: um script do Google no Gmail que recebe
// os relatórios da Cortag (scripts/gmail-importacao/Codigo.gs) manda cada
// anexo pra cá e o app publica sozinho - mesma leitura da planilha do Painel
// (importadores.js) e mesma gravação das rotas de importação manual.
//
// Decisões do usuário (10/2026): publica DIRETO (sem confirmação), inclusive a
// Lista de Preços; arquivo recusado não avisa ninguém no app - o script marca
// o e-mail com "Cortag/Falhou" e o admin importa na mão. Chegam por e-mail:
//  - noreply@cortag.com.br: Carteira/Faturamento (Repres-*.xlsx, todo dia de
//    madrugada), Classificatório (DD.MM.AAAA_..._Classificatorio.xlsx) e
//    itens em falta (ESCE007-*.xlsx = previsão de estoque) e, todo dia 2, o
//    "Relatório de Clientes Sem Compra" (anexo com nome cortado e sem
//    extensão - o script reconhece pelo assunto e manda com nome .xlsx) e, sem
//    dia fixo, a "Previa Relatório de Inadimplência" (anexo "20.xlsx", também
//    reconhecida pelo assunto);
//  - vendas@cortag.com: LISTA PADRÃO ... SUL SUDESTE ... .xlsx (catálogo).
//
// Remetente: o script só manda e-mail que o Gmail autenticou como da Cortag
// (DKIM/DMARC) e aqui cada tipo só vale do remetente dele (REMETENTE_DO_TIPO
// em lib/emailCortag.js) - o "De:" sozinho se falsifica.
//
// Autenticação: não é login do Google, é a chave IMPORTACAO_EMAIL_CHAVE (Render)
// no cabeçalho X-Chave-Importacao - conferida no server.js ANTES de ler o
// corpo (até 25 MB), pra ninguém sem a chave fazer o servidor ler arquivo.
// O mesmo arquivo (hash) não é importado duas vezes.
const crypto = require('crypto');
const express = require('express');
const XLSX = require('@e965/xlsx');
const router = express.Router();
const { pool } = require('../db');
const { requireAuth } = require('../middleware/auth');
const Importadores = require('../importadores');
const { importarRelatorioOficial } = require('./pedidosOficiais');
const { importarCatalogoPrecos } = require('./catalogoPrecos');
const { importarPrevisaoEstoque } = require('./previsaoEstoque');
const { importarClassificatorioErp } = require('./clientesClassificatorio');
const { importarClientesSemCompra } = require('./reativacao');
const { importarInadimplencia } = require('./inadimplencia');
const { acharClientePorNome } = require('../clientMatcher');
const { ehPedidoBloqueado, ehPedidoAvista, lerPedidoBloqueado, lerPedidoAvista, ehCancelamentoSaldo, lerCancelamentoSaldo,
  remetenteValido, REMETENTE_DO_TIPO, enderecoDoRemetente } = require('./lib/emailCortag');
const { sqlBloqueioAtivo } = require('./lib/pedidosBloqueados');
const { esquecerTabela } = require('./lib/cacheTabela');
const { avisarImportacao } = require('./lib/novidades');

const TAMANHO_MAX_BYTES = 10 * 1024 * 1024;
// Lista de Preços pelo e-mail que tiraria mais que isso dos códigos do catálogo
// é recusada ("Cortag/Falhou") - decisão do usuário, 10/2026
const MAX_FRACAO_CATALOGO_REMOVIDA = 0.05;
const USUARIO_EMAIL = { id: null, email: 'importação por e-mail', is_admin: true };
const ROTULO_TIPO = {
  relatorio: 'Relatório oficial',
  precos: 'Lista de Preços',
  classificatorio: 'Classificatório',
  previsao: 'Itens em falta (previsão de estoque)',
  semcompra: 'Clientes sem compra',
  inadimplencia: 'Inadimplência',
  bloqueado: 'Pedido bloqueado',
  avista: 'Pedido à vista',
  cancelamento: 'Cancelamento de saldo em carteira',
};

function chaveImportacaoValida(req) {
  const esperada = process.env.IMPORTACAO_EMAIL_CHAVE || '';
  if (esperada.length < 32) return false; // sem chave configurada, a rota fica fechada
  const recebida = req.get('X-Chave-Importacao') || '';
  // compara o hash (mesmo tamanho) em tempo constante
  const a = crypto.createHash('sha256').update(esperada).digest();
  const b = crypto.createHash('sha256').update(recebida).digest();
  return crypto.timingSafeEqual(a, b);
}

class Recusado extends Error {}

function conferirRemetente(tipo, corpo) {
  if (!remetenteValido(tipo, corpo.remetente)) {
    throw new Recusado(`${ROTULO_TIPO[tipo]} só vale de ${[].concat(REMETENTE_DO_TIPO[tipo] || []).join(' ou ')} (veio de "${String(corpo.remetente || '').slice(0, 120)}").`);
  }
}

// Erro dos leitores de planilha (aba/coluna faltando, valor corrompido) é da
// planilha: recusada, não adianta tentar de novo. Qualquer outro erro que
// escape é nosso (banco etc.) e o script tenta de novo.
function lendo(ler) {
  try { return ler(); } catch (e) { throw new Recusado(e.message); }
}

// Lê a planilha do tipo reconhecido e grava pelo mesmo caminho da importação
// manual. Devolve { status, json } da função de importação.
async function importarPorTipo(tipo, buffer, nomeArquivo) {
  if (tipo === 'relatorio') {
    const { itens, classificacoes, pendentesPagamento, titulosAvista } = lendo(() => Importadores.lerRelatorioOficial(XLSX, buffer));
    if (itens.length === 0 && pendentesPagamento === null && titulosAvista === null) {
      throw new Recusado('Nenhum item reconhecido nas abas "Carteira"/"Faturamento" desta planilha.');
    }
    return importarRelatorioOficial({
      itens, classificacoes,
      ...(pendentesPagamento !== null ? { pendentes_pagamento: pendentesPagamento } : {}),
      ...(titulosAvista !== null ? { titulos_avista: titulosAvista } : {}),
    }, USUARIO_EMAIL);
  }
  if (tipo === 'precos') {
    // só a lista da região do representante - outra região sobrescreveria o catálogo
    if (!/SUL\s*SUDESTE/i.test(nomeArquivo)) throw new Recusado('Lista de Preços que não é a SUL SUDESTE - não importada.');
    // trava só deste caminho: lista que tiraria mais de 5% dos códigos é recusada
    return importarCatalogoPrecos(buffer, USUARIO_EMAIL, { maxFracaoRemovida: MAX_FRACAO_CATALOGO_REMOVIDA });
  }
  if (tipo === 'classificatorio') {
    const itens = lendo(() => Importadores.lerClassificatorio(XLSX, buffer));
    const dataRelatorio = Importadores.dataRelatorioClassificatorio(nomeArquivo);
    const apuradoAte = itens.reduce((max, it) => (it.ultimaCompra && it.ultimaCompra > (max || '') ? it.ultimaCompra : max), null);
    return importarClassificatorioErp({ itens, dataRelatorio, apuradoAte });
  }
  if (tipo === 'previsao') {
    const mapa = lendo(() => Importadores.lerPrevisao(XLSX, buffer));
    const itens = Object.entries(mapa).map(([codigo_sku, p]) => ({
      codigo_sku, qt_disponivel: p.qtDisponivel, qt_carteira: p.qtCarteira,
      qt_compra: p.qtCompra, previsao: p.previsao, saldo: p.saldo,
    }));
    if (itens.length === 0) throw new Recusado('Nenhuma linha reconhecida — confira se a coluna "Item" existe na planilha.');
    return importarPrevisaoEstoque(itens, USUARIO_EMAIL);
  }
  if (tipo === 'inadimplencia') {
    return importarInadimplencia(lendo(() => Importadores.lerInadimplencia(XLSX, buffer)), USUARIO_EMAIL);
  }
  if (tipo === 'semcompra') {
    return importarClientesSemCompra(lendo(() => Importadores.lerClientesSemCompra(XLSX, buffer)), USUARIO_EMAIL);
  }
  throw new Recusado('Tipo de planilha não importado por e-mail.');
}

async function registrar(hash, corpo, tipo, status, erro, resultado) {
  await pool.query(
    `/* importacao-email:registrar */
     INSERT INTO importacoes_email (hash, nome_arquivo, tipo, remetente, assunto, mensagem_id, recebido_em, status, erro, resultado)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (hash) DO UPDATE SET nome_arquivo = EXCLUDED.nome_arquivo, tipo = EXCLUDED.tipo, remetente = EXCLUDED.remetente,
       assunto = EXCLUDED.assunto, mensagem_id = EXCLUDED.mensagem_id, recebido_em = EXCLUDED.recebido_em,
       status = EXCLUDED.status, erro = EXCLUDED.erro, resultado = EXCLUDED.resultado, atualizado_em = now()`,
    [hash, String(corpo.nome || '').slice(0, 300), tipo, String(corpo.remetente || '').slice(0, 300) || null,
     String(corpo.assunto || '').slice(0, 300) || null, String(corpo.mensagemId || '').slice(0, 100) || null,
     isNaN(new Date(corpo.recebidoEm).getTime()) ? null : new Date(corpo.recebidoEm).toISOString(),
     status, erro ? String(erro).slice(0, 1000) : null, resultado ? JSON.stringify(resultado) : null]);
}

// Respostas pro script: 200 = importado (ou já importado antes); 422 = arquivo
// recusado (marca "Cortag/Falhou", não tenta de novo); 5xx = tentar de novo na
// próxima rodada (servidor/banco com problema, ou e-mail que esta versão do
// servidor ainda não conhece - deploy subindo).
router.post('/arquivo', async (req, res) => {
  // a chave já foi conferida antes de ler o corpo (server.js); de novo aqui
  // pra rota nunca ficar aberta se o middleware mudar
  if (!chaveImportacaoValida(req)) return res.status(401).json({ erro: 'Chave de importação inválida.' });
  const corpo = req.body || {};
  const nome = String(corpo.nome || '');
  if (!/\.xlsx?$/i.test(nome) || typeof corpo.arquivoBase64 !== 'string' || !corpo.arquivoBase64) {
    return res.status(422).json({ erro: 'Envie { nome: "...xlsx", arquivoBase64 }.' });
  }
  if (corpo.arquivoBase64.length > TAMANHO_MAX_BYTES * 4 / 3 + 4) return res.status(422).json({ erro: 'Arquivo maior que 10 MB.' });
  const buffer = Buffer.from(corpo.arquivoBase64, 'base64');
  const hash = crypto.createHash('sha256').update(buffer).digest('hex');

  try {
    const ja = await pool.query("/* importacao-email:ja-importado */ SELECT tipo FROM importacoes_email WHERE hash = $1 AND status = 'ok'", [hash]);
    if (ja.rows.length) return res.json({ ok: true, duplicado: true, tipo: ja.rows[0].tipo });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ erro: 'Erro ao consultar importações anteriores.' });
  }

  let tipo = null;
  try {
    try { tipo = Importadores.detectarTipoPlanilha(XLSX, buffer); } catch (e) { throw new Recusado('Não foi possível abrir a planilha: ' + e.message); }
    if (!ROTULO_TIPO[tipo]) throw new Recusado(tipo ? `Planilha de "${tipo}" não é importada por e-mail.` : 'Tipo de planilha não reconhecido.');
    conferirRemetente(tipo, corpo);
    const r = await importarPorTipo(tipo, buffer, nome);
    if (r.status >= 500) {
      // falha nossa (banco): o script tenta de novo na próxima rodada
      await registrar(hash, corpo, tipo, 'falhou', r.json && r.json.erro, null).catch(() => { });
      return res.status(503).json({ erro: (r.json && r.json.erro) || 'Erro ao importar.', tipo });
    }
    if (r.status >= 400) throw new Recusado((r.json && r.json.erro) || 'Planilha recusada.');
    // já gravou: se só o registro falhar, a importação continua valendo (antes
    // virava 422 e o e-mail ganhava "Cortag/Falhou" com o arquivo dentro do app)
    try {
      await registrar(hash, corpo, tipo, 'ok', null, r.json);
    } catch (err) {
      console.error(`Importação por e-mail: "${nome}" importado, mas o registro em importacoes_email falhou:`, err);
    }
    console.log(`Importação por e-mail: ${ROTULO_TIPO[tipo]} "${nome}" importado.`);
    res.locals.registro = { acao: 'importação por e-mail', alvo: ROTULO_TIPO[tipo] || tipo, detalhe: nome, usuarioEmail: 'importação por e-mail' };
    res.json({ ok: true, tipo, resultado: r.json });
  } catch (e) {
    if (!(e instanceof Recusado)) {
      // erro nosso (banco, bug): o script tenta de novo; a mensagem crua fica
      // só no log do servidor
      console.error('Importação por e-mail:', e);
      await registrar(hash, corpo, tipo, 'falhou', 'Erro interno ao importar - o script tenta de novo.', null).catch(err => console.error(err));
      return res.status(503).json({ erro: 'Erro ao importar - tente de novo.', tipo });
    }
    // planilha recusada (leitores, validação, remetente) - não adianta tentar de novo
    await registrar(hash, corpo, tipo, 'falhou', e.message, null).catch(err => console.error(err));
    console.warn(`Importação por e-mail recusada: "${nome}" - ${e.message}`);
    res.status(422).json({ erro: e.message, tipo });
  }
});

// ---- E-mails sem planilha: só o texto (assunto + corpo) ----
// Pedido Bloqueado e Pedido de Venda à Vista (noreply@cortag.com.br) - decisões
// do usuário (10/2026): selo no pedido/card do cliente + push no horário
// comercial, um aviso por pedido. E-mail antigo (a 1ª rodada do script olha 7
// dias pra trás) grava o selo mas não gera push.
const PUSH_SO_SE_RECEBIDO_HA_DIAS = 2;

function dataDoEmail(corpo) {
  const d = new Date(corpo.recebidoEm);
  return isNaN(d.getTime()) || d.getTime() > Date.now() + 60000 ? new Date() : d;
}
function recente(data) {
  return Date.now() - data.getTime() < PUSH_SO_SE_RECEBIDO_HA_DIAS * 86400000;
}
async function nomeDoCliente(codigoOficial, nomeDoEmail) {
  if (codigoOficial) {
    const r = await pool.query('/* importacao-email:cliente-por-codigo */ SELECT nome FROM clientes WHERE codigo_oficial = $1', [codigoOficial]);
    if (r.rows.length) return r.rows[0].nome;
  }
  return nomeDoEmail || 'cliente';
}

async function receberPedidoBloqueado(p, recebidoEm) {
  await pool.query(
    `/* importacao-email:bloqueado */
     INSERT INTO pedidos_bloqueados (nr_pedido, cliente_codigo_oficial, cliente_nome, motivo, recebido_em)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (nr_pedido) DO UPDATE SET
       cliente_codigo_oficial = COALESCE(EXCLUDED.cliente_codigo_oficial, pedidos_bloqueados.cliente_codigo_oficial),
       cliente_nome = COALESCE(EXCLUDED.cliente_nome, pedidos_bloqueados.cliente_nome),
       motivo = EXCLUDED.motivo, recebido_em = GREATEST(pedidos_bloqueados.recebido_em, EXCLUDED.recebido_em), atualizado_em = now()`,
    [p.nr_pedido, p.cliente_codigo_oficial, p.cliente_nome, p.motivo, recebidoEm.toISOString()]);
  const ativo = await pool.query(`/* importacao-email:bloqueio-ativo */ SELECT 1 FROM pedidos_bloqueados pb WHERE pb.nr_pedido = $1 AND ${sqlBloqueioAtivo('pb')}`, [p.nr_pedido]);
  const avisar = ativo.rows.length > 0 && recente(recebidoEm);
  if (avisar) {
    const cliente = await nomeDoCliente(p.cliente_codigo_oficial, p.cliente_nome);
    await avisarImportacao('pedido-bloqueado', [cliente, p.motivo_curto].filter(Boolean).join(' · '), { titulo: `Pedido ${p.nr_pedido} bloqueado` });
  }
  return { ...p, ativo: ativo.rows.length > 0, avisado: avisar };
}

async function receberPedidoAvista(p, recebidoEm) {
  // relatório oficial importado DEPOIS deste e-mail já traz a foto certa da
  // aba "Aguardando Pagamento" (sumiu = pago): não ressuscita o pedido
  const maisNovo = await pool.query(
    `/* importacao-email:relatorio-mais-novo */
     SELECT 1 FROM importacoes_email WHERE tipo = 'relatorio' AND status = 'ok' AND recebido_em > $1 LIMIT 1`,
    [recebidoEm.toISOString()]);
  if (maisNovo.rows.length) return { ...p, ignorado: 'relatório oficial mais novo já importado' };
  // código do cliente: pelo pedido no relatório oficial ou pelo nome
  let codigo = null;
  const doPedido = await pool.query('/* importacao-email:cliente-do-pedido */ SELECT cliente_codigo_oficial FROM pedidos_oficiais_itens WHERE nr_pedido = $1 LIMIT 1', [p.nr_pedido]);
  if (doPedido.rows.length) codigo = doPedido.rows[0].cliente_codigo_oficial;
  else {
    const id = await acharClientePorNome(pool, p.cliente_nome);
    if (id) codigo = ((await pool.query('/* importacao-email:codigo-do-cliente */ SELECT codigo_oficial FROM clientes WHERE id = $1', [id])).rows[0] || {}).codigo_oficial || null;
  }
  const dia = recebidoEm.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  await pool.query(
    `/* importacao-email:avista */
     INSERT INTO pedidos_pendentes_pagamento (nr_pedido, cliente_codigo_oficial, cliente_nome, valor, data_implantacao)
     VALUES ($1, $2, $3, $4, $5::date)
     ON CONFLICT (nr_pedido) DO UPDATE SET
       cliente_codigo_oficial = COALESCE(EXCLUDED.cliente_codigo_oficial, pedidos_pendentes_pagamento.cliente_codigo_oficial),
       cliente_nome = COALESCE(EXCLUDED.cliente_nome, pedidos_pendentes_pagamento.cliente_nome),
       valor = EXCLUDED.valor, atualizado_em = now()`,
    [p.nr_pedido, codigo, p.cliente_nome, p.valor, dia]);
  esquecerTabela('pedidos_pendentes_pagamento'); // a "Consultar pedido" lê do cache
  const avisar = recente(recebidoEm);
  if (avisar) {
    const cliente = await nomeDoCliente(codigo, p.cliente_nome);
    const valor = p.valor != null ? ' · R$ ' + p.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '';
    await avisarImportacao('pedido-avista', `${cliente}${valor}`, { titulo: `Pedido ${p.nr_pedido} aguardando pagamento` });
  }
  return { ...p, cliente_codigo_oficial: codigo, avisado: avisar };
}

// "Cancelamento saldo em carteira" (assistentes comerciais): aviso final antes
// do corte - decisão do usuário (10/2026): selo no pedido + faixa no card do
// cliente + um push por e-mail. O mesmo aviso reenviado (a assistente já mandou
// o mesmo e-mail 3 vezes em 1 minuto) não gera outro push. Aviso mais velho
// que o gravado pro mesmo item não passa por cima.
async function receberCancelamentoSaldo(aviso, recebidoEm, remetente) {
  const dataAviso = aviso.data_aviso || recebidoEm.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  // Tudo em 3 consultas (antes 2 por item + 1 por cliente: e-mail com 40 itens = ~80 idas e
  // voltas ao banco, e uma queda no meio deixava o aviso gravado pela metade).
  // Item repetido no mesmo e-mail: vale a última linha (a chave é pedido + código).
  const porChave = new Map();
  for (const it of aviso.itens) porChave.set(`${it.nr_pedido}\n${it.codigo_sku}`, it);
  const unicos = [...porChave.values()];
  const antes = await pool.query(
    `/* importacao-email:cancelamento-antes */
     SELECT a.nr_pedido, a.codigo_sku, to_char(a.data_aviso, 'YYYY-MM-DD') AS data_aviso
     FROM avisos_cancelamento_saldo a
     JOIN UNNEST($1::text[], $2::text[]) AS e(nr_pedido, codigo_sku) ON e.nr_pedido = a.nr_pedido AND e.codigo_sku = a.codigo_sku`,
    [unicos.map(it => it.nr_pedido), unicos.map(it => it.codigo_sku)]);
  const dataAntes = new Map(antes.rows.map(l => [`${l.nr_pedido}\n${l.codigo_sku}`, l.data_aviso]));
  // aviso mais novo já gravado: o item fica como está
  const gravar = unicos.filter(it => { const d = dataAntes.get(`${it.nr_pedido}\n${it.codigo_sku}`); return !(d && d > dataAviso); });
  // novo = item sem aviso ou com aviso de outro dia (não é reenvio do mesmo e-mail)
  const novos = gravar.filter(it => dataAntes.get(`${it.nr_pedido}\n${it.codigo_sku}`) !== dataAviso).length;
  if (gravar.length) {
    const col = (campo) => gravar.map(it => (it[campo] == null ? null : it[campo]));
    await pool.query(
      `/* importacao-email:cancelamento */
       INSERT INTO avisos_cancelamento_saldo (nr_pedido, codigo_sku, cliente_codigo_oficial, cliente_nome, descricao, ordem_compra,
         motivo, minimo, quantidade, valor, data_aviso, remetente, recebido_em)
       SELECT e.nr_pedido, e.codigo_sku, e.cod, e.nome, e.descricao, e.oc, e.motivo, e.minimo, e.quantidade, e.valor,
              $11::date, $12, $13::timestamptz
       FROM UNNEST($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[],
                   $8::numeric[], $9::numeric[], $10::numeric[])
            AS e(nr_pedido, codigo_sku, cod, nome, descricao, oc, motivo, minimo, quantidade, valor)
       ON CONFLICT (nr_pedido, codigo_sku) DO UPDATE SET
         cliente_codigo_oficial = COALESCE(EXCLUDED.cliente_codigo_oficial, avisos_cancelamento_saldo.cliente_codigo_oficial),
         cliente_nome = COALESCE(EXCLUDED.cliente_nome, avisos_cancelamento_saldo.cliente_nome),
         descricao = EXCLUDED.descricao, ordem_compra = EXCLUDED.ordem_compra, motivo = EXCLUDED.motivo, minimo = EXCLUDED.minimo,
         quantidade = EXCLUDED.quantidade, valor = EXCLUDED.valor, data_aviso = EXCLUDED.data_aviso, remetente = EXCLUDED.remetente,
         recebido_em = GREATEST(avisos_cancelamento_saldo.recebido_em, EXCLUDED.recebido_em), atualizado_em = now()
       WHERE EXCLUDED.data_aviso >= avisos_cancelamento_saldo.data_aviso`,
      [col('nr_pedido'), col('codigo_sku'), col('cliente_codigo_oficial'), col('cliente_nome'), col('descricao'), col('ordem_compra'),
       col('motivo'), col('minimo'), col('quantidade'), col('valor'), dataAviso, remetente, recebidoEm.toISOString()]);
  }
  const pedidos = [...new Set(aviso.itens.map(it => it.nr_pedido))];
  const avisar = novos > 0 && recente(recebidoEm);
  if (avisar) {
    // nome do cliente como está no app (o e-mail corta em 12 letras: "COMBRASILEIR")
    const codigos = [...new Set(aviso.itens.map(it => it.cliente_codigo_oficial).filter(Boolean))];
    const doApp = codigos.length ? await pool.query(
      '/* importacao-email:clientes-por-codigo */ SELECT codigo_oficial, nome FROM clientes WHERE codigo_oficial = ANY($1::text[])', [codigos]) : { rows: [] };
    const nomes = new Map(doApp.rows.map(l => [l.codigo_oficial, l.nome]));
    // fora do app vale o 1º nome do e-mail daquele código (como o nomeDoCliente): o mesmo cliente não sai duas vezes
    for (const it of aviso.itens) {
      const cod = it.cliente_codigo_oficial || '';
      if (!nomes.has(cod)) nomes.set(cod, it.cliente_nome || 'cliente');
    }
    const lista = [...new Set(aviso.itens.map(it => nomes.get(it.cliente_codigo_oficial || '')))];
    const salvaveis = aviso.itens.some(it => it.minimo);
    const texto = (lista.length > 4 ? lista.slice(0, 4).join(', ') + ` e mais ${lista.length - 4}` : lista.join(', '))
      + (salvaveis ? ' · aumentar a quantidade salva o saldo' : '');
    const titulo = `Saldo de ${pedidos.length} pedido${pedidos.length === 1 ? '' : 's'} vai ser cancelado`
      + (codigos.length > 1 ? ` (${codigos.length} clientes)` : '');
    await avisarImportacao('cancelamento-saldo', texto, { titulo });
  }
  return { data_aviso: dataAviso, itens: aviso.itens.length, pedidos: pedidos.length, novos, avisado: avisar };
}

router.post('/mensagem', async (req, res) => {
  if (!chaveImportacaoValida(req)) return res.status(401).json({ erro: 'Chave de importação inválida.' });
  const corpo = req.body || {};
  const assunto = String(corpo.assunto || '').slice(0, 300);
  const texto = String(corpo.texto || '').slice(0, 20000);
  // HTML do corpo: só o cancelamento de saldo usa (tabela que o texto puro desmancha)
  const html = String(corpo.html || '').slice(0, 300000);
  if (!assunto || !texto) return res.status(422).json({ erro: 'Envie { assunto, texto }.' });
  const hash = crypto.createHash('sha256').update(`mensagem\n${corpo.mensagemId || ''}\n${assunto}\n${texto}`).digest('hex');
  let tipo = null;
  try {
    const ja = await pool.query("/* importacao-email:ja-importado */ SELECT tipo FROM importacoes_email WHERE hash = $1 AND status = 'ok'", [hash]);
    if (ja.rows.length) return res.json({ ok: true, duplicado: true, tipo: ja.rows[0].tipo });
    const recebidoEm = dataDoEmail(corpo);
    let resultado;
    if (ehPedidoBloqueado(assunto)) {
      tipo = 'bloqueado';
      conferirRemetente(tipo, corpo);
      const p = lerPedidoBloqueado(assunto, texto);
      if (!p) throw new Recusado('Não encontrei o número do pedido no e-mail de pedido bloqueado.');
      resultado = await receberPedidoBloqueado(p, recebidoEm);
    } else if (ehPedidoAvista(assunto)) {
      tipo = 'avista';
      conferirRemetente(tipo, corpo);
      const p = lerPedidoAvista(assunto, texto);
      if (!p) throw new Recusado('Não encontrei pedido/valor no e-mail de pedido à vista.');
      resultado = await receberPedidoAvista(p, recebidoEm);
    } else if (ehCancelamentoSaldo(assunto)) {
      tipo = 'cancelamento';
      conferirRemetente(tipo, corpo);
      if (!html) throw new Recusado('E-mail de cancelamento de saldo sem o HTML - atualize o script do Gmail.');
      const aviso = lerCancelamentoSaldo(assunto, html);
      if (!aviso) throw new Recusado('Não encontrei a tabela de saldos no e-mail de cancelamento.');
      // tabela sem nenhum item: nada a gravar, mas o e-mail é desse tipo
      resultado = aviso.itens.length ? await receberCancelamentoSaldo(aviso, recebidoEm, enderecoDoRemetente(corpo.remetente)) : { itens: 0 };
      if (aviso.parcial) {
        resultado.parcial = true;
        console.warn(`Importação por e-mail: "${assunto}" chegou com a tabela cortada - só ${aviso.itens.length} item(ns) gravado(s).`);
      }
    } else {
      // o script só manda e-mail de um tipo que ele conhece: não reconhecer é o
      // servidor mais velho que o script (deploy ainda subindo - o 1º aviso de
      // cancelamento, de 13/10/2026, chegou 30 s depois do merge e ficou
      // "Falhou" pra sempre). 503 = o script tenta de novo nas próximas rodadas
      // (até ~1 h) em vez de desistir.
      const erro = 'E-mail não reconhecido por esta versão do servidor - tente de novo.';
      await registrar(hash, { ...corpo, nome: assunto }, tipo, 'falhou', erro, null).catch(err => console.error(err));
      return res.status(503).json({ erro, tipo });
    }
    // já gravou o selo e mandou o aviso: se só o registro falhar, responde 200
    // mesmo assim - com 503 o script reenviava e cada reenvio mandava outro push
    // (aviso "porPedido" sempre insere)
    try {
      await registrar(hash, { ...corpo, nome: assunto }, tipo, 'ok', null, resultado);
    } catch (err) {
      console.error(`Importação por e-mail: "${assunto}" gravado, mas o registro em importacoes_email falhou:`, err);
    }
    res.locals.registro = { acao: 'aviso por e-mail', alvo: ROTULO_TIPO[tipo] || tipo, detalhe: String(corpo.assunto || '').slice(0, 200), usuarioEmail: 'importação por e-mail' };
    res.json({ ok: true, tipo, resultado });
  } catch (e) {
    if (e instanceof Recusado) {
      await registrar(hash, { ...corpo, nome: assunto }, tipo, 'falhou', e.message, null).catch(err => console.error(err));
      return res.status(422).json({ erro: e.message, tipo });
    }
    // banco fora/erro nosso: o script tenta de novo na próxima rodada
    console.error('Importação por e-mail (mensagem):', e);
    res.status(503).json({ erro: 'Erro ao gravar - tente de novo.', tipo });
  }
});

// Painel (⚙): o último arquivo recebido de cada tipo.
router.get('/status', requireAuth, async (req, res) => {
  try {
    const r = await pool.query(
      `/* importacao-email:status */
       SELECT DISTINCT ON (tipo) tipo, nome_arquivo, status, erro, recebido_em, atualizado_em
       FROM importacoes_email WHERE tipo IS NOT NULL
       ORDER BY tipo, atualizado_em DESC`);
    res.json({ tipos: r.rows.map(l => ({ ...l, rotulo: ROTULO_TIPO[l.tipo] || l.tipo })) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ erro: 'Erro ao buscar a importação por e-mail.' });
  }
});

module.exports = router;
module.exports.chaveImportacaoValida = chaveImportacaoValida;
module.exports.receberCancelamentoSaldo = receberCancelamentoSaldo; // conferência num Postgres real
