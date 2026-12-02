// Registro de quem mudou o quê (auditoria de segurança 12/2026, item 5 - OWASP A09).
//
// Duas coisas, num middleware só, ligado antes das rotas no server.js:
//  1. Alteração que vale pra equipe inteira e deu certo (2xx) vira uma linha em
//     registro_alteracoes: importações do Painel, configurações (campanhas,
//     promoções, objetivos…), fotos de produto, usuários, mesclar/excluir cliente,
//     excluir pedido, limpezas. A rota não precisa fazer nada: a lista REGRAS abaixo
//     diz o que registrar pelo método + caminho. Rota sem login (importação por
//     e-mail) registra pondo { acao, alvo, detalhe } em res.locals.registro.
//  2. Acesso recusado vira uma linha "[negado]" no log do Render: 403 (sem
//     permissão), 429 (limite de requisições) e 401 de quem mandou um token (token
//     vencido ou inventado). Caminho sem query e com id/CPF/e-mail trocado por :id,
//     como o "[lenta]".
//
// Falha ao gravar o registro nunca derruba a resposta (já foi enviada).
// Rota nova que altere dado de todos: uma linha a mais em REGRAS.

const { rotaParaLog } = require('./requisicaoLenta');

const corpo = (req) => (req.body && typeof req.body === 'object' ? req.body : {});
const REGRAS = [
  // importações e cargas em massa pelo Painel
  ['POST', /^\/api\/catalogo-precos\/importar$/, 'importação', () => 'Lista de Preços'],
  ['POST', /^\/api\/previsao-estoque\/importar$/, 'importação', () => 'Previsão de estoque'],
  ['POST', /^\/api\/pedidos-oficiais\/importar$/, 'importação', () => 'Relatório oficial'],
  ['POST', /^\/api\/clientes\/import$/, 'importação', () => 'Clientes em lote'],
  ['POST', /^\/api\/produtos\/sync$/, 'importação', () => 'Cadastro de produtos (sincronização)'],
  ['POST', /^\/api\/clientes\/classificatorio\/importar$/, 'importação', () => 'Classificatório (ERP)'],
  ['POST', /^\/api\/clientes\/classificatorio\/objetivos-trimestrais\/importar$/, 'importação', () => 'Objetivos trimestrais'],
  ['POST', /^\/api\/clientes\/classificatorio\/relatorio-gerente\/importar$/, 'importação', () => 'Relatório do gerente'],
  ['POST', /^\/api\/fichas-tecnicas\/importar$/, 'importação', () => 'Fichas técnicas'],
  ['POST', /^\/api\/fichas-tecnicas\/site$/, 'importação', () => 'Conteúdo do site Cortag'],
  ['POST', /^\/api\/codigos-produto\/importar$/, 'importação', () => 'Códigos de produto'],
  ['POST', /^\/api\/inadimplencia\/importar$/, 'importação', () => 'Inadimplência'],
  ['POST', /^\/api\/reativacao\/importar$/, 'importação', () => 'Clientes sem compra'],
  ['POST', /^\/api\/reativacao\/contas-salesforce$/, 'importação', () => 'Contas do Salesforce'],
  ['POST', /^\/api\/produtos-promocionais\/gerar-por-desconto$/, 'importação', () => 'Produtos promocionais'],
  ['POST', /^\/api\/produto-vetores\/catalogo$/, 'importação', () => 'Índice de reconhecimento por foto'],
  ['POST', /^\/api\/pedidos-oficiais\/carteira-antiga\/limpar$/, 'limpeza', () => 'Carteira antiga'],
  ['POST', /^\/api\/pedidos-oficiais\/tudo\/limpar$/, 'limpeza', () => 'Todos os pedidos oficiais'],
  // configurações do Painel (campanhas, promoções, descontos, objetivos, metas…)
  ['POST', /^\/api\/configuracoes\/([^/]+)$/, 'configuração', (req, m) => decodeURIComponent(m[1])],
  // fotos de produto (valem em todos os aparelhos)
  ['PUT', /^\/api\/produto-fotos\/([^/]+)$/, 'foto trocada', (req, m) => decodeURIComponent(m[1]),
    (req) => (Array.isArray(corpo(req).variacoes) && corpo(req).variacoes.length ? `+ ${corpo(req).variacoes.length} variações` : '')],
  ['POST', /^\/api\/produto-fotos\/([^/]+)\/do-site$/, 'foto do site', (req, m) => decodeURIComponent(m[1])],
  ['DELETE', /^\/api\/produto-fotos\/([^/]+)$/, 'foto tirada', (req, m) => decodeURIComponent(m[1])],
  // usuários e login
  ['POST', /^\/api\/auth\/usuarios$/, 'usuário cadastrado', (req) => String(corpo(req).email || '').toLowerCase().trim(),
    (req) => (corpo(req).is_admin ? 'admin' : '')],
  ['PUT', /^\/api\/auth\/usuarios\/(\d+)\/nome$/, 'nome trocado', (req, m) => `usuário ${m[1]}`, (req) => String(corpo(req).nome || '').slice(0, 60)],
  ['PATCH', /^\/api\/auth\/usuarios\/(\d+)$/, (req) => (corpo(req).ativo === false ? 'usuário desativado' : 'usuário reativado'), (req, m) => `usuário ${m[1]}`],
  ['DELETE', /^\/api\/auth\/usuarios\/(\d+)$/, 'usuário excluído', (req, m) => `usuário ${m[1]}`],
  ['POST', /^\/api\/auth\/logout-todos$/, 'saiu de todos os aparelhos', () => ''],
  // clientes e pedidos
  ['PATCH', /^\/api\/clientes\/(\d+)\/documento$/, 'documento do cliente', (req, m) => `cliente ${m[1]}`, (req) => String(corpo(req).documento || '').slice(0, 30)],
  ['PATCH', /^\/api\/clientes\/(\d+)\/matriz-grupo$/, 'grupo do cliente', (req, m) => `cliente ${m[1]}`, (req) => String(corpo(req).matriz_grupo || '').slice(0, 80)],
  ['POST', /^\/api\/clientes\/mesclar$/, 'clientes mesclados', (req) => `manteve ${corpo(req).manter_id}, removeu ${corpo(req).remover_id}`],
  ['DELETE', /^\/api\/clientes\/(\d+)$/, 'cliente excluído', (req, m) => `cliente ${m[1]}`, (req) => (req.query && req.query.forcar === '1' ? 'com o histórico' : '')],
  ['DELETE', /^\/api\/pedidos\/(\d+)$/, 'pedido excluído', (req, m) => `pedido ${m[1]}`],
];

function registroDaRequisicao(req) {
  const caminho = String(req.originalUrl || req.url || '').split('?')[0];
  for (const [metodo, re, acao, alvo, detalhe] of REGRAS) {
    if (metodo !== req.method) continue;
    const m = caminho.match(re);
    if (!m) continue;
    return {
      acao: typeof acao === 'function' ? acao(req, m) : acao,
      alvo: alvo ? alvo(req, m) : '',
      detalhe: detalhe ? detalhe(req, m) : '',
    };
  }
  return null;
}

const corta = (v, n) => (v == null ? null : String(v).slice(0, n) || null);

// 401 com token: um aparelho com sessão vencida abre o app e solta ~20 requisições de uma vez.
// Uma linha por token (pelo hash) por minuto; o mapa é zerado quando enche.
const crypto = require('crypto');
const ultimos401 = new Map();
function deveLogar401(auth, agora = Date.now()) {
  const chave = crypto.createHash('sha256').update(String(auth)).digest('hex').slice(0, 16);
  const antes = ultimos401.get(chave);
  if (antes && agora - antes < 60000) return false;
  if (ultimos401.size >= 5000) ultimos401.clear();
  ultimos401.set(chave, agora);
  return true;
}

function registrarAlteracoes(opcoes = {}) {
  const log = opcoes.log || ((linha) => console.warn(linha));
  const gravar = opcoes.gravar || (async (pool, r) => pool.query(
    `/* registro:gravar */ INSERT INTO registro_alteracoes (usuario_id, usuario_email, acao, alvo, detalhe) VALUES ($1, $2, $3, $4, $5)`,
    [r.usuarioId, r.usuarioEmail, r.acao, r.alvo, r.detalhe]));
  return function registroAlteracoes(req, res, next) {
    if (req.method === 'OPTIONS') return next();
    res.on('finish', () => {
      // exceção aqui (regra nova com erro) derrubaria o processo: o listener roda fora do Express
      try { depoisDaResposta(req, res); } catch (e) { console.error('Registro de alteração:', e.message); }
    });
    next();
  };
  function depoisDaResposta(req, res) {
    const st = res.statusCode;
    const auth = st === 401 && req.header('Authorization');
    if (st === 403 || st === 429 || (auth && deveLogar401(auth))) {
      const u = req.usuario && req.usuario.id;
      log(`[negado] ${st} ${req.method} ${rotaParaLog(req.originalUrl || req.url)} u=${u || '-'}`);
      return;
    }
    if (st === 401) return;
    if (st < 200 || st >= 300 || req.method === 'GET' || req.method === 'HEAD') return;
    let r = res.locals && res.locals.registro;
    if (!r && req.usuario) r = registroDaRequisicao(req);
    if (!r) return;
    const linha = {
      usuarioId: (req.usuario && req.usuario.id) || null,
      usuarioEmail: corta(req.usuario ? req.usuario.email : r.usuarioEmail, 200),
      acao: corta(r.acao, 80) || 'alteração',
      alvo: corta(r.alvo, 200),
      detalhe: corta(r.detalhe, 300),
    };
    // pool só aqui dentro: o teste usa o middleware sem banco (opcoes.gravar)
    Promise.resolve()
      .then(() => gravar(opcoes.pool || require('../db').pool, linha))
      .catch((e) => console.error('Registro de alteração:', e.message));
  }
}

module.exports = { registrarAlteracoes, registroDaRequisicao, REGRAS };
